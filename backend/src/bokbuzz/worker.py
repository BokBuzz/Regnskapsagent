"""Jobbarbeider:  python -m bokbuzz.worker"""

from __future__ import annotations

import logging
import os
import signal
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from . import jobs
from .ai.base import AIError, ModelRouter
from .ai.selftest import report, run_selftest
from .bank.service import reconcile_job
from .config import get_settings
from .db import Database
from .documents.scanning import build_scanner
from .proposals.service import extract_document_job
from .wiring import build_router, build_storage

log = logging.getLogger("bokbuzz.worker")


_last_tick = time.monotonic()
STALE_AFTER_SECONDS = 600


class _Health(BaseHTTPRequestHandler):
    """Cloud Run krever at containeren svarer på PORT. Svarer 503 hvis løkken har stått stille."""

    def do_GET(self) -> None:  # noqa: N802
        ok = time.monotonic() - _last_tick < STALE_AFTER_SECONDS
        self.send_response(200 if ok else 503)
        self.end_headers()
        self.wfile.write(b"ok" if ok else b"stale")

    def log_message(self, *args) -> None:
        pass


def _start_health_server() -> None:
    port = os.environ.get("PORT")
    if port:
        server = ThreadingHTTPServer(("0.0.0.0", int(port)), _Health)  # noqa: S104
        threading.Thread(target=server.serve_forever, daemon=True).start()


def ai_selftest_job(router: ModelRouter):
    """Kjører KI-selvtesten med arbeiderens eget oppsett. Feiler jobben, står rapporten i last_error."""

    def handler(conn, job: dict) -> None:
        results = run_selftest(router)
        text = report(results)
        log.info("KI-selvtest for selskap %s:\n%s", job["company_id"], text)
        if not all(r.ok for r in results):
            raise AIError(text, permanent=True)
        # Rapporten vises i appen også når alt gikk bra.
        conn.execute("update bokbuzz.jobs set last_error = %s where id = %s", [text, job["id"]])

    return handler


def main() -> None:
    global _last_tick
    logging.basicConfig(level=logging.INFO)
    settings = get_settings()
    db = Database(settings.database_url, settings.db_worker_role, max_size=2)
    scanner = build_scanner(settings.clamd_host, settings.clamd_port, settings.clamd_timeout_seconds,
                            settings.environment)
    router = build_router(settings)
    handlers = {"extract_document": extract_document_job(build_storage(settings), router, scanner),
                "bank_reconcile": reconcile_job(),
                "ai_selftest": ai_selftest_job(router)}
    stopping = False

    def stop(*_):
        nonlocal stopping
        stopping = True

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    _start_health_server()
    log.info("Arbeider startet")
    while not stopping:
        _last_tick = time.monotonic()
        if not jobs.run_once(db, handlers, settings.job_lease_seconds):
            time.sleep(2)
    db.close()


if __name__ == "__main__":
    main()
