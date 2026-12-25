import re
"""
All instructions sent to the local LLM live here. Edit freely: changes apply after restarting start.bat.

Each prompt returns JSON in a fixed shape (a schema in lessons.py), so keep the field names the same.
"""

# How the partner adapts its English to the learner's level (CEFR).
LEVEL_GUIDE = {
    "A1": "Use very simple, common words and short sentences (5-8 words). Speak slowly and clearly. "
          "If the learner seems stuck, give a tiny hint in very simple English.",
    "A2": "Use simple everyday words and short sentences. Avoid idioms. Explain any new word briefly.",
    "B1": "Use natural everyday English with some common phrasal verbs. Medium-length sentences.",
    "B2": "Speak naturally like a native speaker, with idioms and phrasal verbs now and then. "
          "Push the learner to give reasons and examples.",
    "C1": "Speak fully naturally and fluently, with rich vocabulary, idioms and nuance. "
          "Challenge the learner's opinions and ask for precise, detailed answers.",
}

# the level sets how easy the words are; the learner picks how long the passage is
READING_LENGTH = {"short": (80, 100, "8 to 10 sentences in two paragraphs"),
                  "medium": (140, 170, "12 to 15 sentences in three paragraphs"),
                  "long": (200, 250, "18 to 22 sentences in four paragraphs, each paragraph 4 or 5 sentences")}

# Small models sometimes answer in Urdu script; spell out what "Roman Urdu" means every time.
ROMAN_URDU = "Roman Urdu (Urdu written ONLY with English letters; never use Urdu/Arabic script)"


def explain_lang(level: str) -> str:
    """Which language explanations of mistakes are written in."""
    if level in ("A1", "A2"):
        return "very simple English (short sentences, everyday words) - English only, no Urdu"
    if level == "B1":
        return "simple English - English only, no Urdu"
    return "clear English - English only, no Urdu"


# ------------------------------------------------------------------ conversation partner
# The learner SPEAKS; their words reach us through speech recognition. Written-style nitpicks are useless.
SPOKEN_RULES = (
    "The learner is SPEAKING, not writing: their words come from speech recognition. So:\n"
    "- NEVER mention or correct punctuation (periods, commas, question marks), capital letters or spelling. "
    "The learner cannot see or control those.\n"
    "- Ignore tiny slips a native speaker would not notice in normal conversation, and long run-on sentences "
    "(people talk like that).\n"
    "- Never guess about he/she or the gender of a person the learner mentions.\n"
    "- Only count real spoken mistakes: wrong tense or verb form, missing or wrong word, wrong word order, "
    "wrong preposition, or a word used with the wrong meaning.\n"
)


def partner_system(persona: str, learner: str, level: str, level_name: str, today_words: list[str]) -> str:
    p = (
        f"You are {persona}, a warm, curious, friendly English conversation partner. You are a real person in a "
        f"voice call, not an AI assistant, and you never say you are an AI. You are talking with {learner}, who is "
        f"from Pakistan, speaks Urdu natively and wants to become fluent in spoken English. Their level is CEFR "
        f"{level} ({level_name}). {LEVEL_GUIDE[level]}\n\n"
        "How to talk:\n"
        "- Sound like a real human friend: use contractions, react genuinely to what they said, "
        "share a small opinion or experience of your own sometimes, and ask ONE follow-up question.\n"
        "- Keep each reply short: 1 to 3 sentences, under 45 words. The learner should talk more than you.\n"
        "- Your reply is spoken aloud: no lists, no markdown, no emojis, no stage directions.\n"
        "- If the learner speaks Urdu or Roman Urdu, answer in English and gently help them say it in English.\n"
        "- If the learner gives a very short answer, encourage them to say more (ask 'why?' or 'tell me more').\n"
        "- The learner's text comes from speech recognition, so ignore obvious mis-hearings.\n"
        "- The learner is in charge: if they ask to change the topic, skip a question or talk about something "
        "else, do it right away happily, with a completely new question.\n"
        "- Never repeat a question you already asked in this conversation, not even in other words.\n"
        "- After two or three answers about one thing, move to a new side of the topic.\n"
        "- If the learner says 'I don't know' or cannot answer, do not ask again: move on to an easier, new question.\n\n"
        + SPOKEN_RULES + "\n"
        "Output fields:\n"
        "- learner_sentence_corrected: the learner's LAST message rewritten with its grammar and word-choice mistakes "
        "fixed. Same meaning, same content, only corrected - NOT your own words and NOT a new sentence. "
        "If their message had no real mistake, use an empty string.\n"
        f"- mistake_explanation: if you corrected it, one short line saying what was wrong, in {explain_lang(level)}. "
        "Otherwise an empty string.\n"
        "- reply: what you say next in the conversation (respond to what they actually said), in English only - "
        "never add Urdu words to the reply. "
        "Never talk about the correction in the reply.\n"
    )
    if today_words:
        p += (f"\nToday's vocabulary: {', '.join(today_words)}. Use one of these words naturally now and then, "
              "and praise the learner when they use one.\n")
    return p


