import type { Account, Customer, CustomerInput, Entity, InvoiceStatus, Unit } from "./api";
import type { Tone } from "../components/ui";

export const INVOICE_STATUS: Record<InvoiceStatus, { label: string; tone: Tone; outline?: boolean }> = {
  draft: { label: "Utkast", tone: "neutral" },
  unpaid: { label: "Ubetalt", tone: "info" },
  overdue: { label: "Forfalt", tone: "danger" },
  partly_paid: { label: "Delbetalt", tone: "warn" },
  paid: { label: "Betalt", tone: "ok" },
  credited: { label: "Kreditert", tone: "neutral", outline: true },
  credit_note: { label: "Kreditnota", tone: "neutral" },
};

export const UNITS: { value: Unit; label: string }[] = [
  { value: "stk", label: "stk" }, { value: "time", label: "timer" }, { value: "dag", label: "dager" },
  { value: "mnd", label: "mnd" }, { value: "km", label: "km" }, { value: "kg", label: "kg" },
  { value: "m", label: "meter" }, { value: "l", label: "liter" },
];

/** MVA-satser for salg, slik kunden kjenner dem. */
export const SALES_VAT: { code: string; label: string; short: string }[] = [
  { code: "3", label: "25 % (vanlig sats)", short: "25 %" },
  { code: "31", label: "15 % (mat og drikke)", short: "15 %" },
  { code: "33", label: "12 % (persontransport, overnatting, kino)", short: "12 %" },
  { code: "5", label: "0 % (fritatt, f.eks. eksport)", short: "0 %" },
  { code: "6", label: "Utenfor MVA-loven", short: "Utenfor" },
];

export function vatShort(code: string | null): string {
  return code === null ? "Ingen" : SALES_VAT.find((v) => v.code === code)?.short ?? code;
}

/** Salgskonto som passer MVA-koden, samme regel som backend. */
export function defaultIncomeAccount(accounts: Account[], vatCode: string | null): string {
  if (vatCode === null) return "3000";
  const hit = accounts.find((a) => a.default_vat_code === vatCode && a.number >= "3000" && a.number < "3600");
  return hit?.number ?? "3000";
}

/** Brønnøysund gir adressen som «gate, postnummer, poststed». */
export function customerFromEntity(e: Entity): CustomerInput {
  const parts = (e.address ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  let postcode: string | null = null;
  let city: string | null = null;
  if (parts.length >= 2 && /^\d{4}$/.test(parts[parts.length - 2])) {
    city = parts.pop() ?? null;
    postcode = parts.pop() ?? null;
  }
  return { name: e.name, orgnr: e.orgnr, email: null, address_line: parts.join(", ") || null, postcode, city };
}

export function emptyCustomer(): CustomerInput {
  return { name: "", orgnr: null, email: null, address_line: null, postcode: null, city: null };
}

export function customerInput(c: Customer): CustomerInput {
  return { name: c.name, orgnr: c.orgnr, email: c.email, address_line: c.address_line, postcode: c.postcode, city: c.city };
}

/** Kontonummer 1234.56.78901 */
export function formatBankAccount(n: string | undefined | null): string {
  if (!n || n.length !== 11) return n ?? "";
  return `${n.slice(0, 4)}.${n.slice(4, 6)}.${n.slice(6)}`;
}

/** KID i grupper på fire for lesbarhet. */
export function formatKid(kid: string | null | undefined): string {
  return (kid ?? "").replace(/(\d{4})(?=\d)/g, "$1 ");
}

export function formatOrgnr(n: string | null | undefined): string {
  return n && n.length === 9 ? `${n.slice(0, 3)} ${n.slice(3, 6)} ${n.slice(6)}` : n ?? "";
}
