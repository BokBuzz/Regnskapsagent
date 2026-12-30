"""Årsoppgjør: anleggsregister med lineære avskrivninger, sjekkliste for årsavslutning,
resultatdisponering og låsing av året.

- Driftsmidler avskrives lineært per måned fra anskaffelsesmåneden, til restverdien er nådd. Det som
  skal avskrives i et år er det som er opptjent til 31.12 minus det som er avskrevet før. Avskrivningene
  bokføres samlet (6000 mot driftsmiddelets balansekonto) etter at brukeren har sett beløpene og bekreftet.
- Årsavslutningen bokfører (for AS) betalbar skatt 8300 mot 2500 og overfører resultatet til
  egenkapital (8960 mot 2050). Deretter låses alle periodene i året for godt, og neste år åpnes.
  Det som må være på plass før året kan lukkes, vises som en sjekkliste.

VERIFISER med regnskapsfører: skatteanslaget (22 % av resultat før skatt for AS) tar ikke hensyn til
forskjeller mellom regnskap og skatt. Brukeren kan endre skattebeløpet før bokføring."""

from __future__ import annotations

from datetime import date
from uuid import UUID

from .. import audit
from ..compliance import vat_settlement
from ..db import Conn
from ..errors import Conflict, NotFound, ValidationFailed
from ..ledger import service as ledger
from ..ledger.models import DraftLine, VoucherDraft, content_hash
from ..ledger.money import oslo_today
from ..ledger.service import POSTING_ROLES, require_role

READ_ROLES = frozenset({"owner", "accountant", "reader", "auditor"})
DEPRECIATION_ACCOUNT = "6000"
TAX_COST, TAX_PAYABLE = "8300", "2500"
TRANSFER_ACCOUNT, EQUITY_ACCOUNT = "8960", "2050"
AS_TAX_BP = 2200  # VERIFISER: alminnelig inntektsskatt 22 %
ASSET_FIELDS = ["name", "account", "acquired_date", "cost_ore", "residual_ore", "lifetime_months", "tax_group",
                "note"]


def _kr(ore: int) -> str:
    """Norsk beløp: 61 444,44."""
    return f"{ore / 100:,.2f}".replace(",", " ").replace(".", ",")


# ---------------------------------------------------------------------------
# Anleggsregister
# ---------------------------------------------------------------------------
def _months_used(acquired: date, until: date) -> int:
    return max(0, (until.year - acquired.year) * 12 + until.month - acquired.month + 1)


def depreciation_date(year: int) -> date:
    """Avskrivninger føres per 31.12, eller per utgangen av inneværende måned i et år som ikke er over."""
    today = oslo_today()
    if year < today.year:
        return date(year, 12, 31)
    nxt = date(today.year + (today.month == 12), today.month % 12 + 1, 1)
    return min(date(year, 12, 31), date.fromordinal(nxt.toordinal() - 1))


