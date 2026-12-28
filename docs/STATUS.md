# Status mot faseplanen

Oppdatert 21. november 2026. Første leveranse dekker kjernen fra fase 1–3 med testdata. Ingenting er
koblet til ekte kunder, skytjenester eller KI ennå.

## Bygget i denne runden

| Område | Hva | Akseptkriterium som er testet |
|---|---|---|
| Hovedbok | `post_voucher` i én transaksjon: idempotens, dokumentlås, rolle og godkjenning, åpen periode, aktive kontoer, MVA per linje, balanse, løpende nummer, revisjonshendelse | 100 samtidige bokføringer gir nummer 1–100 uten hull; samme idempotensnøkkel gir ett bilag; egenskapsbasert test (hundrevis av tilfeldige bilag) holder saldobalansen i null |
| Databasevern | Utsatt balansesjekk, låst linjeantall, triggere mot endring/sletting/TRUNCATE av bilag og logg, lukket periode kan ikke åpnes, ingen DELETE for app-rollene | Testet med direkte SQL, også som superbruker |
| Reversering | Nytt bilag i serie R med begrunnelse, bare én gang | Saldo går i null etter reversering |
| Tilgang | Supabase JWT, krav om MFA (`aal2`), roller per selskap, RLS i databasen | Automatisk test går gjennom **alle** selskapsruter og viser 404 for fremmed bruker |
| Revisjonslogg | Hash-kjede per selskap, beregnet i databasen | Endret eller slettet rad oppdages |
| Bilag inn | Filtype fra innhold, størrelsesgrense, SHA-256, innholdsadressert lagring (lokal / Cloud Storage), jobb i samme transaksjon | Samme fil to ganger gir ett dokument |
| Jobbkø | Postgres, `SKIP LOCKED`, lease og nye forsøk | Jobb som krasjer før commit fullføres etter omstart uten duplikater |
| KI-forslag | Leverandørnøytralt grensesnitt, falsk modell i tester, Gemini via Vertex AI EU klar i kode | Aritmetikk, MVA, kontotype og retning valideres; eskalering bare ved tvetydighet/feil, ikke ved manglende felt; dokument med skjulte instrukser gir bare et forslag |
| Godkjenning | To klikk: åpne (personlig engangs-token) og bekrefte; rettelser tillatt; regelendring gjør forslag ugyldig | Ett-klikk avvises; token kan ikke brukes av andre eller to ganger; dokument kan ikke bokføres utenom sitt forslag |
| Drift | Dockerfile, GitHub Actions (lint, tester mot Postgres 16, container-bygg) | |

## Runde 2 (21.11.2026): sky og KI

| Område | Hva | Testet |
|---|---|---|
| Vertex AI | Gemini via `eu`-endepunktet med tjenestekonto (aldri API-nøkkel), tidsavbrudd og nye forsøk ved 429/5xx, tenke-tokens telles som output | Adapteren testes uten nettverk; `python -m bokbuzz.ai.smoke` sjekker ekte modeller når GCP er satt opp |
| Kostnadstak | Pris per modell i konfigurasjon, kostnad lagres per forslag, tak per selskap og måned (standard 5 USD) | Over taket konteres bilag manuelt, og eskalering stoppes |
| Produksjonsvern | Prod nekter falsk modell, lokal lagring og modeller uten pris | Testet |
| Infrastruktur som kode | `infra/terraform`: API-er, Artifact Registry, låsbar bøtte, tjenestekontoer, hemmeligheter, Cloud Run API + arbeider, nøkkelfri GitHub-deploy | `terraform validate` |
| Deploy | `.github/workflows/deploy.yml`: bygg, push og utrulling ved merge til main, når repo-variablene er satt | Kjøres først når eier har satt opp GCP |

## Runde 3 (23.11.2026): kundeapp, alle ENK og AS

| Område | Hva | Testet |
|---|---|---|
| Kundeapp (PWA) | `frontend/`: innlogging med MFA, oppstart med Brønnøysund-oppslag, opplasting med kamera, kontroll og bokføring i to klikk, avvisning, bokførte bilag med reversering, saldobalanse | vitest, `tsc`, bygg i CI; hele flyten kjørt i nettleser mot lokal backend |
| Selvbetjening | `/me`, `/vat-codes`, `/lookup/orgnr/{orgnr}`, forslagsdetaljer, CORS | 6 tester |
| ENK og AS | Migrasjon 0004: grunnmal `enk` og `as` (NS 4102), valgfri modul `mod_taxi`, `companies.org_form` og `modules`, `create_company_v2`. «Betalt privat» går til 2070 i ENK og 2910 «Gjeld til aksjonær» i AS. Instruksen til KI nevner selskapsform og bransje | 5 tester |

