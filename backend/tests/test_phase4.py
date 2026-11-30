"""Fase 4: massegodkjenning, leverandørregler og «Korriger»."""

from __future__ import annotations

import uuid

from conftest import add_member, auth, create_company
from test_proposals import receipt
from test_review_two_clicks import base, pending_proposal


def bulk(client, company, user, ids):
    return client.post(f"/companies/{company}/proposals/bulk-review", json={"proposal_ids": ids},
                       headers=auth(user))


def test_bulk_needs_summary_then_confirm(client, app_db, worker_db, storage, company, user):
    ids = [pending_proposal(client, app_db, worker_db, storage, company, user) for _ in range(3)]
    r = bulk(client, company, user, ids)
    assert r.status_code == 200, r.text
    s = r.json()
    assert len(s["items"]) == 3 and s["excluded"] == []
    assert s["total_ore"] == 3 * 62500
    assert {a["account"] for a in s["by_account"]} == {"7000"}
    items = [{"proposal_id": i["proposal_id"], "review_token": i["review_token"]} for i in s["items"]]
    # Uten bekreftelse skjer ingenting.
    r = client.post(f"/companies/{company}/proposals/bulk-approve", json={"items": items}, headers=auth(user))
    assert r.status_code == 422
    r = client.post(f"/companies/{company}/proposals/bulk-approve", json={"items": items, "confirm": True},
                    headers=auth(user))
    assert r.status_code == 200, r.text
    assert r.json()["approved"] == 3 and all(x["ok"] for x in r.json()["results"])
    # Tokenene er brukt opp: samme kall igjen bokfører ingenting.
    r = client.post(f"/companies/{company}/proposals/bulk-approve", json={"items": items, "confirm": True},
                    headers=auth(user))
    assert r.json()["approved"] == 0
    assert client.get(f"/companies/{company}/audit/verify", headers=auth(user)).json() == {"ok": True}


def test_bulk_without_review_token_is_impossible(client, app_db, worker_db, storage, company, user):
    pid = pending_proposal(client, app_db, worker_db, storage, company, user)
    r = client.post(f"/companies/{company}/proposals/bulk-approve",
                    json={"items": [{"proposal_id": pid, "review_token": "x" * 32}], "confirm": True},
                    headers=auth(user))
    assert r.status_code == 200 and r.json()["results"][0]["error"] == "review_required"


def test_bulk_excludes_proposals_with_warnings_and_one_failure_does_not_stop_others(
        client, app_db, worker_db, storage, company, user, admin):
    good = pending_proposal(client, app_db, worker_db, storage, company, user)
    other = pending_proposal(client, app_db, worker_db, storage, company, user)
    flagged = pending_proposal(client, app_db, worker_db, storage, company, user)
    admin.execute("update bokbuzz.proposals set warnings = '[{\"code\":\"x\",\"message\":\"Sjekk\"}]'"
                  " where id = %s", [flagged])
    s = bulk(client, company, user, [good, other, flagged, str(uuid.uuid4())]).json()
    assert [i["proposal_id"] for i in s["items"]] == [good, other]
    assert len(s["excluded"]) == 2
    items = [{"proposal_id": i["proposal_id"], "review_token": i["review_token"]} for i in s["items"]]
    items[1]["review_token"] = "y" * 32
    r = client.post(f"/companies/{company}/proposals/bulk-approve", json={"items": items, "confirm": True},
                    headers=auth(user)).json()
    assert r["approved"] == 1 and r["results"][1]["ok"] is False


def test_bulk_reader_and_other_company_blocked(client, app_db, worker_db, storage, company, user, admin):
    pid = pending_proposal(client, app_db, worker_db, storage, company, user)
    reader = uuid.uuid4()
    add_member(admin, company, reader, "reader")
    assert bulk(client, company, reader, [pid]).status_code == 403
    # Forslag fra et annet selskap er usynlig.
    stranger = uuid.uuid4()
    theirs = create_company(app_db, stranger, year=2026)
    s = bulk(client, theirs, stranger, [pid]).json()
    assert s["items"] == [] and s["excluded"][0]["reason"] == "Finnes ikke"


