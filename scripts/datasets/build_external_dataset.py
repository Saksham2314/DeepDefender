"""Build the external (real, human-annotated) Hinglish aggression dataset.

Downloads publicly released Hindi-English code-mixed corpora, maps their
labels onto DeepDefender's NAG / CAG / OAG scheme, anonymises them,
keeps only Hinglish rows, deduplicates them (internally and against the
TRAC-1 train/dev data already in Datasets/), and writes:

    Datasets/hinglish_external.csv           id,text,label   (NO header, same
                                             format as agr_hi_train.csv)
    Datasets/hinglish_external_metadata.csv  id,source,original_label,
                                             label_method,script,license (header)

Raw downloads are cached in data/external/raw/ (git-ignored).

Usage (from the project root):
    python scripts/datasets/build_external_dataset.py
    python scripts/datasets/build_external_dataset.py --offline   # reuse cache

Source-by-source label mapping is documented in docs/NEW_DATASETS.md.
"""

from __future__ import annotations

import argparse
import codecs
import csv
import hashlib
import io
import os
import re
import sys
import urllib.request

import pandas as pd

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from hinglish_lexicon import (  # noqa: E402
    has_strong_abuse, is_hinglish, looks_bangla_or_meitei, looks_machine_transliterated, script_of, word_count,
)

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
RAW_DIR = os.path.join(ROOT, "data", "external", "raw")
OUT_DIR = os.path.join(ROOT, "Datasets")

GH = "https://raw.githubusercontent.com"
TRAC2_REPO = f"{GH}/ShafakatArnob/Bengali-Misogyny-Identification-Deep-Learning-LIME/HEAD/trac2-dataset"
SOURCES = {
    # TRAC-2 (2020) Hindi, YouTube comments, official train/dev/test + gold.
    "trac2_hin_train.csv": f"{TRAC2_REPO}/hin/trac2_hin_train.csv",
    "trac2_hin_dev.csv": f"{TRAC2_REPO}/hin/trac2_hin_dev.csv",
    "trac2_hin_test.csv": f"{TRAC2_REPO}/hin/trac2_hin_test.csv",
    "trac2_hin_gold_a.csv": f"{TRAC2_REPO}/gold/trac2_hin_gold_a.csv",
    # TRAC-1 (2018) full release incl. official Hindi + English gold test sets.
    "trac1_all.parquet": "https://huggingface.co/datasets/HuggMachas/aggression-dataset/resolve/main/data/train-00000-of-00001.parquet",
    # HOT - Hinglish Offensive Tweets (Mathur et al., ALW2 @ EMNLP 2018).
    "hot.csv": f"{GH}/ramitsawhney27/OffensiveHinglishTweetClassification/HEAD/HOT_Dataset_modified.csv",
    # Bohra et al. 2018 code-mixed hate speech tweets (text copy from LCS2-IIITD).
    "bohra_hate_speech.tsv": f"{GH}/LCS2-IIITD/Hinglish_offense_detection-Neurocomputing2021/HEAD/data/raw/Hate-speech-dataset/hate_speech.tsv",
    # Swami et al. 2018 English-Hindi code-mixed sarcasm tweets.
    "swami_tweets.txt": f"{GH}/sahilswami96/SarcasmDetection_CodeMixed/HEAD/Dataset/Sarcasm_tweets.txt",
    "swami_truth.txt": f"{GH}/sahilswami96/SarcasmDetection_CodeMixed/HEAD/Dataset/Sarcasm_tweet_truth.txt",
    # Jain & Nagulapalli 2025 Hinglish sarcasm comments (human-labelled subset only).
    "mananjen_human.csv": f"{GH}/mananjen/hinglish_sarcasm_dataset/HEAD/human_labelled_features.csv",
    # ---- batch 2 ----
    # ComMA (Kumar et al., LRE 2023 / LREC 2022), TRAC organisers, YouTube comments.
    "comma.zip": "https://codeload.github.com/kmi-linguistics/ComMA/zip/refs/heads/main",
    # Kumar et al. LREC 2018 aggression-annotated Facebook/Twitter corpus.
    "text_aggression_Facebook.csv": f"{GH}/kmi-linguistics/text-aggression/HEAD/Datasets/Facebook.csv",
    "text_aggression_Twitter.csv": f"{GH}/kmi-linguistics/text-aggression/HEAD/Datasets/Twitter.csv",
    # Code-mixed aggression + offence tweets (3-level aggression).
    "opius_train.csv": f"{GH}/opius005/Aggression-and-Offensive-Language-Detection/HEAD/original_split/train.csv",
    "opius_validation.csv": f"{GH}/opius005/Aggression-and-Offensive-Language-Detection/HEAD/original_split/validation.csv",
    "opius_test.csv": f"{GH}/opius005/Aggression-and-Offensive-Language-Detection/HEAD/original_split/test.csv",
    # THAR - Targeted Hate Speech Against Religion (Sharma et al., 2024), YouTube.
    "thar.csv": "https://huggingface.co/datasets/Aakash941/THAR-Dataset/resolve/main/THAR-Dataset.csv",
    # BullyExplain (Maity et al., EMNLP 2023), original author release.
    "bullyexplain.xlsx": f"{GH}/MaityKrishanu/GenEx_Cybebullying/HEAD/BullyExplain.xlsx",
}

