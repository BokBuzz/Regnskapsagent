"""Fase 9: brukeren kan slette kontoen sin i appen (krav fra App Store og Google Play)."""

from __future__ import annotations

import uuid

from conftest import add_member, auth, create_company, post_manual, simple_draft
from test_team import auth_email

from bokbuzz.admin import process_deletions


def test_delete_account_removes_access_but_keeps_books(client, app_db, admin, user):
    own = create_company(app_db, user, year=2026)
    other_owner = uuid.uuid4()
    other = create_company(app_db, other_owner, year=2026)
    add_member(admin, other, user, "accountant")
    h = auth_email(user, "Ola@Example.no")

    r = client.post("/me/delete-account", headers=h, json={"confirm": True, "email": "feil@example.no"})
    assert r.status_code == 422 and r.json()["error"] == "confirm_email"
    r = client.post("/me/delete-account", headers=h, json={"confirm": True, "email": " ola@example.no "})
    assert r.status_code == 200 and r.json()["memberships_removed"] == 2

    assert client.get("/companies", headers=h).json() == []
    assert client.get(f"/companies/{own}/accounts", headers=h).status_code == 404
    # Regnskapet blir værende: selskapet finnes, uten eier, og den andre eieren har fortsatt tilgang.
    assert admin.execute("select count(*) n from bokbuzz.accounts where company_id = %s", [own]).fetchone()["n"] > 0
    assert admin.execute("select count(*) n from bokbuzz.company_members where company_id = %s",
                         [own]).fetchone()["n"] == 0
    assert client.get(f"/companies/{other}/accounts", headers=auth(other_owner)).status_code == 200
    ev = admin.execute("select payload from bokbuzz.audit_events where company_id = %s and event_type ="
                       " 'member.removed'", [own]).fetchone()
    assert ev["payload"]["reason"] == "account_deleted"
    # To ganger er greit.
    r = client.post("/me/delete-account", headers=h, json={"confirm": True, "email": "ola@example.no"})
    assert r.status_code == 200 and r.json()["memberships_removed"] == 0

    lines = process_deletions(admin)
    assert any(str(user) in line for line in lines)
    row = admin.execute("select processed_at from bokbuzz.account_deletion_requests where user_id = %s",
                        [user]).fetchone()
    assert row["processed_at"] is not None


def test_last_owner_still_protected_for_others(client, app_db, admin, user):
    company = create_company(app_db, user, year=2026)
    other = uuid.uuid4()
    add_member(admin, company, other, "owner")
    # Den andre eieren sletter kontoen sin; den første er fortsatt eier og kan ikke fjernes av andre.
    r = client.post("/me/delete-account", headers=auth_email(other, "b@example.no"),
                    json={"confirm": True, "email": "b@example.no"})
    assert r.status_code == 200
    try:
        admin.execute("delete from bokbuzz.company_members where company_id = %s and user_id = %s", [company, user])
        raise AssertionError("skulle feilet")
    except Exception as e:  # noqa: BLE001
        assert "minst én eier" in str(e)


def test_last_owner_must_arrange_access_before_account_deletion(client, app_db, admin, company, user):
    post_manual(app_db, company, user, simple_draft())
    h = auth_email(user, "eier@example.no")
    body = {"confirm": True, "email": "eier@example.no"}
    denied = client.post("/me/delete-account", headers=h, json=body)
    assert denied.status_code == 409 and denied.json()["error"] == "last_owner_history"
    assert not admin.execute("select 1 from bokbuzz.account_deletion_requests where user_id=%s", [user]).fetchone()
    assert client.get(f"/companies/{company}/accounts", headers=h).status_code == 200
    successor = uuid.uuid4()
    add_member(admin, company, successor, "owner")
    assert client.post("/me/delete-account", headers=h, json=body).status_code == 200
    assert client.get(f"/companies/{company}/accounts", headers=auth(successor)).status_code == 200