**Migrasjon 0004 må kjøres i Supabase før denne koden tas i bruk** (`python -m bokbuzz.migrate`).

## Runde 4 (24.11.2026): bankagent v1, «Hvorfor?» og MVA-utkast

| Område | Hva | Testet |
|---|---|---|
| Kontoutskrift | Import av CAMT.053 (alle versjoner fra .001.02) med `defusedxml`, beløp i øre uten flyttall, bare bokførte poster, saldokontroll (inngående + poster = utgående), filen lagres innholdsadressert | Samme fil to ganger og overlappende perioder gir ingen dobbeltposter; entitetstriks og feil filtyper avvises |
| Bankdata | Tabellene `bank_accounts`, `bank_statements`, `bank_transactions` (uforanderlige), `bank_matches` | Endring og sletting stoppes av databasen |
| Avstemming | Regelstyrt i arbeideren (jobb `bank_reconcile`): samme beløp på bankkontoen, datovindu −14/+3 dager, eneste treff eller klart nærmeste dato. Like nære treff gir ingen gjetning. Kunden bekrefter eller avviser; avvist par foreslås aldri igjen. Kjøres etter import og etter hver bokføring | 8 tester |
| Forslag fra banklinjer | Gebyr (7770) og renter (8050/8150) etter bankens transaksjonskode eller entydig tekst. Kontoutskriften er dokumentasjonen. Godkjennes i to klikk som andre forslag, og avstemmes automatisk når de bokføres | 4 tester |
| Mangler bilag | Banklinjer uten bilag eller forslag vises som «Mangler bilag» med snarvei til opplasting | |
| Avstemmingsstatus | Saldo i banken mot saldo i hovedboken på samme dato, per bankkonto | 1 test |
| «Hvorfor?» | Feltet `explanation` på alle forslag: fast tekst om konto og MVA-kode pluss KI-ens begrunnelse (instruks `receipt-nb-v4`) | 1 test |
| MVA-melding | Beregning per termin, kontroller før innsending, XML-utkast. Innsending venter på tilgang (se `docs/MVA_MELDING.md`) | 10 tester |
| App | Ny fane «Bank» (import, avstemming, bekreft/avvis), forslag fra banklinjer med egen visning, «Hvorfor denne kontoen?», skjermen «MVA-melding» via Saldo | `tsc`, vitest, bygg; hele flyten kjørt i nettleser mot lokal backend |

**Migrasjon 0005 må kjøres i Supabase (etter 0004) før denne koden tas i bruk.**

## Runde 5 (24.11.2026): lønn L0

| Område | Hva | Testet |
|---|---|---|
| Datamodell | Migrasjon 0006: `employees`, `payroll_settings`, `payroll_runs`, `payroll_lines`, `aga_rates` (soner med gyldighet), kontoene 1950, 2930, 2785, 5420. Godkjent kjøring og linjene dens er låst i databasen; én aktiv kjøring per måned | Endring etter godkjenning stoppes av databasen |
| Beregning | Fastlønn og timelønn, tillegg, prosenttrekk (avrundet ned til hele kroner), tabellkort krever manuelt trekk til L2, feriepenger 10,2/12 %, arbeidsgiveravgift etter sone også av feriepenger | 5 tester |
| Lønnskjøring | Utkast → kunden ser lønnsbilaget → godkjenner nøyaktig det hun så (hash). Bokføres via `post_voucher`; nettolønn per ansatt på 1920 slik at bankagenten avstemmer hver utbetaling | 5 tester, inkl. avstemming mot kontoutskrift |
| Betalinger | pain.001.001.03 med nettolønn (SALA) og overføring til skattetrekkskonto; terminbetaling av forskuddstrekk og AGA med KID og forfall den 15. | 3 tester |
| Lønnsslipp | Per ansatt med hittil i år, utskrivbar | 1 test |
| App | Lønn via Saldo-siden: innstillinger, ansatte, ny kjøring, endre linjer, to-stegs godkjenning, betalingsfil, lønnsslipp, skatt og avgift per termin | `tsc`, vitest; hele flyten kjørt i nettleser |

