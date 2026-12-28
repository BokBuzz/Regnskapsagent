"""MVA-oppgjør: når terminen er over, flyttes terminens utgående og inngående MVA
fra 2700/2710 til oppgjørskontoen 2740. Saldoen på 2740 er da det som skal betales
(kredit) eller kommer til gode (debet), og stemmer med MVA-meldingen.

Terminen har høyst ett gjeldende oppgjør, datert siste dag i terminen, bokført etter at
brukeren har sett beløpene og bekreftet. Så lenge det står, kan ikke nye bilag endre terminens
MVA (se ledger._require_unsettled_vat_term). Reverseres oppgjøret, åpnes terminen, og et nytt
oppgjør kan bokføres."""

from __future__ import annotations

from uuid import UUID

from .. import audit
from ..db import Conn
from ..errors import Conflict, ValidationFailed
from ..ledger import service as ledger
from ..ledger.models import DraftLine, VoucherDraft, content_hash
from ..ledger.money import oslo_today
from ..vat.return_draft import term_for

SETTLEMENT_ACCOUNT = "2740"


def _company(conn: Conn, company_id: UUID) -> dict:
    return conn.execute("select * from bokbuzz.companies where id = %s", [company_id]).fetchone()


def build(conn: Conn, company_id: UUID, year: int, term: int) -> tuple[VoucherDraft | None, dict]:
    company = _company(conn, company_id)
    if not company["vat_registered"]:
        raise ValidationFailed("Selskapet er ikke registrert i Merverdiavgiftsregisteret", code="not_vat_registered")
    t = term_for(company, year, term)
    rows = conn.execute(
        "select l.account_number as account, a.name, sum(l.amount_ore)::bigint as amount"
        " from bokbuzz.voucher_lines l join bokbuzz.vouchers v on v.id = l.voucher_id"
        " join bokbuzz.accounts a on a.company_id = l.company_id and a.number = l.account_number"
        " where l.company_id = %s and l.vat_base_line_no is not null and v.voucher_date between %s and %s"
        " group by l.account_number, a.name order by l.account_number",
        [company_id, t.start, t.end]).fetchall()
    rows = [r for r in rows if r["amount"] != 0]
    lines = [DraftLine(account=r["account"], amount_ore=-r["amount"], description=f"MVA {t.label}") for r in rows]
    total = sum(r["amount"] for r in rows)  # kredit (negativ) = skyldig
    if total != 0:
        lines.append(DraftLine(account=SETTLEMENT_ACCOUNT, amount_ore=total,
                               description="Til betaling" if total < 0 else "Til gode"))
    info = {"term": t, "rows": rows, "total": total}
    if len(lines) < 2:
        return None, info
    return VoucherDraft(voucher_date=t.end, description=f"MVA-oppgjør {t.label}", lines=lines), info


def get(conn: Conn, company_id: UUID, actor: UUID, year: int, term: int) -> dict:
    ledger.require_role(conn, company_id, actor, frozenset({"owner", "accountant", "reader", "auditor"}))
    draft, info = build(conn, company_id, year, term)
    t = info["term"]
    posted = ledger.vat_settlement_voucher(conn, company_id, year, term)
    if posted:
        status = "posted"
    elif oslo_today() <= t.end:
        status = "term_not_ended"
    elif draft is None:
        status = "nothing"
    else:
        status = "ready"
    names = {r["account"]: r["name"] for r in info["rows"]}
    return {
        "year": year, "term": term, "label": t.label, "date": t.end, "status": status,
        "voucher": posted,
        "lines": [{"account": ln.account, "name": names.get(ln.account, "Oppgjørskonto merverdiavgift"),
                   "amount_ore": ln.amount_ore} for ln in (draft.lines if draft else [])],
        # Positivt = skal betales, negativt = til gode (samme fortegn som MVA-meldingen).
        "to_pay_ore": -info["total"],
        "content_hash": content_hash(draft) if draft else None,
    }


def post(conn: Conn, company_id: UUID, actor: UUID, year: int, term: int, seen_hash: str, confirm: bool) -> dict:
    if not confirm:
        raise ValidationFailed("Bekreft MVA-oppgjøret", code="confirm_required")
    ledger.require_role(conn, company_id, actor, ledger.POSTING_ROLES)
    conn.execute("select pg_advisory_xact_lock(hashtextextended(%s, 0))", [f"vat_term:{company_id}"])
    current = get(conn, company_id, actor, year, term)
    if current["status"] == "posted":
        raise Conflict("MVA-oppgjøret for terminen er allerede bokført", code="settlement_exists")
    if current["status"] == "term_not_ended":
        raise ValidationFailed("Terminen er ikke over ennå", code="term_not_ended")
    if current["status"] == "nothing":
        raise ValidationFailed("Ingen MVA å gjøre opp i terminen", code="nothing_to_settle")
    draft, _ = build(conn, company_id, year, term)
    assert draft is not None
    if content_hash(draft) != seen_hash:
        raise Conflict("Beløpene er endret siden du så dem. Kontroller på nytt.", code="content_changed")
    approval = ledger.create_approval(conn, company_id=company_id, actor=actor, kind="manual", request=draft)
    key = ledger.vat_settlement_key(year, term)
    earlier = conn.execute(
        "select count(*)::int as n from bokbuzz.vouchers where company_id = %s"
        " and (idempotency_key = %s or starts_with(idempotency_key, %s))",
        [company_id, key, key + ":"]).fetchone()["n"]
    v = ledger.post_voucher(conn, company_id=company_id, actor=actor, request=draft, approval_id=approval,
                            idempotency_key=f"{key}:{earlier + 1}" if earlier else key)
    audit.record(conn, company_id=company_id, actor=actor, event_type="vat_settlement.posted",
                 entity_type="voucher", entity_id=v.id, payload={"year": year, "term": term})
    return get(conn, company_id, actor, year, term)
