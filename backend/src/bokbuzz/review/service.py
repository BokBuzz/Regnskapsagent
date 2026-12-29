"""Godkjenning i to klikk.

Klikk 1 (open_review): brukeren åpner forslaget ved siden av originalen. Det
gir et engangs-token knyttet til bruker, forslag og innholdet som ble vist.
Klikk 2 (approve): brukeren bekrefter med tokenet. Først da opprettes en
godkjenning, og hovedboken bokfører.

Massegodkjenning (eiers valg 30.11.2026) bruker de samme to stegene for hvert forslag:
bulk_review åpner gjennomgang for de valgte og gir oppsummeringen brukeren ser, bulk_approve
bekrefter med hvert sitt token. Hvert forslag bokføres for seg (egen savepoint), og ingen
kodevei bokfører et forslag uten begge stegene. Forslag med merknader eller feil må
kontrolleres enkeltvis og tas ikke med."""

from __future__ import annotations

import hashlib
import secrets
from datetime import UTC, datetime, timedelta
from uuid import UUID

from psycopg.types.json import Jsonb

from .. import audit
from .. import reversal as reversals
from ..bank import service as bank
from ..db import Conn
from ..documents.service import require_scanned
from ..errors import Conflict, DomainError, Forbidden, NotFound, ValidationFailed
from ..invoicing import service as invoicing
from ..ledger.models import DraftLine, PostedVoucher, VoucherDraft, content_hash
from ..ledger.service import (
    POSTING_ROLES,
    create_approval,
    expand_lines,
    load_voucher,
    post_voucher,
    require_role,
    rules_version,
)
from ..proposals import vendor_rules

NO_DRAFT = "none"


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _proposal_for_update(conn: Conn, company_id: UUID, proposal_id: UUID) -> dict:
    row = conn.execute(
        "select * from bokbuzz.proposals where company_id = %s and id = %s for update",
        [company_id, proposal_id],
    ).fetchone()
    if not row:
        raise NotFound("Forslaget finnes ikke")
    return row


def open_review(
    conn: Conn, *, company_id: UUID, proposal_id: UUID, actor: UUID, ttl_seconds: int
) -> dict:
    require_role(conn, company_id, actor, POSTING_ROLES)
    proposal = _proposal_for_update(conn, company_id, proposal_id)
    if proposal["status"] not in ("pending", "needs_manual"):
        raise Conflict("Forslaget er allerede behandlet", code="proposal_decided")
    token = secrets.token_urlsafe(32)
    expires = datetime.now(UTC) + timedelta(seconds=ttl_seconds)
    session = conn.execute(
        "insert into bokbuzz.review_sessions (company_id, proposal_id, user_id, token_hash, draft_hash,"
        " expires_at) values (%s, %s, %s, %s, %s, %s) returning id, expires_at",
        [company_id, proposal_id, actor, _hash_token(token), proposal["draft_hash"] or NO_DRAFT, expires],
    ).fetchone()
    audit.record(conn, company_id=company_id, actor=actor, event_type="proposal.review_opened",
                 entity_type="proposal", entity_id=proposal_id,
                 payload={"review_session_id": str(session["id"])})
    return {"review_token": token, "expires_at": session["expires_at"], "proposal": proposal}


