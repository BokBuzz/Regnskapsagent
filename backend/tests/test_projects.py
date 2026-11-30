"""Fase 6: prosjekter, timer og «Fakturer timer»."""

from __future__ import annotations

import uuid

from conftest import add_member, auth, create_company
from test_invoicing import base, customer, issue, line, settings
from test_review_two_clicks import base as pbase
from test_review_two_clicks import pending_proposal


def project(client, company, user, **over):
    r = client.post(base(company) + "/projects", headers=auth(user), json={"name": "Bad Storgata 1", **over})
    assert r.status_code == 201, r.text
    return r.json()


def hours(client, company, user, pid, minutes, desc="Rørlegging", day="2026-03-03", **over):
    r = client.post(base(company) + "/time-entries", headers=auth(user),
                    json={"project_id": pid, "work_date": day, "minutes": minutes, "description": desc, **over})
    assert r.status_code == 201, r.text
    return r.json()


def test_project_on_invoice_and_receipt_gives_report(client, app_db, worker_db, storage, company, user):
    settings(client, company, user)
    cust = customer(client, company, user)
    p = project(client, company, user, customer_id=cust["id"], hourly_rate_ore=95_000)
    assert p["number"] == 1
    # Salg på prosjektet
    r = client.post(base(company) + "/invoices", headers=auth(user), json={
        "customer_id": cust["id"], "issue_date": "2026-03-02", "lines": [line(project_id=p["id"])]})
    assert r.status_code == 201, r.text
    assert issue(client, company, user, r.json()).status_code == 200
    # Kostnad på prosjektet via kvittering
    pid = pending_proposal(client, app_db, worker_db, storage, company, user)
    tok = client.post(pbase(company, pid) + "/review", headers=auth(user)).json()["review_token"]
    d = client.get(pbase(company, pid), headers=auth(user)).json()["draft"]
    d["lines"][0]["project_id"] = p["id"]
    r = client.post(pbase(company, pid) + "/approve", headers=auth(user),
                    json={"confirm": True, "review_token": tok, "corrected_draft": d})
    assert r.status_code == 200, r.text
    assert r.json()["lines"][0]["project_id"] == p["id"]
    rep = client.get(base(company) + f"/projects/{p['id']}/report?from=2026-01-01&to=2026-12-31",
                     headers=auth(user)).json()
    assert rep["income_ore"] == 100_000 and rep["cost_ore"] == 50_000 and rep["result_ore"] == 50_000
    lst = client.get(base(company) + "/projects", headers=auth(user)).json()
    assert lst[0]["result_ore"] == 50_000
    # Reversering tar prosjektet med, så resultatet går tilbake.
    v = r.json()
    client.post(base(company) + f"/vouchers/{v['id']}/reverse", headers=auth(user),
                json={"reason": "Feil", "confirm": True})
    rep = client.get(base(company) + f"/projects/{p['id']}/report?from=2026-01-01&to=2026-12-31",
                     headers=auth(user)).json()
    assert rep["cost_ore"] == 0


def test_invoice_unbilled_hours(client, company, user):
    settings(client, company, user)
    cust = customer(client, company, user)
    p = project(client, company, user, customer_id=cust["id"], hourly_rate_ore=100_000)
    hours(client, company, user, p["id"], 90)
    hours(client, company, user, p["id"], 30, day="2026-03-04")
    hours(client, company, user, p["id"], 60, desc="Befaring")
    hours(client, company, user, p["id"], 45, billable=False)
    r = client.post(base(company) + f"/projects/{p['id']}/invoice-hours", headers=auth(user), json={})
    assert r.status_code == 201, r.text
    inv = r.json()
    assert inv["invoice"]["status"] == "draft"
    qty = sorted(ln["quantity_milli"] for ln in inv["lines"])
    assert qty == [1000, 2000] and inv["totals"]["net_ore"] == 300_000
    # Timene er fakturert og kan ikke endres; ingen flere å fakturere.
    entries = client.get(base(company) + f"/time-entries?project_id={p['id']}", headers=auth(user)).json()
    billed = [e for e in entries if e["invoice_id"]]
    assert len(billed) == 3
    r = client.delete(base(company) + f"/time-entries/{billed[0]['id']}", headers=auth(user))
    assert r.status_code == 409
    r = client.post(base(company) + f"/projects/{p['id']}/invoice-hours", headers=auth(user), json={})
    assert r.status_code == 409
    # Slettet utkast frigjør timene.
    assert client.delete(base(company) + f"/invoices/{inv['invoice']['id']}", headers=auth(user)).status_code == 204
    entries = client.get(base(company) + f"/time-entries?project_id={p['id']}", headers=auth(user)).json()
    assert not any(e["invoice_id"] for e in entries)


def test_invoice_hours_needs_customer_and_rate(client, company, user):
    p = project(client, company, user)
    hours(client, company, user, p["id"], 60)
    r = client.post(base(company) + f"/projects/{p['id']}/invoice-hours", headers=auth(user), json={})
    assert r.status_code == 422 and r.json()["error"] == "project_no_customer"


