"""Fase 7: årsoppgjør (anleggsregister, avskrivninger, årsavslutning og låsing)."""

from __future__ import annotations

import uuid
from datetime import date

from conftest import add_member, auth, create_company, post_manual

from bokbuzz.ledger.models import DraftLine, VoucherDraft
from bokbuzz.yearend.service import accumulated_due


def base(company):
    return f"/companies/{company}"


def sale(on: date, amount_ore: int) -> VoucherDraft:
    return VoucherDraft(voucher_date=on, description="Salg", lines=[
        DraftLine(account="1920", amount_ore=amount_ore), DraftLine(account="3100", amount_ore=-amount_ore)])


def asset(client, company, user, **over):
    r = client.post(base(company) + "/fixed-assets", headers=auth(user), json={
        "name": "Varebil", "account": "1230", "acquired_date": "2025-07-15", "cost_ore": 6_000_000,
        "lifetime_months": 36, "tax_group": "c", **over})
    assert r.status_code == 201, r.text
    return r.json()


def test_accumulated_due_is_linear_and_capped():
    a = {"cost_ore": 3_600_000, "residual_ore": 0, "lifetime_months": 36, "acquired_date": date(2025, 7, 15),
         "status": "active", "disposed_date": None}
    assert accumulated_due(a, 2024) == 0
    assert accumulated_due(a, 2025) == 600_000
    assert accumulated_due(a, 2026) == 1_800_000
    assert accumulated_due(a, 2030) == 3_600_000
    a.update(status="disposed", disposed_date=date(2026, 3, 10))
    assert accumulated_due(a, 2026) == 900_000


def test_depreciation_and_year_close_as(client, app_db, user):
    company = create_company(app_db, user, year=2025, org_form="AS")
    post_manual(app_db, company, user, sale(date(2025, 5, 1), 20_000_000))
    a = asset(client, company, user)
    y = client.get(base(company) + "/year-end/2025", headers=auth(user)).json()
    dep = next(c for c in y["checks"] if c["key"] == "depreciation")
    assert not dep["ok"] and not y["can_close"]
    assert y["depreciation"]["total_ore"] == 1_000_000
    # Årsavslutning stoppes så lenge avskrivningene mangler.
    r = client.post(base(company) + "/year-end/2025/close", headers=auth(user),
                    json={"content_hash": y["content_hash"], "tax_ore": 0, "confirm": True})
    assert r.status_code == 422 and r.json()["error"] == "year_end_checks"
    r = client.post(base(company) + "/year-end/2025/depreciation", headers=auth(user),
                    json={"content_hash": "feil", "confirm": True})
    assert r.status_code == 409
    r = client.post(base(company) + "/year-end/2025/depreciation", headers=auth(user),
                    json={"content_hash": y["depreciation"]["content_hash"], "confirm": True})
    assert r.status_code == 201, r.text
    assert r.json()["total_ore"] == 0
    lst = client.get(base(company) + "/fixed-assets", headers=auth(user)).json()["assets"]
    assert lst[0]["id"] == a["id"] and lst[0]["book_value_ore"] == 5_000_000
    # Resultat: 200 000 salg - 10 000 avskrivning = 190 000. Skatteanslag 22 %.
    y = client.get(base(company) + "/year-end/2025", headers=auth(user)).json()
    assert y["result_before_tax_ore"] == 19_000_000 and y["tax_estimate_ore"] == 4_180_000
    assert y["can_close"]
    # Brukeren kan endre skatten; hash følger beløpet.
    y2 = client.get(base(company) + "/year-end/2025?tax_ore=4000000", headers=auth(user)).json()
    r = client.post(base(company) + "/year-end/2025/close", headers=auth(user),
                    json={"content_hash": y["content_hash"], "tax_ore": 4_000_000, "confirm": True})
    assert r.status_code == 409
    r = client.post(base(company) + "/year-end/2025/close", headers=auth(user),
                    json={"content_hash": y2["content_hash"], "tax_ore": 4_000_000, "confirm": True})
    assert r.status_code == 201, r.text
    done = r.json()
    assert done["closing"]["result_ore"] == 15_000_000 and done["closing"]["tax_ore"] == 4_000_000
    assert done["periods_open"] == 0
    spec = {x["account"]: x["amount_ore"] for x in
            client.get(base(company) + "/year-end/2025/specification", headers=auth(user)).json()}
    assert spec["8300"] == 4_000_000 and spec["2500"] == -4_000_000
    assert spec["8960"] == 15_000_000 and spec["2050"] == -15_000_000
    # Året er låst: ingen nye føringer, og neste år er åpnet.
    try:
        post_manual(app_db, company, user, sale(date(2025, 12, 1), 100))
        raise AssertionError("skulle feilet")
    except Exception as e:  # noqa: BLE001
        assert "period" in str(e).lower() or "periode" in str(e).lower()
    periods = client.get(base(company) + "/periods", headers=auth(user)).json()
    assert all(p["status"] == "closed" for p in periods if p["year"] == 2025)
    assert sum(1 for p in periods if p["year"] == 2026 and p["status"] == "open") == 12
    r = client.post(base(company) + "/year-end/2025/close", headers=auth(user),
                    json={"content_hash": y2["content_hash"], "tax_ore": 0, "confirm": True})
    assert r.status_code == 409
    csv = client.get(base(company) + "/year-end/2025/specification?format=csv", headers=auth(user))
    assert csv.status_code == 200
    assert "8800;Disponering av årets overskudd/dekning av årets underskudd;150000,00;8960;" in csv.text