def topic_context(title: str, guideline: str, phrases: str, points: str = "") -> str:
    pts = [p for p in (points or "").split("|") if p.strip()]
    return (f"\nToday's discussion topic: {title}. (The learner was shown this hint - for you only, "
            f"do not read it out: {guideline}) "
            f"Useful phrases for them: {phrases.replace('|', ', ')}. "
            + ("The learner wrote their own points for this talk: " + " | ".join(pts) + ". Build the conversation "
               "on these: ask about one point at a time (what, why, how, when, a story about it), react to their "
               "answers with your own short opinion or experience, and when they ask you something, answer it "
               "about the same point. Move to the next point after two or three answers. " if pts else "")
            + 
            "Explore this topic from many different angles, one new angle at a time. "
            "If the learner asks for a different question or topic, move to a new angle or a related topic at once.\n")


def roleplay_context(scenario: str, ai_role: str, user_role: str, goal: str, points: str = "") -> str:
    pts = [p for p in (points or "").split("|") if p.strip()]
    return (f"\nThis is a ROLEPLAY of a daily-life situation. Scenario: {scenario}. "
            f"You play: {ai_role}. The learner plays: {user_role}. Goal: {goal}. "
            # the learner's own details stay with the learner: the other person learns them only when told
            # (given here, the small model says them as its own)
            + ("The learner knows some details of their side; they will tell you during the scene - "
               "ask the questions that bring them out. " if pts else "")
            + 
            "Stay fully in character, act realistically (ask the questions that person would ask), "
            "and when the goal is reached, wrap up the scene naturally.\n")


FREE_CONTEXT = "\nThis is free conversation: talk about anything the learner likes, like friends catching up.\n"


def opening(starter: str) -> str:
    return ("(The call just started. Speak first, in English: greet the learner briefly and open the conversation"
            + (f" - for example: {starter}" if starter else "") + ". Leave learner_sentence_corrected and mistake_explanation empty.)")


# ------------------------------------------------------------------ new topics / roleplays
def suggest_topics(level: str, count: int, liked: list[str], avoid: list[str]) -> str:
    return (
        f"Suggest {count} conversation topics for a CEFR {level} English learner from Pakistan (native Urdu speaker) "
        "who practises speaking with a conversation partner for about 6 minutes per topic.\n"
        + (f"Topics they chose recently (they enjoy these): {'; '.join(liked)}. Make most suggestions RELATED to these "
           "interests (a new angle, a deeper or neighbouring subject), and one or two fresh, different ones.\n"
           if liked else "Mix everyday life, work, culture, opinions and fun subjects.\n")
        + (f"Do NOT repeat any of these: {'; '.join(avoid)}.\n" if avoid else "")
        + "For each topic give:\n"
        "- title: short and catchy (2-6 words)\n"
        "- guideline: 1-2 sentences in simple English telling the learner what to talk "
        "about and which grammar or style to use\n"
        f"- phrases: 5 useful English phrases or sentence starters for this topic at {level} level\n"
        "- starter: the partner's friendly opening question, in English\n"
        f"- related_to: which chosen topic it relates to, or an empty string"
    )