Ikke med i L0: A-melding (L1, venter på Maskinporten), skattekort-API og tabelltrekk (L2), OTP, ferietrekk,
fribeløp i sone 1a. **Migrasjon 0006 må kjøres i Supabase før denne koden tas i bruk.**

## Runde 6 (29.11.2026): fase 1, designsystem 2.0 og Oversikt

| Område | Hva | Testet |
|---|---|---|
| Oversikt | Ny startside per selskap: «Trygt å bruke» (bank 1900/1920 minus skyldig MVA, skattetrekk som ikke står på 1950, AGA, skyldig lønn, leverandørgjeld og skatteanslag), oppgaver som venter, neste frister (MVA-melding, A-melding, skattetrekk/AGA) og resultat per måned. Endepunkt `GET /companies/{id}/overview`, bare lesing | 8 tester, og isolasjonstesten dekker ruten automatisk |
| Skatteanslag | AS 22 % av positivt resultat hittil i år, ENK grovt 35 %, pluss saldo på 2500. Merket «anslag» i appen. **VERIFISER satsene med regnskapsfører** | |
| Designsystem | Sans for tekst og etiketter, monospace bare for tall og ID-er. Semantiske statusmerker (nøytral, info, KI, advarsel, ok, fare). `Amount` med størrelser og «kr». Datatabell med sortering, fast topp, tastatur (piltaster/J/K, Enter) og kort-rader på mobil. Norsk datofelt (dd.mm.åååå) uansett nettleserspråk. Toast-kvitteringer. Sidemeny fra 1024 px | vitest (17), `tsc`, bygg, skjermbilder mobil og PC |
| Navigasjon | Bunnmeny: Oversikt, Til kontroll, Nytt bilag, Bank, Regnskap. Selskapet åpner på Oversikt | |

Ingen databasemigrasjon i denne runden.

## Runde 7 (29.11.2026): fase 2, fakturering

| Område | Hva | Testet |
|---|---|---|
| Kunder og varer | Kunderegister med kundenummer fra 10001 og utestående per kunde, org.nr-oppslag i Enhetsregisteret. Vareliste med enhet, pris, MVA-sats og salgskonto | backend + isolasjonstest |
| Faktura | Utkast kan endres og slettes. Utstedelse krever at brukeren har sett innholdet (innholds-hash + bekreftelse). Ved utstedelse får fakturaen fortløpende nummer og KID (MOD10, 8 siffer), avsender og kunde fryses, og den bokføres som 1500 mot salgskonto med utgående MVA. Utstedte fakturaer er låst i databasen | 17 tester |
| Kreditnota | Full kreditering med årsak, eget nummer i samme serie, bokføres speilvendt. Originalen blir stående | |
| Innbetaling | Manuell registrering (bank 1920 eller kontant 1900 mot 1500), og automatisk forslag når en innbetaling i kontoutskriften har KID som passer en utstedt faktura og beløpet stemmer. Når forslaget bokføres, markeres fakturaen som betalt | |
| Status | Utkast, Ubetalt, Forfalt, Delbetalt, Betalt, Kreditert, Kreditnota. Oversikten viser forfalte fakturaer som oppgave | |
| Frontend | Fakturaliste med nøkkeltall og filter, fakturaeditor med linjer og sum, utskriftsvennlig A4-faktura (skriv ut eller lagre som PDF fra nettleseren), kunder og varer, fakturainnstillinger. «Faktura» i sidemeny og bunnmeny; Bank nås fra Regnskap på mobil | vitest (23), `tsc`, bygg, skjermbilder mobil og PC |

**Migrasjon 0007_invoicing.sql må kjøres i Supabase før merge** (først etter eiers ja).
Ikke med ennå: sending av faktura på e-post og EHF via aksesspunkt, purring og inkasso, delvis kreditering,
utenlandsk valuta.

## Runde 8 (30.11.2026): fase 3, lovkrav

