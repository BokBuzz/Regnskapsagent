# Design i Bokbuzz

**Eierens valg 30.11.2026:** Bokbuzz beholder det rike utseendet: kremfarget bunn, Instrument Serif med
kursiv i titler, Plus Jakarta Sans i brødtekst, IBM Plex Mono for tall, honninggul logo og
skumringskort med gradient. Frontend-design-skillen kan brukes til nye skjermer, men den skal ikke bytte
ut denne stilen.

En prøve med en ny stil (kjølig papir, blekkgrønn og Familjen Grotesk) ble laget og forkastet av eieren.

## Mønstre fra designrunden (PR #20)

- **Kamerasøker:** på opplastingen er hele skumringskortet kameraknappen, med hjørner som i en søker.
  På PC kan man dra og slippe filer i det.
- **Siste bilag:** fire steg, Sendt, Lest, Hos regnskapsfører / Til kontroll og Bokført.
- **Offline-stripe:** «Ett bilag venter på nett» med «Prøv nå».
- **Kontrollkø for regnskapsfører:** skumringskort øverst med antall bilag og «Start kontroll».
- **Innlogging:** fanene «Logg inn» og «Ny bruker».

## Oversikten og veien inn i regnskapet

- **Beregnet rest** er et anslag fra oversikten. Vis alltid forbeholdet om nettbank, også når
  «Vis beregning» er lukket. Bruk tallene fra samme API-svar i både kort og utregning.
- **Nidelva i skumringen** er et lokalt, KI-generert motiv i `frontend/src/assets/nidelva.webp`.
  Motivet ligger bak tekst og er dekorativt. Behold den mørke flaten bak beløpet hvis bildet byttes.
- **Venter på deg** viser åpne oppgaver først. På mobil kommer disse og fristene for MVA og lønn før årsresultatet.
  Alle kategorier kan vises, også de med null oppgaver.
- **Resultat per måned** har en felles nullinje. Tabellvisningen viser inntekter, kostnader og resultat
  med øre for hver rapportert måned. Tastatur, berøring og mus skal fungere.
- **Søk i menyen** åpnes med forstørrelsesglasset eller Ctrl/⌘ + K. Bruk pilene, Enter og Escape.
  Søk kun i menyen til den aktuelle rollen. Serveren håndhever tilgang til data.
- **Kontroll ved visuelle endringer** bør omfatte tomt regnskap, underskudd, lange navn, store beløp,
  korte og smale skjermer, mørkt tema og redusert bevegelse. Bruk fiktive bilag.
