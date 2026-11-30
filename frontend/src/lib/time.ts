/** Minutter som timer med norsk desimalkomma: 90 → «1,5 t», 20 → «0,33 t». */
export function formatHours(minutes: number): string {
  const h = Math.round((minutes / 60) * 100) / 100;
  return `${h.toLocaleString("nb-NO", { maximumFractionDigits: 2 })} t`;
}

/**
 * Tolker timer slik folk skriver dem: «1,5», «1.5», «1:30», «90m», «2t». Gir minutter,
 * eller null hvis det ikke er et gyldig antall mellom 1 minutt og 24 timer.
 */
export function parseHours(input: string): number | null {
  const s = input.trim().toLowerCase().replace(/\s+/g, "");
  if (!s) return null;
  let minutes: number | null = null;
  let m: RegExpMatchArray | null;
  if ((m = s.match(/^(\d{1,2}):([0-5]\d)$/))) minutes = Number(m[1]) * 60 + Number(m[2]);
  else if ((m = s.match(/^(\d{1,4})m(in)?$/))) minutes = Number(m[1]);
  else if ((m = s.match(/^(\d{1,2}(?:[.,]\d{1,2})?)t?$/))) minutes = Math.round(Number(m[1].replace(",", ".")) * 60);
  if (minutes === null || minutes < 1 || minutes > 1440) return null;
  return minutes;
}
