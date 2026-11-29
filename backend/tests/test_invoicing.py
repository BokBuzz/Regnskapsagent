"""Fakturering: utkast, utstedelse med nummer, KID og bokføring, kreditnota, innbetaling og KID-matching i bank."""

from __future__ import annotations

import uuid
from datetime import date

import psycopg
import pytest
from conftest import add_member, auth, create_company
from test_bank import camt, entry, run_reconcile, transactions, upload

from bokbuzz.invoicing.kid import kid_for_invoice, mod10, valid_kid
from bokbuzz.invoicing.service import derived_status, line_net

BANK = "15030012345"  # gyldig mod11 (samme som i bank-testene)


def base(company) -> str:
    return f"/companies/{company}"


def settings(client, company, user, **over):
    r = client.put(base(company) + "/invoice-settings", headers=auth(user),
                   json={"bank_account": BANK, "due_days": 14, "email": "post@firma.no", **over})
    assert r.status_code == 200, r.text
    return r.json()


def customer(client, company, user, **over):
    r = client.post(base(company) + "/customers", headers=auth(user),
                    json={"name": "Hansen Eiendom AS", "address_line": "Storgata 1", "postcode": "7010",
                          "city": "Trondheim", **over})
    assert r.status_code == 201, r.text
    return r.json()


def line(desc="Rørleggerarbeid", qty=1000, price=100_000, vat="3", **over):
    return {"description": desc, "quantity_milli": qty, "unit_price_ore": price, "vat_code": vat, **over}


def draft(client, company, user, cust, lines=None, **over):
    r = client.post(base(company) + "/invoices", headers=auth(user),
                    json={"customer_id": cust["id"], "issue_date": "2026-03-02", "lines": lines or [line()], **over})
    assert r.status_code == 201, r.text
    return r.json()


def issue(client, company, user, s):
    return client.post(base(company) + f"/invoices/{s['invoice']['id']}/issue", headers=auth(user),
                       json={"content_hash": s["content_hash"], "confirm": True})


def issued(client, company, user, lines=None, cust=None):
    cust = cust or customer(client, company, user)
    s = draft(client, company, user, cust, lines)
    r = issue(client, company, user, s)
    assert r.status_code == 200, r.text
    return r.json()


def voucher_lines(client, company, user, voucher_id):
    v = client.get(base(company) + f"/vouchers/{voucher_id}", headers=auth(user)).json()
    return sorted((ln["account"], ln["amount_ore"], ln["vat_code"]) for ln in v["lines"])


# ---------------------------------------------------------------------------
# Regler
# ---------------------------------------------------------------------------
def test_kid_mod10():
    assert mod10("7992739871") == 3  # kjent Luhn-eksempel
    assert kid_for_invoice(1) == "00000018"
    assert kid_for_invoice(1234) == "00012344"
    assert all(valid_kid(kid_for_invoice(n)) for n in range(1, 2000))
    assert not valid_kid("00000017")


def test_line_net_rounds_half_away_from_zero():
    assert line_net(1000, 12345) == 12345
    assert line_net(1500, 33333) == 50000      # 1,5 × 333,33 = 499,995 → 500,00
    assert line_net(2500, 1) == 3               # 2,5 øre → 3
    assert line_net(-2500, 1) == -3
    assert line_net(333, 300) == 100            # 0,333 × 3,00 = 0,999 → 1,00


def test_derived_status():
    inv = {"status": "issued", "kind": "invoice", "gross_ore": 1000, "due_date": date(2026, 3, 16)}
    assert derived_status(inv, 0, False, date(2026, 3, 16)) == "unpaid"
    assert derived_status(inv, 0, False, date(2026, 3, 17)) == "overdue"
    assert derived_status(inv, 400, False, date(2026, 3, 17)) == "partly_paid"
    assert derived_status(inv, 1000, False, date(2026, 3, 17)) == "paid"
    assert derived_status(inv, 0, True, date(2026, 3, 17)) == "credited"


