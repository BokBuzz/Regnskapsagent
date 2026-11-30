"""EHF-faktura (PEPPOL BIS Billing 3.0, UBL 2.1) for utstedte fakturaer og kreditnotaer.

Filen bygges fra det som ble fastsatt ved utstedelse (selger- og kundeopplysninger, linjer og beløp),
så den viser nøyaktig det som er bokført. Sending via aksesspunkt kommer senere (eiers valg 30.11.2026).

VERIFISER: kjør filene gjennom den offisielle EHF/PEPPOL-validatoren før første sending."""

from __future__ import annotations

from decimal import Decimal
from uuid import UUID

from lxml import etree

from ..db import Conn
from ..errors import Conflict, ValidationFailed
from ..ledger.service import require_role
from . import service as invoicing

CUSTOMIZATION = "urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0"
PROFILE = "urn:fdc:peppol.eu:2017:poacc:billing:01:1.0"
NS_INVOICE = "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
NS_CREDIT = "urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2"
CAC = "urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
CBC = "urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"
ORGNR_SCHEME = "0192"  # Enhetsregisteret

UNIT_CODES = {"stk": "C62", "time": "HUR", "km": "KMT", "dag": "DAY", "mnd": "MON", "kg": "KGM", "m": "MTR",
              "l": "LTR"}
# Bokbuzz' salgskoder til EN 16931-kategori.
VAT_CATEGORY = {"3": "S", "31": "S", "33": "S", "5": "Z", "6": "E"}
EXEMPTION_REASON = {"6": "Unntatt fra merverdiavgift"}


def _money(ore: int) -> str:
    return f"{Decimal(ore) / 100:.2f}"


