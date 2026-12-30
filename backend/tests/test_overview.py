"""Oversikt: «Trygt å bruke», oppgaver, frister og resultat per måned."""

from __future__ import annotations

from datetime import date

from conftest import auth, create_company, post_manual, simple_draft

from bokbuzz.ledger.models import DraftLine, VoucherDraft
from bokbuzz.overview import _next_a_melding, _next_payroll_term_deadline, _next_vat_deadline


def sale(net_ore: int, on: date) -> VoucherDraft:
    return VoucherDraft(voucher_date=on, description="Salg", lines=[
        DraftLine(account="3000", amount_ore=-net_ore, vat_code="3"),
        DraftLine(account="1920", amount_ore=net_ore + net_ore // 4),
    ])


def supplier_invoice(amount_ore: int, on: date) -> VoucherDraft:
    """Husleie uten MVA som ikke er betalt ennå."""
    return VoucherDraft(voucher_date=on, description="Husleie", lines=[
        DraftLine(account="6300", amount_ore=amount_ore),
        DraftLine(account="2400", amount_ore=-amount_ore),
    ])


def get(client, company, user, on: str):
    r = client.get(f"/companies/{company}/overview", params={"on": on}, headers=auth(user))
    assert r.status_code == 200, r.text
    return r.json()


def test_empty_company_has_zeroes(client, company, user):
    d = get(client, company, user, "2026-03-20")
    s = d["safe_to_spend"]
    assert (s["cash_ore"], s["reserved_ore"], s["available_ore"]) == (0, 0, 0)
    assert d["tasks"] == {"to_review": 0, "needs_manual": 0, "bank_matches": 0, "missing_documents": 0,
                          "overdue_invoices": 0}
    assert [m["month"] for m in d["year"]["months"]] == [1, 2, 3]
    assert [x["kind"] for x in d["deadlines"]] == ["vat_return"]  # ingen ansatte → ingen lønnsfrister


def test_safe_to_spend_sets_aside_vat_suppliers_and_tax(client, app_db, company, user):
    post_manual(app_db, company, user, sale(1_000_000, date(2026, 3, 5)))           # 10 000 + 2 500 MVA inn på bank
    post_manual(app_db, company, user, simple_draft(200_000, date(2026, 3, 10)))    # 2 000 + 500 MVA fra bank
    post_manual(app_db, company, user, supplier_invoice(300_000, date(2026, 3, 12)))  # 3 000 ubetalt

    d = get(client, company, user, "2026-03-20")
    s = d["safe_to_spend"]
    reserves = {r["key"]: r["amount_ore"] for r in s["reserves"]}
    assert s["cash_ore"] == 1_250_000 - 250_000
    assert reserves["vat"] == 250_000 - 50_000
    assert reserves["suppliers"] == 300_000
    # Resultat 10 000 − 2 000 − 3 000 = 5 000 kr; ENK-anslag 35 %
    assert d["year"]["result_ore"] == 500_000
    assert reserves["tax"] == 175_000
    assert s["reserved_ore"] == sum(reserves.values())
    assert s["available_ore"] == s["cash_ore"] - s["reserved_ore"]
    march = d["year"]["months"][2]
    assert (march["income_ore"], march["costs_ore"], march["result_ore"]) == (1_000_000, 500_000, 500_000)


def test_balance_is_as_of_the_given_date(client, app_db, company, user):
    post_manual(app_db, company, user, sale(100_000, date(2026, 3, 5)))
    post_manual(app_db, company, user, sale(100_000, date(2026, 5, 5)))
    assert get(client, company, user, "2026-04-01")["safe_to_spend"]["cash_ore"] == 125_000
    assert get(client, company, user, "2026-06-01")["safe_to_spend"]["cash_ore"] == 250_000


def test_vat_receivable_is_not_counted_as_money(client, app_db, company, user):
    post_manual(app_db, company, user, simple_draft(100_000, date(2026, 3, 10)))
    s = get(client, company, user, "2026-03-20")["safe_to_spend"]
    assert s["vat_receivable_ore"] == 25_000
    assert {r["key"]: r["amount_ore"] for r in s["reserves"]}["vat"] == 0


def test_as_uses_corporate_tax_rate(client, app_db, user):
    company = create_company(app_db, user, year=2026, org_form="AS", modules=())
    post_manual(app_db, company, user, sale(1_000_000, date(2026, 3, 5)))
    s = get(client, company, user, "2026-03-20")["safe_to_spend"]
    assert s["tax_rate_bp"] == 2200
    assert {r["key"]: r["amount_ore"] for r in s["reserves"]}["tax"] == 220_000


def test_loss_gives_no_tax(client, app_db, company, user):
    post_manual(app_db, company, user, simple_draft(100_000, date(2026, 3, 10)))
    s = get(client, company, user, "2026-03-20")["safe_to_spend"]
    assert {r["key"]: r["amount_ore"] for r in s["reserves"]}["tax"] == 0


def test_other_user_cannot_read_overview(client, company):
    import uuid
    r = client.get(f"/companies/{company}/overview", headers=auth(uuid.uuid4()))
    assert r.status_code == 404


def test_deadline_helpers():
    assert _next_vat_deadline("bimonthly", date(2026, 11, 29))["due"] == date(2026, 12, 10)
    assert _next_vat_deadline("bimonthly", date(2026, 12, 11))["due"] == date(2027, 2, 10)
    assert _next_vat_deadline("annual", date(2026, 11, 29))["due"] == date(2027, 3, 10)
    assert _next_a_melding(date(2026, 11, 29))["due"] == date(2026, 12, 7)
    assert _next_a_melding(date(2026, 12, 5))["due"] == date(2026, 12, 7)
    assert _next_a_melding(date(2026, 12, 7))["detail"] == "for 11.2026"
    assert _next_a_melding(date(2026, 12, 8))["detail"] == "for 12.2026"
    assert _next_payroll_term_deadline(date(2026, 11, 29))["due"] == date(2027, 1, 15)
    assert _next_payroll_term_deadline(date(2026, 11, 10))["due"] == date(2026, 11, 16)
