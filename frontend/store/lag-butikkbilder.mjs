// Lager skjermbilder og grafikk til App Store og Google Play i det rike Bokbuzz-utseendet.
//
//   node store/lag-butikkbilder.mjs <mappe med skjermbilder fra appen> <utmappe>
//
// Kildebildene er skjermbilder av appen tatt med 390 px bredde og skala 3 (1170 px bredt), som i
// prosjektmappen design-rik/ og fase9/. Bytt dem ut med bilder fra den ferdige app-versjonen før innsending:
// Apple og Google krever at skjermbildene viser appen slik den faktisk er.
// Krever Playwright med Chromium (ikke en avhengighet i package.json).
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";

// Playwright lastes med require, så en global installasjon (NODE_PATH) også virker.
const { chromium } = createRequire(import.meta.url)("playwright");

const [src = "../store-kilde", out = "../store-ut"] = process.argv.slice(2);
const fonts = pathToFileURL(resolve("node_modules/@fontsource")).href;
const jakarta = pathToFileURL(resolve("node_modules/@fontsource-variable/plus-jakarta-sans/files")).href;
const icon = pathToFileURL(resolve("public/icon-512.png")).href;
const img = (f) => pathToFileURL(resolve(src, f)).href;

// Fem skjermbilder. top = hvor i kildebildet visningen starter (piksler i kildebildet).
const SHOTS = [
  { file: "design-rik/m-opplaster.png", top: 0,
    no: ["Ta bilde av", "kvitteringen."], noSub: "Bokbuzz leser dato, beløp, leverandør og MVA.",
    en: ["Snap the", "receipt."], enSub: "Bokbuzz reads the date, amount, supplier and VAT." },
  { file: "design-rik/m-forslag-full.png", top: 2690,
    no: ["KI foreslår.", "Du bestemmer."], noSub: "Konto og MVA-kode er fylt ut. Du kontrollerer og bokfører.",
    en: ["AI suggests.", "You decide."], enSub: "Account and VAT code are filled in. You check and post." },
  { file: "design-rik/m-kontroll.png", top: 0,
    no: ["Alt samlet", "til kontroll."], noSub: "Se hva som venter, og hva som trenger en titt.",
    en: ["Everything", "ready to review."], enSub: "See what is waiting and what needs a second look." },
  { file: "fase9/3-sendt.png", top: 0,
    no: ["Virker også", "uten nett."], noSub: "Bilagene venter trygt på telefonen og sendes av seg selv.",
    en: ["Works", "offline too."], enSub: "Receipts wait safely on the phone and upload by themselves." },
  { file: "design-rik/m-login.png", top: 0,
    no: ["Regnskap for", "ENK og AS."], noSub: "Du tar bildet. KI gjør forarbeidet. Du bokfører.",
    en: ["Bookkeeping for", "small businesses."], enSub: "You take the photo. AI does the groundwork. You post." },
];

// Størrelser: Apple 6,9" iPhone (krav) og Google Play telefon (9:16).
const SIZES = [
  { name: "apple-6.9", w: 1320, h: 2868 },
  { name: "google-telefon", w: 1080, h: 1920 },
];

const css = `
@font-face { font-family: "Instrument Serif"; font-style: normal;
  src: url(${fonts}/instrument-serif/files/instrument-serif-latin-400-normal.woff2) format("woff2"); }
@font-face { font-family: "Instrument Serif"; font-style: italic;
  src: url(${fonts}/instrument-serif/files/instrument-serif-latin-400-italic.woff2) format("woff2"); }
@font-face { font-family: "Jakarta"; font-weight: 200 800;
  src: url(${jakarta}/plus-jakarta-sans-latin-wght-normal.woff2) format("woff2-variations"); }
* { margin: 0; box-sizing: border-box; }
body { background: #faf7f1; color: #1b1814; font-family: Jakarta, sans-serif; overflow: hidden; }
.dusk { background:
  repeating-linear-gradient(90deg, rgba(0,0,0,0) 0 22px, rgba(0,0,0,.18) 22px 26px),
  radial-gradient(120% 90% at 85% 110%, #f4c97a 0%, rgba(244,201,122,0) 55%),
  linear-gradient(170deg, #1c2a33 0%, #3d3a3a 40%, #8a5a30 75%, #d79a4a 100%); }
`;

