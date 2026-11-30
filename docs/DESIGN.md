# Designsystem 3.0 – «Bilag og blekk»

Laget med frontend-design-skillen (`.claude/skills/frontend-design`). Les den før neste designrunde.

## Hvem og hva

- **Hvem:** eiere av ENK og AS (rørlegger, frisør, drosje) som tar bilde av kvitteringer mellom oppdrag,
  og regnskapsførere som går gjennom bilag for mange kunder.
- **Hovedjobben:** få kvitteringen inn på sekunder, og se at den kommer fram og blir bokført.

## Farger

| Navn | Hex | Bruk |
| --- | --- | --- |
| Papir | `#f2f4f3` | bakgrunn, kjølig regnskapspapir |
| Flate | `#ffffff` | kort og skjema |
| Blekk | `#102a2e` | tekst, primærknapper, mørke flater (søker, kontrollkø, totalsum) |
| Dempet | `#586a6a` | hjelpetekst, etiketter |
| Linje | `#d6dddb` | kanter og skillelinjer |
| Honning | `#ffb020` | fra logoen. Bare kamera, «Nytt bilag», «Start kontroll» og tellere |
| Bokført | `#1e7a4f` | ferdig, statuslinjen |

Mørk modus har egne verdier i `styles.css` (dyp blekkgrønn bunn).

## Skrift

Én familie: **Familjen Grotesk** (variabel, OFL). Titler 700 med tett sperring, brødtekst 400–550.
Beløp og tidspunkt bruker tabulære tall i samme skrift. Vi testet Schibsted Grotesk først, men den gjør
også komma og kolon tabulære («1 299 , 00»), så den ble byttet ut.

## Regler

- Ingen kursiv aksent i titler, ingen etiketter i versaler med sperring, ingen gradienter. `<em>` i eldre
  titler vises som vanlig tekst.
- Kort har kant, ikke skygge. Skygge bare på det som flyter (toast).
- Radius etter nivå: 12 px kontroller, 16 px kort, 24 px søkeren.
- Ett modig element per skjerm. På opplastingen er det **søkeren**: hele den mørke flaten er kameraknappen,
  med honningfargede hjørner. Hjørnene trekker seg inn mens bildet sendes (eneste animasjon, av ved
  redusert bevegelse).
- Status for siste bilag vises som en linje i fire steg: Sendt → Lest → Hos regnskapsfører / Til kontroll
  → Bokført. Det er en ekte rekkefølge, derfor er det lov med steg.
- Regnskapsføreren får kontrollkøen øverst: hvor mange bilag som venter, hos hvor mange kunder, og
  «Start kontroll» som åpner kunden med flest.
- Bunnmenyen på mobil ligger fast nederst (ikke flytende), med «Nytt bilag» i honning.

## Prøvd og forkastet

- Elfenben, Instrument Serif med kursiv og IBM Plex Mono (designsystem 1–2): typisk KI-utseende ifølge
  skillen.
- «Skumring»-gradienter: erstattet av flat blekkflate.