| Område | Hva | Testet |
|---|---|---|
| Inngående balanse | Saldoene fra forrige system per 1. januar, ført som ett bilag i egen serie (IB). Bare balansekontoer, ingen MVA, må gå i null (knapp fører differansen mot 2050). Forhåndsvisning med innholds-hash og bekreftelse. Én gjeldende IB per år; feil rettes ved reversering | 3 tester |
| MVA-oppgjør | Etter terminslutt flyttes terminens MVA fra 2700/2710 til 2740 med ett bilag datert siste dag i terminen. Beløpet er det samme som i MVA-meldingen. Kan bare føres én gang per termin, og bare etter at brukeren har sett beløpene | 2 tester |
| SAF-T Financial 1.40 | Nedlasting av hele året eller et månedsutvalg: hovedbokskontoer med inngående og utgående saldo, kunder med saldo på 1500, MVA-tabell og alle bilag med MVA-informasjon og kunde-ID. Skatteetaten: 1.40 er eneste gyldige format fra 1.1.2027 og kan brukes nå. Skjemaet ligger i `backend/tests/fixtures/saft`, og testene validerer filen mot det | 4 tester, validert mot XSD også med demodata |
| Frontend | MVA-oppgjør på MVA-siden, egne sider for inngående balanse og SAF-T, lenket fra Regnskap | vitest (24), `tsc`, bygg, klikket gjennom i nettleser |

**VERIFISER med regnskapsfører før første SAF-T-levering:** GroupingCategory (vi bruker RF-1167 for AS og RF-1175
for ENK) og GroupingCode (kontonummeret), at MVA-informasjonen står på grunnlagslinjen, og at inngående balanse
står som inngående saldo og ikke som transaksjon. Tidligere års resultat legges på 2050 i filen til årsoppgjøret er på plass.

Ingen databasemigrasjon i denne runden.

## Runde 9 (30.11.2026): fase 4, raskere kontroll

| Område | Hva | Testet |
|---|---|---|
| Massegodkjenning | «Velg flere» i innboksen. Steg 1 åpner gjennomgang for hvert valgte forslag og viser oppsummering (sum, sum per konto, hvert bilag med kontoer). Steg 2 krever avkrysning og bokfører hvert bilag med sitt eget token, i hver sin savepoint, så ett som feiler ikke stopper de andre. Forslag med merknader, feil eller uten kontering tas ikke med og må kontrolleres enkeltvis. Maks 50 per gang | 4 tester |
| Leverandørregler | «Husk for neste gang» ved godkjenning lager en regel (org.nr, ellers normalisert navn → konto og MVA-kode). Neste bilag fra leverandøren får regelens konto; MVA-koden brukes bare når MVA-beløpet passer satsen, ellers merknad. Forklaringen sier at regelen er brukt. Egen side med liste og sletting, lenket fra Regnskap | 2 tester |
| Korriger | På et bokført bilag med kvittering: reverserer bilaget og lager et nytt forslag med samme innhold og samme dokument, klart til å rettes og godkjennes med to klikk. Begge bilagene blir stående | 1 test |
| Frontend | Valg og oppsummering i innboksen, Husk-avkrysning, Korriger-knapp, regel-side | vitest (25), `tsc`, bygg, klikket gjennom i nettleser |

**Migrasjon 0008** (`vendor_rules` og insert-rett på `proposals` for appen, brukt av Korriger) må kjøres i Supabase
før merge.

## Runde 10 (30.11.2026): fase 5, team og abonnement

| Område | Hva | Testet |
|---|---|---|
| Roller | Nye roller: opplaster (laster opp bilag, ser ikke regnskapet; API-et sperrer alle andre ruter) og revisor (lesetilgang til en sluttdato, maks ett år). Medlemskap med utløpsdato gir ingen tilgang etter datoen. Et selskap har alltid minst én eier (databasetrigger) | 3 tester |
| Invitasjoner | Eieren lager en engangslenke for en e-postadresse og rolle. Bare hashen lagres, lenken gjelder i 7 dager, og den som godtar må være logget inn med samme e-post. Ny invitasjon til samme adresse erstatter den gamle. Eieren kan trekke tilbake, endre rolle og fjerne medlemmer; alle kan gå ut selv. Alt logges i revisjonssporet | 4 tester |
| Abonnement | Hvert selskap får 30 dagers prøveperiode (nye automatisk, eksisterende fra migrasjonen). Status vises på Team-siden. Ingen betalingskobling ennå (eiers valg 30.11): Stripe eller Vipps kan kobles på senere og oppdatere status via webhook | 1 test |
| Frontend | Team og abonnement-side (medlemmer, roller, invitasjon med kopierbar lenke, ventende invitasjoner), side for å godta invitasjon, egen visning for opplaster | vitest (27), `tsc`, bygg, klikket gjennom i nettleser |

