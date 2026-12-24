"""SQLite storage: one local file (talkpartner.db). Content comes from data/*.csv, progress lives here."""
import csv
import json
import sqlite3
from contextlib import contextmanager
from datetime import date

from . import config

SCHEMA = """
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE IF NOT EXISTS words (
    id INTEGER PRIMARY KEY,
    word TEXT UNIQUE COLLATE NOCASE,
    level TEXT, pos TEXT, pronunciation TEXT,
    meaning_ur TEXT, meaning_en TEXT, example TEXT,
    source TEXT DEFAULT 'csv'
);

CREATE TABLE IF NOT EXISTS word_progress (
    word_id INTEGER PRIMARY KEY REFERENCES words(id),
    first_seen TEXT, last_seen TEXT,
    times_correct INTEGER DEFAULT 0, times_wrong INTEGER DEFAULT 0,
    box INTEGER DEFAULT 0,          -- spaced-repetition box (0..5)
    next_review TEXT
);

CREATE TABLE IF NOT EXISTS word_attempts (
    id INTEGER PRIMARY KEY, day TEXT, word_id INTEGER, sentence TEXT,
    correct INTEGER, feedback TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS topics (
    id INTEGER PRIMARY KEY, title TEXT UNIQUE, level TEXT,
    guideline TEXT, phrases TEXT, starter TEXT
);

CREATE TABLE IF NOT EXISTS roleplays (
    id INTEGER PRIMARY KEY, title TEXT UNIQUE, level TEXT, scenario TEXT,
    user_role TEXT, ai_role TEXT, goal TEXT, phrases TEXT, starter TEXT
);

CREATE TABLE IF NOT EXISTS daily_plan (day TEXT PRIMARY KEY, data TEXT);

CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY, day TEXT, mode TEXT, role TEXT, content TEXT,
    correction TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS sessions (
    day TEXT PRIMARY KEY, level TEXT, score INTEGER, feedback TEXT,
    finished_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS definitions (word TEXT PRIMARY KEY COLLATE NOCASE, data TEXT);

-- topics/roleplays the learner chose themselves: used to suggest related ones
CREATE TABLE IF NOT EXISTS interests (
    id INTEGER PRIMARY KEY, kind TEXT, item_id INTEGER, title TEXT, day TEXT
);

-- tongue twisters live in data/twisters.csv; step 0 slow, 1 normal, 2 fast
CREATE TABLE IF NOT EXISTS twister_attempts (
    id INTEGER PRIMARY KEY, day TEXT, twister_id TEXT, step INTEGER, accuracy INTEGER,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

-- pronunciation practice: kind = quiz (listen & choose) or say (spoken word check)
CREATE TABLE IF NOT EXISTS pron_attempts (
    id INTEGER PRIMARY KEY, day TEXT, unit TEXT, kind TEXT, word TEXT, ok INTEGER, score INTEGER, total INTEGER,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

-- sentence patterns (data/patterns.json): practice sentences, the pattern of each day, AI example sentences
CREATE TABLE IF NOT EXISTS pattern_attempts (
    id INTEGER PRIMARY KEY, day TEXT, pattern_id TEXT, sentence TEXT, correct INTEGER, feedback TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS pattern_days (day TEXT PRIMARY KEY, pattern_id TEXT);
CREATE TABLE IF NOT EXISTS pattern_examples (pattern_id TEXT PRIMARY KEY, data TEXT);

-- things the learner marked as read (kind = word | pattern), so revision can skip them
CREATE TABLE IF NOT EXISTS read_marks (kind TEXT, item TEXT, day TEXT, PRIMARY KEY (kind, item));

-- example sentences per word for the Word Bank, made by the AI once and kept
CREATE TABLE IF NOT EXISTS word_examples (word_id INTEGER PRIMARY KEY, data TEXT);
-- verb forms (add, added, added) and word family (eloquent, eloquently, eloquence), made once by the AI
CREATE TABLE IF NOT EXISTS word_forms (word_id INTEGER PRIMARY KEY, data TEXT);

-- AI topic/roleplay suggestions, cached per day
CREATE TABLE IF NOT EXISTS suggestions (day TEXT, kind TEXT, data TEXT, PRIMARY KEY (day, kind));
"""

MIGRATIONS = [
    "ALTER TABLE topics ADD COLUMN source TEXT DEFAULT 'csv'",
    "ALTER TABLE roleplays ADD COLUMN source TEXT DEFAULT 'csv'",
    # which day's lesson this belongs to (differs from `day` when an old lesson is finished later)
    "ALTER TABLE messages ADD COLUMN plan_day TEXT",
    # the learner's own talking points for a topic / details for a roleplay, "|"-separated
    "ALTER TABLE topics ADD COLUMN points TEXT DEFAULT ''",
    "ALTER TABLE roleplays ADD COLUMN points TEXT DEFAULT ''",
]

