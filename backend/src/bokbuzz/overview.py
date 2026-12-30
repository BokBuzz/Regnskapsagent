"""Oversikt for eieren: «Trygt å bruke», oppgaver som venter, frister og resultat per måned.

Alt er lesing fra hovedboken og køene. Ingenting her bokfører eller endrer data.

«Trygt å bruke» = disponible bankmidler minus det som allerede tilhører andre:
skyldig MVA, skattetrekk som ikke står på skattetrekkskontoen, arbeidsgiveravgift,
skyldig lønn, leverandørgjeld og et anslag på skatt av resultatet hittil i år.
Skatteanslaget er grovt og merkes alltid som anslag i appen.
"""

from __future__ import annotations

from datetime import date
from uuid import UUID

from .db import Conn
from .deadlines import aga_due, next_workday
from .invoicing.service import PAYMENT_ACTIVE
from .vat.return_draft import Term

# Disponible bankkontoer: kontanter og bank, men ikke skattetrekkskontoen (1950).
CASH_ACCOUNTS = ("1900", "1920")
WITHHOLDING_BANK = "1950"

# Skatteanslag i basispunkter av positivt resultat hittil i år.
# AS: selskapsskatt 22 %. ENK: grovt anslag som dekker 22 % alminnelig inntekt pluss
# trygdeavgift og trinnskatt for et typisk overskudd. VERIFISER med regnskapsfører.
TAX_ESTIMATE_BP = {"AS": 2200, "ENK": 3500}


def _balances(conn: Conn, company_id: UUID, date_from: date | None, date_to: date) -> dict[str, int]:
    rows = conn.execute(
        "select l.account_number as account, sum(l.amount_ore)::bigint as b"
        " from bokbuzz.voucher_lines l join bokbuzz.vouchers v on v.id = l.voucher_id"
        " where l.company_id = %s and (%s::date is null or v.voucher_date >= %s) and v.voucher_date <= %s"
        " group by l.account_number",
        [company_id, date_from, date_from, date_to],
    ).fetchall()
    return {r["account"]: r["b"] for r in rows}


def _sum(bal: dict[str, int], lo: int, hi: int) -> int:
    return sum(v for k, v in bal.items() if lo <= int(k[:4]) <= hi)


def _owed(bal: dict[str, int], *accounts: str) -> int:
    """Gjeld er kreditsaldo (negativ). Returnerer skyldig beløp som positivt tall, aldri under null."""
    return max(0, -sum(bal.get(a, 0) for a in accounts))


def _next_vat_deadline(kind: str, on: date) -> dict | None:
    candidates = []
    for year in (on.year - 1, on.year):
        for term in range(1, 2 if kind == "annual" else 7):
            t = Term(year, term, kind)
            if t.due >= on:
                candidates.append(t)
    if not candidates:
        return None
    t = min(candidates, key=lambda x: x.due)
    return {"kind": "vat_return", "title": "MVA-melding", "detail": t.label, "due": t.due,
            "year": t.year, "term": t.term}


def _next_payroll_term_deadline(on: date) -> dict:
    for year in (on.year - 1, on.year):
        for term in range(1, 7):
            due = aga_due(year, term)
            if due >= on:
                return {"kind": "withholding", "title": "Arbeidsgiveravgift",
                        "detail": f"termin {term} {year}", "due": due, "year": year, "term": term}
    raise AssertionError("unreachable")


def _next_a_melding(on: date) -> dict:
    due = next_workday(date(on.year, on.month, 5))
    if due < on:
        due = next_workday(date(on.year + (on.month == 12), on.month % 12 + 1, 5))
    prev = date(due.year - (due.month == 1), (due.month - 2) % 12 + 1, 1)
    return {"kind": "a_melding", "title": "A-melding", "detail": f"for {prev:%m.%Y}", "due": due}