def _qty(milli: int) -> str:
    return f"{Decimal(milli) / 1000:f}".rstrip("0").rstrip(".") if milli % 1000 else str(milli // 1000)


def _percent(rate_bp: int) -> str:
    return f"{Decimal(rate_bp) / 100:f}".rstrip("0").rstrip(".") if rate_bp % 100 else str(rate_bp // 100)


class _B:
    def __init__(self, root):
        self.root = root

    def cbc(self, parent, tag, text, **attrs):
        el = etree.SubElement(parent, f"{{{CBC}}}{tag}", **attrs)
        el.text = str(text)
        return el

    def cac(self, parent, tag):
        return etree.SubElement(parent, f"{{{CAC}}}{tag}")


def _category(vat_code: str | None, vat_registered: bool) -> str:
    if not vat_registered or vat_code is None:
        return "O"
    return VAT_CATEGORY.get(vat_code, "S")


def _party(b: _B, parent, tag: str, p: dict, *, seller: bool, org_form: str | None) -> None:
    party = b.cac(b.cac(parent, tag), "Party")
    b.cbc(party, "EndpointID", p["orgnr"], schemeID=ORGNR_SCHEME)
    b.cbc(b.cac(party, "PartyName"), "Name", p["name"])
    addr = b.cac(party, "PostalAddress")
    if p.get("address_line"):
        b.cbc(addr, "StreetName", p["address_line"])
    if p.get("city"):
        b.cbc(addr, "CityName", p["city"])
    if p.get("postcode"):
        b.cbc(addr, "PostalZone", p["postcode"])
    b.cbc(b.cac(addr, "Country"), "IdentificationCode", "NO")
    if seller and p.get("vat_registered"):
        ts = b.cac(party, "PartyTaxScheme")
        b.cbc(ts, "CompanyID", f"NO{p['orgnr']}MVA")
        b.cbc(b.cac(ts, "TaxScheme"), "ID", "VAT")
    if seller and org_form == "AS":
        ts = b.cac(party, "PartyTaxScheme")
        b.cbc(ts, "CompanyID", "Foretaksregisteret")
        b.cbc(b.cac(ts, "TaxScheme"), "ID", "TAX")
    le = b.cac(party, "PartyLegalEntity")
    b.cbc(le, "RegistrationName", p["name"])
    b.cbc(le, "CompanyID", p["orgnr"], schemeID=ORGNR_SCHEME)
    if seller and (p.get("email") or p.get("phone")):
        c = b.cac(party, "Contact")
        if p.get("phone"):
            b.cbc(c, "Telephone", p["phone"])
        if p.get("email"):
            b.cbc(c, "ElectronicMail", p["email"])


def _tax_category(b: _B, parent, tag: str, category: str, rate_bp: int, vat_code: str | None) -> None:
    tc = b.cac(parent, tag)
    b.cbc(tc, "ID", category)
    if category != "O":
        b.cbc(tc, "Percent", _percent(rate_bp))
    if tag == "TaxCategory" and category in ("E", "O"):
        reason = EXEMPTION_REASON.get(vat_code or "", "Ikke merverdiavgiftspliktig")
        b.cbc(tc, "TaxExemptionReason", reason)
    b.cbc(b.cac(tc, "TaxScheme"), "ID", "VAT")


def build(s: dict) -> bytes:
    """Lager EHF-XML fra fakturaoppsummeringen (``service.summary``) for en utstedt faktura."""
    inv, seller, customer = s["invoice"], s["seller"], s["customer"]
    credit = inv["kind"] == "credit_note"
    sign = -1 if credit else 1
    vat_registered = bool(seller.get("vat_registered"))
    root = etree.Element(f"{{{NS_CREDIT if credit else NS_INVOICE}}}{'CreditNote' if credit else 'Invoice'}",
                         nsmap={None: NS_CREDIT if credit else NS_INVOICE, "cac": CAC, "cbc": CBC})
    b = _B(root)
    b.cbc(root, "CustomizationID", CUSTOMIZATION)
    b.cbc(root, "ProfileID", PROFILE)
    b.cbc(root, "ID", inv["number"])
    b.cbc(root, "IssueDate", inv["issue_date"].isoformat())
    if not credit:
        b.cbc(root, "DueDate", inv["due_date"].isoformat())
    b.cbc(root, "CreditNoteTypeCode" if credit else "InvoiceTypeCode", "381" if credit else "380")
    note = inv.get("credit_reason") if credit else inv.get("note")
    if note:
        b.cbc(root, "Note", note)
    b.cbc(root, "DocumentCurrencyCode", "NOK")
    b.cbc(root, "BuyerReference", inv.get("their_reference") or customer.get("name"))
    if credit and s.get("credits"):
        ref = b.cac(b.cac(root, "BillingReference"), "InvoiceDocumentReference")
        b.cbc(ref, "ID", s["credits"]["number"])
    _party(b, root, "AccountingSupplierParty", seller, seller=True, org_form=seller.get("org_form"))
    _party(b, root, "AccountingCustomerParty", customer, seller=False, org_form=None)
    if not credit:
        pm = b.cac(root, "PaymentMeans")
        b.cbc(pm, "PaymentMeansCode", "30")
        if inv.get("kid"):
            b.cbc(pm, "PaymentID", inv["kid"])
        b.cbc(b.cac(pm, "PayeeFinancialAccount"), "ID", seller["bank_account"])

    totals = s["totals"]
    tt = b.cac(root, "TaxTotal")
    b.cbc(tt, "TaxAmount", _money(sign * totals["vat_ore"]), currencyID="NOK")
    for g in totals["vat_by_rate"]:
        sub = b.cac(tt, "TaxSubtotal")
        b.cbc(sub, "TaxableAmount", _money(sign * g["base_ore"]), currencyID="NOK")
        b.cbc(sub, "TaxAmount", _money(sign * g["vat_ore"]), currencyID="NOK")
        _tax_category(b, sub, "TaxCategory", _category(g["vat_code"], vat_registered), g["rate_bp"], g["vat_code"])

    lmt = b.cac(root, "LegalMonetaryTotal")
    b.cbc(lmt, "LineExtensionAmount", _money(sign * totals["net_ore"]), currencyID="NOK")
    b.cbc(lmt, "TaxExclusiveAmount", _money(sign * totals["net_ore"]), currencyID="NOK")
    b.cbc(lmt, "TaxInclusiveAmount", _money(sign * totals["gross_ore"]), currencyID="NOK")
    b.cbc(lmt, "PayableAmount", _money(sign * totals["gross_ore"]), currencyID="NOK")

    for ln in s["lines"]:
        el = b.cac(root, "CreditNoteLine" if credit else "InvoiceLine")
        b.cbc(el, "ID", ln["line_no"])
        b.cbc(el, "CreditedQuantity" if credit else "InvoicedQuantity", _qty(sign * ln["quantity_milli"]),
              unitCode=UNIT_CODES.get(ln["unit"], "C62"))
        b.cbc(el, "LineExtensionAmount", _money(sign * ln["net_ore"]), currencyID="NOK")
        item = b.cac(el, "Item")
        b.cbc(item, "Name", ln["description"][:100])
        _tax_category(b, item, "ClassifiedTaxCategory", _category(ln["vat_code"], vat_registered),
                      ln["vat_rate_bp"], ln["vat_code"])
        b.cbc(b.cac(el, "Price"), "PriceAmount", _money(ln["unit_price_ore"]), currencyID="NOK")
    return etree.tostring(root, xml_declaration=True, encoding="UTF-8", pretty_print=True)


def export(conn: Conn, company_id: UUID, actor: UUID, invoice_id: UUID) -> tuple[str, bytes]:
    require_role(conn, company_id, actor, invoicing.READ_ROLES)
    s = invoicing.summary(conn, company_id, invoice_id)
    inv = s["invoice"]
    if inv["status"] != "issued":
        raise Conflict("Bare utstedte fakturaer kan lastes ned som EHF", code="not_issued")
    if not s["customer"].get("orgnr"):
        raise ValidationFailed("EHF krever at kunden har organisasjonsnummer", code="ehf_needs_orgnr")
    kind = "kreditnota" if inv["kind"] == "credit_note" else "faktura"
    return f"ehf-{kind}-{inv['number']}.xml", build(s)