LICENSES = {
    "trac2_hin": "CC-BY-NC-SA-4.0",
    "trac1_hin_gold": "TRAC-1 research release (same terms as agr_hi_train.csv)",
    "trac1_en_hinglish": "TRAC-1 research release",
    "hot": "research use only (per authors' README)",
    "bohra_hate": "GPL-3.0",
    "swami_sarcasm": "GPL-3.0",
    "mananjen_sarcasm": "no licence stated; cite repository (research use)",
    "comma": "CC-BY-NC-SA-4.0",
    "kumar2018_aggression": "TRAC research release (kmi-linguistics/text-aggression)",
    "opius_codemixed_aggression": "no licence stated; cite repository (research use)",
    "thar_religion": "CC-BY-4.0",
    "bullyexplain": "research use (author release, cite Maity et al. 2023)",
}

# ----------------------------------------------------------------------------
# text cleaning
# ----------------------------------------------------------------------------
_URL_RE = re.compile(r"https?://\S+|www\.\S+|pic\.twitter\.com/\S+")
_RT_RE = re.compile(r"^\s*RT\s+@\w+\s*:\s*")
_MENTION_RE = re.compile(r"@\w+")
_MULTI_USER_RE = re.compile(r"(?:@user\s*){2,}")
_WS_RE = re.compile(r"\s+")

# Emoji names -> emoji for the mananjen data, which stores emojis as
# placeholders like "face_with_tears_of_joy". Unmapped placeholders are removed.
EMOJI_NAMES = {
    "face_with_tears_of_joy": "😂", "rolling_on_the_floor_laughing": "🤣", "triangular_flag": "🚩",
    "enraged_face": "😡", "check_mark_button": "✅", "red_heart": "❤️", "cross_mark": "❌",
    "crying_face": "😢", "clapping_hands": "👏", "folded_hands": "🙏", "face_with_symbols_on_mouth": "🤬",
    "loudly_crying_face": "😭", "crossed_swords": "⚔️", "smiling_face_with_heart": "😍",
    "grinning_face_with_sweat": "😅", "raising_hands": "🙌", "angry_face": "😠", "green_heart": "💚",
    "clown_face": "🤡", "cross_mark_button": "❎", "flexed_biceps": "💪", "thumbs_up": "👍",
    "heart_suit": "♥️", "middle_finger": "🖕", "slightly_smiling_face": "🙂", "hundred_points": "💯",
    "face_with_open_mouth": "😮", "thinking_face": "🤔", "skull_and_crossbones": "☠️",
    "folded_hands_light_skin_tone": "🙏🏻", "winking_face_with_tongue": "😜", "grinning_squinting_face": "😆",
    "pleading_face": "🥺", "pensive_face": "😔", "smiling_face_with_horns": "😈",
    "beaming_face_with_smiling_eyes": "😁", "saluting_face": "🫡", "angry_face_with_horns": "👿",
    "oncoming_fist": "👊", "orange_heart": "🧡", "zany_face": "🤪", "face_with_rolling_eyes": "🙄",
    "smiling_face_with_hearts": "🥰", "thumbs_down": "👎", "grinning_face": "😀",
    "smiling_face_with_sunglasses": "😎", "pile_of_poo": "💩", "backhand_index_pointing_right": "👉",
    "person_facepalming": "🤦", "smiling_face_with_tear": "🥲", "grinning_face_with_smiling_eyes": "😄",
    "bow_and_arrow": "🏹", "waving_hand": "👋", "person_in_lotus_position": "🧘", "yawning_face": "🥱",
    "face_with_steam_from_nose": "😤", "flushed_face": "😳", "face_vomiting": "🤮", "relieved_face": "😌",
    "two_hearts": "💕", "trident_emblem": "🔱", "palms_up_together": "🤲", "smirking_face": "😏",
    "money_bag": "💰", "hindu_temple": "🛕", "thumbs_up_light_skin_tone": "👍🏻",
    "heart_exclamation": "❣️", "face_blowing_a_kiss": "😘", "fire": "🔥", "upside_down_face": "🙃",
    "smiling_face_with_smiling_eyes": "😊", "neutral_face": "😐", "expressionless_face": "😑",
    "face_with_hand_over_mouth": "🤭", "nauseated_face": "🤢", "sparkles": "✨",
}
_PLACEHOLDER_RE = re.compile(r"\b[a-z]+(?:_[a-z]+)+\b")


