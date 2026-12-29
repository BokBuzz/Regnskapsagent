"""Fakturering: kunder, vareliste, fakturautkast, utstedelse med bokføring og KID, kreditnota og
innbetalinger.

Prinsipper (samme som resten av Bokbuzz):
- Et utkast kan endres fritt. Utstedelse er en eksplisitt handling: kunden ser nøyaktig det som blir
  bokført (hash), bekrefter, og fakturaen får løpende nummer uten hull og bokføres via post_voucher.
- Utstedte fakturaer er låst i databasen. Feil rettes med kreditnota, aldri ved å endre fakturaen.
- Status (ubetalt, forfalt, delbetalt, betalt, kreditert) avledes av data, den lagres ikke.
- Alle beløp er heltall i øre. Antall lagres i tusendeler (quantity_milli).
"""

from __future__ import annotations

import hashlib
import json
from datetime import date, timedelta
from uuid import UUID

from psycopg.types.json import Jsonb

from .. import audit
from ..db import Conn
from ..errors import Conflict, NotFound, ValidationFailed
from ..ledger import service as ledger
from ..ledger.models import DraftLine, VoucherDraft
from ..ledger.money import oslo_today, vat_amount
from ..ledger.service import POSTING_ROLES, require_role
from ..payroll.validation import valid_bank_account
from .kid import kid_for_invoice

RECEIVABLES = "1500"
SALES_VAT_CODES = frozenset({"3", "31", "33", "5", "6"})
READ_ROLES = frozenset({"owner", "accountant", "reader", "auditor"})


# ---------------------------------------------------------------------------
# Hjelpere
# ---------------------------------------------------------------------------
def line_net(quantity_milli: int, unit_price_ore: int) -> int:
    """Antall (tusendeler) ganger pris, avrundet til nærmeste øre, halv øre bort fra null."""
    product = quantity_milli * unit_price_ore
    rounded = (abs(product) + 500) // 1000
    return rounded if product >= 0 else -rounded


def _canonical_hash(obj: dict) -> str:
    blob = json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False, default=str)
    return hashlib.sha256(blob.encode()).hexdigest()


def _company(conn: Conn, company_id: UUID) -> dict:
    return conn.execute("select id, name, orgnr, org_form, vat_registered from bokbuzz.companies where id = %s",
                        [company_id]).fetchone()


def _income_accounts(conn: Conn, company_id: UUID, on: date) -> dict[str, dict]:
    rows = conn.execute(
        "select number, name, default_vat_code from bokbuzz.accounts where company_id = %s"
        " and number between '3000' and '3999' and active_from <= %s and (active_to is null or active_to >= %s)"
        " order by number", [company_id, on, on]).fetchall()
    return {r["number"]: r for r in rows}


def default_account_for(conn: Conn, company_id: UUID, vat_code: str | None, on: date) -> str:
    """Salgskonto som passer MVA-koden (3000 for 25 %, 3020 for 15 % osv.), ellers 3000."""
    if vat_code is None:
        return "3000"  # ikke MVA-registrert: vanlig salgsinntekt
    accounts = _income_accounts(conn, company_id, on)
    for number, acc in accounts.items():
        if acc["default_vat_code"] == vat_code and number < "3600":
            return number
    return "3000"


# ---------------------------------------------------------------------------
# Innstillinger
# ---------------------------------------------------------------------------
def get_settings(conn: Conn, company_id: UUID) -> dict | None:
    return conn.execute("select * from bokbuzz.invoice_settings where company_id = %s", [company_id]).fetchone()


def save_settings(conn: Conn, *, company_id: UUID, actor: UUID, data: dict) -> dict:
    require_role(conn, company_id, actor, POSTING_ROLES)
    if not valid_bank_account(data["bank_account"]):
        raise ValidationFailed("Kontonummeret er ikke gyldig (kontrollsiffer)", code="invalid_bank_account")
    cols = ["bank_account", "due_days", "email", "phone", "address_line", "postcode", "city", "footer_note"]
    row = conn.execute(
        f"insert into bokbuzz.invoice_settings (company_id, {', '.join(cols)})"
        f" values (%s, {', '.join(['%s'] * len(cols))})"
        f" on conflict (company_id) do update set {', '.join(f'{c} = excluded.{c}' for c in cols)}, updated_at = now()"
        " returning *", [company_id, *[data.get(c) for c in cols]]).fetchone()
    audit.record(conn, company_id=company_id, actor=actor, event_type="invoice.settings_saved",
                 entity_type="company", entity_id=company_id, payload={c: data.get(c) for c in cols})
    return row


