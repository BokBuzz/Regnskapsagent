"""Lokalt forsøk på testdata. Egen testdatabase og lokal nettleser. Ingen eksterne modellkall."""

import io
import os
import threading
import uuid
from datetime import date
from pathlib import Path

import uvicorn
from conftest import (
    DB_URL,
    JWT_SECRET,
    Database,
    FakeModel,
    LocalStorage,
    ModelRouter,
    Services,
    Settings,
    TokenVerifier,
    create_app,
    post_manual,
    random_orgnr,
    simple_draft,
    token_for,
)
from PIL import Image, ImageDraw, ImageFont
from playwright.sync_api import sync_playwright
from test_proposals import receipt, run_jobs
from test_vat_return import sale

if __name__ != "__main__" or not __debug__:
    raise SystemExit("Kjør via lokal_test.py med en vanlig Python-tolk.")
path = Path.cwd()
if (
    not path.name.startswith("bbtest-")
    or not (path / "db" / "postmaster.pid").is_file()
    or DB_URL != f"host=127.0.0.1 port={os.environ.get('PGPORT')} dbname=bokbuzz_test"
):
    raise SystemExit("Mangler den isolerte databasen fra lokal_test.py.")
Path("qa").mkdir()
settings = Settings(
    environment="test",
    database_url=DB_URL,
    supabase_jwt_secret=JWT_SECRET,
    cors_origins=["http://127.0.0.1:9024"],
)
user = uuid.uuid4()
db = Database(DB_URL, "bokbuzz_app")
worker = Database(DB_URL, "bokbuzz_worker")
storage = LocalStorage("testdocs")
api = create_app(
    Services(
        settings=settings, db=db, storage=storage, verifier=TokenVerifier(settings)
    )
)
server = uvicorn.Server(
    uvicorn.Config(
        api, host="127.0.0.1", port=9023, log_level="error", access_log=False
    )
)
threading.Thread(target=server.run, daemon=True).start()
with db.tx(user) as conn:
    cid = conn.execute(
        "select bokbuzz.create_company_v2(%s,%s,'ENK',array['taxi'],true) as id",
        [random_orgnr(), "Fjordglimt Transport"],
    ).fetchone()["id"]
    conn.execute("select bokbuzz.open_fiscal_year(%s, 2026)", [cid])
for month in range(1, 13):
    post_manual(
        db, cid, user, sale(1000000 + (month * 174672) % 870000, date(2026, month, 4))
    )
    post_manual(
        db,
        cid,
        user,
        simple_draft(980000 + (month * 96721) % 560000, date(2026, month, 7)),
    )


def image(n, name):
    im = Image.new("RGB", (470, 570), "#ffffff")
    d = ImageDraw.Draw(im)
    for j, s in enumerate(
        [
            name,
            "K V I T T E R I N G",
            "10.03.2026    /    nr. 00" + str(n),
            "--------------------------------",
            "Lading                   500,00",
            "25 % mva                 125,00",
            "--------------------------------",
            "Betalt med kort          625,00",
            "",
            "EKSEMPEL • KUN FOR TEST",
        ]
    ):
        d.text(
            (34, 40 + j * 49),
            s,
            fill="#172329",
            font=ImageFont.truetype(
                "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf", 20 if j else 28
            ),
        )
    bb = io.BytesIO()
    im.save(bb, "PNG")
    return bb.getvalue()


