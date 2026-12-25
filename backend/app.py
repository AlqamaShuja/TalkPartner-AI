"""TalkPartner API server. Run:  python -m backend.app  (or start.bat)"""
import asyncio
import csv
import io
import re
import threading
from contextlib import asynccontextmanager
from datetime import datetime

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from . import config, db, helper as help_chat, lessons, llm, prompts, speech


@asynccontextmanager
async def lifespan(_app):
    db.init()
    threading.Thread(target=speech.warmup, args=(db.get_settings().get("stt_model"),), daemon=True).start()
    asyncio.create_task(llm.warmup())
    asyncio.create_task(lessons.idle_worker())
    yield


app = FastAPI(title="TalkPartner", lifespan=lifespan)


@app.exception_handler(llm.LLMError)
async def llm_error(_req, exc):
    return JSONResponse(status_code=503, content={"detail": str(exc)})


@app.exception_handler(ValueError)
async def value_error(_req, exc):
    return JSONResponse(status_code=400, content={"detail": str(exc)})


# ---------------------------------------------------------------- status & settings
@app.get("/api/status")
async def status():
    return {
        "llm": await llm.status(),
        "tts_ready": config.KOKORO_MODEL.exists() and config.KOKORO_VOICES.exists(),
        "whisper_model": config.WHISPER_MODEL,
        "whisper_device": speech.whisper_device(),
    }


@app.get("/api/settings")
def get_settings():
    s = db.get_settings()
    return {**s, "levels": [{"code": l, "name": config.LEVEL_NAMES[l]} for l in config.LEVELS],
            "voices": [{"id": k, "name": v} for k, v in speech.VOICES.items()],
            "stt_models": [{"id": k, "name": v} for k, v in speech.STT_MODELS.items()],
            "persona": lessons.persona_name(s["voice"])}


class SettingsIn(BaseModel):
    level: str | None = None
    daily_words: int | None = None
    voice: str | None = None
    speed: float | None = None
    name: str | None = None
    onboarded: bool | None = None
    stt_model: str | None = None
    input_mode: str | None = None
    word_level: str | None = None
    carry_over: bool | None = None
    reading_length: str | None = None


@app.post("/api/settings")
def save_settings(body: SettingsIn):
    if body.level is not None:
        if body.level not in config.LEVELS:
            raise HTTPException(400, "Unknown level")
        db.set_setting("level", body.level)
    if body.daily_words is not None:
        db.set_setting("daily_words", max(5, min(20, body.daily_words)))
    if body.voice is not None and body.voice in speech.VOICES:
        db.set_setting("voice", body.voice)
    if body.speed is not None:
        db.set_setting("speed", max(0.6, min(1.3, body.speed)))
    if body.name is not None:
        db.set_setting("name", body.name.strip()[:40])
    if body.stt_model is not None and body.stt_model in speech.STT_MODELS:
        db.set_setting("stt_model", body.stt_model)
        speech.preload_whisper(body.stt_model)  # downloads the first time
    if body.input_mode in ("speak", "type", "both"):
        db.set_setting("input_mode", body.input_mode)
    if body.word_level is not None and (body.word_level == "auto" or body.word_level in config.LEVELS):
        db.set_setting("word_level", body.word_level)
    if body.reading_length in ("short", "medium", "long"):
        db.set_setting("reading_length", body.reading_length)
    if body.carry_over is not None:
        db.set_setting("carry_over", int(body.carry_over))
    if body.onboarded is not None:
        db.set_setting("onboarded", int(body.onboarded))
    return get_settings()


class UpgradeIn(BaseModel):
    word: str
    sentence: str


@app.post("/api/words/upgrade")
async def words_upgrade(body: UpgradeIn):
    # optional extra: gives way (cancelled) as soon as the learner sends something that needs an answer
    return await llm.run_in_background(lessons.upgrade_sentence(body.word, body.sentence),
                                       {"natural": "", "phrases": [], "skipped": True})


class ReadIn(BaseModel):
    items: list[str]
    read: bool = True


@app.post("/api/read/{kind}")
def mark_read(kind: str, body: ReadIn):
    return lessons.mark_read(kind, body.items, body.read)