def _emojize(text: str) -> str:
    return _PLACEHOLDER_RE.sub(lambda m: EMOJI_NAMES.get(m.group(0), ""), text)


def _unescape_bytes_literal(text: str) -> str:
    r"""HOT stores tweets with literal escapes ("p\xe2\x80\xa6", "\n")."""
    if "\\x" not in text and "\\n" not in text:
        return text
    try:
        return codecs.escape_decode(text.encode("latin-1", "backslashreplace"))[0].decode("utf-8", "ignore")
    except Exception:
        return text.replace("\\n", " ")


def clean(text) -> str:
    """Anonymise and normalise one raw text (keeps emojis, punctuation, case)."""
    t = "" if text is None or (isinstance(text, float) and pd.isna(text)) else str(text)
    t = _RT_RE.sub("", t)
    t = _URL_RE.sub(" ", t)
    t = _MENTION_RE.sub("@user", t)
    t = _MULTI_USER_RE.sub("@user ", t)
    t = t.replace("…", " ").replace("__URL__", " ")
    t = _WS_RE.sub(" ", t).strip()
    t = re.sub(r"^(@user\s*)+", "", t).strip()
    return t


def norm_key(text: str) -> str:
    """Dedup key: lowercase, strip mentions/punctuation/whitespace."""
    t = _MENTION_RE.sub("", str(text).lower())
    t = re.sub(r"[^\wऀ-ॿ]+", "", t)
    return hashlib.sha1(t.encode("utf-8")).hexdigest()


# ----------------------------------------------------------------------------
# download
# ----------------------------------------------------------------------------
def download(offline: bool) -> None:
    os.makedirs(RAW_DIR, exist_ok=True)
    for name, url in SOURCES.items():
        path = os.path.join(RAW_DIR, name)
        if os.path.exists(path) and os.path.getsize(path) > 0:
            continue
        if offline:
            raise FileNotFoundError(f"--offline but {path} is not cached")
        print(f"[download] {name} <- {url}")
        req = urllib.request.Request(url, headers={"User-Agent": "dataset-builder"})
        with urllib.request.urlopen(req, timeout=120) as r, open(path, "wb") as f:
            f.write(r.read())


def _raw(name: str) -> str:
    return os.path.join(RAW_DIR, name)


# ----------------------------------------------------------------------------
# per-source loaders -> DataFrame[id, text, label, source, original_label, label_method]
# ----------------------------------------------------------------------------
def _frame(rows):
    return pd.DataFrame(rows, columns=["id", "text", "label", "source", "original_label", "label_method"])