# ---------------------------------------------------------------------------
# Kunder og varer
# ---------------------------------------------------------------------------
CUSTOMER_FIELDS = ["name", "orgnr", "email", "address_line", "postcode", "city"]
PRODUCT_FIELDS = ["name", "unit", "unit_price_ore", "vat_code", "account", "active", "stock_item", "cost_price_ore"]


# En innbetaling teller bare så lenge bilaget ikke er reversert.
PAYMENT_ACTIVE = "not exists (select 1 from bokbuzz.vouchers r where r.reverses_voucher_id = p.voucher_id)"


def list_customers(conn: Conn, company_id: UUID, actor: UUID) -> list[dict]:
    require_role(conn, company_id, actor, READ_ROLES)
    return conn.execute(
        "select c.*,"
        " coalesce((select sum(i.gross_ore) from bokbuzz.invoices i where i.customer_id = c.id"
        "   and i.status = 'issued'), 0)::bigint"
        " - coalesce((select sum(p.amount_ore) from bokbuzz.invoice_payments p join bokbuzz.invoices i"
        f"   on i.id = p.invoice_id where i.customer_id = c.id and {PAYMENT_ACTIVE}), 0)::bigint as balance_ore"
        " from bokbuzz.customers c where c.company_id = %s order by c.name", [company_id]).fetchall()


def create_customer(conn: Conn, *, company_id: UUID, actor: UUID, data: dict) -> dict:
    require_role(conn, company_id, actor, POSTING_ROLES)
    conn.execute("select pg_advisory_xact_lock(hashtextextended(%s, 0))", [f"customer_no:{company_id}"])
    no = conn.execute("select coalesce(max(customer_no), 10000) + 1 as n from bokbuzz.customers"
                      " where company_id = %s", [company_id]).fetchone()["n"]
    row = conn.execute(
        f"insert into bokbuzz.customers (company_id, customer_no, {', '.join(CUSTOMER_FIELDS)})"
        f" values (%s, %s, {', '.join(['%s'] * len(CUSTOMER_FIELDS))}) returning *",
        [company_id, no, *[data.get(f) for f in CUSTOMER_FIELDS]]).fetchone()
    audit.record(conn, company_id=company_id, actor=actor, event_type="customer.created",
                 entity_type="customer", entity_id=row["id"], payload={f: data.get(f) for f in CUSTOMER_FIELDS})
    return row


def update_customer(conn: Conn, *, company_id: UUID, actor: UUID, customer_id: UUID, data: dict) -> dict:
    require_role(conn, company_id, actor, POSTING_ROLES)
    row = conn.execute(
        f"update bokbuzz.customers set {', '.join(f'{f} = %s' for f in CUSTOMER_FIELDS)}"
        " where company_id = %s and id = %s returning *",
        [*[data.get(f) for f in CUSTOMER_FIELDS], company_id, customer_id]).fetchone()
    if not row:
        raise NotFound("Kunden finnes ikke")
    audit.record(conn, company_id=company_id, actor=actor, event_type="customer.updated",
                 entity_type="customer", entity_id=customer_id, payload={f: data.get(f) for f in CUSTOMER_FIELDS})
    return row


def _check_product(conn: Conn, company_id: UUID, data: dict) -> None:
    accounts = _income_accounts(conn, company_id, oslo_today())
    if data["account"] not in accounts:
        raise ValidationFailed(f"Konto {data['account']} er ikke en aktiv salgskonto", code="invalid_account")
    if data.get("vat_code") is not None and data["vat_code"] not in SALES_VAT_CODES:
        raise ValidationFailed("MVA-koden må være en kode for salg (3, 31, 33, 5 eller 6)", code="invalid_vat_code")


def list_products(conn: Conn, company_id: UUID, actor: UUID) -> list[dict]:
    require_role(conn, company_id, actor, READ_ROLES)
    return conn.execute("select * from bokbuzz.products where company_id = %s order by active desc, name",
                        [company_id]).fetchall()


def create_product(conn: Conn, *, company_id: UUID, actor: UUID, data: dict) -> dict:
    require_role(conn, company_id, actor, POSTING_ROLES)
    _check_product(conn, company_id, data)
    row = conn.execute(
        f"insert into bokbuzz.products (company_id, {', '.join(PRODUCT_FIELDS)})"
        f" values (%s, {', '.join(['%s'] * len(PRODUCT_FIELDS))}) returning *",
        [company_id, *[data.get(f) for f in PRODUCT_FIELDS]]).fetchone()
    audit.record(conn, company_id=company_id, actor=actor, event_type="product.created",
                 entity_type="product", entity_id=row["id"], payload={f: data.get(f) for f in PRODUCT_FIELDS})
    return row