**Migrasjon 0009** må kjøres i Supabase før merge. E-post med invitasjonen sendes ikke ennå: eieren kopierer lenken.
Pris er ikke satt.

## Runde 11 (30.11.2026): fase 6 (første del), prosjekter, timer og EHF

| Område | Hva | Testet |
|---|---|---|
| Prosjekter | Prosjekt med nummer, kunde og timepris. Prosjekt kan settes per linje på bilag og på faktura, følger med ved korrigering og reversering. Prosjektrapporten viser inntekter, kostnader og resultat fra hovedboken for valgt periode | 4 tester |
| Timer | Timeføring per prosjekt (dato, timer, beskrivelse, fakturerbar). Timer som er fakturert kan ikke endres eller slettes | 2 tester |
| Fakturer timer | Lager et fakturautkast fra ufakturerte timer (gruppert på beskrivelse, enhet «time», 25 % MVA når selskapet er MVA-registrert). Kunden kontrollerer og utsteder selv. Slettes utkastet, frigis timene | 2 tester |
| EHF-fil | Utstedte fakturaer og kreditnotaer kan lastes ned som EHF (PEPPOL BIS Billing 3.0). Krever kundens org.nr. Sending via aksesspunkt kommer senere (eiers valg 30.11) | 3 tester |
| Frontend | Prosjektliste, prosjektside med resultat, timeføring og «Fakturer timer», prosjektvalg på forslag og faktura, «Last ned EHF» | vitest (30), `tsc`, bygg, klikket gjennom i nettleser |

**Migrasjon 0010** må kjøres i Supabase før merge.
**VERIFISER:** EHF-filene er ikke kjørt gjennom den offisielle EHF/PEPPOL-validatoren ennå (nedlasting var sperret
herfra). Det må gjøres før første ekte sending.
Kjente begrensninger: timer på en kreditert faktura forblir knyttet til den og kan ikke faktureres på nytt
automatisk. Lager kom i runde 12.

## Runde 12 (30.11.2026): fase 6 (andre del), lager

| Område | Hva | Testet |
|---|---|---|
| Lagerførte varer | En vare kan merkes som lagerført, med innkjøpspris. Nye kontoer 1460 Varelager og 4090 Beholdningsendring for alle selskaper | 1 test |
| Lagerbevegelser | Varemottak (antall og innkjøpspris), varetelling (talt antall; bevegelsen blir differansen) og justering (med begrunnelse). Utstedt faktura trekker fra lageret, kreditnota legger tilbake. Bevegelser endres aldri; feil rettes med ny bevegelse. Negativt antall varsles | 2 tester |
| Lagerverdi | Antall × vektet snittpris fra varemottak (ellers varens innkjøpspris), per valgfri dato | 1 test |
| Beholdningsendring | Periodisk metode: innkjøp føres som varekjøp som før. Forskjellen mellom lagerverdi og saldo på 1460 bokføres mot 4090 med to klikk (se beløp, bekreft). Flere føringer samme dag er mulig; dobbeltklikk gir ikke dobbel føring | 1 test |
| Frontend | Lagerside (verdi, antall, bevegelser, varemottak, telling, justering, bokføring), «Lagerført vare» og innkjøpspris i vareskjemaet | `tsc`, vitest (30), bygg, klikket gjennom i nettleser |

**Migrasjon 0011** må kjøres i Supabase før merge.
**VERIFISER med regnskapsfører:** kontovalg 1460/4090 og vektet snitt som vurderingsprinsipp (laveste verdis prinsipp
for ukurante varer håndteres ikke automatisk).

## Runde 13 (30.11.2026): fase 7, årsoppgjør

