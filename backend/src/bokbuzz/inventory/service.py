"""Lager: antall per vare fra lagerbevegelser, lagerverdi og bokføring av beholdningsendring.

Metode (periodisk, vanlig for små foretak): innkjøp av varer føres som varekjøp (4000/4300) som før.
Bokbuzz holder oversikt over antall: varemottak legger til, utstedte fakturaer trekker fra og
kreditnotaer legger tilbake. Varetelling setter antallet til det som faktisk står på lageret.
Lagerverdien er antall × gjennomsnittlig innkjøpspris (vektet snitt av varemottak, ellers varens
innkjøpspris). Når brukeren ber om det, bokføres forskjellen mellom lagerverdien og saldoen på
1460 Varelager mot 4090 Beholdningsendring, etter at brukeren har sett beløpet og bekreftet.

Bevegelser endres aldri. Feil rettes med en ny justering, slik at alt kan spores."""

from __future__ import annotations

from datetime import date
from uuid import UUID

from .. import audit
from ..db import Conn
from ..errors import Conflict, NotFound, ValidationFailed
from ..ledger import service as ledger
from ..ledger.models import DraftLine, VoucherDraft, content_hash
from ..ledger.money import oslo_today
from ..ledger.service import POSTING_ROLES, require_role

READ_ROLES = frozenset({"owner", "accountant", "reader", "auditor"})
INVENTORY_ACCOUNT = "1460"
CHANGE_ACCOUNT = "4090"
MANUAL_KINDS = frozenset({"receipt", "adjustment", "count"})


def _product(conn: Conn, company_id: UUID, product_id: UUID) -> dict:
    row = conn.execute("select * from bokbuzz.products where company_id = %s and id = %s",
                       [company_id, product_id]).fetchone()
    if not row:
        raise NotFound("Varen finnes ikke")
    if not row["stock_item"]:
        raise ValidationFailed("Varen er ikke lagerført", code="not_stock_item")
    return row