def test_roles_and_isolation(client, app_db, admin, company, user):
    p = project(client, company, user)
    reader = uuid.uuid4()
    add_member(admin, company, reader, "reader")
    assert client.get(base(company) + "/projects", headers=auth(reader)).status_code == 200
    assert client.post(base(company) + "/projects", headers=auth(reader), json={"name": "X"}).status_code == 403
    r = client.post(base(company) + "/time-entries", headers=auth(reader),
                    json={"project_id": p["id"], "work_date": "2026-03-03", "minutes": 30})
    assert r.status_code == 403
    other = uuid.uuid4()
    theirs = create_company(app_db, other, year=2026)
    # Et prosjekt fra et annet selskap kan ikke brukes på en føring.
    r = client.post(base(theirs) + "/time-entries", headers=auth(other),
                    json={"project_id": p["id"], "work_date": "2026-03-03", "minutes": 30})
    assert r.status_code == 404


def test_project_hash_unchanged_without_project():
    """Bilag uten prosjekt får samme hash som før fase 6, så ventende forslag er fortsatt gyldige."""
    import hashlib
    import json
    from datetime import date

    from bokbuzz.ledger.models import DraftLine, VoucherDraft, content_hash
    d = VoucherDraft(voucher_date=date(2026, 1, 1), description="x",
                     lines=[DraftLine(account="7000", amount_ore=1), DraftLine(account="1920", amount_ore=-1)])
    old = {"voucher_date": "2026-01-01", "description": "x", "lines": [
        {"account": a, "amount_ore": n, "vat_code": None, "vat_amount_ore": None, "description": None}
        for a, n in (("7000", 1), ("1920", -1))]}
    blob = json.dumps(old, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    assert content_hash(d) == hashlib.sha256(blob.encode()).hexdigest()


def _x(root, path):
    ns = {"cbc": "urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2",
          "cac": "urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"}
    return [e.text for e in root.findall(path, ns)]


def test_ehf_invoice_and_credit_note(client, company, user):
    from lxml import etree
    settings(client, company, user)
    cust = customer(client, company, user, orgnr="923609016")
    r = client.post(base(company) + "/invoices", headers=auth(user), json={
        "customer_id": cust["id"], "issue_date": "2026-03-02",
        "lines": [line(qty=2500, price=80_000), line(desc="Rør", qty=1000, price=12_345, vat="33")]})
    draft = r.json()
    assert client.get(base(company) + f"/invoices/{draft['invoice']['id']}/ehf",
                      headers=auth(user)).status_code == 409
    inv = issue(client, company, user, draft).json()
    r = client.get(base(company) + f"/invoices/{inv['invoice']['id']}/ehf", headers=auth(user))
    assert r.status_code == 200 and "attachment" in r.headers["content-disposition"]
    root = etree.fromstring(r.content)
    assert root.tag.endswith("}Invoice")
    assert _x(root, "cbc:CustomizationID")[0].endswith("poacc:billing:3.0")
    assert _x(root, "cbc:InvoiceTypeCode") == ["380"]
    assert _x(root, "cac:PaymentMeans/cbc:PaymentID") == [inv["invoice"]["kid"]]
    assert _x(root, "cac:AccountingCustomerParty/cac:Party/cbc:EndpointID") == ["923609016"]
    # 2,5 × 800 = 2000 + 25 % = 2500; 123,45 + 12 % = 14,81 → 138,26
    assert _x(root, "cac:LegalMonetaryTotal/cbc:LineExtensionAmount") == ["2123.45"]
    assert _x(root, "cac:LegalMonetaryTotal/cbc:PayableAmount") == ["2638.26"]
    assert sorted(_x(root, "cac:TaxTotal/cac:TaxSubtotal/cac:TaxCategory/cbc:Percent")) == ["12", "25"]
    assert _x(root, "cac:InvoiceLine/cbc:InvoicedQuantity") == ["2.5", "1"]
    # Kreditnota: positive beløp og referanse til fakturaen
    r = client.post(base(company) + f"/invoices/{inv['invoice']['id']}/credit", headers=auth(user),
                    json={"reason": "Feil pris", "confirm": True})
    assert r.status_code in (200, 201), r.text
    cn = r.json()
    root = etree.fromstring(client.get(base(company) + f"/invoices/{cn['invoice']['id']}/ehf",
                                       headers=auth(user)).content)
    assert root.tag.endswith("}CreditNote")
    assert _x(root, "cac:BillingReference/cac:InvoiceDocumentReference/cbc:ID") == [str(inv["invoice"]["number"])]
    assert _x(root, "cac:LegalMonetaryTotal/cbc:PayableAmount") == ["2638.26"]
    assert _x(root, "cac:CreditNoteLine/cbc:CreditedQuantity") == ["2.5", "1"]


def test_ehf_needs_customer_orgnr(client, company, user):
    settings(client, company, user)
    cust = customer(client, company, user)
    r = client.post(base(company) + "/invoices", headers=auth(user),
                    json={"customer_id": cust["id"], "issue_date": "2026-03-02", "lines": [line()]})
    inv = issue(client, company, user, r.json()).json()
    r = client.get(base(company) + f"/invoices/{inv['invoice']['id']}/ehf", headers=auth(user))
    assert r.status_code == 422 and r.json()["error"] == "ehf_needs_orgnr"
