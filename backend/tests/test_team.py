"""Fase 5: invitasjoner, roller, revisortilgang og abonnement."""

from __future__ import annotations

import time
import uuid
from datetime import UTC, datetime, timedelta

import conftest
import jwt
from conftest import auth, create_company, fake_jpeg


def auth_email(user: uuid.UUID, email: str) -> dict[str, str]:
    now = int(time.time())
    tok = jwt.encode({"sub": str(user), "aud": "authenticated", "aal": "aal2", "iat": now, "exp": now + 3600,
                      "role": "authenticated", "email": email}, conftest.JWT_SECRET, algorithm="HS256")
    return {"authorization": f"Bearer {tok}"}


def accept(client, token, user, email):
    return client.post("/invitations/accept", json={"token": token}, headers=auth_email(user, email))


def invite(client, company, owner, email, role, **extra):
    r = client.post(f"/companies/{company}/invitations", json={"email": email, "role": role, **extra},
                    headers=auth(owner))
    assert r.status_code == 201, r.text
    return r.json()


def join(client, company, owner, role, email=None, **extra) -> uuid.UUID:
    email = email or f"{uuid.uuid4().hex[:8]}@example.no"
    tok = invite(client, company, owner, email, role, **extra)["token"]
    u = uuid.uuid4()
    r = accept(client, tok, u, email)
    assert r.status_code == 200, r.text
    return u


def test_invite_and_accept(client, app_db, company, user):
    t = invite(client, company, user, "Kari@Example.no", "accountant")
    assert "token" in t and t["email"] == "kari@example.no"
    assert len(client.get(f"/companies/{company}/invitations", headers=auth(user)).json()) == 1
    p = client.post("/invitations/preview", json={"token": t["token"]}, headers=auth(uuid.uuid4())).json()
    assert p["status"] == "open" and p["role"] == "accountant"
    # Feil e-post kan ikke bruke lenken.
    kari = uuid.uuid4()
    r = accept(client, t["token"], kari, "ola@example.no")
    assert r.status_code == 409 and r.json()["error"] == "invitation_email_mismatch"
    r = accept(client, t["token"], kari, "kari@example.no")
    assert r.status_code == 200 and r.json()["company_id"] == str(company)
    # Lenken kan bare brukes én gang.
    r = accept(client, t["token"], uuid.uuid4(), "kari@example.no")
    assert r.status_code == 409 and r.json()["error"] == "invitation_closed"
    members = client.get(f"/companies/{company}/members", headers=auth(kari)).json()
    assert {m["role"] for m in members} == {"owner", "accountant"}
    assert client.get(f"/companies/{company}/audit/verify", headers=auth(user)).json() == {"ok": True}


def test_only_owner_manages_team(client, app_db, company, user):
    acc = join(client, company, user, "accountant")
    r = client.post(f"/companies/{company}/invitations", json={"email": "x@example.no", "role": "owner"},
                    headers=auth(acc))
    assert r.status_code == 403
    assert client.patch(f"/companies/{company}/members/{acc}", json={"role": "owner"},
                        headers=auth(acc)).status_code == 403
    assert client.delete(f"/companies/{company}/members/{user}", headers=auth(acc)).status_code == 403
    # Eieren kan endre rolle; den siste eieren kan ikke fjernes.
    assert client.patch(f"/companies/{company}/members/{acc}", json={"role": "reader"},
                        headers=auth(user)).json()["role"] == "reader"
    r = client.patch(f"/companies/{company}/members/{user}", json={"role": "reader"}, headers=auth(user))
    assert r.status_code == 409 and r.json()["error"] == "last_owner"
    r = client.delete(f"/companies/{company}/members/{user}", headers=auth(user))
    assert r.status_code == 409
    # Et medlem kan gå ut selv.
    assert client.delete(f"/companies/{company}/members/{acc}", headers=auth(acc)).status_code == 204
    assert client.get(f"/companies/{company}", headers=auth(acc)).status_code == 404


def test_uploader_can_only_upload(client, app_db, company, user):
    up = join(client, company, user, "uploader")
    r = client.post(f"/companies/{company}/documents", files={"file": ("k.jpg", fake_jpeg("up"), "image/jpeg")},
                    headers=auth(up))
    assert r.status_code == 201, r.text
    assert client.get(f"/companies/{company}/documents", headers=auth(up)).status_code == 200
    for path in ("/vouchers", "/proposals?status=all", "/accounts", "/members", "/overview"):
        assert client.get(f"/companies/{company}{path}", headers=auth(up)).status_code == 403, path


