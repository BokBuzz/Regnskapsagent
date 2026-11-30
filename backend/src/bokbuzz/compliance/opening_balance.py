"""Inngående balanse: saldoene på balansekontoene ved starten av et regnskapsår,
for selskaper som flytter fra et annet system.

Føres som ett bilag i egen serie (IB) datert 1. januar. Bare balansekontoer (1000–2999),
ingen MVA-koder, og bilaget må gå i null. Det kan bare finnes én aktiv inngående balanse per år;
feil rettes ved å reversere bilaget og føre en ny."""

from __future__ import annotations

from datetime import date
from uuid import UUID

from .. import audit
from ..db import Conn
from ..errors import Conflict, ValidationFailed
from ..ledger import service as ledger
from ..ledger.models import DraftLine, VoucherDraft, content_hash

EQUITY_ACCOUNT = "2050"  # Annen egenkapital / Egenkapital i alle kontoplanmaler


def _accounts(conn: Conn, company_id: UUID, on: date) -> list[dict]:
    return conn.execute(
        "select number, name, account_type from bokbuzz.accounts where company_id = %s"
        " and number between '1000' and '2999' and active_from <= %s and (active_to is null or active_to >= %s)"
        " order by number", [company_id, on, on]).fetchall()


def _existing(conn: Conn, company_id: UUID, year: int) -> dict | None:
    """Gjeldende IB-bilag for året (ikke reversert)."""
    return conn.execute(
        "select v.id, v.series, v.number, v.voucher_date from bokbuzz.vouchers v"
        " where v.company_id = %s and v.series = %s and v.year = %s"
        " and not exists (select 1 from bokbuzz.vouchers r where r.reverses_voucher_id = v.id)"
        " order by v.number desc limit 1", [company_id, ledger.OPENING_SERIES, year]).fetchone()


def get(conn: Conn, company_id: UUID, actor: UUID, year: int) -> dict:
    ledger.require_role(conn, company_id, actor, frozenset({"owner", "accountant", "reader", "auditor"}))
    on = date(year, 1, 1)
    existing = _existing(conn, company_id, year)
    lines = []
    if existing:
        lines = conn.execute(
            "select l.account_number as account, a.name, l.amount_ore from bokbuzz.voucher_lines l"
            " join bokbuzz.accounts a on a.company_id = l.company_id and a.number = l.account_number"
            " where l.voucher_id = %s order by l.line_no", [existing["id"]]).fetchall()
    open_jan = conn.execute(
        "select status from bokbuzz.periods where company_id = %s and year = %s and month = 1",
        [company_id, year]).fetchone()
    return {"year": year, "date": on, "voucher": existing, "lines": lines,
            "period_open": bool(open_jan and open_jan["status"] == "open"),
            "accounts": _accounts(conn, company_id, on), "equity_account": EQUITY_ACCOUNT}


def build(conn: Conn, company_id: UUID, year: int, lines: list[dict]) -> VoucherDraft:
    on = date(year, 1, 1)
    allowed = {a["number"] for a in _accounts(conn, company_id, on)}
    merged: dict[str, int] = {}
    for ln in lines:
        acc = ln["account"]
        if acc not in allowed:
            raise ValidationFailed(f"Konto {acc} er ikke en aktiv balansekonto (1000–2999)", code="not_balance_account")
        merged[acc] = merged.get(acc, 0) + int(ln["amount_ore"])
    draft_lines = [DraftLine(account=a, amount_ore=v, description="Inngående balanse")
                   for a, v in sorted(merged.items()) if v != 0]
    if len(draft_lines) < 2:
        raise ValidationFailed("Inngående balanse må ha minst to kontoer med saldo", code="too_few_lines")
    diff = sum(d.amount_ore for d in draft_lines)
    if diff != 0:
        raise ValidationFailed(
            f"Debet og kredit går ikke opp (differanse {diff / 100:.2f} kr). Før differansen mot egenkapital.",
            code="unbalanced")
    return VoucherDraft(voucher_date=on, description=f"Inngående balanse {year}", lines=draft_lines)


def preview(conn: Conn, company_id: UUID, actor: UUID, year: int, lines: list[dict]) -> dict:
    ledger.require_role(conn, company_id, actor, ledger.POSTING_ROLES)
    draft = build(conn, company_id, year, lines)
    debit = sum(d.amount_ore for d in draft.lines if d.amount_ore > 0)
    return {"draft": draft.model_dump(mode="json"), "content_hash": content_hash(draft),
            "debit_ore": debit, "credit_ore": debit}


def post(conn: Conn, company_id: UUID, actor: UUID, year: int, lines: list[dict], seen_hash: str,
         confirm: bool) -> dict:
    if not confirm:
        raise ValidationFailed("Bekreft inngående balanse", code="confirm_required")
    conn.execute("select pg_advisory_xact_lock(hashtextextended(%s, 0))", [f"opening:{company_id}:{year}"])
    if _existing(conn, company_id, year):
        raise Conflict("Inngående balanse for året er allerede bokført. Reverser den først om den er feil.",
                       code="opening_exists")
    draft = build(conn, company_id, year, lines)
    chash = content_hash(draft)
    if chash != seen_hash:
        raise Conflict("Innholdet er endret siden du så det. Kontroller på nytt.", code="content_changed")
    approval = ledger.create_approval(conn, company_id=company_id, actor=actor, kind="manual", request=draft)
    n = conn.execute("select count(*)::int as n from bokbuzz.vouchers where company_id = %s and series = %s"
                     " and year = %s", [company_id, ledger.OPENING_SERIES, year]).fetchone()["n"]
    v = ledger.post_voucher(conn, company_id=company_id, actor=actor, request=draft, approval_id=approval,
                            idempotency_key=f"opening_balance:{year}:{n + 1}", series=ledger.OPENING_SERIES)
    audit.record(conn, company_id=company_id, actor=actor, event_type="opening_balance.posted",
                 entity_type="voucher", entity_id=v.id, payload={"year": year, "content_hash": chash})
    return get(conn, company_id, actor, year)
