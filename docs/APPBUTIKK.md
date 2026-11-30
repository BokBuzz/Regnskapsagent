# Bokbuzz i App Store og Google Play

Appen er nettappen pakket med Capacitor 8 (`frontend/ios`, `frontend/android`). Kunden bruker den først og fremst til
å ta bilde av kvitteringen og sende bilaget. Resultat og balanse kan vises, men er ikke hovedsaken.

## 1. Kontoer (eier, gjøres én gang)

| Hva | Pris | Merk |
|---|---|---|
| Apple Developer Program som **organisasjon** | 99 USD i året | Krever D-U-N-S-nummer for selskapet (gratis, tar 1–2 uker). Da står selskapsnavnet som utvikler i App Store |
| Google Play Console som **organisasjon** | 25 USD én gang | Krever D-U-N-S og verifisering av selskapet. Nye personlige kontoer må teste med 12 personer i 14 dager før lansering. Organisasjonskontoer slipper dette |
| Mac med Xcode 26 | | Trengs for å bygge og laste opp iOS-appen. Alternativ: en byggetjeneste i skyen (for eksempel Codemagic eller Ionic Appflow) |
| Android Studio | Gratis | Kan brukes på Windows, Mac eller Linux |

## 2. Før første bygg

1. Kjør migrasjon 0016 i Supabase og `terraform apply` (appens CORS-adresser).
2. Lag `frontend/.env.app` fra `.env.app.example` med adressen til API-et og Supabase (anon-nøkkelen er offentlig).
3. Sett repo-variablene `APP_API_URL`, `APP_SUPABASE_URL` og `APP_SUPABASE_ANON_KEY` i GitHub, så bygger Actions en
   test-APK for hver PR.
4. Supabase Auth: legg til `no.bokbuzz.app://` og `https://localhost` under Redirect URLs hvis innlogging med lenke
   brukes.

## 3. Bygge

    cd frontend
    npm ci
    npm run build:app        # bygger nettappen med .env.app og kopierer den inn i ios/ og android/
    npm run cap:android      # åpner Android Studio: Build > Generate Signed App Bundle (.aab)
    npm run cap:ios          # åpner Xcode: velg team, Product > Archive > Distribute App

- Versjon: øk `versionCode` og `versionName` i `android/app/build.gradle`, og Version og Build i Xcode,
  for hver innsending.
- Android-signeringsnøkkelen (upload key) må tas vare på. Bruk Play App Signing, så kan den byttes om den mistes.
- Nye ikoner: legg nye `assets/icon-*.png` og `assets/splash*.png`, og kjør `npx @capacitor/assets generate`.

## 4. Butikktekster og skjermbilder

- Navn: **Bokbuzz – bilag og regnskap**. Kategori: Business (Apple) og Business (Google). Språk: norsk bokmål.
- Kort tekst: «Ta bilde av kvitteringen. Bokbuzz leser den og fører bilaget for deg.»
- Skjermbilder: iPhone 6,9" (1320 × 2868), iPad hvis appen støtter iPad (slå av iPad i Xcode for første versjon),
  og telefon for Google Play (minst 2). Vis kamera, «Siste bilag», kontrollkøen og resultatet.
- Personvern-URL: `https://app.bokbuzz.no/personvern`. Støtte-URL og e-post kreves også.
- Aldersgrense: 4+ (Apple) og «Alle» (Google). Ingen reklame.

## 5. Personvernskjemaene

| Data | Samles inn | Formål | Koblet til brukeren |
|---|---|---|---|
| E-postadresse | Ja | Innlogging | Ja |
| Bilder og dokumenter (bilag) | Ja | Appens funksjon (regnskap) | Ja |
| Økonomisk informasjon (beløp, bank, faktura) | Ja | Appens funksjon | Ja |
| Navn (ansatte i lønn) | Ja | Appens funksjon | Ja |
| Sporing, reklame, analyse | Nei | | |

Google Play «Data safety»: data krypteres under overføring, og brukeren kan be om sletting (i appen under Min konto).
Merk at regnskapsdata oppbevares i fem år etter bokføringsloven, og si det i skjemaet.

## 6. Til den som tester appen hos Apple og Google

- Lag en egen demokonto med et testselskap og noen bilag. Gi e-post og passord i «App Review Information»
  (Apple) og «App access» (Google).
- Har demokontoen tofaktor (TOTP), må den slås av for denne kontoen, ellers kommer de ikke inn.
- Skriv i merknaden: «Ta bilde av en kvittering under Nytt bilag. Bilaget leses av KI og havner under Til kontroll.
  Kontoen kan slettes under Min konto (ikonet øverst til høyre).»

## 7. Kjente risikoer ved gjennomgangen

- **Apple 4.2 (minimum functionality):** Apple avviser apper som bare er en nettside. Bokbuzz har ekte kamera,
  kø uten nett og sletting av konto i appen, som taler for godkjenning. Blir den avvist, kan push-varsler
  («bilaget er bokført») være neste steg.
- **Apple 3.1.1 (betaling):** Ikke vis priser eller «kjøp» i iOS-appen før betaling er avklart. Bedriftsprogramvare
  som kjøpes utenfor appen er lov, men appen skal ikke lenke til kjøp.
- **Innlogging:** krever appen innlogging, må demokontoen virke hele tiden mens den er til gjennomgang.

## 8. Rekkefølge

1. Intern test: TestFlight (Apple) og intern testing (Google) med 2–5 pilotkunder.
2. Rett feil, oppdater skjermbilder.
3. Send til gjennomgang. Apple bruker vanligvis 1–3 dager, Google noen timer til en uke for nye kontoer.