def approve(
    conn: Conn,
    *,
    company_id: UUID,
    proposal_id: UUID,
    actor: UUID,
    review_token: str,
    confirm: bool,
    corrected_draft: VoucherDraft | None = None,
    remember_rule: bool = False,
    require_clean: bool = False,
) -> PostedVoucher:
    if confirm is not True:
        raise ValidationFailed("Godkjenning må bekreftes eksplisitt", code="confirm_required")
    require_role(conn, company_id, actor, POSTING_ROLES)
    proposal = _proposal_for_update(conn, company_id, proposal_id)

    session = conn.execute(
        "select * from bokbuzz.review_sessions where company_id = %s and token_hash = %s for update",
        [company_id, _hash_token(review_token)],
    ).fetchone()
    if (not session or session["proposal_id"] != proposal_id or session["user_id"] != actor):
        raise Forbidden("Forslaget må åpnes til gjennomgang av samme bruker før godkjenning",
                        code="review_required")
    if session["used_at"] is not None:
        raise Conflict("Gjennomgangen er allerede brukt", code="review_used")
    if session["expires_at"] < datetime.now(UTC):
        raise Conflict("Gjennomgangen har utløpt; åpne forslaget på nytt", code="review_expired")
    if proposal["status"] not in ("pending", "needs_manual"):
        raise Conflict("Forslaget er allerede behandlet", code="proposal_decided")
    if (proposal["draft_hash"] or NO_DRAFT) != session["draft_hash"]:
        raise Conflict("Forslaget er endret siden det ble åpnet", code="proposal_changed")
    if proposal["rules_version"] != rules_version(conn, company_id):
        raise Conflict("Kontoplan eller MVA-regler er endret; forslaget må lages på nytt",
                       code="rules_changed")

    if require_clean and proposal["document_id"] is not None:
        doc = conn.execute(
            "select scan_status from bokbuzz.documents where company_id = %s and id = %s for update",
            [company_id, proposal["document_id"]]).fetchone()
        if not doc:
            raise NotFound("Dokumentet finnes ikke")
        require_scanned(doc["scan_status"])
    if proposal.get("invoice_id"):
        invoicing.require_open_kid_payment(conn, company_id, proposal, corrected_draft)
    if corrected_draft is not None:
        final = corrected_draft
    elif proposal["draft"] is not None:
        final = VoucherDraft.model_validate(proposal["draft"])
    else:
        raise ValidationFailed("Forslaget mangler kontering og må rettes før godkjenning",
                               code="draft_required")
    corrected = corrected_draft is not None and content_hash(final) != proposal["draft_hash"]

    conn.execute("update bokbuzz.review_sessions set used_at = now() where id = %s", [session["id"]])
    approval_id = create_approval(conn, company_id=company_id, actor=actor, kind="proposal", request=final,
                                  proposal_id=proposal_id, review_session_id=session["id"])
    if proposal["document_id"] is not None:
        conn.execute("update bokbuzz.documents set status = 'approved' where company_id = %s and id = %s",
                     [company_id, proposal["document_id"]])
    voucher = post_voucher(conn, company_id=company_id, actor=actor, request=final,
                           approval_id=approval_id, idempotency_key=f"proposal:{proposal_id}",
                           document_id=proposal["document_id"])
    if proposal["document_id"] is not None:
        conn.execute("update bokbuzz.documents set status = 'posted' where company_id = %s and id = %s",
                     [company_id, proposal["document_id"]])
    # Avstemming: bilag fra en banklinje kobles med en gang; andre bilag kan nå matche banken.
    bank.link_posted_proposal(conn, company_id=company_id, actor=actor, proposal=proposal, voucher_id=voucher.id)
    invoicing.record_payment_from_proposal(conn, company_id=company_id, actor=actor, proposal=proposal,
                                           voucher_id=voucher.id)
    bank.request_reconcile(conn, company_id, "posted", str(voucher.id))
    conn.execute(
        "update bokbuzz.proposals set status = 'approved', decided_by = %s, decided_at = now(),"
        " decision_note = %s, voucher_id = %s where id = %s",
        [actor, "rettet av bruker" if corrected else None, voucher.id, proposal_id],
    )
    if remember_rule:
        # Regelen er en bekvemmelighet: kan den ikke lages (flere ulike kontoer), bokføres bilaget likevel.
        try:
            with conn.transaction():
                vendor_rules.remember(conn, company_id=company_id, actor=actor, proposal=proposal, draft=final)
        except ValidationFailed:
            pass
    return voucher


# ---------------------------------------------------------------------------
# Massegodkjenning: velg flere → oppsummering → bekreft
# ---------------------------------------------------------------------------
BULK_MAX = 50


def _bulk_blocker(p: dict) -> str | None:
    if p["status"] != "pending" or p["draft"] is None:
        return "Må fylles ut og kontrolleres enkeltvis"
    if p["validation_errors"]:
        return "Har feil som må rettes"
    if p["warnings"]:
        return "Har merknader. Kontroller enkeltvis"
    return None