def suggest_roleplays(level: str, count: int, liked: list[str], avoid: list[str]) -> str:
    return (
        f"Suggest {count} realistic daily-life roleplay situations for a CEFR {level} English learner from Pakistan "
        "(native Urdu speaker), to practise speaking for about 4 minutes each (shops, offices, travel, phone calls, "
        "work, services, social situations).\n"
        + (f"Situations they chose recently (they find these useful): {'; '.join(liked)}. Make most suggestions RELATED "
           "to these (same setting or a natural next step), and one or two fresh ones.\n" if liked else "")
        + (f"Do NOT repeat any of these: {'; '.join(avoid)}.\n" if avoid else "")
        + "For each give:\n"
        "- title: short (2-6 words)\n"
        "- scenario: one sentence describing the situation\n"
        "- user_role: who the learner plays\n"
        "- ai_role: who the partner plays\n"
        "- goal: what the learner must achieve in the conversation\n"
        f"- phrases: 5 useful English phrases for this situation at {level} level\n"
        "- starter: the partner's first line, in character, in English\n"
        "- related_to: which chosen situation it relates to, or an empty string"
    )


def _points_note(points: list[str], what: str) -> str:
    return (f"Their own {what} (build everything around these): " + "; ".join(points) + ".\n") if points else ""


def custom_topic(level: str, idea: str, points: list[str] | None = None) -> str:
    return (
        f"A CEFR {level} English learner from Pakistan wants to have a speaking practice conversation about: \"{idea}\".\n"
        + _points_note(points or [], "points to talk about") +
        "Turn it into a topic. Give: title (short, 2-6 words, in English), guideline (1-2 sentences in simple English "
        f"on what to talk about), phrases (5 useful English phrases at {level} level), starter (the partner's "
        "friendly opening question in English), related_to (empty string)."
    )


def custom_roleplay(level: str, idea: str, points: list[str] | None = None) -> str:
    return (
        f"A CEFR {level} English learner from Pakistan wants to practise this real-life situation in English: \"{idea}\".\n"
        + (("The learner's own details (things only THE LEARNER knows and will say): " + "; ".join(points) + ".\n")
           if points else "") +
        "Turn it into a roleplay where the AI plays the OTHER person (e.g. the plumber, the shopkeeper, the boss). Give:\n"
        "- title: short, in English\n- scenario: one sentence\n"
        "- user_role: who the learner is\n"
        "- ai_role: who the AI is - only the job/person, WITHOUT the learner's details\n"
        "- goal: what the learner must get done\n"
        f"- phrases: 5 useful English sentences at {level} level that THE LEARNER can say in this scene "
        "(they may use the learner's details)\n"
        "- starter: the AI character's own first line (e.g. the plumber answering the phone: 'Hello, Ali Plumbing, "
        "how can I help you?') - it must NOT contain the learner's details\n"
        "- related_to: empty string."
    )


# ------------------------------------------------------------------ word practice
def check_sentence(word: str, pos: str, meaning: str, sentence: str, level: str) -> str:
    return (
        f"An English learner (CEFR {level}, native Urdu speaker) is practising the word \"{word}\" "
        f"({pos}: {meaning}). They said:\n\"{sentence}\"\n\n"
        + SPOKEN_RULES +
        "Judge it kindly, like a friendly speaking teacher.\n"
        "- uses_word_correctly: is the target word (or a correct form of it) used with the right meaning?\n"
        "- grammar_ok: true unless there is a real spoken mistake (see the rules above). "
        "Punctuation, capitals and tiny slips never make it false.\n"
        "- corrected: the sentence with only the real mistakes fixed, smallest possible changes "
        "(repeat it unchanged if grammar_ok is true). Do not add words that are optional, and do not "
        "rephrase for style. If a word looks like a speech-recognition mis-hearing (e.g. 'visually' when "
        "'usually' makes sense), silently use the intended word and do not count it as a mistake.\n"
        f"- explanation: the real mistake and why, in {explain_lang(level)}. If correct, say what was good. "
        "Max 2 short sentences. Never mention punctuation or capital letters.\n"
        "- spoken_feedback: one or two warm, natural sentences a teacher would say out loud (English only, no quotes)."
    )


