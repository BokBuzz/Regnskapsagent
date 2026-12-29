"""KI-feil gir tydelig status i stedet for evig venting, og selvtesten av KI-en."""

from __future__ import annotations

import types as pytypes

from conftest import auth
from test_proposals import proposals, receipt, upload

from bokbuzz import jobs
from bokbuzz.ai.base import AIError, ModelRouter
from bokbuzz.ai.fake import FakeModel
from bokbuzz.ai.selftest import run_selftest, synthetic_pdf
from bokbuzz.bank.service import reconcile_job
from bokbuzz.proposals.schema import response_schema
from bokbuzz.proposals.service import extract_document_job
from bokbuzz.worker import ai_selftest_job


class BrokenModel(FakeModel):
    def generate(self, request):
        self.calls.append(request)
        raise AIError("KI-feil fra test-modell i eu (404): Modellen finnes ikke i denne regionen.",
                      permanent=True, status=404)


def _handlers(storage, router):
    return {"extract_document": extract_document_job(storage, router), "bank_reconcile": reconcile_job(),
            "ai_selftest": ai_selftest_job(router)}


def _run(worker_db, handlers, company):
    while jobs.run_once(worker_db, handlers, company_id=company):
        pass


def test_permanent_ai_error_fails_once_and_keeps_diagnostics_private(
    client, app_db, worker_db, storage, company, user, admin,
):
    doc_id = upload(client, company, user)
    broken = BrokenModel("lite", receipt())
    _run(worker_db, _handlers(storage, ModelRouter(broken, broken)), company)
    assert len(broken.calls) == 1  # ingen fem nye forsøk mot et feil oppsett
    [doc] = [d for d in client.get(f"/companies/{company}/documents", headers=auth(user)).json()
             if d["id"] == doc_id]
    assert doc["status"] == "received" and doc["ai_status"] == "failed"
    assert doc["ai_error"] == "Lesingen ble avbrutt. Prøv igjen."
    assert "test-modell" not in doc["ai_error"]
    result = admin.execute(
        "select last_error from bokbuzz.jobs where company_id=%s and kind='extract_document'"
        " and payload->>'document_id'=%s order by id desc limit 1", [company, str(doc_id)],
    ).fetchone()
    assert result["last_error"].startswith("KI-feil fra test-modell")

    # Etter at oppsettet er rettet, kan bilaget leses på nytt.
    r = client.post(f"/companies/{company}/documents/{doc_id}/retry-ai", headers=auth(user))
    assert r.status_code == 202, r.text
    good = FakeModel("lite", receipt())
    _run(worker_db, _handlers(storage, ModelRouter(good, good)), company)
    [p] = proposals(app_db, user, company)
    assert p["status"] == "pending"
    r = client.post(f"/companies/{company}/documents/{doc_id}/retry-ai", headers=auth(user))
    assert r.status_code == 422


def test_selftest_reports_ok_and_failure(client, worker_db, storage, company, user):
    good = FakeModel("lite", receipt())
    assert client.get(f"/companies/{company}/ai-selftest", headers=auth(user)).json() is None
    assert client.post(f"/companies/{company}/ai-selftest", headers=auth(user)).status_code == 202
    assert client.get(f"/companies/{company}/ai-selftest", headers=auth(user)).json()["status"] == "queued"
    assert client.post(f"/companies/{company}/ai-selftest", headers=auth(user)).status_code == 202
    _run(worker_db, _handlers(storage, ModelRouter(good, good)), company)
    assert len(good.calls) == 4  # Samme jobb mens testen står i kø.
    res = client.get(f"/companies/{company}/ai-selftest", headers=auth(user)).json()
    assert res["status"] == "done" and res["report"].startswith("KI-en fungerer.")
    # Selvtesten bruker bare oppdiktede bilag: tekst og PDF.
    assert {c.mime_type for c in good.calls} == {"text/plain", "application/pdf"}

    broken = BrokenModel("lite", receipt())
    client.post(f"/companies/{company}/ai-selftest", headers=auth(user))
    _run(worker_db, _handlers(storage, ModelRouter(broken, broken)), company)
    res = client.get(f"/companies/{company}/ai-selftest", headers=auth(user)).json()
    assert res["status"] == "failed"
    assert res["report"].startswith("KI-testen feilet") and "Modellen finnes ikke" not in res["report"]


def test_synthetic_pdf_is_a_pdf():
    pdf = synthetic_pdf()
    assert pdf.startswith(b"%PDF-1.4") and pdf.rstrip().endswith(b"%%EOF") and b"Testbensin" in pdf


def test_selftest_runs_both_models():
    a, b = FakeModel("a", receipt()), FakeModel("b", receipt())
    results = run_selftest(ModelRouter(a, b))
    assert [(r.model, r.kind) for r in results] == [("a", "tekst"), ("a", "PDF"), ("b", "tekst"), ("b", "PDF")]


def _vertex(monkeypatch, behaviour):
    calls = []

    class FakeModels:
        def generate_content(self, *, model, contents, config):
            calls.append(config)
            return behaviour(config)

    class FakeClient:
        def __init__(self, **kwargs):
            self.models = FakeModels()

    from google import genai
    monkeypatch.setattr(genai, "Client", FakeClient)
    from bokbuzz.ai.vertex import VertexGeminiModel
    return VertexGeminiModel("gemini-x", project="p"), calls


def _request():
    from bokbuzz.ai.base import ModelRequest
    return ModelRequest(system="s", prompt="p", content=b"%PDF-", mime_type="application/pdf",
                        response_schema=response_schema())


def test_vertex_falls_back_to_plain_json_when_schema_rejected(monkeypatch):
    from google.genai import errors

    def behaviour(config):
        if config.response_schema is not None:
            raise errors.ClientError(400, {"error": {"code": 400, "message": "Request contains an invalid "
                                                     "argument.", "status": "INVALID_ARGUMENT"}})
        usage = pytypes.SimpleNamespace(prompt_token_count=1, candidates_token_count=1, thoughts_token_count=0)
        return pytypes.SimpleNamespace(text="{}", usage_metadata=usage)

    m, calls = _vertex(monkeypatch, behaviour)
    assert m.generate(_request()).text == "{}"
    assert [c.response_schema is None for c in calls] == [False, True]
    m.generate(_request())  # husker at skjema ikke virker
    assert calls[-1].response_schema is None and len(calls) == 3


def test_vertex_errors_become_readable_ai_errors(monkeypatch):
    import pytest
    from google.genai import errors

    def behaviour(config):
        raise errors.ClientError(403, {"error": {"code": 403, "message": "Permission denied",
                                                 "status": "PERMISSION_DENIED"}})

    m, _ = _vertex(monkeypatch, behaviour)
    with pytest.raises(AIError) as exc:
        m.generate(_request())
    assert exc.value.permanent and exc.value.status == 403
    assert "Vertex AI User" in str(exc.value)