def update_product(conn: Conn, *, company_id: UUID, actor: UUID, product_id: UUID, data: dict) -> dict:
    require_role(conn, company_id, actor, POSTING_ROLES)
    _check_product(conn, company_id, data)
    row = conn.execute(
        f"update bokbuzz.products set {', '.join(f'{f} = %s' for f in PRODUCT_FIELDS)}"
        " where company_id = %s and id = %s returning *",
        [*[data.get(f) for f in PRODUCT_FIELDS], company_id, product_id]).fetchone()
    if not row:
        raise NotFound("Varen finnes ikke")
    audit.record(conn, company_id=company_id, actor=actor, event_type="product.updated",
                 entity_type="product", entity_id=product_id, payload={f: data.get(f) for f in PRODUCT_FIELDS})
    return row


# ---------------------------------------------------------------------------
# Utkast
# ---------------------------------------------------------------------------
def _write_lines(conn: Conn, company_id: UUID, invoice_id: UUID, lines: list[dict], on: date,
                 vat_registered: bool) -> None:
    if not lines:
        raise ValidationFailed("Fakturaen må ha minst én linje", code="no_lines")
    accounts = _income_accounts(conn, company_id, on)
    conn.execute("delete from bokbuzz.invoice_lines where invoice_id = %s", [invoice_id])
    for i, ln in enumerate(lines, 1):
        vat_code = ln.get("vat_code") if vat_registered else None
        if vat_code is not None and vat_code not in SALES_VAT_CODES:
            raise ValidationFailed(f"Linje {i}: MVA-koden må være en kode for salg", code="invalid_vat_code")
        if vat_registered and vat_code is None:
            raise ValidationFailed(f"Linje {i}: velg MVA-sats", code="vat_code_missing")
        account = ln.get("account") or default_account_for(conn, company_id, vat_code, on)
        if account not in accounts:
            raise ValidationFailed(f"Linje {i}: konto {account} er ikke en aktiv salgskonto", code="invalid_account")
        net = line_net(ln["quantity_milli"], ln["unit_price_ore"])
        if net == 0:
            raise ValidationFailed(f"Linje {i}: beløpet blir 0", code="zero_line")
        conn.execute(
            "insert into bokbuzz.invoice_lines (invoice_id, company_id, line_no, product_id, description,"
            " quantity_milli, unit, unit_price_ore, vat_code, account, net_ore, project_id)"
            " values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
            [invoice_id, company_id, i, ln.get("product_id"), ln["description"], ln["quantity_milli"],
             ln.get("unit") or "stk", ln["unit_price_ore"], vat_code, account, net, ln.get("project_id")])


def create_draft(conn: Conn, *, company_id: UUID, actor: UUID, data: dict) -> dict:
    require_role(conn, company_id, actor, POSTING_ROLES)
    company = _company(conn, company_id)
    settings = get_settings(conn, company_id)
    issue = data.get("issue_date") or oslo_today()
    due = data.get("due_date") or issue + timedelta(days=settings["due_days"] if settings else 14)
    if due < issue:
        raise ValidationFailed("Forfallsdato kan ikke være før fakturadato", code="due_before_issue")
    if not conn.execute("select 1 from bokbuzz.customers where company_id = %s and id = %s",
                        [company_id, data["customer_id"]]).fetchone():
        raise NotFound("Kunden finnes ikke")
    row = conn.execute(
        "insert into bokbuzz.invoices (company_id, customer_id, issue_date, due_date, our_reference,"
        " their_reference, note, created_by) values (%s, %s, %s, %s, %s, %s, %s, %s) returning id",
        [company_id, data["customer_id"], issue, due, data.get("our_reference"), data.get("their_reference"),
         data.get("note"), actor]).fetchone()
    _write_lines(conn, company_id, row["id"], data["lines"], issue, company["vat_registered"])
    audit.record(conn, company_id=company_id, actor=actor, event_type="invoice.draft_created",
                 entity_type="invoice", entity_id=row["id"])
    return summary(conn, company_id, row["id"])


def _invoice(conn: Conn, company_id: UUID, invoice_id: UUID, *, lock: bool = False) -> dict:
    row = conn.execute(
        "select * from bokbuzz.invoices where company_id = %s and id = %s" + (" for update" if lock else ""),
        [company_id, invoice_id]).fetchone()
    if not row or row["status"] == "deleted":
        raise NotFound("Fakturaen finnes ikke")
    return row


