"""Fase 8 del 2: godkjenning av vilkår, e-post for invitasjoner og RLS på referansetabeller."""

from __future__ import annotations

import uuid

import psycopg
import pytest
from conftest import auth, create_company, random_orgnr
from fastapi.testclient import TestClient
from test_firms import new_client, new_firm
from test_team import auth_email

from bokbuzz.api.app import create_app
from bokbuzz.api.deps import Services
from bokbuzz.auth import TokenVerifier
from bokbuzz.mailer import MemoryMailer
from bokbuzz.terms import VERSION as TERMS


@pytest.fixture
def mailer() -> MemoryMailer:
    return MemoryMailer()


@pytest.fixture
def mail_client(settings, app_db, storage, mailer) -> TestClient:
    settings.app_url = "https://app.bokbuzz.test/"
    return TestClient(create_app(Services(settings=settings, db=app_db, storage=storage,
                                          verifier=TokenVerifier(settings), mailer=mailer)))


def test_company_requires_current_terms_and_records_them(client):
    owner = uuid.uuid4()
    body = {"orgnr": random_orgnr(), "name": "Frisør AS", "org_form": "AS"}
    for bad in ({}, {"accepted_terms": "2020-01-01"}):
        r = client.post("/companies", json={**body, **bad}, headers=auth(owner))
        assert r.status_code == 422 and r.json()["error"] == "terms_required"
    assert client.get("/terms", headers=auth(owner)).json() == {"version": TERMS}
    r = client.post("/companies", json={**body, "accepted_terms": TERMS}, headers=auth_email(owner, "Eier@Frisor.no"))
    assert r.status_code == 201, r.text
    rows = client.get(f"/companies/{r.json()['id']}/terms", headers=auth(owner)).json()
    assert {(x["document"], x["version"], x["email"]) for x in rows} == {
        ("terms", TERMS, "eier@frisor.no"), ("dpa", TERMS, "eier@frisor.no")}


def test_firm_records_terms_on_join_and_dpa_per_client(client, admin):
    fid, boss = new_firm(admin, client)
    cid = new_client(client, fid, boss)
    rows = client.get(f"/companies/{cid}/terms", headers=auth(boss)).json()
    assert [(x["document"], x["firm_id"]) for x in rows] == [("dpa", str(fid))]
    firm_rows = admin.execute("select document from bokbuzz.terms_acceptances"
                              " where firm_id = %s and company_id is null", [fid]).fetchall()
    assert sorted(r["document"] for r in firm_rows) == ["dpa", "terms"]
    r = client.post(f"/firms/{fid}/clients", headers=auth(boss),
                    json={"orgnr": random_orgnr(), "name": "Uten vilkår AS", "org_form": "AS"})
    assert r.status_code == 422 and r.json()["error"] == "terms_required"


def test_cannot_record_terms_for_someone_elses_company(app_db):
    victim = create_company(app_db, uuid.uuid4())
    attacker = uuid.uuid4()
    with pytest.raises(psycopg.errors.InsufficientPrivilege), app_db.tx(attacker) as conn:
        conn.execute("insert into bokbuzz.terms_acceptances (user_id, document, version, company_id)"
                     " values (%s, 'dpa', %s, %s)", [attacker, TERMS, victim])


def test_invitations_are_emailed_with_link(mail_client, mailer, client, app_db):
    owner = uuid.uuid4()
    cid = create_company(app_db, owner)
    r = mail_client.post(f"/companies/{cid}/invitations", json={"email": "Kunde@Example.no", "role": "uploader"},
                         headers=auth_email(owner, "eier@example.no"))
    assert r.status_code == 201 and r.json()["email_sent"] is True
    mail = mailer.sent[-1]
    assert mail.to == "kunde@example.no" and "Test Taxi" in mail.subject
    assert f"https://app.bokbuzz.test/invitasjon/{r.json()['token']}" in mail.text
    assert "eier@example.no" in mail.text and "opplaster" in mail.text
    # Uten e-postoppsett sendes ingenting, og lenken vises i appen.
    r = client.post(f"/companies/{cid}/invitations", json={"email": "b@example.no", "role": "reader"},
                    headers=auth(owner))
    assert r.status_code == 201 and r.json()["email_sent"] is False and r.json()["token"]


def test_firm_invitations_are_emailed(mail_client, mailer, client, admin):
    fid, boss = new_firm(admin, client, "Mail Regnskap AS")
    r = mail_client.post(f"/firms/{fid}/invitations", json={"email": "ny@kontor.no"}, headers=auth(boss))
    assert r.status_code == 201 and r.json()["email_sent"] is True
    assert mailer.sent[-1].to == "ny@kontor.no" and "Mail Regnskap AS" in mailer.sent[-1].subject
    assert f"/kontor-invitasjon/{r.json()['token']}" in mailer.sent[-1].text


def test_reference_tables_have_rls_and_stay_readable(client, admin, user):
    rows = admin.execute("select relname, relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace"
                         " where n.nspname = 'bokbuzz' and relname in"
                         " ('vat_codes', 'vat_rates', 'aga_rates', 'account_templates')").fetchall()
    assert len(rows) == 4 and all(r["relrowsecurity"] for r in rows)
    assert len(client.get("/vat-codes", headers=auth(user)).json()) > 5
