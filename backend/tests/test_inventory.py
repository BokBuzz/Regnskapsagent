"""Fase 6 (andre del): lager."""

from __future__ import annotations

import uuid

from conftest import add_member, auth, create_company
from test_invoicing import base, customer, issue, line, settings


def stock_product(client, company, user, **over):
    r = client.post(base(company) + "/products", headers=auth(user), json={
        "name": "Blandebatteri", "unit": "stk", "unit_price_ore": 250_000, "vat_code": "3", "account": "3000",
        "stock_item": True, "cost_price_ore": 120_000, **over})
    assert r.status_code == 201, r.text
    return r.json()


def move(client, company, user, pid, kind, qty, day="2026-03-01", **over):
    return client.post(base(company) + "/inventory/movements", headers=auth(user), json={
        "product_id": pid, "kind": kind, "movement_date": day, "quantity_milli": qty, **over})


def inv(client, company, user, as_of="2026-03-31"):
    r = client.get(base(company) + f"/inventory?as_of={as_of}", headers=auth(user))
    assert r.status_code == 200, r.text
    return r.json()


def test_receipt_sale_credit_and_count(client, company, user):
    settings(client, company, user)
    p = stock_product(client, company, user)
    assert move(client, company, user, p["id"], "receipt", 10_000, unit_cost_ore=100_000).status_code == 201
    assert move(client, company, user, p["id"], "receipt", 10_000, unit_cost_ore=140_000).status_code == 201
    o = inv(client, company, user)
    item = o["items"][0]
    assert item["quantity_milli"] == 20_000 and item["avg_cost_ore"] == 120_000 and item["value_ore"] == 2_400_000
    # Salg på faktura trekker fra lageret når fakturaen utstedes, ikke før.
    cust = customer(client, company, user)
    r = client.post(base(company) + "/invoices", headers=auth(user), json={
        "customer_id": cust["id"], "issue_date": "2026-03-02",
        "lines": [line(desc="Blandebatteri", qty=3000, price=250_000, product_id=p["id"])]})
    assert r.status_code == 201, r.text
    assert inv(client, company, user)["items"][0]["quantity_milli"] == 20_000
    s = issue(client, company, user, r.json())
    assert s.status_code == 200, s.text
    assert inv(client, company, user)["items"][0]["quantity_milli"] == 17_000
    # Kreditnota legger tilbake.
    r = client.post(base(company) + f"/invoices/{s.json()['invoice']['id']}/credit", headers=auth(user),
                    json={"reason": "Retur", "credit_date": "2026-03-05", "confirm": True})
    assert r.status_code == 201 or r.status_code == 200, r.text
    assert inv(client, company, user)["items"][0]["quantity_milli"] == 20_000
    # Varetelling: 18 på lager gir en bevegelse på -2.
    r = move(client, company, user, p["id"], "count", 18_000, day="2026-03-10")
    assert r.status_code == 201, r.text
    assert r.json()["quantity_milli"] == -2_000
    m = client.get(base(company) + f"/inventory/{p['id']}/movements", headers=auth(user)).json()
    assert [x["kind"] for x in m] == ["count", "credit", "sale", "receipt", "receipt"]
    assert m[2]["invoice_number"] == 1
    # Status per en dato før salget.
    assert inv(client, company, user, "2026-03-01")["items"][0]["quantity_milli"] == 20_000


def test_validation(client, company, user):
    p = stock_product(client, company, user, cost_price_ore=None)
    r = move(client, company, user, p["id"], "receipt", 1000)
    assert r.status_code == 422 and r.json()["error"] == "cost_required"
    r = move(client, company, user, p["id"], "adjustment", -1000)
    assert r.status_code == 422 and r.json()["error"] == "note_required"
    assert move(client, company, user, p["id"], "adjustment", -1000, note="Knust").status_code == 201
    r = move(client, company, user, p["id"], "receipt", 1000, day="2099-01-01", unit_cost_ore=1)
    assert r.status_code == 422 and r.json()["error"] == "future_date"
    plain = stock_product(client, company, user, name="Tjeneste", stock_item=False)
    r = move(client, company, user, plain["id"], "receipt", 1000, unit_cost_ore=1)
    assert r.status_code == 422 and r.json()["error"] == "not_stock_item"
    o = inv(client, company, user)
    assert o["negative"] == ["Blandebatteri"] and o["value_ore"] == 0


def test_post_inventory_change(client, company, user):
    p = stock_product(client, company, user)
    move(client, company, user, p["id"], "receipt", 5_000, unit_cost_ore=100_000)
    o = inv(client, company, user)
    assert o["status"] == "ready" and o["difference_ore"] == 500_000
    r = client.post(base(company) + "/inventory/change", headers=auth(user),
                    json={"as_of": "2026-03-31", "content_hash": o["content_hash"]})
    assert r.status_code == 422  # krever bekreftelse
    r = client.post(base(company) + "/inventory/change", headers=auth(user),
                    json={"as_of": "2026-03-31", "content_hash": "feil", "confirm": True})
    assert r.status_code == 409 and r.json()["error"] == "content_changed"
    r = client.post(base(company) + "/inventory/change", headers=auth(user),
                    json={"as_of": "2026-03-31", "content_hash": o["content_hash"], "confirm": True})
    assert r.status_code == 201, r.text
    after = r.json()
    assert after["status"] == "posted" and after["booked_ore"] == 500_000 and after["difference_ore"] == 0
    vid = after["voucher"]["id"]
    v = client.get(base(company) + f"/vouchers/{vid}", headers=auth(user)).json()
    amounts = {ln["account_number"] if "account_number" in ln else ln["account"]: ln["amount_ore"] for ln in v["lines"]}
    assert amounts == {"1460": 500_000, "4090": -500_000}
    # Ny endring samme dag gir et nytt bilag.
    move(client, company, user, p["id"], "receipt", 1_000, day="2026-03-31", unit_cost_ore=100_000)
    o = inv(client, company, user)
    assert o["difference_ore"] == 100_000
    r = client.post(base(company) + "/inventory/change", headers=auth(user),
                    json={"as_of": "2026-03-31", "content_hash": o["content_hash"], "confirm": True})
    assert r.status_code == 201, r.text
    assert r.json()["voucher"]["id"] != vid and r.json()["booked_ore"] == 600_000
    # Ved neste telling går lageret ned, og endringen bokføres motsatt vei.
    move(client, company, user, p["id"], "count", 2_000, day="2026-04-30")
    o = inv(client, company, user, "2026-04-30")
    assert o["difference_ore"] == -400_000
    r = client.post(base(company) + "/inventory/change", headers=auth(user),
                    json={"as_of": "2026-04-30", "content_hash": o["content_hash"], "confirm": True})
    assert r.status_code == 201, r.text
    assert r.json()["booked_ore"] == 200_000


def test_roles_and_isolation(client, app_db, admin, company, user):
    p = stock_product(client, company, user)
    reader = uuid.uuid4()
    add_member(admin, company, reader, "reader")
    assert client.get(base(company) + "/inventory", headers=auth(reader)).status_code == 200
    assert move(client, company, reader, p["id"], "receipt", 1000, unit_cost_ore=1).status_code == 403
    other = uuid.uuid4()
    theirs = create_company(app_db, other, year=2026)
    assert move(client, theirs, other, p["id"], "receipt", 1000, unit_cost_ore=1).status_code == 404
    assert inv(client, theirs, other)["items"] == []
