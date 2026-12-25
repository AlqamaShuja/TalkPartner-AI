"""Lesson logic: daily plan, word practice, conversation, reading check, end-of-day feedback."""
import asyncio
import difflib
import json
import random
import re
from datetime import date, timedelta

from . import config, db, llm, prompts
from .speech import VOICES

REVIEW_INTERVALS = [1, 2, 4, 7, 15, 30]  # days until next review, by box


def persona_name(voice: str) -> str:
    return "Sara" if voice == "af_heart" else VOICES.get(voice, "Sara (x)").split(" ")[0]


# ------------------------------------------------------------------ daily plan
def _recent_plan_ids(key: str, days: int = 45) -> list:
    since = (date.today() - timedelta(days=days)).isoformat()
    ids = []
    for r in db.rows("SELECT data FROM daily_plan WHERE day >= ? AND day < ?", (since, db.today())):
        v = json.loads(r["data"]).get(key)
        if v:
            ids.append(v)
    # earlier lessons of today (replaced by "Start another lesson") are not in daily_plan any more
    used = json.loads(db.get_settings().get("used_today") or "{}")
    if used.get("day") == db.today():
        ids += used.get(key, [])
    return ids


def _pick(table: str, key: str, level: str) -> tuple[dict | None, bool]:
    """Pick an item not used in the last 45 days. Returns (item, is_fresh)."""
    used = _recent_plan_ids(key)
    lvl_idx = config.LEVELS.index(level)
    # Prefer the learner's level, then one below, then one above.
    for lv in [level] + config.LEVELS[max(0, lvl_idx - 1):lvl_idx] + config.LEVELS[lvl_idx + 1:lvl_idx + 2]:
        items = db.rows(f"SELECT * FROM {table} WHERE level = ?", (lv,))
        fresh = [i for i in items if i["id"] not in used]
        if fresh:
            return random.choice(fresh), True
    items = db.rows(f"SELECT * FROM {table}")
    return (random.choice(items) if items else None), False


# ------------------------------------------------------------------ AI topics & roleplays
KINDS = {
    "topic": {"table": "topics", "plan_key": "topic_id",
              "fields": ["title", "guideline", "phrases", "starter"]},
    "roleplay": {"table": "roleplays", "plan_key": "roleplay_id",
                 "fields": ["title", "scenario", "user_role", "ai_role", "goal", "phrases", "starter"]},
}


def _item_schema(kind: str, many: bool) -> dict:
    props = {f: {"type": "string"} for f in KINDS[kind]["fields"] if f != "phrases"}
    props["phrases"] = {"type": "array", "items": {"type": "string"}}
    props["related_to"] = {"type": "string"}
    item = {"type": "object", "properties": props, "required": list(props)}
    if not many:
        return item
    return {"type": "object", "properties": {"items": {"type": "array", "items": item}}, "required": ["items"]}


def _normalize(kind: str, raw: dict) -> dict | None:
    item = {f: str(raw.get(f) or "").strip() for f in KINDS[kind]["fields"] if f != "phrases"}
    phrases = raw.get("phrases") or []
    if isinstance(phrases, str):
        phrases = phrases.split("|")
    item["phrases"] = "|".join(p.strip().replace("|", "/") for p in phrases if str(p).strip())
    item["related_to"] = str(raw.get("related_to") or "").strip()
    return item if item["title"] else None


def _liked(kind: str, n: int = 6, days: int | None = None) -> list[str]:
    sql, params = "SELECT title FROM interests WHERE kind = ?", [kind]
    if days:
        sql += " AND day >= ?"
        params.append((date.today() - timedelta(days=days)).isoformat())
    titles = []
    for r in db.rows(sql + " ORDER BY id DESC", params):
        if r["title"] not in titles:
            titles.append(r["title"])
    return titles[:n]


def _avoid(kind: str) -> list[str]:
    return [r["title"] for r in db.rows(f"SELECT title FROM {KINDS[kind]['table']} ORDER BY id DESC LIMIT 80")]


async def _generate_items(kind: str, level: str, count: int, liked: list[str]) -> list[dict]:
    make = prompts.suggest_topics if kind == "topic" else prompts.suggest_roleplays
    data = await llm.chat([{"role": "user", "content": make(level, count, liked, _avoid(kind))}],
                          schema=_item_schema(kind, many=True), temperature=0.9, num_predict=1800)
    taken = {t.lower() for t in _avoid(kind)}
    out = []
    for raw in data.get("items", []):
        item = _normalize(kind, raw)
        if item and item["title"].lower() not in taken:
            taken.add(item["title"].lower())
            out.append(item)
    return out[:count]


def _store_item(kind: str, item: dict, level: str) -> int:
    k = KINDS[kind]
    cols = k["fields"] + ["level", "source"]
    values = [item.get(f, "") for f in k["fields"]] + [level, "ai"]
    db.execute(f"INSERT OR IGNORE INTO {k['table']}({', '.join(cols)}) VALUES ({', '.join('?' * len(cols))})", values)
    return db.one(f"SELECT id FROM {k['table']} WHERE title = ?", (item["title"],))["id"]


async def suggestions(kind: str, refresh: bool = False) -> list[dict]:
    """AI ideas for new topics/roleplays, related to what the learner picked before. Cached for the day."""
    t = db.today()
    if not refresh:
        cached = db.get_json("SELECT data FROM suggestions WHERE day = ? AND kind = ?", (t, kind))
        if cached:
            return cached
    level = db.get_settings()["level"]
    items = await _generate_items(kind, level, 4, _liked(kind))
    db.execute("INSERT OR REPLACE INTO suggestions(day, kind, data) VALUES (?, ?, ?)", (t, kind, json.dumps(items)))
    return items


def split_points(text: str | None) -> list[str]:
    """The learner's notes, one point per line (bullets, numbers and ';' work too)."""
    parts = re.split(r"[\n;]+|(?:^|\s)[-•*]\s+|(?:^|\s)\d+[.)]\s+", text or "")
    out = []
    for p in parts:
        p = re.sub(r"^\s*(\d+[.)]|[-•*])\s*", "", " ".join(p.split())).strip(" -•*.,")[:160]
        if p and p.lower() not in (x.lower() for x in out):
            out.append(p.replace("|", "/"))
    return out[:8]


async def pick(kind: str, item: dict | None = None, item_id: int | None = None, idea: str | None = None,
               points: str | None = None) -> dict:
    """Make a suggestion / existing item / the learner's own idea today's topic, and remember the interest."""
    k = KINDS[kind]
    level = db.get_settings()["level"]
    pts = split_points(points)
    if pts and not (idea or "").strip():
        idea = pts[0]  # only points given: the first one names the talk
    if idea:
        make = prompts.custom_topic if kind == "topic" else prompts.custom_roleplay
        # with the learner's own details the bigger model keeps the two sides apart
        raw = await llm.chat([{"role": "user", "content": make(level, idea.strip()[:200], pts)}],
                             schema=_item_schema(kind, many=False), temperature=0.6, num_predict=600,
                             model=config.EXAMPLES_MODEL if pts else None)
        item = _normalize(kind, raw)
        if not item:
            raise ValueError("Could not create that topic, try different words.")
    if item:
        item = _normalize(kind, item)
        if not item:
            raise ValueError("Empty topic")
        item_id = _store_item(kind, item, level)
        if idea:  # the learner's own points belong to this talk (also when the title already existed)
            db.execute(f"UPDATE {k['table']} SET points = ? WHERE id = ?", ("|".join(pts), item_id))
    row = db.one(f"SELECT * FROM {k['table']} WHERE id = ?", (item_id,)) if item_id else None
    if not row:
        raise ValueError("Topic not found")
    plan = await get_plan()
    plan[k["plan_key"]] = row["id"]
    save_plan(plan)
    db.execute("INSERT INTO interests(kind, item_id, title, day) VALUES (?, ?, ?, ?)",
               (kind, row["id"], row["title"], db.today()))
    # next suggestions should build on this choice
    db.execute("DELETE FROM suggestions WHERE day = ? AND kind = ?", (db.today(), kind))
    return row


async def _auto_choose(kind: str, level: str) -> dict | None:
    """Today's topic: related to recent picks (AI) some days, otherwise a fresh CSV one; AI again if CSV runs out."""
    k = KINDS[kind]
    item, fresh = _pick(k["table"], k["plan_key"], level)
    recent_likes = _liked(kind, days=14)
    want_related = bool(recent_likes) and random.random() < 0.6
    if fresh and not want_related:
        return item
    try:
        new = await _generate_items(kind, level, 1, recent_likes or _liked(kind))
        if new:
            return db.one(f"SELECT * FROM {k['table']} WHERE id = ?", (_store_item(kind, new[0], level),))
    except llm.LLMError:
        pass
    return item


async def _generate_words(level: str, count: int) -> list[int]:
    """When the CSV runs out, ask the LLM for fresh words and store them."""
    known = [r["word"] for r in db.rows("SELECT word FROM words ORDER BY RANDOM() LIMIT 150")]
    schema = {
        "type": "object",
        "properties": {"words": {"type": "array", "items": {
            "type": "object",
            "properties": {k: {"type": "string"} for k in ("word", "pos", "pronunciation", "meaning_en", "example")},
            "required": ["word", "pos", "pronunciation", "meaning_en", "example"],
        }}},
        "required": ["words"],
    }
    prompt = prompts.new_words(level, count + 5, known)
    data = await llm.chat([{"role": "user", "content": prompt}], schema=schema, temperature=0.8, num_predict=2000)
    ids = []
    for w in data.get("words", []):
        word = (w.get("word") or "").strip()
        if not word or db.one("SELECT id FROM words WHERE word = ?", (word,)) or _URDU_SCRIPT.search(json.dumps(w)) \
                or not re.fullmatch(r"[A-Za-z' -]{2,40}", word) or (w.get("example") and not _uses_word(word, w["example"])):
            continue
        ids.append(db.execute(
            "INSERT INTO words(word, level, pos, pronunciation, meaning_ur, meaning_en, example, source) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, 'ai')",
            (word, level, w.get("pos", ""), w.get("pronunciation", ""), "",
             w.get("meaning_en", ""), w.get("example", ""))))
        if len(ids) >= count:
            break
    return ids


def word_level(level: str | None = None) -> str:
    """Level of new words: the setting, or the learner's level when it is 'auto'."""
    s = db.get_settings()
    chosen = s.get("word_level") or "auto"
    return chosen if chosen in config.LEVELS else (level or s["level"])


async def _choose_words(level: str, count: int) -> tuple[list[int], list[int]]:
    t = db.today()
    review = [r["word_id"] for r in db.rows(
        "SELECT word_id FROM word_progress WHERE next_review <= ? ORDER BY times_wrong DESC, next_review LIMIT 5", (t,))]
    lv = word_level(level)
    # only this level: when its list runs out the AI writes new words for it (never jump to harder levels)
    new = [r["id"] for r in db.rows(
        "SELECT id FROM words WHERE level = ? AND id NOT IN (SELECT word_id FROM word_progress) "
        "ORDER BY RANDOM() LIMIT ?", (lv, count))]
    for _ in range(2):
        if len(new) >= count:
            break
        try:
            new += await _generate_words(lv, count - len(new))
        except llm.LLMError:
            break
    for wid in new:
        db.execute("INSERT OR IGNORE INTO word_progress(word_id, first_seen, last_seen, next_review) VALUES (?, ?, ?, ?)",
                   (wid, t, t, (date.today() + timedelta(days=1)).isoformat()))
    return new, review


_plan_lock = asyncio.Lock()


