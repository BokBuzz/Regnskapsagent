"""Gemini via Vertex AI på EU-endepunktet. Krever `pip install bokbuzz[gcp]`
og at tjenestekontoen har rollen Vertex AI User. Autentisering skjer med
tjenestekontoen (Application Default Credentials), aldri med API-nøkkel.
Bruk aldri AI Studio-nøkler (GEMINI_API_KEY) med kundedata."""

from __future__ import annotations

import json
import logging
from typing import Any

from .base import AIError, ModelRequest, ModelResponse

log = logging.getLogger(__name__)

RETRY_STATUS = [408, 429, 500, 502, 503, 504]
# Svar som ikke blir bedre av å prøve igjen med samme oppsett.
PERMANENT_STATUS = {400, 401, 403, 404}

# Nøkkelord Gemini sitt strukturerte svar forstår. Resten (pattern, maxLength,
# default, title, $defs ...) tas bort; svaret valideres uansett strengt med Pydantic.
_SCHEMA_KEYS = {"type", "properties", "required", "items", "enum", "anyOf", "minItems", "maxItems",
                "description", "format", "nullable"}


def gemini_schema(schema: dict[str, Any]) -> dict[str, Any]:
    """Gjør et Pydantic-JSON-skjema om til det enkle skjemaet Gemini godtar:
    `$ref` slås inn, `anyOf [X, null]` blir `nullable`, ukjente nøkkelord fjernes."""
    defs = schema.get("$defs", {})

    def walk(node: Any) -> Any:
        if isinstance(node, list):
            return [walk(n) for n in node]
        if not isinstance(node, dict):
            return node
        if "$ref" in node:
            return walk(defs[node["$ref"].split("/")[-1]])
        if "anyOf" in node:
            variants = [v for v in node["anyOf"] if v.get("type") != "null"]
            if len(variants) == 1 and len(variants) < len(node["anyOf"]):
                merged = {**{k: v for k, v in node.items() if k != "anyOf"}, **variants[0]}
                return {**walk(merged), "nullable": True}
        out: dict[str, Any] = {}
        for key, value in node.items():
            if key not in _SCHEMA_KEYS:
                continue
            if key == "properties":
                out[key] = {name: walk(sub) for name, sub in value.items()}
            elif key == "format" and value not in ("date", "date-time", "enum"):
                continue
            elif key == "type":
                out[key] = value.upper()
            else:
                out[key] = walk(value)
        return out

    return walk(schema)


def _status(exc: Exception) -> int | None:
    code = getattr(exc, "code", None)
    return code if isinstance(code, int) else None


def _describe(exc: Exception, model: str, location: str) -> str:
    status = _status(exc)
    hint = {
        400: "Forespørselen ble avvist (ugyldig argument). Sjekk at modellen finnes i regionen og "
             "støtter filtypen og strukturert svar.",
        401: "Tjenestekontoen er ikke logget inn mot Google Cloud.",
        403: "Tjenestekontoen mangler tilgang. Gi den rollen «Vertex AI User» og sjekk at "
             "Vertex AI API er aktivert i prosjektet.",
        404: "Modellen finnes ikke i denne regionen. Sjekk modell-ID og BOKBUZZ_VERTEX_LOCATION.",
        429: "Kvoten hos Google er brukt opp for nå.",
    }.get(status or 0, "")
    msg = str(exc).strip().replace("\n", " ")[:600]
    return f"KI-feil fra {model} i {location} ({status or type(exc).__name__}): {hint} Detaljer: {msg}".strip()


class VertexGeminiModel:
    def __init__(self, model: str, project: str, location: str = "eu", timeout_seconds: int = 90) -> None:
        from google import genai
        from google.genai import types

        self.name = model
        self.location = location
        # Faller vi tilbake til JSON uten skjema én gang, gjør vi det resten av prosessens levetid.
        self.schema_mode = "schema"
        self._client = genai.Client(
            vertexai=True,
            project=project,
            location=location,
            http_options=types.HttpOptions(
                timeout=timeout_seconds * 1000,
                retry_options=types.HttpRetryOptions(attempts=3, initial_delay=1.0, max_delay=20.0,
                                                     http_status_codes=RETRY_STATUS),
            ),
        )

    def build_config(self, request: ModelRequest, *, with_schema: bool = True):
        from google.genai import types

        kwargs: dict[str, Any] = {}
        if with_schema:
            kwargs["response_schema"] = types.Schema.model_validate(gemini_schema(request.response_schema))
        return types.GenerateContentConfig(
            system_instruction=request.system,
            temperature=0,
            response_mime_type="application/json",
            **kwargs,
        )

    def _call(self, request: ModelRequest, *, with_schema: bool):
        from google.genai import types

        prompt = request.prompt
        if not with_schema:
            prompt += ("\n\nSvaret skal være ett JSON-objekt som følger dette skjemaet:\n"
                       + json.dumps(gemini_schema(request.response_schema), ensure_ascii=False))
        return self._client.models.generate_content(
            model=self.name,
            contents=[
                types.Part.from_bytes(data=request.content, mime_type=request.mime_type),
                prompt,
            ],
            config=self.build_config(request, with_schema=with_schema),
        )

    def generate(self, request: ModelRequest) -> ModelResponse:
        try:
            try:
                resp = self._call(request, with_schema=self.schema_mode == "schema")
            except Exception as exc:
                if self.schema_mode != "schema" or _status(exc) != 400:
                    raise
                # Noen modeller/regioner avviser skjemaet. Prøv JSON uten skjema; svaret valideres likevel.
                log.warning("%s avviste svarskjemaet (%s); prøver JSON uten skjema", self.name, exc)
                resp = self._call(request, with_schema=False)
                self.schema_mode = "plain"
        except AIError:
            raise
        except Exception as exc:
            status = _status(exc)
            raise AIError(_describe(exc, self.name, self.location),
                          permanent=status in PERMANENT_STATUS, status=status) from exc
        meta = resp.usage_metadata
        usage = {
            "input_tokens": (getattr(meta, "prompt_token_count", 0) or 0),
            # Tenke-tokens faktureres som output.
            "output_tokens": (getattr(meta, "candidates_token_count", 0) or 0)
            + (getattr(meta, "thoughts_token_count", 0) or 0),
        }
        return ModelResponse(text=resp.text or "", model=self.name, usage=usage)
