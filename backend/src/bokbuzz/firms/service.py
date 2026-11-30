"""Regnskapskontor: ansatte, kunder og invitasjoner.

Alle ansatte i et kontor får rollen regnskapsfører i alle kontorets kunder. Tilgangen lagres som vanlige
medlemskap merket med kontoret, og legges til og fjernes bare av databasefunksjonene i migrasjon 0013.
Kontoret opprettes av Bokbuzz (se bokbuzz.admin), som gir en admin-invitasjon."""

from __future__ import annotations

import secrets
from datetime import UTC, datetime, timedelta
from uuid import UUID

from ..db import Conn
from ..errors import Conflict, Forbidden, NotFound, ValidationFailed
from ..team.service import token_hash

INVITE_TTL = timedelta(days=7)
ROLES = ("admin", "staff")


def firm_role(conn: Conn, firm_id: UUID, user_id: UUID) -> str | None:
    row = conn.execute("select role from bokbuzz.firm_members where firm_id = %s and user_id = %s",
                       [firm_id, user_id]).fetchone()
    return row["role"] if row else None


def _require(conn: Conn, firm_id: UUID, user_id: UUID, *, admin: bool = False) -> str:
    role = firm_role(conn, firm_id, user_id)
    if role is None:
        raise NotFound("Kontoret finnes ikke")
    if admin and role != "admin":
        raise Forbidden("Bare kontorets admin kan gjøre dette")
    return role


def my_firms(conn: Conn, user_id: UUID) -> list[dict]:
    return conn.execute(
        "select f.id, f.name, f.orgnr, m.role,"
        " (select count(*) from bokbuzz.firm_clients c where c.firm_id = f.id) as clients"
        " from bokbuzz.firms f join bokbuzz.firm_members m on m.firm_id = f.id and m.user_id = %s"
        " order by f.name", [user_id]).fetchall()


def get_firm(conn: Conn, firm_id: UUID, user_id: UUID) -> dict:
    role = _require(conn, firm_id, user_id)
    row = conn.execute("select id, name, orgnr from bokbuzz.firms where id = %s", [firm_id]).fetchone()
    return {**row, "role": role}


def clients(conn: Conn, firm_id: UUID, user_id: UUID) -> list[dict]:
    """Kundelisten med det regnskapsføreren må gjøre: bilag til kontroll og nye opplastinger."""
    _require(conn, firm_id, user_id)
    return conn.execute(
        "select co.id, co.name, co.orgnr, co.org_form, co.vat_registered, fc.created_at as client_since,"
        " (select count(*) from bokbuzz.proposals p where p.company_id = co.id"
        "   and p.status in ('pending', 'needs_manual')) as to_review,"
        " (select count(*) from bokbuzz.documents d where d.company_id = co.id"
        "   and d.created_at > now() - interval '7 days') as uploads_7d,"
        " (select max(d.created_at) from bokbuzz.documents d where d.company_id = co.id) as last_upload_at,"
        " exists (select 1 from bokbuzz.company_members m where m.company_id = co.id and m.via_firm is null"
        "   and (m.expires_at is null or m.expires_at > now())) as has_customer,"
        " (select count(*) from bokbuzz.invitations i where i.company_id = co.id and i.accepted_at is null"
        "   and i.revoked_at is null and i.expires_at > now()) as open_invitations"
        " from bokbuzz.firm_clients fc join bokbuzz.companies co on co.id = fc.company_id"
        " where fc.firm_id = %s order by co.name", [firm_id]).fetchall()


def create_client(conn: Conn, *, firm_id: UUID, actor: UUID, orgnr: str, name: str, org_form: str,
                  modules: list[str], vat_registered: bool) -> dict:
    _require(conn, firm_id, actor)
    cid = conn.execute("select bokbuzz.create_client_company(%s, %s, %s, %s, %s, %s) as id",
                       [firm_id, orgnr, name, org_form, sorted(set(modules)), vat_registered]).fetchone()["id"]
    return conn.execute("select * from bokbuzz.companies where id = %s", [cid]).fetchone()


def members(conn: Conn, firm_id: UUID, user_id: UUID, user_email: str | None) -> list[dict]:
    _require(conn, firm_id, user_id)
    if user_email:
        conn.execute("update bokbuzz.firm_members set email = %s where firm_id = %s and user_id = %s"
                     " and email is distinct from %s", [user_email.lower(), firm_id, user_id, user_email.lower()])
    rows = conn.execute("select user_id, role, email, created_at from bokbuzz.firm_members where firm_id = %s"
                        " order by (role = 'admin') desc, created_at", [firm_id]).fetchall()
    return [{**r, "is_me": r["user_id"] == user_id} for r in rows]