async def get_plan(day: str | None = None) -> dict:
    t = db.today()
    if day and day != t:  # an earlier lesson: open it, never create one
        plan = db.get_json("SELECT data FROM daily_plan WHERE day = ?", (day,))
        if plan is None:
            raise ValueError(f"No lesson found for {day}")
        return plan
    plan = db.get_json("SELECT data FROM daily_plan WHERE day = ?", (t,))
    if plan is not None:
        return plan
    async with _plan_lock:  # only one request builds today's plan
        plan = db.get_json("SELECT data FROM daily_plan WHERE day = ?", (t,))
        if plan is not None:
            return plan
        s = db.get_settings()
        carried = _carry_over(t, s)
        if carried:
            db.execute("INSERT INTO daily_plan(day, data) VALUES (?, ?)", (t, json.dumps(carried)))
            return carried
        level = s["level"]
        new, review = await _choose_words(level, int(s["daily_words"]))
        topic = await _auto_choose("topic", level)
        role = await _auto_choose("roleplay", level)
        plan = {
            "day": t, "level": level, "new_word_ids": new, "review_word_ids": review,
            "topic_id": topic["id"] if topic else None,
            "roleplay_id": role["id"] if role else None,
            "reading": None,
        }
        rs = s.get("round_start", "")
        if rs.startswith(t + "|"):  # a second (third...) lesson today: only what is done from now on counts
            plan["round_start"] = rs.split("|", 1)[1]
        db.execute("INSERT INTO daily_plan(day, data) VALUES (?, ?)", (t, json.dumps(plan)))
    return plan


def _finished(plan: dict):
    """The Feedback row of this lesson (a lesson started later the same day ignores the earlier one's)."""
    return db.one("SELECT * FROM sessions WHERE day = ? AND finished_at >= ?", (plan["day"], plan.get("round_start", "")))


def _lesson_done(plan: dict) -> bool:
    if _finished(plan):
        return True  # the learner finished the day with Feedback
    return all(x["complete"] for x in _lesson_steps(plan).values())


def _carry_over(t: str, s: dict) -> dict | None:
    """The latest earlier lesson, if it is unfinished: it continues today instead of a new one."""
    if s.get("carry_over", "1") == "0" or s.get("fresh_day") == t:
        return None
    row = db.one("SELECT data FROM daily_plan WHERE day < ? ORDER BY day DESC LIMIT 1", (t,))
    if not row:
        return None
    old = json.loads(row["data"])
    if old.get("moved_to") or _lesson_done(old):
        return None
    plan = {**old, "day": t, "started": old.get("started", old["day"]), "days": old.get("days", [old["day"]]) + [t]}
    plan.pop("moved_to", None)
    old["moved_to"] = t
    save_plan(old)
    return plan


def reset_today():
    """A new lesson today. A carried lesson goes back to its own day (still in the dashboard);
    new words of today's own lesson that were never practised are released."""
    t = db.today()
    plan = db.get_json("SELECT data FROM daily_plan WHERE day = ?", (t,))
    if plan:
        if plan.get("started") and plan["started"] != t:
            prev = plan["days"][-2]
            old = db.get_json("SELECT data FROM daily_plan WHERE day = ?", (prev,))
            if old:
                old.pop("moved_to", None)
                save_plan(old)
        else:
            _release_words(plan["new_word_ids"])
            # the next lesson today gets a different topic and situation
            used = json.loads(db.get_settings().get("used_today") or "{}")
            if used.get("day") != t:
                used = {"day": t}
            for k in ("topic_id", "roleplay_id"):
                if plan.get(k):
                    used.setdefault(k, []).append(plan[k])
            db.set_setting("used_today", json.dumps(used))
        db.execute("DELETE FROM daily_plan WHERE day = ?", (t,))
    db.set_setting("fresh_day", t)
    # the next lesson today counts only what is done after this moment (same clock as the created_at columns)
    db.set_setting("round_start", f"{t}|{db.one('SELECT CURRENT_TIMESTAMP ts')['ts']}")


def _release_words(ids: list[int]):
    """Words shown but never practised leave the Word Bank and can be picked again later."""
    for wid in ids:
        if not db.one("SELECT 1 FROM word_attempts WHERE word_id = ?", (wid,)):
            db.execute("DELETE FROM word_progress WHERE word_id = ? AND times_correct = 0 AND times_wrong = 0", (wid,))


async def change_word_level(level: str) -> dict:
    """New-word level for this and later lessons; this lesson's words not practised yet are swapped."""
    if level != "auto" and level not in config.LEVELS:
        raise ValueError("Unknown level")
    db.set_setting("word_level", level)
    plan = await get_plan()
    since = plan.get("started", plan["day"])
    tried = {r["word_id"] for r in db.rows("SELECT DISTINCT word_id FROM word_attempts WHERE day >= ?", (since,))}
    keep = [i for i in plan["new_word_ids"] if i in tried]
    drop = [i for i in plan["new_word_ids"] if i not in tried]
    _release_words(drop)
    new, _ = await _choose_words(plan["level"], len(drop))
    plan = await get_plan()
    plan["new_word_ids"] = keep + new
    save_plan(plan)
    return await today_view()


def save_plan(plan: dict) -> None:
    db.execute("UPDATE daily_plan SET data = ? WHERE day = ?", (json.dumps(plan), plan["day"]))


def _words_by_ids(ids):
    if not ids:
        return []
    q = ",".join("?" * len(ids))
    found = {w["id"]: w for w in db.rows(
        f"SELECT w.*, p.times_correct, p.times_wrong FROM words w LEFT JOIN word_progress p ON p.word_id = w.id "
        f"WHERE w.id IN ({q})", ids)}
    return [found[i] for i in ids if i in found]


TALK_GOAL = 3  # replies from the learner before a topic / roleplay counts as done


def _lesson_steps(plan: dict) -> dict:
    """What is done in one day's lesson, including parts finished on a later day."""
    day = plan["day"]
    since = plan.get("started", day)
    days = plan.get("days", [day])
    rs = plan.get("round_start", "")  # '' = the whole day counts
    correct = {r["word_id"] for r in db.rows(
        "SELECT DISTINCT word_id FROM word_attempts WHERE day >= ? AND correct = 1 AND created_at >= ?", (since, rs))}
    q = ",".join("?" * len(days))
    said = {r["mode"]: r["n"] for r in db.rows(
        f"SELECT mode, COUNT(*) n FROM messages WHERE COALESCE(plan_day, day) IN ({q}) AND role = 'user' "
        f"AND created_at >= ? GROUP BY mode", (*days, rs))}
    ids = list(plan["new_word_ids"])  # repeating old words happens in the Word Bank, not here
    steps = {"words": {"done": sum(i in correct for i in ids), "total": len(ids)},
             "reading": {"done": min(said.get("reading", 0), 1), "total": 1}}
    for mode in ("topic", "roleplay"):
        steps[mode] = {"done": min(said.get(mode, 0), TALK_GOAL), "total": TALK_GOAL if plan.get(f"{mode}_id") else 0}
    for s in steps.values():
        s["complete"] = s["done"] >= s["total"]
    return steps


def dashboard(days: int) -> dict:
    """Daily numbers for the charts, plus earlier lessons that still have something left."""
    t = date.today()
    since = (t - timedelta(days=days - 1)).isoformat()
    words = {r["day"]: r["n"] for r in db.rows(
        "SELECT day, COUNT(DISTINCT word_id) n FROM word_attempts WHERE correct = 1 AND day >= ? GROUP BY day", (since,))}
    replies = {r["day"]: r["n"] for r in db.rows(
        "SELECT day, COUNT(*) n FROM messages WHERE role = 'user' AND mode != 'reading' AND day >= ? GROUP BY day", (since,))}
    reading: dict[str, int] = {}
    for r in db.rows("SELECT day, correction FROM messages WHERE mode = 'reading' AND role = 'user' AND day >= ?", (since,)):
        m = re.search(r"(\d+)%", r["correction"] or "")
        if m:
            reading[r["day"]] = max(reading.get(r["day"], 0), int(m.group(1)))
    scores = {r["day"]: r["score"] for r in db.rows("SELECT day, score FROM sessions WHERE day >= ?", (since,))}
    daily = []
    for i in range(days):
        d = (t - timedelta(days=days - 1 - i)).isoformat()
        daily.append({"day": d, "words": words.get(d, 0), "replies": replies.get(d, 0),
                      "reading": reading.get(d), "score": scores.get(d)})

    pending = []
    for r in db.rows("SELECT data FROM daily_plan WHERE day < ? AND day >= ? ORDER BY day DESC",
                     (t.isoformat(), (t - timedelta(days=30)).isoformat())):
        plan = json.loads(r["data"])
        if plan.get("moved_to"):
            continue  # it continues in a later lesson
        steps = _lesson_steps(plan)
        if all(s["complete"] for s in steps.values()):
            continue
        topic = db.one("SELECT title FROM topics WHERE id = ?", (plan["topic_id"],)) if plan.get("topic_id") else None
        role = db.one("SELECT title FROM roleplays WHERE id = ?", (plan["roleplay_id"],)) if plan.get("roleplay_id") else None
        pending.append({"day": plan["day"], "steps": steps, "topic": topic and topic["title"],
                        "roleplay": role and role["title"]})
    return {"today": t.isoformat(), "daily": daily, "pending": pending}


async def today_view(day: str | None = None) -> dict:
    plan = await get_plan(day)
    t = plan["day"]
    past = t != db.today()
    # an old lesson's word also counts when it was practised on a later day
    done_ids = {r["word_id"] for r in db.rows(
        "SELECT DISTINCT word_id FROM word_attempts WHERE day >= ? AND correct = 1 AND created_at >= ?",
        (plan.get("started", t), plan.get("round_start", "")))}
    new = _words_by_ids(plan["new_word_ids"])
    review = []  # old words are repeated in the Word Bank, the lesson only has the day's new words
    for w in new + review:
        w["done_today"] = w["id"] in done_ids
    if past:
        new.sort(key=lambda w: w["done_today"])  # what is left comes first
    topic = db.one("SELECT * FROM topics WHERE id = ?", (plan["topic_id"],)) if plan["topic_id"] else None
    role = db.one("SELECT * FROM roleplays WHERE id = ?", (plan["roleplay_id"],)) if plan["roleplay_id"] else None
    session = _finished(plan)
    return {
        "day": t, "level": plan["level"], "new_words": new, "review_words": review,
        "topic": topic, "roleplay": role, "reading": plan.get("reading"),
        "finished": bool(session), "past": past, "steps": _lesson_steps(plan),
        "started": plan.get("started", t), "word_level": word_level(plan["level"]),
        "round": plan.get("round_start", ""),
        "session": {**session, "feedback": json.loads(session["feedback"])} if session else None,
    }


# ------------------------------------------------------------------ reading
def _review_words(plan: dict, n: int = 4) -> list[dict]:
    """Older Word Bank words to bring back in the passage: due for review, got wrong, or not seen for long."""
    today_ids = set(plan.get("new_word_ids") or [])
    rows = db.rows(
        "SELECT w.id, w.word, w.meaning_en, p.next_review, p.times_wrong, p.last_seen "
        "FROM word_progress p JOIN words w ON w.id = p.word_id WHERE w.meaning_en != ''")
    rows = [r for r in rows if r["id"] not in today_ids and len(_norm_words(r["word"])) <= 3]
    t = db.today()
    rows.sort(key=lambda r: (not (r["next_review"] and r["next_review"] <= t), -(r["times_wrong"] or 0),
                             r["last_seen"] or ""))
    pool = rows[:12]
    return random.sample(pool, min(n, len(pool)))


def _forms_in(word: str, text: str) -> list[str]:
    """The words of the passage that show this word (any form), for highlighting."""
    toks = set(_norm_words(text))
    parts = [p for p in _norm_words(word) if len(_norm_words(word)) == 1 or (p not in _STOP and len(p) > 3)]
    return sorted(t for t in toks for p in parts if _uses_word(p, t))