def test_uploader_only_sees_own_files_and_reader_cannot_run_ai(client, company, user, worker_db, storage):
    from test_virus_scan import FakeScanner, ScanResult, run

    uploader = join(client, company, user, "uploader")
    reader = join(client, company, user, "reader", email="reader@example.no")
    url = f"/companies/{company}/documents"

    def send(actor, name, seed):
        return client.post(url, files={"file": (name, fake_jpeg(seed), "image/jpeg")}, headers=auth(actor))

    other_doc = send(user, "privat.jpg", "annen").json()
    own_doc = send(uploader, "egen.jpg", "egen").json()
    assert [d["id"] for d in client.get(url, headers=auth(uploader)).json()] == [own_doc["id"]]
    assert client.get(f"{url}/{own_doc['id']}/content", headers=auth(uploader)).status_code == 409
    run(worker_db, storage, FakeScanner(ScanResult(clean=True)), company)
    for suffix in ("", "/content"):
        assert client.get(f"{url}/{other_doc['id']}{suffix}", headers=auth(uploader)).status_code == 404
        assert client.get(f"{url}/{own_doc['id']}{suffix}", headers=auth(uploader)).status_code == 200
    assert send(uploader, "kopi.jpg", "annen").json() == {"duplicate": True}
    assert len(client.get(url, headers=auth(user)).json()) == 2
    check = f"/companies/{company}/ai-selftest"
    assert client.get(check, headers=auth(reader)).status_code == 403
    assert client.post(check, headers=auth(reader)).status_code == 403
    assert client.post(f"{url}/{own_doc['id']}/retry-ai", headers=auth(reader)).status_code == 403


def test_auditor_reads_until_expiry(client, app_db, admin, company, user):
    soon = (datetime.now(UTC) + timedelta(days=30)).isoformat()
    r = client.post(f"/companies/{company}/invitations", json={"email": "r@example.no", "role": "auditor"},
                    headers=auth(user))
    assert r.status_code == 422 or r.json()["error"] == "auditor_needs_expiry"
    aud = join(client, company, user, "auditor", access_expires_at=soon)
    assert client.get(f"/companies/{company}/vouchers", headers=auth(aud)).status_code == 200
    assert client.get(f"/companies/{company}/audit/verify", headers=auth(aud)).status_code == 200
    # Revisoren kan ikke føre eller laste opp.
    r = client.post(f"/companies/{company}/documents", files={"file": ("k.jpg", fake_jpeg("a"), "image/jpeg")},
                    headers=auth(aud))
    assert r.status_code == 403
    # Etter sluttdato er tilgangen borte.
    admin.execute("alter table bokbuzz.company_members disable trigger company_members_last_owner")
    admin.execute("update bokbuzz.company_members set expires_at = now() - interval '1 minute'"
                  " where user_id = %s", [aud])
    admin.execute("alter table bokbuzz.company_members enable trigger company_members_last_owner")
    assert client.get(f"/companies/{company}/vouchers", headers=auth(aud)).status_code == 404


def test_revoked_and_replaced_invitations(client, app_db, company, user):
    first = invite(client, company, user, "p@example.no", "reader")
    second = invite(client, company, user, "p@example.no", "accountant")
    r = accept(client, first["token"], uuid.uuid4(), "p@example.no")
    assert r.json()["error"] == "invitation_closed"
    assert client.delete(f"/companies/{company}/invitations/{second['id']}", headers=auth(user)).status_code == 204
    r = accept(client, second["token"], uuid.uuid4(), "p@example.no")
    assert r.json()["error"] == "invitation_closed"


def test_subscription_trial(client, app_db, company, user):
    s = client.get(f"/companies/{company}/subscription", headers=auth(user)).json()
    assert s["status"] == "trialing" and 29 <= s["trial_days_left"] <= 30 and s["payments_available"] is False


def test_invitation_isolated_between_companies(client, app_db, company, user):
    other = uuid.uuid4()
    theirs = create_company(app_db, other)
    t = invite(client, company, user, "z@example.no", "reader")
    assert client.delete(f"/companies/{theirs}/invitations/{t['id']}", headers=auth(other)).status_code == 404
    assert client.get(f"/companies/{company}/invitations", headers=auth(other)).status_code == 404
