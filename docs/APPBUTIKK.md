# Bokbuzz i App Store og Google Play

Appen er nettappen pakket med Capacitor 8 (`frontend/ios`, `frontend/android`). Kunden bruker den først og fremst til
å ta bilde av kvitteringen og sende bilaget. Resultat og balanse kan vises, men er ikke hovedsaken.

**Beslutning 30.11.2026:** Bokbuzz publiseres av eier som **privatperson** (Apple «Individual», Google «Personal»),
uten D-U-N-S-nummer. Det betyr at eierens fulle navn står som utvikler/selger i begge butikkene.

Merket **[SJEKK]** betyr at det er lest på Apples eller Googles sider 30.11.2026, men kan ha endret seg, eller at
sidene ikke sier det klart. Sjekk det i kontoen når du kommer dit.

## 0. Den største risikoen først: Apple kan kreve en organisasjon

Apples retningslinje **5.1.1(ix)** sier at apper i «highly regulated fields (such as banking and financial
services …) or that require sensitive user information should be submitted by a legal entity that provides the
services, and not by an individual developer». Bokbuzz er regnskap, ikke bank, men appen håndterer bilag,
bankutskrifter og fødselsnummer i lønn. Det er derfor en reell mulighet for at Apple avviser appen med beskjed om
å melde seg inn som organisasjon. Vi vet ikke hvordan Apple vil vurdere det før appen er sendt inn. **[SJEKK]**

Google krever organisasjonskonto for «financial products and services, including banking, loans, stock trading,
investment funds, cryptocurrency …», helse, VPN og offentlige apper. Regnskap står ikke på listen, så en personlig
konto bør gå. Google beskriver samtidig personlige kontoer som «for personal use», og organisasjonskontoer for
«commercial, industrial, professional» aktivitet, så Google kan be om bytte senere. **[SJEKK]**

Slik minsker vi risikoen:

1. **Kom i gang som privatperson nå.** Intern testing i TestFlight og Googles lukkede test krever ingen
   organisasjon, og Googles 14 dager med testere må uansett kjøres for en ny personlig konto.
2. **Hold iOS-appen smal.** Første versjon handler om å ta bilde av bilag og sende dem. Lønn med fødselsnummer
   trenger ikke være fremhevet i appen eller i butikkteksten (det er bare på nett i dag). Ikke kall Bokbuzz
   «finansiell tjeneste» noe sted.
3. **Ha plan B klar:** avviser Apple appen etter 5.1.1(ix), stiftes et AS, det skaffes D-U-N-S (gratis, 1–2 uker),
   og AS-et melder seg inn som organisasjon. Appen flyttes da med Apples **App Transfer** fra privatkontoen til
   AS-kontoen, og i Google Play med **app-overføring** mellom kontoer. Brukere og anmeldelser følger med.
   TestFlight-bygg følger ikke med ved Apple-overføring. **[SJEKK]**
4. Vilkårene har allerede et punkt om at avtalen kan overdras til et selskap (punkt 9), så kundene kan følge med.

Et enkeltpersonforetak (ENK) hjelper ikke hos Apple: Apple regner ENK som «individual». Men et ENK gir et
organisasjonsnummer, og når Bokbuzz tar betalt er det næringsvirksomhet som uansett må registreres
(Brønnøysundregistrene, gratis for ENK). Snakk med regnskapsfører om når det bør skje.

## 1. Kontoer (eier, gjøres én gang)

### Apple Developer Program som individual

Pris 99 USD i året (eller tilsvarende i NOK).

1. Lag eller bruk en Apple-konto i ditt eget navn, med tofaktor slått på. Navnet må være det juridiske navnet
   ditt, slik det står i passet. Det kan ikke endres senere.
2. Last ned **Apple Developer**-appen på iPhone, logg inn og velg *Enroll now*. Apple ber om bilde av gyldig
   legitimasjon (pass eller nasjonalt ID-kort) for å bekrefte identiteten. **[SJEKK om Norge har ID-skanning i
   appen; ellers skjer innmeldingen på developer.apple.com og Apple kan be om legitimasjon på e-post.]**
