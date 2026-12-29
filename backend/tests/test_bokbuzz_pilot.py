"""Regresjonstester. Bruk bare prosjektets isolerte testdatabase (se conftest.py)."""

from datetime import date
from pathlib import Path
from time import time

import jwt
import pytest
from conftest import JWT_SECRET, auth, fake_jpeg, post_manual, simple_draft
from lxml import etree
from test_bank import camt, entry, run_reconcile, transactions, upload
from test_invoicing import issued
from test_invoicing import settings as invoice_settings
from test_review_two_clicks import pending_proposal

from bokbuzz.auth import AuthError, TokenVerifier
from bokbuzz.errors import Conflict, ValidationFailed
from bokbuzz.vat.return_draft import Term, to_xml


@pytest.mark.parametrize("kind", ["annual", "bimonthly"])
@pytest.mark.parametrize("ore", [0, 12345])
def test_official_vat_xml(kind, ore):
    schema = etree.XMLSchema(etree.parse(str(Path(__file__).parent / "fixtures/vat" / "mva-v1.0.xsd")))
    draft = dict(
        kind=kind,
        year=2026,
        term=1,
        total_ore=ore,
        company={"orgnr": "999999999"},
        lines=[dict(direction="output", code="3", rate_bp=2500, base_ore=ore * 4, vat_ore=ore)] if ore else [],
    )
    xml = to_xml(draft, system_version="1.0", reference="test-1")
    schema.assertValid(etree.fromstring(xml.encode()))


def test_no_input_vat_before_registration(app_db, company, user, admin):
    admin.execute("update bokbuzz.companies set vat_registered = false where id = %s", [company])
    with pytest.raises(ValidationFailed, match="registrert"):
        post_manual(app_db, company, user, simple_draft())
    post_manual(app_db, company, user, simple_draft(vat=False))


def test_late_receipt_after_settlement(client, app_db, company, user):
    post_manual(app_db, company, user, simple_draft(100_000, date(2026, 1, 31)))
    url = f"/companies/{company}/vat-returns/2026/1/settlement"
    data = client.get(url, headers=auth(user)).json()
    assert data["to_pay_ore"] == -25_000
    result = client.post(url, headers=auth(user), json={"confirm": True, "content_hash": data["content_hash"]})
    assert result.status_code == 201
    with pytest.raises(Conflict, match="MVA"):
        post_manual(app_db, company, user, simple_draft(50_000, date(2026, 2, 4)))
    post_manual(app_db, company, user, simple_draft(50_000, date(2026, 3, 4)))


def test_warning_added_before_bulk_commit(client, app_db, worker_db, storage, company, user, admin):
    pid = pending_proposal(client, app_db, worker_db, storage, company, user)
    url = f"/companies/{company}/proposals"
    item = client.post(url + "/bulk-review", headers=auth(user), json={"proposal_ids": [pid]}).json()["items"][0]
    admin.execute('update bokbuzz.proposals set warnings = \'[{"code":"check"}]\' where id = %s', [pid])
    response = client.post(
        url + "/bulk-approve",
        headers=auth(user),
        json={"confirm": True, "items": [{"proposal_id": pid, "review_token": item["review_token"]}]},
    )
    assert response.json()["approved"] == 0


def test_kid_after_manual_payment_rolls_back(client, company, user, worker_db, admin):
    invoice_settings(client, company, user)
    invoice = issued(client, company, user)["invoice"]
    upload(
        client,
        company,
        user,
        camt([entry("1250.00", "CRDT", "2026-03-12", ref="K1", name="Hansen Eiendom AS", kid=invoice["kid"])]),
    )
    run_reconcile(worker_db, company)
    pid = transactions(client, company, user)[0]["proposal_id"]
    path = f"/companies/{company}"
    inv = path + f"/invoices/{invoice['id']}"
    proposal = path + f"/proposals/{pid}"
    token = client.post(proposal + "/review", headers=auth(user)).json()["review_token"]
    r = client.post(
        inv + "/payments", headers=auth(user), json={"amount_ore": 125_000, "paid_date": "2026-03-12", "confirm": True}
    )
    assert r.status_code == 201
    r = client.post(proposal + "/approve", headers=auth(user), json={"confirm": True, "review_token": token})
    after = client.get(inv, headers=auth(user)).json()
    assert (r.status_code, after["outstanding_ore"], len(after["payments"])) == (409, 0, 1)
    n = admin.execute("select count(*) as n from bokbuzz.vouchers where company_id=%s", [company]).fetchone()["n"]
    assert n == 2


