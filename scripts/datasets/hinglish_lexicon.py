"""Shared Hinglish helpers for the dataset-building scripts.

* ``is_hinglish`` -- cheap romanized-Hindi / Devanagari detector used to
  keep only Hindi-English code-mixed rows from mixed-language sources.
* ``has_strong_abuse`` -- explicit-abuse lexicon used to resolve label
  conflicts when mapping binary / sarcasm labels onto NAG / CAG / OAG
  (an explicit slur can never be NAG; it overrides "sarcastic" to OAG).

Neither is a classifier; both are deliberately conservative heuristics.
"""

from __future__ import annotations

import re

_DEVANAGARI_RE = re.compile(r"[ऀ-ॿ]")
_TOKEN_RE = re.compile(r"[a-z]+")

# High-frequency romanized-Hindi words (function words, pronouns, common
# verbs/particles) that are very rare as English words. Ambiguous ones such
# as "to", "me", "the", "is", "so", "par", "us", "ban" are left out on purpose.
_ENGLISH_COLLISIONS = frozenset(
    "he the h or hi are bat bus sale mat sun do ab bi tab fir log bhot".split()
)
HINDI_ROMAN_WORDS = frozenset("""
hai hain hei hey he h ho hoga hogi honge hua hui hue tha thi the thhe raha rahi rahe rha rhi rhe
nahi nahin nhi nai nahee mat kya kyaa kia kyu kyun kyon kaise kese kaisa kaun kon kab kahan kaha
kuch kuchh kch sab sabhi sb log logo logon aur or bhi bhee bi yeh ye yahi wo woh vo voh wahi
tum tu tera teri tere tumhara tumhari tumhare apna apni apne mera meri mere hum hamara hamari hamare
humara humari mujhe mujhko tujhe tujhko usko isko unko inko uska uski uske iska iski iske unka unki unke
inka inki inke aap aapka aapki aapke ap apka apki apke ki ke ko se mein mai mei mujhse tumse
kar karo karna karte karta karti kiya kiye kari karke krke kr kro krna krte krta krti
diya diye dena dete deta deti lena lete leta leti liya liye gaya gayi gaye gya gyi gye
bol bolo bolna bolte bolta boli bola dekh dekho dekhna dekhte dekha dekhi samajh samjho samjha
jao jaa jana jata jati jate aaja aao aaya aayi aaye aya ayi aaj kal abhi ab jab tab phir fir
bhai bhaiya bhaiyo bhaiyon yaar yar yr dost behen bahan maa baap beta beti ji sahab saab
accha acha achha achi achhi acchi bahut bohot bahot bhot bht zyada jyada jada thoda thodi
sach jhooth jhoot galat sahi bura buri bekar bakwas bakwaas mast badhiya badiya shandaar
desh duniya sarkar janta neta paisa kaam baat bat baatein dil pyaar pyar zindagi
wala wali wale waala waali waale jaisa jaisi jaise matlab lekin magar kyunki kyuki isliye
chal chalo chup abe arey arre are oye saala sala sale saale kamina kamine pagal ullu
toh hi bas bus bilkul ekdum shayad zaroor jarur kabhi hamesha
ka ne na do de le lo ek teen maa ma mummy papa ghar gali sharam besharam ladka ladki ladkiyon
aurat admi aadmi bachche bacche baccha khana pani chai roti shaadi shadi dimag akal aukat
hoti hota hote hoke hokar sakta sakte sakti chahiye chahie chaiye wahan yahan idhar udhar upar niche
milega milta mila mile lagta lagti lage laga raho rakho rakh suno sun bata batao pata
kahe kehte kehta bolke dekhke karoge karogi karega karegi jayega jayegi jaoge marna maar maaro
bahar andar saath sath pehle baad wapas jaldi dheere naya nayi purana purani sabse jitna utna
mandir masjid bhagwan zindabad murdabad
""".split()) - _ENGLISH_COLLISIONS

# Explicit abuse / slur lexicon (word-boundary matched, lowercase). Seeded
# from the HOT dataset's Hinglish profanity list (entries with severity
# >= 6) plus common spelling variants seen in TRAC-1. Ambiguous entries in
# that list ("banda", "bum", "toota", "maka", "ghussa", ...) and words that
# collide with everyday Hinglish ("chod"/"chhod" = leave, "chudi" = bangle,
# "rand", "dalal" = broker) are excluded.
STRONG_ABUSE = frozenset("""
madarchod maderchod madarchodo madarchodon maadarchod maadherchod machod machudi maachod
behenchod bhenchod bahenchod bhenchodo behnchod bhencho bahencho bancho bhnchod
betichod bhaichod bachachod khandanchod biwichod
chutiya chutiye chutiyo chutiyon chutia chutiyapa chutiyap chut choot
gaandu gandu gaand gand gandfat gaandfat gaandmarau
bhosdi bhosdike bhosdika bhosdiwala bhosdiwale bhosda bhosad bhonsdiwala bhonsriwala bsdk bkl
lund lauda laude lawda lavda lavde lode lodu loda lundoos
randi raand rundi randwa randwe randikhana chinaal
harami haraami haramkhor haramzada haraamzada haramzade haraamzaade
jhaat jhant jhaatu jhantu
chodu chudai chudwa chudwaya chodunga chodoonga
bhadwa bhadwe bhadve bhadva bhandwe dalla
hijda hijde hijra hinjda chakka chhakka
katua katue katuo mulle mulli
chamar chamaar bhangi
mc bc
kuttiya kutiya kuttiye phudda phuddi bhosri bhosriwala bhosriwale bhosrike bsdke rndi randiya
dalle dallo chutmarike gandmara gandmasti haramzaadi haramzadi jhatu lavdu lodu lawde tatte
fuck fucking fucker motherfucker motherfuckers bitch bitches asshole bastard slut whore
""".split())

