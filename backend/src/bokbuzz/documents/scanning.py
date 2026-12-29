"""Virusskanning av opplastede bilag med ClamAV (clamd over TCP, INSTREAM).

Arbeideren skanner hvert nytt bilag før KI leser det. Et infisert bilag settes i karantene: det får
scan_status «infected», blir ikke lest av KI og kan ikke lastes ned. Filen blir liggende i bøtta, fordi
bøtta har oppbevaringslås, men ingen kan hente den ut gjennom appen.

I utvikling uten skanner får bilaget status «not_scanned». Mangler skanneren i produksjon eller svarer ikke clamd,
feiler jobben og prøves igjen senere (bilaget venter i «pending»).
"""

from __future__ import annotations

import logging
import socket
import struct
from dataclasses import dataclass
from typing import Protocol

log = logging.getLogger("bokbuzz.scanning")
CHUNK = 64 * 1024


@dataclass(frozen=True)
class ScanResult:
    clean: bool
    signature: str | None = None


class ScannerUnavailable(RuntimeError):
    pass


class Scanner(Protocol):
    def scan(self, data: bytes) -> ScanResult | None:
        """None betyr at skanning ikke er satt opp."""


class NoScanner:
    def scan(self, data: bytes) -> ScanResult | None:
        return None


class MissingScanner:
    """En manglende skanner må ikke gi tillatelse til modellbehandling av kundebilag."""

    def scan(self, data: bytes) -> ScanResult:
        raise ScannerUnavailable("Bilaget venter på virusskanning. Kontakt brukerstøtte.")


class ClamdScanner:
    def __init__(self, host: str, port: int = 3310, timeout: float = 60.0) -> None:
        self.host, self.port, self.timeout = host, port, timeout

    def scan(self, data: bytes) -> ScanResult:
        try:
            with socket.create_connection((self.host, self.port), timeout=self.timeout) as s:
                s.sendall(b"zINSTREAM\0")
                for i in range(0, len(data), CHUNK):
                    part = data[i:i + CHUNK]
                    s.sendall(struct.pack("!L", len(part)) + part)
                s.sendall(struct.pack("!L", 0))
                reply = b""
                while not reply.endswith(b"\0"):
                    got = s.recv(4096)
                    if not got:
                        break
                    reply += got
        except OSError as e:
            raise ScannerUnavailable(f"clamd svarer ikke: {e}") from e
        return parse_reply(reply.rstrip(b"\0").decode("utf-8", "replace"))


def parse_reply(text: str) -> ScanResult:
    """«stream: OK», «stream: Eicar-Signature FOUND» eller «… ERROR»."""
    body = text.split(":", 1)[1].strip() if ":" in text else text.strip()
    if body == "OK":
        return ScanResult(clean=True)
    if body.endswith(" FOUND"):
        return ScanResult(clean=False, signature=body[: -len(" FOUND")].strip()[:200])
    raise ScannerUnavailable(f"Uventet svar fra clamd: {text[:200]}")


def build_scanner(host: str | None, port: int, timeout: float, environment: str) -> Scanner:
    if host:
        return ClamdScanner(host, port, timeout)
    if environment == "prod":
        log.error("BOKBUZZ_CLAMD_HOST mangler. Bilag må vente på skanning.")
        return MissingScanner()
    return NoScanner()