| Område | Hva | Testet |
|---|---|---|
| Driftsmidler | Register med konto (1000–1299), kjøpsdato, kostpris, levetid, restverdi og saldogruppe (a–j). Salg eller utrangering stopper avskrivningen fra den datoen | 2 tester |
| Avskrivninger | Lineært per måned fra kjøpsmåneden, til restverdi. Bokføres 6000 mot eiendelskontoen med to klikk; datert 31.12 for avsluttede år og siste dag i inneværende måned ellers. Dobbeltklikk gir ikke dobbel føring | 2 tester |
| Sjekkliste | Blokkerer: bilag til kontroll, ikke bokførte avskrivninger, manglende MVA-oppgjør. Varsler: uavstemt bank, lagerverdi som avviker | 2 tester |
| Årsavslutning | AS: betalbar skatt (forslag 22 %, kan endres) 8300 mot 2500. Årsresultat disponeres 8960 mot 2050. Alle perioder i året låses for godt, og neste år åpnes. Kan bare gjøres etter 31.12 | 2 tester |
| Skattegrunnlag | Saldo per konto ved årets slutt som CSV, til næringsspesifikasjonen | 1 test |
| Frontend | Årsoppgjør-side (driftsmidler, avskrivninger, sjekkliste, resultat og avslutning, CSV) i menyen og fra Rapporter | `tsc`, vitest (30), bygg, klikket gjennom i nettleser |

**Migrasjon 0012** må kjøres i Supabase før merge.
**VERIFISER med regnskapsfører:** skatteanslaget (22 % av resultatet, uten forskjeller mellom regnskap og skatt),
kontovalg 8960/2050 og hvordan kontoene knyttes til postene i næringsspesifikasjonen (grupperingskoder mangler).
Gevinst eller tap ved salg av driftsmiddel føres som manuelt bilag. Saldoavskrivning for skatt beregnes ikke.

## Runde 14 (30.11.2026): fase 8, regnskapskontor og kunde-app (pilot)

| Område | Hva | Testet |
|---|---|---|
| Regnskapskontor | Kontor med ansatte (admin eller regnskapsfører). Alle ansatte blir regnskapsfører i alle kontorets kunder, også kunder som kommer senere og ansatte som kommer senere. Tilgangen er vanlige medlemskap merket med kontoret, så RLS og roller gjelder uendret | 3 tester |
| Oppsett | Bokbuzz oppretter kontoret: `python -m bokbuzz.admin create-firm --name ... --email ...` gir en admin-lenke (30 dager). Admin inviterer flere ansatte fra appen | 1 test |
| Kunder | Kontoret oppretter kunden fra orgnr (uten eier) og inviterer kunden som opplaster, eier eller leser. Eieren kan avslutte samarbeidet, og da mister kontoret tilgangen. Kontortilgang kan ikke fjernes enkeltvis i selskapets team | 2 tester |
| Kundeliste | Alle kunder med bilag til kontroll, nye bilag siste 7 dager, siste opplasting og om kunden er invitert. Sortert etter mest å gjøre, med søk | 1 test |
| Bytte kunde | Kundevelger øverst bytter kunde og blir på samme side (for eksempel Til kontroll). «Alle kunder» i menyen | Klikket gjennom |
| Kunde-appen | Opplasteren havner rett på kamera og opplasting, får hjelp til å legge Bokbuzz på hjemskjermen og ser status på sendte bilag | Klikket gjennom på mobil |
| Vanlig kunde | Registrering gir som før ett eget selskap der kunden selv bokfører | Uendret |

**Migrasjon 0013** må kjøres i Supabase før merge.
Gjenstår til pilot: databehandleravtale og vilkår som dokumenter, e-postutsending av invitasjoner (lenken kopieres i dag),
grupperingskoder, virusskanning og restore-øvelse.

## Runde 15 (30.11.2026): fase 8 del 2, vilkår, e-post og RLS

| Område | Hva | Testet |
|---|---|---|
| Vilkår og databehandleravtale | Sidene /vilkar og /databehandleravtale (kan leses uten innlogging, versjon 2026-11-30). Den som oppretter selskap, regnskapskontorets admin og ansatte, og kontoret per kunde godtar dem. Hvem, hvilket dokument, versjon og tidspunkt lagres og endres aldri | 3 tester |
| Invitasjoner på e-post | Invitasjoner til selskap og kontor sendes på e-post når SMTP er satt opp (BOKBUZZ_SMTP_HOST, _PORT, _USER, _PASSWORD, BOKBUZZ_MAIL_FROM, BOKBUZZ_APP_URL). Uten oppsett vises lenken som før. Lenken lagres aldri i klartekst | 2 tester |
| RLS på referansetabeller | vat_codes, vat_rates, aga_rates og account_templates har RLS med lesetilgang for appen og arbeideren | 1 test |
| Design | Mobil: tabellrader viser navn og beløp på samme linje, fristmerker legger seg under teksten, datoer i brødskrift i stedet for monospace | Klikket gjennom |