with sync_playwright() as pw:
    br = pw.chromium.launch(
        headless=True, executable_path=os.getenv("BOKBUZZ_TEST_CHROMIUM") or None
    )
    p = br.new_page(
        viewport={"width": 1440, "height": 960}, locale="nb-NO", reduced_motion="reduce"
    )
    p.set_default_timeout(15000)
    js_errors = []
    p.on("pageerror", lambda e: js_errors.append(str(e)[:120]))
    p.on(
        "response",
        lambda r: (
            print("HTTP", r.status, r.url.split("/")[-1][:40])
            if r.status >= 400
            else None
        ),
    )
    p.route(
        "**/*",
        lambda r: (
            r.continue_()
            if r.request.url.startswith(
                ("http://127.0.0.1:9023/", "http://127.0.0.1:9024/", "blob:", "data:")
            )
            else r.abort()
        ),
    )
    p.goto("http://127.0.0.1:9024")
    p.locator("textarea").fill(token_for(user))
    p.get_by_role("button", name="Logg inn").click()
    p.get_by_text("Beregnet rest").wait_for()
    base = f"http://127.0.0.1:9024/c/{cid}/"

    def capture(tag):
        p.evaluate("document.fonts.ready")
        p.wait_for_timeout(300)
        w = p.evaluate("document.documentElement.scrollWidth - innerWidth")
        print(tag, "overflow", w)
        assert w == 0, tag
        p.screenshot(path="qa/" + tag + ".jpg", quality=91, full_page=True)
        if "390" in tag:
            p.screenshot(path="qa/" + tag + "view.jpg", quality=93)

    def go(area):
        p.goto(base + area, wait_until="networkidle")

    def send(n, name):
        p.locator("input[type=file]").last.set_input_files(
            {
                "name": f"eksempel-{n}.png",
                "mimeType": "image/png",
                "buffer": image(n, name),
            }
        )
        p.get_by_text("Mottatt. KI-en leser bilaget nå.", exact=True).wait_for()
        ex = receipt(
            supplier_name=name,
            lines=[
                {
                    "description": "Lading",
                    "net_amount_ore": 50000,
                    "vat_amount_ore": 12500,
                    "account": "7000",
                    "vat_code": "1",
                }
            ],
        )
        run_jobs(
            worker,
            storage,
            ModelRouter(FakeModel("lite", ex), FakeModel("strong", ex)),
            cid,
        )

    for i, name in enumerate(["Nordlys Lading", "Nordlys Lading", "Fjord Energi"]):
        go("opplasting")
        send(i + 1, name)
    go("oversikt")
    capture("oversikt")
    p.get_by_role("button", name="Vis beregning").click()
    p.get_by_text("Bokført bank og kontanter", exact=True).wait_for()
    p.get_by_role("button", name="Skjul beregning").click()
    p.get_by_role("button", name="Vis tabell").click()
    p.get_by_role("columnheader", name="Resultat").wait_for()
    p.get_by_role("button", name="Vis diagram").click()
    link = p.locator('.due-row[href*="/mva?"]').first
    href = link.get_attribute("href")
    assert href and "/mva?year=" in href
    link.click()
    p.locator("[role=tab][aria-selected=true]").wait_for()
    term = int(href.split("term=")[1])
    assert p.get_by_role("tab").nth(term - 1).get_attribute("aria-selected") == "true"
    assert p.get_by_label("År", exact=True).input_value() == href.split("year=")[1][:4]
    print("MVA-lenken viser rett termin og år")
    p.keyboard.press("Control+k")
    p.get_by_role("combobox", name="Søk i menyen").fill("saldobalanse")
    p.keyboard.press("Enter")
    p.wait_for_url(base + "rapport")
    go("innboks")
    capture("innboks")
    assert p.get_by_text("Mulig duplikat", exact=True).count() == 2
    p.locator("input[type=search]").fill("Fjord")
    assert p.get_by_text("Nordlys Lading", exact=True).count() == 0
    p.get_by_text("Fjord Energi", exact=True).click()
    p.get_by_text("Du bokfører", exact=True).wait_for()
    p.wait_for_timeout(400)
    capture("kontroll")
    assert p.locator(".check.confirm input").is_enabled()
    button = p.get_by_role("button", name="Bokfør 625")
    assert button.is_disabled()
    p.locator(".check.confirm input").check()
    assert button.is_enabled()
    p.get_by_role("button", name="Legg til MVA-linje").click()
    assert button.is_disabled()
    p.locator("#amt1").fill("500")
    p.locator("#acc1").select_option("7000")
    p.locator("#amt0").fill("200")
    p.get_by_role("button", name="Fjern linje").first.click()
    print(
        "Remaining row",
        p.locator("#amt0").input_value(),
        "expected 500",
        "sum",
        p.locator(".total-bar").inner_text(),
    )
    assert p.locator("#amt0").input_value().startswith("500")

    p.locator(".check.confirm input").check()
    with p.expect_response(lambda r: r.url.endswith("/approve")) as r:
        button.click()
    assert r.value.status == 200
    p.get_by_text("Bokført som bilag").wait_for()
    with db.tx(user) as conn:
        n = conn.execute(
            "select count(*) n from bokbuzz.vouchers where company_id=%s and document_id is not null",
            [cid],
        ).fetchone()["n"]
        assert n == 1
    print("END TO END OK, 1 document voucher")
    for tag in ["rapport", "mva", "bank", "faktura", "opplasting", "lonn"]:
        go(tag)
        capture(tag)
    for width in [390, 340]:
        p.set_viewport_size({"width": width, "height": 844})
        for tag in ["oversikt", "innboks", "opplasting", "mva"]:
            go(tag)
            capture(tag + str(width))
        go("innboks")
        p.get_by_text("Nordlys Lading", exact=True).first.click()
        p.get_by_text("Du bokfører", exact=True).wait_for()
        capture("kontroll" + str(width))
    p.set_viewport_size({"width": 390, "height": 844})
    p.emulate_media(color_scheme="dark")
    go("oversikt")
    capture("oversikt-mork")
    p.screenshot(path="qa/oversikt-mork-view.jpg", quality=93)
    p.emulate_media(color_scheme="light")
    go("opplasting")
    # Velg en PNG som utløste den gamle komprimeringen på 1,5 MiB.
    png = io.BytesIO()
    with Image.open(io.BytesIO(image(6, "Fjord Energi"))) as im:
        im.resize((940, 1140)).save(png, format="PNG", compress_level=0)
    buf = png.getvalue()
    assert 1.5 * 1024**2 < len(buf) < 15 * 1024**2
    endpoint = f"http://127.0.0.1:9023/companies/{cid}/documents"

    def refusal(r):
        if r.request.method == "POST":
            r.fulfill(
                status=413,
                headers={"access-control-allow-origin": "http://127.0.0.1:9024"},
                json={"message": "For stort bilde i testen."},
            )
        else:
            r.continue_()

    p.route(endpoint, refusal)
    p.locator("input[type=file]").last.set_input_files(
        {"name": "stort-bilde.png", "mimeType": "image/png", "buffer": buf}
    )
    p.locator("[role=alert]").filter(has_text="Ikke sendt").wait_for()
    p.reload(wait_until="networkidle")
    p.locator("[role=alert]").filter(has_text="Ikke sendt").wait_for()
    p.screenshot(path="qa/avvist.jpg", quality=93, full_page=True)
    with p.expect_download() as downloaded:
        p.get_by_role("button", name="Last ned kopi").click()
    assert downloaded.value.path().read_bytes() == buf
    p.unroute(endpoint, refusal)
    with p.expect_response(
        lambda r: r.url == endpoint and r.request.method == "POST"
    ) as resp:
        p.get_by_role("button", name="Prøv køen igjen").click()
    assert resp.value.status in (200, 201)
    p.get_by_role("button", name="Last ned kopi").wait_for(state="detached")
    doc_id = resp.value.json()["id"]
    run_jobs(worker, storage, ModelRouter(FakeModel("lite", receipt()), FakeModel("strong", receipt())), cid)
    downloaded_original = p.request.get(
        f"{endpoint}/{doc_id}/content",
        headers={"Authorization": f"Bearer {token_for(user)}"},
    )
    assert downloaded_original.status == 200 and downloaded_original.body() == buf
    assert not js_errors, js_errors
    print("413, reload, identical download, explicit retry and server copy OK")
    br.close()
server.should_exit = True
db.close()
worker.close()
