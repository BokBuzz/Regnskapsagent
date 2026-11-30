"""Abonnement: prøveperiode og status, uavhengig av betalingsløsning.

Betalingsløsningen (Stripe eller Vipps) kobles på senere og oppdaterer status via webhook."""

from __future__ import annotations

from datetime import UTC, datetime
from uuid import UUID

from ..db import Conn
from ..errors import NotFound
from ..ledger.service import require_role

# Plassholder til eier har bestemt pris.
PLANS = {"standard": {"name": "Bokbuzz Standard", "price_ore_month": None}}


def get(conn: Conn, company_id: UUID, actor: UUID, payments_available: bool) -> dict:
    require_role(conn, company_id, actor, frozenset({"owner", "accountant"}))
    row = conn.execute("select * from bokbuzz.subscriptions where company_id = %s", [company_id]).fetchone()
    if not row:
        raise NotFound("Abonnementet finnes ikke")
    now = datetime.now(UTC)
    days_left = None
    if row["status"] == "trialing" and row["trial_ends_at"]:
        days_left = max(0, (row["trial_ends_at"] - now).days + (1 if (row["trial_ends_at"] - now).seconds else 0))
    trial_over = row["status"] == "trialing" and row["trial_ends_at"] is not None and row["trial_ends_at"] <= now
    return {
        "plan": row["plan"], "plan_name": PLANS.get(row["plan"], {}).get("name", row["plan"]),
        "price_ore_month": PLANS.get(row["plan"], {}).get("price_ore_month"),
        "status": "trial_over" if trial_over else row["status"],
        "trial_ends_at": row["trial_ends_at"], "trial_days_left": days_left,
        "current_period_end": row["current_period_end"], "provider": row["provider"],
        "payments_available": payments_available,
    }
