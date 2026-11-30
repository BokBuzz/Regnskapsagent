# Publisere Bokbuzz på bokbuzz.no

Målet er tre adresser, alle med HTTPS:

| Adresse | Hva | Cloud Run-tjeneste |
|---|---|---|
| `https://app.bokbuzz.no` | Nettappen, også `/personvern` og `/support` som Apple og Google krever | `bokbuzz-web` |
| `https://api.bokbuzz.no` | API-et. Mobilappen og nettappen snakker med dette | `bokbuzz-api` |
| `https://bokbuzz.no` og `www` | Sendes videre til `app.bokbuzz.no` | `bokbuzz-web` |

Alt er beskrevet i `infra/terraform`. Google lager og fornyer SSL-sertifikatene selv når DNS peker riktig.
**Kostnad:** nettappen skalerer til null og koster i praksis ingenting med lite trafikk. Domenekoblinger og
sertifikater er gratis.

Du gjør fem ting selv. Ingen passord eller nøkler skal limes inn i chat.

## 1. Bekreft at du eier bokbuzz.no hos Google (ca. 10 min)

Bruk **samme Google-konto** som du kjører Terraform med.

1. Gå til <https://search.google.com/search-console>, velg **Legg til eiendom → Domene**, skriv `bokbuzz.no`.
2. Google viser en TXT-post, `google-site-verification=…`. Kopier den.
3. Logg inn på domene.no → **Mine domener → bokbuzz.no → DNS-innstillinger** og legg til:
   - Type `TXT`, navn/vert `@` (eller tomt), verdi: teksten fra Google.
4. Tilbake i Search Console: trykk **Bekreft**. Kan ta fra noen minutter til et par timer.

## 2. Kjør Terraform (ca. 5 min)

I Cloud Shell, i samme mappe som før:

```bash
cd ~/Regnskapsagent && git pull
cd infra/terraform
terraform plan      # skal vise ny tjeneste bokbuzz-web, 4 domenekoblinger og endret CORS/APP_URL på API-et
terraform apply
terraform output dns_records
```

Dette lager nettapp-tjenesten, kobler domenene og setter `https://app.bokbuzz.no` inn i CORS for API-et.
Feiler domenekoblingene med «domain not verified», er ikke steg 1 ferdig. Vent og kjør `terraform apply` igjen.

## 3. Legg inn DNS-postene hos domene.no

`terraform output dns_records` viser nøyaktig hva som skal inn. Vanligvis er det dette:

| Type | Navn/vert | Verdi |
|---|---|---|
| CNAME | `app` | `ghs.googlehosted.com.` |
| CNAME | `api` | `ghs.googlehosted.com.` |
| CNAME | `www` | `ghs.googlehosted.com.` |
| A | `@` | `216.239.32.21` |
| A | `@` | `216.239.34.21` |
| A | `@` | `216.239.36.21` |
| A | `@` | `216.239.38.21` |
| AAAA | `@` | `2001:4860:4802:32::15` |
| AAAA | `@` | `2001:4860:4802:34::15` |
| AAAA | `@` | `2001:4860:4802:36::15` |
| AAAA | `@` | `2001:4860:4802:38::15` |

- Fjern andre A/AAAA-poster på `@` og `www` (f.eks. en parkeringsside fra domene.no).
- **Ikke** rør MX-poster (e-post) eller TXT-posten fra steg 1.

Sertifikatene lages automatisk når postene er synlige, vanligvis innen 15–60 minutter, noen ganger inntil 24 timer.
Status: Cloud Console → **Cloud Run → Domenekoblinger** (grønn hake = klart).

## 4. Rull ut nettappen

1. GitHub → **Settings → Secrets and variables → Actions → Variables**: sjekk at `APP_SUPABASE_ANON_KEY` finnes
   (Supabase → Project Settings → API Keys → *publishable*-nøkkelen; den er offentlig og ligger i nettleseren).
   `APP_API_URL` kan stå tom; da brukes `https://api.bokbuzz.no`.
2. **Actions → Deploy → Run workflow** på `main`. Den bygger både API og nettapp og sjekker `/personvern`.
   Etter dette rulles nettappen ut ved hver merge til `main`.

## 5. Supabase-innlogging

Supabase → **Authentication → URL Configuration**:

- **Site URL:** `https://app.bokbuzz.no`
- **Redirect URLs:** legg til `https://app.bokbuzz.no/**`

## Sjekk at alt virker

- <https://app.bokbuzz.no/personvern> og <https://app.bokbuzz.no/support> åpner uten innlogging.
- <https://api.bokbuzz.no/health> svarer.
- <https://bokbuzz.no> sender deg til app.bokbuzz.no.
- Logg inn på app.bokbuzz.no og åpne et selskap (da virker CORS mot API-et).

## Gjenstår etterpå

- Fyll ut feltene i `[hakeparentes]` i `frontend/src/lib/provider.ts` (navn, adresse, e-post). De vises på
  `/support` og `/personvern`.
- E-postadressene `support@bokbuzz.no` og `personvern@bokbuzz.no` må finnes og leses (e-post hos domene.no
  eller en annen leverandør; da får du MX-poster derfra).