@app.get("/api/my-words")
def my_words():
    return lessons.my_words()


class OwnWordIn(BaseModel):
    word: str


@app.post("/api/words/mine")
async def add_own_word(body: OwnWordIn):
    return await lessons.add_own_word(body.word)


@app.delete("/api/words/mine/{word_id}")
def delete_own_word(word_id: int):
    return lessons.delete_own_word(word_id)


@app.get("/api/words/{word_id}/examples")
async def word_examples(word_id: int, n: int = 5, more: bool = False):
    """Sentences made so far; the rest are made in the background (poll again)."""
    return lessons.examples_state(word_id, n, more)


@app.get("/api/words/{word_id}/forms")
async def word_forms(word_id: int, retry: bool = False):
    return lessons.forms_state(word_id, retry)


@app.get("/api/stats")
def stats():
    return lessons.stats()


@app.get("/api/dashboard")
def dashboard(days: int = 14):
    return lessons.dashboard(max(7, min(90, days)))


# ---------------------------------------------------------------- lesson
@app.get("/api/lesson/{day}")
async def lesson(day: str):
    """An earlier day's lesson, to finish what was left."""
    return await lessons.today_view(day)


@app.get("/api/today")
async def today():
    return await lessons.today_view()


@app.post("/api/today/reset")
def reset_today():
    """Start a new lesson today (e.g. after changing level); an unfinished older lesson stays in the dashboard."""
    lessons.reset_today()
    return {"ok": True}


class WordLevelIn(BaseModel):
    level: str


@app.post("/api/today/word-level")
async def today_word_level(body: WordLevelIn):
    """Change the level of new words and swap the lesson's words that were not practised yet."""
    return await lessons.change_word_level(body.level)


@app.get("/api/suggestions/{kind}")
async def get_suggestions(kind: str, refresh: bool = False):
    if kind not in lessons.KINDS:
        raise HTTPException(404)
    return await lessons.suggestions(kind, refresh)


class PickIn(BaseModel):
    item: dict | None = None      # one of the AI suggestions
    item_id: int | None = None    # an existing topic/roleplay
    idea: str | None = None       # the learner's own idea, e.g. "cricket world cup"
    points: str | None = None     # their own talking points / situation details, one per line


@app.post("/api/pick/{kind}")
async def pick(kind: str, body: PickIn):
    if kind not in lessons.KINDS:
        raise HTTPException(404)
    if not (body.item or body.item_id or (body.idea and body.idea.strip()) or (body.points and body.points.strip())):
        raise HTTPException(400, "Nothing to pick")
    return await lessons.pick(kind, body.item, body.item_id, body.idea, body.points)


@app.get("/api/reading")
async def reading(day: str | None = None):
    return await lessons.get_reading(day)


@app.post("/api/reading/new")
async def new_reading(day: str | None = None):
    return await lessons.get_reading(day, fresh=True)


class ReadingCheckIn(BaseModel):
    text: str
    spoken: str
    plan_day: str | None = None


@app.post("/api/reading/check")
def reading_check(body: ReadingCheckIn):
    return lessons.check_reading(body.text, body.spoken, body.plan_day)


@app.get("/api/twisters")
def twisters():
    return lessons.twisters()


class TwisterIn(BaseModel):
    id: str
    step: int
    spoken: str


@app.post("/api/twisters/check")
def twister_check(body: TwisterIn):
    return lessons.check_twister(body.id, body.step, body.spoken)


@app.get("/api/pronunciation")
def pronunciation():
    return lessons.pronunciation()


class PronCheckIn(BaseModel):
    unit: str
    word: str
    spoken: str


@app.post("/api/pronunciation/check")
def pronunciation_check(body: PronCheckIn):
    return lessons.check_pronunciation(body.unit, body.word, body.spoken)


class PronQuizIn(BaseModel):
    unit: str
    score: int
    total: int


@app.post("/api/pronunciation/quiz")
def pronunciation_quiz(body: PronQuizIn):
    return lessons.save_pron_quiz(body.unit, body.score, body.total)


@app.get("/api/patterns")
async def patterns():
    view = lessons.patterns_view()
    lessons.prefetch_pattern_examples(view["today"])
    return view