3. Velg *Individual / Sole Proprietor*. Betal årsavgiften.
4. Vent på bekreftelse (vanligvis fra noen timer til et par dager).
5. I App Store Connect: *Business* (tidligere «Agreements, Tax, and Banking»): godta avtalen for gratis apper.
   Bankkonto og skatt trengs bare for betalte apper og kjøp i appen, som Bokbuzz ikke har.
6. **EU «trader»-status (Digital Services Act):** App Store Connect spør om du er «trader». En privatperson som
   driver med dette som næring, er trader. Bokbuzz skal selges til virksomheter, så svaret er **ja**. Da vises
   **adresse, telefonnummer og e-post** på app-siden i EU. Apple bekrefter e-post og telefon med kode, og krever et
   dokument som viser navn og adresse. Vil du ikke vise hjemmeadressen, kan du bruke en postboks, men da trengs
   dokumentasjon på den (for eksempel en kvittering). Svarer du «ikke trader», får EU-forbrukere beskjed om at
   forbrukerrettighetene ikke gjelder. Det passer ikke for en tjeneste som skal ta betalt. **[SJEKK om Apple viser
   trader-opplysningene i den norske butikken også. Det kan ta flere dager før Apple har bekreftet dem.]**

### Google Play Console som personlig konto

Pris 25 USD én gang.

1. Gå til play.google.com/console med en Google-konto du vil bruke fast. Velg **Personal** som kontotype.
2. Fyll ut juridisk navn og adresse, kontakt-e-post og telefon. E-posten vises offentlig i Google Play.
3. **Identitetsverifisering:** last opp legitimasjon (pass eller ID-kort). Navn og adresse må stemme med
   betalingsprofilen. **[SJEKK hvilke dokumenter Google godtar for Norge.]**
4. **Enhetsverifisering:** installer *Play Console*-appen på en ekte Android-telefon (Android 10 eller nyere, ikke
   rootet) og logg inn. Google krever dette for personlige kontoer.
5. **Trader-status:** Play Console spør også om trader-status etter DSA. Svar ja, av samme grunn som hos Apple.
   Adresse og telefon vises da i Google Play i EØS. **[SJEKK]**
6. **Krav for nye personlige kontoer (lest 30.11.2026 på Googles hjelpeside):** kontoer laget etter 13. november
   2023 må kjøre en **lukket test med minst 12 testere som har vært påmeldt sammenhengende i minst 14 dager**,
   før de kan søke om produksjonstilgang. En tester som melder seg av før 14 dager, teller ikke. Melder en seg av
   og på igjen, starter de 14 dagene på nytt. Deretter: *Dashboard → Apply for production*. Google spør om testen
   (hvordan testere ble funnet, om de brukte funksjonene, hva de sa), om appen og om den er klar. Svaret kommer
   «usually … seven days or less». Har appen for få aktive testere, kan Google be om mer testing.

### Bygg

| Hva | Merk |
|---|---|
| Mac med Xcode 26 | **Trengs ikke.** Eier har bare Windows, så iOS bygges på en Mac hos GitHub (se punkt 4b) |
| Android Studio | Gratis, Windows, Mac eller Linux |
| Ekte Android-telefon | Kreves for Googles enhetsverifisering |

## 2. Hva som er endret i appen fordi selgeren er en privatperson

Gjort i denne PR-en:

- **`frontend/src/lib/provider.ts`** samler hvem som leverer Bokbuzz: juridisk navn, adresse, e-post og telefon.
  Vilkår, databehandleravtale, personvernerklæring og støttesiden leser herfra. **Fyll ut feltene i
  [hakeparentes] før innsending**, og bruk nøyaktig samme navn og adresse som i Apple- og Google-kontoen.
- **Vilkår:** leverandøren er «[Fullt navn], [adresse] (privatperson)» i stedet for «Bokbuzz AS». Nytt punkt 9
  om at avtalen kan overdras til et selskap med 30 dagers varsel, og punkt 10 med kontaktadresse.
- **Databehandleravtale:** databehandler er leverandøren (privatpersonen). Nytt punkt 7: følger med ved overdragelse.
  «Bokbuzz-ansatte» er endret til «leverandøren og eventuelle medhjelpere».
