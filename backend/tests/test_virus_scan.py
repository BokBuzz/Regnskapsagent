"""Fase 8: virusskanning av bilag før KI leser dem, og karantene for infiserte filer."""

from __future__ import annotations

import socket
import struct
import threading

import pytest
from conftest import auth, fake_jpeg
from test_proposals import proposals, receipt

from bokbuzz import jobs
from bokbuzz.ai.base import ModelRouter
from bokbuzz.ai.fake import FakeModel
from bokbuzz.documents.scanning import ClamdScanner, ScannerUnavailable, ScanResult, parse_reply
from bokbuzz.proposals.service import extract_document_job


class FakeScanner:
    def __init__(self, result: ScanResult | None = None, fail: bool = False) -> None:
        self.result, self.fail, self.calls = result, fail, 0

    def scan(self, data: bytes) -> ScanResult | None:
        self.calls += 1
        if self.fail:
            raise ScannerUnavailable("nede")
        return self.result


def upload(client, company, user, seed) -> str:
    r = client.post(f"/companies/{company}/documents",
                    files={"file": ("k.jpg", fake_jpeg(seed), "image/jpeg")}, headers=auth(user))
    assert r.status_code == 201, r.text
    assert r.json()["scan_status"] == "pending"
    return r.json()["id"]


def run(worker_db, storage, scanner, company, model=None) -> FakeModel:
    model = model or FakeModel("lite", receipt())
    handlers = {"extract_document": extract_document_job(storage, ModelRouter(model, model), scanner)}
    while jobs.run_once(worker_db, handlers, company_id=company):
        pass
    return model


def doc(client, company, user, doc_id) -> dict:
    return client.get(f"/companies/{company}/documents/{doc_id}", headers=auth(user)).json()


def test_clean_file_is_scanned_then_read_by_ai(client, app_db, worker_db, storage, company, user):
    d = upload(client, company, user, "ren")
    scanner = FakeScanner(ScanResult(clean=True))
    model = run(worker_db, storage, scanner, company)
    got = doc(client, company, user, d)
    assert got["scan_status"] == "clean" and got["scanned_at"] and scanner.calls == 1
    assert len(model.calls) == 1 and len(proposals(app_db, user, company)) == 1


def test_infected_file_is_quarantined(client, app_db, worker_db, storage, admin, company, user):
    d = upload(client, company, user, "virus")
    model = run(worker_db, storage, FakeScanner(ScanResult(clean=False, signature="Eicar-Test-Signature")),
                company)
    got = doc(client, company, user, d)
    assert got["scan_status"] == "infected" and got["scan_signature"] == "Eicar-Test-Signature"
    assert got["status"] == "received" and model.calls == [] and proposals(app_db, user, company) == []
    r = client.get(f"/companies/{company}/documents/{d}/content", headers=auth(user))
    assert r.status_code == 409 and r.json()["error"] == "quarantined"
    ev = admin.execute("select payload from bokbuzz.audit_events where company_id = %s"
                       " and event_type = 'document.quarantined'", [company]).fetchone()
    assert ev["payload"] == {"signature": "Eicar-Test-Signature"}


def test_scanner_down_keeps_document_pending(client, worker_db, storage, admin, company, user):
    d = upload(client, company, user, "nede")
    model = run(worker_db, storage, FakeScanner(fail=True), company)
    assert doc(client, company, user, d)["scan_status"] == "pending" and model.calls == []
    job = admin.execute("select status, attempts, last_error from bokbuzz.jobs where company_id = %s",
                        [company]).fetchone()
    assert job["status"] != "done" and job["attempts"] == 1 and "nede" in job["last_error"]


def test_without_scanner_document_is_marked_not_scanned(client, worker_db, storage, company, user):
    d = upload(client, company, user, "uten")
    run(worker_db, storage, FakeScanner(None), company)
    got = doc(client, company, user, d)
    assert got["scan_status"] == "not_scanned" and got["scanned_at"] is None


def test_parse_clamd_replies():
    assert parse_reply("stream: OK") == ScanResult(clean=True)
    assert parse_reply("stream: Win.Test.EICAR_HDB-1 FOUND") == ScanResult(False, "Win.Test.EICAR_HDB-1")
    with pytest.raises(ScannerUnavailable):
        parse_reply("INSTREAM size limit exceeded. ERROR")


def test_clamd_instream_protocol():
    """En liten falsk clamd: leser INSTREAM-biter og svarer FOUND hvis innholdet har EICAR-strengen."""
    srv = socket.socket()
    srv.bind(("127.0.0.1", 0))
    srv.listen(1)
    received = {}

    def serve():
        conn, _ = srv.accept()
        with conn:
            f = conn.makefile("rb")
            assert f.read(10) == b"zINSTREAM\0"
            data = b""
            while True:
                (n,) = struct.unpack("!L", f.read(4))
                if n == 0:
                    break
                data += f.read(n)
            received["data"] = data
            conn.sendall(b"stream: Eicar-Signature FOUND\0" if b"EICAR" in data else b"stream: OK\0")

    t = threading.Thread(target=serve, daemon=True)
    t.start()
    payload = b"X5O!P%@AP-EICAR-TEST" + b"x" * 200_000
    result = ClamdScanner("127.0.0.1", srv.getsockname()[1], timeout=5).scan(payload)
    t.join(5)
    srv.close()
    assert result == ScanResult(False, "Eicar-Signature") and received["data"] == payload
    with pytest.raises(ScannerUnavailable):
        ClamdScanner("127.0.0.1", 1, timeout=1).scan(b"x")
