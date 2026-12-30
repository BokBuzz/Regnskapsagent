"""Fase 8: grupperingskoder og utkast til næringsspesifikasjon."""

from __future__ import annotations

import uuid
from datetime import date

from conftest import add_member, auth, create_company, post_manual

from bokbuzz.ledger.models import DraftLine, VoucherDraft


def base(company):
    return f"/companies/{company}"


def draft(on: date, *lines: tuple[str, int]) -> VoucherDraft:
    return VoucherDraft(voucher_date=on, description="Test",
                        lines=[DraftLine(account=a, amount_ore=x) for a, x in lines])


def test_accounts_get_suggested_codes_and_codes_list(client, app_db, user):
    company = create_company(app_db, user, year=2025)
    accounts = {a["number"]: a["grouping_code"] for a in
                client.get(base(company) + "/accounts", headers=auth(user)).json()}
    assert accounts["3000"] == "3000" and accounts["2710"] == "2740" and accounts["7350"] == "7370"
    assert accounts["6900"] == "6995" and accounts["5420"] == "5400"
    assert all(accounts.values())
    codes = client.get("/grouping-codes", headers=auth(user)).json()
    by_code = {c["code"]: c for c in codes}
    assert by_code["4005"]["category"] == "varekostnad" and len(codes) > 200


def test_specification_draft_sums_posts_and_flips_sides(client, app_db, user):
    company = create_company(app_db, user, year=2025)
    post_manual(app_db, company, user, draft(date(2025, 3, 1), ("1920", 5_000_000), ("3100", -5_000_000)))
    # Bruk grunnlagslinjen slik at både MVA-melding og næringsspesifikasjon ser avgiften.
    post_manual(app_db, company, user, VoucherDraft(voucher_date=date(2025, 4, 1), description="Test", lines=[
        DraftLine(account="6300", amount_ore=1_000_000, vat_code="1"),
        DraftLine(account="1920", amount_ore=-1_250_000),
    ]))
    vat = client.get(base(company) + "/vat-returns/2025/2", headers=auth(user)).json()
    assert vat["total_ore"] == -250_000
    spec = client.get(base(company) + "/year-end/2025/naeringsspesifikasjon", headers=auth(user)).json()
    posts = {p["code"]: p for p in spec["posts"]}
    assert posts["3100"]["amount_ore"] == 5_000_000 and posts["3100"]["section"] == "resultat"
    assert posts["6300"]["amount_ore"] == 1_000_000
    # Inngående MVA til gode er en fordring, ikke negativ gjeld.
    assert "2740" not in posts and posts["1570"]["amount_ore"] == 250_000
    assert posts["1570"]["accounts"] == [{"account": "2710", "name": "Inngående merverdiavgift",
                                          "amount_ore": 250_000}]
    t = spec["totals"]
    assert t["result_ore"] == 4_000_000 and t["assets_ore"] == 4_000_000 and t["equity_and_debt_ore"] == 0
    assert spec["warnings"] == [] and not spec["result_disposed"]
    csv = client.get(base(company) + "/year-end/2025/specification?format=csv", headers=auth(user))
    assert "Salgsinntekt;3100;Salg og uttak med 0 prosent mva.;50000,00;3100;" in csv.text


def test_change_grouping_code_is_checked_and_audited(client, app_db, admin, user):
    company = create_company(app_db, user, year=2025)
    url = base(company) + "/accounts/7790"
    r = client.patch(url, headers=auth(user), json={"grouping_code": "9999"})
    assert r.status_code == 422 and r.json()["error"] == "unknown_grouping_code"
    r = client.patch(url, headers=auth(user), json={"grouping_code": "1920"})
    assert r.status_code == 422 and r.json()["error"] == "grouping_code_mismatch"
    r = client.patch(url, headers=auth(user), json={"grouping_code": "6995"})
    assert r.status_code == 200 and r.json()["code_name"].startswith("Kontorrekvisita")
    assert client.patch(url, headers=auth(user), json={}).json()["grouping_code"] == "7700"
    events = admin.execute("select payload from bokbuzz.audit_events where company_id = %s"
                           " and event_type = 'account.grouping_code_changed' order by seq", [company]).fetchall()
    assert [e["payload"]["to"] for e in events] == ["6995", "7700"]
    reader = uuid.uuid4()
    add_member(admin, company, reader, "reader")
    assert client.patch(url, headers=auth(reader), json={"grouping_code": "6995"}).status_code == 403
    assert client.patch(base(company) + "/accounts/1111", headers=auth(user), json={}).status_code == 404
