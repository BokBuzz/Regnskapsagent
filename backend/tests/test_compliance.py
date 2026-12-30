"""Fase 3: inngående balanse, MVA-oppgjør og SAF-T Financial 1.40."""

from __future__ import annotations

import uuid
from datetime import date
from pathlib import Path

import pytest
from conftest import auth, create_company, post_manual, simple_draft
from lxml import etree
from test_invoicing import customer, issued, settings

from bokbuzz.ledger.models import DraftLine, VoucherDraft

XSD = Path(__file__).parent / "fixtures" / "saft" / "Norwegian_SAF-T_Financial_Schema_v_1.40.xsd"
NS = {"s": "urn:StandardAuditFile-Taxation-Financial:NO"}


@pytest.fixture(scope="module")
def schema() -> etree.XMLSchema:
    return etree.XMLSchema(etree.parse(str(XSD)))


def sale(net_ore: int, on: date) -> VoucherDraft:
    return VoucherDraft(voucher_date=on, description="Salg", lines=[
        DraftLine(account="3000", amount_ore=-net_ore, vat_code="3"),
        DraftLine(account="1920", amount_ore=net_ore + net_ore // 4),
    ])


def balances(client, company, user, on="2026-12-31"):
    r = client.get(f"/companies/{company}/reports/trial-balance", params={"from": "2026-01-01",
                                                                          "to": on}, headers=auth(user))
    assert r.status_code == 200, r.text
    return {x["account"]: x["balance_ore"] for x in r.json()["accounts"]}


# ---------------------------------------------------------------------------
# Inngående balanse
# ---------------------------------------------------------------------------
OPENING = [{"account": "1920", "amount_ore": 15_000_000}, {"account": "1500", "amount_ore": 2_500_000},
           {"account": "2400", "amount_ore": -1_200_000}, {"account": "2050", "amount_ore": -16_300_000}]


def preview_opening(client, company, user, lines=OPENING, year=2026):
    return client.post(f"/companies/{company}/opening-balance/{year}/preview", json={"lines": lines},
                       headers=auth(user))


def post_opening(client, company, user, lines=OPENING, year=2026, content_hash=None):
    h = content_hash or preview_opening(client, company, user, lines, year).json()["content_hash"]
    return client.post(f"/companies/{company}/opening-balance/{year}",
                       json={"lines": lines, "content_hash": h, "confirm": True}, headers=auth(user))


def test_opening_balance_posts_in_ib_series(client, company, user):
    p = preview_opening(client, company, user)
    assert p.status_code == 200, p.text
    assert p.json()["debit_ore"] == 17_500_000
    r = post_opening(client, company, user)
    assert r.status_code == 201, r.text
    d = r.json()
    assert d["voucher"]["series"] == "IB" and d["voucher"]["number"] == 1
    assert d["voucher"]["voucher_date"] == "2026-01-01"
    assert {ln["account"]: ln["amount_ore"] for ln in d["lines"]} == {x["account"]: x["amount_ore"] for x in OPENING}
    # Bare én gjeldende IB per år
    again = post_opening(client, company, user)
    assert again.status_code == 409 and again.json()["error"] == "opening_exists"


def test_opening_balance_rules(client, company, user):
    unbalanced = OPENING[:-1] + [{"account": "2050", "amount_ore": -16_000_000}]
    r = preview_opening(client, company, user, unbalanced)
    assert r.status_code == 422 and r.json()["error"] == "unbalanced"
    r = preview_opening(client, company, user, [{"account": "1920", "amount_ore": 100},
                                                {"account": "3000", "amount_ore": -100}])
    assert r.status_code == 422  # resultatkonto avvises allerede i skjemaet
    r = post_opening(client, company, user, content_hash="0" * 64)
    assert r.status_code == 409 and r.json()["error"] == "content_changed"
    r = client.post(f"/companies/{company}/opening-balance/2026", headers=auth(user), json={
        "lines": OPENING, "content_hash": "0" * 64, "confirm": False})
    assert r.status_code == 422


def test_reader_cannot_post_opening_balance(client, company, user, admin):
    from conftest import add_member
    reader = uuid.uuid4()
    add_member(admin, company, reader, "reader")
    assert client.get(f"/companies/{company}/opening-balance/2026", headers=auth(reader)).status_code == 200
    assert preview_opening(client, company, reader).status_code == 403


# ---------------------------------------------------------------------------
# MVA-oppgjør
# ---------------------------------------------------------------------------
def vat_company(app_db, user):
    return create_company(app_db, user, year=2026, org_form="AS", modules=())


def test_vat_settlement_moves_term_vat_to_2740(client, app_db, user):
    company = vat_company(app_db, user)
    post_manual(app_db, company, user, sale(1_000_000, date(2026, 1, 10)))          # 2 500 utgående
    post_manual(app_db, company, user, simple_draft(200_000, date(2026, 2, 3)))     # 500 inngående
    post_manual(app_db, company, user, sale(400_000, date(2026, 3, 5)))             # neste termin

    base = f"/companies/{company}/vat-returns/2026/1/settlement"
    s = client.get(base, headers=auth(user)).json()
    assert s["status"] == "ready" and s["date"] == "2026-02-28"
    assert s["to_pay_ore"] == 200_000
    assert {ln["account"]: ln["amount_ore"] for ln in s["lines"]} == {"2700": 250_000, "2710": -50_000,
                                                                     "2740": -200_000}
    melding = client.get(f"/companies/{company}/vat-returns/2026/1", headers=auth(user)).json()
    assert melding["total_ore"] == s["to_pay_ore"]

    r = client.post(base, json={"content_hash": s["content_hash"], "confirm": True}, headers=auth(user))
    assert r.status_code == 201, r.text
    assert r.json()["status"] == "posted"
    b = balances(client, company, user, "2026-02-28")
    assert b.get("2700", 0) == 0 and b.get("2710", 0) == 0 and b["2740"] == -200_000
    # MVA-meldingen er uendret etter oppgjøret, og oppgjøret kan ikke føres to ganger
    assert client.get(f"/companies/{company}/vat-returns/2026/1", headers=auth(user)).json()["total_ore"] == 200_000
    again = client.post(base, json={"content_hash": s["content_hash"], "confirm": True}, headers=auth(user))
    assert again.status_code == 409


def test_vat_settlement_needs_ended_term_and_fresh_hash(client, app_db, user, monkeypatch):
    # Siste dagen i terminen er den fortsatt åpen, uansett når testene kjøres.
    monkeypatch.setattr("bokbuzz.compliance.vat_settlement.oslo_today", lambda: date(2026, 12, 31))
    company = vat_company(app_db, user)
    post_manual(app_db, company, user, sale(100_000, date(2026, 12, 1)))
    s = client.get(f"/companies/{company}/vat-returns/2026/6/settlement", headers=auth(user)).json()
    assert s["status"] == "term_not_ended"
    r = client.post(f"/companies/{company}/vat-returns/2026/6/settlement",
                    json={"content_hash": s["content_hash"], "confirm": True}, headers=auth(user))
    assert r.status_code == 422 and r.json()["error"] == "term_not_ended"

    post_manual(app_db, company, user, sale(100_000, date(2026, 1, 5)))
    s = client.get(f"/companies/{company}/vat-returns/2026/1/settlement", headers=auth(user)).json()
    post_manual(app_db, company, user, sale(100_000, date(2026, 1, 6)))  # endring etter at brukeren så beløpet
    r = client.post(f"/companies/{company}/vat-returns/2026/1/settlement",
                    json={"content_hash": s["content_hash"], "confirm": True}, headers=auth(user))
    assert r.status_code == 409 and r.json()["error"] == "content_changed"
    empty = client.get(f"/companies/{company}/vat-returns/2026/2/settlement", headers=auth(user)).json()
    assert empty["status"] == "nothing" and empty["content_hash"] is None


# ---------------------------------------------------------------------------
# SAF-T
# ---------------------------------------------------------------------------
def saft(client, company, user, year=2026, **params):
    return client.get(f"/companies/{company}/saft/{year}/xml", params={"contact": "Kari Nordmann", **params},
                      headers=auth(user))


def test_saft_file_is_valid_and_balanced(client, app_db, user, schema):
    company = vat_company(app_db, user)
    assert post_opening(client, company, user).status_code == 201
    settings(client, company, user)
    cust = customer(client, company, user)
    issued(client, company, user, cust=cust)
    post_manual(app_db, company, user, sale(1_000_000, date(2026, 1, 10)))
    post_manual(app_db, company, user, simple_draft(200_000, date(2026, 2, 3)))

    summary = client.get(f"/companies/{company}/saft/2026", headers=auth(user)).json()
    assert summary["version"] == "1.40" and summary["customers"] == 1
    assert not [c for c in summary["checks"] if c["severity"] == "error"]

    r = saft(client, company, user)
    assert r.status_code == 200, r.text
    assert "SAF-T_Financial_" in r.headers["content-disposition"]
    doc = etree.fromstring(r.content)
    schema.assertValid(doc)

    # Inngående balanse er inngående saldo, ikke en transaksjon
    assert not doc.xpath("//s:Journal[s:JournalID='IB']", namespaces=NS)
    acc = {a.findtext("s:AccountID", namespaces=NS): a for a in doc.xpath("//s:Account", namespaces=NS)}
    assert acc["1920"].findtext("s:OpeningDebitBalance", namespaces=NS) == "150000.00"
    assert acc["2050"].findtext("s:OpeningCreditBalance", namespaces=NS) == "163000.00"
    assert acc["3000"].findtext("s:GroupingCategory", namespaces=NS) == "salgsinntekt"
    assert acc["2050"].findtext("s:GroupingCode", namespaces=NS) == "2050"

    def total(path):
        return sum(float(x.text) for x in doc.xpath(path, namespaces=NS))
    assert total("//s:Account/s:OpeningDebitBalance") == pytest.approx(total("//s:Account/s:OpeningCreditBalance"))
    assert total("//s:Account/s:ClosingDebitBalance") == pytest.approx(total("//s:Account/s:ClosingCreditBalance"))
    assert total("//s:Line/s:DebitAmount/s:Amount") == pytest.approx(
        float(doc.findtext("s:GeneralLedgerEntries/s:TotalDebit", namespaces=NS)))
    assert int(doc.findtext("s:GeneralLedgerEntries/s:NumberOfEntries", namespaces=NS)) == len(
        doc.xpath("//s:Transaction", namespaces=NS))

    # Faktura: kunden står på 1500-linjen, og MVA står på grunnlagslinjen
    assert doc.xpath("//s:Line[s:AccountID='1500']/s:CustomerID", namespaces=NS)
    ti = doc.xpath("//s:Line[s:AccountID='3000']/s:TaxInformation", namespaces=NS)[0]
    assert ti.findtext("s:TaxCode", namespaces=NS) == "3" and ti.findtext("s:TaxPercentage", namespaces=NS) == "25"
    assert doc.xpath("//s:TaxCodeDetails[s:TaxCode='1']", namespaces=NS)
    assert doc.findtext("s:MasterFiles/s:Customers/s:Customer/s:BalanceAccount/s:AccountID",
                        namespaces=NS) == "1500"


def test_saft_partial_period_carries_earlier_months_as_opening(client, app_db, user, schema):
    company = vat_company(app_db, user)
    post_manual(app_db, company, user, sale(1_000_000, date(2026, 1, 10)))
    post_manual(app_db, company, user, sale(500_000, date(2026, 3, 10)))
    r = saft(client, company, user, month_from=3, month_to=4)
    assert r.status_code == 200, r.text
    doc = etree.fromstring(r.content)
    schema.assertValid(doc)
    assert len(doc.xpath("//s:Transaction", namespaces=NS)) == 1
    acc = {a.findtext("s:AccountID", namespaces=NS): a for a in doc.xpath("//s:Account", namespaces=NS)}
    assert acc["3000"].findtext("s:OpeningCreditBalance", namespaces=NS) == "10000.00"
    assert acc["3000"].findtext("s:ClosingCreditBalance", namespaces=NS) == "15000.00"


def test_saft_previous_year_result_goes_to_equity(client, app_db, user, schema):
    company = create_company(app_db, user, year=2025, org_form="ENK", modules=())
    with app_db.tx(user) as conn:
        conn.execute("select bokbuzz.open_fiscal_year(%s, 2026)", [company])
    post_manual(app_db, company, user, sale(1_000_000, date(2025, 6, 1)))
    post_manual(app_db, company, user, sale(200_000, date(2026, 2, 1)))
    doc = etree.fromstring(saft(client, company, user).content)
    schema.assertValid(doc)
    acc = {a.findtext("s:AccountID", namespaces=NS): a for a in doc.xpath("//s:Account", namespaces=NS)}
    assert acc["3000"].findtext("s:OpeningDebitBalance", namespaces=NS) == "0.00"
    assert acc["2050"].findtext("s:OpeningCreditBalance", namespaces=NS) == "10000.00"
    assert acc["1920"].findtext("s:GroupingCategory", namespaces=NS) == "balanseverdiForOmloepsmiddel"


def test_saft_requires_contact_name_and_membership(client, company, user):
    r = client.get(f"/companies/{company}/saft/2026/xml", params={"contact": "Kari"}, headers=auth(user))
    assert r.status_code == 422 and r.json()["error"] == "contact_name_required"
    assert saft(client, company, uuid.uuid4()).status_code == 404
