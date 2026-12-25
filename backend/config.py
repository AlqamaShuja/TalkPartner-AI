"""Central settings. Override any value with an environment variable of the same name."""
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
MODELS_DIR = ROOT / "models"
FRONTEND_DIST = ROOT / "frontend" / "dist"  # built React app (npm run build)
RECORDINGS_DIR = Path(os.getenv("TP_RECORDINGS_DIR", ROOT / "recordings"))  # your voice, one folder per day
DB_PATH = Path(os.getenv("TP_DB_PATH", ROOT / "talkpartner.db"))

# --- LLM (Ollama) ---
OLLAMA_URL = os.getenv("TP_OLLAMA_URL", "http://127.0.0.1:11434")
LLM_MODEL = os.getenv("TP_LLM_MODEL", "qwen2.5:3b")
# richer "say it like a pro" rewrites need the bigger model (only used there)
UPGRADE_MODEL = os.getenv("TP_UPGRADE_MODEL", "qwen2.5:7b")
# example sentences in the Word Bank are made once per word and kept: worth the slower, more correct model
EXAMPLES_MODEL = os.getenv("TP_EXAMPLES_MODEL", "qwen2.5:7b")
# writes Roman Urdu far better than Qwen: the "Roman Urdu" version of the teacher's answers
URDU_MODEL = os.getenv("TP_URDU_MODEL", "gemma3:4b")
LLM_CTX = int(os.getenv("TP_LLM_CTX", "3072"))  # context window; smaller = less GPU memory

# --- Speech to text (faster-whisper) ---
WHISPER_MODEL = os.getenv("TP_WHISPER_MODEL", "medium.en")  # base.en / small.en / medium.en (changeable in Settings)
WHISPER_DEVICE = os.getenv("TP_WHISPER_DEVICE", "auto")     # auto = GPU if it works, else CPU; or "cpu" / "cuda"
WHISPER_COMPUTE = os.getenv("TP_WHISPER_COMPUTE", "int8")          # on the CPU
WHISPER_COMPUTE_GPU = os.getenv("TP_WHISPER_COMPUTE_GPU", "int8_float16")
# how long Ollama keeps the chat model in GPU memory after the last request (reloading costs ~6 s)
LLM_KEEP_ALIVE = os.getenv("TP_LLM_KEEP_ALIVE", "3h")

# --- Text to speech (Kokoro ONNX) ---
KOKORO_MODEL = MODELS_DIR / "kokoro-v1.0.onnx"
KOKORO_VOICES = MODELS_DIR / "voices-v1.0.bin"
DEFAULT_VOICE = os.getenv("TP_VOICE", "af_heart")

LEVELS = ["A1", "A2", "B1", "B2", "C1"]
LEVEL_NAMES = {
    "A1": "Beginner",
    "A2": "Elementary",
    "B1": "Intermediate",
    "B2": "Upper-Intermediate",
    "C1": "Advanced",
}

HOST = os.getenv("TP_HOST", "127.0.0.1")
PORT = int(os.getenv("TP_PORT", "8000"))
