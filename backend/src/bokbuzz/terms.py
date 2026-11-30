"""Vilkår og databehandleravtale: gjeldende versjon og lagring av hvem som godtok hva.

Teksten ligger i appen (frontend/src/pages/LegalPage.tsx). Når teksten endres, økes versjonen her og der,
og nye selskaper og kontorer må godta den nye versjonen."""

from __future__ import annotations

from uuid import UUID

from .db import Conn
from .errors import ValidationFailed

VERSION = "2026-12-01"


def require_current(version: str | None) -> None:
    if version != VERSION:
        raise ValidationFailed("Du må godta gjeldende vilkår og databehandleravtale", code="terms_required")


def record(conn: Conn, *, user_id: UUID, email: str | None, documents: tuple[str, ...],
           company_id: UUID | None = None, firm_id: UUID | None = None) -> None:
    for doc in documents:
        conn.execute(
            "insert into bokbuzz.terms_acceptances (user_id, email, document, version, company_id, firm_id)"
            " values (%s, %s, %s, %s, %s, %s)",
            [user_id, email.lower() if email else None, doc, VERSION, company_id, firm_id])


def for_company(conn: Conn, company_id: UUID) -> list[dict]:
    return conn.execute(
        "select document, version, email, accepted_at, firm_id from bokbuzz.terms_acceptances"
        " where company_id = %s order by accepted_at", [company_id]).fetchall()