def accumulated_due(asset: dict, year: int, until: date | None = None) -> int:
    """Samlet avskrivning som skal være bokført ved utgangen av året (eller til en dato i året)."""
    end = until or date(year, 12, 31)
    if asset["status"] == "disposed" and asset["disposed_date"] < end:
        end = asset["disposed_date"]
    base = asset["cost_ore"] - asset["residual_ore"]
    months = min(_months_used(asset["acquired_date"], end), asset["lifetime_months"])
    return (base * months + asset["lifetime_months"] // 2) // asset["lifetime_months"]


def _booked(conn: Conn, company_id: UUID, upto_year: int | None = None) -> dict:
    rows = conn.execute(
        "select asset_id, coalesce(sum(amount_ore), 0)::bigint as s from bokbuzz.asset_depreciations"
        " where company_id = %s and (%s::int is null or year <= %s) group by asset_id",
        [company_id, upto_year, upto_year]).fetchall()
    return {r["asset_id"]: r["s"] for r in rows}


def _balance_accounts(conn: Conn, company_id: UUID) -> dict:
    rows = conn.execute("select number, name from bokbuzz.accounts where company_id = %s and account_type = 'asset'"
                        " and number between '1000' and '1299' and active_to is null order by number",
                        [company_id]).fetchall()
    return {r["number"]: r["name"] for r in rows}


def list_assets(conn: Conn, company_id: UUID, actor: UUID) -> dict:
    require_role(conn, company_id, actor, READ_ROLES)
    booked = _booked(conn, company_id)
    rows = conn.execute("select * from bokbuzz.fixed_assets where company_id = %s order by acquired_date, name",
                        [company_id]).fetchall()
    accounts = _balance_accounts(conn, company_id)
    assets = []
    for a in rows:
        b = booked.get(a["id"], 0)
        assets.append({**a, "account_name": accounts.get(a["account"]), "depreciated_ore": b,
                       "book_value_ore": a["cost_ore"] - b})
    return {"assets": assets, "accounts": [{"number": k, "name": v} for k, v in accounts.items()]}


def _check(conn: Conn, company_id: UUID, data: dict) -> None:
    if data["account"] not in _balance_accounts(conn, company_id):
        raise ValidationFailed(f"Konto {data['account']} er ikke en aktiv konto for driftsmidler (1000–1299)",
                               code="invalid_account")
    if data["residual_ore"] >= data["cost_ore"]:
        raise ValidationFailed("Restverdien må være lavere enn kostprisen", code="invalid_residual")
    if data["acquired_date"] > oslo_today():
        raise ValidationFailed("Anskaffelsesdatoen kan ikke være fram i tid", code="future_date")


def create_asset(conn: Conn, *, company_id: UUID, actor: UUID, data: dict) -> dict:
    require_role(conn, company_id, actor, POSTING_ROLES)
    _check(conn, company_id, data)
    row = conn.execute(
        f"insert into bokbuzz.fixed_assets (company_id, created_by, {', '.join(ASSET_FIELDS)})"
        f" values (%s, %s, {', '.join(['%s'] * len(ASSET_FIELDS))}) returning *",
        [company_id, actor, *[data.get(f) for f in ASSET_FIELDS]]).fetchone()
    audit.record(conn, company_id=company_id, actor=actor, event_type="fixed_asset.created",
                 entity_type="fixed_asset", entity_id=row["id"],
                 payload={f: str(data.get(f)) if data.get(f) is not None else None for f in ASSET_FIELDS})
    return row


def update_asset(conn: Conn, *, company_id: UUID, actor: UUID, asset_id: UUID, data: dict) -> dict:
    """Navn, levetid, restverdi, saldogruppe og merknad kan endres; kostpris og dato ligger fast
    fordi avskrivninger kan være bokført. Avgang registreres med dato."""
    require_role(conn, company_id, actor, POSTING_ROLES)
    a = conn.execute("select * from bokbuzz.fixed_assets where company_id = %s and id = %s for update",
                     [company_id, asset_id]).fetchone()
    if not a:
        raise NotFound("Driftsmiddelet finnes ikke")
    disposed = data.get("disposed_date")
    if disposed and disposed < a["acquired_date"]:
        raise ValidationFailed("Avgangsdato kan ikke være før anskaffelse", code="invalid_date")
    if data["residual_ore"] >= a["cost_ore"]:
        raise ValidationFailed("Restverdien må være lavere enn kostprisen", code="invalid_residual")
    row = conn.execute(
        "update bokbuzz.fixed_assets set name = %s, lifetime_months = %s, residual_ore = %s, tax_group = %s,"
        " note = %s, status = %s, disposed_date = %s where id = %s returning *",
        [data["name"], data["lifetime_months"], data["residual_ore"], data.get("tax_group"), data.get("note"),
         "disposed" if disposed else "active", disposed, asset_id]).fetchone()
    audit.record(conn, company_id=company_id, actor=actor, event_type="fixed_asset.updated",
                 entity_type="fixed_asset", entity_id=asset_id,
                 payload={k: str(v) if v is not None else None for k, v in data.items()})
    return row


def _depreciation(conn: Conn, company_id: UUID, year: int) -> tuple[list[dict], VoucherDraft | None]:
    booked = _booked(conn, company_id, year)
    on = depreciation_date(year)
    assets = conn.execute("select * from bokbuzz.fixed_assets where company_id = %s and acquired_date <= %s"
                          " order by acquired_date, name", [company_id, on]).fetchall()
    rows = []
    for a in assets:
        amount = accumulated_due(a, year, on) - booked.get(a["id"], 0)
        if amount > 0:
            rows.append({"asset_id": a["id"], "name": a["name"], "account": a["account"], "amount_ore": amount})
    if not rows:
        return rows, None
    lines = []
    for r in rows:
        text = f"Avskrivning {r['name']}"[:200]
        lines.append(DraftLine(account=DEPRECIATION_ACCOUNT, amount_ore=r["amount_ore"], description=text))
        lines.append(DraftLine(account=r["account"], amount_ore=-r["amount_ore"], description=text))
    return rows, VoucherDraft(voucher_date=on, description=f"Avskrivninger {year}", lines=lines)


def depreciation(conn: Conn, company_id: UUID, actor: UUID, year: int) -> dict:
    require_role(conn, company_id, actor, READ_ROLES)
    rows, draft = _depreciation(conn, company_id, year)
    return {"year": year, "date": depreciation_date(year), "lines": rows,
            "total_ore": sum(r["amount_ore"] for r in rows),
            "content_hash": content_hash(draft) if draft else None}


def post_depreciation(conn: Conn, company_id: UUID, actor: UUID, year: int, seen_hash: str, confirm: bool) -> dict:
    if not confirm:
        raise ValidationFailed("Bekreft avskrivningene", code="confirm_required")
    require_role(conn, company_id, actor, POSTING_ROLES)
    conn.execute("select pg_advisory_xact_lock(hashtextextended(%s, 0))", [f"depreciation:{company_id}"])
    rows, draft = _depreciation(conn, company_id, year)
    if draft is None:
        raise ValidationFailed("Ingenting å avskrive for året", code="nothing_to_post")
    chash = content_hash(draft)
    if chash != seen_hash:
        raise Conflict("Avskrivningene er endret siden du så dem. Kontroller på nytt.", code="content_changed")
    approval = ledger.create_approval(conn, company_id=company_id, actor=actor, kind="manual", request=draft)
    v = ledger.post_voucher(conn, company_id=company_id, actor=actor, request=draft, approval_id=approval,
                            idempotency_key=f"depreciation:{year}:{chash[:16]}")
    for r in rows:
        conn.execute("insert into bokbuzz.asset_depreciations (company_id, asset_id, year, amount_ore, voucher_id)"
                     " values (%s, %s, %s, %s, %s)", [company_id, r["asset_id"], year, r["amount_ore"], v.id])
    audit.record(conn, company_id=company_id, actor=actor, event_type="depreciation.posted",
                 entity_type="voucher", entity_id=v.id,
                 payload={"year": year, "total_ore": sum(r["amount_ore"] for r in rows), "content_hash": chash})
    return depreciation(conn, company_id, actor, year)


# ---------------------------------------------------------------------------
# Årsavslutning
# ---------------------------------------------------------------------------
def _company(conn: Conn, company_id: UUID) -> dict:
    return conn.execute("select * from bokbuzz.companies where id = %s", [company_id]).fetchone()


def _sum(conn: Conn, company_id: UUID, year: int, lo: str, hi: str) -> int:
    return conn.execute(
        "select coalesce(sum(l.amount_ore), 0)::bigint as s from bokbuzz.voucher_lines l"
        " join bokbuzz.vouchers v on v.id = l.voucher_id where l.company_id = %s"
        " and v.voucher_date between %s and %s and l.account_number between %s and %s",
        [company_id, date(year, 1, 1), date(year, 12, 31), lo, hi]).fetchone()["s"]


def _result(conn: Conn, company_id: UUID, year: int) -> tuple[int, int]:
    """(resultat før skatt, bokført skattekostnad). Disponeringskontoene 8800–8999 holdes utenfor."""
    total = -_sum(conn, company_id, year, "3000", "8799")
    tax_booked = _sum(conn, company_id, year, "8300", "8399")
    return total + tax_booked, tax_booked


def _closing(conn: Conn, company_id: UUID, year: int) -> dict | None:
    return conn.execute("select * from bokbuzz.year_closings where company_id = %s and year = %s",
                        [company_id, year]).fetchone()


def _closing_draft(company: dict, year: int, result_before_tax: int, tax_booked: int, tax_ore: int
                   ) -> VoucherDraft | None:
    lines = []
    extra_tax = tax_ore - tax_booked if company["org_form"] == "AS" else 0
    if extra_tax:
        lines.append(DraftLine(account=TAX_COST, amount_ore=extra_tax, description="Betalbar skatt"))
        lines.append(DraftLine(account=TAX_PAYABLE, amount_ore=-extra_tax, description="Betalbar skatt"))
    after_tax = result_before_tax - (tax_ore if company["org_form"] == "AS" else 0)
    if after_tax:
        text = "Overført til egenkapital" if after_tax > 0 else "Underskudd dekket av egenkapital"
        lines.append(DraftLine(account=TRANSFER_ACCOUNT, amount_ore=after_tax, description=text))
        lines.append(DraftLine(account=EQUITY_ACCOUNT, amount_ore=-after_tax, description=text))
    if not lines:
        return None
    return VoucherDraft(voucher_date=date(year, 12, 31), description=f"Årsavslutning {year}", lines=lines)


def _vat_terms(conn: Conn, company_id: UUID, actor: UUID, company: dict, year: int) -> list[dict]:
    if not company["vat_registered"]:
        return []
    out = []
    for term in range(1, 2 if company["vat_term"] == "annual" else 7):
        s = vat_settlement.get(conn, company_id, actor, year, term)
        if s["status"] in ("ready", "term_not_ended"):
            out.append({"term": term, "label": s["label"], "status": s["status"]})
    return out


def status(conn: Conn, company_id: UUID, actor: UUID, year: int, tax_ore: int | None = None) -> dict:
    require_role(conn, company_id, actor, READ_ROLES)
    company = _company(conn, company_id)
    end = date(year, 12, 31)
    closing = _closing(conn, company_id, year)
    periods = conn.execute(
        "select count(*) filter (where status = 'open')::int as open, count(*)::int as n"
        " from bokbuzz.periods where company_id = %s and year = %s", [company_id, year]).fetchone()
    pending = conn.execute(
        "select count(*)::int as n from bokbuzz.proposals where company_id = %s"
        " and status in ('pending', 'needs_manual')",
        [company_id]).fetchone()["n"]
    unmatched = conn.execute(
        "select count(*)::int as n from bokbuzz.bank_transactions t where t.company_id = %s"
        " and t.booking_date between %s and %s"
        " and not exists (select 1 from bokbuzz.bank_matches m where m.transaction_id = t.id"
        "                 and m.status = 'confirmed')",
        [company_id, date(year, 1, 1), end]).fetchone()["n"]
    dep = depreciation(conn, company_id, actor, year)
    vat_open = _vat_terms(conn, company_id, actor, company, year)
    from ..inventory import service as inventory  # unngår sirkulær import
    has_stock = conn.execute("select 1 from bokbuzz.products where company_id = %s and stock_item limit 1",
                             [company_id]).fetchone()
    stock = inventory.overview(conn, company_id, actor, min(end, oslo_today())) if has_stock else None
    result_before_tax, tax_booked = _result(conn, company_id, year)
    is_as = company["org_form"] == "AS"
    tax_estimate = max(0, result_before_tax) * AS_TAX_BP // 10000 if is_as else 0
    tax = tax_estimate if tax_ore is None else tax_ore
    draft = None if closing else _closing_draft(company, year, result_before_tax, tax_booked, tax)
    year_over = oslo_today() > end
    checks = [
        {"key": "proposals", "ok": pending == 0, "blocking": True,
         "text": "Ingen bilag venter på kontroll" if pending == 0 else f"{pending} bilag venter på kontroll"},
        {"key": "depreciation", "ok": dep["total_ore"] == 0, "blocking": True,
         "text": "Avskrivningene er bokført" if dep["total_ore"] == 0
         else f"Avskrivninger for {_kr(dep['total_ore'])} kr er ikke bokført"},
        {"key": "vat", "ok": not vat_open, "blocking": True,
         "text": "MVA-oppgjør er bokført for alle terminer" if not vat_open
         else "MVA-oppgjør mangler for " + ", ".join(
             t["label"] + (" (ikke over ennå)" if t["status"] == "term_not_ended" else "") for t in vat_open)},
        {"key": "bank", "ok": unmatched == 0, "blocking": False,
         "text": "Alle banktransaksjoner i året er avstemt" if unmatched == 0
         else f"{unmatched} banktransaksjoner i året er ikke avstemt"},
    ]
    if stock is not None:
        ok = stock["difference_ore"] == 0
        checks.append({"key": "inventory", "ok": ok, "blocking": False,
                       "text": "Lagerverdien stemmer med regnskapet" if ok
                       else "Lagerverdien er ikke bokført. Tell varene og bokfør beholdningsendringen per 31.12"})
    can_close = (not closing and year_over and periods["open"] > 0
                 and all(c["ok"] for c in checks if c["blocking"]))
    return {
        "year": year, "org_form": company["org_form"], "year_over": year_over,
        "periods_open": periods["open"], "periods": periods["n"],
        "checks": checks, "depreciation": dep,
        "result_before_tax_ore": result_before_tax, "tax_booked_ore": tax_booked,
        "tax_estimate_ore": tax_estimate, "tax_ore": tax if is_as else 0,
        "result_after_tax_ore": result_before_tax - (tax if is_as else 0),
        "lines": [{"account": ln.account, "amount_ore": ln.amount_ore, "description": ln.description}
                  for ln in (draft.lines if draft else [])],
        "closing": closing, "can_close": can_close,
        "content_hash": content_hash(draft) if draft else None,
    }


def close_year(conn: Conn, company_id: UUID, actor: UUID, year: int, tax_ore: int | None, seen_hash: str | None,
               confirm: bool) -> dict:
    """Bokfører skatt og resultatdisponering, låser alle periodene i året og åpner neste år.
    Låsingen kan ikke angres."""
    if not confirm:
        raise ValidationFailed("Bekreft årsavslutningen", code="confirm_required")
    require_role(conn, company_id, actor, POSTING_ROLES)
    conn.execute("select pg_advisory_xact_lock(hashtextextended(%s, 0))", [f"year_close:{company_id}:{year}"])
    company = _company(conn, company_id)
    if company["org_form"] == "AS" and (tax_ore is None or tax_ore < 0):
        raise ValidationFailed("Oppgi betalbar skatt (0 eller mer)", code="tax_required")
    ledger.lock_books(conn, company_id)
    s = status(conn, company_id, actor, year, tax_ore)
    if s["closing"]:
        raise Conflict("Året er allerede avsluttet", code="year_closed")
    if not s["year_over"]:
        raise ValidationFailed("Året er ikke over ennå", code="year_not_over")
    blocking = [c["text"] for c in s["checks"] if c["blocking"] and not c["ok"]]
    if blocking:
        raise ValidationFailed("Før året kan lukkes: " + "; ".join(blocking), code="year_end_checks")
    if s["periods_open"] == 0:
        raise Conflict("Alle periodene i året er allerede lukket", code="periods_closed")
    if s["content_hash"] != seen_hash:
        raise Conflict("Tallene er endret siden du så dem. Kontroller på nytt.", code="content_changed")
    result_before_tax, tax_booked = _result(conn, company_id, year)
    draft = _closing_draft(company, year, result_before_tax, tax_booked, tax_ore or 0)
    voucher_id = None
    if draft is not None:
        approval = ledger.create_approval(conn, company_id=company_id, actor=actor, kind="manual", request=draft)
        voucher_id = ledger.post_voucher(conn, company_id=company_id, actor=actor, request=draft,
                                         approval_id=approval, idempotency_key=f"year_close:{year}").id
    conn.execute(
        "insert into bokbuzz.year_closings (company_id, year, result_ore, tax_ore, voucher_id, closed_by)"
        " values (%s, %s, %s, %s, %s, %s)",
        [company_id, year, s["result_after_tax_ore"], s["tax_ore"], voucher_id, actor])
    conn.execute("update bokbuzz.periods set status = 'closed', closed_at = now(), closed_by = %s"
                 " where company_id = %s and year = %s and status = 'open'", [actor, company_id, year])
    conn.execute("select bokbuzz.open_fiscal_year(%s, %s)", [company_id, year + 1])
    audit.record(conn, company_id=company_id, actor=actor, event_type="year.closed", entity_type="company",
                 entity_id=company_id,
                 payload={"year": year, "result_after_tax_ore": s["result_after_tax_ore"], "tax_ore": s["tax_ore"],
                          "voucher_id": str(voucher_id) if voucher_id else None, "content_hash": seen_hash})
    return status(conn, company_id, actor, year)


def specification(conn: Conn, company_id: UUID, actor: UUID, year: int) -> list[dict]:
    """Grunnlag for næringsspesifikasjonen: saldo per konto ved årets slutt (resultatkontoer for året,
    balansekontoer akkumulert), med grupperingskode der den er satt. VERIFISER kodene med regnskapsfører."""
    require_role(conn, company_id, actor, READ_ROLES)
    return conn.execute(
        "select a.number as account, a.name, a.grouping_code, t.amount_ore from ("
        "  select l.account_number, sum(l.amount_ore)::bigint as amount_ore from bokbuzz.voucher_lines l"
        "  join bokbuzz.vouchers v on v.id = l.voucher_id where l.company_id = %s and v.voucher_date <= %s"
        "  and (l.account_number < '3000' or v.voucher_date >= %s) group by l.account_number) t"
        " join bokbuzz.accounts a on a.company_id = %s and a.number = t.account_number"
        " where t.amount_ore <> 0 order by a.number",
        [company_id, date(year, 12, 31), date(year, 1, 1), company_id]).fetchall()
