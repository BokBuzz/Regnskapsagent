"""HTTP-ruter. Alle selskapsruter ligger under /companies/{company_id} og går
gjennom get_company, som krever medlemskap."""

from __future__ import annotations

from datetime import date, datetime
from typing import Annotated, Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, Field, field_validator

from .. import audit, brreg, jobs, overview, reversal, terms
from ..bank import service as bank
from ..compliance import opening_balance, saft, vat_settlement
from ..documents import service as documents
from ..errors import Forbidden, NotFound, ValidationFailed
from ..firms import service as firms
from ..inventory import service as inventory
from ..invoicing import ehf
from ..invoicing import service as invoicing
from ..ledger import service as ledger
from ..ledger.models import VoucherDraft
from ..ledger.money import oslo_today
from ..mailer import invitation_mail
from ..payroll import calc as payroll_calc
from ..payroll import service as payroll
from ..projects import service as projects
from ..proposals import vendor_rules
from ..proposals.validation import valid_orgnr
from ..review import service as review
from ..team import service as team
from ..team import subscription
from ..vat import return_draft as vat_return
from ..vat.submission import NotConfigured
from ..yearend import naering
from ..yearend import service as yearend
from .deps import CompanyDep, PrincipalDep, ServicesDep

router = APIRouter()


def _payroll_test_only(services: ServicesDep) -> None:
    """Stans den gamle betalingsflyten frem til ny lønn er avstemt mot gjeldende regler."""
    if services.settings.environment != "test":
        raise Forbidden("Lønn og betalingsfiler er stengt i piloten. Bruk et eget lønnssystem.",
                        code="payroll_disabled")


def _archive_access(ctx: CompanyDep, services: ServicesDep) -> None:
    """Ingen automatisk lønnsinnsyn via et kontormedlemskap."""
    with services.db.tx(ctx.user_id) as conn:
        ledger.require_role(conn, ctx.company_id, ctx.user_id, payroll.PAYROLL_ROLES)
        if not conn.execute(
            "select 1 from bokbuzz.company_members where company_id = %s and user_id = %s and via_firm is null",
            [ctx.company_id, ctx.user_id],
        ).fetchone():
            raise Forbidden("Lønn krever direkte tilgang fra selskapets eier.", code="payroll_access")


def _require_mandate(orgnr: str, principal: PrincipalDep, services: ServicesDep) -> None:
    if services.settings.environment == "prod" and orgnr not in principal.verified_orgnrs:
        raise Forbidden("Retten til å registrere dette selskapet er ikke bekreftet. "
                        "Bruk en invitasjon eller kontakt Bokbuzz for kontroll av fullmakt.",
                        code="mandate_required")


# ---------------------------------------------------------------------------
# Drift
# ---------------------------------------------------------------------------
@router.get("/health")
def health(services: ServicesDep) -> dict:
    with services.db.tx() as conn:
        conn.execute("select 1")
    return {"status": "ok"}


@router.get("/terms")
def current_terms(principal: PrincipalDep) -> dict:
    return {"version": terms.VERSION}


@router.get("/me")
def me(principal: PrincipalDep) -> dict:
    return {"user_id": principal.user_id, "mfa": principal.has_mfa, "email": principal.email}


class DeleteAccountBody(BaseModel):
    confirm: bool
    email: str = Field(max_length=254)


@router.post("/me/delete-account")
def delete_account(body: DeleteAccountBody, principal: PrincipalDep, services: ServicesDep) -> dict:
    """Sletter brukerens konto (krav fra appbutikkene). Tilgangen forsvinner med én gang, regnskapet blir
    hos selskapet, og innloggingen slettes av Bokbuzz (admin process-deletions)."""
    if not body.confirm or not principal.email or body.email.strip().lower() != principal.email.lower():
        raise ValidationFailed("Skriv inn e-postadressen din for å bekrefte", code="confirm_email")
    with services.db.tx(principal.user_id) as conn:
        team.ensure_books_access_after_deletion(conn, principal.user_id)
        n = conn.execute("select bokbuzz.request_account_deletion(%s) as n", [principal.email]).fetchone()["n"]
    return {"deleted": True, "memberships_removed": n}


@router.get("/vat-codes")
def vat_codes(principal: PrincipalDep, services: ServicesDep,
              on: Annotated[date | None, Query()] = None) -> list[dict]:
    """MVA-koder med sats på en dato (standard i dag), til nedtrekkslister i appen."""
    day = on or oslo_today()
    with services.db.tx(principal.user_id) as conn:
        return conn.execute(
            "select c.code, c.description, c.direction, r.rate_bp from bokbuzz.vat_codes c"
            " join bokbuzz.vat_rates r on r.code = c.code"
            " where r.valid_from <= %s and (r.valid_to is null or r.valid_to >= %s)"
            " order by c.direction, c.code::int", [day, day]).fetchall()


@router.get("/lookup/orgnr/{orgnr}")
def lookup_orgnr(orgnr: str, principal: PrincipalDep, services: ServicesDep) -> dict:
    """Henter navn, organisasjonsform og MVA-registrering fra Enhetsregisteret ved oppstart."""
    orgnr = orgnr.replace(" ", "")
    if not valid_orgnr(orgnr):
        raise ValidationFailed("Ugyldig organisasjonsnummer", code="invalid_orgnr")
    return brreg.lookup(orgnr, services.settings.brreg_url).__dict__


# ---------------------------------------------------------------------------
# Selskaper
# ---------------------------------------------------------------------------
class CompanyCreate(BaseModel):
    orgnr: str
    name: str = Field(min_length=1, max_length=200)
    org_form: Literal["ENK", "AS"] = "ENK"
    modules: list[Literal["taxi"]] = Field(default_factory=list)
    vat_registered: bool = True
    # Versjonen av vilkår og databehandleravtale brukeren godtok (se GET /terms).
    accepted_terms: str | None = None

    def require_registration_status(self, services: ServicesDep) -> None:
        if services.settings.environment == "prod" and "vat_registered" not in self.model_fields_set:
            raise ValidationFailed("Bekreft om foretaket er registrert i Merverdiavgiftsregisteret.",
                                   code="vat_status_required")

    @field_validator("orgnr")
    @classmethod
    def _orgnr(cls, v: str) -> str:
        v = v.replace(" ", "")
        if not valid_orgnr(v):
            raise ValueError("Ugyldig organisasjonsnummer")
        return v


@router.post("/companies", status_code=201)
def create_company(body: CompanyCreate, principal: PrincipalDep, services: ServicesDep) -> dict:
    terms.require_current(body.accepted_terms)
    _require_mandate(body.orgnr, principal, services)
    body.require_registration_status(services)
    with services.db.tx(principal.user_id) as conn:
        cid = conn.execute(
            "select bokbuzz.create_company_v2(%s, %s, %s, %s, %s) as id",
            [body.orgnr, body.name, body.org_form, sorted(set(body.modules)), body.vat_registered],
        ).fetchone()["id"]
        terms.record(conn, user_id=principal.user_id, email=principal.email, documents=("terms", "dpa"),
                     company_id=cid)
        return conn.execute("select * from bokbuzz.companies where id = %s", [cid]).fetchone()


@router.get("/companies")
def list_companies(principal: PrincipalDep, services: ServicesDep) -> list[dict]:
    with services.db.tx(principal.user_id) as conn:
        return conn.execute(
            "select c.*, m.role, m.via_firm from bokbuzz.companies c join bokbuzz.company_members m"
            " on m.company_id = c.id and m.user_id = %s and (m.expires_at is null or m.expires_at > now())"
            " order by c.name", [principal.user_id]
        ).fetchall()