def update_draft(conn: Conn, *, company_id: UUID, actor: UUID, invoice_id: UUID, data: dict) -> dict:
    require_role(conn, company_id, actor, POSTING_ROLES)
    inv = _invoice(conn, company_id, invoice_id, lock=True)
    if inv["status"] != "draft":
        raise Conflict("Fakturaen er utstedt og kan ikke endres. Bruk kreditnota.", code="invoice_locked")
    company = _company(conn, company_id)
    issue = data.get("issue_date") or inv["issue_date"]
    due = data.get("due_date") or inv["due_date"]
    if due < issue:
        raise ValidationFailed("Forfallsdato kan ikke være før fakturadato", code="due_before_issue")
    if not conn.execute("select 1 from bokbuzz.customers where company_id = %s and id = %s",
                        [company_id, data["customer_id"]]).fetchone():
        raise NotFound("Kunden finnes ikke")
    conn.execute(
        "update bokbuzz.invoices set customer_id = %s, issue_date = %s, due_date = %s, our_reference = %s,"
        " their_reference = %s, note = %s where id = %s",
        [data["customer_id"], issue, due, data.get("our_reference"), data.get("their_reference"),
         data.get("note"), invoice_id])
    _write_lines(conn, company_id, invoice_id, data["lines"], issue, company["vat_registered"])
    audit.record(conn, company_id=company_id, actor=actor, event_type="invoice.draft_updated",
                 entity_type="invoice", entity_id=invoice_id)
    return summary(conn, company_id, invoice_id)


def delete_draft(conn: Conn, *, company_id: UUID, actor: UUID, invoice_id: UUID) -> None:
    require_role(conn, company_id, actor, POSTING_ROLES)
    inv = _invoice(conn, company_id, invoice_id, lock=True)
    if inv["status"] != "draft":
        raise Conflict("Bare utkast kan slettes. Utstedte fakturaer krediteres.", code="invoice_locked")
    conn.execute("update bokbuzz.invoices set status = 'deleted' where id = %s", [invoice_id])
    # Timer som var lagt på utkastet blir ufakturerte igjen.
    conn.execute("update bokbuzz.time_entries set invoice_id = null where company_id = %s and invoice_id = %s",
                 [company_id, invoice_id])
    audit.record(conn, company_id=company_id, actor=actor, event_type="invoice.draft_deleted",
                 entity_type="invoice", entity_id=invoice_id)


# ---------------------------------------------------------------------------
# Oppsummering og status
# ---------------------------------------------------------------------------
def _lines(conn: Conn, invoice_id: UUID) -> list[dict]:
    return conn.execute("select * from bokbuzz.invoice_lines where invoice_id = %s order by line_no",
                        [invoice_id]).fetchall()


def _priced_lines(conn: Conn, lines: list[dict], on: date) -> list[dict]:
    out = []
    for ln in lines:
        vat = 0
        rate = 0
        if ln["vat_code"] is not None:
            rate, direction, _ = ledger.vat_rate_on(conn, ln["vat_code"], on)
            vat = vat_amount(ln["net_ore"], rate) if direction != "none" else 0
        out.append({**ln, "vat_rate_bp": rate, "vat_ore": vat, "gross_ore": ln["net_ore"] + vat})
    return out


def _voucher_draft(inv: dict, lines: list[dict], customer: dict, gross: int) -> VoucherDraft:
    """Faktura: kundefordring i debet, inntekt (med utgående MVA lagt til av hovedboken) i kredit.
    Kreditnota har negative linjer og blir dermed speilvendt."""
    label = "Kreditnota" if inv["kind"] == "credit_note" else "Faktura"
    number = f" {inv['number']}" if inv.get("number") else ""
    out = [DraftLine(account=ln["account"], amount_ore=-ln["net_ore"], vat_code=ln["vat_code"],
                     description=ln["description"][:300], project_id=ln.get("project_id")) for ln in lines]
    out.append(DraftLine(account=RECEIVABLES, amount_ore=gross, description=f"{customer['name']}"[:300]))
    return VoucherDraft(voucher_date=inv["issue_date"], description=f"{label}{number} {customer['name']}"[:500],
                        lines=out)


def _paid(conn: Conn, invoice_id: UUID) -> int:
    return conn.execute("select coalesce(sum(p.amount_ore), 0)::bigint as s from bokbuzz.invoice_payments p"
                        f" where p.invoice_id = %s and {PAYMENT_ACTIVE}", [invoice_id]).fetchone()["s"]


def derived_status(inv: dict, paid_ore: int, credited: bool, today: date) -> str:
    if inv["status"] != "issued":
        return inv["status"]
    if inv["kind"] == "credit_note":
        return "credit_note"
    if credited:
        return "credited"
    if paid_ore >= inv["gross_ore"]:
        return "paid"
    if paid_ore > 0:
        return "partly_paid"
    return "overdue" if inv["due_date"] < today else "unpaid"


