"""Download the Kokoro voice model (~340 MB) and the Whisper speech model into ./models."""
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MODELS = ROOT / "models"
BASE = "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/"
FILES = ["kokoro-v1.0.onnx", "voices-v1.0.bin"]


def fetch(name: str) -> None:
    dest = MODELS / name
    if dest.exists() and dest.stat().st_size > 1_000_000:
        print(f"[ok] {name} already downloaded")
        return
    tmp = dest.with_suffix(dest.suffix + ".part")
    print(f"[..] downloading {name}")

    def hook(blocks, bs, total):
        if total > 0:
            pct = min(100, blocks * bs * 100 // total)
            sys.stdout.write(f"\r     {pct:3d}%  ({total // 1_000_000} MB)")
            sys.stdout.flush()

    urllib.request.urlretrieve(BASE + name, tmp, hook)
    tmp.replace(dest)
    print(f"\n[ok] {name}")


def main():
    MODELS.mkdir(exist_ok=True)
    for f in FILES:
        fetch(f)
    print("[..] preparing Whisper speech-recognition model (first time downloads ~250 MB)")
    sys.path.insert(0, str(ROOT))
    from backend import config
    from faster_whisper import WhisperModel
    WhisperModel(config.WHISPER_MODEL, device="cpu", compute_type="int8",
                 download_root=str(MODELS / "whisper"))
    print("[ok] Whisper ready")


if __name__ == "__main__":
    main()