def test_production_blocks_legacy_payroll(client, settings, company, user):
    settings.environment = "prod"
    settings.supabase_url = "https://issuer.example"
    r = client.get(
        f"/companies/{company}/payroll/terms/2026/2/payment-file?kind=withholding", headers=local_prod_auth(user)
    )
    assert r.status_code == 403
    assert r.json()["error"] == "payroll_disabled"


@pytest.mark.parametrize(
    ("year", "term", "kind", "due"),
    [
        (2026, 4, "bimonthly", date(2026, 10, 12)),  # lørdag
        (2023, 1, "bimonthly", date(2023, 4, 11)),  # andre påskedag
        (2020, 1, "bimonthly", date(2020, 4, 14)),  # kalendertest uten ekstraordinære utsettelser
        (2029, 2, "bimonthly", date(2029, 6, 11)),
        (2028, 1, "annual", date(2029, 3, 12)),
    ],
)
def test_ordinary_vat_calendar(year, term, kind, due):
    assert Term(year, term, kind).due == due


def test_voucher_pages(client, company, user, app_db):
    ids = [str(post_manual(app_db, company, user, simple_draft(n)).id) for n in (5000, 8000, 12000)]
    url = f"/companies/{company}/vouchers?year=2026&limit=2"
    pages = [client.get(f"{url}&offset={n}", headers=auth(user)).json() for n in (0, 2, 4)]
    assert list(map(len, pages)) == [2, 1, 0]
    assert [v["id"] for page in pages for v in page] == ids
    assert client.get(f"{url}&offset=-1", headers=auth(user)).status_code == 422


def local_prod_auth(user, **changes):
    now = int(time())
    claims = dict(
        sub=str(user),
        iss="https://issuer.example/auth/v1",
        aud="authenticated",
        iat=now,
        exp=now + 60,
        aal="aal2",
        role="authenticated",
    )
    claims.update(changes)
    token = jwt.encode({k: v for k, v in claims.items() if v is not None}, JWT_SECRET, algorithm="HS256")
    return {"Authorization": f"Bearer {token}"}


def test_prod_identity(settings, user):
    settings.supabase_url = "https://issuer.example"
    settings.environment = "prod"
    verifier = TokenVerifier(settings)

    def check(**changes):
        return verifier.verify(local_prod_auth(user, **changes)["Authorization"].split()[1])

    assert check().user_id == user
    for invalid in (dict(exp=None), dict(iat=None), dict(iss="https://invalid.example/auth/v1"), dict(iss=None)):
        with pytest.raises(AuthError):
            check(**invalid)
    settings.supabase_url = None
    with pytest.raises(AuthError):
        check()


def test_no_production_demo_bypass(client, settings, user):
    settings.supabase_url = "https://issuer.example"
    settings.environment = "prod"
    response = client.get("/companies", headers=local_prod_auth(user, aal="aal1", app_metadata={"mfa_exempt": True}))
    assert response.status_code == 403


@pytest.mark.parametrize("tax", [2200000, 1900000, 0])
def test_tax_only_once_after_close(client, app_db, user, tax):
    from conftest import create_company
    from test_overview import get
    from test_year_end import sale as sale_without_vat

    cid = create_company(app_db, user, year=2025, org_form="AS")
    post_manual(app_db, cid, user, sale_without_vat(date(2025, 5, 1), 10000000))
    url = f"/companies/{cid}/year-end/2025"
    year = client.get(f"{url}?tax_ore={tax}", headers=auth(user)).json()
    r = client.post(
        url + "/close", headers=auth(user), json={"content_hash": year["content_hash"], "tax_ore": tax, "confirm": True}
    )
    assert r.status_code == 201
    data = get(client, cid, user, "2025-12-31")
    assert data["year"]["result_ore"] == 10000000 - tax
    assert next(x["amount_ore"] for x in data["safe_to_spend"]["reserves"] if x["key"] == "tax") == tax


