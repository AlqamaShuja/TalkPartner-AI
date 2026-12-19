# TalkPartner – local English speaking partner

Sab kuch aapke PC par chalta hai: koi paid service nahi, aur setup ke baad internet bhi nahi chahiye.

| Part | Tool | Kahan chalta hai |
|---|---|---|
| AI dimagh | Ollama + `qwen2.5:3b` | GPU |
| Aapki awaz → text | faster-whisper `small.en` | CPU |
| AI ki awaz | Kokoro TTS (ONNX) | CPU |
| Server | Python FastAPI (`backend/`) | – |
| UI | React + Ant Design (`frontend/`) | Browser |
| Data | SQLite (`talkpartner.db`) + CSV content (`data/`) | – |

## Pehli baar
1. [Ollama](https://ollama.com/download) install karein (agar nahi hai).
2. `setup.bat` par double-click karein. Yeh packages, models (~6 GB) aur UI tayyar karta hai.

## Rozana
`start.bat` par double-click karein. Browser mein http://127.0.0.1:8000 khul jayega.
Mic ki permission maangi jaye to **Allow** karein. Chrome ya Edge best hain.

## Rozana ka lesson (15–20 min)
1. **New Words** – 10–20 words, Urdu meaning, pronunciation, example. Phir apna sentence bolein; AI check karke samjhata hai.
2. **Reading** – aapke words wala paragraph. Suniye, phir zor se padhiye. Ghalat ya chhoote hue words red ho jate hain. Kisi bhi word par click karein to uska matlab aata hai.
3. **Topic Talk** – topic, guideline aur phrases, phir voice conversation.
4. **Daily Life** – roleplay (doctor, interview, restaurant…).

   Dono mein **Change topic / Change situation** dabayein. AI 4 naye ideas suggest karega, ya aap apna idea likh sakte hain.
   Jo pick karenge wo save ho jata hai, aur aage ki suggestions aur kuch dinon ke daily topics usi se related aate hain.
   CSV ke topics khatam hone par AI khud naye bana deta hai.
5. **Feedback** – score, galtiyan, kal ke tips. 5 sessions ka average 7.5+ ho to level apne aap badh jata hai (A1 → C1).

Galat words spaced repetition se dobara aate hain (1, 2, 4, 7, 15, 30 din baad).

## Apni marzi se badlein
- **Words / topics / roleplays:** `data/*.csv` ko Excel mein khol kar naye rows add karein. Restart par load ho jate hain.
  Words khatam ho jayein to AI khud naye words bana deta hai.
- **AI ke instructions (prompts):** `backend/prompts.py`, jaise AI kaise baat kare, reply kitna lamba ho, corrections kaise de.
- **Model / speed:** `backend/config.py` ya environment variables:
  - `TP_LLM_MODEL` – e.g. `llama3.1:8b`, ya agar slow lage to `gemma3:4b` (pehle `ollama pull <name>`)
  - `TP_WHISPER_MODEL` – `base.en` (zyada fast) / `small.en` (default) / `medium.en` (zyada accurate)
- **Progress export:** My Progress → Export (CSV).

## UI par kaam (development)
```
start.bat                 # backend on :8000
cd frontend && npm run dev   # hot-reload UI on :5173 (proxies /api to :8000)
```
UI badalne ke baad `npm run build` chalayein, taake `start.bat` naya version dikhaye.