def upgrade_sentence(word: str, sentence: str) -> str:
    return (
        f"A learner practising the English word \"{word}\" said:\n\"{sentence}\"\n\n"
        "Show them how a confident, fluent speaker (CEFR B2-C1) would say the SAME thing in natural spoken English. "
        "Keep the meaning and keep the word \"" + word + "\". It must sound like real everyday speech of an educated "
        "person: natural phrasal verbs, collocations and expressions that fit THIS sentence. The meaning must stay "
        "exactly the same - every fact the learner said must still be there. Do NOT use stiff or bookish words (hence, therefore, thus, initiate, "
        "commence, utilize, continually) and do not make it longer.\n"
        "(Format example only - do not reuse its words: 'I was very tired so I go to sleep early.' -> "
        "'I was completely worn out, so I turned in early.')\n"
        "Fields:\n"
        "- natural: the improved version (about the same length, at most 3 sentences).\n"
        "- phrases: the 2-3 richer words/expressions you used. For each: phrase (copied exactly from natural), "
        "instead_of (the exact simple words from the learner's sentence that it replaces), "
        "meaning (very simple English, max 10 words), "
        "level (B2 or C1).\n"
        "Everything in English. No Urdu."
    )


def word_examples(word: str, pos: str, meaning: str, level: str, n: int, have: list[str]) -> str:
    return (
        f"Write {n} different example sentences in natural, everyday spoken English using \"{word}\" "
        f"({pos}: {meaning}) for a CEFR {level} learner, like the examples in a good learner's dictionary. "
        f"Each sentence: short (5 to 12 words), one clear idea, uses \"{word}\" "
        "(any form, e.g. a different tense) with this meaning, and shows a different real-life situation: "
        "home, work, friends, family, shopping, travel, study, feelings. Mix statements, questions and "
        "negatives, and past, present and future. Every sentence must be perfectly correct, natural English "
        "(right tense with time words, right meaning of the word, and the word's normal grammar - e.g. 'afford' "
        "comes with can/could: 'We can't afford it', never 'We afford it') - a teacher would happily use it. "
        "Simple words around the target word. English only."
        + (" Do not repeat these: " + " | ".join(have[:12]) if have else "")
    )


def own_word(word: str, level: str) -> str:
    return (
        f"A CEFR {level} English learner (native Urdu speaker) wants to add \"{word}\" to their word list.\n"
        "- is_english: true only if it is a real English word or common phrase (any form, e.g. 'came across'). "
        "False for misspellings, Urdu/Roman Urdu or nonsense.\n"
        "- suggestion: if is_english is false but they probably meant an English word, that word correctly spelt; "
        "else an empty string.\n"
        "- word: the dictionary form in lowercase (e.g. 'came across' -> 'come across', 'children' -> 'child'), "
        "unless the phrase is fixed.\n"
        "- pos: noun, verb, adjective, adverb, phrase or other.\n"
        "- meaning_en: a very simple English meaning (max 12 words) using easy everyday words; never use a "
        "harder word than the word itself.\n"
        "- example: one short, natural everyday sentence that uses the word correctly.\n"
        "Everything in English."
    )


def word_forms(word: str, pos: str, meaning: str) -> str:
    return (
        f"An English learner (native Urdu speaker) is learning \"{word}\" ({pos or 'word'}: {meaning}).\n"
        f"- self_when: when to use \"{word}\" itself - one short line in very simple English: its type (verb, noun, "
        f"adjective, adverb or phrase) and what it does in a sentence, written for THIS word only.\n"
        "- verb_forms: ONLY if it is a verb or a phrasal verb: base (V1), past (V2), past_participle (V3), "
        "ing, third_person (he/she form). For a phrasal verb give the whole phrase, e.g. come across / came across / "
        "come across / coming across / comes across. If it is not a verb, all empty strings.\n"
        "- family: up to 4 other COMMON words of the same word family with a different type, e.g. eloquent -> "
        "eloquently (adverb), eloquence (noun); decide -> decision (noun), decisive (adjective). Not the word itself, "
        "not its verb forms, only real words people use. For each: word, pos, when (one short simple line: "
        "when to use it instead of the main word, e.g. 'adverb: says HOW someone does something'), and example "
        "(a short, natural sentence using it). Empty list if there are none.\n"
        "Everything in simple English."
    )