def _value(qty_milli: int, receipt_qty: int, receipt_value: int, cost_price_ore: int | None) -> tuple[int, int]:
    """Gir (snittpris per enhet i øre, lagerverdi i øre). Negativt antall gir verdi 0."""
    if receipt_qty > 0:
        avg = (receipt_value * 1000 + receipt_qty // 2) // receipt_qty
        value = (max(qty_milli, 0) * receipt_value + receipt_qty // 2) // receipt_qty
    else:
        avg = cost_price_ore or 0
        value = (max(qty_milli, 0) * avg + 500) // 1000
    return avg, value


def stock(conn: Conn, company_id: UUID, as_of: date) -> list[dict]:
    rows = conn.execute(
        "select p.id, p.name, p.unit, p.unit_price_ore, p.cost_price_ore, p.active,"
        " coalesce(sum(m.quantity_milli), 0)::bigint as quantity_milli,"
        " coalesce(sum(m.quantity_milli) filter (where m.kind = 'receipt'), 0)::bigint as receipt_qty,"
        " coalesce(sum((m.quantity_milli * m.unit_cost_ore + 500) / 1000) filter (where m.kind = 'receipt'),"
        "   0)::bigint as receipt_value,"
        " max(m.movement_date) filter (where m.kind = 'count') as last_count"
        " from bokbuzz.products p left join bokbuzz.stock_movements m"
        "   on m.product_id = p.id and m.movement_date <= %s"
        " where p.company_id = %s and p.stock_item group by p.id order by p.name",
        [as_of, company_id]).fetchall()
    out = []
    for r in rows:
        avg, value = _value(r["quantity_milli"], r["receipt_qty"], r["receipt_value"], r["cost_price_ore"])
        out.append({"product_id": r["id"], "name": r["name"], "unit": r["unit"], "active": r["active"],
                    "unit_price_ore": r["unit_price_ore"], "quantity_milli": r["quantity_milli"],
                    "avg_cost_ore": avg, "value_ore": value, "last_count": r["last_count"]})
    return out


def _ledger_balance(conn: Conn, company_id: UUID, as_of: date) -> int:
    return conn.execute(
        "select coalesce(sum(l.amount_ore), 0)::bigint as s from bokbuzz.voucher_lines l"
        " join bokbuzz.vouchers v on v.id = l.voucher_id"
        " where l.company_id = %s and l.account_number = %s and v.voucher_date <= %s",
        [company_id, INVENTORY_ACCOUNT, as_of]).fetchone()["s"]


def _key(as_of: date, booked_ore: int | None = None) -> str:
    """Nøkkelen tar med saldoen på 1460 før føringen: et dobbelt klikk gir samme bilag, mens en ny
    endring samme dag (etter en ny telling) gir et nytt bilag."""
    base = f"inventory_change:{as_of.isoformat()}"
    return base if booked_ore is None else f"{base}:{booked_ore}"


def _draft(as_of: date, difference: int) -> VoucherDraft | None:
    if difference == 0:
        return None
    text = "Økt varelager" if difference > 0 else "Redusert varelager"
    return VoucherDraft(
        voucher_date=as_of, description=f"Beholdningsendring varelager per {as_of.strftime('%d.%m.%Y')}",
        lines=[DraftLine(account=INVENTORY_ACCOUNT, amount_ore=difference, description=text),
               DraftLine(account=CHANGE_ACCOUNT, amount_ore=-difference, description=text)])


def overview(conn: Conn, company_id: UUID, actor: UUID, as_of: date | None = None) -> dict:
    require_role(conn, company_id, actor, READ_ROLES)
    as_of = as_of or oslo_today()
    items = stock(conn, company_id, as_of)
    total = sum(i["value_ore"] for i in items)
    booked = _ledger_balance(conn, company_id, as_of)
    draft = _draft(as_of, total - booked)
    posted = conn.execute(
        "select id, series, number, year, voucher_date from bokbuzz.vouchers where company_id = %s"
        " and idempotency_key like %s order by posted_at desc, number desc limit 1",
        [company_id, _key(as_of) + ":%"]).fetchone()
    if as_of > oslo_today():
        status = "future"
    elif draft is None:
        status = "posted" if posted else "in_balance"
    else:
        status = "ready"
    return {
        "as_of": as_of, "items": items, "value_ore": total, "booked_ore": booked,
        "difference_ore": total - booked, "status": status, "voucher": posted,
        "negative": [i["name"] for i in items if i["quantity_milli"] < 0],
        "content_hash": content_hash(draft) if draft else None,
    }


def movements(conn: Conn, company_id: UUID, actor: UUID, product_id: UUID) -> list[dict]:
    require_role(conn, company_id, actor, READ_ROLES)
    _product(conn, company_id, product_id)
    return conn.execute(
        "select m.*, i.number as invoice_number, i.kind as invoice_kind from bokbuzz.stock_movements m"
        " left join bokbuzz.invoices i on i.id = m.invoice_id"
        " where m.company_id = %s and m.product_id = %s order by m.movement_date desc, m.created_at desc",
        [company_id, product_id]).fetchall()


def add_movement(conn: Conn, *, company_id: UUID, actor: UUID, product_id: UUID, kind: str, movement_date: date,
                 quantity_milli: int, unit_cost_ore: int | None, note: str | None) -> dict:
    """Varemottak (antall og innkjøpspris), justering (± antall, med begrunnelse) eller varetelling
    (talt antall; bevegelsen blir forskjellen fra det Bokbuzz hadde)."""
    require_role(conn, company_id, actor, POSTING_ROLES)
    if kind not in MANUAL_KINDS:
        raise ValidationFailed("Ukjent lagerbevegelse", code="invalid_kind")
    if movement_date > oslo_today():
        raise ValidationFailed("Datoen kan ikke være fram i tid", code="future_date")
    product = _product(conn, company_id, product_id)
    conn.execute("select pg_advisory_xact_lock(hashtextextended(%s, 0))", [f"stock:{product_id}"])
    note = (note or "").strip() or None
    if kind == "receipt":
        if quantity_milli <= 0:
            raise ValidationFailed("Antall må være større enn null", code="invalid_quantity")
        if unit_cost_ore is None:
            unit_cost_ore = product["cost_price_ore"]
        if unit_cost_ore is None:
            raise ValidationFailed("Oppgi innkjøpspris per enhet", code="cost_required")
        qty = quantity_milli
    elif kind == "adjustment":
        if quantity_milli == 0:
            raise ValidationFailed("Justeringen kan ikke være null", code="invalid_quantity")
        if not note:
            raise ValidationFailed("Skriv hvorfor lageret justeres", code="note_required")
        qty, unit_cost_ore = quantity_milli, None
    else:
        if quantity_milli < 0:
            raise ValidationFailed("Talt antall kan ikke være negativt", code="invalid_quantity")
        have = conn.execute(
            "select coalesce(sum(quantity_milli), 0)::bigint as q from bokbuzz.stock_movements"
            " where company_id = %s and product_id = %s and movement_date <= %s",
            [company_id, product_id, movement_date]).fetchone()["q"]
        qty, unit_cost_ore = quantity_milli - have, None
    row = conn.execute(
        "insert into bokbuzz.stock_movements (company_id, product_id, movement_date, kind, quantity_milli,"
        " unit_cost_ore, note, created_by) values (%s, %s, %s, %s, %s, %s, %s, %s) returning *",
        [company_id, product_id, movement_date, kind, qty, unit_cost_ore, note, actor]).fetchone()
    audit.record(conn, company_id=company_id, actor=actor, event_type=f"stock.{kind}",
                 entity_type="product", entity_id=product_id,
                 payload={"movement_id": str(row["id"]), "date": movement_date.isoformat(),
                          "quantity_milli": qty, "counted_milli": quantity_milli if kind == "count" else None,
                          "unit_cost_ore": unit_cost_ore, "note": note})
    return row


def record_invoice(conn: Conn, *, company_id: UUID, actor: UUID, invoice: dict, lines: list[dict]) -> None:
    """Kalles når en faktura eller kreditnota utstedes: lagerførte varer trekkes fra (eller legges tilbake)."""
    ids = list({ln["product_id"] for ln in lines if ln.get("product_id")})
    if not ids:
        return
    stocked = {r["id"] for r in conn.execute(
        "select id from bokbuzz.products where company_id = %s and stock_item and id = any(%s)",
        [company_id, ids]).fetchall()}
    kind = "credit" if invoice["kind"] == "credit_note" else "sale"
    for ln in lines:
        if ln.get("product_id") in stocked and ln["quantity_milli"] != 0:
            conn.execute(
                "insert into bokbuzz.stock_movements (company_id, product_id, movement_date, kind, quantity_milli,"
                " invoice_id, created_by) values (%s, %s, %s, %s, %s, %s, %s)",
                [company_id, ln["product_id"], invoice["issue_date"], kind, -ln["quantity_milli"], invoice["id"],
                 actor])


def post_change(conn: Conn, company_id: UUID, actor: UUID, as_of: date, seen_hash: str, confirm: bool) -> dict:
    if not confirm:
        raise ValidationFailed("Bekreft beholdningsendringen", code="confirm_required")
    require_role(conn, company_id, actor, POSTING_ROLES)
    conn.execute("select pg_advisory_xact_lock(hashtextextended(%s, 0))", [f"inventory_change:{company_id}"])
    current = overview(conn, company_id, actor, as_of)
    if current["status"] == "future":
        raise ValidationFailed("Datoen kan ikke være fram i tid", code="future_date")
    if current["status"] == "in_balance":
        raise ValidationFailed("Lagerverdien stemmer allerede med regnskapet", code="nothing_to_post")
    if current["content_hash"] != seen_hash:
        raise Conflict("Lagerverdien er endret siden du så den. Kontroller på nytt.", code="content_changed")
    draft = _draft(as_of, current["difference_ore"])
    assert draft is not None
    approval = ledger.create_approval(conn, company_id=company_id, actor=actor, kind="manual", request=draft)
    v = ledger.post_voucher(conn, company_id=company_id, actor=actor, request=draft, approval_id=approval,
                            idempotency_key=_key(as_of, current["booked_ore"]))
    audit.record(conn, company_id=company_id, actor=actor, event_type="inventory_change.posted",
                 entity_type="voucher", entity_id=v.id,
                 payload={"as_of": as_of.isoformat(), "value_ore": current["value_ore"],
                          "difference_ore": current["difference_ore"]})
    return overview(conn, company_id, actor, as_of)
