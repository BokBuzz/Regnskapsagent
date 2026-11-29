// Alle beløp i appen er heltall i øre, som i backend. Ingen flyttall i regnskapet.

export function formatOre(ore: number): string {
  const sign = ore < 0 ? "−" : "";
  const abs = Math.abs(ore);
  const kr = Math.floor(abs / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  const o = (abs % 100).toString().padStart(2, "0");
  return `${sign}${kr},${o}`;
}

/** Tolker "1 234,50", "1234.5", "-12" osv. til øre. Returnerer null hvis ugyldig. */
export function parseKroner(input: string): number | null {
  const s = input.replace(/[\s ]/g, "").replace("−", "-").replace(",", ".");
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) return null;
  const negative = s.startsWith("-");
  const [kr, frac = ""] = s.replace("-", "").split(".");
  const ore = Number(kr) * 100 + Number(frac.padEnd(2, "0"));
  if (!Number.isSafeInteger(ore)) return null;
  return negative ? -ore : ore;
}

/** MVA av nettobeløp i øre, avrundet som i backend (halv øre bort fra null). */
export function vatAmount(netOre: number, rateBp: number): number {
  const rounded = Math.floor((Math.abs(netOre) * rateBp + 5000) / 10000);
  return netOre < 0 ? -rounded : rounded;
}

export function formatDate(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}.${m}.${y}`;
}

/**
 * Tolker norsk dato til ISO (åååå-mm-dd). Godtar «23.11.2026», «23.11.26», «23/11/2026», «231126»
 * og «23112026». Returnerer null for ugyldige datoer (f.eks. 31.02).
 */
export function parseNorwegianDate(input: string): string | null {
  const s = input.trim();
  const sep = s.match(/^(\d{1,2})[.\/\- ](\d{1,2})[.\/\- ](\d{2}|\d{4})$/);
  const compact = s.match(/^(\d{2})(\d{2})(\d{2}|\d{4})$/);
  const hit = sep ?? compact;
  if (!hit) return null;
  const d = Number(hit[1]);
  const m = Number(hit[2]);
  let y = Number(hit[3]);
  if (hit[3].length === 2) y += 2000;
  if (m < 1 || m > 12 || d < 1 || y < 1900 || y > 2200) return null;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  if (d > last) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

const MONTHS_SHORT = ["jan", "feb", "mar", "apr", "mai", "jun", "jul", "aug", "sep", "okt", "nov", "des"];
const MONTHS_LONG = ["januar", "februar", "mars", "april", "mai", "juni", "juli", "august", "september", "oktober",
  "november", "desember"];

export const monthShort = (m: number) => MONTHS_SHORT[m - 1];
export const monthLong = (m: number) => MONTHS_LONG[m - 1];

/** «29. november 2026» */
export function formatDateLong(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return `${d}. ${MONTHS_LONG[m - 1]} ${y}`;
}

/** Antall med inntil tre desimaler («2,5», «1 000», «0,125») til tusendeler. null hvis ugyldig eller 0. */
export function parseQuantity(input: string): number | null {
  const s = input.replace(/[\s\u00a0]/g, "").replace(",", ".");
  if (!/^\d+(\.\d{1,3})?$/.test(s)) return null;
  const [whole, frac = ""] = s.split(".");
  const milli = Number(whole) * 1000 + Number(frac.padEnd(3, "0"));
  return milli > 0 && Number.isSafeInteger(milli) ? milli : null;
}

/** Tusendeler til norsk tekst uten unødvendige desimaler: 2500 → «2,5». */
export function formatQuantity(milli: number): string {
  const sign = milli < 0 ? "−" : "";
  const abs = Math.abs(milli);
  const whole = Math.floor(abs / 1000).toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  const frac = (abs % 1000).toString().padStart(3, "0").replace(/0+$/, "");
  return `${sign}${whole}${frac ? "," + frac : ""}`;
}

/** Nettobeløp for en linje i øre, avrundet som i backend (halv øre bort fra null). */
export function lineNet(quantityMilli: number, unitPriceOre: number): number {
  const product = quantityMilli * unitPriceOre;
  const rounded = Math.floor((Math.abs(product) + 500) / 1000);
  return product < 0 ? -rounded : rounded;
}

/** Dagens dato (lokal tid) som ISO. */
export function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function addDaysIso(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Øre til redigerbar tekst uten tusenskille: 123450 → «1234,50». */
export function oreToInput(ore: number): string {
  return `${Math.trunc(ore / 100)},${String(Math.abs(ore) % 100).padStart(2, "0")}`;
}