# ---------------------------------------------------------------------------
# Utkast og utstedelse
# ---------------------------------------------------------------------------
def test_issue_assigns_number_kid_and_posts_voucher(client, company, user):
    settings(client, company, user)
    cust = customer(client, company, user)
    s = draft(client, company, user, cust, [line(qty=2500, price=80_000),          # 2,5 t × 800 = 2 000 + 25 %
                                            line("Matvarer", 1000, 10_000, "31"),  # 100 + 15 %
                                            line("Avgiftsfritt", 1000, 5_000, "5")])
    assert s["status"] == "draft" and s["invoice"]["number"] is None
    assert s["totals"] == {"net_ore": 215_000, "vat_ore": 51_500, "gross_ore": 266_500, "vat_by_rate": [
        {"vat_code": "3", "rate_bp": 2500, "base_ore": 200_000, "vat_ore": 50_000},
        {"vat_code": "31", "rate_bp": 1500, "base_ore": 10_000, "vat_ore": 1_500},
        {"vat_code": "5", "rate_bp": 0, "base_ore": 5_000, "vat_ore": 0}]}
    assert s["invoice"]["due_date"] == "2026-03-16"  # 14 dager fra innstillingene

    r = issue(client, company, user, s)
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["invoice"]["number"] == 1 and d["invoice"]["kid"] == "00000018"
    assert d["status"] in ("unpaid", "overdue") and d["outstanding_ore"] == 266_500
    assert d["customer"]["name"] == "Hansen Eiendom AS" and d["seller"]["bank_account"] == BANK
    assert voucher_lines(client, company, user, d["invoice"]["voucher_id"]) == sorted([
        ("1500", 266_500, None), ("3000", -200_000, "3"), ("2700", -50_000, "3"),
        ("3020", -10_000, "31"), ("2700", -1_500, "31"), ("3100", -5_000, "5")])

    second = issued(client, company, user, cust=cust)
    assert second["invoice"]["number"] == 2 and second["invoice"]["kid"] == kid_for_invoice(2)


def test_issue_requires_confirm_same_content_and_settings(client, company, user):
    cust = customer(client, company, user)
    s = draft(client, company, user, cust)
    assert any(w["code"] == "settings_missing" and w["blocking"] for w in s["warnings"])
    r = issue(client, company, user, s)
    assert r.status_code == 422 and "kontonummer" in r.json()["message"].lower()

    settings(client, company, user)
    s = client.get(base(company) + f"/invoices/{s['invoice']['id']}", headers=auth(user)).json()
    r = client.post(base(company) + f"/invoices/{s['invoice']['id']}/issue", headers=auth(user),
                    json={"content_hash": s["content_hash"], "confirm": False})
    assert r.status_code == 422

    changed = client.put(base(company) + f"/invoices/{s['invoice']['id']}", headers=auth(user),
                         json={"customer_id": cust["id"], "issue_date": "2026-03-02", "lines": [line(price=99_000)]})
    assert changed.status_code == 200
    r = issue(client, company, user, s)  # gammel hash
    assert r.status_code == 409 and r.json()["error"] == "invoice_changed"
    assert issue(client, company, user, changed.json()).status_code == 200


def test_issued_invoice_is_locked_in_api_and_database(client, admin, company, user):
    settings(client, company, user)
    d = issued(client, company, user)
    iid = d["invoice"]["id"]
    r = client.put(base(company) + f"/invoices/{iid}", headers=auth(user),
                   json={"customer_id": d["invoice"]["customer_id"], "lines": [line()]})
    assert r.status_code == 409
    assert client.delete(base(company) + f"/invoices/{iid}", headers=auth(user)).status_code == 409
    with pytest.raises(psycopg.errors.RaiseException):
        admin.execute("update bokbuzz.invoices set gross_ore = 1 where id = %s", [iid])
    with pytest.raises(psycopg.errors.RaiseException):
        admin.execute("update bokbuzz.invoice_lines set net_ore = 1 where invoice_id = %s", [iid])
    with pytest.raises(psycopg.errors.RaiseException):
        admin.execute("delete from bokbuzz.invoices where id = %s", [iid])