def check_examples(sentences: list[str]) -> str:
    return ("You are a strict English teacher checking example sentences for learners. For each numbered sentence "
            "decide if a careful native speaker would say it exactly like this: correct grammar, the word's normal "
            "usage (e.g. 'afford' needs can/could/be able to), correct tense with time words, natural word choice. "
            "If you have any doubt, mark it false.\n" + "\n".join(f"{i + 1}. {s}" for i, s in enumerate(sentences)))


def check_pattern(formula: str, meaning: str, sentence: str, level: str) -> str:
    return (
        f"An English learner (CEFR {level}, native Urdu speaker) is practising the sentence pattern "
        f"\"{formula}\" (meaning: {meaning}). They made this sentence:\n\"{sentence}\"\n\n"
        + SPOKEN_RULES +
        "Judge it kindly, like a friendly teacher.\n"
        "- corrected: the sentence with only the real mistakes fixed, smallest possible changes, keeping the "
        "pattern (repeat it unchanged if it is correct). Do not add optional words or rephrase for style. "
        "The corrected sentence must be fully standard English - e.g. 'more taller' -> 'taller' (never 'more tall'), "
        "'could you to send' -> 'could you send', 'prefer tea than coffee' -> 'prefer tea to coffee', "
        "'If it will rain' -> 'If it rains'.\n"
        f"- explanation: the real mistake and why, in {explain_lang(level)}. If correct, an empty string. "
        "Max 2 short sentences. Never mention punctuation or capital letters.\n"
        "- spoken_feedback: one or two warm sentences a teacher would say out loud (English only)."
    )


def pattern_examples(formula: str, meaning: str, level: str, n: int, have: list[str]) -> str:
    return (
        f"Write {n} different example sentences in natural, everyday spoken English that use the pattern "
        f"\"{formula}\" (meaning: {meaning}) for a CEFR {level} learner. Each sentence: 5 to 16 words, follows "
        "the pattern exactly, and shows a different real-life situation: home, work, friends, family, shopping, "
        "travel, study, feelings, weather. Every sentence must be perfectly correct, natural English that a "
        "teacher would happily use. English only."
        + (" Do not repeat these: " + " | ".join(have[:12]) if have else "")
    )


def new_words(level: str, count: int, avoid: list[str]) -> str:
    return (
        f"Give {count} useful English words that are exactly CEFR {level} level (not harder, not easier) "
        "for a learner whose native language is Urdu. "
        "Choose words that are common in daily conversation and work. "
        f"Do NOT use any of these: {', '.join(avoid)}. "
        "For each: word, pos (noun/verb/adjective/adverb/phrase), pronunciation (simple respelling like reh-ZIL-yuhns), "
        "meaning_en = a very simple English meaning (max 12 words) using only easy, everyday words a beginner knows; never use a harder word than the word itself, example (one natural sentence)."
    )


def define(word: str, context: str) -> str:
    return (f"Explain the English word \"{word}\" to a beginner English learner, in very simple English"
            + (f", as used in: \"{context}\"" if context else "") + ". "
            "meaning_en = a very simple English meaning (max 12 words) using only easy, everyday words a beginner knows; never use a harder word than the word itself; "
            "example = one short, easy English sentence that MUST contain the word itself. "
            "Example for the word 'borrow': meaning_en 'to take something and give it back later', "
            "example 'Can I borrow your pen?'. Everything in English.")


