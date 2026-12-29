# Bokbuzz før pilot

Denne grenen bygger på `d1fe34a` og migrasjonene til og med `0017`. Ingen ny databasemigrasjon følger med. Start med en separat testinstallasjon, testforetak og fiktive bilag. En endring på `main` kan starte utrulling. Kontroller miljø, tilgang og tilbakeføring før sammenslåing.

## Hva som er endret

| Område | Hva skal være sant i en kontroll |
| --- | --- |
| Fra bilag til hovedbok | Kunden ser både det KI leste og det som skal bokføres. Etter endring må hun bekrefte på nytt. Duplikater og nye advarsler skal tas ut av massebehandlingen. |
| Originaler | Nettappen sender filens byteinnhold uendret. Køen binder filen til bruker og selskap. Etter avvisning av et kamerabilde kan brukeren hente en kopi og selv be om ny sending. Lokal lagring kan forsvinne hvis enheten slettes. |
| Tilganger | API-et begrenser opplaster til egne dokumenter. En leser kan ikke bestille ny KI-lesing eller selvtest. Detaljer fra jobbkøen vises ikke i dokumentlisten eller selvtesten. |
| MVA | Oppslagssvikt velger ikke automatisk «registrert». Uregistrerte får bruttobeløp i forslag og ingen fradragsføring. Oppgjorte terminer må håndteres før nye avgiftslinjer kan endre grunnlaget. |
| Bank og faktura | Kontroller at allerede registrert betaling ikke gjentas ved KID-treff. Avstemt betaling og enkelte andre koblede bilag krever en egen korreksjon. En kreditnota flytter ikke penger i nettbanken. |
| Rapporter | Sjekk skatteavsetning etter årsavslutning, ordinære frister, kreditnota med fortegn og lange lister. Ved endringer i en liste under sidevisning, oppdater listen før avstemming. |
| Drift | Jobber låser sin egen rad under arbeid. Bokføring, stenging og oppgjør bruker samme selskapslås når grunnlaget leses. Migrering kontrollerer allerede utførte trinn under lås. |

## Kjør kontrollene lokalt

Bruk en vanlig Linux-bruker, Python 3.12 i et separat virtuelt miljø, Node 22 eller 24, og PostgreSQL 16 med `initdb`, `pg_ctl` og `createdb` i PATH. Nettleserprøven bruker Chromium, DejaVu Sans Mono, portene 9023 og 9024 og en ren arbeidskopi uten `.env`. Kjør fra prosjektroten.

```sh
python -m pip install -e './backend[dev,gcp]' playwright pillow
python -m playwright install chromium
(cd frontend && npm ci && npm run typecheck && npm test && npm run build)
ruff check backend scripts
python scripts/lokal_test.py --nettleser
```

Det siste trinnet starter en egen midlertidig PostgreSQL-instans på loopback, kjører pytest og bygger nettappen med lokal testinnlogging. Uten `--nettleser` kjører det bare backend-testene. Kjør aldri pytest mot delte data. Testoppsettet nullstiller skjemaer i den lokale testdatabasen `bokbuzz_test`.

Nettleserprøven bruker en simulert KI og syntetiske bilag. Den må ende med nøyaktig én bokføring før den prøver feil ved opplasting, omlasting av siden, identisk lokal kopi og identisk serverkopi etter ny sending. Skjermbilder havner i en egen mappe `bokbuzz-bilder-*`. Testen krever ikke eksterne API-nøkler.

## Før en isolert pilot

