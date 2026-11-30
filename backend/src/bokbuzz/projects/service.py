"""Prosjekter, timeføring og «Fakturer timer».

Prosjekt er en dimensjon på bilagslinjer og fakturalinjer. Rapporten leser hovedboken, så tallene
er de samme som i regnskapet. Timer faktureres ved å lage et vanlig fakturautkast som brukeren
kontrollerer og utsteder selv."""

from __future__ import annotations

from datetime import date
from uuid import UUID

from .. import audit
from ..db import Conn
from ..errors import Conflict, NotFound, ValidationFailed
from ..invoicing import service as invoicing
from ..ledger.service import POSTING_ROLES, require_role

READ_ROLES = frozenset({"owner", "accountant", "reader", "auditor"})
TIME_ROLES = frozenset({"owner", "accountant"})


def _project(conn: Conn, company_id: UUID, project_id: UUID) -> dict:
    row = conn.execute("select * from bokbuzz.projects where company_id = %s and id = %s",
                       [company_id, project_id]).fetchone()
    if not row:
        raise NotFound("Prosjektet finnes ikke")
    return row


def _check_customer(conn: Conn, company_id: UUID, customer_id: UUID | None) -> None:
    if customer_id and not conn.execute("select 1 from bokbuzz.customers where company_id = %s and id = %s",
                                        [company_id, customer_id]).fetchone():
        raise NotFound("Kunden finnes ikke")


def list_projects(conn: Conn, company_id: UUID, actor: UUID) -> list[dict]:
    require_role(conn, company_id, actor, READ_ROLES)
    return conn.execute(
        "select p.*, c.name as customer_name,"
        " coalesce((select sum(minutes) from bokbuzz.time_entries t where t.project_id = p.id), 0)::int"
        "   as minutes_total,"
        " coalesce((select sum(minutes) from bokbuzz.time_entries t where t.project_id = p.id and t.billable"
        "   and t.invoice_id is null), 0)::int as minutes_unbilled,"
        " coalesce((select -sum(l.amount_ore) from bokbuzz.voucher_lines l where l.company_id = p.company_id"
        "   and l.project_id = p.id and l.account_number between '3000' and '8999'), 0)::bigint as result_ore"
        " from bokbuzz.projects p left join bokbuzz.customers c on c.id = p.customer_id"
        " where p.company_id = %s order by p.status, p.number desc", [company_id]).fetchall()


def create_project(conn: Conn, *, company_id: UUID, actor: UUID, data: dict) -> dict:
    require_role(conn, company_id, actor, POSTING_ROLES)
    _check_customer(conn, company_id, data.get("customer_id"))
    conn.execute("select pg_advisory_xact_lock(hashtext('projects:' || %s::text))", [company_id])
    number = conn.execute("select coalesce(max(number), 0) + 1 as n from bokbuzz.projects where company_id = %s",
                          [company_id]).fetchone()["n"]
    row = conn.execute(
        "insert into bokbuzz.projects (company_id, number, name, customer_id, hourly_rate_ore, created_by)"
        " values (%s, %s, %s, %s, %s, %s) returning *",
        [company_id, number, data["name"], data.get("customer_id"), data.get("hourly_rate_ore"), actor]).fetchone()
    audit.record(conn, company_id=company_id, actor=actor, event_type="project.created",
                 entity_type="project", entity_id=row["id"], payload={"number": number, "name": data["name"]})
    return row


def update_project(conn: Conn, *, company_id: UUID, actor: UUID, project_id: UUID, data: dict) -> dict:
    require_role(conn, company_id, actor, POSTING_ROLES)
    _project(conn, company_id, project_id)
    _check_customer(conn, company_id, data.get("customer_id"))
    row = conn.execute(
        "update bokbuzz.projects set name = %s, customer_id = %s, hourly_rate_ore = %s, status = %s"
        " where company_id = %s and id = %s returning *",
        [data["name"], data.get("customer_id"), data.get("hourly_rate_ore"), data.get("status", "active"),
         company_id, project_id]).fetchone()
    audit.record(conn, company_id=company_id, actor=actor, event_type="project.updated",
                 entity_type="project", entity_id=project_id,
                 payload={"name": row["name"], "status": row["status"]})
    return row