def load_trac2() -> pd.DataFrame:
    rows = []
    for split in ("train", "dev"):
        df = pd.read_csv(_raw(f"trac2_hin_{split}.csv"))
        for r in df.itertuples(index=False):
            rows.append((f"trac2_hin_{split}_{r.ID}", r.Text, r[2], "trac2_hin", r[2], "direct"))
    test = pd.read_csv(_raw("trac2_hin_test.csv")).merge(pd.read_csv(_raw("trac2_hin_gold_a.csv")), on="ID")
    for r in test.itertuples(index=False):
        rows.append((f"trac2_hin_test_{r.ID}", r.Text, r[2], "trac2_hin", r[2], "direct"))
    return _frame(rows)


def load_trac1() -> pd.DataFrame:
    df = pd.read_parquet(_raw("trac1_all.parquet"))
    rows = []
    # Hindi gold test sets: the workspace only has agr_hi_train/dev.
    for r in df[df.source.isin(["agr_hi_fb_gold", "agr_hi_tw_gold"])].itertuples(index=False):
        rows.append((f"trac1_{r.source.replace('agr_', '')}_{r.id}", r.text, r.label, "trac1_hin_gold", r.label, "direct"))
    # English TRAC-1 contains many romanized-Hindi comments; keep only those
    # (stricter threshold, since this half of the corpus is mostly English).
    en = df[df.source.str.startswith("agr_en")]
    for r in en.itertuples(index=False):
        if is_hinglish(r.text, min_hindi_words=3):
            rows.append((f"trac1_{r.source.replace('agr_', '')}_{r.id}", r.text, r.label, "trac1_en_hinglish", r.label, "direct"))
    return _frame(rows)


def load_hot() -> pd.DataFrame:
    df = pd.read_csv(_raw("hot.csv"), header=None, encoding="utf-8", on_bad_lines="skip", dtype=str)
    df = df[df[0].isin(["0", "1", "2", "0.0", "1.0", "2.0"]) & df[1].notna()]
    names = {0: "non-offensive", 1: "abusive", 2: "hate-inducing"}
    rows = []
    for i, r in enumerate(df.itertuples(index=False)):
        lab = int(float(r[0]))
        text = _unescape_bytes_literal(r[1])
        if lab == 0:
            if has_strong_abuse(text):
                continue  # annotator said non-offensive but contains explicit abuse: ambiguous, drop
            label, method = "NAG", "mapped:non-offensive->NAG"
        else:
            label, method = "OAG", f"mapped:{names[lab]}->OAG"
        rows.append((f"hot_{i:05d}", text, label, "hot", names[lab], method))
    return _frame(rows)


def load_bohra() -> pd.DataFrame:
    df = pd.read_csv(_raw("bohra_hate_speech.tsv"), sep="\t", header=None, quoting=csv.QUOTE_NONE,
                     dtype=str, encoding="utf-8")
    rows = []
    for i, r in enumerate(df.itertuples(index=False)):
        lab = str(r[1]).strip().lower()
        if lab not in ("yes", "no"):
            continue
        if lab == "yes":
            label, method = "OAG", "mapped:hate->OAG"
        else:
            if has_strong_abuse(r[0]):
                continue
            label, method = "NAG", "mapped:normal->NAG"
        rows.append((f"bohra_{i:05d}", r[0], label, "bohra_hate", lab, method))
    return _frame(rows)


def _read_blocks(path: str) -> dict:
    """Swami files: a tweet-id line (long digit string) followed by the
    value line(s); records may or may not be separated by blank lines."""
    out, cur_id, buf = {}, None, []
    with open(path, encoding="utf-8", errors="replace") as f:
        for line in f.read().splitlines():
            s = line.strip()
            if re.fullmatch(r"\d{15,20}", s):
                if cur_id is not None:
                    out[cur_id] = " ".join(buf)
                cur_id, buf = s, []
            elif s and cur_id is not None:
                buf.append(s)
    if cur_id is not None:
        out[cur_id] = " ".join(buf)
    return out


def _sarcasm_label(text: str, sarcastic: bool) -> tuple[str, str] | None:
    if sarcastic:
        if has_strong_abuse(text):
            return "OAG", "mapped:sarcastic+explicit_abuse->OAG"
        return "CAG", "mapped:sarcastic->CAG"
    if has_strong_abuse(text):
        return "OAG", "mapped:non-sarcastic+explicit_abuse->OAG"
    return "NAG", "mapped:non-sarcastic->NAG"


