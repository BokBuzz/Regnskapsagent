"""Nettappen og API-et har ulike adresser, så nettleseren spør om lov (preflight) før hvert kall.
TestClient gjør ikke det selv, så en metode som mangler i CORS-oppsettet, må fanges her."""

from __future__ import annotations

import re

import pytest

from bokbuzz.api.routes import router

ORIGIN = "http://localhost:5173"
ROUTES = sorted({(m, r.path) for r in router.routes for m in r.methods if m != "HEAD"})


def preflight(client, method: str, path: str, origin: str = ORIGIN):
    return client.options(re.sub(r"\{[^}]+\}", "1", path), headers={
        "origin": origin, "access-control-request-method": method,
        "access-control-request-headers": "authorization,content-type"})


@pytest.mark.parametrize("method", sorted({m for m, _ in ROUTES}))
def test_browser_may_call_every_route(client, method):
    for path in (p for m, p in ROUTES if m == method):
        r = preflight(client, method, path)
        assert r.status_code == 200, f"{method} {path}: {r.text}"
        assert r.headers["access-control-allow-origin"] == ORIGIN
        assert method in r.headers["access-control-allow-methods"]


def test_unknown_origin_is_rejected(client):
    r = preflight(client, "PUT", "/companies/1/invoice-settings", origin="https://ond.example")
    assert r.status_code == 400 and "access-control-allow-origin" not in r.headers
