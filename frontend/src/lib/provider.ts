/**
 * Hvem som leverer Bokbuzz. Brukes i vilkår, databehandleravtale, personvernerklæring og støttesiden,
 * og må stemme med det som står i App Store Connect og Google Play Console (utgiver og «trader»-opplysninger).
 *
 * Bokbuzz publiseres foreløpig av en privatperson (Apple «Individual», Google «Personal»). Når det finnes et
 * selskap, endres kind til "as" eller "enk", orgNr fylles ut, og TERMS_VERSION i LegalPage.tsx og
 * VERSION i backend/src/bokbuzz/terms.py økes.
 *
 * Felter i [hakeparentes] fylles ut av eier før innsending. Se docs/APPBUTIKK.md.
 */
export const PROVIDER = {
  kind: "privatperson" as "privatperson" | "enk" | "as",
  /** Fullt juridisk navn, slik det står i Apple- og Google-kontoen. Vises som utvikler/selger i butikkene. */
  legalName: "Merhawi Okbay",
  orgNr: null as string | null,
  /** Adressen som oppgis som «trader»-adresse i EU. Kan være en postboks med dokumentasjon. */
  address: "Nordre Hallset veg 53, Trondheim",
  supportEmail: "kundeservice@bokbuzz.no",
  privacyEmail: "kundeservice@bokbuzz.no",
  phone: "+47 459 28 588",
};

/** «levert av Ola Nordmann, adresse» eller «levert av Bokbuzz AS, org.nr. …, adresse». */
export function providerLine(): string {
  const p = PROVIDER;
  if (p.kind === "privatperson") return `${p.legalName}, ${p.address} (privatperson)`;
  return `${p.legalName}, org.nr. ${p.orgNr ?? "…"}, ${p.address}`;
}