def load_swami() -> pd.DataFrame:
    texts, truth = _read_blocks(_raw("swami_tweets.txt")), _read_blocks(_raw("swami_truth.txt"))
    rows = []
    for tid, text in texts.items():
        t = truth.get(tid, "").strip().upper()
        if t not in ("YES", "NO"):
            continue
        res = _sarcasm_label(text, t == "YES")
        rows.append((f"swami_{tid}", text, res[0], "swami_sarcasm", t, res[1]))
    return _frame(rows)


def load_mananjen() -> pd.DataFrame:
    df = pd.read_csv(_raw("mananjen_human.csv"), encoding="utf-8-sig", dtype=str)
    # The scraped comments store emojis as text placeholders; the ~2% of rows
    # with literal emojis (+ hashtags like #FitnessRocks) read as LLM-written
    # filler, so they are excluded to keep this file real-data only.
    literal_emoji = re.compile("[\U0001F300-\U0001FAFF☀-➿]")
    rows = []
    for i, r in enumerate(df.itertuples(index=False)):
        lab = str(r.human_labelled).strip().lower().replace("_", "-")
        if lab not in ("sarcastic", "non-sarcastic") or literal_emoji.search(str(r.comment)):
            continue
        text = _emojize(str(r.comment))
        res = _sarcasm_label(text, lab == "sarcastic")
        rows.append((f"mananjen_{i:05d}", text, res[0], "mananjen_sarcasm", lab, res[1]))
    return _frame(rows)


# ----------------------------------------------------------------------------
# Batch 2 sources (added in the second round; CAG/OAG-focused)
# ----------------------------------------------------------------------------
def _overt_or_covert(text: str) -> tuple[str, str]:
    """For "aggressive/hateful/bullying" binary labels: explicit abuse or a
    violent threat -> OAG, otherwise the attack is indirect -> CAG."""
    if has_strong_abuse(text):
        return "OAG", "explicit_abuse->OAG"
    return "CAG", "no_explicit_abuse->CAG"


def load_comma() -> pd.DataFrame:
    """ComMA (TRAC organisers): YouTube comments, 2-6 annotators per comment.
    Majority vote; ties (no strict majority) are dropped."""
    import collections
    import zipfile

    votes, texts = collections.defaultdict(list), {}
    with zipfile.ZipFile(_raw("comma.zip")) as z:
        for name in z.namelist():
            if not name.endswith(".csv") or "/train_test_dev/" not in name:
                continue
            raw = z.read(name).decode("utf-8", "replace")
            df = pd.read_csv(io.StringIO(raw), sep="\t", dtype=str, quoting=csv.QUOTE_NONE, on_bad_lines="skip")
            if "Aggression" not in df.columns:
                continue
            for r in df.itertuples(index=False):
                cid, text, agg = r[0], r[1], r[2]
                if agg in ("NAG", "CAG", "OAG") and isinstance(text, str) and not text.startswith("http"):
                    votes[cid].append(agg)
                    texts.setdefault(cid, text)
    rows = []
    for cid, v in votes.items():
        lab, n = collections.Counter(v).most_common(1)[0]
        if n / len(v) <= 0.5:
            continue
        text = texts[cid]
        if looks_bangla_or_meitei(text) or not is_hinglish(text, 2):
            continue
        rows.append((f"comma_{cid}", text, lab, "comma", f"{lab} ({n}/{len(v)} annotators)", "direct:majority_vote"))
    return _frame(rows)


def load_text_aggression() -> pd.DataFrame:
    """Kumar et al. LREC 2018 aggression corpus (precursor of TRAC-1)."""
    names = {"Non Aggressive": "NAG", "Covertly Aggressive": "CAG", "Overtly Aggressive": "OAG"}
    rows = []
    for plat in ("Facebook", "Twitter"):
        df = pd.read_csv(_raw(f"text_aggression_{plat}.csv"), header=None, dtype=str)
        for i, r in enumerate(df.itertuples(index=False)):
            lab = names.get(str(r[2]).strip())
            if lab:
                rows.append((f"kumar2018_{plat.lower()}_{i:05d}", r[1], lab, "kumar2018_aggression", str(r[2]).strip(), "direct"))
    return _frame(rows)