def summary(conn: Conn, company_id: UUID, invoice_id: UUID) -> dict:
    inv = _invoice(conn, company_id, invoice_id)
    customer = conn.execute("select * from bokbuzz.customers where id = %s", [inv["customer_id"]]).fetchone()
    lines = _priced_lines(conn, _lines(conn, invoice_id), inv["issue_date"])
    net = sum(ln["net_ore"] for ln in lines)
    vat = sum(ln["vat_ore"] for ln in lines)
    gross = net + vat
    settings = get_settings(conn, company_id)
    company = _company(conn, company_id)
    warnings = []
    if inv["status"] == "draft":
        if not settings:
            warnings.append({"code": "settings_missing", "blocking": True,
                             "message": "Legg inn kontonummeret ditt under fakturainnstillinger før du utsteder."})
        if inv["kind"] == "invoice" and gross <= 0:
            warnings.append({"code": "not_positive", "blocking": True,
                             "message": "En faktura må ha positivt beløp. Bruk kreditnota for å redusere."})
        if not (customer["address_line"] and customer["postcode"] and customer["city"]) and not customer["email"]:
            warnings.append({"code": "customer_contact", "blocking": False,
                             "message": "Kunden mangler både adresse og e-post."})
    vd = _voucher_draft(inv, lines, customer, gross)
    content = {"customer": {k: customer[k] for k in ["id", "name", "orgnr", "address_line", "postcode", "city",
                                                     "email"]},
               "issue_date": inv["issue_date"], "due_date": inv["due_date"], "kind": inv["kind"],
               "our_reference": inv["our_reference"], "their_reference": inv["their_reference"], "note": inv["note"],
               "lines": [{k: ln[k] for k in ["description", "quantity_milli", "unit", "unit_price_ore", "vat_code",
                                            "account", "net_ore", "vat_ore"]} for ln in lines],
               "totals": [net, vat, gross]}
    paid = _paid(conn, invoice_id)
    credit = conn.execute("select id, number from bokbuzz.invoices where credits_invoice_id = %s and status = 'issued'",
                          [invoice_id]).fetchone()
    payments = conn.execute(
        "select p.*, v.series, v.number as voucher_number, v.year,"
        f" not {PAYMENT_ACTIVE} as reversed from bokbuzz.invoice_payments p"
        " join bokbuzz.vouchers v on v.id = p.voucher_id where p.invoice_id = %s order by p.paid_date",
        [invoice_id]).fetchall()
    original = None
    if inv["credits_invoice_id"]:
        original = conn.execute("select id, number from bokbuzz.invoices where id = %s",
                                [inv["credits_invoice_id"]]).fetchone()
    return {
        "invoice": inv,
        "status": derived_status(inv, paid, credit is not None, oslo_today()),
        "customer": inv["customer_snapshot"] or customer,
        "seller": inv["seller_snapshot"] or {**company, **(settings or {})},
        "lines": lines,
        "totals": {"net_ore": net, "vat_ore": vat, "gross_ore": gross,
                   "vat_by_rate": _vat_by_rate(lines)},
        "paid_ore": paid,
        "outstanding_ore": (inv["gross_ore"] - paid) if inv["status"] == "issued" and not credit else 0,
        "payments": payments,
        "credit_note": credit,
        "credits": original,
        "warnings": warnings,
        "voucher_draft": vd.model_dump(mode="json"),
        "content_hash": _canonical_hash(content),
    }


def _vat_by_rate(lines: list[dict]) -> list[dict]:
    groups: dict[tuple, dict] = {}
    for ln in lines:
        key = (ln["vat_code"], ln["vat_rate_bp"])
        g = groups.setdefault(key, {"vat_code": ln["vat_code"], "rate_bp": ln["vat_rate_bp"], "base_ore": 0,
                                    "vat_ore": 0})
        g["base_ore"] += ln["net_ore"]
        g["vat_ore"] += ln["vat_ore"]
    return list(groups.values())


def list_invoices(conn: Conn, company_id: UUID, actor: UUID) -> list[dict]:
    require_role(conn, company_id, actor, READ_ROLES)
    rows = conn.execute(
        "select i.*, c.name as customer_name, c.customer_no,"
        " coalesce((select sum(p.amount_ore) from bokbuzz.invoice_payments p where p.invoice_id = i.id"
        f"   and {PAYMENT_ACTIVE}), 0)::bigint"
        "   as paid_ore,"
        " exists (select 1 from bokbuzz.invoices k where k.credits_invoice_id = i.id and k.status = 'issued')"
        "   as credited,"
        " coalesce(i.gross_ore, (select sum(l.net_ore) from bokbuzz.invoice_lines l where l.invoice_id = i.id))"
        "   as amount_ore"
        " from bokbuzz.invoices i join bokbuzz.customers c on c.id = i.customer_id"
        " where i.company_id = %s and i.status <> 'deleted'"
        " order by (i.status = 'draft') desc, i.number desc nulls last, i.created_at desc limit 2000",
        [company_id]).fetchall()
    today = oslo_today()
    for r in rows:
        r["derived_status"] = derived_status(r, r["paid_ore"], r["credited"], today)
        r["outstanding_ore"] = (r["gross_ore"] - r["paid_ore"]) if r["derived_status"] in (
            "unpaid", "overdue", "partly_paid") else 0
    return rows