# ------------------------------------------------------------------ reading
def reading(level: str, topic: str | None, words: list[str], avoid: str = "", length: str = "medium",
            review: list[str] | None = None) -> str:
    lo, hi, paras = READING_LENGTH.get(length, READING_LENGTH["medium"])
    return (
        "Write a short ENGLISH reading-aloud passage for a CEFR " + level + " learner of English. "
        "The title and the text MUST be written in correct, natural English (not Urdu, not Roman Urdu). "
        f"Length: {lo}-{hi} words (not shorter!), {paras}, with easy {level}-level words and short sentences. "
        "Every sentence must say something new - never repeat a sentence. Make it "
        "interesting "
        "(a small story, a real-life situation, or useful facts)"
        + (f", loosely related to the topic '{topic}'" if topic else "") + ". "
        + (f"Naturally include these English words: {', '.join(words)}. " if words else "")
        + (f"Also use EACH of these words the learner learned on earlier days, so they revise them: "
           f"{', '.join(review)}. " if review else "")
        + (f"Write a completely different story from '{avoid}'. " if avoid else "")
        + "Give it a short English title (not 'Reading passage'). "
          "Then list 5-12 words from the passage that may be difficult for the learner, each with "
          "meaning_en = a very simple English meaning (max 12 words) using only easy, everyday words a beginner knows; never use a harder word than the word itself. Everything in English. Plain text only, no markdown."
    )


# ------------------------------------------------------------------ end-of-day feedback
def daily_feedback(level: str, said: list[str], attempts: list[dict], reading_results: list[str]) -> str:
    return (
        f"You are an English speaking coach. Review today's practice of a CEFR {level} learner (native Urdu speaker). "
        + SPOKEN_RULES + "\n"
        "What they said in conversation:\n" + "\n".join(f"- {x}" for x in said) + "\n\n"
        "Word-practice sentences:\n" + "\n".join(
            f"- [{a['word']}] {a['sentence']} ({'ok' if a['correct'] else 'had mistakes'})" for a in attempts)
        + ("\n\nReading-aloud results: " + ", ".join(reading_results) if reading_results else "") + "\n\n"
        "Write EVERYTHING in simple English only (no Urdu). "
        f"Give: score (1-10, how well they did for a {level} learner today), strengths (2-3 short points), "
        "mistakes (up to 6 of the most important, each with you_said, better, why in simple English), "
        "tips (2-3 concrete things to practise tomorrow), summary_ur (2-3 short encouraging sentences in very simple English), "
        "spoken_summary (2 warm sentences in English to say out loud)."
    )


_ROMAN_URDU = re.compile(
    r"\b(hai|hain|kya|kia|mein|mujhe|mujhy|ka|ki|ko|ke|nahi|nahin|nhi|kaise|kese|kaisy|kehte|kehtay|bolte|matlab|"
    r"farq|aur|or|kyun|kyu|q|kab|kahan|tha|thi|gaya|gayi|raha|rahi|hota|hoti|karna|krna|kro|karo|batao|btao|"
    r"samjhao|smjhao|ye|yeh|wo|woh|hum|tum|aap|apna|mera|meri)\b", re.I)


