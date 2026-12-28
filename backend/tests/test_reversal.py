"""Når et bilag reverseres, må faktura, MVA-oppgjør og lønn få det med seg."""

from __future__ import annotations

import threading
import uuid
from datetime import date

import psycopg
import pytest
from conftest import auth, create_company, post_manual, simple_draft
from test_compliance import sale, vat_company
from test_invoicing import base, issued
from test_invoicing import settings as invoice_settings
from test_payroll import approve, employee, new_run, setup_payroll

from bokbuzz.compliance import vat_settlement
from bokbuzz.errors import Conflict
from bokbuzz.ledger.models import DraftLine, VoucherDraft


def reverse(client, company, user, voucher_id, **over):
    return client.post(base(company) + f"/vouchers/{voucher_id}/reverse", headers=auth(user),
                       json={"reason": "Feil ført", "confirm": True, **over})


def balances(client, company, user):
    r = client.get(base(company) + "/reports/trial-balance?from=2026-01-01&to=2026-12-31", headers=auth(user))
    return {a["account"]: a["balance_ore"] for a in r.json()["accounts"] if a["balance_ore"]}


# ---------------------------------------------------------------------------
# Faktura
# ---------------------------------------------------------------------------
def test_invoice_and_credit_note_vouchers_cannot_be_reversed_directly(client, company, user):
    invoice_settings(client, company, user)
    inv = issued(client, company, user)["invoice"]
    r = reverse(client, company, user, inv["voucher_id"])
    assert r.status_code == 409 and r.json()["error"] == "invoice_voucher"
    v = client.get(base(company) + f"/vouchers/{inv['voucher_id']}", headers=auth(user)).json()
    assert v["invoice"] == {"kind": "invoice", "id": inv["id"], "number": 1}

    k = client.post(base(company) + f"/invoices/{inv['id']}/credit", headers=auth(user),
                    json={"reason": "Feil", "confirm": True})
    assert k.status_code == 201, k.text
    r = reverse(client, company, user, k.json()["invoice"]["voucher_id"])
    assert r.status_code == 409 and r.json()["error"] == "invoice_voucher"
    assert balances(client, company, user) == {}  # salget er trukket tilbake nøyaktig én gang


def test_reversed_payment_makes_invoice_outstanding_again(client, company, user):
    invoice_settings(client, company, user)
    iid = issued(client, company, user)["invoice"]["id"]  # 1 250 kr, forfall 16.3.2026

    def pay():
        return client.post(base(company) + f"/invoices/{iid}/payments", headers=auth(user),
                           json={"amount_ore": 125_000, "paid_date": "2026-03-10", "confirm": True})

    paid = pay().json()
    assert paid["status"] == "paid" and paid["payments"][0]["reversed"] is False
    assert reverse(client, company, user, paid["payments"][0]["voucher_id"]).status_code == 201

    inv = client.get(base(company) + f"/invoices/{iid}", headers=auth(user)).json()
    assert inv["status"] == "overdue" and inv["outstanding_ore"] == 125_000 and inv["payments"][0]["reversed"]
    row = client.get(base(company) + "/invoices", headers=auth(user)).json()
    row = (row if isinstance(row, list) else row["invoices"])[0]
    assert row["paid_ore"] == 0
    assert client.get(base(company) + "/customers", headers=auth(user)).json()[0]["balance_ore"] == 125_000
    o = client.get(base(company) + "/overview", params={"on": "2026-04-01"}, headers=auth(user)).json()
    assert o["tasks"]["overdue_invoices"] == 1 and o["receivables"]["outstanding_ore"] == 125_000

    again = pay()
    assert again.status_code == 201 and again.json()["status"] == "paid"
    assert "1500" not in balances(client, company, user)


def test_saft_customer_balance_follows_reversed_payment(client, app_db, user):
    from defusedxml import ElementTree as ET
    company = vat_company(app_db, user)
    invoice_settings(client, company, user)
    iid = issued(client, company, user)["invoice"]["id"]
    paid = client.post(base(company) + f"/invoices/{iid}/payments", headers=auth(user),
                       json={"amount_ore": 125_000, "paid_date": "2026-03-10", "confirm": True}).json()
    assert reverse(client, company, user, paid["payments"][0]["voucher_id"]).status_code == 201
    xml = client.get(base(company) + "/saft/2026/xml", params={"contact": "Kari Nordmann"}, headers=auth(user))
    assert xml.status_code == 200, xml.text
    cust = next(e for e in ET.fromstring(xml.content).iter() if e.tag.endswith("}Customer"))
    assert [e.text for e in cust.iter() if e.tag.endswith("}ClosingDebitBalance")] == ["1250.00"]


# ---------------------------------------------------------------------------
# MVA-oppgjør
# ---------------------------------------------------------------------------
def settle(client, company, user, term=1):
    url = base(company) + f"/vat-returns/2026/{term}/settlement"
    s = client.get(url, headers=auth(user)).json()
    return client.post(url, json={"content_hash": s["content_hash"], "confirm": True}, headers=auth(user))