def load_opius() -> pd.DataFrame:
    """Code-mixed tweets with 3-level aggression (0 NAG / 1 CAG / 2 OAG)."""
    rows = []
    for split in ("train", "validation", "test"):
        df = pd.read_csv(_raw(f"opius_{split}.csv"))
        for r in df[df.codemixed == 1].itertuples(index=False):
            if is_hinglish(r.tweet, 2):
                lab = {0: "NAG", 1: "CAG", 2: "OAG"}[int(r.aggression)]
                rows.append((f"opius_{split}_{r.id}", r.tweet, lab, "opius_codemixed_aggression", str(r.aggression), "direct"))
    return _frame(rows)


def load_thar() -> pd.DataFrame:
    """THAR (Sharma et al. 2024): anti-religion hate in YouTube comments.
    Only AntiReligion rows are used: Non-AntiReligion does not mean non-aggressive."""
    df = pd.read_csv(_raw("thar.csv"))
    rows = []
    for r in df[df.SubTask1 == "AntiReligion"].itertuples(index=False):
        text = str(r.Comment)
        lab, method = _overt_or_covert(text)
        target = str(r.SubTask2).strip() if isinstance(r.SubTask2, str) else "?"
        rows.append((f"thar_{r.Identifier}", text, lab, "thar_religion", f"AntiReligion/{target}", f"mapped:AntiReligion+{method}"))
    return _frame(rows)


def _read_xlsx(path: str) -> pd.DataFrame:
    """Minimal .xlsx reader (first sheet) so openpyxl is not a dependency."""
    import xml.etree.ElementTree as ET
    import zipfile

    ns = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
    with zipfile.ZipFile(path) as z:
        shared = []
        if "xl/sharedStrings.xml" in z.namelist():
            for si in ET.fromstring(z.read("xl/sharedStrings.xml")).findall("m:si", ns):
                shared.append("".join(t.text or "" for t in si.iter(f"{{{ns['m']}}}t")))
        sheet = ET.fromstring(z.read("xl/worksheets/sheet1.xml"))
    rows = []
    for row in sheet.iter(f"{{{ns['m']}}}row"):
        vals = {}
        for c in row.findall("m:c", ns):
            col = re.match(r"[A-Z]+", c.get("r")).group(0)
            v = c.find("m:v", ns)
            if c.get("t") == "s" and v is not None:
                vals[col] = shared[int(v.text)]
            elif c.get("t") == "inlineStr":
                vals[col] = "".join(t.text or "" for t in c.iter(f"{{{ns['m']}}}t"))
            else:
                vals[col] = v.text if v is not None else None
        rows.append(vals)
    df = pd.DataFrame(rows)
    df.columns = df.iloc[0]
    return df.iloc[1:].reset_index(drop=True)


def load_bullyexplain() -> pd.DataFrame:
    """BullyExplain (Maity et al., EMNLP 2023): Hinglish cyberbullying tweets.
    Only Bully rows are used (Non_bully is not reliably non-aggressive)."""
    df = _read_xlsx(_raw("bullyexplain.xlsx"))
    text_col = next(c for c in df.columns if str(c).strip().lower() in ("tweet", "text", "tweets"))
    lab_col = next(c for c in df.columns if "bully" in str(c).lower())
    rows = []
    for i, r in df.iterrows():
        text, lab = r[text_col], str(r[lab_col]).strip()
        if lab.lower().replace("-", "_") != "bully" or not isinstance(text, str):
            continue
        if looks_bangla_or_meitei(text):
            continue
        lab3, method = _overt_or_covert(text)
        rows.append((f"bullyexplain_{i:05d}", text, lab3, "bullyexplain", "Bully", f"mapped:Bully+{method}"))
    return _frame(rows)


BATCHES = {
    # Order = priority when the same text appears in several sources
    # (directly-annotated 3-class data first).
    1: {"out": "hinglish_external", "loaders": [load_trac2, load_trac1, load_hot, load_bohra, load_mananjen, load_swami]},
    # Batch 2 was requested as CAG/OAG-focused, Hinglish-script data: its NAG
    # rows and pure-Devanagari rows are left out (pass --keep-nag to keep NAG).
    2: {"out": "hinglish_external_2", "loaders": [load_comma, load_text_aggression, load_opius, load_thar, load_bullyexplain],
        "labels": ("CAG", "OAG"), "scripts": ("roman", "mixed")},
}