_STRONG_PHRASES = (
    "kutte ki aulad", "kutte ki olad", "kuttey ki", "suar ki aulad", "suar ki olad",
    "teri maa", "teri ma ki", "tere baap", "maa ki", "behen ki",
    # explicit threats of violence count as overt aggression too
    "mar jao", "marjao", "maar dunga", "maar denge", "maar dalo", "goli maar", "jaan se maar",
    "zinda jala", "jinda jala", "kaat dunga", "kaat denge", "muh tod", "munh tod", "phansi do",
)

# Frequent romanized Bangla / Meitei function words. ComMA and BullyExplain mix
# these languages with Hindi; used to drop non-Hindi Roman-script rows.
_OTHER_ROMAN = frozenset("""
ami tumi amar tomar amra tomra ora oder kore korlo korche korbe keno eai ei ekta hoy hobe ache achhe
chilo theke kintu jodi hole bhalo kotha gulo dada apni apnar ki_bhai shob sob amake tomake
gi na_ ba bu oiba oina loina nggi ngda haiduna thabak eigi nangi adudi mathou lakpa oirae
ngangbdo waraeda mahak makhoi eikhoi nupa nupi
mayang mayng aduga nacha nasu duna mayum eidi penle phajei pungpen tanli panhnlo maym rni
oibagi oibani natte nattraga leibak kanglei amasung thokpa yaodre leiba
tmr amr tui tor sob smoy ajk vlo kicu kichu koro hobe akta erkom boudi deklm kno keu bhalo hoyeche korche
korbo jabo ekhon ekhane okhane hocche hoche dekhlam bolo_ achi
""".replace("bolo_", "").replace("ki_bhai", "").replace("na_", "").split())


_TRANSLIT_MARKERS = frozenset("""
mem memm haim nahim deza zaha zadi bhaimsa cahie cahe cahate cahiye hom aura yara kucha agara aba
sirpha phira karava bharatiya tima sautha jayahinda jayahimda galiyom logom trenom patariyom
""".split())
# Schwa-retaining oblique plurals ("logom", "galiyom"): Hinglish writers use "-on".
_TRANSLIT_RE = re.compile(r"~|[A-Za-z][ऀ-ॿ]|[ऀ-ॿ][A-Za-z]|\b[a-z]{2,}(?:iyom|yom|gom|enom|aom)\b")


def looks_machine_transliterated(text: str) -> bool:
    """Devanagari run through an ITRANS-style romaniser ("deza ke ... mem haim",
    "ma~ga", "phaॉrma"); real Hinglish writers do not spell like this."""
    if _TRANSLIT_RE.search(str(text)):
        return True
    return len(set(tokens(text)) & _TRANSLIT_MARKERS) >= 1


def looks_bangla_or_meitei(text: str) -> bool:
    """True for Bengali-script text, or Roman text with more Bangla/Meitei
    function words than Hindi ones (at least 2)."""
    if re.search(r"[ঀ-৿ꯀ-꯿]", str(text)):
        return True
    toks = tokens(text)
    other = sum(t in _OTHER_ROMAN for t in toks)
    hindi = sum(t in HINDI_ROMAN_WORDS for t in toks)
    return other >= 2 and other >= hindi


def tokens(text: str) -> list[str]:
    return _TOKEN_RE.findall(str(text).lower())


def has_devanagari(text: str) -> bool:
    return bool(_DEVANAGARI_RE.search(str(text)))


def hindi_roman_count(text: str) -> int:
    return len(set(tokens(text)) & HINDI_ROMAN_WORDS)


def is_hinglish(text: str, min_hindi_words: int = 2) -> bool:
    """True if the text contains Devanagari or at least `min_hindi_words`
    distinct romanized-Hindi words (explicit Hindi abuse words count too)."""
    if has_devanagari(text):
        return True
    return len(set(tokens(text)) & (HINDI_ROMAN_WORDS | STRONG_ABUSE)) >= min_hindi_words


def word_count(text: str) -> int:
    """Number of Latin/Devanagari word tokens (emojis and punctuation ignored)."""
    return len(re.findall(r"[A-Za-zऀ-ॿ]+", str(text)))


def script_of(text: str) -> str:
    """'devanagari', 'roman' or 'mixed' (both scripts present)."""
    deva = has_devanagari(text)
    latin = bool(re.search(r"[A-Za-z]", str(text)))
    if deva and latin:
        return "mixed"
    return "devanagari" if deva else "roman"


def has_strong_abuse(text: str) -> bool:
    low = str(text).lower()
    if set(tokens(low)) & STRONG_ABUSE:
        return True
    return any(p in low for p in _STRONG_PHRASES)
