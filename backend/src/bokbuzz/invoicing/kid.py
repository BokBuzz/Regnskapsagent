"""KID (kundeidentifikasjon) for innbetalinger, med MOD10-kontrollsiffer (Luhn)."""

from __future__ import annotations

KID_BODY_LENGTH = 7  # fakturanummer fylt ut med nuller; KID blir 8 siffer


def mod10(digits: str) -> int:
    """Kontrollsiffer etter MOD10 (Luhn), slik bankene bruker for KID."""
    total = 0
    for i, ch in enumerate(reversed(digits)):
        d = int(ch)
        if i % 2 == 0:
            d *= 2
            if d > 9:
                d -= 9
        total += d
    return (10 - total % 10) % 10


def kid_for_invoice(number: int) -> str:
    if number <= 0:
        raise ValueError("Fakturanummer må være positivt")
    body = str(number).zfill(KID_BODY_LENGTH)
    return body + str(mod10(body))


def valid_kid(kid: str) -> bool:
    return kid.isdigit() and len(kid) >= 2 and mod10(kid[:-1]) == int(kid[-1])
