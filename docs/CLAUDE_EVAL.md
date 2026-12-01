# Claude Intelligence: first evaluation

Run: `npm run eval:claude -- --per-class 50 --yes` (spends Anthropic credits; dry run without `--yes`).
Raw output: `results/claude_eval.json`.

**Setup:** `claude-opus-5-5`, effort `low`, CDD moderation policy (`apps/api/app/engines/claude.py`).
150 items, 50 per class, stratified from the held-out TRAC-1 test split (`data/splits/test.csv`),
10 batched calls, 122 s total (about 2 s per single request in the Lab).

| | Precision | Recall | F1 |
|---|---:|---:|---:|
| NAG | 0.603 | 0.820 | 0.695 |
| CAG | 0.521 | 0.500 | 0.510 |
| OAG | 0.853 | 0.580 | 0.690 |
| **Accuracy** | | | **0.633** |
| **Macro-F1** | | | **0.632** |

Confusion (rows = TRAC label, columns = Claude):

| | NAG | CAG | OAG |
|---|---:|---:|---:|
| NAG | 41 | 9 | **0** |
| CAG | 20 | 25 | 5 |
| OAG | 7 | 14 | 29 |

For reference, the native stacking ensemble (`results/stacking/ensemble_test_metrics.json`) scored
macro-F1 0.652 on the full 1,448-item test set. Different sample sizes: indicative only.

## Reading the numbers

* **No ordinary comment was concealed** (NAG→OAG = 0/50), and OAG precision is 0.85: when CDD
  blacks something out, it is almost always abuse. That is the property the product promises.
* Most disagreement is **definitional**. TRAC annotates *aggression*, so it labels harsh political
  criticism, demands for EVM audits, or complaints about MPs as CAG/OAG. CDD's policy deliberately
  keeps criticism and disagreement as NAG ("protect the user, not silence the internet").
  Examples: "So rahe hai apke sare MP…" (TRAC: OAG → CDD: NAG), "bihar ke EVM ki janch bhi honi
  chahiye" (TRAC: CAG → CDD: NAG).
* Genuine misses exist, e.g. a violent call ("atankiyon ko dauda dauda kar maro") rated CAG
  rather than OAG. Recall on overt abuse (0.58) is the number to improve.

## Next steps

* Build a small CDD-labelled set (under the product policy, not TRAC's) of a few hundred items; TRAC
  alone cannot tell policy disagreement from model error.
* Re-run at `ANTHROPIC_EFFORT=medium` and compare cost against accuracy on that set.
* Prompt iterations should be measured with this script before and after.