- **Personvernerklæring:** behandlingsansvarlig for brukerkontoen er leverandøren, med navn og e-post.
- **Ny side `/support` (Kontakt og hjelp)**, åpen uten innlogging. Brukes som støtte-URL i App Store. Lenke fra
  Min konto.
- Vilkårsversjonen er økt til `2026-12-01` (frontend og backend). Nye selskaper godtar den nye teksten.
  Eksisterende godkjenninger beholdes som de er.
- **iPad er slått av** i Xcode-prosjektet (`TARGETED_DEVICE_FAMILY = 1`). Da trengs ikke iPad-skjermbilder, og
  Apple tester ikke appen på iPad. Appen kan fortsatt kjøres på iPad i iPhone-modus.

Ikke gjort, må eier gjøre:

- Domenet: `app.bokbuzz.no/personvern` og `app.bokbuzz.no/support` må være oppe før innsending.
- E-postadressene support@ og personvern@ må finnes og leses.
- **Jurist:** vilkårene og databehandleravtalen er fortsatt utkast. Spesielt: ansvarsbegrensning for en
  privatperson. En privatperson svarer med hele sin formue for feil i tjenesten, et AS gjør ikke det. Det er en
  god grunn til å flytte til AS før betalende kunder, uavhengig av Apple.
- **Privacy manifest (iOS):** legg til `PrivacyInfo.xcprivacy` i Xcode (File → New → File → App Privacy) med
  «ingen sporing» og de samme datatypene som i tabellen i punkt 5. Capacitor-bibliotekene har sine egne. **[SJEKK
  at Xcode ikke varsler om manglende «required reason API» ved opplasting.]**

## 3. Før første bygg

1. Kjør migrasjon 0016 i Supabase og `terraform apply` (appens CORS-adresser). (Gjort 30.11 for 0016.)
2. Lag `frontend/.env.app` fra `.env.app.example` med adressen til API-et og Supabase (anon-nøkkelen er offentlig).
3. Sett repo-variablene `APP_API_URL`, `APP_SUPABASE_URL` og `APP_SUPABASE_ANON_KEY` i GitHub, så bygger Actions en
   test-APK for hver PR.
4. Supabase Auth: legg til `no.bokbuzz.app://` og `https://localhost` under Redirect URLs hvis innlogging med lenke
   brukes.

## 4. Bygge

    cd frontend
    npm ci
    npm run build:app        # bygger nettappen med .env.app og kopierer den inn i ios/ og android/
    npm run cap:android      # åpner Android Studio: Build > Generate Signed App Bundle (.aab)
    npm run cap:ios          # åpner Xcode: velg team (ditt personlige), Product > Archive > Distribute App

- Versjon: øk `versionCode` og `versionName` i `android/app/build.gradle`, og Version og Build i Xcode,
  for hver innsending.
- **Android uten Android Studio (lagt til 1.12.2026):** Actions → «App (Android til Google Play)» → Run workflow
  bygger en signert `.aab` (versionCode = kjørenummeret) og legger den som artefakt på kjøringen. Krever
  hemmelighetene `ANDROID_KEYSTORE_BASE64` og `ANDROID_KEYSTORE_PASSWORD` (opplastingsnøkkel med alias `upload`).
  Repoet er offentlig, så nøkkelen skal aldri ligge i repoet eller i en artefakt.
- Android-signeringsnøkkelen (upload key) må tas vare på. Bruk Play App Signing, så kan den byttes om den mistes,
  og så kan appen flyttes til en organisasjonskonto senere.
- Nye ikoner: legg nye `assets/icon-*.png` og `assets/splash*.png`, og kjør `npx @capacitor/assets generate`.

## 4b. iOS uten Mac: bygg i GitHub Actions

Repoet er offentlig, så GitHubs Mac-maskiner er gratis å bruke. Arbeidsflyten
`.github/workflows/ios-testflight.yml` bygger appen og laster den opp til TestFlight. Den kjøres bare
manuelt, så ingen pull request får tilgang til nøklene.

Engangsoppsett (eier gjør dette selv, nøkkelen skal aldri limes inn i en chat):

1. App Store Connect → **Users and Access → Integrations → App Store Connect API**. Første gang må du
   trykke *Request Access* og godta vilkårene for API-et.
