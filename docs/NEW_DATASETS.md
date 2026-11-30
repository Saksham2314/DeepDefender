# Additional Hinglish datasets (external + synthetic)

> **Content warning.** These files contain profanity, slurs and identity-based
> hate (religion, caste, region, race/colour, gender, sexuality, disability).
> They exist only to train and evaluate an aggression *detector*.

Four new labelled datasets were added next to TRAC-1 in `Datasets/` (and
copied into `data/raw/`), in two rounds. All use exactly the same format as
`agr_hi_train.csv`: **no header**, columns `id,text,label`, label one of
`NAG` / `CAG` / `OAG`.

| File | Round | Rows | NAG | CAG | OAG | What it is |
|---|:-:|---:|---:|---:|---:|---|
| `hinglish_external.csv` | 1 | 25,518 | 13,504 | 5,395 | 6,619 | Real, human-annotated Hinglish from 7 public research corpora |
| `hinglish_synthetic.csv` | 1 | 14,000 | 2,000 | 7,000 | 5,000 | Artificially generated Hinglish (template grammar + noise) |
| `hinglish_external_2.csv` | 2 | 17,757 | 0 | 7,627 | 10,130 | Real CAG/OAG Hinglish from 5 more corpora (ComMA, THAR, BullyExplain, ...) |
| `hinglish_synthetic_2.csv` | 2 | 4,000 | 0 | 3,000 | 1,000 | Artificial CAG/OAG from 60 new templates (+ the round-1 ones) |
| **Total new** | | **61,275** | 15,504 | 23,022 | 22,749 | 43,275 real + 18,000 synthetic |

Combined with the deduplicated TRAC-1 pool (14,472), the project now has
**75,747** rows: NAG 23.9% / CAG 38.2% / OAG 37.9%. Round 2 was requested as
CAG/OAG-focused, so it contains no NAG.

Side files (with headers) record provenance per row:

* `hinglish_external*_metadata.csv` has `id, source, original_label, label_method, script, license`.
* `hinglish_synthetic*_metadata.csv` has `id, label, subtype, template_id`.

All builds are reproducible (synthetic round 1 was re-checked byte-for-byte after the round-2 changes):

```bash
python scripts/datasets/build_external_dataset.py              # both rounds; downloads to data/external/raw/ (git-ignored)
python scripts/datasets/build_external_dataset.py --offline --batch 2
python scripts/datasets/build_external_dataset.py --batch 2 --keep-nag   # also keep round-2 NAG (~4k ComMA/Kumar/opius rows)
python scripts/datasets/generate_synthetic_dataset.py --batch 1          # 14k, seed 42
python scripts/datasets/generate_synthetic_dataset.py --batch 2          # 4k CAG/OAG, seed 4242 (20k cap across batches)
```

None of these files is wired into training yet. To use them, uncomment the
entries in `configs/config.yaml` → `data.raw_files`, then re-run
`python -m src.dataset --prepare`.

> Round 2 widened the explicit-abuse lexicon (`kuttiya`, `phudda`, `dalle`,
> English profanity, violent-threat phrases such as "marjao" or "goli maar").
> Rebuilding round 1 with it changed which ambiguous rows are dropped or relabelled;
> `hinglish_external.csv` went from 25,480 to 25,518 rows.

---

## 1. External (real) data: sources

All sources are public research releases of social-media text
(YouTube, Facebook, Twitter). Nothing was scraped live.

