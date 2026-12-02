from __future__ import annotations

import os
import logging
import re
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


def _safe_provider_error_message(message: str | None, prompt: str, api_key: str) -> str:
    """Keep Google's error.message useful while redacting credentials and student text."""
    safe = str(message or "")
    for secret in (api_key, prompt):
        if secret:
            safe = safe.replace(secret, "[redacted]")

    student_match = re.search(r"<student_text>(.*?)</student_text>", prompt, re.S)
    if student_match:
        student_text = student_match.group(1)
        if student_text:
            safe = re.sub(re.escape(student_text), "[student_text]", safe, flags=re.I)
            # If a provider echoes only part of the student text, redact its words too.
            for word in set(re.findall(r"[A-Za-z0-9_@.+-]{3,}", student_text)):
                safe = re.sub(rf"(?<!\w){re.escape(word)}(?!\w)", "[redacted]", safe, flags=re.I)

    safe = re.sub(r"\b[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}\b", "[email]", safe)
    safe = re.sub(r"(?:\+?\d[\d ().-]{7,}\d)", "[phone]", safe)
    safe = re.sub(r"\b(?=[A-Z0-9]{6,10}\b)(?=[A-Z0-9]*[A-Z])(?=[A-Z0-9]*\d)[A-Z0-9]+\b", "[code]", safe)
    safe = re.sub(r"\b\d{8,}\b", "[id]", safe)
    return safe[:400] or "(provider did not include error.message)"


def generate_text(prompt: str, timeout_seconds: int = 20, trace_id: str | None = None) -> LlmResult:
    if not isinstance(prompt, str) or not prompt.strip():
        logger.error("stage=llm_request_rejected trace_id=%s reason=empty_or_invalid_prompt", trace_id or "none")
        return LlmResult(ok=False, error="empty_or_invalid_prompt")

    api_key = os.getenv("LLM_API_KEY")
    if not api_key:
        logger.warning("stage=llm_skipped trace_id=%s reason=not_configured", trace_id or "none")
        return LlmResult(ok=False, error="llm_not_configured")

    provider = os.getenv("LLM_PROVIDER", "google").lower()
    if provider not in {"google", "gemini"}:
        logger.error("stage=llm_skipped trace_id=%s reason=unsupported_provider provider=%s", trace_id or "none", provider)
        return LlmResult(ok=False, error="unsupported_llm_provider")

    model = os.getenv("LLM_MODEL", "gemini-2.5-flash")
    # Gemini rejects manually configured deadlines below 10 seconds.
    effective_timeout_ms = max(10, timeout_seconds) * 1000
    try:
        logger.info("stage=llm_request_started trace_id=%s provider=%s model=%s", trace_id or "none", provider, model)
        from google import genai
        from google.genai import types as genai_types
        client = genai.Client(
            api_key=api_key,
            http_options=genai_types.HttpOptions(timeout=effective_timeout_ms),
        )
        api_client = getattr(client, "_api_client", None)
        client_http_options = getattr(api_client, "_http_options", None)
        api_version = (
            getattr(client_http_options, "api_version", None)
            or os.getenv("GOOGLE_GENAI_API_VERSION")
            or "sdk_default"
        )
        logger.info(
            "stage=llm_payload_summary trace_id=%s api_version=%s model=%s timeout_ms=%s contents_kind=text parts=1 content_chars=%s system_instruction=none generation_config=none safety_settings=none tools=none",
            trace_id or "none", api_version, model, effective_timeout_ms, len(prompt),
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
        provider_message = _safe_provider_error_message(
            getattr(exc, "message", None),
            prompt,
            api_key,
        )
        response = getattr(exc, "response", None)
        response_request = getattr(response, "request", None)
        response_url = str(getattr(response_request, "url", ""))
        if "?" in response_url:
            response_url = response_url.split("?", 1)[0]
        provider_error_body = {
            "code": provider_status or "unknown",
            "status": getattr(exc, "status", None) or "unknown",
            "message": provider_message,
        }
        logger.error(
            "stage=llm_request_failed trace_id=%s error_type=%s provider_status=%s provider_state=%s provider_reason=%s provider_endpoint=%s provider_error_body=%r",
            trace_id or "none", error_type, provider_status or "unknown",
            getattr(exc, "status", None) or "unknown", provider_reason,
            response_url or "unknown", provider_error_body,
        )
        provider_state = getattr(exc, "status", None) or "unknown"
        safe_error = (
            f"provider_http_{provider_status}:{provider_state}:{provider_reason}"
            if isinstance(provider_status, int)
            else f"provider_error:{error_type}:{provider_reason}"
        )
        return LlmResult(ok=False, error=safe_error)