async def get_reading(day: str | None = None, fresh: bool = False) -> dict:
    """The day's passage. `fresh` writes a new one; the old one is kept if that fails."""
    plan = await get_plan(day)
    old = plan.get("reading")
    if old and not fresh:
        return old
    level = plan["level"]
    words = [w["word"] for w in _words_by_ids(plan["new_word_ids"])][:8]
    topic = db.one("SELECT title FROM topics WHERE id = ?", (plan["topic_id"],)) if plan["topic_id"] else None
    schema = {
        "type": "object",
        "properties": {
            "title": {"type": "string"},
            "text": {"type": "string"},
            "hard_words": {"type": "array", "items": {
                "type": "object",
                "properties": {"word": {"type": "string"}, "meaning_en": {"type": "string"}},
                "required": ["word", "meaning_en"]}},
        },
        "required": ["title", "text", "hard_words"],
    }
    length = db.get_settings().get("reading_length", "medium")
    min_words = int(prompts.READING_LENGTH.get(length, prompts.READING_LENGTH["medium"])[0] * 0.8)
    review = _review_words(plan)
    prompt = prompts.reading(level, topic["title"] if topic else None, words[:6], old["title"] if old else "",
                             length, [r["word"] for r in review])
    data = None

    def used(d):
        return sum(_uses_word(r["word"], d["text"]) for r in review)

    def score(d):  # long enough first, then the difficult-word notes, then the revision words it really used
        return (len(_norm_words(d["text"])) >= min_words, min(len(d["hard_words"]), 3), used(d),
                len(_norm_words(d["text"])))

    for attempt in range(3):
        try:
            got = await llm.chat([{"role": "user", "content": prompt}], schema=schema, repeat_penalty=1.15,
                                 temperature=0.8 if attempt == 0 else 0.6, num_predict=1100)  # a loop fails fast
        except llm.LLMError as e:
            if "invalid JSON" not in str(e):
                raise
            continue
        if not _looks_english(got.get("text", "")):
            continue
        # only words that really are in the passage, each once
        low, seen = got["text"].lower(), {}
        for h in got.get("hard_words") or []:
            w = (h.get("word") or "").strip()
            if w and h.get("meaning_en") and w.lower() in low:
                seen.setdefault(w.lower(), {**h, "word": w})
        got["hard_words"] = list(seen.values())
        if data is None or score(got) > score(data):
            data = got
        if score(data)[1] == 3 and used(data) >= len(review) - 1:
            break
    if data is None:
        raise llm.LLMError("The AI could not write a proper passage this time. Please press Retry.")
    # the small model often stops early: let it go on with the same story, as plain text
    for _ in range(3):
        n = len(_norm_words(data["text"]))
        if n >= min_words:
            break
        missing = [r["word"] for r in review if not _uses_word(r["word"], data["text"])]
        more = max(3, round((min_words - n) / 12))
        try:
            add = await llm.chat([{"role": "user", "content":
                f"Here is a short English story for a CEFR {level} learner:\n\n{data['text']}\n\n"
                f"Continue the same story with {more} more new sentences in simple {level} English"
                + (f", using these words: {', '.join(missing)}" if missing else "")
                + ". Never repeat a sentence from above. Write ONLY the new sentences, as one plain paragraph."}],
                temperature=0.7, num_predict=500, repeat_penalty=1.15)
        except llm.LLMError:
            break
        have = {" ".join(_norm_words(x)) for x in re.split(r"(?<=[.!?])\s+", data["text"])}
        fresh = [x for x in re.split(r"(?<=[.!?])\s+", (add or "").strip().replace("\n", " "))
                 if x and re.search(r"[.!?]$", x) and " ".join(_norm_words(x)) not in have]
        fresh = list(dict.fromkeys(fresh))
        if not fresh or not _looks_english(" ".join(fresh) + " " + data["text"][:200]) or _URDU_SCRIPT.search(" ".join(fresh)):
            break
        data["text"] = data["text"].rstrip() + "\n\n" + " ".join(fresh)
    if len(data["hard_words"]) < 3:  # fall back to the day's own words used in the passage
        have, in_text = {h["word"].lower() for h in data["hard_words"]}, set(_norm_words(data["text"]))
        data["hard_words"] += [{"word": w["word"], "meaning_en": w["meaning_en"]}
                               for w in _words_by_ids(plan["new_word_ids"])
                               if w["word"].lower() in in_text and w["word"].lower() not in have]
    for h in data["hard_words"]:
        known = db.one("SELECT meaning_en FROM words WHERE word = ?", (h.get("word", "").strip().lower(),))
        if known and known["meaning_en"]:
            h["meaning_en"] = known["meaning_en"]
    # Word Bank words from earlier days that made it into the passage
    data["review_words"] = [{"word": r["word"], "meaning_en": r["meaning_en"], "forms": _forms_in(r["word"], data["text"])}
                            for r in review if _uses_word(r["word"], data["text"])]
    rev = {r["word"].lower() for r in data["review_words"]}
    data["hard_words"] = [h for h in data["hard_words"] if h["word"].lower() not in rev]
    plan = await get_plan(plan["day"])  # the topic may have been changed while the AI was writing
    plan["reading"] = data
    save_plan(plan)
    return data


# ------------------------------------------------------------------ tongue twisters
# % of words heard correctly to move on to the next speed. The CSV `pass` column lowers it for twisters that the
# speech recogniser mishears even from a perfectly clear voice.
TWISTER_PASS = 85
# same sound, different spelling: speech recognition may write either one
_SAME_SOUND = {"see": "sea", "would": "wood", "witch": "which", "two": "to", "too": "to", "wales": "whales",
               "there": "their", "bare": "bear", "throne": "thrown", "red": "read", "threw": "through",
               "lori": "lorry", "lorrie": "lorry", "lory": "lorry", "for": "four", "peace": "piece", "bred": "bread",
               "33": "thirtythree", "6": "six", "6th": "sixth", "3": "three", "2": "to", "4": "four",
               "sheiks": "sheikhs", "shakes": "sheikhs", "wuzzie": "wuzzy"}


def _sounds(text: str) -> list[str]:
    toks = [t.replace("'", "") for t in _norm_words(text.replace("-", ""))]
    return [_SAME_SOUND.get(t, t) for t in toks if t]


def _join_split(heard: list[str], target: set[str]) -> list[str]:
    """'sea shells' vs 'seashells', 'wood chuck' vs 'woodchuck': use the spelling found in the twister."""
    out, i = [], 0
    while i < len(heard):
        if i + 1 < len(heard) and heard[i] + heard[i + 1] in target:
            out.append(heard[i] + heard[i + 1])
            i += 2
            continue
        t = heard[i]
        cut = next((k for k in range(2, len(t) - 1) if t not in target and t[:k] in target and t[k:] in target), 0)
        out += [t[:cut], t[cut:]] if cut else [t]
        i += 1
    return out


def twisters() -> list[dict]:
    best = {(r["twister_id"], r["step"]): r for r in db.rows(
        "SELECT twister_id, step, MAX(accuracy) best, COUNT(*) n FROM twister_attempts GROUP BY twister_id, step")}
    items = db.read_csv("twisters.csv")
    for t in items:
        got = [best.get((t["id"], s)) for s in range(3)]
        t["best"] = [g["best"] if g else None for g in got]
        t["hard_to_hear"] = bool(t.get("pass"))
        t["pass"] = int(t.get("pass") or TWISTER_PASS)
        t["tries"] = sum(g["n"] for g in got if g)
    return items


# ------------------------------------------------------------------ pronunciation
CARRIER = ["the", "word", "is"]  # "The word is ship." - single words alone are misheard far too often
_NUMBERS = {"4": "four", "3": "three", "10th": "tenth", "10": "ten", "2": "two", "1": "one"}


def _pron_units() -> list[dict]:
    return json.loads((config.DATA_DIR / "pronunciation.json").read_text(encoding="utf-8"))["units"]


def pronunciation() -> list[dict]:
    units = _pron_units()
    quiz = {r["unit"]: r["best"] for r in db.rows(
        "SELECT unit, MAX(100 * score / total) best FROM pron_attempts WHERE kind = 'quiz' AND total > 0 GROUP BY unit")}
    said = {}
    for r in db.rows("SELECT DISTINCT unit, word FROM pron_attempts WHERE kind = 'say' AND ok = 1"):
        said.setdefault(r["unit"], set()).add(r["word"].lower())
    for u in units:
        speak = ([w for p in u.get("pairs", []) if p["speak"] for w in (p["a"], p["b"])]
                 or [x["word"] for x in u.get("words", []) if x.get("speak")])
        u["progress"] = {"quiz_best": quiz.get(u["id"]), "said": len(said.get(u["id"], set()) & {w.lower() for w in speak}),
                         "to_say": len(speak)}
    return units


def check_pronunciation(unit_id: str, word: str, spoken: str) -> dict:
    u = next((x for x in _pron_units() if x["id"] == unit_id), None)
    if not u:
        raise ValueError("Unknown pronunciation unit")
    target = word.lower()
    partner = next((p["b"] if p["a"].lower() == target else p["a"] for p in u.get("pairs", [])
                    if target in (p["a"].lower(), p["b"].lower())), None)
    toks = [_NUMBERS.get(t, t) for t in re.findall(r"[a-z0-9']+", spoken.lower())]
    after = toks[3:] if toks[:3] == CARRIER else toks[2:] if toks[:2] == CARRIER[1:] else toks
    if after == [target] or (u["kind"] == "pairs" and target in after and not (partner and partner.lower() in after)):
        result = "ok"
    elif partner and partner.lower() in after:
        result = "other"
    elif target in after:
        result = "extra"  # e.g. "is school" for "school": a vowel was added in front
    else:
        result = "unclear"
    db.execute("INSERT INTO pron_attempts(day, unit, kind, word, ok) VALUES (?, ?, 'say', ?, ?)",
               (db.today(), unit_id, word, int(result == "ok")))
    return {"result": result, "heard": " ".join(after) or spoken, "partner": partner}


def save_pron_quiz(unit_id: str, score: int, total: int) -> dict:
    if not any(x["id"] == unit_id for x in _pron_units()) or total <= 0:
        raise ValueError("Unknown pronunciation unit")
    db.execute("INSERT INTO pron_attempts(day, unit, kind, score, total) VALUES (?, ?, 'quiz', ?, ?)",
               (db.today(), unit_id, max(0, min(score, total)), total))
    return {"ok": True}


# ------------------------------------------------------------------ sentence patterns
PATTERN_GOAL = 3  # correct sentences before a pattern counts as learned


def _patterns() -> list[dict]:
    return json.loads((config.DATA_DIR / "patterns.json").read_text(encoding="utf-8"))["patterns"]


def _pattern(pattern_id: str) -> dict:
    p = next((x for x in _patterns() if x["id"] == pattern_id), None)
    if not p:
        raise ValueError("Unknown sentence pattern")
    return p


def _fix_double_comparative(said: str, corrected: str) -> str:
    """'more taller' -> 'taller', 'most tallest' -> 'tallest': the model sometimes 'fixes' it to 'more tall'."""
    m = re.search(r"\b(more|most) (\w+?)(er|est)\b", said, re.I)
    if m and re.search(rf"\b{m.group(1)} {m.group(2)}\b", corrected, re.I):
        return said[:m.start()] + m.group(2) + m.group(3) + said[m.end():]
    return corrected


def _follows(p: dict, sentence: str) -> bool:
    s = " ".join(sentence.lower().replace("’", "'").split())
    return all(re.search(r, s) for r in p["require"])


def patterns_view() -> dict:
    """All patterns with progress, and the pattern of the day (the next one not learned yet, from the learner's level)."""
    items = _patterns()
    done = {r["pattern_id"]: r["n"] for r in db.rows(
        "SELECT pattern_id, COUNT(DISTINCT lower(sentence)) n FROM pattern_attempts WHERE correct = 1 GROUP BY pattern_id")}
    read = _read_marks("pattern")
    for p in items:
        p["correct"] = min(done.get(p["id"], 0), PATTERN_GOAL)
        p["learned"] = p["correct"] >= PATTERN_GOAL
        p["read"] = p["id"] in read
    t = db.today()
    row = db.one("SELECT pattern_id FROM pattern_days WHERE day = ?", (t,))
    by_id = {p["id"]: p for p in items}
    today = row["pattern_id"] if row and row["pattern_id"] in by_id else None
    # a pattern already marked as read (or learned) is not opened again: the page starts on a fresh one
    if today and (by_id[today]["read"] or by_id[today]["learned"]):
        today = None
    if not today:
        level = db.get_settings()["level"]
        start = config.LEVELS.index(level) if level in config.LEVELS else 0
        order = sorted(items, key=lambda p: (config.LEVELS.index(p["level"]) < start, config.LEVELS.index(p["level"])))
        nxt = (next((p for p in order if not p["learned"] and not p["read"]), None)
               or next((p for p in order if not p["learned"]), order[0]))
        today = nxt["id"]
        db.execute("INSERT OR REPLACE INTO pattern_days(day, pattern_id) VALUES (?, ?)", (t, today))
    return {"today": today, "goal": PATTERN_GOAL, "patterns": items}