def set_member_role(conn: Conn, *, firm_id: UUID, actor: UUID, user_id: UUID, role: str) -> dict:
    _require(conn, firm_id, actor, admin=True)
    if role not in ROLES:
        raise ValidationFailed("Ukjent rolle", code="bad_role")
    if role != "admin" and not conn.execute(
            "select 1 from bokbuzz.firm_members where firm_id = %s and role = 'admin' and user_id <> %s",
            [firm_id, user_id]).fetchone():
        raise Conflict("Kontoret må ha minst én admin", code="last_admin")
    row = conn.execute("update bokbuzz.firm_members set role = %s where firm_id = %s and user_id = %s"
                       " returning user_id, role, email, created_at", [role, firm_id, user_id]).fetchone()
    if not row:
        raise NotFound("Den ansatte finnes ikke")
    return row


def remove_member(conn: Conn, *, firm_id: UUID, actor: UUID, user_id: UUID) -> None:
    role = _require(conn, firm_id, actor)
    if role != "admin" and user_id != actor:
        raise Forbidden("Bare kontorets admin kan fjerne andre")
    conn.execute("select bokbuzz.remove_firm_member(%s, %s)", [firm_id, user_id])


def invite(conn: Conn, *, firm_id: UUID, actor: UUID, email: str, role: str) -> dict:
    _require(conn, firm_id, actor, admin=True)
    email = email.strip().lower()
    if role not in ROLES:
        raise ValidationFailed("Ukjent rolle", code="bad_role")
    if conn.execute("select 1 from bokbuzz.firm_members where firm_id = %s and lower(email) = %s",
                    [firm_id, email]).fetchone():
        raise Conflict("Personen er allerede ansatt i kontoret", code="already_member")
    conn.execute("update bokbuzz.firm_invitations set revoked_at = now() where firm_id = %s and email = %s"
                 " and accepted_at is null and revoked_at is null", [firm_id, email])
    token = secrets.token_urlsafe(32)
    row = conn.execute(
        "insert into bokbuzz.firm_invitations (firm_id, email, role, token_hash, invited_by, expires_at)"
        " values (%s, %s, %s, %s, %s, %s) returning id, email, role, created_at, expires_at",
        [firm_id, email, role, token_hash(token), actor, datetime.now(UTC) + INVITE_TTL]).fetchone()
    return {**row, "token": token}


def invitations(conn: Conn, firm_id: UUID, actor: UUID) -> list[dict]:
    _require(conn, firm_id, actor)
    return conn.execute(
        "select id, email, role, created_at, expires_at from bokbuzz.firm_invitations where firm_id = %s"
        " and accepted_at is null and revoked_at is null and expires_at > now() order by created_at desc",
        [firm_id]).fetchall()


def revoke(conn: Conn, *, firm_id: UUID, actor: UUID, invitation_id: UUID) -> None:
    _require(conn, firm_id, actor, admin=True)
    if not conn.execute("update bokbuzz.firm_invitations set revoked_at = now() where firm_id = %s and id = %s"
                        " and accepted_at is null and revoked_at is null returning id",
                        [firm_id, invitation_id]).fetchone():
        raise NotFound("Invitasjonen finnes ikke eller er allerede brukt")


def preview(conn: Conn, token: str) -> dict:
    row = conn.execute("select * from bokbuzz.firm_invitation_preview(%s)", [token_hash(token)]).fetchone()
    if not row:
        raise NotFound("Invitasjonen finnes ikke")
    return dict(row)


def accept(conn: Conn, *, token: str, email: str | None) -> UUID:
    if not email:
        raise ValidationFailed("Innloggingen mangler e-postadresse", code="email_required")
    return conn.execute("select bokbuzz.accept_firm_invitation(%s, %s) as id",
                        [token_hash(token), email]).fetchone()["id"]


def company_firm(conn: Conn, company_id: UUID) -> dict | None:
    return conn.execute(
        "select f.id, f.name, f.orgnr, fc.created_at as since from bokbuzz.firm_clients fc"
        " join bokbuzz.firms f on f.id = fc.firm_id where fc.company_id = %s", [company_id]).fetchone()


def end_client(conn: Conn, *, company_id: UUID) -> None:
    conn.execute("select bokbuzz.end_firm_client(%s)", [company_id])


def create_firm(conn: Conn, *, name: str, orgnr: str | None, admin_email: str) -> tuple[UUID, str]:
    """Bare for Bokbuzz-admin (databaseeier). Gir kontorets id og admin-invitasjonens engangstoken."""
    token = secrets.token_urlsafe(32)
    fid = conn.execute("select bokbuzz.admin_create_firm(%s, %s, %s, %s) as id",
                       [name, orgnr or "", admin_email, token_hash(token)]).fetchone()["id"]
    return fid, token
