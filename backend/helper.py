"""'Ask a teacher' chat: the Roman Urdu version of an answer, written by the model that knows Roman Urdu best."""
import re

from . import config, llm, prompts

_URDU_SCRIPT = re.compile(r"[\u0600-\u06ff]")


async def _small(messages, num_predict=120, schema=None):
    try:
        return await llm.chat(messages, schema=schema, temperature=0.1, num_predict=num_predict, model=config.URDU_MODEL)
    except llm.LLMError as e:
        if "not found" in str(e):  # Urdu model not downloaded: the main helper model does it (less well)
            return await llm.chat(messages, schema=schema, temperature=0.1, num_predict=num_predict,
                                  model=config.EXAMPLES_MODEL)
        raise


async def roman_urdu(answer: str) -> str:
    """The teacher's English answer with its explanation lines in Roman Urdu; example lines stay in English."""
    lines = answer.split("\n")
    # list lines are example sentences and stay English, unless they explain a rule ("- **Many** is for things you can count")
    explains = re.compile(r"\b(use|used|means?|is for|are for|meaning|instead of|we say)\b", re.I)
    prose = [(i, l) for i, l in enumerate(lines)
             if l.strip() and (not re.match(r"\s*[-\u2022*]\s+", l) or explains.search(l))]
    if not prose:
        return answer
    shot_en, shot_ur = prompts.ROMAN_EXPLAIN_SHOT
    numbered = lambda ls: "\n".join(f"{k + 1}. {l}" for k, l in enumerate(ls))
    # the whole answer goes, for context (a lone "You can say:" reads like a question); example lines are put back below
    body = [l for l in lines if l.strip()]
    if config.URDU_MODEL != config.EXAMPLES_MODEL:
        await llm.unload(config.EXAMPLES_MODEL)  # else the small model loads half on the CPU and crawls
    res = await _small([
        {"role": "system", "content": prompts.ROMAN_EXPLAIN},
        {"role": "user", "content": numbered(shot_en)},
        {"role": "assistant", "content": numbered(shot_ur)},
        {"role": "user", "content": numbered(body)},
    ], num_predict=min(900, 80 + len(answer) // 2))
    got = {}
    for line in str(res).split("\n"):
        m = re.match(r"\s*(\d+)[.)]\s*(.+)", line)
        if m:
            got.setdefault(int(m.group(1)), m.group(2).strip())
    if not got and len(body) == 1 and str(res).strip():  # one line comes back without its number
        got = {1: " ".join(str(res).split())}
    if not got:
        raise llm.LLMError("Could not write it in Roman Urdu. Please try again.")
    where = {i: k + 1 for k, i in enumerate(i for i, l in enumerate(lines) if l.strip())}
    for i, en in prose:
        ur = got.get(where[i], "")
        ur = re.sub(r"^[-\u2022*]\s+", "", ur)
        # a missing line, or one in Urdu script, stays as the English original
        if ur and not _URDU_SCRIPT.search(ur):
            lead = re.match(r"\s*(?:[-\u2022*]\s+)?", en).group(0)
            lines[i] = lead + ur
    return "\n".join(lines)
