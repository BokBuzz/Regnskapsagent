"""Røyktest av KI-oppsettet etter at Google Cloud er satt opp:

    BOKBUZZ_AI_PROVIDER=vertex BOKBUZZ_GCP_PROJECT=<prosjekt> python -m bokbuzz.ai.smoke

Sender en oppdiktet kvittering (ingen kundedata), som tekst og som PDF, til standard- og
eskaleringsmodellen på EU-endepunktet, og viser svaret, kontrollen, tokenbruk og kostnad.
Bekrefter at modell-ID-ene finnes og at tjenestekontoen har tilgang. Samme test kan kjøres
fra appen med «Test KI-en» under Oversikt."""

from __future__ import annotations

import logging
import sys

from ..config import get_settings
from ..wiring import build_router
from .selftest import report, run_selftest


def main() -> int:
    logging.basicConfig(level=logging.INFO)
    settings = get_settings()
    print(f"Leverandør: {settings.ai_provider}, region: {settings.vertex_location}")
    results = run_selftest(build_router(settings))
    print(report(results))
    return 0 if all(r.ok for r in results) else 1


if __name__ == "__main__":
    sys.exit(main())