DEFAULT_SETTINGS = {
    "level": "A1",
    "daily_words": "10",
    "voice": config.DEFAULT_VOICE,
    "speed": "0.95",
    "name": "",
    "streak": "0",
    "last_session_day": "",
    "onboarded": "0",
    "stt_model": config.WHISPER_MODEL,
    "input_mode": "speak",  # speak | type | both
    "word_level": "auto",   # level of new words: auto (= my level) or A1..C1
    "carry_over": "1",      # an unfinished lesson continues the next day instead of a new one
    "fresh_day": "",
    "reading_length": "medium",  # short | medium | long passage on the Reading page        # the day the learner asked for a new lesson anyway
}


def today() -> str:
    return date.today().isoformat()


@contextmanager
def connect():
    conn = sqlite3.connect(config.DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def init():
    with connect() as c:
        c.executescript(SCHEMA)
        for m in MIGRATIONS:
            try:
                c.execute(m)
            except sqlite3.OperationalError:
                pass  # column already exists
        for k, v in DEFAULT_SETTINGS.items():
            c.execute("INSERT OR IGNORE INTO settings(key, value) VALUES (?, ?)", (k, v))
    load_csv_content()


def read_csv(name):
    path = config.DATA_DIR / name
    if not path.exists():
        return []
    with open(path, newline="", encoding="utf-8-sig") as f:
        return [{k.strip(): (v or "").strip() for k, v in row.items() if k} for row in csv.DictReader(f)]


def load_csv_content():
    """Upsert words/topics/roleplays from the CSV files, so edits in Excel show up on next start."""
    with connect() as c:
        for r in read_csv("words.csv"):
            if not r.get("word"):
                continue
            c.execute(
                """INSERT INTO words(word, level, pos, pronunciation, meaning_ur, meaning_en, example, source)
                   VALUES (:word, :level, :pos, :pronunciation, :meaning_ur, :meaning_en, :example, 'csv')
                   ON CONFLICT(word) DO UPDATE SET level=excluded.level, pos=excluded.pos,
                     pronunciation=excluded.pronunciation, meaning_ur=excluded.meaning_ur,
                     meaning_en=excluded.meaning_en, example=excluded.example""",
                {k: r.get(k, "") for k in ("word", "level", "pos", "pronunciation", "meaning_ur", "meaning_en", "example")},
            )
        for r in read_csv("topics.csv"):
            if not r.get("title"):
                continue
            c.execute(
                """INSERT INTO topics(title, level, guideline, phrases, starter)
                   VALUES (:title, :level, :guideline, :phrases, :starter)
                   ON CONFLICT(title) DO UPDATE SET level=excluded.level, guideline=excluded.guideline,
                     phrases=excluded.phrases, starter=excluded.starter""",
                {k: r.get(k, "") for k in ("title", "level", "guideline", "phrases", "starter")},
            )
        for r in read_csv("roleplays.csv"):
            if not r.get("title"):
                continue
            c.execute(
                """INSERT INTO roleplays(title, level, scenario, user_role, ai_role, goal, phrases, starter)
                   VALUES (:title, :level, :scenario, :user_role, :ai_role, :goal, :phrases, :starter)
                   ON CONFLICT(title) DO UPDATE SET level=excluded.level, scenario=excluded.scenario,
                     user_role=excluded.user_role, ai_role=excluded.ai_role, goal=excluded.goal,
                     phrases=excluded.phrases, starter=excluded.starter""",
                {k: r.get(k, "") for k in ("title", "level", "scenario", "user_role", "ai_role", "goal", "phrases", "starter")},
            )


# ---------- settings ----------
def get_settings() -> dict:
    with connect() as c:
        return {r["key"]: r["value"] for r in c.execute("SELECT key, value FROM settings")}


def set_setting(key: str, value) -> None:
    with connect() as c:
        c.execute("INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                  (key, str(value)))


# ---------- generic helpers ----------
def rows(sql, params=()):
    with connect() as c:
        return [dict(r) for r in c.execute(sql, params)]


def one(sql, params=()):
    with connect() as c:
        r = c.execute(sql, params).fetchone()
        return dict(r) if r else None


def execute(sql, params=()):
    with connect() as c:
        cur = c.execute(sql, params)
        return cur.lastrowid


def get_json(sql, params=()):
    r = one(sql, params)
    return json.loads(r["data"]) if r else None