@router.get("/companies/{company_id}")
def get_company(ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        row = conn.execute("select * from bokbuzz.companies where id = %s", [ctx.company_id]).fetchone()
        via = conn.execute("select via_firm from bokbuzz.company_members where company_id = %s and user_id = %s",
                           [ctx.company_id, ctx.user_id]).fetchone()
    return {**row, "role": ctx.role, "via_firm": via["via_firm"] if via else None}


@router.get("/companies/{company_id}/accounts")
def list_accounts(ctx: CompanyDep, services: ServicesDep) -> list[dict]:
    with services.db.tx(ctx.user_id) as conn:
        return conn.execute("select * from bokbuzz.accounts where company_id = %s order by number",
                            [ctx.company_id]).fetchall()


class GroupingCodeBody(BaseModel):
    grouping_code: str | None = Field(default=None, pattern=r"^[0-9]{4}$")


@router.patch("/companies/{company_id}/accounts/{number}")
def set_account_grouping_code(number: str, body: GroupingCodeBody, ctx: CompanyDep, services: ServicesDep) -> dict:
    """Grupperingskode for næringsspesifikasjonen. Uten kode settes forslaget fra kontonummeret."""
    with services.db.tx(ctx.user_id) as conn:
        return naering.set_account_code(conn, ctx.company_id, ctx.user_id, number, body.grouping_code)


@router.get("/grouping-codes")
def grouping_codes(principal: PrincipalDep, services: ServicesDep) -> list[dict]:
    with services.db.tx(principal.user_id) as conn:
        return naering.codes(conn)


@router.get("/companies/{company_id}/periods")
def list_periods(ctx: CompanyDep, services: ServicesDep) -> list[dict]:
    with services.db.tx(ctx.user_id) as conn:
        return conn.execute("select * from bokbuzz.periods where company_id = %s order by year, month",
                            [ctx.company_id]).fetchall()


@router.post("/companies/{company_id}/periods/{year}/{month}/close")
def close_period(year: int, month: int, ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        ledger.close_period(conn, company_id=ctx.company_id, actor=ctx.user_id, year=year, month=month)
    return {"year": year, "month": month, "status": "closed"}


# ---------------------------------------------------------------------------
# Dokumenter
# ---------------------------------------------------------------------------
@router.post("/companies/{company_id}/documents", status_code=201)
def upload_document(ctx: CompanyDep, services: ServicesDep, response: Response,
                    file: Annotated[UploadFile, File()]) -> dict:
    if services.settings.environment == "prod" and not services.settings.document_scanner_configured:
        raise HTTPException(503, detail={
            "error": "scan_unavailable",
            "message": "Opplasting er satt på pause til sikkerhetskontrollen er klar. Behold originalen.",
        })
    limit = services.settings.max_upload_bytes
    data = file.file.read(limit + 1)
    with services.db.tx(ctx.user_id) as conn:
        result = documents.upload_document(conn, services.storage, company_id=ctx.company_id,
                                           actor=ctx.user_id, data=data, filename=file.filename,
                                           max_bytes=limit)
    if not result.created:
        response.status_code = 200
        if ctx.role == "uploader" and result.document["uploaded_by"] != ctx.user_id:
            # Unngå å utlevere den andre opplasterens filnavn, ID og status ved duplikat.
            return {"duplicate": True}
    return {**result.document, "duplicate": not result.created}


@router.get("/companies/{company_id}/documents")
def list_documents(ctx: CompanyDep, services: ServicesDep,
                   status: Annotated[str | None, Query()] = None,
                   offset: Annotated[int, Query(ge=0)] = 0,
                   limit: Annotated[int, Query(ge=1, le=500)] = 500) -> list[dict]:
    with services.db.tx(ctx.user_id) as conn:
        return conn.execute(
            "select d.*, j.status as ai_status, j.attempts as ai_attempts,"
            " case when j.status = 'failed' and position('ScannerUnavailable' in j.last_error) > 0"
            " then 'Sikkerhetskontrollen ble avbrutt. Prøv igjen senere.'"
            " when j.status = 'failed' then 'Lesingen ble avbrutt. Prøv igjen.' end as ai_error"
            " from bokbuzz.documents d left join lateral ("
            "   select status, attempts, last_error from bokbuzz.jobs"
            "   where company_id = d.company_id and kind = 'extract_document'"
            "     and payload->>'document_id' = d.id::text order by id desc limit 1) j on true"
            " where d.company_id = %s and (%s::text is null or d.status = %s)"
            " and (%s::boolean or d.uploaded_by = %s)"
            " order by d.created_at desc, d.id desc limit %s offset %s",
            [ctx.company_id, status, status, ctx.role != "uploader", ctx.user_id, limit, offset]
        ).fetchall()


@router.post("/companies/{company_id}/documents/{document_id}/retry-ai", status_code=202)
def retry_ai(document_id: UUID, ctx: CompanyDep, services: ServicesDep) -> dict:
    """Ber KI-en lese et bilag på nytt når forrige forsøk feilet (f.eks. etter rettet KI-oppsett)."""
    with services.db.tx(ctx.user_id) as conn:
        ledger.require_role(conn, ctx.company_id, ctx.user_id, ledger.POSTING_ROLES)
        conn.execute("select pg_advisory_xact_lock(hashtextextended(%s, 0))",
                     [f"retry:{ctx.company_id}:{document_id}"])
        doc = conn.execute("select status, scan_status from bokbuzz.documents where company_id = %s and id = %s",
                           [ctx.company_id, document_id]).fetchone()
        if doc is None:
            raise NotFound("Dokumentet finnes ikke")
        if doc["status"] != "received" or doc["scan_status"] == "infected":
            raise ValidationFailed("Bilaget er allerede lest av KI-en eller stoppet av virusskanningen")
        busy = conn.execute(
            "select 1 from bokbuzz.jobs where company_id = %s and kind = 'extract_document'"
            " and payload->>'document_id' = %s and status in ('queued', 'running')",
            [ctx.company_id, str(document_id)]).fetchone()
        if not busy:
            jobs.enqueue(conn, kind="extract_document", company_id=ctx.company_id,
                         payload={"document_id": str(document_id)},
                         dedupe_key=f"extract:{document_id}:{uuid4()}")
            audit.record(conn, company_id=ctx.company_id, actor=ctx.user_id, event_type="document.ai_retry",
                         entity_type="document", entity_id=document_id, payload={})
    return {"queued": True}


@router.post("/companies/{company_id}/ai-selftest", status_code=202)
def start_ai_selftest(ctx: CompanyDep, services: ServicesDep) -> dict:
    """Sender et oppdiktet bilag (ingen kundedata) gjennom KI-en via arbeideren."""
    with services.db.tx(ctx.user_id) as conn:
        ledger.require_role(conn, ctx.company_id, ctx.user_id, ledger.POSTING_ROLES)
        conn.execute("select pg_advisory_xact_lock(hashtextextended(%s, 0))", [f"selftest:{ctx.company_id}"])
        if conn.execute("select 1 from bokbuzz.jobs where company_id=%s and kind='ai_selftest'"
                        " and status in ('queued', 'running')", [ctx.company_id]).fetchone():
            return {"queued": True}
        jobs.enqueue(conn, kind="ai_selftest", company_id=ctx.company_id, payload={},
                     dedupe_key=f"ai_selftest:{uuid4()}", max_attempts=1)
    return {"queued": True}


@router.get("/companies/{company_id}/ai-selftest")
def get_ai_selftest(ctx: CompanyDep, services: ServicesDep) -> dict | None:
    with services.db.tx(ctx.user_id) as conn:
        ledger.require_role(conn, ctx.company_id, ctx.user_id, ledger.POSTING_ROLES)
        return conn.execute(
            "select status, created_at, finished_at,"
            " case when status='failed' then 'KI-testen feilet. Prøv igjen senere eller kontakt Bokbuzz.'"
            " when status='done' then 'KI-en fungerer. Testbilaget ble lest som tekst og PDF.' end as report"
            " from bokbuzz.jobs"
            " where company_id = %s and kind = 'ai_selftest' order by id desc limit 1",
            [ctx.company_id]).fetchone()


@router.get("/companies/{company_id}/documents/{document_id}")
def get_document(document_id: UUID, ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        return documents.get_document(conn, ctx.company_id, document_id,
                                      uploaded_by=ctx.user_id if ctx.role == "uploader" else None)


@router.get("/companies/{company_id}/documents/{document_id}/content")
def get_document_content(document_id: UUID, ctx: CompanyDep, services: ServicesDep) -> Response:
    with services.db.tx(ctx.user_id) as conn:
        data, mime = documents.read_content(conn, services.storage, ctx.company_id, document_id,
                                            uploaded_by=ctx.user_id if ctx.role == "uploader" else None,
                                            require_clean=services.settings.environment == "prod")
    return Response(content=data, media_type=mime,
                    headers={"content-disposition": f'inline; filename="{document_id}"'})


# ---------------------------------------------------------------------------
# Forslag og godkjenning (to klikk)
# ---------------------------------------------------------------------------
@router.get("/companies/{company_id}/proposals")
def list_proposals(ctx: CompanyDep, services: ServicesDep,
                   status: Annotated[str, Query(description="pending, approved, rejected,"
                                                " needs_manual eller all")] = "pending",
                   offset: Annotated[int, Query(ge=0)] = 0,
                   limit: Annotated[int, Query(ge=1, le=500)] = 500) -> list[dict]:
    status_filter = None if status in ("", "all") else status
    with services.db.tx(ctx.user_id) as conn:
        return conn.execute(
            "select * from bokbuzz.proposals where company_id = %s and (%s::text is null or status = %s)"
            " order by created_at, id limit %s offset %s",
            [ctx.company_id, status_filter, status_filter, limit, offset]
        ).fetchall()


@router.get("/companies/{company_id}/proposals/{proposal_id}")
def get_proposal(proposal_id: UUID, ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        row = conn.execute("select * from bokbuzz.proposals where company_id = %s and id = %s",
                           [ctx.company_id, proposal_id]).fetchone()
        if not row:
            raise NotFound("Forslaget finnes ikke")
        doc = documents.get_document(conn, ctx.company_id, row["document_id"]) if row["document_id"] else None
        tx = conn.execute("select * from bokbuzz.bank_transactions where company_id = %s and id = %s",
                          [ctx.company_id, row["bank_transaction_id"]]).fetchone() \
            if row["bank_transaction_id"] else None
        names = {a["number"]: a["name"] for a in conn.execute(
            "select number, name from bokbuzz.accounts where company_id = %s", [ctx.company_id]).fetchall()}
    return {**row, "document": doc, "bank_transaction": tx, "account_names": names}


@router.post("/companies/{company_id}/proposals/{proposal_id}/review")
def open_review(proposal_id: UUID, ctx: CompanyDep, services: ServicesDep) -> dict:
    """Klikk 1: åpne forslaget ved siden av originalen."""
    with services.db.tx(ctx.user_id) as conn:
        return review.open_review(conn, company_id=ctx.company_id, proposal_id=proposal_id,
                                  actor=ctx.user_id, ttl_seconds=services.settings.review_token_ttl_seconds)


class ApproveBody(BaseModel):
    review_token: str = Field(min_length=10)
    confirm: Literal[True]
    corrected_draft: VoucherDraft | None = None
    remember_rule: bool = False


@router.post("/companies/{company_id}/proposals/{proposal_id}/approve")
def approve(proposal_id: UUID, body: ApproveBody, ctx: CompanyDep, services: ServicesDep) -> dict:
    """Klikk 2: bekreft og bokfør."""
    with services.db.tx(ctx.user_id) as conn:
        voucher = review.approve(conn, company_id=ctx.company_id, proposal_id=proposal_id,
                                 actor=ctx.user_id, review_token=body.review_token, confirm=body.confirm,
                                 corrected_draft=body.corrected_draft, remember_rule=body.remember_rule,
                                 require_clean=services.settings.environment == "prod")
    return voucher.model_dump(mode="json")


class BulkReviewBody(BaseModel):
    proposal_ids: list[UUID] = Field(min_length=1, max_length=review.BULK_MAX)


@router.post("/companies/{company_id}/proposals/bulk-review")
def bulk_review(body: BulkReviewBody, ctx: CompanyDep, services: ServicesDep) -> dict:
    """Massegodkjenning steg 1: åpne de valgte og vis oppsummeringen."""
    with services.db.tx(ctx.user_id) as conn:
        return review.bulk_review(conn, company_id=ctx.company_id, actor=ctx.user_id,
                                  proposal_ids=body.proposal_ids,
                                  ttl_seconds=services.settings.review_token_ttl_seconds)


class BulkItem(BaseModel):
    proposal_id: UUID
    review_token: str = Field(min_length=10)


class BulkApproveBody(BaseModel):
    items: list[BulkItem] = Field(min_length=1, max_length=review.BULK_MAX)
    confirm: Literal[True]


@router.post("/companies/{company_id}/proposals/bulk-approve")
def bulk_approve(body: BulkApproveBody, ctx: CompanyDep, services: ServicesDep) -> dict:
    """Massegodkjenning steg 2: bekreft. Hvert bilag bokføres for seg."""
    with services.db.tx(ctx.user_id) as conn:
        return review.bulk_approve(conn, company_id=ctx.company_id, actor=ctx.user_id,
                                   items=[i.model_dump() for i in body.items], confirm=body.confirm,
                                   require_clean=services.settings.environment == "prod")


@router.get("/companies/{company_id}/vendor-rules")
def list_vendor_rules(ctx: CompanyDep, services: ServicesDep) -> list[dict]:
    with services.db.tx(ctx.user_id) as conn:
        return vendor_rules.list_rules(conn, ctx.company_id, ctx.user_id)


@router.delete("/companies/{company_id}/vendor-rules/{rule_id}", status_code=204)
def delete_vendor_rule(rule_id: UUID, ctx: CompanyDep, services: ServicesDep) -> Response:
    with services.db.tx(ctx.user_id) as conn:
        vendor_rules.delete(conn, ctx.company_id, ctx.user_id, rule_id)
    return Response(status_code=204)


class RejectBody(BaseModel):
    reason: str = Field(min_length=3, max_length=500)


@router.post("/companies/{company_id}/proposals/{proposal_id}/reject")
def reject(proposal_id: UUID, body: RejectBody, ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        return review.reject(conn, company_id=ctx.company_id, proposal_id=proposal_id,
                             actor=ctx.user_id, reason=body.reason)


# ---------------------------------------------------------------------------
# Hovedbok
# ---------------------------------------------------------------------------
@router.get("/companies/{company_id}/vouchers")
def list_vouchers(ctx: CompanyDep, services: ServicesDep,
                  year: Annotated[int | None, Query()] = None,
                  offset: Annotated[int, Query(ge=0)] = 0,
                  limit: Annotated[int, Query(ge=1, le=2000)] = 2000) -> list[dict]:
    with services.db.tx(ctx.user_id) as conn:
        return conn.execute(
            "select * from bokbuzz.vouchers where company_id = %s and (%s::int is null or year = %s)"
            " order by year, series, number limit %s offset %s", [ctx.company_id, year, year, limit, offset]
        ).fetchall()


@router.get("/companies/{company_id}/vouchers/{voucher_id}")
def get_voucher(voucher_id: UUID, ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        voucher = ledger.load_voucher(conn, ctx.company_id, voucher_id).model_dump(mode="json")
        return {**voucher, "invoice": reversal.source(conn, ctx.company_id, voucher_id)}


class ReverseBody(BaseModel):
    reason: str = Field(min_length=3, max_length=500)
    voucher_date: date | None = None
    confirm: Literal[True]


@router.post("/companies/{company_id}/vouchers/{voucher_id}/reverse", status_code=201)
def reverse(voucher_id: UUID, body: ReverseBody, ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        posted = reversal.reverse(conn, company_id=ctx.company_id, actor=ctx.user_id, voucher_id=voucher_id,
                                  reason=body.reason, voucher_date=body.voucher_date or oslo_today())
    return posted.model_dump(mode="json")


@router.post("/companies/{company_id}/vouchers/{voucher_id}/correct", status_code=201)
def correct(voucher_id: UUID, body: ReverseBody, ctx: CompanyDep, services: ServicesDep) -> dict:
    """Korriger: reverserer bilaget og lager et nytt forslag med samme innhold, klart til å rettes."""
    with services.db.tx(ctx.user_id) as conn:
        return review.correct_voucher(conn, company_id=ctx.company_id, actor=ctx.user_id, voucher_id=voucher_id,
                                      reason=body.reason, reversal_date=body.voucher_date or oslo_today(),
                                      confirm=body.confirm)


@router.get("/companies/{company_id}/reports/trial-balance")
def trial_balance(ctx: CompanyDep, services: ServicesDep,
                  date_from: Annotated[date, Query(alias="from")],
                  date_to: Annotated[date, Query(alias="to")]) -> dict:
    if date_to < date_from:
        raise ValidationFailed("Til-dato er før fra-dato")
    with services.db.tx(ctx.user_id) as conn:
        rows = ledger.trial_balance(conn, ctx.company_id, date_from, date_to)
    return {"from": date_from, "to": date_to, "accounts": rows,
            "total_ore": sum(r["balance_ore"] for r in rows)}


@router.get("/companies/{company_id}/overview")
def company_overview(ctx: CompanyDep, services: ServicesDep,
                     on: Annotated[date | None, Query()] = None) -> dict:
    """Oversikt: «Trygt å bruke», oppgaver, frister og resultat per måned. Bare lesing."""
    with services.db.tx(ctx.user_id) as conn:
        return overview.compute(conn, ctx.company_id, on or oslo_today())


@router.get("/companies/{company_id}/audit/verify")
def verify_audit(ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        bad = audit.verify_chain(conn, ctx.company_id)
    if bad is not None:
        raise HTTPException(409, detail={"error": "audit_chain_broken", "first_bad_seq": bad})
    return {"ok": True}


# ---------------------------------------------------------------------------
# Bank (kontoutskrift, avstemming)
# ---------------------------------------------------------------------------
@router.post("/companies/{company_id}/bank/statements", status_code=201)
def import_bank_statement(ctx: CompanyDep, services: ServicesDep, response: Response,
                          file: Annotated[UploadFile, File()]) -> dict:
    """Importerer en CAMT.053-fil fra nettbanken. Avstemmingen kjører i bakgrunnen etterpå."""
    limit = services.settings.max_upload_bytes * 10
    data = file.file.read(limit + 1)
    with services.db.tx(ctx.user_id) as conn:
        results = bank.import_statement(conn, services.storage, company_id=ctx.company_id, actor=ctx.user_id,
                                        data=data, filename=file.filename, max_bytes=limit)
    if all(r["duplicate"] for r in results):
        response.status_code = 200
    return {"statements": results}


@router.get("/companies/{company_id}/bank/statements")
def list_bank_statements(ctx: CompanyDep, services: ServicesDep) -> list[dict]:
    with services.db.tx(ctx.user_id) as conn:
        return conn.execute(
            "select s.*, a.account_id from bokbuzz.bank_statements s"
            " join bokbuzz.bank_accounts a on a.id = s.bank_account_id"
            " where s.company_id = %s order by s.created_at desc limit 200", [ctx.company_id]).fetchall()


@router.get("/companies/{company_id}/bank/transactions")
def list_bank_transactions(ctx: CompanyDep, services: ServicesDep,
                           status: Annotated[Literal["matched", "suggested", "proposed", "missing_document"]
                                             | None, Query()] = None,
                           date_from: Annotated[date | None, Query(alias="from")] = None,
                           date_to: Annotated[date | None, Query(alias="to")] = None) -> list[dict]:
    with services.db.tx(ctx.user_id) as conn:
        return bank.list_transactions(conn, ctx.company_id, status, date_from, date_to)


@router.get("/companies/{company_id}/bank/reconciliation")
def bank_reconciliation(ctx: CompanyDep, services: ServicesDep) -> list[dict]:
    with services.db.tx(ctx.user_id) as conn:
        return bank.reconciliation_status(conn, ctx.company_id)


@router.post("/companies/{company_id}/bank/reconcile", status_code=202)
def request_bank_reconcile(ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        ledger.require_role(conn, ctx.company_id, ctx.user_id, ledger.POSTING_ROLES)
        bank.request_reconcile(conn, ctx.company_id, "manual", uuid4().hex)
    return {"queued": True}


class MatchDecision(BaseModel):
    accept: bool


@router.post("/companies/{company_id}/bank/matches/{match_id}")
def decide_bank_match(match_id: UUID, body: MatchDecision, ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        return bank.decide_match(conn, company_id=ctx.company_id, actor=ctx.user_id, match_id=match_id,
                                 accept=body.accept)


# ---------------------------------------------------------------------------
# MVA-melding (utkast; innsending kobles på når tilgangene er på plass)
# ---------------------------------------------------------------------------
@router.get("/companies/{company_id}/vat-returns/{year}/{term}")
def vat_return_draft(year: int, term: int, ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        draft = vat_return.compute(conn, ctx.company_id, year, term)
    return {**draft, "submission_available": not isinstance(_vat_client(services), NotConfigured)}


@router.get("/companies/{company_id}/vat-returns/{year}/{term}/xml")
def vat_return_xml(year: int, term: int, ctx: CompanyDep, services: ServicesDep) -> Response:
    with services.db.tx(ctx.user_id) as conn:
        draft = vat_return.compute(conn, ctx.company_id, year, term)
    xml = vat_return.to_xml(draft, system_version="0.1.0", reference=f"{ctx.company_id}:{year}:{term}")
    return Response(content=xml, media_type="application/xml",
                    headers={"content-disposition": f'attachment; filename="mva-{year}-{term}.xml"'})


class SettlementBody(BaseModel):
    content_hash: str = Field(min_length=64, max_length=64)
    confirm: bool


@router.get("/companies/{company_id}/vat-returns/{year}/{term}/settlement")
def get_vat_settlement(year: int, term: int, ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        return vat_settlement.get(conn, ctx.company_id, ctx.user_id, year, term)


@router.post("/companies/{company_id}/vat-returns/{year}/{term}/settlement", status_code=201)
def post_vat_settlement(year: int, term: int, body: SettlementBody, ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        return vat_settlement.post(conn, ctx.company_id, ctx.user_id, year, term, body.content_hash, body.confirm)


# ---------------------------------------------------------------------------
# Inngående balanse og SAF-T
# ---------------------------------------------------------------------------
class OpeningLineBody(BaseModel):
    account: str = Field(pattern=r"^[12][0-9]{3,5}$")
    amount_ore: int = Field(ge=-10**13, le=10**13)


class OpeningBody(BaseModel):
    lines: list[OpeningLineBody] = Field(min_length=2, max_length=300)


class OpeningPostBody(OpeningBody):
    content_hash: str = Field(min_length=64, max_length=64)
    confirm: bool


def _lines(body: OpeningBody) -> list[dict]:
    return [ln.model_dump() for ln in body.lines]


@router.get("/companies/{company_id}/opening-balance/{year}")
def get_opening_balance(year: int, ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        return opening_balance.get(conn, ctx.company_id, ctx.user_id, year)


@router.post("/companies/{company_id}/opening-balance/{year}/preview")
def preview_opening_balance(year: int, body: OpeningBody, ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        return opening_balance.preview(conn, ctx.company_id, ctx.user_id, year, _lines(body))


@router.post("/companies/{company_id}/opening-balance/{year}", status_code=201)
def post_opening_balance(year: int, body: OpeningPostBody, ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        return opening_balance.post(conn, ctx.company_id, ctx.user_id, year, _lines(body), body.content_hash,
                                    body.confirm)


@router.get("/companies/{company_id}/saft/{year}")
def saft_summary(year: int, ctx: CompanyDep, services: ServicesDep,
                 month_from: Annotated[int, Query(ge=1, le=12)] = 1,
                 month_to: Annotated[int, Query(ge=1, le=12)] = 12) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        return saft.summary(conn, ctx.company_id, ctx.user_id, year, month_from, month_to)


@router.get("/companies/{company_id}/saft/{year}/xml")
def saft_xml(year: int, ctx: CompanyDep, services: ServicesDep,
             contact: Annotated[str, Query(min_length=3, max_length=120)],
             month_from: Annotated[int, Query(ge=1, le=12)] = 1,
             month_to: Annotated[int, Query(ge=1, le=12)] = 12) -> Response:
    with services.db.tx(ctx.user_id) as conn:
        xml = saft.build_xml(conn, ctx.company_id, ctx.user_id, year, month_from, month_to, contact_name=contact)
        company = conn.execute("select orgnr from bokbuzz.companies where id = %s", [ctx.company_id]).fetchone()
        audit.record(conn, company_id=ctx.company_id, actor=ctx.user_id, event_type="saft.exported",
                     entity_type="company", entity_id=ctx.company_id,
                     payload={"year": year, "month_from": month_from, "month_to": month_to})
    start, end = saft._period(year, month_from, month_to)
    name = saft.filename(company["orgnr"], start, end)
    return Response(content=xml, media_type="application/xml",
                    headers={"content-disposition": f'attachment; filename="{name}"'})


def _vat_client(services):
    return getattr(services, "vat_client", None) or NotConfigured()


# ---------------------------------------------------------------------------
# Lønn (L0)
# ---------------------------------------------------------------------------
class PayrollSettingsBody(BaseModel):
    aga_zone: Literal["1", "1a", "2", "3", "4", "4a", "5"] = "1"
    holiday_rate_bp: Literal[1020, 1200] = 1020
    pay_from_account: str = Field(pattern=r"^[0-9]{11}$")
    tax_withholding_account: str | None = Field(default=None, pattern=r"^[0-9]{11}$")
    kid_withholding: str | None = Field(default=None, pattern=r"^[0-9]{2,25}$")
    kid_aga: str | None = Field(default=None, pattern=r"^[0-9]{2,25}$")
    tax_authority_account: str | None = Field(default=None, pattern=r"^[0-9]{11}$")


@router.get("/companies/{company_id}/payroll/settings",
            dependencies=[Depends(_payroll_test_only)])
def get_payroll_settings(ctx: CompanyDep, services: ServicesDep) -> dict | None:
    with services.db.tx(ctx.user_id) as conn:
        ledger.require_role(conn, ctx.company_id, ctx.user_id, payroll.PAYROLL_ROLES)
        return payroll.get_settings(conn, ctx.company_id)


@router.put("/companies/{company_id}/payroll/settings",
            dependencies=[Depends(_payroll_test_only)])
def put_payroll_settings(body: PayrollSettingsBody, ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        return payroll.save_settings(conn, company_id=ctx.company_id, actor=ctx.user_id, data=body.model_dump())


class EmployeeBody(BaseModel):
    national_id: str = Field(pattern=r"^[0-9]{11}$")
    name: str = Field(min_length=1, max_length=200)
    email: str | None = Field(default=None, max_length=200)
    bank_account: str = Field(pattern=r"^[0-9]{11}$")
    position_pct_bp: int = Field(default=10000, ge=1, le=10000)
    pay_type: Literal["monthly", "hourly"]
    monthly_salary_ore: int | None = Field(default=None, gt=0, le=10**10)
    hourly_rate_ore: int | None = Field(default=None, gt=0, le=10**8)
    tax_card_kind: Literal["percent", "table", "none"] = "percent"
    tax_percent: int | None = Field(default=None, ge=0, le=100)
    tax_table: str | None = Field(default=None, pattern=r"^[0-9]{4}$")
    start_date: date
    end_date: date | None = None


@router.get("/companies/{company_id}/employees",
            dependencies=[Depends(_payroll_test_only)])
def list_employees(ctx: CompanyDep, services: ServicesDep) -> list[dict]:
    with services.db.tx(ctx.user_id) as conn:
        return payroll.list_employees(conn, ctx.company_id, ctx.user_id)


@router.post("/companies/{company_id}/employees", status_code=201,
            dependencies=[Depends(_payroll_test_only)])
def create_employee(body: EmployeeBody, ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        return payroll.create_employee(conn, company_id=ctx.company_id, actor=ctx.user_id, data=body.model_dump())


@router.put("/companies/{company_id}/employees/{employee_id}",
            dependencies=[Depends(_payroll_test_only)])
def update_employee(employee_id: UUID, body: EmployeeBody, ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        return payroll.update_employee(conn, company_id=ctx.company_id, actor=ctx.user_id,
                                       employee_id=employee_id, data=body.model_dump())


class RunCreate(BaseModel):
    year: int = Field(ge=2000, le=2100)
    month: int = Field(ge=1, le=12)
    pay_date: date


@router.get("/companies/{company_id}/payroll/runs",
            dependencies=[Depends(_archive_access)])
def list_payroll_runs(ctx: CompanyDep, services: ServicesDep) -> list[dict]:
    with services.db.tx(ctx.user_id) as conn:
        return payroll.list_runs(conn, ctx.company_id, ctx.user_id)


@router.post("/companies/{company_id}/payroll/runs", status_code=201,
            dependencies=[Depends(_payroll_test_only)])
def create_payroll_run(body: RunCreate, ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        run = payroll.create_run(conn, company_id=ctx.company_id, actor=ctx.user_id, year=body.year,
                                 month=body.month, pay_date=body.pay_date)
        return payroll.summary(conn, ctx.company_id, run["id"])


@router.get("/companies/{company_id}/payroll/runs/{run_id}",
            dependencies=[Depends(_archive_access)])
def get_payroll_run(run_id: UUID, ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        ledger.require_role(conn, ctx.company_id, ctx.user_id, payroll.PAYROLL_ROLES)
        result = payroll.summary(conn, ctx.company_id, run_id)
        if services.settings.environment != "test":
            result.update(warnings=[], content_hash=None, voucher_draft=None)
            for line in result["lines"]:
                line.pop("bank_account", None)
        return result


class LineBody(BaseModel):
    hours_x100: int | None = Field(default=None, ge=0, le=100_000)
    bonus_ore: int = Field(default=0, ge=0, le=10**10)
    base_override_ore: int | None = Field(default=None, ge=0, le=10**10)
    tax_override_ore: int | None = Field(default=None, ge=0, le=10**10)
    note: str | None = Field(default=None, max_length=300)


@router.post("/companies/{company_id}/payroll/runs/{run_id}/lines/{employee_id}",
            dependencies=[Depends(_payroll_test_only)])
def update_payroll_line(run_id: UUID, employee_id: UUID, body: LineBody, ctx: CompanyDep,
                        services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        return payroll.update_line(
            conn, company_id=ctx.company_id, actor=ctx.user_id, run_id=run_id, employee_id=employee_id,
            inp=payroll_calc.LineInput(body.hours_x100, body.bonus_ore, body.base_override_ore,
                                       body.tax_override_ore), note=body.note)


class RunApprove(BaseModel):
    content_hash: str = Field(min_length=10)
    confirm: Literal[True]


@router.post("/companies/{company_id}/payroll/runs/{run_id}/approve",
            dependencies=[Depends(_payroll_test_only)])
def approve_payroll_run(run_id: UUID, body: RunApprove, ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        return payroll.approve_run(conn, company_id=ctx.company_id, actor=ctx.user_id, run_id=run_id,
                                   content_hash_seen=body.content_hash, confirm=body.confirm)


@router.post("/companies/{company_id}/payroll/runs/{run_id}/cancel",
            dependencies=[Depends(_payroll_test_only)])
def cancel_payroll_run(run_id: UUID, ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        return payroll.cancel_run(conn, company_id=ctx.company_id, actor=ctx.user_id, run_id=run_id)


@router.get("/companies/{company_id}/payroll/runs/{run_id}/payment-file",
            dependencies=[Depends(_payroll_test_only)])
def payroll_payment_file(run_id: UUID, ctx: CompanyDep, services: ServicesDep) -> Response:
    with services.db.tx(ctx.user_id) as conn:
        xml = payroll.payment_file(conn, company_id=ctx.company_id, actor=ctx.user_id, run_id=run_id)
    return Response(content=xml, media_type="application/xml",
                    headers={"content-disposition": f'attachment; filename="lonn-{run_id}.xml"'})


@router.get("/companies/{company_id}/payroll/runs/{run_id}/payslips/{employee_id}",
            dependencies=[Depends(_archive_access)])
def payroll_payslip(run_id: UUID, employee_id: UUID, ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        return payroll.payslip(conn, company_id=ctx.company_id, actor=ctx.user_id, run_id=run_id,
                               employee_id=employee_id)


@router.get("/companies/{company_id}/payroll/terms/{year}/{term}",
            dependencies=[Depends(_payroll_test_only)])
def payroll_term(year: int, term: int, ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        return payroll.term_payments(conn, company_id=ctx.company_id, actor=ctx.user_id, year=year, term=term)


@router.get("/companies/{company_id}/payroll/terms/{year}/{term}/payment-file",
            dependencies=[Depends(_payroll_test_only)])
def payroll_term_file(year: int, term: int, ctx: CompanyDep, services: ServicesDep,
                      kind: Annotated[Literal["withholding", "aga"], Query()]) -> Response:
    with services.db.tx(ctx.user_id) as conn:
        xml = payroll.term_payment_file(conn, company_id=ctx.company_id, actor=ctx.user_id, year=year,
                                        term=term, kind=kind)
    return Response(content=xml, media_type="application/xml",
                    headers={"content-disposition": f'attachment; filename="{kind}-{year}-{term}.xml"'})


# ---------------------------------------------------------------------------
# Fakturering (fase 2)
# ---------------------------------------------------------------------------
class InvoiceSettingsBody(BaseModel):
    bank_account: str = Field(pattern=r"^[0-9]{11}$")
    due_days: int = Field(default=14, ge=0, le=120)
    email: str | None = Field(default=None, max_length=200)
    phone: str | None = Field(default=None, max_length=40)
    address_line: str | None = Field(default=None, max_length=200)
    postcode: str | None = Field(default=None, pattern=r"^[0-9]{4}$")
    city: str | None = Field(default=None, max_length=100)
    footer_note: str | None = Field(default=None, max_length=500)


class CustomerBody(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    orgnr: str | None = Field(default=None, pattern=r"^[0-9]{9}$")
    email: str | None = Field(default=None, max_length=200)
    address_line: str | None = Field(default=None, max_length=200)
    postcode: str | None = Field(default=None, pattern=r"^[0-9]{4}$")
    city: str | None = Field(default=None, max_length=100)

    @field_validator("orgnr")
    @classmethod
    def _orgnr(cls, v: str | None) -> str | None:
        if v is not None and not valid_orgnr(v):
            raise ValueError("Organisasjonsnummeret er ikke gyldig")
        return v


class ProductBody(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    unit: Literal["stk", "time", "km", "dag", "mnd", "kg", "m", "l"] = "stk"
    unit_price_ore: int = Field(ge=0, le=10**10)
    vat_code: str | None = None
    account: str = Field(pattern=r"^3[0-9]{3}$")
    active: bool = True
    stock_item: bool = False
    cost_price_ore: int | None = Field(default=None, ge=0, le=10**10)


class InvoiceLineBody(BaseModel):
    product_id: UUID | None = None
    description: str = Field(min_length=1, max_length=300)
    quantity_milli: int = Field(gt=0, le=10**9)
    unit: Literal["stk", "time", "km", "dag", "mnd", "kg", "m", "l"] = "stk"
    unit_price_ore: int = Field(ge=0, le=10**10)
    vat_code: str | None = None
    account: str | None = Field(default=None, pattern=r"^3[0-9]{3}$")
    project_id: UUID | None = None


class InvoiceBody(BaseModel):
    customer_id: UUID
    issue_date: date | None = None
    due_date: date | None = None
    our_reference: str | None = Field(default=None, max_length=100)
    their_reference: str | None = Field(default=None, max_length=100)
    note: str | None = Field(default=None, max_length=1000)
    lines: list[InvoiceLineBody] = Field(min_length=1, max_length=200)


class IssueBody(BaseModel):
    content_hash: str = Field(min_length=64, max_length=64)
    confirm: bool


class CreditBody(BaseModel):
    reason: str = Field(min_length=3, max_length=500)
    credit_date: date | None = None
    confirm: bool


class PaymentBody(BaseModel):
    amount_ore: int = Field(gt=0, le=10**13)
    paid_date: date
    account: Literal["1920", "1900"] = "1920"
    confirm: bool


@router.get("/companies/{company_id}/invoice-settings")
def get_invoice_settings(ctx: CompanyDep, services: ServicesDep) -> dict | None:
    with services.db.tx(ctx.user_id) as conn:
        return invoicing.get_settings(conn, ctx.company_id)


@router.put("/companies/{company_id}/invoice-settings")
def put_invoice_settings(body: InvoiceSettingsBody, ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        return invoicing.save_settings(conn, company_id=ctx.company_id, actor=ctx.user_id, data=body.model_dump())


@router.get("/companies/{company_id}/customers")
def list_customers(ctx: CompanyDep, services: ServicesDep) -> list[dict]:
    with services.db.tx(ctx.user_id) as conn:
        return invoicing.list_customers(conn, ctx.company_id, ctx.user_id)


@router.post("/companies/{company_id}/customers", status_code=201)
def create_customer(body: CustomerBody, ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        return invoicing.create_customer(conn, company_id=ctx.company_id, actor=ctx.user_id, data=body.model_dump())


@router.put("/companies/{company_id}/customers/{customer_id}")
def update_customer(customer_id: UUID, body: CustomerBody, ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        return invoicing.update_customer(conn, company_id=ctx.company_id, actor=ctx.user_id,
                                         customer_id=customer_id, data=body.model_dump())


@router.get("/companies/{company_id}/products")
def list_products(ctx: CompanyDep, services: ServicesDep) -> list[dict]:
    with services.db.tx(ctx.user_id) as conn:
        return invoicing.list_products(conn, ctx.company_id, ctx.user_id)


@router.post("/companies/{company_id}/products", status_code=201)
def create_product(body: ProductBody, ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        return invoicing.create_product(conn, company_id=ctx.company_id, actor=ctx.user_id, data=body.model_dump())


@router.put("/companies/{company_id}/products/{product_id}")
def update_product(product_id: UUID, body: ProductBody, ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        return invoicing.update_product(conn, company_id=ctx.company_id, actor=ctx.user_id, product_id=product_id,
                                        data=body.model_dump())


@router.get("/companies/{company_id}/invoices")
def list_invoices(ctx: CompanyDep, services: ServicesDep) -> list[dict]:
    with services.db.tx(ctx.user_id) as conn:
        return invoicing.list_invoices(conn, ctx.company_id, ctx.user_id)


@router.post("/companies/{company_id}/invoices", status_code=201)
def create_invoice(body: InvoiceBody, ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        return invoicing.create_draft(conn, company_id=ctx.company_id, actor=ctx.user_id,
                                      data=body.model_dump(mode="python"))


@router.get("/companies/{company_id}/invoices/{invoice_id}")
def get_invoice(invoice_id: UUID, ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        ledger.require_role(conn, ctx.company_id, ctx.user_id, invoicing.READ_ROLES)
        return invoicing.summary(conn, ctx.company_id, invoice_id)


@router.put("/companies/{company_id}/invoices/{invoice_id}")
def update_invoice(invoice_id: UUID, body: InvoiceBody, ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        return invoicing.update_draft(conn, company_id=ctx.company_id, actor=ctx.user_id, invoice_id=invoice_id,
                                      data=body.model_dump(mode="python"))


@router.delete("/companies/{company_id}/invoices/{invoice_id}", status_code=204)
def delete_invoice(invoice_id: UUID, ctx: CompanyDep, services: ServicesDep) -> Response:
    with services.db.tx(ctx.user_id) as conn:
        invoicing.delete_draft(conn, company_id=ctx.company_id, actor=ctx.user_id, invoice_id=invoice_id)
    return Response(status_code=204)


@router.post("/companies/{company_id}/invoices/{invoice_id}/issue")
def issue_invoice(invoice_id: UUID, body: IssueBody, ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        return invoicing.issue(conn, company_id=ctx.company_id, actor=ctx.user_id, invoice_id=invoice_id,
                               content_hash_seen=body.content_hash, confirm=body.confirm)


@router.post("/companies/{company_id}/invoices/{invoice_id}/credit", status_code=201)
def credit_invoice(invoice_id: UUID, body: CreditBody, ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        return invoicing.credit(conn, company_id=ctx.company_id, actor=ctx.user_id, invoice_id=invoice_id,
                                reason=body.reason, credit_date=body.credit_date, confirm=body.confirm)


@router.post("/companies/{company_id}/invoices/{invoice_id}/payments", status_code=201)
def register_invoice_payment(invoice_id: UUID, body: PaymentBody, ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        return invoicing.register_payment(conn, company_id=ctx.company_id, actor=ctx.user_id,
                                          invoice_id=invoice_id, amount_ore=body.amount_ore,
                                          paid_date=body.paid_date, account=body.account, confirm=body.confirm)


# ---------------------------------------------------------------------------
# Team og abonnement
# ---------------------------------------------------------------------------
@router.get("/companies/{company_id}/members")
def list_members(ctx: CompanyDep, services: ServicesDep) -> list[dict]:
    with services.db.tx(ctx.user_id) as conn:
        return team.list_members(conn, ctx.company_id, ctx.user_id, ctx.principal.email)


class MemberBody(BaseModel):
    role: Literal["owner", "accountant", "uploader", "reader", "auditor"]
    access_expires_at: datetime | None = None


@router.patch("/companies/{company_id}/members/{user_id}")
def update_member(user_id: UUID, body: MemberBody, ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        return team.update_member(conn, company_id=ctx.company_id, actor=ctx.user_id, user_id=user_id,
                                  role=body.role, access_expires_at=body.access_expires_at)


@router.delete("/companies/{company_id}/members/{user_id}", status_code=204)
def remove_member(user_id: UUID, ctx: CompanyDep, services: ServicesDep) -> Response:
    with services.db.tx(ctx.user_id) as conn:
        team.remove_member(conn, company_id=ctx.company_id, actor=ctx.user_id, user_id=user_id)
    return Response(status_code=204)


class InviteBody(BaseModel):
    email: str = Field(min_length=3, max_length=254, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    role: Literal["owner", "accountant", "uploader", "reader", "auditor"]
    access_expires_at: datetime | None = None


@router.get("/companies/{company_id}/invitations")
def list_invitations(ctx: CompanyDep, services: ServicesDep) -> list[dict]:
    with services.db.tx(ctx.user_id) as conn:
        return team.list_invitations(conn, ctx.company_id, ctx.user_id)


@router.post("/companies/{company_id}/invitations", status_code=201)
def create_invitation(body: InviteBody, ctx: CompanyDep, services: ServicesDep) -> dict:
    """Svaret har engangstokenet. Det vises bare her og lagres bare som hash."""
    with services.db.tx(ctx.user_id) as conn:
        inv = team.invite(conn, company_id=ctx.company_id, actor=ctx.user_id, email=body.email,
                          role=body.role, access_expires_at=body.access_expires_at)
        name = conn.execute("select name from bokbuzz.companies where id = %s", [ctx.company_id]).fetchone()["name"]
    link = f"{services.settings.app_url.rstrip('/')}/invitasjon/{inv['token']}"
    sent = services.mailer.send(invitation_mail(to=inv["email"], inviter=ctx.principal.email, where=name,
                                                role_label=team.ROLE_LABEL[body.role], link=link,
                                                days=team.INVITE_TTL.days))
    return {**inv, "email_sent": sent}


@router.delete("/companies/{company_id}/invitations/{invitation_id}", status_code=204)
def revoke_invitation(invitation_id: UUID, ctx: CompanyDep, services: ServicesDep) -> Response:
    with services.db.tx(ctx.user_id) as conn:
        team.revoke(conn, company_id=ctx.company_id, actor=ctx.user_id, invitation_id=invitation_id)
    return Response(status_code=204)


class TokenBody(BaseModel):
    token: str = Field(min_length=20, max_length=200)


@router.post("/invitations/preview")
def preview_invitation(body: TokenBody, principal: PrincipalDep, services: ServicesDep) -> dict:
    with services.db.tx(principal.user_id) as conn:
        return team.preview(conn, body.token)


@router.post("/invitations/accept")
def accept_invitation(body: TokenBody, principal: PrincipalDep, services: ServicesDep) -> dict:
    with services.db.tx(principal.user_id) as conn:
        cid = team.accept(conn, token=body.token, email=principal.email)
    return {"company_id": cid}


# ---------------------------------------------------------------------------
# Regnskapskontor
# ---------------------------------------------------------------------------
@router.get("/firms")
def list_firms(principal: PrincipalDep, services: ServicesDep) -> list[dict]:
    with services.db.tx(principal.user_id) as conn:
        return firms.my_firms(conn, principal.user_id)


@router.get("/firms/{firm_id}")
def get_firm(firm_id: UUID, principal: PrincipalDep, services: ServicesDep) -> dict:
    with services.db.tx(principal.user_id) as conn:
        return firms.get_firm(conn, firm_id, principal.user_id)


@router.get("/firms/{firm_id}/clients")
def firm_clients(firm_id: UUID, principal: PrincipalDep, services: ServicesDep) -> list[dict]:
    with services.db.tx(principal.user_id) as conn:
        return firms.clients(conn, firm_id, principal.user_id)


@router.post("/firms/{firm_id}/clients", status_code=201)
def create_firm_client(firm_id: UUID, body: CompanyCreate, principal: PrincipalDep, services: ServicesDep) -> dict:
    with services.db.tx(principal.user_id) as conn:
        firms.get_firm(conn, firm_id, principal.user_id)  # 404 før noe annet for dem som ikke er ansatt
        terms.require_current(body.accepted_terms)
        _require_mandate(body.orgnr, principal, services)
        body.require_registration_status(services)
        row = firms.create_client(conn, firm_id=firm_id, actor=principal.user_id, orgnr=body.orgnr,
                                  name=body.name, org_form=body.org_form, modules=list(body.modules),
                                  vat_registered=body.vat_registered)
        # Kontoret bekrefter at det har oppdrag og databehandleravtale med kunden.
        terms.record(conn, user_id=principal.user_id, email=principal.email, documents=("dpa",),
                     company_id=row["id"], firm_id=firm_id)
        return row


@router.get("/firms/{firm_id}/members")
def firm_members(firm_id: UUID, principal: PrincipalDep, services: ServicesDep) -> list[dict]:
    with services.db.tx(principal.user_id) as conn:
        return firms.members(conn, firm_id, principal.user_id, principal.email)


class FirmRoleBody(BaseModel):
    role: Literal["admin", "staff"]


@router.patch("/firms/{firm_id}/members/{user_id}")
def update_firm_member(firm_id: UUID, user_id: UUID, body: FirmRoleBody, principal: PrincipalDep,
                       services: ServicesDep) -> dict:
    with services.db.tx(principal.user_id) as conn:
        return firms.set_member_role(conn, firm_id=firm_id, actor=principal.user_id, user_id=user_id,
                                     role=body.role)


@router.delete("/firms/{firm_id}/members/{user_id}", status_code=204)
def remove_firm_member(firm_id: UUID, user_id: UUID, principal: PrincipalDep, services: ServicesDep) -> Response:
    with services.db.tx(principal.user_id) as conn:
        firms.remove_member(conn, firm_id=firm_id, actor=principal.user_id, user_id=user_id)
    return Response(status_code=204)


class FirmInviteBody(BaseModel):
    email: str = Field(min_length=3, max_length=254, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    role: Literal["admin", "staff"] = "staff"


@router.get("/firms/{firm_id}/invitations")
def firm_invitations(firm_id: UUID, principal: PrincipalDep, services: ServicesDep) -> list[dict]:
    with services.db.tx(principal.user_id) as conn:
        return firms.invitations(conn, firm_id, principal.user_id)


@router.post("/firms/{firm_id}/invitations", status_code=201)
def create_firm_invitation(firm_id: UUID, body: FirmInviteBody, principal: PrincipalDep,
                           services: ServicesDep) -> dict:
    with services.db.tx(principal.user_id) as conn:
        inv = firms.invite(conn, firm_id=firm_id, actor=principal.user_id, email=body.email, role=body.role)
        name = firms.get_firm(conn, firm_id, principal.user_id)["name"]
    link = f"{services.settings.app_url.rstrip('/')}/kontor-invitasjon/{inv['token']}"
    sent = services.mailer.send(invitation_mail(
        to=inv["email"], inviter=principal.email, where=name,
        role_label="admin" if body.role == "admin" else "regnskapsfører", link=link, days=firms.INVITE_TTL.days))
    return {**inv, "email_sent": sent}


@router.delete("/firms/{firm_id}/invitations/{invitation_id}", status_code=204)
def revoke_firm_invitation(firm_id: UUID, invitation_id: UUID, principal: PrincipalDep,
                           services: ServicesDep) -> Response:
    with services.db.tx(principal.user_id) as conn:
        firms.revoke(conn, firm_id=firm_id, actor=principal.user_id, invitation_id=invitation_id)
    return Response(status_code=204)


@router.post("/firm-invitations/preview")
def preview_firm_invitation(body: TokenBody, principal: PrincipalDep, services: ServicesDep) -> dict:
    with services.db.tx(principal.user_id) as conn:
        return firms.preview(conn, body.token)


class FirmAcceptBody(TokenBody):
    accepted_terms: str | None = None


@router.post("/firm-invitations/accept")
def accept_firm_invitation(body: FirmAcceptBody, principal: PrincipalDep, services: ServicesDep) -> dict:
    terms.require_current(body.accepted_terms)
    with services.db.tx(principal.user_id) as conn:
        fid = firms.accept(conn, token=body.token, email=principal.email)
        terms.record(conn, user_id=principal.user_id, email=principal.email, documents=("terms", "dpa"),
                     firm_id=fid)
    return {"firm_id": fid}


@router.get("/companies/{company_id}/firm")
def company_firm(ctx: CompanyDep, services: ServicesDep) -> dict | None:
    with services.db.tx(ctx.user_id) as conn:
        return firms.company_firm(conn, ctx.company_id)


@router.get("/companies/{company_id}/terms")
def company_terms(ctx: CompanyDep, services: ServicesDep) -> list[dict]:
    """Hvem som har godtatt vilkår og databehandleravtale for selskapet, og hvilken versjon."""
    with services.db.tx(ctx.user_id) as conn:
        return terms.for_company(conn, ctx.company_id)


@router.delete("/companies/{company_id}/firm", status_code=204)
def end_company_firm(ctx: CompanyDep, services: ServicesDep) -> Response:
    with services.db.tx(ctx.user_id) as conn:
        if ctx.role != "owner":
            raise Forbidden("Bare eier kan avslutte samarbeidet med regnskapskontoret")
        firms.end_client(conn, company_id=ctx.company_id)
    return Response(status_code=204)


@router.get("/companies/{company_id}/subscription")
def get_subscription(ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        return subscription.get(conn, ctx.company_id, ctx.user_id, payments_available=False)


# ---------------------------------------------------------------------------
# Prosjekter og timer
# ---------------------------------------------------------------------------
class ProjectBody(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    customer_id: UUID | None = None
    hourly_rate_ore: int | None = Field(default=None, ge=0, le=100_000_000)
    status: Literal["active", "closed"] = "active"


@router.get("/companies/{company_id}/projects")
def list_projects(ctx: CompanyDep, services: ServicesDep) -> list[dict]:
    with services.db.tx(ctx.user_id) as conn:
        return projects.list_projects(conn, ctx.company_id, ctx.user_id)


@router.post("/companies/{company_id}/projects", status_code=201)
def create_project(body: ProjectBody, ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        return projects.create_project(conn, company_id=ctx.company_id, actor=ctx.user_id, data=body.model_dump())


@router.put("/companies/{company_id}/projects/{project_id}")
def update_project(project_id: UUID, body: ProjectBody, ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        return projects.update_project(conn, company_id=ctx.company_id, actor=ctx.user_id, project_id=project_id,
                                       data=body.model_dump())


@router.get("/companies/{company_id}/projects/{project_id}/report")
def project_report(project_id: UUID, ctx: CompanyDep, services: ServicesDep,
                   date_from: Annotated[date, Query(alias="from")],
                   date_to: Annotated[date, Query(alias="to")]) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        return projects.report(conn, ctx.company_id, ctx.user_id, project_id, date_from, date_to)


class InvoiceHoursBody(BaseModel):
    up_to: date | None = None


@router.post("/companies/{company_id}/projects/{project_id}/invoice-hours", status_code=201)
def invoice_hours(project_id: UUID, body: InvoiceHoursBody, ctx: CompanyDep, services: ServicesDep) -> dict:
    """«Fakturer timer»: lager et fakturautkast som brukeren kontrollerer og utsteder selv."""
    with services.db.tx(ctx.user_id) as conn:
        return projects.invoice_hours(conn, company_id=ctx.company_id, actor=ctx.user_id, project_id=project_id,
                                      up_to=body.up_to)


class TimeBody(BaseModel):
    project_id: UUID
    work_date: date
    minutes: int = Field(ge=1, le=1440)
    description: str | None = Field(default=None, max_length=300)
    billable: bool = True


@router.get("/companies/{company_id}/time-entries")
def list_time(ctx: CompanyDep, services: ServicesDep, project_id: UUID | None = None,
              date_from: Annotated[date | None, Query(alias="from")] = None,
              date_to: Annotated[date | None, Query(alias="to")] = None) -> list[dict]:
    with services.db.tx(ctx.user_id) as conn:
        return projects.list_time(conn, ctx.company_id, ctx.user_id, project_id, date_from, date_to)


@router.post("/companies/{company_id}/time-entries", status_code=201)
def add_time(body: TimeBody, ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        return projects.add_time(conn, company_id=ctx.company_id, actor=ctx.user_id, data=body.model_dump())


@router.put("/companies/{company_id}/time-entries/{entry_id}")
def update_time(entry_id: UUID, body: TimeBody, ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        return projects.update_time(conn, company_id=ctx.company_id, actor=ctx.user_id, entry_id=entry_id,
                                    data=body.model_dump())


@router.delete("/companies/{company_id}/time-entries/{entry_id}", status_code=204)
def delete_time(entry_id: UUID, ctx: CompanyDep, services: ServicesDep) -> Response:
    with services.db.tx(ctx.user_id) as conn:
        projects.delete_time(conn, company_id=ctx.company_id, actor=ctx.user_id, entry_id=entry_id)
    return Response(status_code=204)


@router.get("/companies/{company_id}/invoices/{invoice_id}/ehf")
def invoice_ehf(invoice_id: UUID, ctx: CompanyDep, services: ServicesDep) -> Response:
    """EHF-fil (PEPPOL BIS Billing 3.0) for en utstedt faktura eller kreditnota."""
    with services.db.tx(ctx.user_id) as conn:
        name, xml = ehf.export(conn, ctx.company_id, ctx.user_id, invoice_id)
        audit.record(conn, company_id=ctx.company_id, actor=ctx.user_id, event_type="invoice.ehf_exported",
                     entity_type="invoice", entity_id=invoice_id, payload={"file": name})
    return Response(xml, media_type="application/xml",
                    headers={"content-disposition": f'attachment; filename="{name}"'})


# ---------------------------------------------------------------------------
# Lager
# ---------------------------------------------------------------------------
class StockMovementBody(BaseModel):
    product_id: UUID
    kind: Literal["receipt", "adjustment", "count"]
    movement_date: date
    quantity_milli: int = Field(ge=-10**12, le=10**12)
    unit_cost_ore: int | None = Field(default=None, ge=0, le=10**10)
    note: str | None = Field(default=None, max_length=300)


class InventoryChangeBody(BaseModel):
    as_of: date
    content_hash: str
    confirm: bool = False


@router.get("/companies/{company_id}/inventory")
def get_inventory(ctx: CompanyDep, services: ServicesDep, as_of: date | None = None) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        return inventory.overview(conn, ctx.company_id, ctx.user_id, as_of)


@router.get("/companies/{company_id}/inventory/{product_id}/movements")
def get_stock_movements(product_id: UUID, ctx: CompanyDep, services: ServicesDep) -> list[dict]:
    with services.db.tx(ctx.user_id) as conn:
        return inventory.movements(conn, ctx.company_id, ctx.user_id, product_id)


@router.post("/companies/{company_id}/inventory/movements", status_code=201)
def post_stock_movement(body: StockMovementBody, ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        return inventory.add_movement(conn, company_id=ctx.company_id, actor=ctx.user_id, **body.model_dump())


@router.post("/companies/{company_id}/inventory/change", status_code=201)
def post_inventory_change(body: InventoryChangeBody, ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        return inventory.post_change(conn, ctx.company_id, ctx.user_id, body.as_of, body.content_hash, body.confirm)


# ---------------------------------------------------------------------------
# Årsoppgjør
# ---------------------------------------------------------------------------
class AssetBody(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    account: str = Field(pattern=r"^1[0-2][0-9]{2}$")
    acquired_date: date
    cost_ore: int = Field(gt=0, le=10**11)
    residual_ore: int = Field(default=0, ge=0, le=10**11)
    lifetime_months: int = Field(ge=12, le=600)
    tax_group: Literal["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"] | None = None
    note: str | None = Field(default=None, max_length=300)


class AssetUpdateBody(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    residual_ore: int = Field(default=0, ge=0, le=10**11)
    lifetime_months: int = Field(ge=12, le=600)
    tax_group: Literal["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"] | None = None
    note: str | None = Field(default=None, max_length=300)
    disposed_date: date | None = None


class HashConfirmBody(BaseModel):
    content_hash: str
    confirm: bool = False


class YearCloseBody(BaseModel):
    content_hash: str | None = None
    tax_ore: int | None = Field(default=None, ge=0, le=10**12)
    confirm: bool = False


@router.get("/companies/{company_id}/fixed-assets")
def list_fixed_assets(ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        return yearend.list_assets(conn, ctx.company_id, ctx.user_id)


@router.post("/companies/{company_id}/fixed-assets", status_code=201)
def create_fixed_asset(body: AssetBody, ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        return yearend.create_asset(conn, company_id=ctx.company_id, actor=ctx.user_id, data=body.model_dump())


@router.put("/companies/{company_id}/fixed-assets/{asset_id}")
def update_fixed_asset(asset_id: UUID, body: AssetUpdateBody, ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        return yearend.update_asset(conn, company_id=ctx.company_id, actor=ctx.user_id, asset_id=asset_id,
                                    data=body.model_dump())


@router.get("/companies/{company_id}/year-end/{year}")
def get_year_end(year: int, ctx: CompanyDep, services: ServicesDep, tax_ore: int | None = None) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        return yearend.status(conn, ctx.company_id, ctx.user_id, year, tax_ore)


@router.post("/companies/{company_id}/year-end/{year}/depreciation", status_code=201)
def post_depreciation(year: int, body: HashConfirmBody, ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        return yearend.post_depreciation(conn, ctx.company_id, ctx.user_id, year, body.content_hash, body.confirm)


@router.post("/companies/{company_id}/year-end/{year}/close", status_code=201)
def close_year(year: int, body: YearCloseBody, ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        return yearend.close_year(conn, ctx.company_id, ctx.user_id, year, body.tax_ore, body.content_hash,
                                  body.confirm)


@router.get("/companies/{company_id}/year-end/{year}/specification")
def year_specification(year: int, ctx: CompanyDep, services: ServicesDep, format: str = "json"):
    with services.db.tx(ctx.user_id) as conn:
        if format != "csv":
            return yearend.specification(conn, ctx.company_id, ctx.user_id, year)
        spec = naering.specification(conn, ctx.company_id, ctx.user_id, year)
    lines = ["Del;Post;Postnavn;Beløp post;Konto;Kontonavn;Beløp konto (debet +)"]
    for p in spec["posts"]:
        for a in p["accounts"]:
            lines.append(";".join([p["heading"], p["code"], p["name"], _csv_kr(p["amount_ore"]), a["account"],
                                   a["name"], _csv_kr(a["amount_ore"])]))
    name = f"naeringsspesifikasjon-grunnlag-{year}.csv"
    return Response("\ufeff" + "\n".join(lines) + "\n", media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="{name}"'})


def _csv_kr(ore: int) -> str:
    return f"{ore / 100:.2f}".replace(".", ",")


@router.get("/companies/{company_id}/year-end/{year}/naeringsspesifikasjon")
def year_naeringsspesifikasjon(year: int, ctx: CompanyDep, services: ServicesDep) -> dict:
    with services.db.tx(ctx.user_id) as conn:
        return naering.specification(conn, ctx.company_id, ctx.user_id, year)