def _keys_of(files) -> set:
    keys = set()
    for f in files:
        p = os.path.join(OUT_DIR, f)
        if os.path.exists(p):
            keys |= set(pd.read_csv(p, header=None, names=["id", "text", "label"]).text.map(norm_key))
    return keys


def build(batch: int = 1, offline: bool = False, min_words: int = 3, keep_nag: bool = False) -> pd.DataFrame:
    download(offline)
    cfg = BATCHES[batch]
    df = pd.concat([f() for f in cfg["loaders"]], ignore_index=True)
    print(f"[build {batch}] loaded per source:", df.source.value_counts().to_dict())

    df["text"] = df["text"].map(clean)
    df = df[df.text.map(word_count) >= min_words]
    # Every source is Hindi-English by construction or already filtered more
    # strictly; here we only drop the rows that are plainly English-only.
    df = df[df.text.map(lambda t: is_hinglish(t, min_hindi_words=1))]
    if batch > 1:
        df = df[~df.text.map(looks_machine_transliterated) & ~df.text.map(looks_bangla_or_meitei)]
    if "scripts" in cfg:
        df = df[df.text.map(script_of).isin(cfg["scripts"])]
    if "labels" in cfg and not keep_nag:
        df = df[df.label.isin(cfg["labels"])]

    # Never duplicate TRAC-1, earlier batches, the synthetic set, or the probes.
    prior = ["agr_hi_train.csv", "agr_hi_dev.csv"]
    prior += [BATCHES[b]["out"] + ".csv" for b in BATCHES if b < batch]
    if batch > 1:
        prior += ["hinglish_synthetic.csv"]
    seen = _keys_of(prior)
    for f in ("data/fairness/fairness_cases.csv", "data/robustness/robustness_cases.csv"):
        p = os.path.join(ROOT, f)
        if os.path.exists(p):
            seen |= {norm_key(t) for t in pd.read_csv(p).select_dtypes("object").stack()}

    df["key"] = df.text.map(norm_key)
    before = len(df)
    df = df[~df.key.isin(seen)]
    print(f"[build {batch}] dropped {before - len(df)} rows already present in {', '.join(prior)} or probe sets")
    # Same text with conflicting labels inside the new data -> drop all copies.
    conflict = df.groupby("key").label.nunique()
    df = df[~df.key.isin(conflict[conflict > 1].index)]
    df = df.drop_duplicates("key").drop(columns="key").reset_index(drop=True)

    df["script"] = df.text.map(script_of)
    df["license"] = df.source.map(LICENSES)
    return df


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--offline", action="store_true", help="use cached files in data/external/raw only")
    ap.add_argument("--batch", type=int, choices=sorted(BATCHES), action="append",
                    help="batch(es) to build (default: all, in order)")
    ap.add_argument("--keep-nag", action="store_true", help="also keep NAG rows in CAG/OAG-focused batches")
    args = ap.parse_args()
    sys.stdout.reconfigure(encoding="utf-8")

    os.makedirs(OUT_DIR, exist_ok=True)
    for batch in args.batch or sorted(BATCHES):
        df = build(batch=batch, offline=args.offline, keep_nag=args.keep_nag)
        out = BATCHES[batch]["out"]
        df[["id", "text", "label"]].to_csv(os.path.join(OUT_DIR, f"{out}.csv"),
                                           header=False, index=False, encoding="utf-8")
        df[["id", "source", "original_label", "label_method", "script", "license"]].to_csv(
            os.path.join(OUT_DIR, f"{out}_metadata.csv"), index=False, encoding="utf-8")

        print(f"\n[build {batch}] wrote {len(df)} rows -> Datasets/{out}.csv")
        print(df.groupby(["source", "label"]).size().unstack(fill_value=0).to_string())
        print("label totals:", df.label.value_counts().to_dict())
        print("script:", df.script.value_counts().to_dict(), "\n")


if __name__ == "__main__":
    main()
