"""Common irregular English verbs: base - past (V2) - past participle (V3). Facts for the 'Ask a teacher' chat."""
import re

_TABLE = """
arise arose arisen | awake awoke awoken | be was/were been | bear bore borne | beat beat beaten | become became become
begin began begun | bend bent bent | bet bet bet | bind bound bound | bite bit bitten | bleed bled bled | blow blew blown
break broke broken | breed bred bred | bring brought brought | broadcast broadcast broadcast | build built built
burn burnt/burned burnt/burned | burst burst burst | buy bought bought | catch caught caught | choose chose chosen
cling clung clung | come came come | cost cost cost | creep crept crept | cut cut cut | deal dealt dealt | dig dug dug
do did done | draw drew drawn | dream dreamt/dreamed dreamt/dreamed | drink drank drunk | drive drove driven
eat ate eaten | fall fell fallen | feed fed fed | feel felt felt | fight fought fought | find found found | flee fled fled
fly flew flown | forbid forbade forbidden | forget forgot forgotten | forgive forgave forgiven | freeze froze frozen
get got got/gotten | give gave given | go went gone | grind ground ground | grow grew grown | hang hung hung
have had had | hear heard heard | hide hid hidden | hit hit hit | hold held held | hurt hurt hurt | keep kept kept
kneel knelt knelt | know knew known | lay laid laid | lead led led | lean leant/leaned leant/leaned | learn learnt/learned learnt/learned
leave left left | lend lent lent | let let let | lie lay lain | light lit lit | lose lost lost | make made made
mean meant meant | meet met met | mistake mistook mistaken | overcome overcame overcome | pay paid paid | put put put
quit quit quit | read read read | ride rode ridden | ring rang rung | rise rose risen | run ran run | say said said
see saw seen | seek sought sought | sell sold sold | send sent sent | set set set | shake shook shaken | shine shone shone
shoot shot shot | show showed shown | shrink shrank shrunk | shut shut shut | sing sang sung | sink sank sunk | sit sat sat
sleep slept slept | slide slid slid | speak spoke spoken | speed sped sped | spell spelt/spelled spelt/spelled
spend spent spent | spill spilt/spilled spilt/spilled | spin spun spun | split split split | spread spread spread
spring sprang sprung | stand stood stood | steal stole stolen | stick stuck stuck | sting stung stung | stink stank stunk
strike struck struck | swear swore sworn | sweep swept swept | swim swam swum | swing swung swung | take took taken
teach taught taught | tear tore torn | tell told told | think thought thought | throw threw thrown
understand understood understood | upset upset upset | wake woke woken | wear wore worn | weep wept wept | win won won
wind wound wound | withdraw withdrew withdrawn | write wrote written
"""

VERBS = {}      # base -> (past, participle)
_BY_FORM = {}   # any form -> base
for row in re.split(r"[|\n]", _TABLE):
    if not row.strip():
        continue
    base, past, part = row.split()
    VERBS[base] = (past, part)
    for f in [base, *past.split("/"), *part.split("/")]:
        _BY_FORM.setdefault(f, base)
_BY_FORM.update({"is": "be", "am": "be", "are": "be", "were": "be"})
_COMMON_WORDS = {"lay", "lie", "left", "found", "ground", "set", "let", "read", "light", "put", "cut", "hit", "fell",
                 "saw", "wound", "bear", "bore", "lead", "spring", "wind", "rose", "lean", "mean", "felt", "well",
                 "be", "is", "am", "are", "was", "were", "been", "have", "had", "do", "did", "done", "get", "got",
                 "make", "made", "go", "know", "think", "see", "say", "said", "take", "come", "give", "tell"}


def facts_for(text: str) -> list[str]:
    """'go - went - gone' lines for the irregular verbs a question is about (also wrong forms like 'goed')."""
    words = re.findall(r"[a-z]+", text.lower())
    asks_forms = bool(re.search(r"\b(form|forms|v1|v2|v3|past|participle|tense|irregular)\b", text, re.I))
    found = []
    for w in words:
        if w in ("is", "am", "are"):   # "what is the V3 of go" is not about "be"
            continue
        base = _BY_FORM.get(w)
        if not base and len(w) > 3 and w.endswith("ed"):   # learners' own wrong forms: goed, buyed, catched
            base = next((b for b in (w[:-2], w[:-1], w[:-3]) if b in VERBS), None)
        # everyday words that are also verb forms ('left', 'found') only count when the question is about forms
        if base and (asks_forms or w not in _COMMON_WORDS) and base not in found:
            found.append(base)
    return [f"{b} - {VERBS[b][0]} - {VERBS[b][1]}" for b in found[:6]]
