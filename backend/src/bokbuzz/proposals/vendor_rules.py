"""Leverandørregler: brukeren sier «neste gang fra denne leverandøren, bruk samme konto og MVA».

En regel lages bare fra et bilag brukeren har godkjent, og den endrer bare forslaget. Bilaget må
fortsatt godkjennes. Regelen matcher på org.nr når bilaget har det, ellers på normalisert navn.
MVA-koden fra regelen brukes bare når MVA-beløpet på kvitteringen passer satsen; ellers beholdes
KI-ens kode og brukeren får en merknad."""

from __future__ import annotations

import re
from datetime import date
from uuid import UUID

from .. import audit
from ..db import Conn
from ..errors import NotFound, ValidationFailed
from ..ledger.models import VoucherDraft
from ..ledger.money import vat_amount
from ..ledger.service import POSTING_ROLES, VAT_TOLERANCE_ORE, require_role, vat_rate_on
from .schema import Extraction

_SUFFIX = re.compile(r"\b(as|asa|ab|enk|da|ans|sa|nuf|gmbh|ltd|inc|norge|norway)\b")


def supplier_key(name: str | None, orgnr: str | None) -> str | None:
    if orgnr and re.fullmatch(r"[0-9]{9}", orgnr):
        return orgnr
    if not name:
        return None
    key = _SUFFIX.sub(" ", name.lower())
    key = re.sub(r"[^a-z0-9æøå]+", " ", key).strip()
    return key[:200] or None


def find(conn: Conn, company_id: UUID, name: str | None, orgnr: str | None) -> dict | None:
    keys = [k for k in {supplier_key(None, orgnr), supplier_key(name, None)} if k]
    if not keys:
        return None
    return conn.execute(
        "select * from bokbuzz.vendor_rules where company_id = %s and supplier_key = any(%s)"
        " order by (supplier_key = %s) desc limit 1", [company_id, keys, keys[0]]).fetchone()


def apply(conn: Conn, company_id: UUID, ex: Extraction, on: date) -> tuple[Extraction, dict | None, list[str]]:
    """Bruker regelen på KI-ens tolkning. Returnerer ny tolkning, regelen og merknader."""
    rule = find(conn, company_id, ex.supplier_name, ex.supplier_orgnr)
    if rule is None:
        return ex, None, []
    notes: list[str] = []
    rate = None
    if rule["vat_code"] is not None:
        try:
            rate, direction, _ = vat_rate_on(conn, rule["vat_code"], on)
            if direction == "none":
                rate = 0
        except ValidationFailed:
            rate = None
    lines = []
    for ln in ex.lines:
        vat_code = ln.vat_code
        if rule["vat_code"] is not None and rate is not None:
            if abs(vat_amount(ln.net_amount_ore, rate) - ln.vat_amount_ore) <= VAT_TOLERANCE_ORE:
                vat_code = rule["vat_code"]
            elif rule["vat_code"] != ln.vat_code:
                notes.append(f"MVA-beløpet på «{ln.description}» passer ikke regelens MVA-kode "
                             f"{rule['vat_code']}; KI-ens kode {ln.vat_code} er beholdt.")
        lines.append(ln.model_copy(update={"account": rule["account"], "vat_code": vat_code}))
    conn.execute("update bokbuzz.vendor_rules set times_used = times_used + 1 where id = %s", [rule["id"]])
    return ex.model_copy(update={"lines": lines}), rule, notes


def rule_from_draft(draft: VoucherDraft) -> tuple[str, str | None] | None:
    """Kontoen og MVA-koden fra et godkjent bilag, når alle kostnadslinjene er like.
    Siste linje er betalingen og telles ikke."""
    cost = draft.lines[:-1] if len(draft.lines) > 1 else draft.lines
    pairs = {(ln.account, ln.vat_code) for ln in cost}
    return next(iter(pairs)) if len(pairs) == 1 else None


def remember(conn: Conn, *, company_id: UUID, actor: UUID, proposal: dict, draft: VoucherDraft) -> dict | None:
    ex = proposal.get("extraction") or {}
    name, orgnr = ex.get("supplier_name"), ex.get("supplier_orgnr")
    key = supplier_key(name, orgnr)
    pair = rule_from_draft(draft)
    if key is None or pair is None:
        raise ValidationFailed("Kan ikke lage regel: bilaget mangler leverandør eller har flere ulike kontoer",
                               code="rule_not_possible")
    account, vat_code = pair
    row = conn.execute(
        "insert into bokbuzz.vendor_rules (company_id, supplier_key, supplier_name, supplier_orgnr, account,"
        " vat_code, created_by) values (%s, %s, %s, %s, %s, %s, %s)"
        " on conflict (company_id, supplier_key) do update set account = excluded.account,"
        " vat_code = excluded.vat_code, supplier_name = excluded.supplier_name returning *",
        [company_id, key, (name or orgnr)[:200], orgnr if orgnr and re.fullmatch(r"[0-9]{9}", orgnr) else None,
         account, vat_code, actor]).fetchone()
    audit.record(conn, company_id=company_id, actor=actor, event_type="vendor_rule.saved",
                 entity_type="vendor_rule", entity_id=row["id"],
                 payload={"supplier_key": key, "account": account, "vat_code": vat_code,
                          "from_proposal": str(proposal["id"])})
    return row


def list_rules(conn: Conn, company_id: UUID, actor: UUID) -> list[dict]:
    require_role(conn, company_id, actor, frozenset({"owner", "accountant", "reader", "auditor"}))
    return conn.execute(
        "select r.*, a.name as account_name from bokbuzz.vendor_rules r"
        " join bokbuzz.accounts a on a.company_id = r.company_id and a.number = r.account"
        " where r.company_id = %s order by r.supplier_name", [company_id]).fetchall()


def delete(conn: Conn, company_id: UUID, actor: UUID, rule_id: UUID) -> None:
    require_role(conn, company_id, actor, POSTING_ROLES)
    row = conn.execute("delete from bokbuzz.vendor_rules where company_id = %s and id = %s returning *",
                       [company_id, rule_id]).fetchone()
    if not row:
        raise NotFound("Regelen finnes ikke")
    audit.record(conn, company_id=company_id, actor=actor, event_type="vendor_rule.deleted",
                 entity_type="vendor_rule", entity_id=rule_id,
                 payload={"supplier_key": row["supplier_key"], "account": row["account"], "vat_code": row["vat_code"]})
