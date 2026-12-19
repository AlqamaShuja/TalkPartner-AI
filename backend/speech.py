"""Local speech: faster-whisper (ears) and Kokoro ONNX (voice). Models load once, on first use."""
import io
import os
import sys
import threading
from pathlib import Path

import numpy as np
import soundfile as sf

from . import config

_whisper = None          # loaded model
_whisper_name = None     # its name, e.g. "small.en"
_kokoro = None
_whisper_lock = threading.Lock()
_kokoro_lock = threading.Lock()

# Speech-recognition choices shown in Settings (bigger = more accurate with noise/accent, but slower on CPU)
STT_MODELS = {
    "base.en": "Fast – quick, less accurate",
    "small.en": "Balanced",
    "medium.en": "Accurate (recommended) – best with noise/accent, a bit slower",
}

VOICES = {
    "af_heart": "Heart (US female)",
    "af_bella": "Bella (US female)",
    "af_nicole": "Nicole (US female, soft)",
    "am_michael": "Michael (US male)",
    "am_adam": "Adam (US male)",
    "bf_emma": "Emma (UK female)",
    "bm_george": "George (UK male)",
}


_cuda_ready = None  # None = not tried yet


def _cuda_dlls() -> bool:
    """Make the NVIDIA libraries installed with pip (nvidia-cublas-cu12, nvidia-cudnn-cu12) findable on Windows."""
    found = False
    for base in sys.path:
        root = Path(base) / "nvidia"
        for bin_dir in root.glob("*/bin") if root.is_dir() else []:
            os.add_dll_directory(str(bin_dir))
            os.environ["PATH"] = str(bin_dir) + os.pathsep + os.environ.get("PATH", "")
            found = True
    return found


def _load(name: str, device: str):
    from faster_whisper import WhisperModel
    local = config.MODELS_DIR / f"faster-whisper-{name}"  # from scripts/fast_download.sh
    return WhisperModel(
        str(local) if (local / "model.bin").exists() else name,
        device=device,
        compute_type=config.WHISPER_COMPUTE_GPU if device == "cuda" else config.WHISPER_COMPUTE,
        cpu_threads=8,
        download_root=str(config.MODELS_DIR / "whisper"),
    )


def _load_best(name: str):
    """GPU is ~10x faster. Try it once (a missing CUDA library only shows up when decoding), else use the CPU."""
    global _cuda_ready
    if config.WHISPER_DEVICE != "cpu" and _cuda_ready is not False:
        try:
            import ctranslate2
            if ctranslate2.get_cuda_device_count() < 1:
                raise RuntimeError("no CUDA GPU")
            _cuda_dlls()
            model = _load(name, "cuda")
            segs, _ = model.transcribe(np.zeros(16000, dtype=np.float32), beam_size=1)
            list(segs)
            _cuda_ready = True
            print(f"[speech] whisper {name} on GPU")
            return model
        except Exception as e:  # noqa: BLE001
            _cuda_ready = False
            if config.WHISPER_DEVICE == "cuda":
                raise
            print(f"[speech] GPU not usable for whisper ({e}); using CPU")
    print(f"[speech] whisper {name} on CPU")
    return _load(name, "cpu")


def whisper_device() -> str:
    return "gpu" if _cuda_ready else "cpu"


def _get_whisper(name: str | None = None):
    """Load (or switch to) a Whisper model. Only one stays in memory."""
    global _whisper, _whisper_name
    name = name if name in STT_MODELS else config.WHISPER_MODEL
    with _whisper_lock:
        if _whisper is None or _whisper_name != name:
            _whisper = None
            _whisper = _load_best(name)
            _whisper_name = name
        return _whisper


def preload_whisper(name: str) -> None:
    threading.Thread(target=lambda: _safe(_get_whisper, name), daemon=True).start()


def _safe(fn, *args):
    try:
        fn(*args)
    except Exception as e:  # noqa: BLE001
        print(f"[speech] could not load {args}: {e}")


def _get_kokoro():
    global _kokoro
    with _kokoro_lock:
        if _kokoro is None:
            if not config.KOKORO_MODEL.exists() or not config.KOKORO_VOICES.exists():
                raise FileNotFoundError("Kokoro voice model missing. Run setup.bat (it downloads models/kokoro-v1.0.onnx).")
            from kokoro_onnx import Kokoro
            _kokoro = Kokoro(str(config.KOKORO_MODEL), str(config.KOKORO_VOICES))
        return _kokoro


def _decode(audio_bytes: bytes) -> np.ndarray:
    """Any audio (browser webm/opus, wav…) -> 16 kHz mono float32, which is what Whisper expects."""
    import av
    resampler = av.AudioResampler(format="s16", layout="mono", rate=16000)
    chunks = []
    with av.open(io.BytesIO(audio_bytes), mode="r") as container:
        for frame in container.decode(audio=0):
            for f in resampler.resample(frame):
                chunks.append(f.to_ndarray().reshape(-1))
    for f in resampler.resample(None):
        chunks.append(f.to_ndarray().reshape(-1))
    if not chunks:
        return np.zeros(0, dtype=np.float32)
    return np.concatenate(chunks).astype(np.float32) / 32768.0


def transcribe(audio_bytes: bytes, model_name: str | None = None, hint: str = "") -> str:
    """
    hint: what the speech is probably about (e.g. the partner's last question, or the word being practised).
    Whisper uses it as context, which helps a lot with noisy audio and uncommon words.
    """
    model = _get_whisper(model_name)
    audio = _decode(audio_bytes)
    if audio.size < 16000 * 0.3:
        return ""
    peak = float(np.max(np.abs(audio)))
    if 0.003 < peak < 0.5:  # quiet mic: raise the volume so Whisper hears it clearly
        audio = audio * (0.7 / peak)
    with _whisper_lock:
        segments, _ = model.transcribe(
            audio,
            language="en",
            beam_size=1,
            vad_filter=True,
            condition_on_previous_text=False,
            initial_prompt=hint.strip()[-300:] or None,
        )
        text = " ".join(s.text.strip() for s in segments).strip()
    # with silence, Whisper sometimes just repeats the hint - ignore that
    if hint and text and text.lower().strip(" .!?") == hint.lower().strip()[-len(text):].strip(" .!?"):
        return ""
    return text


def synthesize(text: str, voice: str, speed: float) -> bytes:
    kokoro = _get_kokoro()
    if voice not in VOICES:
        voice = config.DEFAULT_VOICE
    with _kokoro_lock:
        samples, sr = kokoro.create(text, voice=voice, speed=float(speed), lang="en-us")
    buf = io.BytesIO()
    sf.write(buf, np.asarray(samples, dtype=np.float32), sr, format="WAV", subtype="PCM_16")
    return buf.getvalue()


def warmup(stt_model: str | None = None):
    """Load both models in the background so the first request doesn't wait."""
    try:
        _get_whisper(stt_model)
    except Exception as e:  # noqa: BLE001
        print(f"[speech] whisper not ready: {e}")
    try:
        synthesize("Hi.", config.DEFAULT_VOICE, 1.0)
    except Exception as e:  # noqa: BLE001
        print(f"[speech] kokoro not ready: {e}")