def bulk_review(conn: Conn, *, company_id: UUID, actor: UUID, proposal_ids: list[UUID], ttl_seconds: int) -> dict:
    """Steg 1: åpner gjennomgang for hvert valgte forslag og gir oppsummeringen brukeren skal se."""
    require_role(conn, company_id, actor, POSTING_ROLES)
    if not 1 <= len(proposal_ids) <= BULK_MAX:
        raise ValidationFailed(f"Velg mellom 1 og {BULK_MAX} bilag", code="bulk_size")
    names = {a["number"]: a["name"] for a in conn.execute(
        "select number, name from bokbuzz.accounts where company_id = %s", [company_id]).fetchall()}
    items, excluded = [], []
    for pid in dict.fromkeys(proposal_ids):
        p = conn.execute("select * from bokbuzz.proposals where company_id = %s and id = %s",
                         [company_id, pid]).fetchone()
        if not p:
            excluded.append({"proposal_id": pid, "reason": "Finnes ikke"})
            continue
        ex = p["extraction"] or {}
        label = ex.get("supplier_name") or (p["draft"] or {}).get("description") or "Bilag"
        blocker = _bulk_blocker(p)
        if blocker:
            excluded.append({"proposal_id": pid, "label": label, "reason": blocker})
            continue
        draft = VoucherDraft.model_validate(p["draft"])
        try:
            lines = expand_lines(conn, company_id, draft)
        except DomainError as exc:
            excluded.append({"proposal_id": pid, "label": label, "reason": exc.message})
            continue
        review = open_review(conn, company_id=company_id, proposal_id=pid, actor=actor, ttl_seconds=ttl_seconds)
        items.append({
            "proposal_id": pid, "review_token": review["review_token"], "label": label,
            "voucher_date": draft.voucher_date, "description": draft.description,
            "total_ore": sum(ln.amount_ore for ln in lines if ln.amount_ore > 0),
            "lines": [{"account": ln.account, "name": names.get(ln.account, ""), "amount_ore": ln.amount_ore,
                       "vat_code": ln.vat_code, "is_vat": ln.vat_base_line_no is not None} for ln in lines],
        })
    by_account: dict[str, int] = {}
    for it in items:
        for ln in it["lines"]:
            if ln["amount_ore"] > 0 and not ln["is_vat"]:
                by_account[ln["account"]] = by_account.get(ln["account"], 0) + ln["amount_ore"]
    return {"items": items, "excluded": excluded,
            "total_ore": sum(it["total_ore"] for it in items),
            "by_account": [{"account": a, "name": names.get(a, ""), "amount_ore": v}
                           for a, v in sorted(by_account.items())]}


def bulk_approve(conn: Conn, *, company_id: UUID, actor: UUID, items: list[dict], confirm: bool,
                 require_clean: bool = False) -> dict:
    """Steg 2: bekrefter hvert forslag med sitt eget token. Ett forslag som feiler stopper ikke de andre."""
    if confirm is not True:
        raise ValidationFailed("Godkjenning må bekreftes eksplisitt", code="confirm_required")
    require_role(conn, company_id, actor, POSTING_ROLES)
    if not 1 <= len(items) <= BULK_MAX:
        raise ValidationFailed(f"Velg mellom 1 og {BULK_MAX} bilag", code="bulk_size")
    results = []
    for it in items:
        try:
            with conn.transaction():
                latest = _proposal_for_update(conn, company_id, it["proposal_id"])
                blocker = _bulk_blocker(latest)
                if blocker:
                    raise Conflict(blocker, code="bulk_review_required")
                v = approve(conn, company_id=company_id, proposal_id=it["proposal_id"], actor=actor,
                            review_token=it["review_token"], confirm=True, require_clean=require_clean)
            results.append({"proposal_id": it["proposal_id"], "ok": True, "voucher_id": v.id,
                            "voucher": f"{v.series}{v.number}"})
        except DomainError as exc:
            results.append({"proposal_id": it["proposal_id"], "ok": False, "error": exc.code,
                            "message": exc.message})
    audit.record(conn, company_id=company_id, actor=actor, event_type="proposal.bulk_approved",
                 entity_type="company", entity_id=company_id,
                 payload={"approved": sum(r["ok"] for r in results), "failed": sum(not r["ok"] for r in results)})
    return {"results": results, "approved": sum(r["ok"] for r in results)}


