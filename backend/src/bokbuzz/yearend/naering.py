"""Næringsspesifikasjon: grupperingskoder per konto og et utkast med beløp per post.

Kodene er Skatteetatens SAF-T-kodeliste «Næringsspesifikasjon» (2025–2026). Hver konto har en kode,
foreslått fra kontonummeret (migrasjon 0015) og endret av eier eller regnskapsfører ved behov.
Utkastet summerer saldo per kode ved årets slutt: resultatposter for året, balanseposter akkumulert.

Fortegn: inntekter, egenkapital og gjeld vises som positive tall når de er på kreditsiden, kostnader og
eiendeler når de er på debetsiden. Positiv egenkapital (2050) med debetsaldo blir negativ egenkapital (2080),
og skyldig MVA (2740) med debetsaldo blir en fordring (1570).

VERIFISER med regnskapsfører: kodevalget per konto, fortegn for 2080, og at kunden selv fører beløpene inn
i næringsspesifikasjonen (Bokbuzz sender den ikke).
"""

from __future__ import annotations

from collections import defaultdict
from datetime import date
from uuid import UUID

from .. import audit
from ..db import Conn
from ..errors import NotFound, ValidationFailed
from ..ledger.service import POSTING_ROLES, require_role
from .service import READ_ROLES, _kr

# kategori -> (del, fortegn, overskrift). Fortegn ganges med debet-positiv saldo.
CATEGORIES: dict[str, tuple[str, int, str]] = {
    "salgsinntekt": ("resultat", -1, "Salgsinntekt"),
    "annenDriftsinntekt": ("resultat", -1, "Annen driftsinntekt"),
    "varekostnad": ("resultat", 1, "Varekostnad"),
    "loennskostnad": ("resultat", 1, "Lønnskostnad"),
    "annenDriftskostnad": ("resultat", 1, "Annen driftskostnad"),
    "finansinntekt": ("resultat", -1, "Finansinntekt"),
    "finanskostnad": ("resultat", 1, "Finanskostnad"),
    "skattekostnad": ("resultat", 1, "Skattekostnad"),
    "resultatDisponeringForSAF-T": ("disponering", 1, "Disponering av årsresultatet"),
    "balanseverdiForAnleggsmiddel": ("balanse", 1, "Anleggsmidler"),
    "balanseverdiForOmloepsmiddel": ("balanse", 1, "Omløpsmidler"),
    "egenkapital": ("balanse", -1, "Egenkapital"),
    "langsiktigGjeld": ("balanse", -1, "Langsiktig gjeld"),
    "kortsiktigGjeld": ("balanse", -1, "Kortsiktig gjeld"),
}
INCOME = {"salgsinntekt", "annenDriftsinntekt", "finansinntekt"}
ASSETS = {"balanseverdiForAnleggsmiddel", "balanseverdiForOmloepsmiddel"}
EQUITY_AND_DEBT = {"egenkapital", "langsiktigGjeld", "kortsiktigGjeld"}
RESULT = {k for k, v in CATEGORIES.items() if v[0] in ("resultat", "disponering")}
ALLOWED = {"asset": ASSETS, "liability": EQUITY_AND_DEBT, "equity": EQUITY_AND_DEBT,
           "income": RESULT, "expense": RESULT}
# Kode med saldo på «feil» side flyttes til en annen post.
FLIP = {"2050": "2080", "2740": "1570"}


def codes(conn: Conn) -> list[dict]:
    return conn.execute("select code, category, name from bokbuzz.grouping_codes order by code").fetchall()


def set_account_code(conn: Conn, company_id: UUID, actor: UUID, number: str, code: str | None) -> dict:
    require_role(conn, company_id, actor, POSTING_ROLES)
    acc = conn.execute("select number, name, account_type, grouping_code from bokbuzz.accounts"
                       " where company_id = %s and number = %s", [company_id, number]).fetchone()
    if not acc:
        raise NotFound("Kontoen finnes ikke")
    if code is None:
        code = conn.execute("select bokbuzz.default_grouping_code(%s) as c", [number]).fetchone()["c"]
    row = conn.execute("select code, category, name from bokbuzz.grouping_codes where code = %s", [code]).fetchone()
    if not row:
        raise ValidationFailed("Ukjent grupperingskode", code="unknown_grouping_code")
    if row["category"] not in ALLOWED[acc["account_type"]]:
        raise ValidationFailed(f"Kode {code} ({row['name']}) passer ikke for konto {number} {acc['name']}",
                               code="grouping_code_mismatch")
    if code != acc["grouping_code"]:
        conn.execute("update bokbuzz.accounts set grouping_code = %s where company_id = %s and number = %s",
                     [code, company_id, number])
        audit.record(conn, company_id=company_id, actor=actor, event_type="account.grouping_code_changed",
                     entity_type="account", entity_id=number,
                     payload={"account": number, "from": acc["grouping_code"], "to": code})
    return {"account": number, "grouping_code": code, "code_name": row["name"], "category": row["category"]}


