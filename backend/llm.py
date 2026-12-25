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
    attempt = stuck = 0
    while True:
        try:
            r = await _post_watched(payload, timeout)
        except _Stuck:
            # Ollama sometimes freezes while swapping models (the small one runs, the big one never loads)
            stuck += 1
            if stuck > 2:
                raise LLMError("The AI engine is stuck. TalkPartner restarted it but it still does not answer - "
                               "please restart Ollama from the tray, then press Retry.")
            await _recover(hard=stuck == 2)
            continue
        except httpx.ConnectError as e:
            if await _wait_up(10):  # it may be coming back from a restart
                continue
            raise LLMError("Ollama is not running. Start the Ollama app, then try again.") from e
        except httpx.TimeoutException as e:
            attempt += 1
            if attempt < attempts:
                print(f"[llm] timeout after {timeout}s - retrying once")
                continue
            raise LLMError("The AI took too long to answer (the GPU may be busy). Your text is kept - "
                           "press 'Retry' to send it again.") from e
        if r.status_code >= 500 and attempt + 1 < attempts:
            attempt += 1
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


async def stream_chat(messages, temperature=0.4, num_predict=450, model=None):
    """Like chat(), but yields the answer piece by piece as the model writes it (plain text only)."""
    global _busy, _last_interactive
    import time
    _cancel_background()
    _busy += 1
    _last_interactive = time.monotonic()
    model = model or config.LLM_MODEL
    payload = {
        "model": model, "messages": messages, "stream": True,
        "keep_alive": config.LLM_KEEP_ALIVE if model == config.LLM_MODEL else "5m",
        "options": {"temperature": temperature, "num_predict": num_predict, "num_ctx": config.LLM_CTX},
    }
    stuck = 0
    try:
        while True:
            got_any = False
            try:
                async with httpx.AsyncClient(timeout=httpx.Timeout(INTERACTIVE_TIMEOUT, connect=5)) as client:
                    async with client.stream("POST", f"{config.OLLAMA_URL}/api/chat", json=payload) as r:
                        if r.status_code == 404:
                            raise LLMError(f"Model '{model}' not found. Run:  ollama pull {model}")
                        if r.status_code != 200:
                            raise LLMError(f"Ollama error {r.status_code}: {(await r.aread())[:300]!r}")
                        lines = r.aiter_lines()
                        while True:
                            try:
                                # the first piece can wait on a model load: watch for a frozen swap like chat() does
                                line = await (asyncio.wait_for(lines.__anext__(), STUCK_AFTER) if not got_any
                                              else lines.__anext__())
                            except StopAsyncIteration:
                                return
                            except asyncio.TimeoutError:
                                loaded = await _loaded_models()
                                if loaded is not None and model not in loaded:
                                    raise _Stuck()
                                line = await lines.__anext__()
                            if not line:
                                continue
                            d = json.loads(line)
                            piece = (d.get("message") or {}).get("content", "")
                            if piece:
                                got_any = True
                                yield piece
                            if d.get("done"):
                                return
            except _Stuck:
                stuck += 1
                if stuck > 2:
                    raise LLMError("The AI engine is stuck. Please restart Ollama from the tray, then ask again.")
                print(f"[llm] {model} is not loading - unsticking Ollama (stream)")
                await _recover(hard=stuck == 2)
            except httpx.ConnectError as e:
                if not got_any and await _wait_up(10):
                    continue
                raise LLMError("Ollama is not running. Start the Ollama app, then try again.") from e
            except httpx.TimeoutException as e:
                raise LLMError("The AI took too long to answer. Please ask again.") from e
    finally:
        _busy -= 1
        _last_interactive = time.monotonic()


async def unload(model: str) -> None:
    """Free the GPU from a model now (so the next one loads fully on the GPU instead of half on the CPU)."""
    loaded = await _loaded_models() or []
    if model in loaded:
        try:
            async with httpx.AsyncClient(timeout=20) as client:
                await client.post(f"{config.OLLAMA_URL}/api/generate", json={"model": model, "keep_alive": 0})
        except Exception:
            pass