# ---------------------------------------------------------------------------
# Utstedelse og kreditnota
# ---------------------------------------------------------------------------
def _next_number(conn: Conn, company_id: UUID) -> int:
    return conn.execute(
        "insert into bokbuzz.invoice_counters as c (company_id, next_number) values (%s, 2)"
        " on conflict (company_id) do update set next_number = c.next_number + 1"
        " returning next_number - 1 as number", [company_id]).fetchone()["number"]


def _issue_locked(conn: Conn, *, company_id: UUID, actor: UUID, inv: dict, s: dict) -> dict:
    number = _next_number(conn, company_id)
    kid = kid_for_invoice(number) if inv["kind"] == "invoice" else None
    customer = conn.execute("select * from bokbuzz.customers where id = %s", [inv["customer_id"]]).fetchone()
    draft = _voucher_draft({**inv, "number": number}, s["lines"], customer, s["totals"]["gross_ore"])
    approval = ledger.create_approval(conn, company_id=company_id, actor=actor, kind="manual", request=draft)
    voucher = ledger.post_voucher(conn, company_id=company_id, actor=actor, request=draft, approval_id=approval,
                                  idempotency_key=f"invoice:{inv['id']}")
    settings = get_settings(conn, company_id)
    seller = {**_company(conn, company_id), **(settings or {})}
    seller.pop("updated_at", None)
    row = conn.execute(
        "update bokbuzz.invoices set status = 'issued', number = %s, kid = %s, customer_snapshot = %s,"
        " seller_snapshot = %s, net_ore = %s, vat_ore = %s, gross_ore = %s, content_hash = %s, voucher_id = %s,"
        " issued_by = %s, issued_at = now() where id = %s returning *",
        [number, kid, Jsonb({k: v for k, v in customer.items() if k != "created_at"}, dumps=_dumps),
         Jsonb(seller, dumps=_dumps), s["totals"]["net_ore"], s["totals"]["vat_ore"], s["totals"]["gross_ore"],
         s["content_hash"], voucher.id, actor, inv["id"]]).fetchone()
    from ..inventory import service as inventory  # unngår sirkulær import
    inventory.record_invoice(conn, company_id=company_id, actor=actor, invoice=row, lines=_lines(conn, inv["id"]))
    audit.record(conn, company_id=company_id, actor=actor, event_type=f"{inv['kind']}.issued",
                 entity_type="invoice", entity_id=inv["id"],
                 payload={"number": number, "kid": kid, "voucher_id": str(voucher.id),
                          "gross_ore": s["totals"]["gross_ore"], "content_hash": s["content_hash"]})
    return row


def _dumps(obj) -> str:
    return json.dumps(obj, default=str, ensure_ascii=False)


def issue(conn: Conn, *, company_id: UUID, actor: UUID, invoice_id: UUID, content_hash_seen: str,
          confirm: bool) -> dict:
    """Kunden utsteder nøyaktig den fakturaen hun så. Får nummer og KID og bokføres i samme transaksjon."""
    if confirm is not True:
        raise ValidationFailed("Utstedelse må bekreftes eksplisitt", code="confirm_required")
    require_role(conn, company_id, actor, POSTING_ROLES)
    inv = _invoice(conn, company_id, invoice_id, lock=True)
    if inv["status"] != "draft" or inv["kind"] != "invoice":
        raise Conflict("Fakturaen er allerede utstedt", code="invoice_locked")
    s = summary(conn, company_id, invoice_id)
    if any(w["blocking"] for w in s["warnings"]):
        raise ValidationFailed(next(w["message"] for w in s["warnings"] if w["blocking"]), code="invoice_has_problems")
    if s["content_hash"] != content_hash_seen:
        raise Conflict("Fakturaen er endret siden du så den. Se over på nytt.", code="invoice_changed")
    _issue_locked(conn, company_id=company_id, actor=actor, inv=inv, s=s)
    return summary(conn, company_id, invoice_id)


