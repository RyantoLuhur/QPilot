from __future__ import annotations

import os
from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True)
class LlmResult:
    ok: bool
    text: str | None = None
    input_tokens: int = 0
    output_tokens: int = 0
    error: str | None = None


def is_llm_configured() -> bool:
    return bool(os.getenv("LLM_API_KEY")) and os.getenv("LLM_PROVIDER", "google").lower() in {"google", "gemini"}


def generate_text(prompt: str, timeout_seconds: int = 8) -> LlmResult:
    api_key = os.getenv("LLM_API_KEY")
    if not api_key:
        return LlmResult(ok=False, error="llm_not_configured")

    provider = os.getenv("LLM_PROVIDER", "google").lower()
    if provider not in {"google", "gemini"}:
        return LlmResult(ok=False, error="unsupported_llm_provider")

    model = os.getenv("LLM_MODEL", "gemini-2.5-flash")
    try:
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
        return LlmResult(ok=True, text=(response.text or "").strip(), input_tokens=in_tok, output_tokens=out_tok)
    except Exception as exc:  # pragma: no cover - network/SDK failure path
        return LlmResult(ok=False, error=str(exc))