def test_only_verified_mandate_can_register_production_company(client, settings, user):
    from conftest import random_orgnr

    from bokbuzz.terms import VERSION

    settings.environment = "prod"
    settings.supabase_url = "https://issuer.example"
    org = random_orgnr()
    body = dict(name="Syntetisk foretak", orgnr=org, accepted_terms=VERSION)
    for wrong in (
        {"user_metadata": {"verified_orgnrs": [org]}},
        {"app_metadata": {"verified_orgnrs": org}},
        {"app_metadata": {"verified_orgnrs": ["111111111"]}},
    ):
        denied = client.post("/companies", headers=local_prod_auth(user, **wrong), json=body)
        assert denied.status_code == 403 and denied.json()["error"] == "mandate_required"
    allowed = local_prod_auth(user, app_metadata={"verified_orgnrs": [org]})
    missing = client.post("/companies", headers=allowed, json=body)
    assert missing.status_code == 422 and missing.json()["error"] == "vat_status_required"
    body["vat_registered"] = False
    assert client.post("/companies", headers=allowed, json=body).status_code == 201


def test_archive_is_available_without_bank_details_or_payment_files(client, company, user, settings):
    from test_payroll import approve, employee, new_run, setup_payroll

    setup_payroll(client, company, user)
    emp = employee(client, company, user)
    run = approve(client, company, user, new_run(client, company, user)).json()["run"]
    path = f"/companies/{company}/payroll/runs"
    settings.environment = "prod"
    settings.supabase_url = "https://issuer.example"
    headers = local_prod_auth(user)
    assert client.get(path, headers=headers).json()[0]["id"] == run["id"]
    path += "/" + run["id"]
    detail = client.get(path, headers=headers).json()
    assert detail["voucher_draft"] is None and "bank_account" not in detail["lines"][0]
    slip = client.get(path + "/payslips/" + emp["id"], headers=headers)
    assert slip.status_code == 200 and "bank_account" not in slip.json()["line"]
    assert client.get(path + "/payment-file", headers=headers).status_code == 403
    assert client.post(path + "/cancel", headers=headers).status_code == 403


def test_change_of_payment_recipient_invalidates_approval(client, company, user, admin):
    from test_payroll import account, approve, employee, new_run, setup_payroll

    setup_payroll(client, company, user)
    emp = employee(client, company, user)
    draft = new_run(client, company, user)
    path = f"/companies/{company}/payroll/runs/{draft['run']['id']}"

    def change():
        admin.execute("update bokbuzz.employees set bank_account=%s where id=%s", [account(), emp["id"]])

    change()
    assert approve(client, company, user, draft).status_code == 409
    new = client.get(path, headers=auth(user)).json()
    assert approve(client, company, user, new).status_code == 200
    change()
    response = client.get(path + "/payment-file", headers=auth(user))
    assert response.status_code == 409 and response.json()["error"] == "payroll_payment_changed"


def test_withholding_and_aga_follow_payment_month(client, company, user):
    from test_payroll import approve, employee, new_run, setup_payroll

    setup_payroll(client, company, user)
    employee(client, company, user)
    draft = new_run(client, company, user, month=2, pay_date="2026-03-31")
    assert draft["a_melding_due"] == "2026-04-07" and draft["withholding_due"] == "2026-04-01"
    assert approve(client, company, user, draft).status_code == 200
    path = f"/companies/{company}/payroll/terms/2026/"
    assert client.get(path + "1", headers=auth(user)).json()["aga_ore"] == 0
    assert client.get(path + "2", headers=auth(user)).json()["aga_ore"] == draft["totals"]["aga_ore"]


@pytest.mark.parametrize(
    ("paid", "due"),
    [
        ("2026-04-01", "2026-04-07"),
        ("2026-04-30", "2026-05-04"),
        ("2026-12-24", "2026-12-28"),
        ("2026-12-31", "2027-01-04"),
    ],
)
def test_withholding_calendar(paid, due):
    from bokbuzz.deadlines import withholding_due

    assert withholding_due(date.fromisoformat(paid)) == date.fromisoformat(due)


def test_unregistered_gross_proposal_needs_individual_confirmation(
    client, app_db, admin, company, user, worker_db, storage
):
    from test_proposals import proposals, receipt, run_jobs
    from test_proposals import upload as receipt_upload

    from bokbuzz.ai.base import ModelRouter
    from bokbuzz.ai.fake import FakeModel

    admin.execute("update bokbuzz.companies set vat_registered=false where id=%s", [company])
    receipt_upload(client, company, user)
    model = FakeModel("lite", receipt())
    run_jobs(worker_db, storage, ModelRouter(model, model), company)
    [p] = proposals(app_db, user, company)
    assert "ikke MVA-registrert" in model.calls[0].prompt
    assert p["extraction"]["lines"][0]["vat_amount_ore"] == 12500
    line = p["draft"]["lines"][0]
    assert (line["amount_ore"], line["vat_code"], line["vat_amount_ore"]) == (62500, "0", 0)
    assert any(w["code"] == "no_vat_deduction" for w in p["warnings"])
    path = f"/companies/{company}/proposals"
    pid = str(p["id"])
    bulk = client.post(path + "/bulk-review", headers=auth(user), json={"proposal_ids": [pid]})
    assert bulk.json()["items"] == []
    token = client.post(path + "/" + pid + "/review", headers=auth(user)).json()["review_token"]
    r = client.post(path + "/" + pid + "/approve", headers=auth(user), json={"confirm": True, "review_token": token})
    assert r.status_code == 200 and all(ln["account"] != "2710" for ln in r.json()["lines"])


