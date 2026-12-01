"""Selvtest av KI-en med et oppdiktet bilag (ingen kundedata).

Brukes av `python -m bokbuzz.ai.smoke` og av knappen «Test KI-en» i appen
(jobben `ai_selftest`, som kjøres av arbeideren med samme oppsett og tjenestekonto
som ekte bilag). Tester både tekst og PDF, fordi bilag oftest kommer som PDF eller bilde."""

from __future__ import annotations

import time
from dataclasses import dataclass

from ..ledger.money import oslo_today
from ..proposals.prompt import SYSTEM, build_prompt
from ..proposals.schema import Extraction, response_schema
from ..proposals.validation import validate
from .base import ModelRequest, ModelRouter, SuggestionModel

SYNTHETIC_RECEIPT = """KVITTERING
Testbensin AS  Org.nr 923609016 MVA
Dato: 15.03.2026  Kl 14:02
Diesel 32,10 l                 625,00
Herav MVA 25 %                 125,00
SUM NOK                        625,00
Betalt med kort (bank)
"""

ACCOUNTS = [
    {"number": "7000", "name": "Drivstoff og lading", "account_type": "expense", "default_vat_code": "1"},
    {"number": "7090", "name": "Annen kostnad bil", "account_type": "expense", "default_vat_code": "1"},
    {"number": "7790", "name": "Annen driftskostnad", "account_type": "expense", "default_vat_code": "1"},
]
VAT = [{"code": "1", "rate_bp": 2500, "description": "Fradrag for inngående MVA, alminnelig sats"},
       {"code": "0", "rate_bp": 0, "description": "Ingen MVA-behandling"}]
EXPECTED_TOTAL_ORE = 62500


def synthetic_pdf(text: str = SYNTHETIC_RECEIPT) -> bytes:
    """En liten, gyldig PDF med kvitteringsteksten (uten eksterne biblioteker)."""
    def esc(s: str) -> str:
        return s.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")

    lines = text.strip().splitlines()
    stream = "BT /F1 11 Tf 50 780 Td 14 TL " + " ".join(f"({esc(ln)}) Tj T*" for ln in lines) + " ET"
    data = stream.encode("latin-1")
    objs = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >>"
        b" /Contents 5 0 R >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>",
        b"<< /Length " + str(len(data)).encode() + b" >>\nstream\n" + data + b"\nendstream",
    ]
    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for i, body in enumerate(objs, start=1):
        offsets.append(len(out))
        out += f"{i} 0 obj\n".encode() + body + b"\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode()
    out += b"".join(f"{o:010d} 00000 n \n".encode() for o in offsets)
    out += f"trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    return bytes(out)


@dataclass
class StepResult:
    model: str
    kind: str
    ok: bool
    seconds: float
    detail: str

    def line(self) -> str:
        return f"{'OK  ' if self.ok else 'FEIL'} {self.model} · {self.kind} · {self.seconds:.1f} s · {self.detail}"


def _step(model: SuggestionModel, router: ModelRouter, kind: str, content: bytes, mime: str) -> StepResult:
    request = ModelRequest(system=SYSTEM, prompt=build_prompt(ACCOUNTS, VAT), content=content,
                           mime_type=mime, response_schema=response_schema())
    start = time.monotonic()
    try:
        resp = model.generate(request)
        ex = Extraction.model_validate_json(resp.text)
    except Exception as exc:  # noqa: BLE001 - vi vil vise alt som går galt
        return StepResult(model.name, kind, False, time.monotonic() - start, f"{type(exc).__name__}: {exc}"[:900])
    seconds = time.monotonic() - start
    errors, _ = validate(ex, accounts={a["number"]: a for a in ACCOUNTS},
                         vat_rates={v["code"]: (v["rate_bp"], "input" if v["code"] == "1" else "none")
                                    for v in VAT}, today=oslo_today())
    cost = router.cost(model.name, resp.usage) / 1e6
    detail = (f"leverandør «{ex.supplier_name}», sum {ex.total_amount_ore / 100:.2f} kr, "
              f"konto {ex.lines[0].account}, {resp.usage.get('input_tokens', 0)}+"
              f"{resp.usage.get('output_tokens', 0)} tokens, {cost:.5f} USD")
    if ex.total_amount_ore != EXPECTED_TOTAL_ORE:
        return StepResult(model.name, kind, False, seconds, "Feil sum lest. " + detail)
    if errors:
        return StepResult(model.name, kind, False, seconds,
                          "Svaret besto ikke kontrollen: " + ", ".join(e.code for e in errors) + ". " + detail)
    return StepResult(model.name, kind, True, seconds, detail)


def run_selftest(router: ModelRouter) -> list[StepResult]:
    results = []
    for model in (router.default, router.escalation):
        results.append(_step(model, router, "tekst", SYNTHETIC_RECEIPT.encode(), "text/plain"))
        results.append(_step(model, router, "PDF", synthetic_pdf(), "application/pdf"))
    return results


def report(results: list[StepResult]) -> str:
    ok = all(r.ok for r in results)
    head = "KI-en fungerer." if ok else "KI-en fungerer ikke som den skal."
    return head + "\n" + "\n".join(r.line() for r in results)