def credit(conn: Conn, *, company_id: UUID, actor: UUID, invoice_id: UUID, reason: str, credit_date: date | None,
           confirm: bool) -> dict:
    """Full kreditering: ny kreditnota med motsatte linjer, utstedt og bokført med en gang."""
    if confirm is not True:
        raise ValidationFailed("Kreditering må bekreftes eksplisitt", code="confirm_required")
    require_role(conn, company_id, actor, POSTING_ROLES)
    original = _invoice(conn, company_id, invoice_id, lock=True)
    if original["status"] != "issued" or original["kind"] != "invoice":
        raise Conflict("Bare utstedte fakturaer kan krediteres", code="not_creditable")
    if conn.execute("select 1 from bokbuzz.invoices where credits_invoice_id = %s and status = 'issued'",
                    [invoice_id]).fetchone():
        raise Conflict("Fakturaen er allerede kreditert", code="already_credited")
    on = credit_date or oslo_today()
    if on < original["issue_date"]:
        raise ValidationFailed("Kreditnota kan ikke dateres før fakturaen", code="credit_date")
    row = conn.execute(
        "insert into bokbuzz.invoices (company_id, kind, customer_id, issue_date, due_date, our_reference,"
        " their_reference, note, credits_invoice_id, credit_reason, created_by)"
        " values (%s, 'credit_note', %s, %s, %s, %s, %s, %s, %s, %s, %s) returning *",
        [company_id, original["customer_id"], on, on, original["our_reference"], original["their_reference"],
         f"Kreditnota for faktura {original['number']}", invoice_id, reason[:500], actor]).fetchone()
    for ln in _lines(conn, invoice_id):
        conn.execute(
            "insert into bokbuzz.invoice_lines (invoice_id, company_id, line_no, product_id, description,"
            " quantity_milli, unit, unit_price_ore, vat_code, account, net_ore, project_id)"
            " values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
            [row["id"], company_id, ln["line_no"], ln["product_id"], ln["description"], -ln["quantity_milli"],
             ln["unit"], ln["unit_price_ore"], ln["vat_code"], ln["account"], -ln["net_ore"], ln["project_id"]])
    s = summary(conn, company_id, row["id"])
    _issue_locked(conn, company_id=company_id, actor=actor, inv=row, s=s)
    return summary(conn, company_id, row["id"])


# ---------------------------------------------------------------------------
# Innbetalinger
# ---------------------------------------------------------------------------
def _outstanding(conn: Conn, inv: dict) -> int:
    credited = conn.execute("select 1 from bokbuzz.invoices where credits_invoice_id = %s and status = 'issued'",
                            [inv["id"]]).fetchone()
    return 0 if credited else inv["gross_ore"] - _paid(conn, inv["id"])


def register_payment(conn: Conn, *, company_id: UUID, actor: UUID, invoice_id: UUID, amount_ore: int,
                     paid_date: date, account: str, confirm: bool) -> dict:
    """Manuell innbetaling (f.eks. kontant eller når kontoutskriften ikke er importert): bank mot 1500."""
    if confirm is not True:
        raise ValidationFailed("Innbetalingen må bekreftes eksplisitt", code="confirm_required")
    require_role(conn, company_id, actor, POSTING_ROLES)
    inv = _invoice(conn, company_id, invoice_id, lock=True)
    if inv["status"] != "issued" or inv["kind"] != "invoice":
        raise Conflict("Innbetaling kan bare registreres på utstedte fakturaer", code="not_payable")
    outstanding = _outstanding(conn, inv)
    if amount_ore <= 0 or amount_ore > outstanding:
        raise ValidationFailed(f"Beløpet må være mellom 0,01 og utestående {outstanding / 100:.2f} kr",
                               code="invalid_amount")
    if paid_date < inv["issue_date"]:
        raise ValidationFailed("Betalingsdato kan ikke være før fakturadato", code="payment_date")
    if account not in ("1900", "1920"):
        raise ValidationFailed("Innbetalingen må føres på 1920 Bank eller 1900 Kontanter", code="invalid_account")
    customer = inv["customer_snapshot"]
    text = f"Innbetaling faktura {inv['number']} {customer['name']}"[:500]
    draft = VoucherDraft(voucher_date=paid_date, description=text,
                         lines=[DraftLine(account=account, amount_ore=amount_ore, description="Innbetaling"),
                                DraftLine(account=RECEIVABLES, amount_ore=-amount_ore,
                                          description=f"Faktura {inv['number']}")])
    approval = ledger.create_approval(conn, company_id=company_id, actor=actor, kind="manual", request=draft)
    n = conn.execute("select count(*)::int as n from bokbuzz.invoice_payments where invoice_id = %s",
                     [invoice_id]).fetchone()["n"]
    voucher = ledger.post_voucher(conn, company_id=company_id, actor=actor, request=draft, approval_id=approval,
                                  idempotency_key=f"invoice_payment:{invoice_id}:{n + 1}")
    _record_payment(conn, company_id=company_id, actor=actor, invoice_id=invoice_id, voucher_id=voucher.id,
                    amount_ore=amount_ore, paid_date=paid_date, method="manual")
    from ..bank import service as bank  # unngår sirkulær import
    bank.request_reconcile(conn, company_id, "posted", str(voucher.id))
    return summary(conn, company_id, invoice_id)