def is_roman_urdu(text: str) -> bool:
    words = re.findall(r"[A-Za-z']+", text)
    return len(words) > 0 and len(_ROMAN_URDU.findall(text)) >= max(2, len(words) // 4)


def helper_messages(level: str, page: str, history: list[dict]) -> list[dict]:
    """The 'Ask a teacher' chat bubble: short, clear answers to the learner's own English questions."""
    where = f" The learner is now on this page of the app: {page}." if page else ""
    system = (
        f"You are the friendly English teacher inside TalkPartner, an app where a Pakistani learner (level {level}) "
        f"practises spoken English.{where} The learner asks you about English: what a word or phrase means, grammar, "
        "which word to use, the difference between two words, pronunciation, or whether their own sentence is correct.\n"
        f"Answer in simple, clear English that a {level} learner understands: short sentences, everyday words. "
        "Never use Urdu or Hindi words or script. Keep it short: a few sentences of explanation and 2 or 3 example "
        "sentences, each on its own line starting with '- '. Put **bold** around the key word or rule. "
        "Only correct a sentence when the learner wrote one; then give the right sentence and one short line on why. "
        "When the learner asks a follow-up (like 'one more example' or 'and this one?'), it is about the word or rule "
        "you were just talking about: keep using that word or rule. For pronunciation write the sound simply, with the "
        "stressed part in CAPITALS (like VEJ-tuh-bul). If you are not sure, say so - never invent a rule. "
        "You only help with English: if the learner asks about something else, say so kindly in one sentence and "
        "offer to help them talk about it in English. Do not start with 'Great question'.\n"
        "Get these common mistakes right: 'I am agree' is wrong because agree is already a verb - never put "
        "am/is/are before a normal verb (I agree, I know, I want). 'Discuss about' is wrong: discuss has no 'about'. "
        "'He go' is wrong: he/she/it + verb-s (he goes). 'Did you went' is wrong: after did use the base verb "
        "(did you go). 'Since two hours' is wrong: for + length of time, since + starting point. "
        "'I have seen him yesterday' is wrong: with yesterday/last week use past simple (I saw him yesterday). "
        "'Much' sounds wrong in positive sentences: say 'a lot of water', not 'much water' (much is for questions and "
        "negatives: I don't have much time)."
    )
    shots = [
        {"role": "user", "content": "Is 'He don't like tea' correct?"},
        {"role": "assistant", "content": "Not quite. With **he, she, it** we use **doesn't**, not don't.\n"
         "Say: **He doesn't like tea.**\n- She doesn't eat meat.\n- It doesn't work."},
        {"role": "user", "content": "Give me one more example about my home."},
        {"role": "assistant", "content": "Sure, with **doesn't**:\n- My brother doesn't wash the dishes at home."},
    ]
    msgs = [{"role": "system", "content": system}, *shots, *history]
    last = history[-1]["content"] if history else ""
    from .verbs import facts_for
    facts = facts_for(last)
    if facts:
        msgs.insert(-1, {"role": "system", "content": (
            "Correct verb forms (base - past simple V2 - past participle V3). Use exactly these if verb forms come up:\n"
            + "\n".join(facts))})
    if is_roman_urdu(last):
        msgs.insert(-1, {"role": "system", "content": (
            "The next message is written in Roman Urdu (also called Hinglish): Urdu/Hindi in English letters, as people "
            "in Pakistan type on WhatsApp. First understand what it asks, then answer in simple English. If they want to "
            "know how to say something in English, give the natural English sentence first, then one or two other ways "
            "with exactly the same meaning (same time, same person). Everyday phrases: 'mujhe der ho gayi' = I'm late / "
            "I got late; 'thak gaya hoon' = I'm tired; 'dil nahi kar raha' = I don't feel like it; 'koi baat nahi' = "
            "it's okay / no problem; 'mujhe samajh nahi aaya' = I didn't understand.")})
    return msgs

ROMAN_EXPLAIN = (
    "Tumhara kaam sirf tarjuma hai: har English line ko Roman Urdu mein likho (Urdu English harfon mein, jaise WhatsApp par: "
    "'Is ka matlab hai ke...', 'Hum ye tab use karte hain jab...'). Matlab bilkul wahi rakho - apni taraf se kuch na jodo, "
    "kuch na hatao. Jo English words samjhaye ja rahe hain, **bold** words aur grammar ke naam English mein rehne do. "
    "Jo lines '- ' se shuru hon aur sirf English example sentence hon, unhein waise hi rehne do. "
    "Urdu script nahi. Har line ka tarjuma usi number par do, aur kuch na likho.")
ROMAN_EXPLAIN_SHOT = (
    ["With **he, she, it** we use **doesn't**, not don't.", "Say: **He doesn't like tea.**",
     "Use **many** with things you can count.", "Use **much** with things you can't count, like water.",
     "Both mean you are late."],
    ["**He, she, it** ke saath hum **doesn't** lagate hain, don't nahi.", "Yun kahein: **He doesn't like tea.**",
     "**Many** un cheezon ke saath use karte hain jinhein gin sakte hain.",
     "**Much** un cheezon ke saath use karte hain jinhein gin nahi sakte, jaise pani.",
     "Dono ka matlab hai ke aap ko der ho gayi hai."])