def test_deleted_draft_disappears_and_does_not_use_a_number(client, company, user):
    settings(client, company, user)
    cust = customer(client, company, user)
    s = draft(client, company, user, cust)
    assert client.delete(base(company) + f"/invoices/{s['invoice']['id']}", headers=auth(user)).status_code == 204
    assert client.get(base(company) + f"/invoices/{s['invoice']['id']}", headers=auth(user)).status_code == 404
    assert issued(client, company, user, cust=cust)["invoice"]["number"] == 1
    assert [i["derived_status"] for i in client.get(base(company) + "/invoices", headers=auth(user)).json()] \
        in (["unpaid"], ["overdue"])


def test_not_vat_registered_company_has_no_vat(client, app_db, admin, user):
    cid = create_company(app_db, user, year=2026, modules=())
    admin.execute("update bokbuzz.companies set vat_registered = false where id = %s", [cid])
    settings(client, cid, user)
    d = issued(client, cid, user, [line(vat="3")])
    assert d["totals"]["vat_ore"] == 0 and d["lines"][0]["vat_code"] is None
    assert voucher_lines(client, cid, user, d["invoice"]["voucher_id"]) == [("1500", 100_000, None),
                                                                          ("3000", -100_000, None)]


def test_rejects_purchase_vat_code_and_non_income_account(client, company, user):
    cust = customer(client, company, user)
    r = client.post(base(company) + "/invoices", headers=auth(user),
                    json={"customer_id": cust["id"], "lines": [line(vat="1")]})
    assert r.status_code == 422 and r.json()["error"] == "invalid_vat_code"
    r = client.post(base(company) + "/invoices", headers=auth(user),
                    json={"customer_id": cust["id"], "lines": [line(account="3999")]})
    assert r.status_code == 422 and r.json()["error"] == "invalid_account"


def test_reader_cannot_create_or_issue(client, admin, company, user):
    reader = uuid.uuid4()
    add_member(admin, company, reader, "reader")
    settings(client, company, user)
    cust = customer(client, company, user)
    assert client.post(base(company) + "/customers", headers=auth(reader), json={"name": "X"}).status_code == 403
    s = draft(client, company, user, cust)
    assert client.get(base(company) + "/invoices", headers=auth(reader)).status_code == 200
    assert issue(client, company, reader, s).status_code == 403


def test_settings_validate_bank_account(client, company, user):
    r = client.put(base(company) + "/invoice-settings", headers=auth(user), json={"bank_account": "15030012346"})
    assert r.status_code == 422 and r.json()["error"] == "invalid_bank_account"


# ---------------------------------------------------------------------------
# Kreditnota
# ---------------------------------------------------------------------------
def test_credit_note_reverses_and_marks_original(client, company, user):
    settings(client, company, user)
    d = issued(client, company, user, [line(qty=2000, price=50_000)])
    iid = d["invoice"]["id"]
    r = client.post(base(company) + f"/invoices/{iid}/credit", headers=auth(user),
                    json={"reason": "Feil timeantall", "credit_date": "2026-03-05", "confirm": True})
    assert r.status_code == 201, r.text
    k = r.json()
    assert k["invoice"]["kind"] == "credit_note" and k["invoice"]["number"] == 2 and k["invoice"]["kid"] is None
    assert k["status"] == "credit_note" and k["credits"]["number"] == 1
    assert k["totals"]["gross_ore"] == -125_000
    assert voucher_lines(client, company, user, k["invoice"]["voucher_id"]) == sorted([
        ("1500", -125_000, None), ("3000", 100_000, "3"), ("2700", 25_000, "3")])

    orig = client.get(base(company) + f"/invoices/{iid}", headers=auth(user)).json()
    assert orig["status"] == "credited" and orig["outstanding_ore"] == 0 and orig["credit_note"]["number"] == 2
    again = client.post(base(company) + f"/invoices/{iid}/credit", headers=auth(user),
                        json={"reason": "Igjen", "confirm": True})
    assert again.status_code == 409
    tb = client.get(base(company) + "/reports/trial-balance?from=2026-01-01&to=2026-12-31",
                    headers=auth(user)).json()
    assert {a["account"]: a["balance_ore"] for a in tb["accounts"]}.get("1500", 0) == 0