def test_year_close_enk_has_no_tax_and_current_year_cannot_close(client, app_db, user):
    company = create_company(app_db, user, year=2025)
    post_manual(app_db, company, user, sale(date(2025, 3, 1), 5_000_000))
    y = client.get(base(company) + "/year-end/2025", headers=auth(user)).json()
    assert y["tax_ore"] == 0 and y["lines"] == [
        {"account": "8960", "amount_ore": 5_000_000, "description": "Overført til egenkapital"},
        {"account": "2050", "amount_ore": -5_000_000, "description": "Overført til egenkapital"}]
    r = client.post(base(company) + "/year-end/2025/close", headers=auth(user),
                    json={"content_hash": y["content_hash"], "confirm": True})
    assert r.status_code == 201, r.text
    cur = client.get(base(company) + "/year-end/2026", headers=auth(user)).json()
    assert not cur["year_over"] and not cur["can_close"]


def test_roles_validation_and_isolation(client, app_db, admin, company, user):
    r = client.post(base(company) + "/fixed-assets", headers=auth(user), json={
        "name": "X", "account": "3000", "acquired_date": "2026-01-01", "cost_ore": 100, "lifetime_months": 36})
    assert r.status_code == 422
    r = client.post(base(company) + "/fixed-assets", headers=auth(user), json={
        "name": "X", "account": "1250", "acquired_date": "2026-01-01", "cost_ore": 100, "residual_ore": 100,
        "lifetime_months": 36})
    assert r.status_code == 422 and r.json()["error"] == "invalid_residual"
    a = asset(client, company, user, acquired_date="2026-01-10", account="1250")
    reader = uuid.uuid4()
    add_member(admin, company, reader, "reader")
    assert client.get(base(company) + "/year-end/2026", headers=auth(reader)).status_code == 200
    r = client.post(base(company) + "/fixed-assets", headers=auth(reader), json={
        "name": "X", "account": "1250", "acquired_date": "2026-01-01", "cost_ore": 100, "lifetime_months": 36})
    assert r.status_code == 403
    r = client.put(base(company) + f"/fixed-assets/{a['id']}", headers=auth(user), json={
        "name": "Varebil", "lifetime_months": 36, "disposed_date": "2026-06-30"})
    assert r.status_code == 200 and r.json()["status"] == "disposed"
    other = uuid.uuid4()
    theirs = create_company(app_db, other, year=2026)
    r = client.put(base(theirs) + f"/fixed-assets/{a['id']}", headers=auth(other), json={
        "name": "Stjålet", "lifetime_months": 36})
    assert r.status_code == 404
    assert client.get(base(theirs) + "/fixed-assets", headers=auth(other)).json()["assets"] == []
