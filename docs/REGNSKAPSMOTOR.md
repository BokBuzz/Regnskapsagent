# Regnskapsmotor etter ny oversikt

Denne endringen bygger på hovedgrenen med designet i #35. Den bruker eksisterende tabeller til og med migrasjon 0017. Den endrer ingen historiske posteringer ved utrulling. Nye beregninger for oversikt, frister og rapporter brukes også når tidligere perioder vises.

## Punkter for kundestøtte og kontroll

- **Bilag.** Regnskapsføreren ser originalen og kontrollerer forslaget før bokføring. Ved endring må kunden bekrefte på nytt. Gå gjennom dubletter, uvanlige beløp og endrede varsler enkeltvis. Ved usikkert svar etter opplasting, kontroller mottatte bilag før ny sending.
- **Opplasting.** Nye køelementer knyttes til bruker og selskap. Umerkede filer fra en eldre kø sendes ikke automatisk. Behold originaler før bytte av enhet eller sletting av nettleserdata. En eksplisitt avvist fil kan hentes ut lokalt før nytt forsøk. API-et stanser lesing og godkjenning av filer i karantene eller med ventende skanning. Status `not_scanned` betyr at filen er uskannet. Denne versjonen aktiverer ingen ny skannertjeneste.
- **MVA.** Ved manglende oppslag velger brukeren registreringsstatus. For et uregistrert foretak går hele kjøpsbeløpet til kostnad eller eiendel. Avgiftslinjer beregnes med MVA-kode. Direkte overføring på 2700 og 2710 er forbeholdt inngående balanse og MVA-oppgjør, med egen håndtering av reverseringer. En oppgjort termin sperrer nye avgiftsføringer i samme termin. Avklar korrigering av tidligere innsendte opplysninger før en retting. Brukeren må selv levere MVA-meldingen. Årstermin gjelder her ordningen for lav omsetning.
- **Bank.** Ved KID-treff sammenlignes gjenstående beløp, dato, konto og fakturastatus før godkjenning. Et senere manuelt oppgjør kan stoppe forslaget. Oppdater og avstem mot kontoutskriften. Bekreftede bankkoblinger og avskrivninger kan kreve en egen korreksjon.
- **Lønn.** Fra utbetalinger i 2026 viser kjøringen separat frist for forskuddstrekk. Lønnsfilen inneholder nettolønn. Trekket må håndteres separat. Kontroller faktisk betalingsdato, skattekort, mottakere og KID. A-melding leveres utenfor Bokbuzz. Ved eldre godkjenninger mangler en sikker kobling til betalingsmottakerne. Da er ny eksport av betalingsfil sperret. Det samme gjelder hvis utbetalingsgrunnlaget har endret seg. Kontroller allerede utførte betalinger før videre behandling. Ikke reverser eller gjenta utbetaling bare for å få ut en fil.
- **Årsavslutning.** Oversikten bruker bokført skattegjeld ved utgangen av avsluttet AS-år. Før avslutning er avsetningen et estimat. Resultatet vises før disponering. Årets kontobevegelser må avstemmes mot inngående saldo og reskontro.

## Kontroller i et isolert miljø

Bruk Python 3.12 i et virtuelt miljø, Node 22, PostgreSQL 16 med `initdb`, `pg_ctl` og `createdb` på søkestien og en ren kopi uten lokale miljøfiler. Bruk en vanlig Linux-bruker. Nettleserprøven bruker portene 9023 og 9024 og fonten DejaVu Sans Mono.

```sh
python -m pip install -e './backend[dev,gcp]' playwright pillow
python -m playwright install chromium
(cd frontend && npm ci && npm run typecheck && npm test && npm run build)
ruff check backend scripts
python scripts/lokal_test.py --nettleser
```

Skriptet lager en egen midlertidig PostgreSQL-instans, kjører testene og lukker instansen. Testene nullstiller skjemaer i `bokbuzz_test`. Bruk aldri en delt database. Nettleseren bruker en simulert KI, lokal innlogging og syntetiske bilag. Kontroller at nøyaktig ett bilag blir bokført, at riktig MVA-termin åpnes og at avvist opplasting kan hentes ut og sendes på nytt med identiske byte.

## Drift og avgrensning

- Kontroller at API, arbeider og nettapp har samme versjon. Ved feilsøking, kontroller køstatus, API-helse, tilgangsfeil og frontendversjon uten å logge dokumenter, kontonumre eller personopplysninger. Oppdater åpne faner før nye godkjenninger.
- Ved avvik i beløp eller tilgang må berørt arbeidsflyt stanses. Ta vare på kø og spor. Bruk ordinær tilbakeføring via en gjennomgått revert og nytt bygg. En gammel versjon kjenner ikke de nye sperrene for betalingsfiler. Hold utbetalinger tilbake til avstemming er gjort. Tilbakeføring av kode retter ingen allerede bokførte bilag.
- De separate forslagene om ny fullmaktskontroll, obligatorisk virusskanner og stenging av lønn i pilotutkast #33 krever egen driftsavklaring. Verifiser skanner, innlogging, fullmakter, lagring og gjenoppretting i et separat miljø. Test reelle bankformater og innsendingssystemer i leverandørens testmiljø. Få en regnskapskyndig til å kvalitetssikre kontovalg, fradragsrett, blandede satser, endret MVA-status, lønn og årsoppgjør.

## Kontrollgrunnlag

- [Skatteetatens MVA-skjema v1.0](https://github.com/Skatteetaten/mva-meldingen/blob/master/docs/informasjonsmodell_filer/xsd/no.skatteetaten.fastsetting.avgift.mva.skattemeldingformerverdiavgift.v1.0.xsd). Kopien i `backend/tests/fixtures/vat/mva-v1.0.xsd` har SHA-256 `f314fae8c0af547cccb3650f691cbc5229f6ed52971f5c5d2647c49e82031fcf`. Testen verifiserer XML-strukturen. Den avgjør ingen fradragsrett og bekrefter ingen innsending.
- [Skatteetaten om frister og betaling i a-meldingen](https://www.skatteetaten.no/bedrift-og-organisasjon/arbeidsgiver/a-meldingen/frister-og-betaling-i-a-meldingen/)
- [Skatteetaten om merverdiavgift](https://www.skatteetaten.no/bedrift-og-organisasjon/avgifter/mva/)
