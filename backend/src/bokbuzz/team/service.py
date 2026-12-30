"""Team: medlemmer, roller og invitasjoner.

Roller:
  owner       eier: alt, også team og abonnement
  accountant  regnskapsfører: fører og godkjenner, ser team
  uploader    opplaster: laster opp bilag, ser ikke regnskapet
  reader      leser: ser regnskapet
  auditor     revisor: ser regnskapet og revisjonssporet, med utløpsdato
Invitasjoner deles som engangslenke; bare tokenets hash lagres."""

from __future__ import annotations

import hashlib
import secrets
from datetime import UTC, datetime, timedelta
from uuid import UUID

from .. import audit
from ..db import Conn
from ..errors import Conflict, Forbidden, NotFound, ValidationFailed
from ..ledger.service import lock_books, require_role

OWNER = frozenset({"owner"})
TEAM_VIEW = frozenset({"owner", "accountant"})
INVITABLE = ("owner", "accountant", "uploader", "reader", "auditor")
INVITE_TTL = timedelta(days=7)
AUDITOR_MAX = timedelta(days=366)

ROLE_LABEL = {"owner": "Eier", "accountant": "Regnskapsfører", "uploader": "Opplaster", "reader": "Leser",
              "auditor": "Revisor", "support": "Support"}


# Regnskapskontorets ansatte kan invitere kunden selv (eier, opplaster eller leser) og se teamet.
FIRM_INVITABLE = ("owner", "uploader", "reader")


def _via_firm(conn: Conn, company_id: UUID, user_id: UUID) -> bool:
    row = conn.execute("select via_firm from bokbuzz.company_members where company_id = %s and user_id = %s",
                       [company_id, user_id]).fetchone()
    return bool(row and row["via_firm"])


def _require_team_admin(conn: Conn, company_id: UUID, actor: UUID, role: str | None = None) -> None:
    """Eieren styrer teamet. Kontorets regnskapsfører kan invitere kunden og trekke invitasjoner."""
    actor_role = require_role(conn, company_id, actor, frozenset({"owner", "accountant"}))
    if actor_role == "owner":
        return
    if not _via_firm(conn, company_id, actor) or (role is not None and role not in FIRM_INVITABLE):
        raise Forbidden("Brukeren har ikke rettighet til dette i selskapet")


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _check_access_expiry(role: str, access_expires_at: datetime | None) -> datetime | None:
    if role == "auditor":
        if access_expires_at is None:
            raise ValidationFailed("Revisortilgang må ha en sluttdato", code="auditor_needs_expiry")
        now = datetime.now(UTC)
        if not now < access_expires_at <= now + AUDITOR_MAX:
            raise ValidationFailed("Sluttdatoen må være i fremtiden og innen ett år", code="bad_expiry")
        return access_expires_at
    if access_expires_at is not None:
        raise ValidationFailed("Bare revisortilgang har sluttdato", code="bad_expiry")
    return None


def list_members(conn: Conn, company_id: UUID, actor: UUID, actor_email: str | None) -> list[dict]:
    require_role(conn, company_id, actor, TEAM_VIEW)
    if actor_email:
        conn.execute("update bokbuzz.company_members set email = %s where company_id = %s and user_id = %s"
                     " and email is distinct from %s", [actor_email.lower(), company_id, actor, actor_email.lower()])
    rows = conn.execute(
        "select user_id, role, email, expires_at, created_at, via_firm from bokbuzz.company_members"
        " where company_id = %s order by (role = 'owner') desc, created_at", [company_id]).fetchall()
    return [{**r, "is_me": r["user_id"] == actor} for r in rows]


def ensure_books_access_after_deletion(conn: Conn, actor: UUID) -> None:
    """Sletting skal ikke gjøre innholdet utilgjengelig for alle eiere."""
    memberships = conn.execute(
        "select company_id from bokbuzz.company_members where user_id=%s order by company_id", [actor]
    ).fetchall()
    for membership in memberships:
        lock_books(conn, membership["company_id"])
    # Les på nytt etter eventuell venting på en annen eier. Ventende invitasjoner gir ingen tilgang.
    blocked = conn.execute(
        "select 1 from bokbuzz.company_members m where m.user_id=%s and m.role='owner'"
        " and not exists (select 1 from bokbuzz.company_members r where r.company_id=m.company_id"
        "   and r.role='owner' and r.user_id<>m.user_id and r.expires_at is null and r.via_firm is null)"
        " and (exists (select 1 from bokbuzz.vouchers where company_id=m.company_id)"
        "   or exists (select 1 from bokbuzz.documents where company_id=m.company_id)"
        "   or exists (select 1 from bokbuzz.invoices where company_id=m.company_id)"
        "   or exists (select 1 from bokbuzz.bank_transactions where company_id=m.company_id)"
        "   or exists (select 1 from bokbuzz.employees where company_id=m.company_id)"
        "   or exists (select 1 from bokbuzz.fixed_assets where company_id=m.company_id)) limit 1",
        [actor],
    ).fetchone()
    if blocked:
        raise Conflict("Du er siste eier av et foretak med regnskapsdata. Legg til en ny eier og vent til "
                       "invitasjonen er godtatt, eller kontakt Bokbuzz for arkivering og sletting.",
                       code="last_owner_history")


