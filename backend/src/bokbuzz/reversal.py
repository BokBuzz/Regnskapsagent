"""Reversering av et bilag, sett fra brukeren.

Hovedboken (ledger.reverse_voucher) kjenner bare bilag. Noen bilag eies av en annen del av
programmet, og den må få det med seg når bilaget reverseres:

* Faktura og kreditnota kan ikke reverseres direkte. De rettes med kreditnota eller ny faktura,
  ellers kunne salget blitt trukket tilbake to ganger.
* Lønn: kjøringen merkes som reversert, så måneden kan kjøres på nytt.
* Innbetalinger og MVA-oppgjør regnes ut fra bilag som ikke er reversert, og trenger ingenting her.

Alle reverseringer fra API-et skal gå hit, ikke rett til hovedboken."""

from __future__ import annotations

from datetime import date
from uuid import UUID

from .db import Conn
from .errors import Conflict
from .ledger import service as ledger
from .ledger.models import PostedVoucher
from .payroll import service as payroll


def source(conn: Conn, company_id: UUID, voucher_id: UUID) -> dict | None:
    """Fakturaen eller kreditnotaen bilaget hører til, om noen."""
    return conn.execute(
        "select kind, id, number from bokbuzz.invoices where company_id = %s and voucher_id = %s",
        [company_id, voucher_id]).fetchone()


def reverse(conn: Conn, *, company_id: UUID, actor: UUID, voucher_id: UUID, reason: str,
            voucher_date: date) -> PostedVoucher:
    ledger.require_role(conn, company_id, actor, ledger.POSTING_ROLES)
    owner = source(conn, company_id, voucher_id)
    if owner and owner["kind"] == "invoice":
        raise Conflict(f"Bilaget hører til faktura {owner['number']}. Bruk «Krediter» på fakturaen i stedet.",
                       code="invoice_voucher")
    if owner:
        raise Conflict(f"Bilaget hører til kreditnota {owner['number']}, som ikke kan reverseres. "
                       "Lag en ny faktura om krediteringen var feil.", code="invoice_voucher")
    # En innbetaling som reverseres må ikke kunne avstemmes samtidig i en annen økt.
    conn.execute(
        "select i.id from bokbuzz.invoices i join bokbuzz.invoice_payments p on p.invoice_id = i.id"
        " where p.company_id = %s and p.voucher_id = %s for update of i", [company_id, voucher_id])
    ledger.lock_books(conn, company_id)
    if conn.execute(
        "select 1 from bokbuzz.bank_matches where company_id = %s and voucher_id = %s"
        " and status in ('suggested', 'confirmed')", [company_id, voucher_id]).fetchone():
        raise Conflict("Bilaget har en bankkobling. Avvis ubehandlede koblinger i Bank. "
                       "En bekreftet kobling må avklares før retting.", code="bank_linked")
    if conn.execute(
        "select 1 from bokbuzz.asset_depreciations where company_id = %s and voucher_id = %s",
        [company_id, voucher_id]).fetchone():
        raise Conflict("Bilaget gjelder avskrivning. Kontroller driftsmiddelet før retting.",
                       code="depreciation_voucher")
    posted = ledger.reverse_voucher(conn, company_id=company_id, actor=actor, voucher_id=voucher_id,
                                    reason=reason, voucher_date=voucher_date)
    payroll.mark_reversed(conn, company_id=company_id, actor=actor, voucher_id=voucher_id, reversal_id=posted.id)
    return posted