1. **Identitet og fullmakt.** Sett `BOKBUZZ_ENVIRONMENT=prod` i API og arbeider for å prøve produksjonsreglene. API-et må ha riktig `BOKBUZZ_SUPABASE_URL` og utsteder, og innlogget bruker må ha `aal2`. Nettappen må bruke `VITE_AUTH_MODE=supabase`. Ikke bruk demokontoer her.
2. **Selskapsregistrering.** Sjekk signaturrett eller oppdrag for den konkrete brukeren utenfor appen. En betrodd administrator kan deretter gi den brukeren godkjente organisasjonsnumre som en liste av strenger i `app_metadata.verified_orgnrs`. Et registeroppslag eller selvutfylte metadata gir ingen fullmakt. Forny økten. Test både avslag og tillatelse. Ved tilbakekalling må også eksisterende medlemskap, aktive økter og levetid for utstedte tilgangstoken gjennomgås. Dette er et manuelt pilotopplegg.
3. **Viruskontroll.** I Terraform er `clamav_enabled` av som standard. Vurder kostnad og kapasitet først. Når den er på, får arbeideren `BOKBUZZ_CLAMD_HOST` og API-et `BOKBUZZ_DOCUMENT_SCANNER_CONFIGURED=true`. Disse må oppdateres sammen. API-et stopper nye opplastinger med 503 hvis skanneren ikke er konfigurert. Flagget er ingen helsesjekk. Test frisk skanner, avbrudd, karantene og nytt forsøk. Bare godkjente filer kan åpnes og godkjennes i produksjonsmodus.
4. **Eldre bilag.** Bruk administratortilgang i riktig miljø. `python -m bokbuzz.admin rescan-originals` teller gamle `not_scanned` uten aktiv jobb. Med `--enqueue` legges de i kø for skanning uten ny kontering. Følg opp feilede jobber, filer i karantene og `pending` separat. Kontroller med et lite testarkiv først.
5. **Lønn.** Nye lønnsoperasjoner og betalingsfiler er sperret utenfor testmiljøet. Historikk krever direkte tilgang som eier eller regnskapsfører. Bruk separat lønnssystem. Før gjenåpning må det blant annet testes mot skattekort, faktiske betalingsdatoer, historiske opplysninger, a-melding, bankens filkontroll og avstemming. Eldre lønnsslipper kan være basert på opplysninger som senere ble endret.
6. **Avslutning.** API-et stopper sletting av siste eier ved registrerte bilag, fakturaer, banktransaksjoner, ansatte eller driftsmidler. En aktiv ny eier eller en støttet arkiveringsprosess må være på plass. Sjekk eksport, gjenoppretting, sletting av innlogging og oppfølging av kontorbrukere. API-kontrollen erstatter ikke en arkivløsning eller databaserettigheter. Verifiser at sluttbrukere ikke har direkte tilgang til skjemaet.

## Må fortsatt verifiseres

- Avstem eksisterende regnskap mot bank, reskontro og tidligere innsendt MVA. Endringene korrigerer ingen historiske beløp automatisk. Kontroller blant annet delbetalinger, tilbakebetalinger, perioder med endret MVA-status og registrering med tilbakevirkende kraft.
- Få en norsk regnskapskyndig til å prøve kontovalg, ikke-fradragsberettigede kostnader, blandede satser, periodisering, årsoppgjør og korrigering av innsendte terminer. Test også bank og innsending i avtalte testmiljøer. XML-skjemaet kontrollerer formatet. Det avgjør ikke om regnskapet er riktig.
- Prøv reell innlogging, separat regnskapskontor, lagring, skanner, kamera på fysisk mobil, gjenoppretting av sikkerhetskopi og leverandørfeil. Mål KI-feil per felt på et lovlig testsett. Avklar databehandling, tilgangslogger, support og lagringstid før bruk med kundedata.
- Ved avvik, stopp nye opplastinger og bokføringer i testmiljøet. Ta vare på revisjonsspor og arbeidskø. Gå tilbake til sist verifiserte bygg med tilsvarende miljøinnstillinger. Avstem manuelt før åpning.

## Kontrollgrunnlag

- [Skatteetatens XSD for MVA-melding v1.0](https://github.com/Skatteetaten/mva-meldingen/blob/master/docs/informasjonsmodell_filer/xsd/no.skatteetaten.fastsetting.avgift.mva.skattemeldingformerverdiavgift.v1.0.xsd) ligger uendret i `backend/tests/fixtures/vat/mva-v1.0.xsd`. SHA-256 er `f314fae8c0af547cccb3650f691cbc5229f6ed52971f5c5d2647c49e82031fcf`.
- [Skatteetaten om frister og betaling i a-meldingen](https://www.skatteetaten.no/bedrift-og-organisasjon/arbeidsgiver/a-meldingen/frister-og-betaling-i-a-meldingen/)
- [Supabase om tilgangskontroll og JWT](https://supabase.com/docs/guides/database/postgres/row-level-security)