@app.get("/api/patterns/{pattern_id}/examples")
async def pattern_examples(pattern_id: str, n: int = 5):
    return await lessons.pattern_examples(pattern_id, n)


class PatternCheckIn(BaseModel):
    id: str
    sentence: str


@app.post("/api/patterns/check")
async def pattern_check(body: PatternCheckIn):
    if not body.sentence.strip():
        raise HTTPException(400, "Empty sentence")
    return await lessons.check_pattern(body.id, body.sentence.strip())


class SentenceIn(BaseModel):
    word_id: int
    sentence: str


@app.post("/api/words/check")
async def check_word(body: SentenceIn):
    if not body.sentence.strip():
        raise HTTPException(400, "Empty sentence")
    return await lessons.check_sentence(body.word_id, body.sentence.strip())


class DefineIn(BaseModel):
    word: str
    context: str = ""


@app.post("/api/define")
async def define(body: DefineIn):
    return await lessons.define(body.word, body.context)


class ChatIn(BaseModel):
    mode: str = "free"            # free | topic | roleplay
    context_id: int | None = None
    history: list[dict] = []
    text: str | None = None       # None = AI speaks first
    plan_day: str | None = None   # lesson this belongs to (an earlier day when catching up)


@app.post("/api/chat")
async def chat(body: ChatIn):
    if body.mode not in ("free", "topic", "roleplay"):
        raise HTTPException(400, "Unknown mode")
    return await lessons.converse(body.mode, body.context_id, body.history, body.text, body.plan_day)


class HelperIn(BaseModel):
    messages: list[dict] = []   # [{role: user|assistant, content}], the newest last
    page: str = ""


@app.post("/api/helper")
async def helper(body: HelperIn):
    """'Ask a teacher' chat: streams the answer as plain text; a line starting with \\u0000 carries an error."""
    msgs = [{"role": m.get("role"), "content": str(m.get("content") or "")[:2000]}
            for m in body.messages if m.get("role") in ("user", "assistant") and m.get("content")][-10:]
    if not msgs or msgs[-1]["role"] != "user":
        raise HTTPException(400, "Ask a question first")
    full = prompts.helper_messages(db.get_settings().get("level", "A1"), body.page[:120], msgs)

    async def gen():
        try:
            async for piece in llm.stream_chat(full, model=config.EXAMPLES_MODEL):
                yield re.sub(r"[\u0600-\u06ff]+", "", piece)  # never Urdu script in the answer
        except llm.LLMError as e:
            yield "\u0000" + str(e)

    return StreamingResponse(gen(), media_type="text/plain; charset=utf-8",
                             headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})


class RomanIn(BaseModel):
    text: str


@app.post("/api/helper/roman")
async def helper_roman(body: RomanIn):
    """The teacher's answer with the explanation in Roman Urdu (examples stay in English)."""
    if not body.text.strip():
        raise HTTPException(400, "Nothing to translate")
    return {"text": await help_chat.roman_urdu(body.text[:4000])}


@app.post("/api/session/finish")
async def finish():
    return await lessons.finish_session()


@app.get("/api/export/{what}.csv")
def export_csv(what: str):
    queries = {
        "words": "SELECT w.word, w.level, w.meaning_ur, w.meaning_en, p.first_seen, p.last_seen, "
                 "p.times_correct, p.times_wrong, p.next_review FROM word_progress p JOIN words w ON w.id = p.word_id "
                 "ORDER BY p.first_seen",
        "sessions": "SELECT day, level, score, feedback FROM sessions ORDER BY day",
        "messages": "SELECT day, mode, role, content, correction FROM messages ORDER BY id",
    }
    if what not in queries:
        raise HTTPException(404)
    data = db.rows(queries[what])
    buf = io.StringIO()
    if data:
        w = csv.DictWriter(buf, fieldnames=list(data[0].keys()))
        w.writeheader()
        w.writerows(data)
    return StreamingResponse(iter([buf.getvalue()]), media_type="text/csv",
                             headers={"Content-Disposition": f'attachment; filename="talkpartner-{what}.csv"'})


# ---------------------------------------------------------------- speech
SOURCES = {"words", "topic", "roleplay", "free", "reading", "mictest", "twister", "pron", "patterns", "helper"}