| `source` | Rows kept | Origin | Platform | Original labels → mapping | Licence |
|---|---:|---|---|---|---|
| `trac2_hin` | 5,596 | **TRAC-2 (2020) Hindi** shared task, Bhattacharya et al. Train + dev + test, with the official gold test labels (`trac2_hin_gold_a.csv`). Fetched from the copy of the official release in GitHub `ShafakatArnob/Bengali-Misogyny-Identification-Deep-Learning-LIME/trac2-dataset` | **YouTube comments** | OAG/CAG/NAG → **unchanged** | CC-BY-NC-SA 4.0 |
| `trac1_hin_gold` | 2,051 | **TRAC-1 (2018) Hindi official gold test sets** (Facebook + Twitter), which were missing from this workspace. From HF `HuggMachas/aggression-dataset` (its Hindi train/dev rows were checked: 100% identical to our local TRAC-1 files, 15,001/15,001 ids and labels) | Facebook, Twitter | OAG/CAG/NAG → **unchanged** | TRAC-1 research release |
| `trac1_en_hinglish` | 418 | TRAC-1 **English** train/dev/gold, keeping only rows with ≥ 3 distinct romanized-Hindi words (the "English" half contains many Hinglish comments) | Facebook, Twitter | OAG/CAG/NAG → **unchanged** | TRAC-1 research release |
| `hot` | 1,936 | **HOT, Hinglish Offensive Tweets**, Mathur et al., ALW2 @ EMNLP 2018 (GitHub `ramitsawhney27/OffensiveHinglishTweetClassification`) | Twitter | abusive, hate-inducing → **OAG**; non-offensive → **NAG** | research use (authors' README) |
| `bohra_hate` | 4,273 | **Hindi-English code-mixed hate speech**, Bohra et al., 2018 (text copy in GitHub `LCS2-IIITD/Hinglish_offense_detection-Neurocomputing2021`) | Twitter | hate (`yes`) → **OAG**; normal (`no`) → **NAG** | GPL-3.0 |
| `mananjen_sarcasm` | 6,262 | **Hinglish Sarcasm Detection Dataset**, Jain & Nagulapalli 2025, UIC (GitHub `mananjen/hinglish_sarcasm_dataset`). **Human-labelled subset only**; the GPT-labelled file is not used | social-media comments | sarcastic → **CAG**; non-sarcastic → **NAG** | none stated; cite repo |
| `swami_sarcasm` | 4,982 | **English-Hindi code-mixed sarcasm corpus**, Swami et al., 2018 (GitHub `sahilswami96/SarcasmDetection_CodeMixed`) | Twitter | sarcastic (`YES`) → **CAG**; `NO` → **NAG** | GPL-3.0 |

### Mapping rules (`label_method` column)

* `direct`: the source already uses TRAC's OAG/CAG/NAG labels.
* For binary or sarcasm sources, an explicit-abuse lexicon
  (`scripts/datasets/hinglish_lexicon.py`, seeded from HOT's Hinglish
  profanity list) resolves conflicts:
  * a sarcastic text **with** explicit slurs/profanity → **OAG** (overt aggression wins);
  * a "non-offensive / normal / non-sarcastic" text **with** explicit abuse is
    **dropped** for HOT/Bohra, where the annotator decision is ambiguous, and
    **OAG** for the sarcasm corpora, where "non-sarcastic" says nothing about aggression.

### Cleaning and filtering

1. Removed `RT @user:` prefixes and URLs (including `pic.twitter.com`). Every
   `@handle` became `@user` for privacy. HOT's literal byte escapes were
   decoded. Mananjen's emoji placeholders (`face_with_tears_of_joy`) were
   turned back into emoji.
2. Kept rows with ≥ 3 word tokens that are Hinglish: Devanagari present, or at
   least one unambiguous romanized-Hindi word. Plainly English-only rows were dropped.
3. Dropped the ~2% of mananjen "human-labelled" rows with literal emojis and
   hashtags (e.g. `#FitnessRocks`). They read as LLM-written filler, not real comments.
4. Deduplicated on a normalised key (lowercase, mentions and punctuation
   stripped), internally and **against TRAC-1 train/dev and the
   fairness/robustness probe sets**. Texts with conflicting labels across
   sources were dropped entirely.

### Known caveats

* **Mapped labels are noisier than direct ones.** Only 8,065 of the 25,518 rows are `direct`; the rest are mapped. The binary→3-class mapping
  is the weakest link. Bohra's "normal" class contains some sharply worded
  political criticism that a TRAC annotator might call CAG, and non-sarcastic
  rows are not guaranteed to be non-aggressive. Use `label_method` to
  down-weight or exclude mapped rows (e.g. train on `direct` only as an ablation).
* **TRAC-1 gold is the official TRAC-1 benchmark test set.** If you ever want
  numbers comparable to the TRAC-1 shared task, hold out `trac1_*_gold` rows
  instead of training on them.
* Licences differ per source (several are non-commercial or research-only). Keep the
  per-row `license` column with the data and cite the original papers.
* 668 rows are pure Devanagari (from the Hindi TRAC corpora), the same as the
  existing TRAC-1 data. Filter with `script != "devanagari"` if needed.

### Sources considered but not used

| Source | Why not |
|---|---|
| Live YouTube comments (YouTube Data API / scraping) | No API key is configured. More importantly, scraped comments arrive **unlabelled**, and labelling 10k+ comments by heuristic or by our own 65%-macro-F1 model would add noise, not signal. TRAC-2 already provides ~6k **expert-annotated YouTube comments** with exactly our labels. |
| HASOC 2019–2021 (`pranjali94/HASOC2020_Roman`, `nikitadesai/hasoc`) | The HF copies are unlabelled text or mostly Devanagari Hindi |
| Deepanshu (original Bohra) repo, Khandelwal humour corpus, `Karthiktiwari/sarcasm_detection` | Tweet IDs only (no text) |
| `Abhishek4896/hindi-english-code-mixed-tweets-sentiment` | 498 rows but only 30 unique texts |
| Mananjen GPT-labelled file (~22k) | AI labels, not human |
| HINGHATE (IEEE DataPort) | Requires an IEEE account to download |

## 2. Round 2: more real CAG/OAG data

Search covered Hugging Face (about 30 queries: hinglish/hindi × hate, abuse, toxic,
offensive, sarcasm, cyberbullying, hostility, HASOC, MACD, THAR, ...), GitHub
repository and code search (about 40 queries), and the TRAC organisers'
(`kmi-linguistics`) repositories.

| `source` | Rows (CAG / OAG) | Origin | Platform | Original labels → mapping | Licence |
|---|---:|---|---|---|---|
| `comma` | 8,244 (1,254 / 6,990) | **ComMA v0.2**, *Multilingual Gendered and Communal Aggression* (Kumar et al., LREC 2022 / LRE 2023), the TRAC organisers' dataset (GitHub `kmi-linguistics/ComMA`). Comments carry 2-6 annotators each; we take the **strict majority vote** (ties dropped) and keep only Hindi/Hinglish rows, filtering out the Bangla and Meitei parts | **YouTube comments** | OAG/CAG/NAG → **unchanged** (majority) | CC-BY-NC-SA 4.0 |
| `thar_religion` | 4,332 (4,107 / 225) | **THAR**, *Targeted Hate Speech Against Religion* (Sharma, Singh & Singh, ACM TALLIP 2024), HF `Aakash941/THAR-Dataset`. Only `AntiReligion` rows (targets: Islam, Hinduism, Christianity) | **YouTube comments** | AntiReligion + explicit slur/threat → **OAG**, otherwise → **CAG** | CC-BY-4.0 |
| `bullyexplain` | 3,182 (1,048 / 2,134) | **BullyExplain** (Maity et al., *GenEx*, EMNLP 2023), original author release `MaityKrishanu/GenEx_Cybebullying/BullyExplain.xlsx`. Only `Bully` rows | Twitter | Bully + explicit slur/threat → **OAG**, otherwise → **CAG** | research use, cite paper |
| `kumar2018_aggression` | 1,193 (830 / 363) | **Aggression-annotated corpus of Hindi-English code-mixed data** (Kumar et al., LREC 2018), the precursor of TRAC-1 (`kmi-linguistics/text-aggression`). Of its 13,090 rows most overlap TRAC-1, are NAG, or are machine-transliterated; 1,193 new CAG/OAG rows remain | Facebook, Twitter | Overtly/Covertly Aggressive → **OAG/CAG** (direct) | TRAC research release |
| `opius_codemixed_aggression` | 806 (388 / 418) | Code-mixed tweets with 3-level aggression + offensiveness (GitHub `opius005/Aggression-and-Offensive-Language-Detection`), `codemixed == 1` rows only. Label order verified: offensiveness rises 13% → 41% → 79% across 0/1/2 | Twitter | 0/1/2 → NAG/CAG/OAG (direct) | none stated; cite repo |

Round-2-only filters (on top of the round-1 cleaning and dedup):

* only **Roman or mixed script** (pure-Devanagari rows dropped);
* rows that look **machine-transliterated** were dropped ("deza ke ... mem haim",
  "ma~ga", schwa plurals like "logom"), as were **romanized Bangla/Meitei** rows
  (`looks_machine_transliterated`, `looks_bangla_or_meitei` in `hinglish_lexicon.py`);
* **NAG rows** were dropped by request; `--keep-nag` keeps them;
* deduplicated against TRAC-1, all round-1 files (including synthetic) and the probe sets: 3,068 rows removed.

Caveats: 5,155 of the 17,757 rows (THAR, BullyExplain) are mapped OAG-vs-CAG by the
explicit-abuse lexicon, not by an annotator. THAR's "no explicit slur" anti-religion
comments are often generalising hate that a TRAC annotator could also call OAG.
ComMA and TRAC-2 come from the same project, so exact repeats were removed;
near-duplicates may remain.

Considered but not used in round 2:

| Source | Why not |
|---|---|
| PRISM Hinglish (HF `pankajbiswas6/prism-hinglish-hate-speech`) | Its Hinglish part *is* the Bohra et al. data (already in round 1) plus single words from a profanity list |
| Uli (`tattle-made/uli_dataset`) | 75% Devanagari; the Roman part is ~1.2k rows of per-annotator gendered-abuse flags |
| Hindi abuse/hostility sets (`Jayveersinh-Raj/hindi-abuse-detection`, `necrosyth/hindi-social-media-hostility-detection`, HateCheck-Hindi) | Pure Devanagari Hindi, not Hindi-English |
| HASOC 2019-2023 / ICHCL | Requires registration on hasocfire.github.io |
| `samlisaloni6-jpg/...cyberbullying_dataset_25000` | 25,000 rows but only **40 unique sentences** |
| `karan19100/...final_dataset_hinglish.csv` | Actually English Wikipedia toxicity data |
| Hinglish YouTube sentiment sets | Sentiment, not aggression labels |

## 3. Synthetic data, round 2

`generate_synthetic_dataset.py --batch 2` adds **60 new templates** (40 CAG, 20 OAG) with
new slot lexicons. They are drawn 3x more often than the round-1 templates, which stay available:

* new CAG styles: **backhanded compliments**, **fake concern** ("doctor ko dikha lo ek baar,
  dimaag ka"), **mocking comparisons** ("isse achha toh mera 5 saal ka bhatija bana leta"),
  **condescension**, **excuse-sarcasm** ("haar ke bhi jeet gaye, kyunki algorithm ne dabaa diya"),
  plus more mockery, rhetorical questions, veiled threats and dog-whistles;
* new OAG styles: **comment-section abuse** ("unsubscribe kar diya, ... pura"), **body shaming**,
  sexist silencing, and doxxing-style threats ("tera IP address nikaal liya hai");
* new targets (`role2`: LinkedIn guru, crypto bro, star kid, reel star, coaching wale sir, ...) and
  topics (`topic2`: UPSC prep, crypto, Bigg Boss, OTT series, salary hike, ...).

4,000 rows: CAG 3,000 (67% from new templates), OAG 1,000 (45% new). CAG again has
0% explicit slurs, all rows are unique, and none occurs in any other file.
Synthetic total across both rounds is 18,000 (cap 20,000).

## 4. Synthetic data, round 1: how it was made

`scripts/datasets/generate_synthetic_dataset.py` is a deterministic
(seeded) template grammar. It has **70 OAG, 75 CAG and 70 NAG templates**
across sub-types, filled from 54 slot lexicons and ~3.2k distinct word
types. The lexicons cover targets, parties, political slurs, neutral
identity groups, identity slurs, profanity, threats, sarcasm openers,
rhetorical questions, veiled threats, dog-whistles, topics, places, food,
festivals, and cricket. Simple Hinglish grammar is handled automatically,
e.g. oblique case before postpositions ("ye neta" → "is neta ko", "ye media
wale" → "in media walon ne").

Each sentence then gets TRAC-style surface noise:

* spelling variants (`nahi/nhi/nai`, `hai/h/he/hy`, `bahut/bohot/bht`, `chutiya/chutia/ch*tiya`, `mc/bc/bsdk`);
* letter elongation (`bakwaaas`), random ALL-CAPS, fillers (`abe`, `arre yaar`, `bhai`, `oye`);
* end punctuation (`!!1`, `...`) and class-appropriate emoji;
* about 7% of rows with Devanagari words swapped in (`ye नेता ne ... नहीं`), for mixed script.

| Label | Sub-types (count) |
|---|---|
| **OAG** 5,000 | profanity 1,219 · religion 711 · threat 670 · caste 583 · political 501 · gender 465 · region 388 · race/colour 285 · disability 178 |
| **CAG** 7,000 | sarcasm 2,354 · mockery 1,112 · rhetorical questions 868 · covert insults 857 · dog-whistles 668 · veiled threats 571 · passive-aggressive 570 |
| **NAG** 2,000 | praise, greetings, wishes, gratitude, neutral info, questions, requests, polite disagreement, support, daily life, plus **fairness hard negatives**: 444 respectful/neutral mentions of religion, caste, region, gender and disability groups, and 198 harmless uses of trigger words ("mera kutta bahut cute hai", "kya six maara", "killer look") |

Design choices:

* **CAG and NAG never contain explicit slurs** (verified: 0% hit rate on the
  abuse lexicon). OAG contains them in about 40% of rows; the rest are threats,
  expulsion calls and dehumanising statements without dictionary profanity.
* **Identity terms appear in all three classes.** Without that, the model could
  learn "mentions a religion or caste → aggressive" (see `src/fairness.py`).
* Generic roles ("ye neta", "ye anchor", "ye youtuber") are used instead of
  real people's names. No real person is the target of a synthetic insult.
* Every synthetic text is unique and does not occur in TRAC-1, the external
  set, or the fairness/robustness probes.

Limitations: template data is cleaner and more formulaic than real comments.
Treat it as augmentation, not a replacement. It is a good idea to measure
any model **only on real data** (TRAC-1 test split / TRAC-2 rows) and to
ablate with and without `hinglish_synthetic.csv`.

## Citations

* Kumar et al. (2018). *Aggression-annotated Corpus of Hindi-English Code-mixed Data.* LREC. (TRAC-1)
* Bhattacharya et al. (2020). *Developing a Multilingual Annotated Corpus of Misogyny and Aggression.* TRAC-2 @ LREC.
* Mathur, Sawhney, Ayyar, Shah (2018). *Did you offend me? Classification of Offensive Tweets in Hinglish Language.* ALW2 @ EMNLP.
* Bohra et al. (2018). *A Dataset of Hindi-English Code-Mixed Social Media Text for Hate Speech Detection.* PEOPLES @ NAACL.
* Swami et al. (2018). *A Corpus of English-Hindi Code-Mixed Tweets for Sarcasm Detection.* CICLing. arXiv:1805.11869
* Jain & Nagulapalli (2025). *Hinglish Sarcasm Detection Dataset.* github.com/mananjen/hinglish_sarcasm_dataset
* Kumar et al. (2022). *The ComMA Dataset V0.2: Annotating Aggression and Bias in Multilingual Social Media Discourse.* LREC. Kumar et al. (2023), *Language Resources and Evaluation*, doi:10.1007/s10579-023-09696-7
* Sharma, Singh & Singh (2024). *THAR: Targeted Hate Speech Against Religion.* ACM TALLIP, doi:10.1145/3653017
* Maity et al. (2023). *GenEx: A Commonsense-aware Unified Generative Framework for Explainable Cyberbullying Detection.* EMNLP. (BullyExplain)
* Kumar, Reganti, Bhatia & Maheshwari (2018). *Aggression-annotated Corpus of Hindi-English Code-mixed Data.* LREC.
* opius005 (n.d.). *Aggression and Offensive Language Detection in Hindi-English code-mixed data.* github.com/opius005/Aggression-and-Offensive-Language-Detection