def specification(conn: Conn, company_id: UUID, actor: UUID, year: int) -> dict:
    require_role(conn, company_id, actor, READ_ROLES)
    rows = conn.execute(
        "select a.number as account, a.name, a.account_type, g.code as grouping_code, g.name as code_name,"
        " g.category, coalesce(t.amount_ore, 0)::bigint as amount_ore"
        " from bokbuzz.accounts a"
        " left join bokbuzz.grouping_codes g"
        "   on g.code = coalesce(a.grouping_code, bokbuzz.default_grouping_code(a.number))"
        " left join (select l.account_number, sum(l.amount_ore)::bigint as amount_ore"
        "   from bokbuzz.voucher_lines l join bokbuzz.vouchers v on v.id = l.voucher_id"
        "   where l.company_id = %s and v.voucher_date <= %s"
        "   and (l.account_number < '3000' or v.voucher_date >= %s) group by l.account_number) t"
        "   on t.account_number = a.number"
        " where a.company_id = %s order by a.number",
        [company_id, date(year, 12, 31), date(year, 1, 1), company_id]).fetchall()
    names = {r["code"]: r for r in codes(conn)}

    warnings: list[str] = []
    by_code: dict[str, dict] = {}
    raw: dict[str, int] = defaultdict(int)
    for r in rows:
        if not r["amount_ore"]:
            continue
        if r["grouping_code"] is None:
            warnings.append(f"Konto {r['account']} {r['name']} mangler grupperingskode.")
            continue
        if r["category"] not in ALLOWED[r["account_type"]]:
            warnings.append(f"Konto {r['account']} {r['name']} har kode {r['grouping_code']}, som ikke passer"
                            " for kontotypen.")
        raw[r["grouping_code"]] += r["amount_ore"]
        by_code.setdefault(r["grouping_code"], {"accounts": []})["accounts"].append(
            {"account": r["account"], "name": r["name"], "amount_ore": r["amount_ore"]})

    merged: dict[str, dict] = {}
    for code, amount in sorted(raw.items()):
        if amount == 0:
            continue
        sign = CATEGORIES[names[code]["category"]][1]
        shown = FLIP[code] if code in FLIP and amount * sign < 0 else code
        info = names[shown]
        section, shown_sign, heading = CATEGORIES[info["category"]]
        if shown != "2080":  # negativ egenkapital beholder fortegnet og vises som et negativt tall
            sign = shown_sign
        post = merged.setdefault(shown, {"code": shown, "name": info["name"], "category": info["category"],
                                         "heading": heading, "section": section, "amount_ore": 0,
                                         "accounts": []})
        post["amount_ore"] += amount * sign
        post["accounts"].extend(by_code[code]["accounts"])
    posts = [merged[k] for k in sorted(merged)]

    def total(cats: set[str]) -> int:
        """Sum av postene (med postenes fortegn) i kategoriene."""
        return sum(p["amount_ore"] for p in posts if p["category"] in cats)

    income = total(INCOME)
    costs = total({"varekostnad", "loennskostnad", "annenDriftskostnad", "finanskostnad", "skattekostnad"})
    result_ore = income - costs
    assets = total(ASSETS)
    equity_debt = total(EQUITY_AND_DEBT)
    diff = assets - equity_debt
    disposed = total({"resultatDisponeringForSAF-T"}) != 0
    expected = 0 if disposed else result_ore
    if diff != expected:
        warnings.append(f"Balansen går ikke opp: eiendeler minus egenkapital og gjeld er {_kr(diff)} kr,"
                        f" forventet {_kr(expected)} kr.")
    return {
        "year": year,
        "posts": posts,
        "totals": {
            "operating_income_ore": total({"salgsinntekt", "annenDriftsinntekt"}),
            "operating_costs_ore": total({"varekostnad", "loennskostnad", "annenDriftskostnad"}),
            "financial_ore": total({"finansinntekt"}) - total({"finanskostnad"}),
            "tax_ore": total({"skattekostnad"}),
            "result_ore": result_ore,
            "assets_ore": assets,
            "equity_and_debt_ore": equity_debt,
        },
        "result_disposed": disposed,
        "warnings": warnings,
    }