# ---------------------------------------------------------------------------
# Innbetaling
# ---------------------------------------------------------------------------
def test_manual_partial_and_full_payment(client, company, user):
    settings(client, company, user)
    d = issued(client, company, user)  # 1 250 kr
    iid = d["invoice"]["id"]

    def pay(amount, on="2026-03-10"):
        return client.post(base(company) + f"/invoices/{iid}/payments", headers=auth(user),
                           json={"amount_ore": amount, "paid_date": on, "confirm": True})

    assert pay(200_000).status_code == 422  # mer enn utestående
    assert pay(50_000, "2026-03-01").status_code == 422  # før fakturadato
    r = pay(50_000)
    assert r.status_code == 201 and r.json()["status"] == "partly_paid" and r.json()["outstanding_ore"] == 75_000
    r = pay(75_000)
    assert r.json()["status"] == "paid" and r.json()["outstanding_ore"] == 0
    assert len(r.json()["payments"]) == 2
    assert pay(1).status_code == 422


def test_bank_payment_with_kid_becomes_proposal_and_marks_invoice_paid(client, worker_db, company, user):
    settings(client, company, user)
    d = issued(client, company, user)  # faktura 1, KID 00000018, 1 250 kr
    upload(client, company, user, camt([
        entry("1250.00", "CRDT", "2026-03-12", ref="K1", name="Hansen Eiendom AS", kid="00000018"),
        entry("1250.00", "CRDT", "2026-03-13", ref="K2", name="Feil KID", kid="00000026"),
    ]))
    run_reconcile(worker_db, company)
    txs = {t["bank_ref"]: t for t in transactions(client, company, user)}
    assert txs["K1"]["status"] == "proposed" and txs["K2"]["status"] == "missing_document"

    pid = txs["K1"]["proposal_id"]
    p = client.get(base(company) + f"/proposals/{pid}", headers=auth(user)).json()
    assert p["invoice_id"] == d["invoice"]["id"] and "KID 00000018" in p["explanation"]
    token = client.post(base(company) + f"/proposals/{pid}/review", headers=auth(user)).json()["review_token"]
    r = client.post(base(company) + f"/proposals/{pid}/approve", headers=auth(user),
                    json={"confirm": True, "review_token": token})
    assert r.status_code == 200, r.text

    inv = client.get(base(company) + f"/invoices/{d['invoice']['id']}", headers=auth(user)).json()
    assert inv["status"] == "paid" and inv["payments"][0]["method"] == "bank_kid"
    assert {t["bank_ref"]: t["status"] for t in transactions(client, company, user)}["K1"] == "matched"


def test_kid_payment_with_wrong_amount_is_not_proposed(client, worker_db, company, user):
    settings(client, company, user)
    issued(client, company, user)
    upload(client, company, user, camt([entry("1000.00", "CRDT", "2026-03-12", ref="P1", kid="00000018")]))
    run_reconcile(worker_db, company)
    assert transactions(client, company, user)[0]["status"] == "missing_document"


def test_overview_counts_overdue_invoices(client, company, user):
    settings(client, company, user)
    issued(client, company, user)  # forfall 16.3.2026
    o = client.get(base(company) + "/overview", params={"on": "2026-04-01"}, headers=auth(user)).json()
    assert o["tasks"]["overdue_invoices"] == 1 and o["receivables"]["outstanding_ore"] == 125_000
    o = client.get(base(company) + "/overview", params={"on": "2026-03-10"}, headers=auth(user)).json()
    assert o["tasks"]["overdue_invoices"] == 0


def test_customer_numbers_and_balance(client, company, user):
    settings(client, company, user)
    a = customer(client, company, user)
    b = customer(client, company, user, name="Berg AS", orgnr=None)
    assert (a["customer_no"], b["customer_no"]) == (10001, 10002)
    issued(client, company, user, cust=a)
    rows = {c["name"]: c["balance_ore"] for c in client.get(base(company) + "/customers", headers=auth(user)).json()}
    assert rows == {"Hansen Eiendom AS": 125_000, "Berg AS": 0}
    bad = client.post(base(company) + "/customers", headers=auth(user), json={"name": "X", "orgnr": "123456789"})
    assert bad.status_code == 422
