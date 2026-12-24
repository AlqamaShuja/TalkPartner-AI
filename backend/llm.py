"""Thin client for the local Ollama server."""
import asyncio
import contextvars
import json

import httpx

from . import config


class LLMError(RuntimeError):
    pass


# Background (nice-to-have) LLM work, e.g. the 7b "speak like a pro" rewrite. The GPU can only run one model
# at a time, so whenever the learner is waiting for a real answer these get cancelled to free it at once.
_background: set[asyncio.Task] = set()
_in_background = contextvars.ContextVar("in_background", default=False)

INTERACTIVE_TIMEOUT = 90     # the learner is waiting: give up and retry sooner than that
BACKGROUND_TIMEOUT = 240


async def run_in_background(coro, fallback):
    """Run optional LLM work that the next interactive request may cancel; returns `fallback` if cancelled."""
    async def wrapped():
        _in_background.set(True)
        return await coro
    task = asyncio.create_task(wrapped())
    _background.add(task)
    try:
        return await task
    except asyncio.CancelledError:
        if task.cancelled():
            return fallback
        raise
    finally:
        _background.discard(task)


_busy = 0              # interactive requests in flight
_last_interactive = 0.0


def idle(seconds: float) -> bool:
    """Nobody has waited for the AI for `seconds` and nothing else runs: time for slow extra work."""
    import time
    return not _busy and not _background and time.monotonic() - _last_interactive > seconds


def _cancel_background():
    for t in list(_background):
        t.cancel()


async def chat(messages, schema=None, temperature=0.7, num_predict=600, model=None, repeat_penalty=None) -> str | dict:
    """Send a chat to Ollama. With `schema`, the model is forced to return JSON matching it and a dict comes back."""
    global _busy, _last_interactive
    import time
    background = _in_background.get()
    if not background:
        _cancel_background()
        _busy += 1
        _last_interactive = time.monotonic()
    try:
        return await _chat(messages, schema, temperature, num_predict, model, repeat_penalty, background)
    finally:
        if not background:
            _busy -= 1
            _last_interactive = time.monotonic()


async def _chat(messages, schema, temperature, num_predict, model, repeat_penalty, background):
    payload = {
        "model": model or config.LLM_MODEL,
        "messages": messages,
        "stream": False,
        # only the chat model stays loaded; the bigger helper model must not keep the GPU busy
        "keep_alive": config.LLM_KEEP_ALIVE if (model or config.LLM_MODEL) == config.LLM_MODEL and not background else "5m",
        "options": {"temperature": temperature, "num_predict": num_predict, "num_ctx": config.LLM_CTX,
                    **({"repeat_penalty": repeat_penalty} if repeat_penalty else {})},
    }
    if schema:
        payload["format"] = schema
    timeout = BACKGROUND_TIMEOUT if background else INTERACTIVE_TIMEOUT
    attempts = 1 if background else 2   # Ollama sometimes hangs or errors once (GPU busy): retry once
    r = None
    for attempt in range(attempts):
        try:
            async with httpx.AsyncClient(timeout=timeout) as client:
                r = await client.post(f"{config.OLLAMA_URL}/api/chat", json=payload)
        except httpx.ConnectError as e:
            raise LLMError("Ollama is not running. Start the Ollama app, then try again.") from e
        except httpx.TimeoutException as e:
            if attempt + 1 < attempts:
                print(f"[llm] timeout after {timeout}s - retrying once")
                continue
            raise LLMError("The AI took too long to answer (the GPU may be busy). Your text is kept - "
                           "press 'Retry' to send it again.") from e
        if r.status_code >= 500 and attempt + 1 < attempts:
            print(f"[llm] Ollama error {r.status_code} - retrying once")
            continue
        break
    if r.status_code == 404:
        m = model or config.LLM_MODEL
        raise LLMError(f"Model '{m}' not found. Run:  ollama pull {m}")
    if r.status_code != 200:
        raise LLMError(f"Ollama error {r.status_code}: {r.text[:300]}")
    content = r.json()["message"]["content"]
    if not schema:
        return content.strip()
    try:
        return json.loads(content)
    except json.JSONDecodeError as e:
        raise LLMError(f"Model returned invalid JSON: {content[:200]}") from e


async def status() -> dict:
    try:
        async with httpx.AsyncClient(timeout=3) as client:
            r = await client.get(f"{config.OLLAMA_URL}/api/tags")
        names = [m["name"] for m in r.json().get("models", [])]
        has = any(n == config.LLM_MODEL or n.split(":")[0] == config.LLM_MODEL and ":" not in config.LLM_MODEL
                  for n in names)
        return {"running": True, "model": config.LLM_MODEL, "model_ready": has, "installed": names}
    except Exception:
        return {"running": False, "model": config.LLM_MODEL, "model_ready": False, "installed": []}


async def warmup():
    """Load the model into GPU memory so the first real reply is fast."""
    try:
        async with httpx.AsyncClient(timeout=120) as client:
            await client.post(f"{config.OLLAMA_URL}/api/generate",
                              json={"model": config.LLM_MODEL, "prompt": "", "keep_alive": config.LLM_KEEP_ALIVE})
    except Exception:
        pass
