"""Swappable multi-provider LLM adapter for WarmRoute.

Priority order:
1. Amazon Bedrock Converse (when authorized on the AWS account).
2. Optional OpenAI-compatible free-tier endpoint via env vars
   (``LLM_API_URL``, ``LLM_API_KEY``, ``LLM_MODEL`` — e.g. Gemini OpenAI endpoint,
   Groq, OpenRouter, or a local Ollama server).
3. Returns ``None`` so callers cleanly run deterministic, schema-validated fallbacks.
"""

from __future__ import annotations

import json
import os
import urllib.request
from typing import Any


def get_llm_status() -> dict[str, Any]:
    """Return active LLM provider configuration without exposing secrets."""
    custom_url = os.environ.get("LLM_API_URL", "").strip()
    custom_key = os.environ.get("LLM_API_KEY", "").strip()
    custom_model = os.environ.get("LLM_MODEL", "").strip()
    bedrock_model = os.environ.get("BEDROCK_MODEL_ID", "us.amazon.nova-lite-v1:0")
    return {
        "bedrockModelId": bedrock_model,
        "customProviderConfigured": bool(custom_url and custom_key),
        "customModel": custom_model or None,
        "fallbackEngine": "deterministic_rules",
    }


def call_openai_compatible_chat(
    system_prompt: str,
    user_prompt: str,
    timeout_sec: float = 6.0,
) -> str | None:
    """Invoke an optional OpenAI-compatible chat completions endpoint.

    Returns the assistant message content string, or ``None`` if unconfigured or failed.
    """
    api_url = os.environ.get("LLM_API_URL", "").strip()
    api_key = os.environ.get("LLM_API_KEY", "").strip()
    model = os.environ.get("LLM_MODEL", "").strip()
    if not api_url or not api_key or not model:
        return None

    payload = json.dumps(
        {
            "model": model,
            "temperature": 0.1,
            "max_tokens": 280,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        api_url,
        data=payload,
        method="POST",
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {api_key}",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        return str(data["choices"][0]["message"]["content"]).strip()
    except Exception:
        return None
