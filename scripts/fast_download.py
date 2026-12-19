"""
Download a faster-whisper model with many parallel connections (Hugging Face can be slow per connection).
Resumable: run it again and it continues. Usage:
    python scripts/fast_download.py medium.en
Saves to models/faster-whisper-<name>/, which the app uses automatically.
"""
import concurrent.futures as cf
import os
import sys
import time
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parent.parent
MIRRORS = ["https://hf-mirror.com", "https://huggingface.co"]
PARTS = 16


def list_files(repo: str) -> list[str]:
    for base in MIRRORS:
        try:
            r = httpx.get(f"{base}/api/models/{repo}", timeout=30, follow_redirects=True)
            r.raise_for_status()
            return [s["rfilename"] for s in r.json()["siblings"] if not s["rfilename"].startswith(".")
                    and s["rfilename"] != "README.md"]
        except Exception as e:  # noqa: BLE001
            print(f"  list via {base} failed: {e}")
    raise SystemExit("Could not list model files")


def size_of(url: str) -> int:
    r = httpx.get(url, headers={"Range": "bytes=0-0"}, timeout=30, follow_redirects=True)
    cr = r.headers.get("content-range", "")
    return int(cr.split("/")[-1]) if "/" in cr else int(r.headers.get("content-length", 0))


def fetch_range(url: str, part: Path, start: int, end: int, progress: dict, key: int):
    for attempt in range(30):
        have = part.stat().st_size if part.exists() else 0
        if start + have > end:
            return
        try:
            with httpx.stream("GET", url, headers={"Range": f"bytes={start + have}-{end}"},
                              timeout=60, follow_redirects=True) as r:
                r.raise_for_status()
                with open(part, "ab") as f:
                    for chunk in r.iter_bytes(1 << 16):
                        f.write(chunk)
                        progress[key] = progress.get(key, 0) + len(chunk)
            return
        except Exception:  # noqa: BLE001
            time.sleep(min(30, 2 + attempt * 2))
    raise RuntimeError(f"part {key} failed")


def download(url_by_mirror: list[str], dest: Path):
    if dest.exists():
        print(f"[ok] {dest.name} already there")
        return
    url = url_by_mirror[0]
    total = 0
    for u in url_by_mirror:
        try:
            total = size_of(u)
            url = u
            break
        except Exception:  # noqa: BLE001
            continue
    if total < 5_000_000:  # small file: plain download
        r = httpx.get(url, timeout=120, follow_redirects=True)
        r.raise_for_status()
        dest.write_bytes(r.content)
        print(f"[ok] {dest.name}")
        return

    tmp = dest.parent / (dest.name + ".parts")
    tmp.mkdir(exist_ok=True)
    step = total // PARTS + 1
    ranges = [(i, i * step, min(total - 1, (i + 1) * step - 1)) for i in range(PARTS)]
    progress = {i: (tmp / f"{i}").stat().st_size if (tmp / f"{i}").exists() else 0 for i, _, _ in ranges}
    print(f"[..] {dest.name}: {total / 1e6:.0f} MB with {PARTS} connections")
    t0, done0 = time.time(), sum(progress.values())
    with cf.ThreadPoolExecutor(PARTS) as ex:
        # spread parts over the mirrors
        futs = [ex.submit(fetch_range, url_by_mirror[i % len(url_by_mirror)], tmp / f"{i}", s, e, progress, i)
                for i, s, e in ranges]
        while not all(f.done() for f in futs):
            time.sleep(2)
            done = sum(progress.values())
            speed = (done - done0) / max(1, time.time() - t0)
            eta = (total - done) / speed / 60 if speed > 0 else 0
            sys.stdout.write(f"\r     {done * 100 / total:5.1f}%  {speed / 1e6:.2f} MB/s  ~{eta:.0f} min left   ")
            sys.stdout.flush()
        for f in futs:
            f.result()
    with open(dest.with_suffix(dest.suffix + ".tmp"), "wb") as out:
        for i, _, _ in ranges:
            out.write((tmp / f"{i}").read_bytes())
    got = dest.with_suffix(dest.suffix + ".tmp").stat().st_size
    if got != total:
        raise SystemExit(f"\nSize mismatch {got} != {total}; run again to resume")
    dest.with_suffix(dest.suffix + ".tmp").replace(dest)
    for p in tmp.iterdir():
        p.unlink()
    tmp.rmdir()
    print(f"\n[ok] {dest.name}")


def main():
    name = sys.argv[1] if len(sys.argv) > 1 else "medium.en"
    repo = f"Systran/faster-whisper-{name}"
    out = ROOT / "models" / f"faster-whisper-{name}"
    out.mkdir(parents=True, exist_ok=True)
    for fname in list_files(repo):
        download([f"{m}/{repo}/resolve/main/{fname}" for m in MIRRORS], out / fname)
    print(f"DONE -> {out}")


if __name__ == "__main__":
    os.environ.setdefault("HF_HUB_DISABLE_XET", "1")
    main()