def _record_payment(conn: Conn, *, company_id: UUID, actor: UUID | None, invoice_id: UUID, voucher_id: UUID,
                    amount_ore: int, paid_date: date, method: str) -> None:
    conn.execute(
        "insert into bokbuzz.invoice_payments (company_id, invoice_id, voucher_id, amount_ore, paid_date, method,"
        " created_by) values (%s, %s, %s, %s, %s, %s, %s)",
        [company_id, invoice_id, voucher_id, amount_ore, paid_date, method, actor])
    audit.record(conn, company_id=company_id, actor=actor, event_type="invoice.payment_registered",
                 entity_type="invoice", entity_id=invoice_id,
                 payload={"voucher_id": str(voucher_id), "amount_ore": amount_ore, "method": method})


def require_open_kid_payment(conn: Conn, company_id: UUID, proposal: dict,
                             corrected: VoucherDraft | None) -> None:
    """Samme fakturalås som manuell betaling og kreditering, før godkjenning og bokføring."""
    inv = _invoice(conn, company_id, proposal["invoice_id"], lock=True)
    tx = conn.execute("select t.amount_ore, t.booking_date, t.reference, a.ledger_account"
                      " from bokbuzz.bank_transactions t join bokbuzz.bank_accounts a on a.id=t.bank_account_id"
                      " where t.company_id=%s and t.id=%s", [company_id, proposal["bank_transaction_id"]]).fetchone()
    if (not tx or inv["status"] != "issued" or inv["kind"] != "invoice"
            or not inv["kid"] or inv["kid"] != (tx["reference"] or "").strip()
            or tx["amount_ore"] <= 0 or tx["booking_date"] < inv["issue_date"]
            or _outstanding(conn, inv) != tx["amount_ore"]):
        raise Conflict("Fakturaen eller restbeløpet er endret. Kontroller banklinjen på nytt.",
                       code="payment_changed")
    draft = corrected or VoucherDraft.model_validate(proposal["draft"])
    expected = sorted([(tx["ledger_account"], tx["amount_ore"]), (RECEIVABLES, -tx["amount_ore"])])
    if (draft.voucher_date != tx["booking_date"] or any(line.vat_code for line in draft.lines)
            or sorted((line.account, line.amount_ore) for line in draft.lines) != expected):
        raise Conflict("Banklinjen og føringen er forskjellige. Avvis forslaget og avstem på nytt.",
                       code="payment_changed")


def record_payment_from_proposal(conn: Conn, *, company_id: UUID, actor: UUID, proposal: dict,
                                 voucher_id: UUID) -> None:
    """Når kunden har bokført et innbetalingsforslag fra banken, kobles bilaget til fakturaen.
    Beløpet hentes fra det bokførte bilaget (kunden kan ha rettet det)."""
    invoice_id = proposal.get("invoice_id")
    if not invoice_id:
        return
    row = conn.execute(
        "select coalesce(-sum(l.amount_ore), 0)::bigint as amount, v.voucher_date from bokbuzz.voucher_lines l"
        " join bokbuzz.vouchers v on v.id = l.voucher_id where l.voucher_id = %s and l.account_number = %s"
        " group by v.voucher_date", [voucher_id, RECEIVABLES]).fetchone()
    if not row or row["amount"] <= 0:
        return
    _record_payment(conn, company_id=company_id, actor=actor, invoice_id=invoice_id, voucher_id=voucher_id,
                    amount_ore=row["amount"], paid_date=row["voucher_date"], method="bank_kid")


def find_by_kid(conn: Conn, company_id: UUID, kid: str | None) -> dict | None:
    """Utstedt, ukreditert faktura med denne KID-en og utestående beløp."""
    if not kid:
        return None
    inv = conn.execute(
        "select * from bokbuzz.invoices where company_id = %s and kid = %s and status = 'issued'"
        " and kind = 'invoice'", [company_id, kid.strip()]).fetchone()
    if not inv:
        return None
    outstanding = _outstanding(conn, inv)
    return {**inv, "outstanding_ore": outstanding} if outstanding > 0 else None