async def check_pattern(pattern_id: str, sentence: str) -> dict:
    p = _pattern(pattern_id)
    level = db.get_settings()["level"]
    follows = _follows(p, sentence)
    res = {"corrected": "", "explanation": "", "spoken_feedback": ""}
    changed: list[str] = []
    if follows:
        schema = {"type": "object", "properties": {k: {"type": "string"} for k in ("corrected", "explanation", "spoken_feedback")},
                  "required": ["corrected", "explanation", "spoken_feedback"]}
        for _ in range(2):  # the bigger model: these are exactly the classic mistakes a weaker check lets through
            res = await llm.chat([{"role": "user", "content": prompts.check_pattern(
                p["formula"], p["meaning"], sentence, level)}], schema=schema, temperature=0.3, num_predict=350,
                model=config.EXAMPLES_MODEL)
            if (res.get("corrected") or "").strip():
                break
        res["corrected"] = _fix_double_comparative(sentence, (res.get("corrected") or "").strip() or sentence)
        changed = _real_changes(sentence, res["corrected"], strict=True)
        if res.get("corrected") and not _follows(p, res["corrected"]):
            changed = []  # the "correction" dropped the pattern itself: not a usable correction
            res["corrected"] = ""
    correct = follows and not changed
    res["tip"] = ""
    if correct:
        if res.get("corrected") and _norm_words(res["corrected"]) != _norm_words(sentence):
            res["tip"] = res["corrected"]  # only small glue words differ
        res["explanation"] = "Well done! The pattern and the grammar are both right."
        res["spoken_feedback"] = "Great sentence! Well done."
    elif not follows:
        res["explanation"] = f"The pattern was not found in your sentence. Remember the formula: {p['formula']}"
        res["spoken_feedback"] = "Nice try, but use the pattern in your sentence. Try once more."
        res["corrected"] = ""
    else:
        expl = _drop_writing_nits(res.get("explanation", ""))
        parts = [s for s in re.split(r"(?<=[.!?;])\s+", expl) if set(changed) & set(_norm_words(s))]
        res["explanation"] = " ".join(parts) or "Look at the green words – that is where the mistake was."
    res.update(correct=correct, follows=follows)
    db.execute("INSERT INTO pattern_attempts(day, pattern_id, sentence, correct, feedback) VALUES (?, ?, ?, ?, ?)",
               (db.today(), pattern_id, sentence.strip(), int(correct), json.dumps(res)))
    res["progress"] = min(PATTERN_GOAL, db.one(
        "SELECT COUNT(DISTINCT lower(sentence)) n FROM pattern_attempts WHERE pattern_id = ? AND correct = 1", (pattern_id,))["n"])
    return res


async def pattern_examples(pattern_id: str, n: int) -> list[dict]:
    """The pattern's own examples (with Roman Urdu), then AI sentences checked like the Word Bank ones."""
    async with _example_lock(f"p{pattern_id}"):
        return await _pattern_examples(pattern_id, n)


def prefetch_pattern_examples(pattern_id: str, n: int = 10):
    """Make the day's examples while the learner reads the formula; gives way to anything they are waiting for."""
    asyncio.create_task(llm.run_in_background(pattern_examples(pattern_id, n), None))


async def _pattern_examples(pattern_id: str, n: int) -> list[dict]:
    p = _pattern(pattern_id)
    n = max(1, min(10, n))
    own = p["examples"]
    extra = db.get_json("SELECT data FROM pattern_examples WHERE pattern_id = ?", (pattern_id,)) or []
    rounds = 2 if extra else 4
    seen = {_norm_text(x["en"]) for x in own} | {_norm_text(x) for x in extra}
    level = db.get_settings()["level"]
    for _ in range(rounds):
        if len(own) + len(extra) >= n:
            break
        want = min(12, max(4, 2 * (n - len(own) - len(extra))))
        try:
            res = await llm.chat([{"role": "user", "content": prompts.pattern_examples(
                p["formula"], p["meaning"], level, want, [x["en"] for x in own] + extra)}],
                schema={"type": "object", "properties": {"sentences": {"type": "array", "items": {"type": "string"},
                                                                       "minItems": want, "maxItems": want}},
                        "required": ["sentences"]}, temperature=0.8, num_predict=100 + 30 * want)
        except llm.LLMError as e:
            if "invalid JSON" not in str(e):
                raise
            continue
        fresh = []
        for x in res.get("sentences") or []:
            x = " ".join((x or "").split()).strip("\"' ")
            key = _norm_text(x)
            if 4 <= len(key.split()) <= 25 and key not in seen and _follows(p, x) and not _URDU_SCRIPT.search(x):
                seen.add(key)
                fresh.append(x)
        extra += await _correct_only(fresh)
    db.execute("INSERT OR REPLACE INTO pattern_examples(pattern_id, data) VALUES (?, ?)", (pattern_id, json.dumps(extra)))
    return (own + [{"en": x, "ur": ""} for x in extra])[:n]


def _repeat_unit(words: list[str]) -> int:
    """Length of the part that the twister repeats (the whole text if it doesn't repeat)."""
    for times in range(len(words), 1, -1):
        if len(words) % times == 0:
            n = len(words) // times
            if all(words[i * n:(i + 1) * n] == words[:n] for i in range(times)):
                return n
    return len(words)