function shotHtml(s, size, lang) {
  const k = size.w / 1320; // alt skaleres fra Apple-størrelsen
  const phoneW = Math.round((size.h / size.w > 2 ? 1000 : 640 / 0.82) * k);
  const scale = phoneW / 1170;
  const [a, b] = s[lang];
  return `<!doctype html><html><head><meta charset="utf-8"><style>${css}
    .wrap { width:${size.w}px; height:${size.h}px; position:relative; }
    .band { position:absolute; left:0; right:0; bottom:0; height:${Math.round(size.h * 0.42)}px; }
    .head { padding:${Math.round(150 * k)}px ${Math.round(110 * k)}px 0; }
    .brand { display:flex; align-items:center; gap:${Math.round(18 * k)}px; font-family:"Instrument Serif";
      font-size:${Math.round(56 * k)}px; margin-bottom:${Math.round(70 * k)}px; }
    .brand img { width:${Math.round(64 * k)}px; height:${Math.round(64 * k)}px; border-radius:${Math.round(15 * k)}px; }
    h1 { font-family:"Instrument Serif"; font-weight:400; font-size:${Math.round(150 * k)}px; line-height:.98;
      letter-spacing:-.01em; }
    h1 em { color:#8a5a30; }
    p { font-size:${Math.round(44 * k)}px; color:#776e63; margin-top:${Math.round(36 * k)}px; max-width:${Math.round(1000 * k)}px;
      line-height:1.35; }
    .phone { position:absolute; left:50%; transform:translateX(-50%); top:${Math.round((size.h / size.w > 2 ? 900 : 760) * k)}px;
      width:${phoneW + Math.round(36 * k)}px; padding:${Math.round(18 * k)}px; padding-bottom:0; background:#1b1814;
      border-radius:${Math.round(96 * k)}px ${Math.round(96 * k)}px 0 0;
      box-shadow:0 ${Math.round(40 * k)}px ${Math.round(120 * k)}px -${Math.round(30 * k)}px rgba(27,24,20,.55); }
    .screen { width:${phoneW}px; height:${size.h}px; overflow:hidden; border-radius:${Math.round(80 * k)}px ${Math.round(80 * k)}px 0 0;
      background:#faf7f1; }
    .screen img { width:${phoneW}px; display:block; transform:translateY(-${Math.round(s.top * scale)}px); }
  </style></head><body><div class="wrap">
    <div class="band dusk"></div>
    <div class="head">
      <div class="brand"><img src="${icon}">Bokbuzz</div>
      <h1>${a}<br><em>${b}</em></h1>
      <p>${s[lang + "Sub"]}</p>
    </div>
    <div class="phone"><div class="screen"><img src="${img(s.file)}"></div></div>
  </div></body></html>`;
}

const featureHtml = (lang) => `<!doctype html><html><head><meta charset="utf-8"><style>${css}
  .wrap { width:1024px; height:500px; display:flex; align-items:center; padding:0 72px; gap:44px; color:#faf7f1; }
  img { width:150px; height:150px; border-radius:34px; box-shadow:0 20px 60px -20px rgba(0,0,0,.6); }
  h1 { font-family:"Instrument Serif"; font-weight:400; font-size:92px; line-height:1; }
  h1 em { color:#f4c97a; }
  p { font-size:28px; opacity:.85; margin-top:16px; }
</style></head><body><div class="wrap dusk"><img src="${icon}"><div>
  <h1>Bokbuzz</h1>
  <p>${lang === "no" ? "Ta bilde av kvitteringen. Bokbuzz gjør resten klart." : "Snap the receipt. Bokbuzz gets the rest ready."}</p>
</div></div></body></html>`;

// Siden må åpnes som fil (ikke setContent), ellers får den ikke lov å laste bilder og skrifter fra disk.
async function render(page, html, path) {
  const tmp = resolve(out, "_tmp.html");
  writeFileSync(tmp, html);
  await page.goto(pathToFileURL(tmp).href, { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path });
}

const browser = await chromium.launch();
for (const lang of ["no", "en"]) {
  for (const size of SIZES) {
    const dir = join(out, lang, size.name);
    mkdirSync(dir, { recursive: true });
    const page = await browser.newPage({ viewport: { width: size.w, height: size.h }, deviceScaleFactor: 1 });
    for (const [i, s] of SHOTS.entries()) {
      await render(page, shotHtml(s, size, lang), join(dir, `${i + 1}.png`));
    }
    await page.close();
  }
  const page = await browser.newPage({ viewport: { width: 1024, height: 500 }, deviceScaleFactor: 1 });
  await render(page, featureHtml(lang), join(out, lang, "google-feature-graphic-1024x500.png"));
  await page.close();
}
await browser.close();
rmSync(resolve(out, "_tmp.html"), { force: true });
console.log("Ferdig:", resolve(out));
