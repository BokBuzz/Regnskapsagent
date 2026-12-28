"""SAF-T Financial (norsk standard revisjonsfil), versjon 1.40.

Skatteetaten: 1.40 kan brukes nå og er eneste gyldige format fra 1. januar 2027; 1.30 kan
brukes ut 2026. Filen leveres bare når Skatteetaten ber om den. Skjemaet ligger i
tests/fixtures/saft og testene validerer hver generert fil mot det.

Prinsipper:
- Bare lesing fra hovedboken. Beløp i øre blir kroner med to desimaler.
- Inngående saldo per konto = alt før utvalget starter. Resultatkontoer (3000–8999) nullstilles
  ved årsskiftet; tidligere års resultat legges til egenkapitalkontoen så filen går i null
  (inntil årsoppgjøret bokfører dette selv). Inngående balanse (serie IB) datert første dag i
  utvalget regnes med i inngående saldo og står ikke som transaksjon.
- MVA-informasjon står på grunnlagslinjen med grunnlag og MVA-beløp fra MVA-linjen.
- Kundereskontro: kunder med fakturaer, og CustomerID på 1500-linjer fra faktura og innbetaling.

VERIFISER med regnskapsfører og Skatteetatens validator før første levering:
GroupingCategory/GroupingCode (næringsspesifikasjonens kategori og kode per konto, se yearend/naering.py),
plassering av MVA-informasjon, og behandling av inngående balanse.
"""

from __future__ import annotations

import xml.etree.ElementTree as ET
from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal
from uuid import UUID

from ..db import Conn
from ..errors import ValidationFailed
from ..ledger import service as ledger
from ..ledger.money import oslo_today

NS = "urn:StandardAuditFile-Taxation-Financial:NO"
VERSION = "1.40"
SOFTWARE = ("Bokbuzz", "Bokbuzz regnskap", "1.0")
GROUPING_CATEGORY = {"AS": "RF-1167", "ENK": "RF-1175"}  # VERIFISER
EQUITY_ACCOUNT = "2050"
RECEIVABLES = "1500"
JOURNAL_NAMES = {"B": "Bilag", "R": "Reverseringer", "IB": "Inngående balanse"}
READ_ROLES = frozenset({"owner", "accountant", "reader", "auditor"})


def _kr(ore: int) -> str:
    return str((Decimal(ore) / 100).quantize(Decimal("0.01")))


def _period(year: int, month_from: int, month_to: int) -> tuple[date, date]:
    if not (1 <= month_from <= month_to <= 12):
        raise ValidationFailed("Ugyldig periode", code="invalid_period")
    end = date(year + (month_to == 12), month_to % 12 + 1, 1) - timedelta(days=1)
    return date(year, month_from, 1), end


def _sub(parent: ET.Element, tag: str, text: str | int | None = None) -> ET.Element:
    el = ET.SubElement(parent, f"{{{NS}}}{tag}")
    if text is not None:
        el.text = str(text)
    return el


def _opening_balances(conn: Conn, company_id: UUID, start: date) -> dict[str, int]:
    """Saldo ved starten av utvalget, med resultatkontoene nullstilt ved årsskiftet."""
    year_start = date(start.year, 1, 1)
    rows = conn.execute(
        "select l.account_number as a,"
        " coalesce(sum(l.amount_ore) filter (where v.voucher_date < %s), 0)::bigint as before_year,"
        " coalesce(sum(l.amount_ore) filter (where v.voucher_date >= %s), 0)::bigint as this_year"
        " from bokbuzz.voucher_lines l join bokbuzz.vouchers v on v.id = l.voucher_id"
        " where l.company_id = %s and (v.voucher_date < %s or (v.series = %s and v.voucher_date = %s))"
        " group by l.account_number",
        [year_start, year_start, company_id, start, ledger.OPENING_SERIES, start]).fetchall()
    out: dict[str, int] = defaultdict(int)
    for r in rows:
        if "3000" <= r["a"] <= "8999":
            out[r["a"]] += r["this_year"]           # bare hittil i år
            out[EQUITY_ACCOUNT] += r["before_year"]  # tidligere års resultat til egenkapital
        else:
            out[r["a"]] += r["before_year"] + r["this_year"]
    return dict(out)