2. Under *Team Keys*: **Generate API Key**, navn «GitHub Actions», tilgang **Admin**. Admin trengs for at
   Apple skal kunne lage distribusjonssertifikat og profil i skyen (cloud signing). **[SJEKK at App
   Manager er nok hvis du vil ha minst mulig tilgang. Da må sertifikatet lages på annen måte.]**
3. Last ned `AuthKey_XXXX.p8`. Den kan bare lastes ned én gang. Noter *Key ID* og *Issuer ID*.
4. GitHub → repoet → **Settings → Secrets and variables → Actions**:
   - Secrets: `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_P8` (hele innholdet i .p8-fila).
   - Variables: `APPLE_TEAM_ID` = Team ID fra developer.apple.com (Membership).
5. **Actions → «App (iOS til TestFlight)» → Run workflow.** Byggnummeret er kjøringsnummeret, så hver
   kjøring gir et nytt bygg. Etter 10–30 minutter dukker bygget opp under TestFlight i App Store Connect.

Første kjøring kan feile på ting vi ikke kan teste uten Mac (navnet på Xcode-skjemaet, `macos-26`-maskinen
eller signeringen). Feilmeldingen står i loggen, og den rettes i arbeidsflyten. Alternativer hvis GitHub
ikke fungerer: Codemagic (500 gratis Mac-minutter i måneden) eller en leid Mac i skyen (MacinCloud).
Xcode Cloud krever Xcode på en Mac for å settes opp første gang, så det passer ikke.

**Skjermbilder uten Mac:** Apple godtar skjermbilder som viser appen slik den er. Siden appen er den samme
nettappen, kan de tas i en nettleser med iPhone-størrelse (430 × 932, skala 3) mot den ferdige versjonen,
og så kjøres `store/lag-butikkbilder.mjs`.

## 5. Butikkoppføring

### Felles

| Felt | Verdi |
|---|---|
| Appnavn (Apple maks 30 tegn, Google maks 30) | **Bokbuzz – bilag og regnskap** (27 tegn) |
| Utvikler/selger | Ditt fulle juridiske navn (settes av kontoen, kan ikke velges fritt) |
| Kategori | Apple: **Business** (sekundær: Finance er *ikke* anbefalt, se punkt 0). Google: **Business** |
| Pris | Gratis å laste ned. Ingen kjøp i appen |
| Språk | Norsk bokmål (primær). Engelsk tekst kan legges til, men appen er bare på norsk, så skriv det |
| Personvern-URL | `https://app.bokbuzz.no/personvern` |
| Støtte-URL | `https://app.bokbuzz.no/support` |
| Markedsførings-URL (valgfri) | `https://bokbuzz.no` når den finnes |
| Copyright (Apple) | `2026 [Fullt navn]` |
| Kontakt-e-post (Google, offentlig) | support@bokbuzz.no |

**Aldersgrense.** Apple: svar «nei/aldri» på alle spørsmålene i alders­skjemaet (ingen vold, ingen
brukergenerert innhold som deles offentlig, ingen chat, ingen reklame). Det gir **4+**. Google: IARC-skjemaet,
kategori «Utility, Productivity, Communication or Other», svar nei på alt. Det gir **PEGI 3 / Alle**. **[SJEKK:
Apple har nye aldersnivåer fra 2025, svaret skal fortsatt bli det laveste.]**

**Målgruppe (Google):** 18 år og eldre. Ikke rettet mot barn.

**Reklame:** nei. **Kjøp i appen:** nei.

### Norsk tekst

- **Undertittel (Apple, maks 30):** `Ta bilde. KI foreslår bilaget.` (30)
- **Kort beskrivelse (Google, maks 80):** `Ta bilde av kvitteringen. KI foreslår bokføringen, og du godkjenner.` (68)
- **Reklametekst (Apple, maks 170):** `Ta bilde av kvitteringen. Bokbuzz leser dato, beløp, leverandør og MVA,
  og legger et forslag klart til kontroll. Du godkjenner selv.`
- **Søkeord (Apple, maks 100, komma uten mellomrom):**
  `regnskap,bilag,kvittering,mva,enk,aksjeselskap,bokføring,regnskapsprogram,faktura,utlegg,skanner`
  (ikke bruk navn på andre regnskapsprogram, det er i strid med Apples regler)