def test_production_scan_gate_and_old_originals(client, settings, company, user, worker_db, storage, admin, app_db):
    from test_proposals import proposals
    from test_virus_scan import FakeScanner, run
    from test_virus_scan import upload as upload_file

    from bokbuzz.admin import rescan_originals
    from bokbuzz.documents.scanning import ScanResult

    doc = upload_file(client, company, user, "old")
    run(worker_db, storage, FakeScanner(None), company)
    settings.environment = "prod"
    settings.supabase_url = "https://issuer.example"
    headers = local_prod_auth(user)
    blocked = client.post(f"/companies/{company}/documents", headers=headers,
                          files={"file": ("k.jpg", fake_jpeg("blocked"), "image/jpeg")})
    assert blocked.status_code == 503 and blocked.json()["detail"]["error"] == "scan_unavailable"
    settings.document_scanner_configured = True
    content = f"/companies/{company}/documents/{doc}/content"
    assert client.get(content, headers=headers).json()["error"] == "scan_required"
    [p] = proposals(app_db, user, company)
    path = f"/companies/{company}/proposals/{p['id']}"
    t = client.post(path + "/review", headers=headers).json()["review_token"]
    assert client.post(path + "/approve", headers=headers, json={"confirm": True, "review_token": t}).status_code == 409
    assert rescan_originals(admin) >= 1
    assert rescan_originals(admin, True) >= 1
    assert rescan_originals(admin, True) == 0
    model = run(worker_db, storage, FakeScanner(ScanResult(True)), company)
    assert model.calls == [] and len(proposals(app_db, user, company)) == 1
    assert client.get(content, headers=headers).status_code == 200
    assert client.post(path + "/approve", headers=headers, json={"confirm": True, "review_token": t}).status_code == 200


def test_production_scanner_never_marked_clean_by_default():
    from bokbuzz.documents.scanning import ScannerUnavailable, build_scanner

    with pytest.raises(ScannerUnavailable):
        build_scanner(None, 3310, 5, "prod").scan(b"test")


def test_reversal_cannot_silently_break_bank_match(client, user, company, worker_db, app_db):
    v = post_manual(app_db, company, user, simple_draft(50000, date(2026, 3, 10)))
    upload(client, company, user, camt([entry("625.00", "DBIT", "2026-03-12", ref="AND1")]))
    run_reconcile(worker_db, company)
    [tx] = transactions(client, company, user)
    path = f"/companies/{company}"

    def reverse():
        return client.post(
            path + f"/vouchers/{v.id}/reverse", headers=auth(user), json={"reason": "Må avklares", "confirm": True}
        )

    assert reverse().json()["error"] == "bank_linked"
    r = client.post(path + f"/bank/matches/{tx['match']['id']}", json={"accept": True}, headers=auth(user))
    assert r.status_code == 200
    assert reverse().json()["error"] == "bank_linked"
    assert transactions(client, company, user)[0]["status"] == "matched"


def test_active_worker_keeps_its_row_after_expiry(worker_db, company, admin):
    from bokbuzz import jobs

    with worker_db.tx() as c:
        jobs.enqueue(c, kind="probe", payload={}, company_id=company)
    calls = []

    def handle(conn, job):
        calls.append(job["id"])
        conn.execute("select pg_sleep(1.05)")  # Leien må faktisk ha utløpt også for en annen arbeider.
        with worker_db.tx() as other:
            assert jobs.claim(other, 1, company) is None

    assert jobs.run_once(worker_db, {"probe": handle}, lease_seconds=1, company_id=company)
    assert len(calls) == 1
    assert admin.execute("select status from bokbuzz.jobs where id=%s", [calls[0]]).fetchone()["status"] == "done"
