"""Fase 8: regnskapskontor med ansatte og kunder."""

from __future__ import annotations

import uuid

from conftest import auth, create_company, fake_jpeg, random_orgnr
from test_team import accept, auth_email, invite

from bokbuzz.firms.service import create_firm
from bokbuzz.terms import VERSION as TERMS


def new_firm(admin, client, name="Regnskap AS"):
    """Bokbuzz oppretter kontoret, og lederen takker ja til admin-invitasjonen."""
    email = f"leder-{uuid.uuid4().hex[:6]}@kontor.no"
    fid, token = create_firm(admin, name=name, orgnr="", admin_email=email)
    boss = uuid.uuid4()
    p = client.post("/firm-invitations/preview", json={"token": token}, headers=auth(boss)).json()
    assert p == {"firm_name": name, "role": "admin", "email": email, "status": "open"}
    r = client.post("/firm-invitations/accept", json={"token": token, "accepted_terms": TERMS},
                    headers=auth_email(boss, email))
    assert r.status_code == 200 and r.json()["firm_id"] == str(fid), r.text
    return fid, boss


def add_staff(client, fid, boss):
    email = f"ansatt-{uuid.uuid4().hex[:6]}@kontor.no"
    t = client.post(f"/firms/{fid}/invitations", json={"email": email}, headers=auth(boss))
    assert t.status_code == 201, t.text
    u = uuid.uuid4()
    r = client.post("/firm-invitations/accept", json={"token": t.json()["token"], "accepted_terms": TERMS},
                    headers=auth_email(u, email))
    assert r.status_code == 200, r.text
    return u


def new_client(client, fid, user, name="Kunde AS", org_form="AS"):
    r = client.post(f"/firms/{fid}/clients", headers=auth(user),
                    json={"orgnr": random_orgnr(), "name": name, "org_form": org_form, "accepted_terms": TERMS})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def test_firm_staff_see_all_clients_and_customer_uploads(client, admin):
    fid, boss = new_firm(admin, client)
    assert [f["role"] for f in client.get("/firms", headers=auth(boss)).json()] == ["admin"]
    c1 = new_client(client, fid, boss, "Alfa AS")
    # En ansatt som kommer senere får tilgang til eksisterende kunder.
    kari = add_staff(client, fid, boss)
    c2 = new_client(client, fid, kari, "Beta ENK", "ENK")
    for u in (boss, kari):
        names = {c["name"]: c for c in client.get("/companies", headers=auth(u)).json()}
        assert set(names) == {"Alfa AS", "Beta ENK"}
        assert {c["role"] for c in names.values()} == {"accountant"}
        assert client.get(f"/companies/{c1}/accounts", headers=auth(u)).status_code == 200
    rows = client.get(f"/firms/{fid}/clients", headers=auth(kari)).json()
    assert [r["name"] for r in rows] == ["Alfa AS", "Beta ENK"]
    assert rows[0]["has_customer"] is False and rows[0]["to_review"] == 0

    # Regnskapsføreren inviterer kunden som opplaster. Kunden laster opp, kontoret ser bilaget.
    t = invite(client, c2, kari, "kunde@beta.no", "uploader")
    cust = uuid.uuid4()
    assert accept(client, t["token"], cust, "kunde@beta.no").status_code == 200
    up = client.post(f"/companies/{c2}/documents", files={"file": ("k.jpg", fake_jpeg("k"), "image/jpeg")},
                     headers=auth(cust))
    assert up.status_code == 201, up.text
    assert client.get(f"/companies/{c2}/accounts", headers=auth(cust)).status_code == 403
    beta = next(r for r in client.get(f"/firms/{fid}/clients", headers=auth(boss)).json() if r["id"] == c2)
    assert beta["uploads_7d"] == 1 and beta["last_upload_at"] and beta["has_customer"] is True
    # Kontorets regnskapsfører kan ikke gjøre seg selv til regnskapsfører i en annen rolle eller invitere ansatte.
    r = client.post(f"/companies/{c2}/invitations", json={"email": "x@y.no", "role": "accountant"},
                    headers=auth(kari))
    assert r.status_code == 403


