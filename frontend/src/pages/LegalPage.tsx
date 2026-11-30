import { Link } from "react-router-dom";
import { Logo, Notice } from "../components/ui";

/** Versjonen må være lik backend (bokbuzz/terms.py). Økes når teksten endres. */
export const TERMS_VERSION = "2026-11-30";

interface Section { h: string; p: string[] }

// UTKAST: tekstene må gjennomgås av jurist før de brukes overfor betalende kunder.
// Felter i [hakeparentes] fylles ut av Bokbuzz.
const TERMS: Section[] = [
  { h: "1. Avtalen", p: [
    "Disse vilkårene gjelder bruk av Bokbuzz, en nettbasert regnskapsprogramvare levert av [Bokbuzz AS, org.nr. …] («Bokbuzz»). Vilkårene gjelder mellom Bokbuzz og virksomheten som registrerer seg («kunden»). For regnskapskontor gjelder vilkårene mellom Bokbuzz og kontoret.",
    "Ved å krysse av ved registrering bekrefter du at du har fullmakt til å inngå avtalen på vegne av virksomheten.",
  ] },
  { h: "2. Hva Bokbuzz gjør", p: [
    "Bokbuzz foreslår kontering av bilag, blant annet ved hjelp av kunstig intelligens. Kunden, eller kundens regnskapsfører, kontrollerer og godkjenner hvert bilag før det bokføres. Bokbuzz fører ikke regnskapet for kunden og gir ikke regnskaps- eller skatteråd.",
    "Kunden er selv ansvarlig for at regnskapet, MVA-meldingen, lønnsrapporteringen og årsoppgjøret er riktige og leveres i tide.",
  ] },
  { h: "3. Oppbevaring og eksport", p: [
    "Bokførte bilag og regnskapsdata kan ikke slettes eller endres, bare korrigeres med nye bilag, slik bokføringsloven krever. Data og originalbilag oppbevares i minst fem år etter regnskapsårets slutt.",
    "Kunden kan når som helst hente ut regnskapet som SAF-T og originalbilagene.",
  ] },
  { h: "4. Pris og prøveperiode", p: [
    "Nye selskaper får en gratis prøveperiode på 30 dager. Pris og betaling avtales før prøveperioden er over. Bokbuzz varsler om prisendringer minst 30 dager i forveien.",
  ] },
  { h: "5. Tilgjengelighet og ansvar", p: [
    "Bokbuzz arbeider for at tjenesten er tilgjengelig og sikker, men garanterer ikke feilfri drift. Bokbuzz er ikke ansvarlig for indirekte tap. Samlet ansvar er begrenset til det kunden har betalt de siste tolv månedene. [Jurist: vurder ansvarsbegrensningen.]",
  ] },
  { h: "6. Personopplysninger", p: [
    "Bokbuzz behandler personopplysninger på vegne av kunden etter databehandleravtalen, som er en del av disse vilkårene.",
  ] },
  { h: "7. Oppsigelse", p: [
    "Kunden kan si opp når som helst. Etter oppsigelse kan kunden hente ut data i 90 dager. Deretter slettes data som ikke må oppbevares etter bokføringsloven, og resten slettes når oppbevaringsplikten utløper.",
  ] },
  { h: "8. Lovvalg", p: ["Avtalen følger norsk rett. Tvister løses ved [Oslo tingrett]."] },
];

const DPA: Section[] = [
  { h: "1. Parter og formål", p: [
    "Denne databehandleravtalen er inngått mellom kunden (behandlingsansvarlig) og Bokbuzz (databehandler), jf. personvernforordningen (GDPR) artikkel 28. Når et regnskapskontor bruker Bokbuzz for sine kunder, er kontoret databehandler for kunden og Bokbuzz underdatabehandler for kontoret.",
    "Formålet er å levere regnskapsprogramvaren: lagre og lese bilag, foreslå kontering, føre regnskap etter kundens godkjenning, lage rapporter og lønn.",
  ] },
  { h: "2. Hvilke opplysninger", p: [
    "Kategorier av registrerte: kundens ansatte og brukere, kundens kunder og leverandører, og personer som står på bilag.",
    "Typer opplysninger: navn, kontaktopplysninger, kontonummer, beløp og innhold på bilag, lønnsopplysninger og fødselsnummer for ansatte (lønn og A-melding).",
  ] },
  { h: "3. Databehandlerens plikter", p: [
    "Bokbuzz behandler opplysningene bare etter kundens instruks, som er denne avtalen og kundens bruk av tjenesten.",
    "Alle som har tilgang er underlagt taushetsplikt. Tilgang for Bokbuzz-ansatte gis bare for brukerstøtte etter kundens forespørsel, og logges.",
    "Bokbuzz har tiltak etter artikkel 32: kryptering under overføring og lagring, tofaktorinnlogging, tilgangskontroll per selskap i databasen, revisjonsspor som ikke kan endres, og sikkerhetskopier.",
    "Bokbuzz varsler kunden uten ugrunnet opphold, og senest innen 36 timer, ved brudd på personopplysningssikkerheten.",
    "Bokbuzz hjelper kunden med å svare på forespørsler fra de registrerte og med vurderinger av personvernkonsekvenser.",
  ] },
  { h: "4. Underdatabehandlere", p: [
    "Bokbuzz bruker disse underdatabehandlerne, alle med behandling i EU/EØS: Supabase (database og innlogging, Irland), Google Cloud (drift og lagring av bilag, EU) og Google Vertex AI (lesing av bilag med KI, EU-endepunkt, data brukes ikke til trening).",
    "Bokbuzz varsler kunden minst 30 dager før en ny underdatabehandler tas i bruk, og kunden kan protestere.",
  ] },
  { h: "5. Overføring ut av EØS", p: ["Opplysningene overføres ikke ut av EU/EØS."] },
  { h: "6. Revisjon", p: [
    "Kunden kan be om dokumentasjon på at avtalen følges, og gjennomføre revisjon med rimelig varsel.",
  ] },
  { h: "7. Varighet og sletting", p: [
    "Avtalen gjelder så lenge Bokbuzz behandler opplysninger for kunden. Ved opphør utleveres eller slettes opplysningene etter kundens valg, med unntak av det som må oppbevares etter bokføringsloven.",
  ] },
];