def collect(conn: Conn, company_id: UUID, actor: UUID, year: int, month_from: int = 1,
            month_to: int = 12) -> dict:
    """Henter alt filen trenger, og kontrollene som vises før nedlasting."""
    ledger.require_role(conn, company_id, actor, READ_ROLES)
    start, end = _period(year, month_from, month_to)
    company = conn.execute("select * from bokbuzz.companies where id = %s", [company_id]).fetchone()
    settings = conn.execute("select * from bokbuzz.invoice_settings where company_id = %s",
                            [company_id]).fetchone()
    vouchers = conn.execute(
        "select * from bokbuzz.vouchers where company_id = %s and voucher_date between %s and %s"
        " and not (series = %s and voucher_date = %s) order by series, year, number",
        [company_id, start, end, ledger.OPENING_SERIES, start]).fetchall()
    ids = [v["id"] for v in vouchers]
    lines = conn.execute(
        "select * from bokbuzz.voucher_lines where voucher_id = any(%s) order by voucher_id, line_no",
        [ids]).fetchall() if ids else []
    by_voucher: dict[UUID, list[dict]] = defaultdict(list)
    for ln in lines:
        by_voucher[ln["voucher_id"]].append(ln)

    opening = _opening_balances(conn, company_id, start)
    movement: dict[str, int] = defaultdict(int)
    for ln in lines:
        movement[ln["account_number"]] += ln["amount_ore"]
    used = set(opening) | set(movement)
    accounts = conn.execute(
        "select a.number, a.name, a.saft_standard_account, a.grouping_code, g.category as grouping_category"
        " from bokbuzz.accounts a left join bokbuzz.grouping_codes g on g.code = a.grouping_code"
        " where a.company_id = %s and a.number = any(%s) order by a.number", [company_id, sorted(used)]).fetchall()

    # Kundereskontro: hvilket bilag hører til hvilken kunde
    voucher_customer: dict[UUID, int] = {}
    for r in conn.execute(
        "select i.voucher_id as v, c.customer_no from bokbuzz.invoices i"
        " join bokbuzz.customers c on c.id = i.customer_id where i.company_id = %s and i.voucher_id is not null"
        " union all select p.voucher_id, c.customer_no from bokbuzz.invoice_payments p"
        " join bokbuzz.invoices i on i.id = p.invoice_id join bokbuzz.customers c on c.id = i.customer_id"
        " where p.company_id = %s", [company_id, company_id]).fetchall():
        voucher_customer[r["v"]] = r["customer_no"]
    # Reverseringen av en innbetaling hører til samme kunde som innbetalingen
    for r in conn.execute("select id, reverses_voucher_id as original from bokbuzz.vouchers"
                          " where company_id = %s and reverses_voucher_id is not null", [company_id]).fetchall():
        if r["original"] in voucher_customer:
            voucher_customer[r["id"]] = voucher_customer[r["original"]]
    customers = conn.execute("select * from bokbuzz.customers where company_id = %s order by customer_no",
                             [company_id]).fetchall()
    cust_open: dict[int, int] = defaultdict(int)
    cust_move: dict[int, int] = defaultdict(int)
    for r in conn.execute(
        "select l.amount_ore, v.id as v, v.voucher_date from bokbuzz.voucher_lines l"
        " join bokbuzz.vouchers v on v.id = l.voucher_id where l.company_id = %s and l.account_number = %s"
        " and v.voucher_date <= %s", [company_id, RECEIVABLES, end]).fetchall():
        no = voucher_customer.get(r["v"])
        if no is None:
            continue
        (cust_open if r["voucher_date"] < start else cust_move)[no] += r["amount_ore"]
    active_customers = [c for c in customers if c["customer_no"] in cust_open or c["customer_no"] in cust_move]

    vat_codes = conn.execute(
        "select distinct c.code, c.description, c.direction from bokbuzz.voucher_lines l"
        " join bokbuzz.vat_codes c on c.code = l.vat_code where l.voucher_id = any(%s) order by c.code",
        [ids]).fetchall() if ids else []
    rates = {}
    for c in vat_codes:
        r = conn.execute("select rate_bp from bokbuzz.vat_rates where code = %s and valid_from <= %s"
                         " and (valid_to is null or valid_to >= %s) order by valid_from desc limit 1",
                         [c["code"], end, start]).fetchone()
        rates[c["code"]] = r["rate_bp"] if r else 0

    checks = []
    total_open = sum(opening.values())
    if total_open != 0:
        checks.append({"severity": "error", "message": f"Inngående saldoer går ikke i null ({_kr(total_open)})."})
    if not settings or not settings["address_line"]:
        checks.append({"severity": "warning",
                       "message": "Selskapets adresse mangler. Legg den inn under fakturainnstillinger."})
    if any(a["grouping_code"] is None for a in accounts):
        checks.append({"severity": "info",
                       "message": "Grupperingskoder er satt automatisk fra kontonummeret. Regnskapsfører bør "
                                  "kontrollere dem før filen leveres."})
    if end >= oslo_today():
        checks.append({"severity": "info", "message": "Utvalget gjelder et år som ikke er avsluttet."})

    debit = sum(ln["amount_ore"] for ln in lines if ln["amount_ore"] > 0)
    return {
        "company": company, "settings": settings, "start": start, "end": end,
        "vouchers": vouchers, "lines": by_voucher, "opening": opening, "movement": dict(movement),
        "accounts": accounts, "customers": active_customers, "cust_open": cust_open, "cust_move": cust_move,
        "voucher_customer": voucher_customer, "vat_codes": vat_codes, "rates": rates, "checks": checks,
        "summary": {"from": start, "to": end, "transactions": len(vouchers), "lines": len(lines),
                    "accounts": len(accounts), "customers": len(active_customers),
                    "total_debit_ore": debit, "total_credit_ore": debit, "version": VERSION},
    }