def test_vat_settlement_can_be_redone_after_reversal(client, app_db, user):
    company = vat_company(app_db, user)
    url = base(company) + "/vat-returns/2026/1/settlement"
    post_manual(app_db, company, user, sale(100_000, date(2026, 1, 10)))
    for expected in (25_000, 37_500, 50_000):  # to runder med reversering og nytt oppgjør
        s = settle(client, company, user)
        assert s.status_code == 201 and s.json()["to_pay_ore"] == expected
        assert settle(client, company, user).status_code == 409
        if expected == 50_000:
            break
        assert reverse(client, company, user, s.json()["voucher"]["id"]).status_code == 201
        opened = client.get(url, headers=auth(user)).json()
        assert opened["status"] == "ready" and opened["voucher"] is None
        post_manual(app_db, company, user, sale(50_000, date(2026, 2, 10)))
    b = balances(client, company, user)
    assert b["2740"] == -50_000 and "2700" not in b


def test_settled_term_rejects_new_vat_but_not_other_vouchers(client, app_db, user):
    company = vat_company(app_db, user)
    old = post_manual(app_db, company, user, sale(100_000, date(2026, 1, 10)))
    assert settle(client, company, user).status_code == 201

    with pytest.raises(Conflict) as e:
        post_manual(app_db, company, user, sale(50_000, date(2026, 2, 10)))
    assert e.value.code == "vat_term_settled"
    r = reverse(client, company, user, old.id, voucher_date="2026-02-28")
    assert r.status_code == 409 and r.json()["error"] == "vat_term_settled"

    post_manual(app_db, company, user, VoucherDraft(voucher_date=date(2026, 2, 10), description="Uten MVA", lines=[
        DraftLine(account="1920", amount_ore=1000), DraftLine(account="1900", amount_ore=-1000)]))
    post_manual(app_db, company, user, sale(50_000, date(2026, 3, 1)))  # neste termin er åpen
    assert reverse(client, company, user, old.id).status_code == 201     # i dag er i en åpen termin


def test_voucher_waits_for_settlement_in_progress(app_db, user):
    company = vat_company(app_db, user)
    post_manual(app_db, company, user, sale(100_000, date(2026, 1, 10)))
    result: list = []

    def late():
        try:
            result.append(post_manual(app_db, company, user, simple_draft(10_000, date(2026, 2, 3))))
        except Conflict as exc:
            result.append(exc.code)

    with app_db.tx(user) as conn:
        s = vat_settlement.get(conn, company, user, 2026, 1)
        vat_settlement.post(conn, company, user, 2026, 1, s["content_hash"], True)
        t = threading.Thread(target=late)
        t.start()
        t.join(0.5)
        assert t.is_alive() and not result
    t.join(10)
    assert result == ["vat_term_settled"]


# ---------------------------------------------------------------------------
# Lønn
# ---------------------------------------------------------------------------
def test_payroll_month_can_be_rerun_after_reversal(client, admin, app_db):
    user = uuid.uuid4()
    company = create_company(app_db, user, 2026, org_form="AS", modules=())
    setup_payroll(client, company, user)
    emp = employee(client, company, user)
    first = approve(client, company, user, new_run(client, company, user)).json()["run"]
    url = base(company) + "/payroll/runs"
    body = {"year": 2026, "month": 3, "pay_date": "2026-03-20"}
    assert client.post(url, json=body, headers=auth(user)).status_code == 409
    assert reverse(client, company, user, first["voucher_id"]).status_code == 201

    old = client.get(f"{url}/{first['id']}", headers=auth(user)).json()["run"]
    assert old["status"] == "reversed" and old["voucher_id"] == first["voucher_id"]
    assert client.get(f"{url}/{first['id']}/payment-file", headers=auth(user)).status_code == 409
    second = approve(client, company, user, new_run(client, company, user))
    assert second.status_code == 200 and second.json()["run"]["status"] == "approved"
    rid = second.json()["run"]["id"]
    slip = client.get(f"{url}/{rid}/payslips/{emp['id']}", headers=auth(user))
    assert slip.status_code == 200 and slip.json()["year_to_date"]["gross"] == 5_000_000
    assert balances(client, company, user)["5000"] == 5_000_000  # lønnen står én gang

    with pytest.raises(psycopg.errors.RaiseException):
        admin.execute("update bokbuzz.payroll_runs set status = 'approved' where id = %s", [first["id"]])
    admin.rollback()


def test_approved_run_is_still_locked_without_a_reversal(client, admin, app_db):
    user = uuid.uuid4()
    company = create_company(app_db, user, 2026, org_form="AS", modules=())
    setup_payroll(client, company, user)
    employee(client, company, user)
    run = approve(client, company, user, new_run(client, company, user)).json()["run"]
    for change in ("status = 'reversed'", "status = 'cancelled'", "pay_date = '2026-03-25'"):
        with pytest.raises(psycopg.errors.RaiseException):
            admin.execute(f"update bokbuzz.payroll_runs set {change} where id = %s", [run["id"]])
        admin.rollback()