def compute(conn: Conn, company_id: UUID, on: date) -> dict:
    company = conn.execute("select org_form, vat_registered, vat_term from bokbuzz.companies where id = %s",
                           [company_id]).fetchone()

    total = _balances(conn, company_id, None, on)
    year = _balances(conn, company_id, date(on.year, 1, 1), on)

    cash = sum(total.get(a, 0) for a in CASH_ACCOUNTS)
    vat_net = -_sum(total, 2700, 2740)  # positivt = skyldig, negativt = til gode
    withholding = max(0, _owed(total, "2600") - max(0, total.get(WITHHOLDING_BANK, 0)))

    income = -_sum(year, 3000, 3999)
    costs = _sum(year, 4000, 7999)
    result = -_sum(year, 3000, 8799)  # uten resultatdisponering (8800–8999)
    rate = TAX_ESTIMATE_BP.get(company["org_form"], 2200)
    # Etter avslutning er skatten vedtatt i oppgjøret. Ikke legg på et nytt
    # anslag på resultatet etter skatt, heller ikke når godkjent skatt er null.
    tax_closed = company["org_form"] == "AS" and on == date(on.year, 12, 31) and bool(conn.execute(
        "select 1 from bokbuzz.year_closings where company_id = %s and year = %s",
        [company_id, on.year],
    ).fetchone())
    tax_booked = _sum(year, 8300, 8399) if company["org_form"] == "AS" else 0
    extra = max(0, max(0, result + tax_booked) * rate // 10000 - max(0, tax_booked))
    tax_estimate = _owed(total, "2500") + (0 if tax_closed else extra)

    reserves = [
        {"key": "vat", "label": "MVA", "amount_ore": max(0, vat_net)},
        {"key": "withholding", "label": "Skattetrekk", "amount_ore": withholding},
        {"key": "aga", "label": "Arbeidsgiveravgift", "amount_ore": _owed(total, "2770")},
        {"key": "salary", "label": "Skyldig lønn", "amount_ore": _owed(total, "2930")},
        {"key": "suppliers", "label": "Leverandørgjeld", "amount_ore": _owed(total, "2400")},
        {"key": "tax", "label": "Skyldig skatt" if tax_closed else "Skatt (anslag)",
         "amount_ore": tax_estimate, "estimate": not tax_closed},
    ]
    reserved = sum(r["amount_ore"] for r in reserves)

    rows = conn.execute(
        "select extract(month from v.voucher_date)::int as m,"
        " coalesce(sum(l.amount_ore) filter (where l.account_number between '3000' and '3999'), 0)::bigint as inc,"
        " coalesce(sum(l.amount_ore) filter (where l.account_number between '4000' and '8799'), 0)::bigint as cost"
        " from bokbuzz.voucher_lines l join bokbuzz.vouchers v on v.id = l.voucher_id"
        " where l.company_id = %s and v.voucher_date between %s and %s group by 1",
        [company_id, date(on.year, 1, 1), on],
    ).fetchall()
    by_month = {r["m"]: r for r in rows}
    months = []
    for m in range(1, on.month + 1):
        r = by_month.get(m)
        inc, cost = (-r["inc"], r["cost"]) if r else (0, 0)
        months.append({"month": m, "income_ore": inc, "costs_ore": cost, "result_ore": inc - cost})

    counts = conn.execute(
        "select"
        " (select count(*) from bokbuzz.proposals where company_id = %s and status = 'pending')::int as pending,"
        " (select count(*) from bokbuzz.proposals where company_id = %s and status = 'needs_manual')::int as manual,"
        " (select count(*) from bokbuzz.bank_matches where company_id = %s and status = 'suggested')::int as matches,"
        " (select count(*) from bokbuzz.employees where company_id = %s"
        "   and (end_date is null or end_date >= %s))::int as employees",
        [company_id, company_id, company_id, company_id, on],
    ).fetchone()
    missing = conn.execute(
        "select count(*)::int as n from bokbuzz.bank_transactions t where t.company_id = %s"
        " and not exists (select 1 from bokbuzz.bank_matches m where m.transaction_id = t.id"
        "                 and m.status in ('confirmed', 'suggested'))"
        " and not exists (select 1 from bokbuzz.proposals p where p.bank_transaction_id = t.id"
        "                 and p.status in ('pending', 'needs_manual'))",
        [company_id],
    ).fetchone()["n"]

    receivables = conn.execute(
        "select count(*) filter (where i.due_date < %s)::int as overdue,"
        " coalesce(sum(i.gross_ore - i.paid), 0)::bigint as outstanding from ("
        "  select i.*, coalesce((select sum(p.amount_ore) from bokbuzz.invoice_payments p"
        f"   where p.invoice_id = i.id and {PAYMENT_ACTIVE}), 0) as paid from bokbuzz.invoices i"
        "  where i.company_id = %s and i.status = 'issued' and i.kind = 'invoice'"
        "  and not exists (select 1 from bokbuzz.invoices k where k.credits_invoice_id = i.id"
        "                  and k.status = 'issued')) i where i.paid < i.gross_ore",
        [on, company_id],
    ).fetchone()

    deadlines = []
    if company["vat_registered"]:
        d = _next_vat_deadline(company["vat_term"], on)
        if d:
            deadlines.append(d)
    if counts["employees"]:
        deadlines.append(_next_a_melding(on))
        deadlines.append(_next_payroll_term_deadline(on))
    deadlines.sort(key=lambda d: d["due"])
    for d in deadlines:
        d["days_left"] = (d["due"] - on).days

    return {
        "as_of": on,
        "org_form": company["org_form"],
        "safe_to_spend": {
            "cash_ore": cash,
            "reserved_ore": reserved,
            "available_ore": cash - reserved,
            "reserves": reserves,
            "vat_receivable_ore": max(0, -vat_net),
            "withholding_bank_ore": total.get(WITHHOLDING_BANK, 0),
            "tax_rate_bp": rate,
            "tax_closed": tax_closed,
        },
        "year": {"year": on.year, "income_ore": income, "costs_ore": costs, "result_ore": result, "months": months},
        "tasks": {"to_review": counts["pending"], "needs_manual": counts["manual"],
                  "bank_matches": counts["matches"], "missing_documents": missing,
                  "overdue_invoices": receivables["overdue"]},
        "receivables": {"outstanding_ore": receivables["outstanding"], "overdue_count": receivables["overdue"]},
        "deadlines": deadlines,
    }