def test_vendor_rule_remembered_and_applied(client, app_db, worker_db, storage, company, user):
    pid = pending_proposal(client, app_db, worker_db, storage, company, user)
    token = client.post(base(company, pid) + "/review", headers=auth(user)).json()["review_token"]
    corrected = {"voucher_date": "2026-03-10", "description": "Drivstoff", "lines": [
        {"account": "7000", "amount_ore": 50000, "vat_code": "1"},
        {"account": "1920", "amount_ore": -62500}]}
    corrected["lines"][0]["account"] = "7090"
    r = client.post(base(company, pid) + "/approve", json={"confirm": True, "review_token": token,
                    "corrected_draft": corrected, "remember_rule": True}, headers=auth(user))
    assert r.status_code == 200, r.text
    rules = client.get(f"/companies/{company}/vendor-rules", headers=auth(user)).json()
    assert len(rules) == 1 and rules[0]["account"] == "7090" and rules[0]["supplier_orgnr"] == "923609016"

    nxt = pending_proposal(client, app_db, worker_db, storage, company, user)
    p = client.get(base(company, nxt), headers=auth(user)).json()
    assert p["draft"]["lines"][0]["account"] == "7090"
    assert "Du har en regel for" in p["explanation"]

    # Slettet regel brukes ikke lenger.
    assert client.delete(f"/companies/{company}/vendor-rules/{rules[0]['id']}",
                         headers=auth(user)).status_code == 204
    third = pending_proposal(client, app_db, worker_db, storage, company, user)
    assert client.get(base(company, third), headers=auth(user)).json()["draft"]["lines"][0]["account"] == "7000"


def test_vendor_rule_keeps_ai_vat_when_amount_does_not_fit(client, app_db, worker_db, storage, company, user):
    from bokbuzz.proposals import vendor_rules
    from bokbuzz.proposals.schema import Extraction
    with app_db.tx(user) as conn:
        conn.execute("insert into bokbuzz.vendor_rules (company_id, supplier_key, supplier_name, account,"
                     " vat_code, created_by) values (%s, '923609016', 'Circle K', '7090', '11', %s)",
                     [company, user])
        ex = Extraction.model_validate(receipt())
        out, rule, notes = vendor_rules.apply(conn, company, ex, ex.document_date)
    assert rule is not None and out.lines[0].account == "7090"
    assert out.lines[0].vat_code == "1" and notes


def test_correct_reverses_and_reopens(client, app_db, worker_db, storage, company, user):
    pid = pending_proposal(client, app_db, worker_db, storage, company, user)
    token = client.post(base(company, pid) + "/review", headers=auth(user)).json()["review_token"]
    v = client.post(base(company, pid) + "/approve", json={"confirm": True, "review_token": token},
                    headers=auth(user)).json()
    r = client.post(f"/companies/{company}/vouchers/{v['id']}/correct",
                    json={"reason": "Feil konto", "confirm": True}, headers=auth(user))
    assert r.status_code == 201, r.text
    new = r.json()["proposal_id"]
    assert r.json()["reversal"]["reverses_voucher_id"] == v["id"]
    p = client.get(base(company, new), headers=auth(user)).json()
    assert p["status"] == "pending" and p["draft"]["lines"][0] == {
        "account": "7000", "amount_ore": 50000, "vat_code": "1", "vat_amount_ore": 12500,
        "description": p["draft"]["lines"][0]["description"], "project_id": None}
    # Kan ikke korrigeres to ganger, og reverseringen kan ikke korrigeres.
    again = client.post(f"/companies/{company}/vouchers/{v['id']}/correct",
                        json={"reason": "Igjen", "confirm": True}, headers=auth(user))
    assert again.status_code == 409
    # Det nye forslaget godkjennes med to klikk som vanlig, med rettet konto.
    token = client.post(base(company, new) + "/review", headers=auth(user)).json()["review_token"]
    fixed = {**p["draft"], "lines": [{**p["draft"]["lines"][0], "account": "7090"}, *p["draft"]["lines"][1:]]}
    r = client.post(base(company, new) + "/approve", json={"confirm": True, "review_token": token,
                    "corrected_draft": fixed}, headers=auth(user))
    assert r.status_code == 200, r.text
    assert client.get(f"/companies/{company}/audit/verify", headers=auth(user)).json() == {"ok": True}