**Migrasjon 0014** må kjøres i Supabase før merge.
**VERIFISER med jurist:** vilkårene og databehandleravtalen er utkast (Bokbuzz sitt org.nr., ansvarsbegrensning, verneting
og varslingsfrist må fylles ut eller vurderes). Teksten står i `frontend/src/pages/LegalPage.tsx`; øk versjonen i både
`LegalPage.tsx` og `backend/src/bokbuzz/terms.py` ved endring.

## Runde 16 (30.11.2026): fase 8 del 3, grupperingskoder og virusskanning

| Område | Hva | Testet |
|---|---|---|
| Grupperingskoder | Skatteetatens SAF-T-kodeliste «Næringsspesifikasjon» (2025–2026, 254 koder uten bank, forsikring og IFRS). Hver konto får en foreslått post fra kontonummeret (NS 4102), også nye kontoer. Eier eller regnskapsfører kan flytte en konto til en annen post som passer kontotypen, og endringen logges | 3 tester |
| Næringsspesifikasjon (utkast) | Årsoppgjøret viser beløp per post for resultat og balanse, med kontoene bak hver post, driftsinntekter, driftskostnader, årsresultat og balansekontroll. Inngående MVA til gode blir fordring (1570), negativ egenkapital blir 2080. CSV har post og konto | 2 tester |
| SAF-T | GroupingCategory og GroupingCode er nå næringsspesifikasjonens kategori og kode per konto | 2 tester |
| Virusskanning | Arbeideren skanner hvert nytt bilag med ClamAV før KI leser det. Infisert bilag settes i karantene: KI leser det ikke, det kan ikke lastes ned, og innboksen sier fra. Er skanneren nede, venter bilaget og jobben prøves igjen. Uten oppsett merkes bilaget «ikke skannet» | 6 tester |
| Drift | ClamAV som sidecar i arbeideren i Cloud Run (`clamav_enabled = true` i Terraform). Deploy bytter bare arbeiderens bilde | Terraform fmt |

**Migrasjon 0015** må kjøres i Supabase før merge.
**VERIFISER med regnskapsfører:** foreslått post per konto (særlig 3600, 6790, 6860, 7090 og 7350), fortegn for 2080,
og at beløpene stemmer med skattemeldingen før kunden sender den. Bokbuzz sender ikke næringsspesifikasjonen.

## Runde 17 (30.11.2026): fase 9, appen klar for butikkene

| Område | Hva | Testet |
|---|---|---|
| Opplaster-app | Appen åpner rett på «Nytt bilag» og kameraet (kan slås av). Etter hvert bilag: «Ta bilde av neste». Kunden ser «Siste bilag» med status (mottatt, leses, til kontroll, bokført). Store bilder krympes til 2400 px før sending | Klikket gjennom på iPhone-størrelse |
| Uten nett | Bilag som ikke kommer fram lagres på telefonen (IndexedDB) og sendes når nettet er tilbake, hvert 30. sekund eller med «Prøv nå». Utløpt innlogging beholder bilaget. Bare én sending om gangen | 5 tester + klikket gjennom |
| Min konto | Ny side med personvern, vilkår, databehandleravtale, logg ut og «Slett kontoen» (krav i App Store og Google Play). Tilgangen fjernes med en gang, regnskapet blir hos virksomheten (5 års oppbevaring) | 2 tester |
| Personvern | Offentlig side `/personvern` (trengs i butikkene) | Klikket gjennom |
| iOS og Android | Capacitor 8: `frontend/ios` og `frontend/android`, ekte kamera, ikon og oppstartsbilde, ingen sikkerhetskopi av appdata på Android, norske kameratekster på iOS | Android-bygg i GitHub Actions |
| Drift | API godtar appens adresser (CORS `capacitor://localhost` og `https://localhost`) | Terraform fmt |