def _save_recording(data: bytes, source: str, text: str) -> str:
    """Keep every recording in recordings/<day>/<HHMMSS>_<source>.webm (+ a transcripts.txt per day)."""
    now = datetime.now()
    day_dir = config.RECORDINGS_DIR / now.strftime("%Y-%m-%d")
    day_dir.mkdir(parents=True, exist_ok=True)
    name = f"{now.strftime('%H%M%S')}_{source}.webm"
    n = 1
    while (day_dir / name).exists():  # two recordings in the same second
        n += 1
        name = f"{now.strftime('%H%M%S')}_{source}_{n}.webm"
    (day_dir / name).write_bytes(data)
    with open(day_dir / "transcripts.txt", "a", encoding="utf-8") as f:
        f.write(f"{now.strftime('%H:%M:%S')}  [{source}]  {name}\n    heard: {text or '(nothing)'}\n")
    return f"/api/recordings/{day_dir.name}/{name}"


@app.post("/api/stt")
async def stt(audio: UploadFile = File(...), hint: str = Form(""), source: str = Form("")):
    data = await audio.read()
    if len(data) < 1000:
        return {"text": "", "audio_url": ""}
    text = await asyncio.to_thread(speech.transcribe, data, db.get_settings().get("stt_model"), hint)
    print(f"[heard] {text!r}", flush=True)  # shows in the server window, handy for checking recognition
    url = ""
    try:
        url = _save_recording(data, source if source in SOURCES else "other", text)
    except OSError as e:
        print(f"[recordings] could not save: {e}")
    return {"text": text, "audio_url": url}


def _recording_path(day: str, name: str):
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", day) or not re.fullmatch(r"[\w-]+\.webm", name):
        raise HTTPException(404)
    return config.RECORDINGS_DIR / day / name


@app.get("/api/recordings/{day}/{name}")
def get_recording(day: str, name: str):
    f = _recording_path(day, name)
    if not f.is_file():
        raise HTTPException(404, "Recording was deleted")
    return FileResponse(f, media_type="audio/webm")


@app.delete("/api/recordings/{day}/{name}")
def delete_recording(day: str, name: str):
    """Replaced by a newer take (e.g. the learner re-recorded a word sentence): remove file and its log entry."""
    f = _recording_path(day, name)
    f.unlink(missing_ok=True)
    log = f.parent / "transcripts.txt"
    if log.is_file():
        lines = log.read_text(encoding="utf-8").splitlines(keepends=True)
        keep, skip_next = [], False
        for line in lines:
            if skip_next and line.startswith("    "):
                skip_next = False
                continue
            skip_next = False
            if f"  {name}" in line and not line.startswith("    "):
                skip_next = True
                continue
            keep.append(line)
        log.write_text("".join(keep), encoding="utf-8")
    return {"ok": True}


class TTSIn(BaseModel):
    text: str
    voice: str | None = None
    speed: float | None = None


@app.post("/api/tts")
async def tts(body: TTSIn):
    text = body.text.strip()[:1000]
    if not text:
        raise HTTPException(400, "Empty text")
    s = db.get_settings()
    try:
        wav = await asyncio.to_thread(speech.synthesize, text, body.voice or s["voice"],
                                      body.speed or float(s["speed"]))
    except FileNotFoundError as e:
        raise HTTPException(503, str(e)) from e
    return Response(content=wav, media_type="audio/wav")


# ---------------------------------------------------------------- frontend
if config.FRONTEND_DIST.exists():
    app.mount("/assets", StaticFiles(directory=config.FRONTEND_DIST / "assets"), name="assets")

    @app.get("/{path:path}")
    def spa(path: str):
        f = config.FRONTEND_DIST / path
        if path and f.is_file():
            return FileResponse(f)
        # never cache the page itself: after an update the browser must load the new build (assets have hashed names)
        return FileResponse(config.FRONTEND_DIST / "index.html", headers={"Cache-Control": "no-cache"})


if __name__ == "__main__":
    import uvicorn
    print(f"\n  TalkPartner running at  http://{config.HOST}:{config.PORT}\n")
    uvicorn.run(app, host=config.HOST, port=config.PORT, log_level="warning")
