"""Regresjonstester. Bruk bare prosjektets isolerte testdatabase (se conftest.py)."""

from datetime import date
from pathlib import Path

import pytest
from conftest import auth, post_manual, simple_draft
from lxml import etree
from test_bank import camt, entry, run_reconcile, transactions, upload
from test_invoicing import issued
from test_invoicing import settings as invoice_settings
from test_review_two_clicks import pending_proposal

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


def test_change_of_payment_recipient_invalidates_approval(client, company, user, admin):
    from test_payroll import account, approve, employee, new_run, setup_payroll

    setup_payroll(client, company, user)
    emp = employee(client, company, user)
    draft = new_run(client, company, user)
    path = f"/companies/{company}/payroll/runs/{draft['run']['id']}"
    assert "bank_account" not in draft["lines"][0]
    assert len(draft["lines"][0]["account_last4"]) == 4
    assert not draft["payment_file_available"]

    def change():
        admin.execute("update bokbuzz.employees set bank_account=%s where id=%s", [account(), emp["id"]])

    change()
    assert approve(client, company, user, draft).status_code == 409
    new = client.get(path, headers=auth(user)).json()
    assert approve(client, company, user, new).status_code == 200
    assert client.get(path, headers=auth(user)).json()["payment_file_available"] is True
    change()
    assert client.get(path, headers=auth(user)).json()["payment_file_available"] is False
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


def test_vat_status_required_in_production(client, settings, user):
    from conftest import random_orgnr

    from bokbuzz.terms import VERSION

    settings.environment = "prod"
    body = dict(name="Syntetisk foretak", orgnr=random_orgnr(), accepted_terms=VERSION)
    missing = client.post("/companies", headers=auth(user), json=body)
    assert missing.status_code == 422 and missing.json()["error"] == "vat_status_required"
    body["vat_registered"] = False
    assert client.post("/companies", headers=auth(user), json=body).status_code == 201


@pytest.mark.parametrize(("status", "code"), [("pending", "scan_required"), ("infected", "quarantined")])
def test_scan_status_rechecked_at_approval(
    client, app_db, worker_db, storage, company, user, admin, status, code
):
    pid = pending_proposal(client, app_db, worker_db, storage, company, user)
    path = f"/companies/{company}/proposals/{pid}"
    token = client.post(f"{path}/review", headers=auth(user)).json()["review_token"]
    doc = admin.execute("update bokbuzz.documents set scan_status=%s where company_id=%s returning id",
                        [status, company]).fetchone()["id"]
    get = client.get(f"/companies/{company}/documents/{doc}/content", headers=auth(user))
    assert get.status_code == 409 and get.json()["error"] == code
    response = client.post(f"{path}/approve", headers=auth(user), json={"review_token": token, "confirm": True})
    assert response.status_code == 409 and response.json()["error"] == code
    assert not client.get(f"/companies/{company}/vouchers", headers=auth(user)).json()


@pytest.mark.parametrize("account", ["2700", "2710"])
def test_input_cannot_bypass_tax_rules_with_direct_account(app_db, company, user, account):
    from bokbuzz.ledger.models import DraftLine

    draft = simple_draft(vat=False)
    draft.lines[0] = DraftLine(account=account, amount_ore=10000)
    with pytest.raises(ValidationFailed) as error:
        post_manual(app_db, company, user, draft)
    assert error.value.code == "direct_vat_account"


@pytest.mark.parametrize(("code", "tax"), [("0", 1), ("5", 1), ("6", 1), ("1", -1)])
def test_one_ore_tolerance_does_not_invent_vat(app_db, company, user, code, tax):
    from bokbuzz.ledger.models import DraftLine

    draft = simple_draft(1, vat=False)
    draft.lines[0] = DraftLine(account="7000", amount_ore=1, vat_code=code, vat_amount_ore=tax)
    with pytest.raises(ValidationFailed) as error:
        post_manual(app_db, company, user, draft)
    assert error.value.code == "vat_mismatch"


def test_opening_balance_keeps_existing_tax_balance_out_of_new_return(client, company, user):
    from test_compliance import post_opening

    lines = [{"account": "2710", "amount_ore": 10000}, {"account": "2050", "amount_ore": -10000}]
    assert post_opening(client, company, user, lines).status_code == 201
    path = f"/companies/{company}/vat-returns/2026/1"
    assert client.get(path, headers=auth(user)).json()["total_ore"] == 0


@pytest.mark.parametrize("suffix", ["vat-returns/0/1", "vat-returns/9999/1/xml", "payroll/terms/0/1"])
def test_invalid_year_has_customer_error(client, company, user, suffix):
    response = client.get(f"/companies/{company}/{suffix}", headers=auth(user))
    assert response.status_code == 422 and response.json()["error"] == "invalid_year"


def test_two_sessions_cannot_settle_and_change_same_vat_basis(app_db, company, user):
    """Av to samtidige handlinger kan bare én skrive på det opprinnelige grunnlaget."""
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    from bokbuzz.compliance import vat_settlement

    post_manual(app_db, company, user, simple_draft(100_000, date(2026, 1, 31)))
    with app_db.tx(user) as conn:
        seen = vat_settlement.get(conn, company, user, 2026, 1)["content_hash"]
    start = Barrier(2, timeout=10)

    def run(action):
        start.wait()
        try:
            if action == "post":
                post_manual(app_db, company, user, simple_draft(50_000, date(2026, 2, 3)))
            else:
                with app_db.tx(user) as conn:
                    vat_settlement.post(conn, company, user, 2026, 1, seen, True)
            return "ok"
        except Conflict as exc:
            return exc.code

    with ThreadPoolExecutor(max_workers=2) as pool:
        result = tuple(pool.map(run, ("post", "settle")))
    assert result in {("ok", "content_changed"), ("vat_term_settled", "ok")}
    with app_db.tx(user) as conn:
        end = vat_settlement.get(conn, company, user, 2026, 1)
        assert conn.execute("select count(*) as n from bokbuzz.vouchers where company_id=%s",
                            [company]).fetchone()["n"] == 2
    assert (end["status"], end["to_pay_ore"]) == (
        ("ready", -37_500) if result[0] == "ok" else ("posted", -25_000)
    )