def check_twister(twister_id: str, step: int, spoken: str) -> dict:
    t = next((x for x in db.read_csv("twisters.csv") if x["id"] == twister_id), None)
    if not t or step not in (0, 1, 2):
        raise ValueError("Unknown tongue twister")
    tokens = t["text"].split()
    want = [(_sounds(x) or [""])[0] for x in tokens]
    heard = _join_split(_sounds(spoken), set(want))
    # "Red lorry, yellow lorry. Red lorry, yellow lorry.": saying it once is fine - check only as many repeats as said
    unit = _repeat_unit(want)
    times = max(1, min(len(want) // unit, round(len(heard) / unit)))
    checked = unit * times
    ok: list[bool | None] = [False] * checked + [None] * (len(tokens) - checked)
    for b in difflib.SequenceMatcher(a=want[:checked], b=heard, autojunk=False).get_matching_blocks():
        for i in range(b.a, b.a + b.size):
            ok[i] = True
    accuracy = round(100 * sum(o is True for o in ok) / checked)
    db.execute("INSERT INTO twister_attempts(day, twister_id, step, accuracy) VALUES (?, ?, ?, ?)",
               (db.today(), twister_id, step, accuracy))
    return {"accuracy": accuracy, "passed": accuracy >= int(t.get("pass") or TWISTER_PASS),
            "tokens": [{"text": x, "ok": o} for x, o in zip(tokens, ok)]}


def _clean_word(word: str) -> str:
    return word.strip().strip(".,!?;:\"'()").lower()


def _norm_words(text: str) -> list[str]:
    return re.findall(r"[a-z0-9']+", text.lower().replace("’", "'"))


def check_reading(original: str, spoken: str, plan_day: str | None = None) -> dict:
    """Compare what the learner read with the passage, word by word."""
    orig_tokens = re.findall(r"\S+", original)
    orig_norm = [(_norm_words(t) or [""])[0] for t in orig_tokens]
    spoken_norm = _norm_words(spoken)
    sm = difflib.SequenceMatcher(a=orig_norm, b=spoken_norm, autojunk=False)
    ok = [False] * len(orig_tokens)
    for block in sm.get_matching_blocks():
        for i in range(block.a, block.a + block.size):
            ok[i] = True
    scored = [i for i, n in enumerate(orig_norm) if n]
    correct = sum(1 for i in scored if ok[i])
    accuracy = round(100 * correct / max(1, len(scored)))
    db.execute("INSERT INTO messages(day, plan_day, mode, role, content, correction) VALUES (?, ?, 'reading', 'user', ?, ?)",
               (db.today(), plan_day or db.today(), spoken, f"accuracy {accuracy}%"))
    return {
        "accuracy": accuracy,
        "tokens": [{"text": t, "ok": ok[i] or not orig_norm[i]} for i, t in enumerate(orig_tokens)],
        "missed": sorted({orig_norm[i] for i in scored if not ok[i]}),
    }


# ------------------------------------------------------------------ word practice
async def check_sentence(word_id: int, sentence: str) -> dict:
    w = db.one("SELECT * FROM words WHERE id = ?", (word_id,))
    if not w:
        raise ValueError("Unknown word")
    level = db.get_settings()["level"]
    schema = {
        "type": "object",
        "properties": {
            "uses_word_correctly": {"type": "boolean"},
            "grammar_ok": {"type": "boolean"},
            "corrected": {"type": "string"},
            "explanation": {"type": "string"},
            "spoken_feedback": {"type": "string"},
        },
        "required": ["uses_word_correctly", "grammar_ok", "corrected", "explanation", "spoken_feedback"],
    }
    prompt = prompts.check_sentence(w["word"], w["pos"], w["meaning_en"], sentence, level)
    res = await llm.chat([{"role": "user", "content": prompt}], schema=schema, temperature=0.3, num_predict=400)
    # Decide from the model's own corrected sentence, not its yes/no (small models are inconsistent):
    # punctuation/capitals-only or article-only (a/an/the) changes count as correct when speaking.
    changed = _real_changes(sentence, res.get("corrected", ""))
    present = _uses_word(w["word"], sentence)
    uses_word = present  # checked here: the small model sometimes says "used" when the word isn't there
    correct = uses_word and not changed
    res["grammar_ok"] = not changed
    res["tip"] = ""
    if correct:
        if _norm_words(res.get("corrected", "")) != _norm_words(sentence):
            res["tip"] = res.get("corrected", "")  # only a/an/the differ: show gently
        # a correct sentence never gets the model's nit-picks (commas, capitals, he/she guesses...)
        res["explanation"] = f"Great! You used \"{w['word']}\" correctly."
        res["spoken_feedback"] = "Great sentence! Well done."
    elif not present:
        res["explanation"] = f"You didn't use the word \"{w['word']}\". Say a sentence with \"{w['word']}\" in it."
        res["spoken_feedback"] = f"Nice try, but I didn't hear the word {w['word']}. Try once more with it."
        res["corrected"] = ""
    else:
        # keep only explanation sentences about the words that really changed
        expl = _drop_writing_nits(res.get("explanation", ""))
        keys = set(changed)
        parts = [p for p in re.split(r"(?<=[.!?;])\s+", expl) if keys & set(_norm_words(p))]
        res["explanation"] = " ".join(parts) or "Look at the green words in the better sentence."
    res["correct"] = correct
    t = db.today()
    db.execute("INSERT INTO word_attempts(day, word_id, sentence, correct, feedback) VALUES (?, ?, ?, ?, ?)",
               (t, word_id, sentence, int(correct), json.dumps(res)))
    p = db.one("SELECT * FROM word_progress WHERE word_id = ?", (word_id,)) or {"box": 0}
    box = min(p["box"] + 1, len(REVIEW_INTERVALS) - 1) if correct else 0
    nxt = (date.today() + timedelta(days=REVIEW_INTERVALS[box])).isoformat()
    db.execute(
        "INSERT INTO word_progress(word_id, first_seen, last_seen, box, next_review, times_correct, times_wrong) "
        "VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(word_id) DO UPDATE SET last_seen=excluded.last_seen, "
        "box=excluded.box, next_review=excluded.next_review, "
        "times_correct=times_correct+excluded.times_correct, times_wrong=times_wrong+excluded.times_wrong",
        (word_id, t, t, box, nxt, int(correct), int(not correct)))
    return res


_WRITING_NITS = re.compile(r"comma|punctuat|period|full stop|apostrophe|capital|spelling|spelt|spelled|hyphen|"
                           r"question mark|exclamation", re.I)


# base -> past / past participle (and other irregular forms) of common irregular verbs
_IRREGULAR = {k: v.split() for k, v in {
    "be": "am is are was were been being", "have": "has had having", "do": "does did done doing",
    "go": "goes went gone going", "come": "comes came coming", "become": "becomes became becoming",
    "get": "gets got gotten getting", "give": "gives gave given giving", "take": "took taken",
    "make": "made", "see": "saw seen", "know": "knew known", "think": "thought", "bring": "brought",
    "buy": "bought", "catch": "caught", "teach": "taught", "fight": "fought", "seek": "sought",
    "find": "found", "feel": "felt", "keep": "kept", "leave": "left", "meet": "met", "sleep": "slept",
    "sweep": "swept", "weep": "wept", "creep": "crept", "lose": "lost", "send": "sent", "spend": "spent",
    "lend": "lent", "build": "built", "bend": "bent", "mean": "meant", "deal": "dealt", "dream": "dreamt dreamed",
    "learn": "learnt learned", "burn": "burnt burned", "spell": "spelt spelled", "smell": "smelt smelled",
    "say": "said", "pay": "paid", "lay": "laid", "lie": "lay lain lying lied", "tell": "told", "sell": "sold",
    "hold": "held", "stand": "stood", "understand": "understood", "hear": "heard", "win": "won",
    "run": "ran", "begin": "began begun", "drink": "drank drunk", "sing": "sang sung", "ring": "rang rung",
    "swim": "swam swum", "sink": "sank sunk", "shrink": "shrank shrunk", "stink": "stank stunk",
    "write": "wrote written", "ride": "rode ridden", "rise": "rose risen", "arise": "arose arisen",
    "drive": "drove driven", "hide": "hid hidden", "bite": "bit bitten", "eat": "ate eaten",
    "fall": "fell fallen", "forget": "forgot forgotten", "forgive": "forgave forgiven", "freeze": "froze frozen",
    "speak": "spoke spoken", "steal": "stole stolen", "break": "broke broken", "choose": "chose chosen",
    "wake": "woke woken", "wear": "wore worn", "tear": "tore torn", "bear": "bore born borne",
    "swear": "swore sworn", "shake": "shook shaken", "mistake": "mistook mistaken", "undertake": "undertook undertaken",
    "overcome": "overcame", "draw": "drew drawn", "grow": "grew grown", "throw": "threw thrown",
    "blow": "blew blown", "fly": "flew flown flies", "show": "showed shown", "sew": "sewed sewn",
    "fit": "fitted", "sit": "sat", "spit": "spat", "light": "lit lighted", "slide": "slid",
    "feed": "fed", "lead": "led", "bleed": "bled", "breed": "bred", "speed": "sped", "flee": "fled",
    "stick": "stuck", "strike": "struck", "hang": "hung", "dig": "dug", "spin": "spun", "swing": "swung",
    "shine": "shone shined", "shoot": "shot", "withdraw": "withdrew withdrawn", "forbid": "forbade forbidden",
    "foresee": "foresaw foreseen", "seek out": "sought out", "go through": "went through gone through",
}.items()}


def _forms(part: str) -> set[str]:
    """Spoken forms of one word: come -> comes, came, coming; study -> studied; stop -> stopped."""
    f = {part, part + "s", part + "es", part + "ed", part + "ing", part + "d", part + "'s"}
    if part.endswith("e"):
        f |= {part[:-1] + "ing", part[:-1] + "ed"}
    if part.endswith("y") and len(part) > 2 and part[-2] not in "aeiou":
        f |= {part[:-1] + "ies", part[:-1] + "ied"}
    if len(part) >= 3 and part[-1] not in "aeiouwxy" and part[-2] in "aeiou" and part[-3] not in "aeiou":
        f |= {part + part[-1] + "ed", part + part[-1] + "ing"}  # stop -> stopped, plan -> planning
    if part.endswith("ie"):
        f.add(part[:-2] + "ying")
    f.update(_IRREGULAR.get(part, []))
    for base, more in _IRREGULAR.items():  # compounds: overcome -> overcame
        if part != base and part.endswith(base) and len(part) - len(base) >= 2:
            f.update(part[:-len(base)] + m for m in more)
    return f


def _uses_word(word: str, sentence: str) -> bool:
    """Is the target word or phrase in the sentence, in any form? (came across, decided, studies, went through)"""
    toks = _norm_words(sentence)
    for part in _norm_words(word):
        forms = _forms(part)
        stem = part[:-1] if len(part) > 4 and part[-1] in "ey" else part
        if not any(t in forms or (len(stem) >= 5 and t.startswith(stem)) for t in toks):
            return False
    return True


def _drop_writing_nits(text: str) -> str:
    """Remove sentences about writing details - the learner is speaking."""
    parts = re.split(r"(?<=[.!?;])\s+", text or "")
    return " ".join(p for p in parts if p and not _WRITING_NITS.search(p)).strip()


async def upgrade_sentence(word: str, sentence: str) -> dict:
    """A richer B2/C1 way to say the learner's sentence, with the new expressions explained."""
    schema = {
        "type": "object",
        "properties": {
            "natural": {"type": "string"},
            "phrases": {"type": "array", "items": {"type": "object", "properties": {
                "phrase": {"type": "string"}, "instead_of": {"type": "string"},
                "meaning": {"type": "string"}, "level": {"type": "string"}},
                "required": ["phrase", "instead_of", "meaning", "level"]}},
        },
        "required": ["natural", "phrases"],
    }
    def usable(text: str) -> bool:
        # the practice word must stay in the sentence - a "better" sentence without it teaches the wrong thing
        return bool(text) and not _URDU_SCRIPT.search(text) and _norm_words(text) != _norm_words(sentence) \
            and _uses_word(word, text)

    res = {"natural": "", "phrases": []}
    messages = [{"role": "user", "content": prompts.upgrade_sentence(word, sentence[:600])}]
    for attempt in range(3):
        res = await llm.chat(messages, schema=schema, temperature=0.5 + 0.15 * attempt, num_predict=400,
                             model=config.UPGRADE_MODEL)
        natural = (res.get("natural") or "").strip()
        if usable(natural):
            break
        messages = messages[:1] + [
            {"role": "assistant", "content": json.dumps(res)},
            {"role": "user", "content": f"The sentence must contain the word \"{word}\" (any form). Write it again "
                                        f"with \"{word}\" in it, keeping the same meaning."}]
    natural = (res.get("natural") or "").strip()
    if not usable(natural):
        return {"natural": "", "phrases": []}
    low = natural.lower()
    phrases, seen = [], set()
    for p in res.get("phrases") or []:
        ph = (p.get("phrase") or "").strip().strip(".,'\"")
        if not ph or ph.lower() in seen or ph.lower() not in low or _URDU_SCRIPT.search(json.dumps(p)):
            continue  # only expressions that really are in the new sentence
        inst = (p.get("instead_of") or "").strip()
        inst_w, said_w = _norm_words(inst), set(_norm_words(sentence))
        # the replaced words must really be the learner's, and the swap must be a real change
        if len(inst_w) > 6 or len(_norm_words(ph)) > 6:
            continue  # whole sentences are not "expressions"
        if not inst_w or inst.lower() == ph.lower() or sum(t in said_w for t in inst_w) < max(1, len(inst_w) * 0.6):
            continue
        if set(_norm_words(ph)) <= said_w:
            continue
        if _uses_word(word, inst) and not _uses_word(word, ph):
            continue  # it replaced the practice word itself
        seen.add(ph.lower())
        lvl = (p.get("level") or "").upper()
        phrases.append({"phrase": ph, "instead_of": (p.get("instead_of") or "").strip(),
                        "meaning": (p.get("meaning") or "").strip(), "level": lvl if lvl in ("B1", "B2", "C1", "C2") else "B2"})
    return {"natural": natural, "phrases": phrases[:4]}


# Small "glue" words. Adding or dropping one of these is a polish tip in speech, not a mistake.
_MINOR_WORDS = {
    "a", "an", "the", "to", "from", "in", "on", "at", "of", "for", "with", "by", "about", "into", "up",
    "my", "your", "his", "her", "our", "their", "its", "this", "that", "these", "those", "some",
    "is", "are", "am", "was", "were", "be", "been", "it", "and", "or", "but", "so", "then", "also",
    "very", "just", "really", "too", "do", "does", "did", "will", "would", "can", "could",
}


def _real_changes(said: str, corrected: str, strict: bool = False) -> list[str]:
    """
    Real mistakes the correction fixed, ignoring punctuation/capitals.
    A word REPLACED by another (go -> went) is a mistake. Only adding/dropping small glue words is not.
    """
    a, b = _norm_words(said), _norm_words(corrected)
    if not b:
        return []
    out = []
    ops = difflib.SequenceMatcher(a=a, b=b, autojunk=False).get_opcodes()
    # a word only MOVED ("check up today with my doctor" -> "check up with my doctor today") is style, not a mistake
    dropped = [t for op, i1, i2, j1, j2 in ops if op == "delete" for t in a[i1:i2]]
    added = [t for op, i1, i2, j1, j2 in ops if op == "insert" for t in b[j1:j2]]
    moved = {t for t in dropped if t in added}
    for op, i1, i2, j1, j2 in ops:
        old, new = a[i1:i2], b[j1:j2]
        if op in ("insert", "delete"):
            old, new = [t for t in old if t not in moved], [t for t in new if t not in moved]
        if op == "replace":
            old_c = [t for t in old if t not in _MINOR_WORDS]
            new_c = [t for t in new if t not in _MINOR_WORDS]
            # sound-alike swap (visually -> usually) is a speech-recognition mis-hearing, not the learner's mistake
            # (but tall -> taller, clean -> cleaned is grammar: one word is the other plus an ending)
            if len(old) == len(new) == 1 and old_c and new_c and \
                    difflib.SequenceMatcher(a=old[0], b=new[0]).ratio() >= 0.75 and \
                    not (old[0].startswith(new[0]) or new[0].startswith(old[0])):
                continue
            # "go"->"went" (content word changed) or "in"->"on" swapped 1:1 is a real slip
            if old_c or new_c or (len(old) == len(new) == 1):
                out += old + new
        elif op == "insert":
            # a word the learner left out is a real mistake; a word they ADDED that the model dropped is just style
            out += [t for t in new if t not in _MINOR_WORDS]
        elif op == "delete" and strict:
            # in pattern practice a dropped word is the fix itself ("too much hot", "such a weather")
            out += old
    return out


async def define(word: str, context: str = "") -> dict:
    word = _clean_word(word)
    cached = db.get_json("SELECT data FROM definitions WHERE word = ?", (word,))
    if cached:
        return cached
    known = db.one("SELECT * FROM words WHERE word = ?", (word,))
    if known and known["meaning_en"]:
        data = {"word": word, "pronunciation": known["pronunciation"], "meaning_ur": known["meaning_ur"],
                "meaning_en": known["meaning_en"], "example": known["example"]}
    else:
        schema = {"type": "object", "properties": {k: {"type": "string"} for k in
                  ("meaning_en", "example")},
                  "required": ["meaning_en", "example"]}
        prompt = prompts.define(word, context)
        data = None
        for attempt in range(3):
            try:
                data = await llm.chat([{"role": "user", "content": prompt}], schema=schema,
                                      temperature=0.2 + 0.2 * attempt, num_predict=250)
            except llm.LLMError as e:
                if "invalid JSON" not in str(e):
                    raise
                continue
            # English fields must really be English; Urdu script anywhere means a bad answer
            if not any(_URDU_SCRIPT.search(data.get(k, "") or "") for k in ("meaning_en", "example")) \
                    and data.get("meaning_en"):
                break
            data = None
        if not data:
            raise llm.LLMError(f"Could not explain '{word}' right now. Please click the word again.")
        data["word"], data["pronunciation"] = word, ""   # the small model's respellings are unreliable
    db.execute("INSERT OR REPLACE INTO definitions(word, data) VALUES (?, ?)", (word, json.dumps(data)))
    return data


# ------------------------------------------------------------------ conversation
def _system_prompt(mode: str, ctx_id: int | None) -> str:
    s = db.get_settings()
    level = s["level"]
    me = persona_name(s["voice"])
    learner = s.get("name") or "the learner"
    plan = db.get_json("SELECT data FROM daily_plan WHERE day = ?", (db.today(),)) or {}
    today_words = [w["word"] for w in _words_by_ids(plan.get("new_word_ids", []))]

    base = prompts.partner_system(me, learner, level, config.LEVEL_NAMES[level], today_words)
    if mode == "topic" and ctx_id:
        t = db.one("SELECT * FROM topics WHERE id = ?", (ctx_id,))
        if t:
            return base + prompts.topic_context(t["title"], t["guideline"], t["phrases"], t.get("points") or "")
    elif mode == "roleplay" and ctx_id:
        r = db.one("SELECT * FROM roleplays WHERE id = ?", (ctx_id,))
        if r:
            return base + prompts.roleplay_context(r["scenario"], r["ai_role"], r["user_role"], r["goal"],
                                                   r.get("points") or "")
    return base + prompts.FREE_CONTEXT


CHAT_SCHEMA = {
    "type": "object",
    "properties": {
        "learner_sentence_corrected": {"type": "string"},
        "mistake_explanation": {"type": "string"},
        "reply": {"type": "string"},
    },
    "required": ["learner_sentence_corrected", "mistake_explanation", "reply"],
}

_URDU_SCRIPT = re.compile(r"[؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿]")


_ENGLISH_COMMON = set("""the a an is are was were be to of and in on at for with it he she they we you i my his her
their our this that there have has had do does did not but or so as from by can will would one very then when what""".split())


def _looks_english(text: str) -> bool:
    """Reject passages the model wrote in Urdu / Roman Urdu: real English is full of these little words."""
    if not text or _URDU_SCRIPT.search(text):
        return False
    toks = _norm_words(text)
    return len(toks) >= 20 and sum(t in _ENGLISH_COMMON for t in toks) / len(toks) >= 0.18


def _fix_ur(text: str) -> str:
    """Drop text the model wrote in Urdu script instead of Roman Urdu."""
    return "" if _URDU_SCRIPT.search(text or "") else (text or "")


def _is_real_correction(better: str, said: str) -> bool:
    """The 'correction' must be the learner's own sentence, changed a little - not a new sentence."""
    a, b = _norm_words(better), _norm_words(said)
    if not a or not b or a == b:
        return False
    return difflib.SequenceMatcher(a=a, b=b, autojunk=False).ratio() >= 0.5


_CHANGE_RE = re.compile(
    r"\b(change|switch|new|another|different|next|skip|other)\b.{0,25}\b(topic|question|subject|thing|one)\b"
    r"|\bsomething (else|different|new)\b|\btalk about (something|anything) else\b|\bboring\b|\bskip (it|this)\b"
    r"|\b(topic|question) (change|badlo|badal)", re.I)


_SUBJECTS = ("childhood/school days", "travel/trip", "movies/film", "cooking/recipe", "friends/friend",
             "work/job", "future plans/dream", "festivals/eid", "sports/cricket", "weather/rain",
             "your city/neighbourhood", "shopping/market", "technology/phone", "books/reading", "pets/animal",
             "music/song", "a funny memory/funny", "cars/driving", "weekends/weekend", "learning new skills/skill")


def _similar(a: str, b: str) -> bool:
    a, b = _norm_words(a), _norm_words(b)
    return bool(a and b) and difflib.SequenceMatcher(a=a, b=b, autojunk=False).ratio() > 0.75


# different sides of one topic, so the talk moves on instead of circling one question
_ANGLES = (  # (hint for the model, ready question if the model keeps repeating itself)
    ("your own experience of it", "Can you tell me about your own experience with {t}?"),
    ("a memory from the past about it", "Do you have a memory from your childhood about {t}?"),
    ("your opinion - is it good or bad, and why", "What is your opinion about {t}? Is it good or bad?"),
    ("Pakistan compared with other countries", "How is {t} in Pakistan different from other countries?"),
    ("plans or hopes for the future", "What are your plans for the future about {t}?"),
    ("the people in your life and this subject", "Who in your life do you talk to about {t}?"),
    ("a problem with it and how to solve it", "What is one problem with {t}, and how can we solve it?"),
    ("what you like most and least about it", "What do you like most and least about {t}?"),
    ("a short story - a time something happened", "Can you tell me a short story about {t}?"),
    ("advice for a friend about it", "What advice would you give a friend about {t}?"),
    ("how it has changed over the years", "How has {t} changed over the years?"),
    ("a 'what if' question about it", "If you could change one thing about {t}, what would it be?"),
)

_SUBJECT_Q = {
    "childhood/school days": "What was your favourite thing about school when you were a child?",
    "travel/trip": "What is the best place you have ever visited?",
    "movies/film": "What is a good movie you watched recently?",
    "cooking/recipe": "Can you cook? What is your best dish?",
    "friends/friend": "Tell me about your best friend. How did you meet?",
    "work/job": "What do you like most about your work or studies?",
    "future plans/dream": "What is one dream you have for the next five years?",
    "festivals/eid": "How does your family celebrate Eid?",
    "sports/cricket": "Do you like cricket or any other sport?",
    "weather/rain": "Which season do you like most, and why?",
    "your city/neighbourhood": "What do you like about the city you live in?",
    "shopping/market": "Do you like shopping online or in the market?",
    "technology/phone": "Which app do you use the most on your phone?",
    "books/reading": "Do you like reading? What was the last thing you read?",
    "pets/animal": "Do you like animals? Have you ever had a pet?",
    "music/song": "What kind of music do you like?",
    "a funny memory/funny": "Can you tell me about a funny thing that happened to you?",
    "cars/driving": "Can you drive? How do you usually travel around?",
    "weekends/weekend": "What did you do last weekend?",
    "learning new skills/skill": "What new skill would you like to learn?",
}


_STOP = _ENGLISH_COMMON | set("""do you your yours me what how why where who which whats about tell like any some
really kind sort much many more most also just about usually often ever today now think know""".split())

_STUCK_ANSWER = re.compile(r"^\W*(i don'?t know|no idea|not sure|nothing|no|yes|ok(ay)?|hmm+|i already (told|said)|"
                           r"same|as i said|i told you)\b", re.I)


def _questions(text: str) -> list[str]:
    """The question sentences of a reply (the part that steers the talk)."""
    return [q.strip() for q in re.findall(r"[^.!?]*\?", text or "") if len(_norm_words(q)) >= 2]


def _content(text: str) -> set[str]:
    return {w.rstrip("s") for w in _norm_words(text) if w not in _STOP and len(w) > 2}


def _same_question(q: str, prev: str) -> bool:
    """True when two questions ask the same thing, even with other words."""
    a, b = _norm_words(q), _norm_words(prev)
    if a and b and difflib.SequenceMatcher(a=a, b=b, autojunk=False).ratio() > 0.6:
        return True
    ca, cb = _content(q), _content(prev)
    return len(ca) >= 1 and len(cb) >= 1 and len(ca & cb) / len(ca | cb) >= 0.5


def _near(reply: str, last_qs: list[str]) -> bool:
    """Looser test, used when the learner could not answer: don't ask almost the same thing again."""
    for q in _questions(reply):
        for p in last_qs:
            a, b = _norm_words(q), _norm_words(p)
            if difflib.SequenceMatcher(a=a, b=b, autojunk=False).ratio() > 0.45 or _content(q) & _content(p):
                return True
    return False


def _repeats(reply: str, asked_qs: list[str]) -> bool:
    qs = _questions(reply)
    return bool(qs) and any(_same_question(q, p) for q in qs for p in asked_qs)


def _is_stuck(history: list[dict], user_text: str | None) -> bool:
    """The talk is going in a circle: the learner can't/won't answer, or the last questions ask the same thing."""
    if user_text and _STUCK_ANSWER.match(user_text) and len(_norm_words(user_text)) <= 5:
        return True
    last = [_questions(m["content"]) for m in history if m.get("role") == "assistant" and m.get("content")][-2:]
    return len(last) == 2 and any(_same_question(a, b) for a in last[0] for b in last[1])


async def converse(mode: str, ctx_id: int | None, history: list[dict], user_text: str | None,
                   plan_day: str | None = None) -> dict:
    messages = [{"role": "system", "content": _system_prompt(mode, ctx_id)}]
    for m in history[-16:]:
        if m.get("role") in ("user", "assistant") and m.get("content"):
            messages.append({"role": m["role"], "content": m["content"]})
    if user_text:
        messages.append({"role": "user", "content": user_text})
    else:
        starter = ""
        if mode == "topic" and ctx_id:
            starter = (db.one("SELECT starter FROM topics WHERE id = ?", (ctx_id,)) or {}).get("starter", "")
        elif mode == "roleplay" and ctx_id:
            starter = (db.one("SELECT starter FROM roleplays WHERE id = ?", (ctx_id,)) or {}).get("starter", "")
        messages.append({"role": "user", "content": prompts.opening(starter)})

    asked = [m["content"] for m in history if m.get("role") == "assistant" and m.get("content")][-10:]
    asked_qs = [q for a in asked for q in _questions(a)]
    turns = sum(1 for m in history if m.get("role") == "user")

    said_all = " ".join(asked).lower()
    subject = random.choice([s for s in _SUBJECTS if not any(k in said_all for k in s.split("/"))] or list(_SUBJECTS))
    title = ""
    if mode == "topic" and ctx_id:
        title = (db.one("SELECT title FROM topics WHERE id = ?", (ctx_id,)) or {}).get("title", "")
    title = re.sub(r"^(my|our)\b", "your", title.strip().lower()) or "this topic"
    start = turns + (ctx_id or 0)
    pts = []
    if mode == "topic" and ctx_id:
        pts = [p for p in ((db.one("SELECT points FROM topics WHERE id = ?", (ctx_id,)) or {}).get("points") or "").split("|")
               if p.strip()]
    said_by_me = " ".join(m["content"] for m in history if m.get("role") == "user" and m.get("content"))
    talked = _content(said_all + " " + said_by_me)

    def covered(p: str) -> bool:  # most of the point's words have come up in the talk already
        c = _content(p)
        return bool(c) and len(c & talked) / len(c) >= 0.6
    open_pts = [p for p in pts if not covered(p)]
    angle = next((x for k in range(len(_ANGLES)) for x in [_ANGLES[(start + k) % len(_ANGLES)]]
                  if not _repeats(x[1].format(t=title), asked_qs)), _ANGLES[start % len(_ANGLES)])

    def fresh_subject() -> str:
        return subject.split("/")[0]

    def next_angle() -> str:
        if open_pts:
            return f"the learner's own point: {open_pts[0]}"
        return angle[0]

    def ready_question() -> str:
        if mode == "topic" and open_pts:
            return f"You wrote: “{open_pts[0]}”. Can you tell me more about that?"
        return angle[1].format(t=title) if mode == "topic" else _SUBJECT_Q[subject]

    if asked_qs:  # the small model forgets what it asked: remind it every turn
        messages.append({"role": "system", "content":
            "Questions you already asked in this call - do NOT ask any of these again, not even in other words: "
            + " | ".join(asked_qs[-8:])})

    stuck = bool(user_text) and _is_stuck(history, user_text)
    last_qs = _questions(asked[-1]) if asked else []
    move_on = ""
    if user_text and _CHANGE_RE.search(user_text):
        move_on = (f"The learner wants something different. Drop the current question. Say 'Sure!' and ask ONE new, "
                   f"simple question about this new subject: {fresh_subject()}.")
    elif stuck:
        if mode == "roleplay":
            move_on = ("The scene is stuck. Do not ask the same thing again: accept what the learner said and move the "
                       "scene forward to its next step with a new question.")
        elif mode == "topic":
            move_on = (f"The talk is stuck on one question. Leave it, react briefly, and ask ONE new question about "
                       f"a different side of the topic: {next_angle()}.")
        else:
            move_on = (f"The talk is stuck on one question. Leave it, react briefly, and ask ONE new question about "
                       f"something else: {fresh_subject()}.")
    elif user_text and mode == "topic" and turns and turns % 3 == 0:
        # after a few answers on one thread, open a new side of the topic
        move_on = (f"You have talked about this part long enough. React briefly, then ask ONE question about a new "
                   f"side of the topic: {next_angle()}.")
    if move_on:
        messages.append({"role": "system", "content": move_on})

    res = await llm.chat(messages, schema=CHAT_SCHEMA, temperature=0.75, num_predict=350)
    for _ in range(2):  # the small model sometimes asks the same thing again
        reply = res.get("reply") or ""
        if not (any(_similar(reply, a) for a in asked) or _repeats(reply, asked_qs)
                or (stuck and last_qs and _near(reply, last_qs))):
            break
        target = ("move the scene forward to its next step" if mode == "roleplay" else
                  f"ask about {next_angle() if mode == 'topic' else fresh_subject()}")
        messages.append({"role": "system", "content":
            f"You asked that before. Say something new and {target}, with a question you have not asked yet."})
        res = await llm.chat(messages, schema=CHAT_SCHEMA, temperature=0.95, num_predict=350)
    reply = " ".join(re.sub(r"[{}]", " ", res.get("reply") or "").split())  # the small model sometimes leaves a stray brace
    if mode != "roleplay" and (_repeats(reply, asked_qs) or any(_similar(reply, a) for a in asked)):
        # still circling: keep its short reaction, swap the question for a new one
        first = re.match(r"[^.!?]+[.!]", reply)
        reaction = first.group(0).strip() if first and len(_norm_words(first.group(0))) <= 8 else "Okay!"
        reply = f"{reaction} {ready_question()}"
    correction = _fix_ur((res.get("mistake_explanation") or "").strip())
    better = (res.get("learner_sentence_corrected") or "").strip()
    if not user_text or not _is_real_correction(better, user_text):
        correction, better = "", ""
    t = db.today()
    if user_text:
        db.execute("INSERT INTO messages(day, plan_day, mode, role, content, correction) VALUES (?, ?, ?, 'user', ?, ?)",
                   (t, plan_day or t, mode, user_text, json.dumps({"correction": correction, "better": better}) if better else ""))
    db.execute("INSERT INTO messages(day, plan_day, mode, role, content) VALUES (?, ?, ?, 'assistant', ?)",
               (t, plan_day or t, mode, reply))
    return {"reply": reply, "correction": correction, "better": better}


# ------------------------------------------------------------------ end of day
async def finish_session() -> dict:
    t = db.today()
    s = db.get_settings()
    level = s["level"]
    said = [r["content"] for r in db.rows(
        "SELECT content FROM messages WHERE day = ? AND role = 'user' AND mode != 'reading' ORDER BY id", (t,))]
    attempts = db.rows("SELECT w.word, a.sentence, a.correct FROM word_attempts a JOIN words w ON w.id = a.word_id "
                       "WHERE a.day = ? ORDER BY a.id", (t,))
    reading = [r["correction"] for r in db.rows(
        "SELECT correction FROM messages WHERE day = ? AND mode = 'reading'", (t,))]
    if not said and not attempts:
        raise ValueError("Practise a little first: words, reading or conversation.")

    schema = {
        "type": "object",
        "properties": {
            "score": {"type": "integer"},
            "strengths": {"type": "array", "items": {"type": "string"}},
            "mistakes": {"type": "array", "items": {"type": "object", "properties": {
                "you_said": {"type": "string"}, "better": {"type": "string"}, "why": {"type": "string"}},
                "required": ["you_said", "better", "why"]}},
            "tips": {"type": "array", "items": {"type": "string"}},
            "summary_ur": {"type": "string"},
            "spoken_summary": {"type": "string"},
        },
        "required": ["score", "strengths", "mistakes", "tips", "summary_ur", "spoken_summary"],
    }
    prompt = prompts.daily_feedback(level, said[-40:], attempts[-25:], reading)
    fb = await llm.chat([{"role": "user", "content": prompt}], schema=schema, temperature=0.4, num_predict=1200)
    score = max(1, min(10, int(fb.get("score") or 5)))
    fb["score"] = score
    _drop_urdu_script(fb)
    db.execute("INSERT OR REPLACE INTO sessions(day, level, score, feedback) VALUES (?, ?, ?, ?)",
               (t, level, score, json.dumps(fb)))

    # streak
    last = s.get("last_session_day", "")
    if last != t:
        yesterday = (date.today() - timedelta(days=1)).isoformat()
        streak = int(s.get("streak") or 0) + 1 if last == yesterday else 1
        db.set_setting("streak", streak)
        db.set_setting("last_session_day", t)

    fb["level_up"] = _maybe_level_up(level)
    return fb


def _drop_urdu_script(fb: dict):
    """The small model sometimes slips into Urdu script: drop those bits, fall back to the English summary."""
    for k in ("strengths", "tips"):
        fb[k] = [x for x in fb.get(k) or [] if not _URDU_SCRIPT.search(x)]
    for m in fb.get("mistakes") or []:
        if _URDU_SCRIPT.search(m.get("why", "")):
            m["why"] = ""
    if not fb.get("summary_ur") or _URDU_SCRIPT.search(fb["summary_ur"]):
        fb["summary_ur"] = "" if _URDU_SCRIPT.search(fb.get("spoken_summary", "")) else fb.get("spoken_summary", "")


def my_words(status: str = "all") -> list[dict]:
    """Every word met so far (each day's new words are added when the day's lesson is made), newest first."""
    rows = db.rows(
        "SELECT w.id, w.word, w.level, w.pos, w.pronunciation, w.meaning_en, w.example, w.source, "
        "p.first_seen, p.last_seen, p.times_correct, p.times_wrong, p.box, p.next_review "
        "FROM word_progress p JOIN words w ON w.id = p.word_id ORDER BY p.last_seen DESC, w.word")
    t = db.today()
    for r in rows:
        r["learned"] = (r["times_correct"] or 0) > 0
        r["due"] = bool(r["next_review"]) and r["next_review"] <= t
    my = db.rows("SELECT word_id, sentence, correct FROM word_attempts ORDER BY id")
    last = {}
    for a in my:
        last[a["word_id"]] = a["sentence"]
    read = _read_marks("word")
    for r in rows:
        r["my_sentence"] = last.get(r["id"], "")
        r["read"] = str(r["id"]) in read
    return rows


READ_KINDS = ("word", "pattern")


def _read_marks(kind: str) -> set[str]:
    return {r["item"] for r in db.rows("SELECT item FROM read_marks WHERE kind = ?", (kind,))}


def mark_read(kind: str, items: list[str], read: bool) -> dict:
    """Mark words or patterns as read (or unread again)."""
    if kind not in READ_KINDS:
        raise ValueError("Unknown kind")
    for item in items[:500]:
        if read:
            db.execute("INSERT OR IGNORE INTO read_marks(kind, item, day) VALUES (?, ?, ?)", (kind, str(item), db.today()))
        else:
            db.execute("DELETE FROM read_marks WHERE kind = ? AND item = ?", (kind, str(item)))
    return {"ok": True}


EXAMPLE_COUNTS = (3, 5, 10)


_example_locks: dict[str, asyncio.Lock] = {}


def _example_lock(key: str) -> asyncio.Lock:
    return _example_locks.setdefault(key, asyncio.Lock())


async def word_examples(word_id: int, n: int) -> list[str]:
    """n everyday sentences using one word, made once by the AI and kept, so repeating is instant."""
    async with _example_lock(f"w{word_id}"):
        return await _word_examples(word_id, n)


async def _word_examples(word_id: int, n: int) -> list[str]:
    w = db.one("SELECT * FROM words WHERE id = ?", (word_id,))
    if not w:
        raise ValueError("Unknown word")
    n = max(1, min(10, n))
    have = db.get_json("SELECT data FROM word_examples WHERE word_id = ?", (word_id,)) or []
    rounds = 2 if have else 4  # asked before and still short: one more try, not a long wait every time
    if not have and w["example"]:
        have = [w["example"]]
    seen = {_norm_text(x) for x in have}
    level = db.get_settings()["level"]
    for _ in range(rounds):
        if len(have) >= n:
            break
        want = min(12, max(4, 2 * (n - len(have))))  # about half fail the strict checks below
        try:
            # the small model writes quickly; _correct_only below has both models check every sentence
            res = await llm.chat([{"role": "user", "content": prompts.word_examples(
                w["word"], w["pos"], w["meaning_en"], level, want, have)}],
                schema={"type": "object", "properties": {"sentences": {"type": "array", "items": {"type": "string"},
                                                                       "minItems": want, "maxItems": want}},
                        "required": ["sentences"]}, temperature=0.8, num_predict=100 + 30 * want)
        except llm.LLMError as e:
            if "invalid JSON" not in str(e):
                raise
            continue
        fresh = []
        for x in res.get("sentences") or []:
            x = " ".join((x or "").split()).strip("\"' ")
            key = _norm_text(x)
            if (4 <= len(key.split()) <= 25 and key not in seen and _uses_word(w["word"], x)
                    and not _URDU_SCRIPT.search(x)):
                seen.add(key)
                fresh.append(x)
        # the small model checks them all, then the big one one by one: each good sentence is saved (and shown) at once
        for x in await _correct_only(fresh, models=(config.LLM_MODEL,)):
            if len(have) >= n:
                break
            if await _correct_only([x], models=(config.EXAMPLES_MODEL,)):
                have.append(x)
                db.execute("INSERT OR REPLACE INTO word_examples(word_id, data) VALUES (?, ?)",
                           (word_id, json.dumps(have)))
    db.execute("INSERT OR REPLACE INTO word_examples(word_id, data) VALUES (?, ?)", (word_id, json.dumps(have)))
    return have[:n]


# ---- sentences and word forms are made in the background; the page asks how far they are
_jobs: dict[str, asyncio.Task] = {}
_gave_up: dict[str, int] = {}   # job key -> count it could not reach (no endless retries)


def _start(key: str, coro_fn, done_ok) -> bool:
    """Run optional AI work once per key, in the background (any real request cancels it)."""
    if key in _jobs:
        return True

    async def run():
        try:
            res = await llm.run_in_background(coro_fn(), None)
        except Exception as e:  # e.g. the AI is down: the page shows "make more" instead of waiting forever
            print(f"[jobs] {key}: {e}")
            _gave_up[key] = 1
            return
        if res is not None and not done_ok(res):
            _gave_up[key] = 1
    try:
        task = asyncio.get_running_loop().create_task(run())
    except RuntimeError:
        return False
    _jobs[key] = task
    task.add_done_callback(lambda t: (_jobs.pop(key, None), t.cancelled() or t.exception()))
    return True


def _stored_examples(w: dict) -> list[str]:
    have = db.get_json("SELECT data FROM word_examples WHERE word_id = ?", (w["id"],)) or []
    have = have or ([w["example"]] if w["example"] else [])
    return [re.sub(r"\s*\((v|n|adj|adv|noun|verb)\.?\)\s*$", "", x) for x in have]  # "... neighbors. (v)"


def examples_state(word_id: int, n: int, more: bool = False) -> dict:
    """The sentences made so far; starts making the rest in the background."""
    w = db.one("SELECT * FROM words WHERE id = ?", (word_id,))
    if not w:
        raise ValueError("Unknown word")
    n = max(1, min(10, n))
    have = _stored_examples(w)
    key = f"ex{word_id}:{n}"
    if more:
        _gave_up.pop(key, None)
    running = any(k.startswith(f"ex{word_id}:") for k in _jobs)
    if len(have) < n and not running and key not in _gave_up:
        running = _start(key, lambda: word_examples(word_id, n), lambda r: len(r) >= n)
    return {"sentences": have[:n], "generating": running and len(have) < n, "target": n}


def _regular(base: str) -> dict:
    """Spelling rules for a regular verb."""
    b = base
    cvc = len(b) >= 3 and b[-1] not in "aeiouwxy" and b[-2] in "aeiou" and b[-3] not in "aeiou" and len(b) <= 4
    if b.endswith("e"):
        ed, ing = b + "d", (b + "ing" if b.endswith(("ee", "ye", "oe")) else b[:-1] + "ing")
    elif b.endswith("y") and b[-2:-1] not in tuple("aeiou"):
        ed, ing = b[:-1] + "ied", b + "ing"
    elif cvc:
        ed, ing = b + b[-1] + "ed", b + b[-1] + "ing"
    else:
        ed, ing = b + "ed", b + "ing"
    if b.endswith("ie"):
        ing = b[:-2] + "ying"
    if b.endswith(("s", "x", "z", "ch", "sh", "o")):
        s = b + "es"
    elif b.endswith("y") and b[-2:-1] not in tuple("aeiou"):
        s = b[:-1] + "ies"
    else:
        s = b + "s"
    return {"base": b, "past": ed, "past_participle": ed, "ing": ing, "third_person": s}


def _clean_verb_forms(word: str, vf: dict | None) -> dict | None:
    """Keep the model's verb forms only where they are real forms of the word; otherwise use the spelling rules."""
    if not vf or not (vf.get("past") or "").strip():
        return None
    parts = _norm_words(word)
    if not parts:
        return None
    head, rest = parts[0], " ".join(parts[1:])
    rule = _regular(head)
    ok = _forms(head)
    out = {}
    for k in ("base", "past", "past_participle", "ing", "third_person"):
        got = _norm_words(vf.get(k) or "")
        first = got[0] if got else ""
        if k == "base":
            first = head
        elif first not in ok or (k == "ing" and not first.endswith("ing")) or \
                (k == "third_person" and not first.endswith("s")):
            first = rule[k]
        out[k] = (first + (" " + rest if rest else "")).strip()
    return out


async def word_forms(word_id: int) -> dict:
    """Verb forms and word family of one word, made once by the big model and kept."""
    w = db.one("SELECT * FROM words WHERE id = ?", (word_id,))
    if not w:
        raise ValueError("Unknown word")
    have = db.get_json("SELECT data FROM word_forms WHERE word_id = ?", (word_id,))
    if have:
        return have
    vf_props = {k: {"type": "string"} for k in ("base", "past", "past_participle", "ing", "third_person")}
    schema = {"type": "object", "properties": {
        "self_when": {"type": "string"},
        "verb_forms": {"type": "object", "properties": vf_props, "required": list(vf_props)},
        "family": {"type": "array", "maxItems": 4, "items": {"type": "object", "properties": {
            "word": {"type": "string"}, "pos": {"type": "string"}, "when": {"type": "string"},
            "example": {"type": "string"}}, "required": ["word", "pos", "when", "example"]}}},
        "required": ["self_when", "verb_forms", "family"]}
    res = None
    for _ in range(2):
        try:
            res = await llm.chat([{"role": "user", "content": prompts.word_forms(w["word"], w["pos"], w["meaning_en"])}],
                                 schema=schema, temperature=0.2, num_predict=500, model=config.EXAMPLES_MODEL)
            break
        except llm.LLMError as e:
            if "invalid JSON" not in str(e):
                raise
    if not res:
        raise llm.LLMError("The AI could not make the word forms – try again later.")
    is_verb = (w["pos"] or "") in ("verb", "phrase", "") and not (w["pos"] == "phrase" and len(_norm_words(w["word"])) > 1
                                                                 and _norm_words(w["word"])[0] in _STOP)
    head = (_norm_words(w["word"]) or [""])[0]
    family, seen = [], {w["word"].lower()}
    for f in res.get("family") or []:
        fw = " ".join(_norm_words(f.get("word") or ""))
        ex = (f.get("example") or "").strip()
        pre = min(4, len(head) - 1) if len(head) > 3 else len(head)
        if (not fw or fw in seen or len(fw.split()) > 2 or fw in _forms(head) or not fw.startswith(head[:pre])
                or not re.search(rf"\b{re.escape(fw)}\b", ex.lower()) or _URDU_SCRIPT.search(ex + (f.get("when") or ""))):
            continue
        seen.add(fw)
        family.append({"word": fw, "pos": (f.get("pos") or "").strip().lower(), "when": (f.get("when") or "").strip(),
                       "example": ex})
    data = {"self_when": _fix_ur((res.get("self_when") or "").strip()),
            "verb_forms": _clean_verb_forms(w["word"], res.get("verb_forms")) if is_verb else None,
            "family": family}
    db.execute("INSERT OR REPLACE INTO word_forms(word_id, data) VALUES (?, ?)", (word_id, json.dumps(data)))
    return data


def forms_state(word_id: int, retry: bool = False) -> dict:
    data = db.get_json("SELECT data FROM word_forms WHERE word_id = ?", (word_id,))
    if data:
        return {"forms": data, "generating": False}
    key = f"fo{word_id}"
    if retry:
        _gave_up.pop(key, None)
    running = key not in _gave_up and _start(key, lambda: word_forms(word_id), lambda r: bool(r))
    return {"forms": None, "generating": running}


def queue_word_extras(word_id: int) -> None:
    """A new word: make its first 3 sentences and its forms in the background."""
    async def both():
        await word_examples(word_id, 3)
        return await word_forms(word_id)
    _start(f"new{word_id}", both, lambda r: True)


async def idle_worker() -> None:
    """While nobody uses the AI, keep making sentences and forms for every Word Bank word (newest first)."""
    failed: set[int] = set()
    while True:
        await asyncio.sleep(20)
        try:
            if not llm.idle(90) or _jobs:
                continue
            rows = db.rows("SELECT w.id, w.example, w.word, "
                           "(SELECT data FROM word_examples e WHERE e.word_id = w.id) ex, "
                           "(SELECT 1 FROM word_forms f WHERE f.word_id = w.id) fo "
                           "FROM word_progress p JOIN words w ON w.id = p.word_id ORDER BY p.last_seen DESC, w.id DESC")
            todo = next((r for r in rows if r["id"] not in failed and
                         (len(json.loads(r["ex"]) if r["ex"] else []) < 3 or not r["fo"])), None)
            if not todo:
                continue
            wid = todo["id"]

            async def work():
                ex = await word_examples(wid, 3)
                fo = await word_forms(wid)
                return len(ex) >= 3 and bool(fo)
            ok = await llm.run_in_background(work(), None)
            if ok is False:
                failed.add(wid)
        except llm.LLMError:
            if "todo" in locals() and todo:
                failed.add(todo["id"])
        except Exception as e:  # never let the helper die
            print(f"[idle] {e}")


async def _correct_only(sentences: list[str], models=None) -> list[str]:
    """Keep the sentences that both models call correct English: each one alone lets some mistakes through."""
    schema = {"type": "object", "properties": {"checks": {"type": "array", "items": {"type": "object", "properties": {
        "n": {"type": "integer"}, "correct": {"type": "boolean"}}, "required": ["n", "correct"]}}}, "required": ["checks"]}
    for model in models or (config.LLM_MODEL, config.EXAMPLES_MODEL):
        if not sentences:
            break
        try:
            r = await llm.chat([{"role": "user", "content": prompts.check_examples(sentences)}], schema=schema,
                               temperature=0, num_predict=30 + 25 * len(sentences), model=model)
        except llm.LLMError as e:
            if "invalid JSON" not in str(e):
                raise
            return []  # unchecked sentences are not shown
        ok = {c.get("n") for c in r.get("checks") or [] if c.get("correct") is True}
        sentences = [s for i, s in enumerate(sentences) if i + 1 in ok]
    return sentences


async def add_own_word(text: str) -> dict:
    """A word the learner wants to learn: the AI writes its meaning and example, then it joins the Word Bank today."""
    word = " ".join(re.sub(r"[^A-Za-z' -]", " ", text).split()).strip(" '-")
    if not word or len(word) > 40 or len(word.split()) > 5:
        raise ValueError("Type one English word or a short phrase (English letters only).")
    t = db.today()
    known = db.one("SELECT * FROM words WHERE word = ?", (word,))
    if not known:
        schema = {"type": "object", "properties": {
            "is_english": {"type": "boolean"}, "suggestion": {"type": "string"}, "word": {"type": "string"},
            "pos": {"type": "string"}, "meaning_en": {"type": "string"}, "example": {"type": "string"}},
            "required": ["is_english", "suggestion", "word", "pos", "meaning_en", "example"]}
        res = None
        for _ in range(2):
            try:
                res = await llm.chat([{"role": "user", "content": prompts.own_word(word, db.get_settings()["level"])}],
                                     schema=schema, temperature=0.2, num_predict=250, model=config.EXAMPLES_MODEL)
                break
            except llm.LLMError as e:
                if "invalid JSON" not in str(e):
                    raise
        if not res:
            raise llm.LLMError("The AI did not answer – please try again.")
        if not res.get("is_english"):
            hint = (res.get("suggestion") or "").strip()
            if hint.lower() == word.lower():
                hint = ""
            raise ValueError(f"“{word}” does not look like an English word." + (f" Did you mean “{hint}”?" if hint else ""))
        base = " ".join(_norm_words(res.get("word") or "")) or word.lower()
        if not _uses_word(base, word) and not _uses_word(word, base):
            base = word.lower()  # the model changed it into a different word: keep what the learner typed
        known = db.one("SELECT * FROM words WHERE word = ?", (base,))
        if not known:
            example = (res.get("example") or "").strip()
            if not _uses_word(base, example) or _URDU_SCRIPT.search(example):
                example = ""
            meaning = (res.get("meaning_en") or "").strip()
            if _URDU_SCRIPT.search(meaning):
                meaning = ""
            pos = (res.get("pos") or "").strip().lower()
            wid = db.execute(
                "INSERT INTO words(word, level, pos, pronunciation, meaning_ur, meaning_en, example, source) "
                "VALUES (?, ?, ?, '', '', ?, ?, 'mine')",
                (base, db.get_settings()["level"], pos if pos in ("noun", "verb", "adjective", "adverb", "phrase") else "",
                 meaning, example))
            known = db.one("SELECT * FROM words WHERE id = ?", (wid,))
    # in the Word Bank from today (an existing word keeps the day it was first met)
    db.execute("INSERT OR IGNORE INTO word_progress(word_id, first_seen, last_seen, next_review) VALUES (?, ?, ?, ?)",
               (known["id"], t, t, (date.today() + timedelta(days=1)).isoformat()))
    first = db.one("SELECT first_seen FROM word_progress WHERE word_id = ?", (known["id"],))["first_seen"]
    queue_word_extras(known["id"])  # its sentences and forms come in the background
    return {"id": known["id"], "word": known["word"], "already": first != t or known["source"] != "mine", "first_seen": first}


def delete_own_word(word_id: int) -> dict:
    w = db.one("SELECT source FROM words WHERE id = ?", (word_id,))
    if not w or w["source"] != "mine":
        raise ValueError("Only words you added yourself can be deleted.")
    for q in ("DELETE FROM word_examples WHERE word_id = ?", "DELETE FROM word_forms WHERE word_id = ?",
              "DELETE FROM word_attempts WHERE word_id = ?",
              "DELETE FROM word_progress WHERE word_id = ?", "DELETE FROM words WHERE id = ?"):
        db.execute(q, (word_id,))
    return {"ok": True}


def _norm_text(text: str) -> str:
    return " ".join(_norm_words(text))


def _maybe_level_up(level: str) -> str | None:
    """Move up after 5 sessions at this level averaging 7.5+."""
    recent = db.rows("SELECT score FROM sessions WHERE level = ? ORDER BY day DESC LIMIT 5", (level,))
    if len(recent) < 5 or level == config.LEVELS[-1]:
        return None
    if sum(r["score"] for r in recent) / len(recent) >= 7.5:
        new = config.LEVELS[config.LEVELS.index(level) + 1]
        db.set_setting("level", new)
        return new
    return None


def stats() -> dict:
    s = db.get_settings()
    learned = db.one("SELECT COUNT(*) n FROM word_progress WHERE times_correct > 0")["n"]
    seen = db.one("SELECT COUNT(*) n FROM word_progress")["n"]
    sessions = db.rows("SELECT day, level, score FROM sessions ORDER BY day DESC LIMIT 30")
    return {"level": s["level"], "level_name": config.LEVEL_NAMES[s["level"]], "streak": int(s.get("streak") or 0),
            "last_session_day": s.get("last_session_day", ""), "words_learned": learned, "words_seen": seen,
            "sessions": sessions}