**Migrasjon 0016** må kjøres i Supabase før merge. Innloggingen slettes av Bokbuzz med
`python -m bokbuzz.admin process-deletions` (se OPPSETT). Sjekkliste for innsending: `docs/APPBUTIKK.md`.

## Runde 18 (28.12.2026): reversering følger med til faktura, MVA-oppgjør og lønn

| Område | Hva | Testet |
|---|---|---|
| Faktura | Bilaget til en faktura eller kreditnota kan ikke reverseres direkte, bare krediteres (før kunne salget trekkes tilbake to ganger). Reverseres en innbetaling, blir fakturaen utestående igjen | 3 tester |
| MVA-oppgjør | Et reversert oppgjør teller ikke, og et nytt kan bokføres. Så lenge oppgjøret står, avvises nye bilag med MVA i terminen | 3 tester |
| Lønn | Reverseres lønnsbilaget, får kjøringen status «Reversert», og måneden kan kjøres på nytt | 2 tester |

**Migrasjon 0017** må kjøres i Supabase før merge.

## Gjenstår (neste runder)

- **Fase 0 (eier):** rotere lekket legitimasjon, deaktivere n8n-webhooken, regnskapsfører starter
  autorisasjonssøknad. Avstemmingsmodulen (`reconcile.py`, 22 tester) må legges inn når arkivet er tilgjengelig;
  den finnes ikke i repoet ennå.
- **Fase 1:** isolert parsing av filer, invitasjon av brukere og rolleadministrasjon,
  Brønnøysund-oppslag, daglig forankring av hash-kjeden i låst lagring, restore-øvelse.
- **Fase 2:** åpningsbalanse, regnskapsførers godkjenning av
  kontoplan og MVA-koder, flere bilagsserier.
- **Fase 3:** mobil-PWA (React) for opplasting og godkjenningskø, leverandørregler før KI, gullstandard-sett
  (200 bilag), kostnadstak per selskap, utenlandsk valuta og kreditnotaer i forslag.
- **Fase 4–6:** taxioppgjør, innsending av MVA-melding (venter på tilgang), MVA-oppgjørsbilag, SAF-T,
  pliktige spesifikasjoner. Bank: fakturamatching på KID, flere bankkontoer mot ulike hovedbokskontoer, utenlandsk valuta.

## Bevisste valg som bør vurderes

- MVA-avvik på inntil 1 øre per linje godtas når bilaget oppgir MVA-beløpet (avrunding på kvitteringen).
- Betalt med privat kort føres mot 2070 «Privat innskudd» i ENK og 2910 «Gjeld til aksjonær» i AS.
  Regnskapsfører bør bekrefte kontoene.
- Andre selskapsformer (NUF, DA, ANS, SA) avvises foreløpig ved oppstart.

## Ekstra krav for aksjeselskap (planlagt)

| Krav | Frist / merknad | Plan i Bokbuzz |
|---|---|---|
| Årsregnskap med noter til Regnskapsregisteret | Innen 31. juli; små foretak kan bruke forenklede regler | Fase 6: resultat, balanse og noteutkast fra hovedboken; kunden kontrollerer og sender inn |
| Skattemelding for AS (med næringsspesifikasjon) | 31. mai | Fase 6: grupperingskoder per konto, utkast til næringsspesifikasjon |
| Aksjonærregisteroppgaven (RF-1086) | 31. januar | Enkel registrering av aksjonærer, utbytte og kapitalendringer; utkast til oppgave |
| A-melding | Den 5. hver måned når det er ansatte eller styrehonorar | Ikke lønnssystem i første versjon; kontoene 5000–5400 finnes, lønn føres fra lønnssystemets bilag |
| Revisjon | Plikt over terskelverdiene (omsetning, balanse, ansatte); ellers kan generalforsamlingen velge den bort | Spørsmål ved oppstart; lesetilgang for revisor senere |
| Egenkapital og utbytte | Forsvarlig egenkapital, utbytte vedtas av generalforsamlingen og føres mot 2800 | Kontoer finnes; vedtak og varsel om lav egenkapital senere |
| Lån til aksjonær | Kan beskattes som utbytte | Varsel når 1370 får saldo |

Fristene og tersklene må bekreftes av regnskapsfører før de vises til kunder.
- Et forslag som mangler dato e.l. går til «needs_manual» og kan bare godkjennes med en rettet kontering.