def update_member(conn: Conn, *, company_id: UUID, actor: UUID, user_id: UUID, role: str,
                  access_expires_at: datetime | None) -> dict:
    lock_books(conn, company_id)
    require_role(conn, company_id, actor, OWNER)
    if role not in INVITABLE:
        raise ValidationFailed("Ukjent rolle", code="bad_role")
    expires = _check_access_expiry(role, access_expires_at)
    old = conn.execute("select role, expires_at from bokbuzz.company_members where company_id = %s and user_id = %s",
                       [company_id, user_id]).fetchone()
    if not old:
        raise NotFound("Medlemmet finnes ikke")
    if _via_firm(conn, company_id, user_id):
        raise Conflict("Tilgangen kommer fra regnskapskontoret og endres der", code="firm_member")
    row = conn.execute(
        "update bokbuzz.company_members set role = %s, expires_at = %s where company_id = %s and user_id = %s"
        " returning user_id, role, email, expires_at, created_at", [role, expires, company_id, user_id]).fetchone()
    audit.record(conn, company_id=company_id, actor=actor, event_type="member.role_changed",
                 entity_type="member", entity_id=user_id,
                 payload={"from": old["role"], "to": role, "expires_at": expires.isoformat() if expires else None})
    return row


def remove_member(conn: Conn, *, company_id: UUID, actor: UUID, user_id: UUID) -> None:
    lock_books(conn, company_id)
    role = require_role(conn, company_id, actor, frozenset({"owner", "accountant", "uploader", "reader", "auditor"}))
    if role != "owner" and user_id != actor:
        raise Forbidden("Bare eier kan fjerne andre")
    row = conn.execute("select role from bokbuzz.company_members where company_id = %s and user_id = %s",
                       [company_id, user_id]).fetchone()
    if not row:
        raise NotFound("Medlemmet finnes ikke")
    if _via_firm(conn, company_id, user_id):
        raise Conflict("Tilgangen kommer fra regnskapskontoret. Avslutt samarbeidet med kontoret i stedet",
                       code="firm_member")
    # Revisjonssporet skrives først: etter slettingen ser ikke et medlem som går ut selskapet lenger.
    audit.record(conn, company_id=company_id, actor=actor,
                 event_type="member.left" if user_id == actor else "member.removed",
                 entity_type="member", entity_id=user_id, payload={"role": row["role"]})
    conn.execute("delete from bokbuzz.company_members where company_id = %s and user_id = %s",
                 [company_id, user_id])


def invite(conn: Conn, *, company_id: UUID, actor: UUID, email: str, role: str,
           access_expires_at: datetime | None) -> dict:
    _require_team_admin(conn, company_id, actor, role)
    email = email.strip().lower()
    if role not in INVITABLE:
        raise ValidationFailed("Ukjent rolle", code="bad_role")
    expires = _check_access_expiry(role, access_expires_at)
    if conn.execute("select 1 from bokbuzz.company_members where company_id = %s and lower(email) = %s",
                    [company_id, email]).fetchone():
        raise Conflict("Personen er allerede medlem", code="already_member")
    # En ny invitasjon til samme adresse erstatter den gamle.
    conn.execute("update bokbuzz.invitations set revoked_at = now() where company_id = %s and email = %s"
                 " and accepted_at is null and revoked_at is null", [company_id, email])
    token = secrets.token_urlsafe(32)
    row = conn.execute(
        "insert into bokbuzz.invitations (company_id, email, role, access_expires_at, token_hash, invited_by,"
        " expires_at) values (%s, %s, %s, %s, %s, %s, %s)"
        " returning id, email, role, access_expires_at, created_at, expires_at",
        [company_id, email, role, expires, token_hash(token), actor, datetime.now(UTC) + INVITE_TTL]).fetchone()
    audit.record(conn, company_id=company_id, actor=actor, event_type="member.invited",
                 entity_type="invitation", entity_id=row["id"],
                 payload={"role": role, "access_expires_at": expires.isoformat() if expires else None})
    return {**row, "token": token}


def list_invitations(conn: Conn, company_id: UUID, actor: UUID) -> list[dict]:
    require_role(conn, company_id, actor, TEAM_VIEW)
    return conn.execute(
        "select id, email, role, access_expires_at, created_at, expires_at from bokbuzz.invitations"
        " where company_id = %s and accepted_at is null and revoked_at is null and expires_at > now()"
        " order by created_at desc", [company_id]).fetchall()


def revoke(conn: Conn, *, company_id: UUID, actor: UUID, invitation_id: UUID) -> None:
    _require_team_admin(conn, company_id, actor)
    row = conn.execute("update bokbuzz.invitations set revoked_at = now() where company_id = %s and id = %s"
                       " and accepted_at is null and revoked_at is null returning id",
                       [company_id, invitation_id]).fetchone()
    if not row:
        raise NotFound("Invitasjonen finnes ikke eller er allerede brukt")
    audit.record(conn, company_id=company_id, actor=actor, event_type="member.invitation_revoked",
                 entity_type="invitation", entity_id=invitation_id, payload={})


def preview(conn: Conn, token: str) -> dict:
    row = conn.execute("select * from bokbuzz.invitation_preview(%s)", [token_hash(token)]).fetchone()
    if not row:
        raise NotFound("Invitasjonen finnes ikke")
    return dict(row)


def accept(conn: Conn, *, token: str, email: str | None) -> UUID:
    if not email:
        raise ValidationFailed("Innloggingen mangler e-postadresse", code="email_required")
    return conn.execute("select bokbuzz.accept_invitation(%s, %s) as id", [token_hash(token), email]).fetchone()["id"]