- **Lang beskrivelse (maks 4000):**

> Bokbuzz er regnskapsappen for enkeltpersonforetak og aksjeselskap som vil bruke minst mulig tid på bilag.
>
> TA BILDE – FERDIG
> Ta bilde av kvitteringen eller velg en PDF. Bokbuzz leser dato, beløp, leverandør og MVA med kunstig
> intelligens og legger et forslag til bokføring klart under Til kontroll.
>
> DU BESTEMMER
> Bokbuzz bokfører aldri noe på egen hånd. Du ser forslaget ved siden av originalen, retter om nødvendig, og
> bokfører med ett bevisst valg. Alt du gjør, logges, slik bokføringsloven krever.
>
> VIRKER UTEN NETT
> Er du i en kjeller eller på fjellet, venter bilaget trygt på telefonen og sendes av seg selv når nettet er
> tilbake.
>
> ALT SAMLET
> Se hva som venter på kontroll, hva som er bokført, og hvordan året går. Originalbilagene oppbevares i fem år.
>
> TRYGT
> • Data lagres og behandles i EU/EØS
> • Tofaktorinnlogging
> • Ingen reklame og ingen sporing
> • Du kan slette brukeren din i appen
>
> Bokbuzz er i pilot. Faktura, bank, MVA og årsoppgjør finner du på nett på app.bokbuzz.no.
>
> Bokbuzz er programvare. Du fører regnskapet selv, og Bokbuzz gir ikke regnskaps- eller skatteråd.

- **Hva er nytt (første versjon):** `Første versjon av Bokbuzz: ta bilde av bilag, kontroller forslaget og bokfør.`

### English text

- **Subtitle (Apple, max 30):** `Snap receipts. AI drafts them.` (30)
- **Short description (Google, max 80):** `Snap the receipt. AI drafts the bookkeeping entry, and you approve it.` (70)
- **Promotional text:** `Snap the receipt. Bokbuzz reads the date, amount, supplier and VAT, and gets a draft
  ready for your review. You approve every entry yourself.`
- **Keywords:** `bookkeeping,receipts,accounting,vat,norway,sole proprietor,small business,invoice,expenses,scanner`
- **Description:**

> Bokbuzz is the bookkeeping app for Norwegian sole proprietorships (ENK) and limited companies (AS) that want to
> spend as little time as possible on receipts.
>
> SNAP AND DONE
> Take a photo of the receipt or pick a PDF. Bokbuzz uses AI to read the date, amount, supplier and VAT, and puts
> a draft entry in your review queue.
>
> YOU DECIDE
> Bokbuzz never posts anything on its own. You see the draft next to the original, fix it if needed, and post it
> yourself. Everything is logged, as Norwegian bookkeeping law requires.
>
> WORKS OFFLINE
> No signal? The receipt waits safely on your phone and uploads by itself when you are back online.
>
> SAFE
> • Data stored and processed in the EU/EEA
> • Two-factor sign-in
> • No ads and no tracking
> • Delete your account in the app
>
> The app is in Norwegian. Bokbuzz is software: you keep your own books, and Bokbuzz does not give accounting or
> tax advice.

### Skjermbilder

Ferdige utkast ligger i prosjektmappen `butikk/` (norsk og engelsk overskrift), laget med
`frontend/store/lag-butikkbilder.mjs` i det rike utseendet (krem, Instrument Serif med kursiv, skumringsbånd):

| Butikk | Størrelse | Antall | Fil |
|---|---|---|---|
| Apple, iPhone 6,9" (påkrevd, Apple skalerer ned til mindre iPhones) | 1320 × 2868 | 5 (maks 10) | `butikk/<språk>/apple-6.9/1–5.png` |
| Apple, iPad | Ikke nødvendig, iPad er slått av | | |
| Google, telefon | 1080 × 1920 | 5 (min 2, maks 8) | `butikk/<språk>/google-telefon/1–5.png` |
| Google, feature graphic (påkrevd) | 1024 × 500 | 1 | `butikk/<språk>/google-feature-graphic-1024x500.png` |
| Google, ikon (påkrevd) | 512 × 512 | 1 | `frontend/public/icon-512.png` |

