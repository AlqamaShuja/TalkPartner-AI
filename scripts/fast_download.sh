#!/usr/bin/env bash
# Parallel, resumable download of a faster-whisper model with curl (Hugging Face is slow per connection).
# Usage: bash scripts/fast_download.sh medium.en
set -u
NAME="${1:-medium.en}"
REPO="Systran/faster-whisper-$NAME"
OUT="$(cd "$(dirname "$0")/.." && pwd)/models/faster-whisper-$NAME"
PARTS=16
MIRRORS=("https://hf-mirror.com" "https://huggingface.co")
mkdir -p "$OUT"

for F in config.json tokenizer.json vocabulary.txt; do
  [ -s "$OUT/$F" ] || curl -sfL "${MIRRORS[0]}/$REPO/resolve/main/$F" -o "$OUT/$F" \
    || curl -sfL "${MIRRORS[1]}/$REPO/resolve/main/$F" -o "$OUT/$F" || rm -f "$OUT/$F"
done

DEST="$OUT/model.bin"
[ -s "$DEST" ] && { echo "DONE (already there)"; exit 0; }
URL0="${MIRRORS[1]}/$REPO/resolve/main/model.bin"
TOTAL=$(curl -sIL "$URL0" | tr -d '\r' | awk -F': ' 'tolower($1)=="content-length"{v=$2} END{print v}')
[ -n "$TOTAL" ] && [ "$TOTAL" -gt 1000000 ] || { echo "could not get size"; exit 1; }
STEP=$(( TOTAL / PARTS + 1 ))
mkdir -p "$DEST.parts"
echo "model.bin: $((TOTAL/1000000)) MB, $PARTS connections"

part() {  # $1=index
  local i=$1 s=$(( $1 * STEP )) e=$(( ($1 + 1) * STEP - 1 )) f="$DEST.parts/$1" m="${MIRRORS[$(( $1 % 2 ))]}"
  [ $e -ge $TOTAL ] && e=$(( TOTAL - 1 ))
  for try in $(seq 1 40); do
    local have=0; [ -f "$f" ] && have=$(stat -c %s "$f")
    [ $(( s + have )) -gt $e ] && return 0
    curl -sfL --speed-limit 2000 --speed-time 30 -r "$(( s + have ))-$e" "$m/$REPO/resolve/main/model.bin" >> "$f" && continue
    sleep 3
  done
}
for i in $(seq 0 $(( PARTS - 1 ))); do part "$i" & done

while jobs -r | grep -q .; do
  sleep 5
  GOT=$(cat "$DEST.parts"/* 2>/dev/null | wc -c)
  echo "progress $(( GOT * 100 / TOTAL ))% ($(( GOT / 1000000 )) MB)"
done
wait

cat $(for i in $(seq 0 $(( PARTS - 1 ))); do echo "$DEST.parts/$i"; done) > "$DEST.tmp"
if [ "$(stat -c %s "$DEST.tmp")" = "$TOTAL" ]; then
  mv "$DEST.tmp" "$DEST" && rm -rf "$DEST.parts" && echo "DONE"
else
  echo "size mismatch - run again to resume"; rm -f "$DEST.tmp"; exit 1
fi