def summary(conn: Conn, company_id: UUID, actor: UUID, year: int, month_from: int = 1, month_to: int = 12) -> dict:
    d = collect(conn, company_id, actor, year, month_from, month_to)
    return {**d["summary"], "checks": d["checks"]}


def _balance(parent: ET.Element, prefix: str, ore: int) -> None:
    _sub(parent, f"{prefix}{'Debit' if ore >= 0 else 'Credit'}Balance", _kr(abs(ore)))


def _amount(parent: ET.Element, tag: str, ore: int) -> None:
    _sub(_sub(parent, tag), "Amount", _kr(ore))


def _address(parent: ET.Element, street: str | None, postcode: str | None, city: str | None) -> None:
    a = _sub(parent, "Address")
    if street:
        _sub(a, "StreetName", street[:256])
    if city:
        _sub(a, "City", city)
    if postcode:
        _sub(a, "PostalCode", postcode)
    _sub(a, "Country", "NO")


def build_xml(conn: Conn, company_id: UUID, actor: UUID, year: int, month_from: int = 1, month_to: int = 12,
              *, contact_name: str, created: date | None = None) -> bytes:
    first, _, last = contact_name.strip().rpartition(" ")
    if not first or not last:
        raise ValidationFailed("Oppgi kontaktperson med fornavn og etternavn", code="contact_name_required")
    d = collect(conn, company_id, actor, year, month_from, month_to)
    if any(c["severity"] == "error" for c in d["checks"]):
        raise ValidationFailed(next(c["message"] for c in d["checks"] if c["severity"] == "error"),
                               code="saft_not_balanced")
    company, settings = d["company"], d["settings"]
    ET.register_namespace("", NS)
    root = ET.Element(f"{{{NS}}}AuditFile")

    h = _sub(root, "Header")
    _sub(h, "AuditFileVersion", VERSION)
    _sub(h, "AuditFileCountry", "NO")
    _sub(h, "AuditFileDateCreated", (created or oslo_today()).isoformat())
    _sub(h, "SoftwareCompanyName", SOFTWARE[0])
    _sub(h, "SoftwareID", SOFTWARE[1])
    _sub(h, "SoftwareVersion", SOFTWARE[2])
    c = _sub(h, "Company")
    _sub(c, "RegistrationNumber", company["orgnr"])
    _sub(c, "Name", company["name"])
    if settings:
        _address(c, settings["address_line"], settings["postcode"], settings["city"])
    ct = _sub(c, "Contact")
    p = _sub(ct, "ContactPerson")
    _sub(p, "FirstName", first[:35])
    _sub(p, "LastName", last[:70])
    if settings and settings["phone"]:
        _sub(ct, "Telephone", settings["phone"][:18])
    if settings and settings["email"]:
        _sub(ct, "Email", settings["email"])
    if company["vat_registered"]:
        tr = _sub(c, "TaxRegistration")
        _sub(tr, "TaxRegistrationNumber", f"{company['orgnr']}MVA")
        _sub(tr, "TaxAuthority", "Skatteetaten")
    if settings and settings["bank_account"]:
        _sub(_sub(c, "BankAccount"), "BankAccountNumber", settings["bank_account"])
    _sub(h, "DefaultCurrencyCode", "NOK")
    sc = _sub(h, "SelectionCriteria")
    _sub(sc, "PeriodStart", d["start"].month)
    _sub(sc, "PeriodStartYear", d["start"].year)
    _sub(sc, "PeriodEnd", d["end"].month)
    _sub(sc, "PeriodEndYear", d["end"].year)
    _sub(h, "TaxAccountingBasis", "A")

    mf = _sub(root, "MasterFiles")
    gla = _sub(mf, "GeneralLedgerAccounts")
    category = GROUPING_CATEGORY.get(company["org_form"], "RF-1167")
    for a in d["accounts"]:
        el = _sub(gla, "Account")
        _sub(el, "AccountID", a["number"])
        _sub(el, "AccountDescription", a["name"])
        if a["grouping_category"]:  # næringsspesifikasjonens kategori og kode (Skatteetatens kodeliste)
            _sub(el, "GroupingCategory", a["grouping_category"])
            _sub(el, "GroupingCode", a["grouping_code"])
        else:
            _sub(el, "GroupingCategory", category)
            _sub(el, "GroupingCode", a["number"][:4])
        _sub(el, "AccountType", "GL")
        o = d["opening"].get(a["number"], 0)
        _balance(el, "Opening", o)
        _balance(el, "Closing", o + d["movement"].get(a["number"], 0))
    if d["customers"]:
        cs = _sub(mf, "Customers")
        for cu in d["customers"]:
            el = _sub(cs, "Customer")
            if cu["orgnr"]:
                _sub(el, "RegistrationNumber", cu["orgnr"])
            _sub(el, "Name", cu["name"])
            _address(el, cu["address_line"], cu["postcode"], cu["city"])
            _sub(el, "CustomerID", cu["customer_no"])
            ba = _sub(el, "BalanceAccount")
            _sub(ba, "AccountID", RECEIVABLES)
            o = d["cust_open"].get(cu["customer_no"], 0)
            _balance(ba, "Opening", o)
            _balance(ba, "Closing", o + d["cust_move"].get(cu["customer_no"], 0))
    if d["vat_codes"]:
        tt = _sub(mf, "TaxTable")
        te = _sub(tt, "TaxTableEntry")
        _sub(te, "TaxType", "MVA")
        _sub(te, "Description", "Merverdiavgift")
        for v in d["vat_codes"]:
            cd = _sub(te, "TaxCodeDetails")
            _sub(cd, "TaxCode", v["code"])
            _sub(cd, "Description", v["description"][:256])
            _sub(cd, "TaxPercentage", str(Decimal(d["rates"][v["code"]]) / 100))
            _sub(cd, "Country", "NO")
            _sub(cd, "StandardTaxCode", v["code"])
            _sub(cd, "BaseRate", "100")

    gle = _sub(root, "GeneralLedgerEntries")
    _sub(gle, "NumberOfEntries", len(d["vouchers"]))
    _sub(gle, "TotalDebit", _kr(d["summary"]["total_debit_ore"]))
    _sub(gle, "TotalCredit", _kr(d["summary"]["total_credit_ore"]))
    journals: dict[str, list[dict]] = defaultdict(list)
    for v in d["vouchers"]:
        journals[v["series"]].append(v)
    for series, vs in journals.items():
        j = _sub(gle, "Journal")
        _sub(j, "JournalID", series)
        _sub(j, "Description", JOURNAL_NAMES.get(series, series))
        _sub(j, "Type", "GL")
        for v in vs:
            t = _sub(j, "Transaction")
            _sub(t, "TransactionID", f"{v['series']}{v['number']}-{v['year']}")
            _sub(t, "Period", v["voucher_date"].month)
            _sub(t, "PeriodYear", v["voucher_date"].year)
            _sub(t, "TransactionDate", v["voucher_date"].isoformat())
            _sub(t, "Description", v["description"][:256])
            posted = v["posted_at"].date().isoformat()
            _sub(t, "SystemEntryDate", posted)
            _sub(t, "GLPostingDate", posted)
            cust = d["voucher_customer"].get(v["id"])
            vlines = d["lines"][v["id"]]
            vat_for = {ln["vat_base_line_no"]: ln["amount_ore"] for ln in vlines if ln["vat_base_line_no"]}
            for ln in vlines:
                el = _sub(t, "Line")
                _sub(el, "RecordID", ln["line_no"])
                _sub(el, "AccountID", ln["account_number"])
                if cust is not None and ln["account_number"] == RECEIVABLES:
                    _sub(el, "CustomerID", cust)
                _sub(el, "Description", (ln["description"] or v["description"])[:256])
                amt = ln["amount_ore"]
                _amount(el, "DebitAmount" if amt > 0 else "CreditAmount", abs(amt))
                if ln["vat_code"] and not ln["vat_base_line_no"]:
                    ti = _sub(el, "TaxInformation")
                    _sub(ti, "TaxType", "MVA")
                    _sub(ti, "TaxCode", ln["vat_code"])
                    _sub(ti, "TaxPercentage", str(Decimal(d["rates"].get(ln["vat_code"], 0)) / 100))
                    _sub(ti, "TaxBase", _kr(abs(amt)))
                    vat = vat_for.get(ln["line_no"], 0)
                    _amount(ti, "DebitTaxAmount" if vat > 0 else "CreditTaxAmount", abs(vat))
    ET.indent(root, space="  ")
    return b'<?xml version="1.0" encoding="UTF-8"?>\n' + ET.tostring(root, encoding="utf-8")


def filename(orgnr: str, start: date, end: date) -> str:
    return f"SAF-T_Financial_{orgnr}_{start:%Y%m}-{end:%Y%m}.xml"