Rekkefølge: 1 Ta bilde av kvitteringen, 2 KI foreslår – du bestemmer, 3 Alt samlet til kontroll,
4 Virker også uten nett, 5 Regnskap for ENK og AS.

**Viktig:** utkastene er laget fra skjermbilder av nettappen med demodata (fra designrundene). Før innsending tas
nye skjermbilder fra den ferdige app-versjonen (iPhone-simulator 6,9" og en Android-telefon), og skriptet kjøres
på nytt:

    cd frontend
    node store/lag-butikkbilder.mjs <mappe med nye skjermbilder> <utmappe>

Demodataene skal være oppdiktede selskaper og personer. Ikke vis ekte kunder.

## 6. Personvernskjemaene

### Apple «App Privacy» (Personvernetiketten)

Sporing: **Nei**. Alle typene under er «Linked to the user», ikke brukt til sporing, formål «App Functionality».

| Apple-kategori | Hva | Merk |
|---|---|---|
| Contact Info → Email Address | Innlogging | |
| Contact Info → Name | Brukernavn, ansatte i lønn | |
| Financial Info → Other Financial Info | Beløp, kontonummer, bilag, faktura | |
| User Content → Photos or Videos | Bilder av bilag | Bare de brukeren tar eller velger |
| User Content → Other User Content | PDF-bilag | |
| Identifiers → User ID | Bruker-ID i databasen | |
| Other Data | Fødselsnummer for ansatte (lønn, på nett) | **[SJEKK]** om dette skal under «Sensitive Info» |

Ikke samlet inn: posisjon, kontakter, helse, nettleserhistorikk, søk, kjøp, diagnose og bruksdata
(vi har ikke krasjrapportering eller analyse). Legges det til (for eksempel Sentry), må etiketten oppdateres.

### Google «Data safety»

- Samler appen inn eller deler data? **Ja, samler inn. Deler ikke** (underleverandører som behandler på våre
  vegne, regnes ikke som deling).
- Kryptert under overføring: **Ja**.
- Kan brukeren be om sletting: **Ja**, i appen under Min konto, og på `/support`. Skriv at regnskapsdata
  oppbevares i fem år etter bokføringsloven.
- Datatyper (alle «Påkrevd», formål «Appfunksjonalitet» og «Kontoadministrasjon» for e-post):
  Personlig info → Navn, E-postadresse, Bruker-ID, Annen info (fødselsnummer i lønn).
  Økonomisk info → Annen økonomisk info. Bilder og videoer → Bilder. Filer og dokumenter.
- **Sletting av konto (påkrevd URL):** `https://app.bokbuzz.no/support` (beskriver hvordan) **[SJEKK at Google
  godtar en side som forklarer slettingen, eller lag en egen side med skjema]**.
- **Financial features declaration:** Google krever at alle apper svarer. Bokbuzz har ikke lån, betaling,
  investering eller krypto. Svar «My app doesn't provide any financial features», med mindre skjemaet har et eget
  valg for regnskap. **[SJEKK]**
- Andre skjema: Helse – nei. Offentlig app – nei. Nyhetsapp – nei. Reklame – nei.

## 7. Til den som tester appen hos Apple og Google

- Lag en egen demokonto med et testselskap og noen bilag. Gi e-post og passord i «App Review Information»
  (Apple) og «App access» (Google).
- Demokontoen er unntatt fra tofaktor (TOTP) med `app_metadata.mfa_exempt = true` i Supabase. Bare vi kan sette
  det (brukeren kan ikke endre `app_metadata`), og det skal bare brukes for demokontoen. Sett det i SQL Editor:
  `update auth.users set raw_app_meta_data = raw_app_meta_data || '{"mfa_exempt": true}' where email = 'demo@bokbuzz.no';`
  Ta det bort igjen med `raw_app_meta_data - 'mfa_exempt'`. Passordet står aldri i repoet.
- Skriv i merknaden: «Ta bilde av en kvittering under Nytt bilag. Bilaget leses av KI og havner under Til kontroll.
  Kontoen kan slettes under Min konto (ikonet øverst til høyre). Bokbuzz er regnskapsprogramvare for norske
  småbedrifter. Brukeren fører regnskapet selv. Appen flytter ikke penger og er ikke en finansiell tjeneste.»
- Til Apple, i tillegg: «Leverandøren er en privatperson som utvikler Bokbuzz alene. Kundene er virksomheter som
  godtar vilkår og databehandleravtale før bruk.» (Ærlig forklaring som kan hjelpe med 5.1.1(ix).)

## 8. Kjente risikoer ved gjennomgangen

- **Apple 5.1.1(ix) (individual i regulert felt):** se punkt 0. Mest sannsynlige grunn til avvisning.
- **Apple 4.2 (minimum functionality):** Apple avviser apper som bare er en nettside. Bokbuzz har ekte kamera,
  kø uten nett og sletting av konto i appen, som taler for godkjenning. Blir den avvist, kan push-varsler
  («bilaget er bokført») være neste steg.
- **Apple 3.1.1 (betaling):** Ikke vis priser, «kjøp» eller lenker til betaling i iOS-appen. Bedrifts­programvare
  som kjøpes utenfor appen er lov, men appen skal ikke lenke til kjøp. **[SJEKK 3.1.3 før betaling kommer.]**
- **Apple 5.1.1(v) (sletting av konto):** finnes under Min konto.
- **Innlogging:** demokontoen må virke hele tiden mens appen er til gjennomgang (Apple 2.1).

## 9. Fra lukket pilot til offentlig lansering

| Uke | Apple | Google | Merk |
|---|---|---|---|
| 0 | Meld deg inn som individual, svar på trader-spørsmålet | Lag personlig konto, ID- og enhetsverifisering | Begge kan ta noen dager |
| 1 | Første bygg via GitHub Actions (punkt 4b) til **TestFlight, interne testere** (inntil 100 personer med tilgang til App Store Connect, ingen gjennomgang hos Apple) | Første .aab til **intern testing** (inntil 100), deretter **lukket test** | Lag demokontoen |
| 1 | Send samme bygg til **TestFlight, eksterne testere** (offentlig lenke). Første bygg går gjennom Apples beta-gjennomgang. **Her får vi første signal om 5.1.1(ix).** | Rekrutter **minst 12, helst 15–20** testere (pilotkunder, familie, venner med Android) til lukket test. De melder seg på via en lenke | Testere må ha Android og en Google-konto |
| 1–3 | Pilotkundene bruker appen. Rett feil, nye bygg til TestFlight | **14 sammenhengende dager** med minst 12 påmeldte. Be testerne åpne appen flere ganger og sende et bilag | Google ser på om testerne faktisk bruker appen |
| 3 | Ta nye skjermbilder fra appen, kjør skriptet, fyll ut butikkoppføringen | *Apply for production*. Svar på spørsmålene med det testerne sa og hva som ble rettet | Google svarer vanligvis innen 7 dager |
| 4 | **Send til App Store-gjennomgang** (vanligvis 1–3 dager). Velg «manuell publisering», så du bestemmer dagen | Produksjon: start med **trinnvis utrulling** (for eksempel 20 %) | |
| 4–5 | Publiser når begge er godkjent | Øk til 100 % | Samme dag i begge butikker |

Hvis Apple avviser etter 5.1.1(ix) i uke 1 eller 4: Google-sporet fortsetter som privatperson. For Apple starter
plan B i punkt 0 (AS, D-U-N-S, organisasjonskonto, App Transfer). Det tar typisk 2–4 uker.

## Kilder (lest 30.11.2026)

- Google: krav til testing for nye personlige kontoer – support.google.com/googleplay/android-developer/answer/14151465
- Google: velg kontotype og hvem som må være organisasjon – …/answer/13634885 og …/answer/10788890
- Google: enhetsverifisering – …/answer/14316361
- Google: finansielle tjenester og erklæringen – …/answer/9876821 og …/answer/13849271
- Google: trader-status – …/answer/14659200
- Apple: App Review Guidelines (2.1, 3.1, 4.2, 5.1.1) – developer.apple.com/app-store/review/guidelines/
- Apple: EU Digital Services Act trader – developer.apple.com/help/app-store-connect/manage-compliance-information/