# ------------------------------------------------------------------ stuck-engine watchdog
STUCK_AFTER = 60   # seconds without the requested model showing up as loaded = Ollama froze while loading it


class _Stuck(Exception):
    pass


async def _loaded_models() -> list[str] | None:
    try:
        async with httpx.AsyncClient(timeout=5) as client:
            r = await client.get(f"{config.OLLAMA_URL}/api/ps")
        return [m["name"] for m in r.json().get("models", [])]
    except Exception:
        return None


async def _post_watched(payload: dict, timeout: float):
    """POST the chat, but give up early when the model it needs never gets loaded."""
    async def post():
        async with httpx.AsyncClient(timeout=timeout) as client:
            return await client.post(f"{config.OLLAMA_URL}/api/chat", json=payload)
    task = asyncio.create_task(post())
    try:
        while True:
            done, _ = await asyncio.wait({task}, timeout=STUCK_AFTER)
            if done:
                return task.result()
            loaded = await _loaded_models()
            if loaded is not None and payload["model"] not in loaded:
                print(f"[llm] {payload['model']} is not loading after {STUCK_AFTER}s (loaded: {loaded}) - unsticking Ollama")
                raise _Stuck()
    finally:
        if not task.done():
            task.cancel()


_recover_lock = asyncio.Lock()
_last_recover = 0.0


async def _wait_up(seconds: float) -> bool:
    for _ in range(int(seconds * 2)):
        try:
            async with httpx.AsyncClient(timeout=2) as client:
                if (await client.get(f"{config.OLLAMA_URL}/api/tags")).status_code == 200:
                    return True
        except Exception:
            pass
        await asyncio.sleep(0.5)
    return False


async def _recover(hard: bool) -> None:
    """First unload every model (frees a frozen swap); if that was not enough, restart the Ollama server."""
    global _last_recover
    import time
    async with _recover_lock:
        if time.monotonic() - _last_recover < 20:  # another request just did it
            return
        if not hard:
            for m in await _loaded_models() or []:
                try:
                    async with httpx.AsyncClient(timeout=20) as client:
                        await client.post(f"{config.OLLAMA_URL}/api/generate", json={"model": m, "keep_alive": 0})
                except Exception:
                    pass
            print("[llm] unloaded all models")
        else:
            print("[llm] restarting the Ollama server")
            await asyncio.to_thread(_restart_ollama)
            await _wait_up(40)
        _last_recover = time.monotonic()


def _restart_ollama() -> None:
    """Kill the Ollama server (not the tray app) and start it again if the tray app does not."""
    import os
    import shutil
    import subprocess
    import sys
    import time
    if not any(h in config.OLLAMA_URL for h in ("127.0.0.1", "localhost")):
        return  # someone else's server: not ours to restart
    if sys.platform == "win32":
        for exe in ("ollama.exe", "llama-server.exe"):
            subprocess.run(["taskkill", "/F", "/IM", exe], capture_output=True)
    else:
        subprocess.run(["pkill", "-f", "ollama serve"], capture_output=True)
    time.sleep(3)
    for _ in range(12):  # the tray app usually starts it again by itself
        try:
            if httpx.get(f"{config.OLLAMA_URL}/api/tags", timeout=1).status_code == 200:
                return
        except Exception:
            pass
        time.sleep(0.5)
    exe = shutil.which("ollama") or os.path.expandvars(r"%LOCALAPPDATA%\Programs\Ollama\ollama.exe")
    # a hidden console that the model runners inherit: DETACHED_PROCESS would make every model load pop up a window
    flags = subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
    subprocess.Popen([exe, "serve"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                     stdin=subprocess.DEVNULL, creationflags=flags, close_fds=True)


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