def report(conn: Conn, company_id: UUID, actor: UUID, project_id: UUID, date_from: date, date_to: date) -> dict:
    """Resultat for prosjektet: inntekter og kostnader per konto fra hovedboken, pluss timer."""
    require_role(conn, company_id, actor, READ_ROLES)
    p = _project(conn, company_id, project_id)
    rows = conn.execute(
        "select l.account_number as account, a.name, sum(l.amount_ore)::bigint as amount_ore"
        " from bokbuzz.voucher_lines l join bokbuzz.vouchers v on v.id = l.voucher_id"
        " join bokbuzz.accounts a on a.company_id = l.company_id and a.number = l.account_number"
        " where l.company_id = %s and l.project_id = %s and v.voucher_date between %s and %s"
        "   and l.account_number between '3000' and '8999'"
        " group by l.account_number, a.name order by l.account_number",
        [company_id, project_id, date_from, date_to]).fetchall()
    income = [{**r, "amount_ore": -r["amount_ore"]} for r in rows if r["account"] < "4000"]
    costs = [r for r in rows if r["account"] >= "4000"]
    hours = conn.execute(
        "select coalesce(sum(minutes), 0)::int as total,"
        " coalesce(sum(minutes) filter (where billable), 0)::int as billable,"
        " coalesce(sum(minutes) filter (where billable and invoice_id is null), 0)::int as unbilled"
        " from bokbuzz.time_entries where company_id = %s and project_id = %s and work_date between %s and %s",
        [company_id, project_id, date_from, date_to]).fetchone()
    income_total = sum(r["amount_ore"] for r in income)
    cost_total = sum(r["amount_ore"] for r in costs)
    return {"project": p, "from": date_from, "to": date_to, "income": income, "costs": costs,
            "income_ore": income_total, "cost_ore": cost_total, "result_ore": income_total - cost_total,
            "minutes": hours}


# ---------------------------------------------------------------------------
# Timer
# ---------------------------------------------------------------------------
def list_time(conn: Conn, company_id: UUID, actor: UUID, project_id: UUID | None,
              date_from: date | None, date_to: date | None) -> list[dict]:
    require_role(conn, company_id, actor, READ_ROLES)
    return conn.execute(
        "select t.*, p.name as project_name, p.number as project_number, m.email as user_email,"
        " i.status as invoice_status, i.number as invoice_number"
        " from bokbuzz.time_entries t join bokbuzz.projects p on p.id = t.project_id"
        " left join bokbuzz.company_members m on m.company_id = t.company_id and m.user_id = t.user_id"
        " left join bokbuzz.invoices i on i.id = t.invoice_id"
        " where t.company_id = %s and (%s::uuid is null or t.project_id = %s)"
        "   and (%s::date is null or t.work_date >= %s) and (%s::date is null or t.work_date <= %s)"
        " order by t.work_date desc, t.created_at desc limit 1000",
        [company_id, project_id, project_id, date_from, date_from, date_to, date_to]).fetchall()


def add_time(conn: Conn, *, company_id: UUID, actor: UUID, data: dict) -> dict:
    require_role(conn, company_id, actor, TIME_ROLES)
    p = _project(conn, company_id, data["project_id"])
    if p["status"] != "active":
        raise Conflict("Prosjektet er avsluttet", code="project_closed")
    row = conn.execute(
        "insert into bokbuzz.time_entries (company_id, project_id, user_id, work_date, minutes, description,"
        " billable) values (%s, %s, %s, %s, %s, %s, %s) returning *",
        [company_id, p["id"], actor, data["work_date"], data["minutes"], data.get("description"),
         data.get("billable", True)]).fetchone()
    return row