// Personvernerklæring (kreves av App Store og Google Play). Gjelder appen og nettsiden.
const PRIVACY: Section[] = [
  { h: "1. Hvem vi er", p: [
    "Bokbuzz er en regnskapsapp levert av [Bokbuzz AS, org.nr. …, adresse …]. Spørsmål om personvern sendes til [personvern@bokbuzz.no].",
    "For brukerkontoen din (navn, e-post, innlogging) er Bokbuzz behandlingsansvarlig. For regnskapet og bilagene er virksomheten du fører regnskap for behandlingsansvarlig, og Bokbuzz er databehandler etter databehandleravtalen.",
  ] },
  { h: "2. Hva vi samler inn", p: [
    "Kontoopplysninger: e-postadresse, passord (lagret som hash) og tofaktorinnlogging.",
    "Bilag og regnskap: bilder og PDF-er du laster opp, og det som står på dem (leverandør, beløp, dato, kontonummer og annet), samt regnskapet som føres i Bokbuzz.",
    "Tekniske logger: tidspunkt, hvilken handling som ble gjort og av hvem, for sikkerhet og revisjonsspor. Vi bruker ikke reklame, sporing på tvers av apper eller analyseverktøy fra tredjeparter.",
  ] },
  { h: "3. Kamera og bilder", p: [
    "Appen bruker kameraet bare når du trykker «Ta bilde», og bildet sendes bare til regnskapet du har valgt. Appen leser ikke bildene dine ellers.",
  ] },
  { h: "4. Hvorfor og med hvilket grunnlag", p: [
    "For å levere tjenesten du har avtalt (personvernforordningen artikkel 6 nr. 1 b), og for å oppfylle bokføringsloven, som krever at regnskap og bilag oppbevares i fem år (artikkel 6 nr. 1 c).",
    "Kunstig intelligens leser bilagene for å foreslå kontering. Det skjer i Google Vertex AI i EU, og dataene brukes ikke til å trene modeller.",
  ] },
  { h: "5. Hvor dataene lagres", p: [
    "Alt lagres og behandles i EU/EØS: Supabase (Irland) for database og innlogging, og Google Cloud (EU) for drift, bilag og KI.",
  ] },
  { h: "6. Hvor lenge", p: [
    "Brukerkontoen slettes når du sletter den i appen (Min konto) eller ber oss om det. Regnskap og bilag oppbevares så lenge bokføringsloven krever, vanligvis fem år etter regnskapsårets slutt, og slettes deretter.",
  ] },
  { h: "7. Dine rettigheter", p: [
    "Du kan be om innsyn, retting, sletting, begrensning og dataportabilitet, og protestere på behandlingen. Kontakt oss på adressen over. Du kan også klage til Datatilsynet.",
  ] },
];

export default function LegalPage({ kind }: { kind: "terms" | "dpa" | "privacy" }) {
  const sections = kind === "terms" ? TERMS : kind === "dpa" ? DPA : PRIVACY;
  return (
    <main className="narrow stack legal">
      <Link to="/" style={{ textDecoration: "none", color: "inherit" }}><Logo /></Link>
      <div style={{ marginTop: 20 }}>
        <div className="muted small" style={{ textTransform: "uppercase", letterSpacing: "0.14em", marginBottom: 10 }}>
          Versjon {TERMS_VERSION}
        </div>
        <h1>{kind === "terms" ? <>Vilkår for <em>bruk</em></> : kind === "dpa" ? <>Databehandler<em>avtale</em></>
          : <>Person<em>vern</em></>}</h1>
      </div>
      <Notice kind="warn">Utkast til pilot. Teksten gjennomgås av jurist før endelig versjon.</Notice>
      {sections.map((s) => (
        <section key={s.h} className="stack-sm">
          <h2 className="h3">{s.h}</h2>
          {s.p.map((t, i) => <p key={i}>{t}</p>)}
        </section>
      ))}
      <p className="muted small">
        Se også {kind !== "terms" && <><Link to="/vilkar">vilkårene for bruk</Link>{kind === "privacy" ? ", " : "."}</>}
        {kind !== "dpa" && <><Link to="/databehandleravtale">databehandleravtalen</Link>{kind === "terms" ? " og " : "."}</>}
        {kind === "terms" && <><Link to="/personvern">personvernerklæringen</Link>.</>}
      </p>
    </main>
  );
}