# ---------------------------------------------------------------------------
# Korriger: reverser bilaget og lag et nytt forslag med samme innhold, klart til å rettes
# ---------------------------------------------------------------------------
def draft_from_voucher(v: PostedVoucher) -> VoucherDraft:
    vat_for = {ln.vat_base_line_no: ln.amount_ore for ln in v.lines if ln.vat_base_line_no}
    lines = [DraftLine(account=ln.account, amount_ore=ln.amount_ore, vat_code=ln.vat_code,
                       vat_amount_ore=vat_for.get(ln.line_no) if ln.vat_code else None,
                       description=ln.description, project_id=ln.project_id)
             for ln in v.lines if ln.vat_base_line_no is None]
    return VoucherDraft(voucher_date=v.voucher_date, description=v.description, lines=lines)


def correct_voucher(conn: Conn, *, company_id: UUID, actor: UUID, voucher_id: UUID, reason: str,
                    reversal_date, confirm: bool) -> dict:
    if confirm is not True:
        raise ValidationFailed("Korrigering må bekreftes", code="confirm_required")
    require_role(conn, company_id, actor, POSTING_ROLES)
    original = load_voucher(conn, company_id, voucher_id)
    if original.reverses_voucher_id is not None:
        raise Conflict("En reversering kan ikke korrigeres", code="is_reversal")
    if original.document_id is None:
        raise Conflict("Bare bilag med originaldokument kan korrigeres her. Reverser og før på nytt.",
                       code="no_document")
    old = conn.execute("select * from bokbuzz.proposals where company_id = %s and voucher_id = %s",
                       [company_id, voucher_id]).fetchone()
    reversal = reversals.reverse(conn, company_id=company_id, actor=actor, voucher_id=voucher_id,
                                 reason=f"Korrigering: {reason}"[:500], voucher_date=reversal_date)
    draft = draft_from_voucher(original)
    row = conn.execute(
        "insert into bokbuzz.proposals (company_id, document_id, status, model, prompt_version, rules_version,"
        " input_hash, extraction, draft, draft_hash, explanation)"
        " values (%s, %s, 'pending', 'correction', 'correction', %s, %s, %s, %s, %s, %s) returning *",
        [company_id, original.document_id, rules_version(conn, company_id), f"correction:{voucher_id}",
         Jsonb(old["extraction"]) if old and old["extraction"] is not None else None,
         Jsonb(draft.model_dump(mode="json")), content_hash(draft),
         f"Korrigering av bilag {original.series}{original.number}/{original.year}, som er reversert. "
         f"Årsak: {reason.strip().rstrip('.')}."[:1000]]).fetchone()
    audit.record(conn, company_id=company_id, actor=actor, event_type="voucher.correction_started",
                 entity_type="voucher", entity_id=voucher_id,
                 payload={"reversal_id": str(reversal.id), "proposal_id": str(row["id"]), "reason": reason[:500]})
    return {"reversal": reversal.model_dump(mode="json"), "proposal_id": row["id"]}


def reject(conn: Conn, *, company_id: UUID, proposal_id: UUID, actor: UUID, reason: str) -> dict:
    require_role(conn, company_id, actor, POSTING_ROLES)
    proposal = _proposal_for_update(conn, company_id, proposal_id)
    if proposal["status"] not in ("pending", "needs_manual"):
        raise Conflict("Forslaget er allerede behandlet", code="proposal_decided")
    row = conn.execute(
        "update bokbuzz.proposals set status = 'rejected', decided_by = %s, decided_at = now(),"
        " decision_note = %s where id = %s returning *",
        [actor, reason[:500], proposal_id],
    ).fetchone()
    if proposal["document_id"] is not None:
        conn.execute(
            "update bokbuzz.documents set status = 'extracted' where company_id = %s and id = %s"
            " and status = 'proposed'",
            [company_id, proposal["document_id"]],
        )
    audit.record(conn, company_id=company_id, actor=actor, event_type="proposal.rejected",
                 entity_type="proposal", entity_id=proposal_id, payload={"reason": reason[:500]})
    return row


def get_posted_for_proposal(conn: Conn, company_id: UUID, proposal: dict) -> PostedVoucher | None:
    if proposal.get("voucher_id"):
        return load_voucher(conn, company_id, proposal["voucher_id"])
    return None