def _editable_time(conn: Conn, company_id: UUID, actor: UUID, entry_id: UUID) -> dict:
    role = require_role(conn, company_id, actor, TIME_ROLES)
    row = conn.execute("select * from bokbuzz.time_entries where company_id = %s and id = %s for update",
                       [company_id, entry_id]).fetchone()
    if not row:
        raise NotFound("Timeføringen finnes ikke")
    if row["invoice_id"] is not None:
        raise Conflict("Timene er lagt på en faktura og kan ikke endres", code="time_invoiced")
    if role != "owner" and row["user_id"] != actor:
        raise Conflict("Du kan bare endre dine egne timer", code="not_own_time")
    return row


def update_time(conn: Conn, *, company_id: UUID, actor: UUID, entry_id: UUID, data: dict) -> dict:
    _editable_time(conn, company_id, actor, entry_id)
    return conn.execute(
        "update bokbuzz.time_entries set work_date = %s, minutes = %s, description = %s, billable = %s"
        " where id = %s returning *",
        [data["work_date"], data["minutes"], data.get("description"), data.get("billable", True), entry_id]
    ).fetchone()


def delete_time(conn: Conn, *, company_id: UUID, actor: UUID, entry_id: UUID) -> None:
    _editable_time(conn, company_id, actor, entry_id)
    conn.execute("delete from bokbuzz.time_entries where id = %s", [entry_id])


def invoice_hours(conn: Conn, *, company_id: UUID, actor: UUID, project_id: UUID, up_to: date | None) -> dict:
    """Lager ett fakturautkast med prosjektets ufakturerte, fakturerbare timer (én linje per beskrivelse)."""
    require_role(conn, company_id, actor, POSTING_ROLES)
    p = _project(conn, company_id, project_id)
    if p["customer_id"] is None:
        raise ValidationFailed("Prosjektet mangler kunde", code="project_no_customer")
    if not p["hourly_rate_ore"]:
        raise ValidationFailed("Prosjektet mangler timepris", code="project_no_rate")
    entries = conn.execute(
        "select * from bokbuzz.time_entries where company_id = %s and project_id = %s and billable"
        " and invoice_id is null and (%s::date is null or work_date <= %s) order by work_date for update",
        [company_id, project_id, up_to, up_to]).fetchall()
    if not entries:
        raise Conflict("Ingen ufakturerte timer", code="no_unbilled_time")
    groups: dict[str, int] = {}
    for e in entries:
        key = (e["description"] or "Arbeid").strip()[:200]
        groups[key] = groups.get(key, 0) + e["minutes"]
    first, last = entries[0]["work_date"], entries[-1]["work_date"]
    period = f"{first:%d.%m.%Y}–{last:%d.%m.%Y}" if first != last else f"{first:%d.%m.%Y}"
    company = conn.execute("select vat_registered from bokbuzz.companies where id = %s", [company_id]).fetchone()
    lines = [{"description": f"{p['name']}: {desc} ({period})"[:300],
              "quantity_milli": round(minutes * 1000 / 60), "unit": "time",
              "unit_price_ore": p["hourly_rate_ore"], "vat_code": "3" if company["vat_registered"] else None,
              "project_id": p["id"]} for desc, minutes in groups.items()]
    inv = invoicing.create_draft(conn, company_id=company_id, actor=actor,
                                 data={"customer_id": p["customer_id"], "lines": lines,
                                       "our_reference": f"Prosjekt {p['number']}"})
    conn.execute("update bokbuzz.time_entries set invoice_id = %s where id = any(%s)",
                 [inv["invoice"]["id"], [e["id"] for e in entries]])
    audit.record(conn, company_id=company_id, actor=actor, event_type="project.hours_invoiced",
                 entity_type="project", entity_id=project_id,
                 payload={"invoice_id": str(inv["invoice"]["id"]), "entries": len(entries),
                          "minutes": sum(e["minutes"] for e in entries)})
    return inv
