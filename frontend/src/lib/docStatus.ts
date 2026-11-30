// Hvor langt et opplastet bilag har kommet, slik kunden ser det i appen.

export type DocStep = 0 | 1 | 2 | 3 | 4;

/** 0 = på telefonen (venter på nett), 1 = sendt, 2 = lest av KI, 3 = til kontroll, 4 = bokført. */
export function docStep(status: string | null): DocStep {
  switch (status) {
    case null: return 0;
    case "extracted": return 2;
    case "proposed": return 3;
    case "approved":
    case "posted": return 4;
    default: return 1;
  }
}

/** Navnene på stegene. Opplasteren sender til regnskapsføreren, eieren kontrollerer selv. */
export function stepLabels(uploader: boolean): [string, string, string, string] {
  return ["Sendt", "Lest", uploader ? "Hos regnskapsfører" : "Til kontroll", "Bokført"];
}

/** «i dag 09:12», «i går 14:03» eller «28.11. 10:00» i norsk tid. */
export function whenSent(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const fmt = (x: Date, o: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("nb-NO", { timeZone: "Europe/Oslo", ...o }).format(x);
  const day = (x: Date) => fmt(x, { year: "numeric", month: "2-digit", day: "2-digit" });
  const time = fmt(d, { hour: "2-digit", minute: "2-digit" });
  const yesterday = new Date(now.getTime() - 86_400_000);
  if (day(d) === day(now)) return `i dag ${time}`;
  if (day(d) === day(yesterday)) return `i går ${time}`;
  return `${fmt(d, { day: "2-digit", month: "2-digit" })} ${time}`;
}