def test_remove_staff_and_end_client(client, admin):
    fid, boss = new_firm(admin, client)
    kari = add_staff(client, fid, boss)
    cid = new_client(client, fid, boss)
    # Ansatte kan ikke invitere eller fjerne andre; admin kan.
    assert client.post(f"/firms/{fid}/invitations", json={"email": "a@b.no"}, headers=auth(kari)).status_code == 403
    assert client.delete(f"/firms/{fid}/members/{boss}", headers=auth(kari)).status_code == 403
    assert client.delete(f"/firms/{fid}/members/{boss}", headers=auth(boss)).json()["error"] == "last_admin"
    # Kontortilgang kan ikke fjernes eller endres i selskapets team.
    r = client.delete(f"/companies/{cid}/members/{kari}", headers=auth(boss))
    assert r.status_code in (403, 409)
    assert client.delete(f"/firms/{fid}/members/{kari}", headers=auth(boss)).status_code == 204
    assert client.get(f"/companies/{cid}/accounts", headers=auth(kari)).status_code == 404
    assert client.get(f"/firms/{fid}/clients", headers=auth(kari)).status_code == 404

    # Kunden blir eier og avslutter samarbeidet: kontoret mister tilgangen.
    t = invite(client, cid, boss, "eier@kunde.no", "owner")
    owner = uuid.uuid4()
    assert accept(client, t["token"], owner, "eier@kunde.no").status_code == 200
    assert client.get(f"/companies/{cid}/firm", headers=auth(owner)).json()["id"] == str(fid)
    r = client.delete(f"/companies/{cid}/members/{boss}", headers=auth(owner))
    assert r.status_code == 409 and r.json()["error"] == "firm_member"
    assert client.delete(f"/companies/{cid}/firm", headers=auth(boss)).status_code == 403
    assert client.delete(f"/companies/{cid}/firm", headers=auth(owner)).status_code == 204
    assert client.get(f"/companies/{cid}/accounts", headers=auth(boss)).status_code == 404
    assert client.get(f"/firms/{fid}/clients", headers=auth(boss)).json() == []
    assert client.get(f"/companies/{cid}/audit/verify", headers=auth(owner)).json() == {"ok": True}


def test_firms_are_isolated(client, admin, app_db):
    fid, boss = new_firm(admin, client, "Kontor A")
    other_fid, other_boss = new_firm(admin, client, "Kontor B")
    cid = new_client(client, fid, boss)
    own = create_company(app_db, other_boss)
    for method, url in [("GET", f"/firms/{fid}"), ("GET", f"/firms/{fid}/clients"), ("GET", f"/firms/{fid}/members"),
                        ("GET", f"/firms/{fid}/invitations"), ("POST", f"/firms/{fid}/invitations"),
                        ("POST", f"/firms/{fid}/clients"), ("DELETE", f"/firms/{fid}/members/{boss}"),
                        ("PATCH", f"/firms/{fid}/members/{boss}"), ("GET", f"/companies/{cid}/accounts")]:
        body = {"email": "x@y.no", "role": "staff", "orgnr": random_orgnr(), "name": "X"}
        r = client.request(method, url, headers=auth(other_boss), json=body if method in ("POST", "PATCH") else None)
        assert r.status_code == 404, f"{method} {url} ga {r.status_code}: {r.text}"
    # Et vanlig selskap blir ikke kunde hos noe kontor, og kontoret ser bare egne kunder.
    assert client.get(f"/companies/{own}/firm", headers=auth(other_boss)).json() is None
    assert client.get(f"/firms/{other_fid}/clients", headers=auth(other_boss)).json() == []
    # Uten kontor får vanlige brukere en tom liste.
    assert client.get("/firms", headers=auth(uuid.uuid4())).json() == []
