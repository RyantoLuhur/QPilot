from __future__ import annotations

import os
import logging
from dataclasses import dataclass
from typing import Any

logger = logging.getLogger("queuepilot.llm")


@dataclass(frozen=True)
class LlmResult:
    ok: bool
    text: str | None = None
    input_tokens: int = 0
    output_tokens: int = 0
    error: str | None = None


def llm_configuration_status() -> str:
    if not os.getenv("LLM_API_KEY"):
        return "not_configured"
    if os.getenv("LLM_PROVIDER", "google").lower() not in {"google", "gemini"}:
        return "unsupported_provider"
    return "ready"


def is_llm_configured() -> bool:
    return llm_configuration_status() == "ready"


def _classify_provider_error(status: str | None, message: str | None) -> str:
    detail = f"{status or ''} {message or ''}".lower()
    if "location" in detail and ("not supported" in detail or "unsupported" in detail):
        return "user_location_unsupported"
    if "model" in detail and any(word in detail for word in ("not found", "not supported", "unavailable")):
        return "model_unavailable"
    if "api key" in detail or "api_key" in detail or "unauthenticated" in detail:
        return "api_key_rejected"
    if any(word in detail for word in ("quota", "resource_exhausted", "rate limit")):
        return "quota_or_rate_limit"
    if any(word in detail for word in ("invalid argument", "invalid_argument", "malformed")):
        return "invalid_request"
    if "failed_precondition" in detail:
        return "failed_precondition"
    return "provider_rejected_request"


def generate_text(prompt: str, timeout_seconds: int = 8, trace_id: str | None = None) -> LlmResult:
    api_key = os.getenv("LLM_API_KEY")
    if not api_key:
        logger.warning("stage=llm_skipped trace_id=%s reason=not_configured", trace_id or "none")
        return LlmResult(ok=False, error="llm_not_configured")

    provider = os.getenv("LLM_PROVIDER", "google").lower()
    if provider not in {"google", "gemini"}:
        logger.error("stage=llm_skipped trace_id=%s reason=unsupported_provider provider=%s", trace_id or "none", provider)
        return LlmResult(ok=False, error="unsupported_llm_provider")

    model = os.getenv("LLM_MODEL", "gemini-2.5-flash")
    try:
        logger.info("stage=llm_request_started trace_id=%s provider=%s model=%s", trace_id or "none", provider, model)
        from google import genai
        from google.genai import types as genai_types
        client = genai.Client(
            api_key=api_key,
            http_options=genai_types.HttpOptions(timeout=max(1, timeout_seconds) * 1000),
        )
        response = client.models.generate_content(model=model, contents=prompt)
        usage: Any = getattr(response, "usage_metadata", None)
        in_tok = int(getattr(usage, "prompt_token_count", 0) or 0)
        out_tok = int(getattr(usage, "candidates_token_count", 0) or 0)
        response_text = (response.text or "").strip()
        logger.info(
            "stage=llm_response_received trace_id=%s input_tokens=%s output_tokens=%s response_chars=%s",
            trace_id or "none", in_tok, out_tok, len(response_text),
        )
        return LlmResult(ok=bool(response_text), text=response_text or None, input_tokens=in_tok, output_tokens=out_tok,
                         error=None if response_text else "empty_response")
    except Exception as exc:  # pragma: no cover - network/SDK failure path
        error_type = type(exc).__name__
        provider_status = getattr(exc, "status_code", None) or getattr(exc, "code", None)
        provider_reason = _classify_provider_error(
            getattr(exc, "status", None),
            getattr(exc, "message", None),
        )
        logger.error(
            "stage=llm_request_failed trace_id=%s error_type=%s provider_status=%s provider_reason=%s",
            trace_id or "none", error_type, provider_status or "unknown", provider_reason,
        )
        provider_state = getattr(exc, "status", None) or "unknown"
        safe_error = (
            f"provider_http_{provider_status}:{provider_state}:{provider_reason}"
            if isinstance(provider_status, int)
            else f"provider_error:{error_type}:{provider_reason}"
        )
        return LlmResult(ok=False, error=safe_error)
