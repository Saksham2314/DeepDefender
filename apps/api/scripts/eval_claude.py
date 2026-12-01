"""Evaluate Claude Intelligence against human-labelled Hinglish data.

Uses the held-out TRAC-1 test split (data/splits/test.csv, never used for
training) by default. This spends real Anthropic credits: it refuses to run
without --yes and prints the number of API calls first.

    cd apps/api
    .venv/Scripts/python scripts/eval_claude.py --per-class 50 --yes

Writes results/claude_eval.json at the repo root.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
REPO = Path(__file__).resolve().parents[3]

import pandas as pd  # noqa: E402

from app.core.config import get_settings  # noqa: E402
from app.engines.base import EngineItem  # noqa: E402
from app.engines.claude import ClaudeEngine  # noqa: E402

CLASSES = ["NAG", "CAG", "OAG"]


def metrics(y_true: list[str], y_pred: list[str]) -> dict:
    out = {"per_class": {}, "confusion": {t: {p: 0 for p in CLASSES} for t in CLASSES}}
    for t, p in zip(y_true, y_pred):
        out["confusion"][t][p] += 1
    f1s = []
    for c in CLASSES:
        tp = out["confusion"][c][c]
        fp = sum(out["confusion"][t][c] for t in CLASSES if t != c)
        fn = sum(out["confusion"][c][p] for p in CLASSES if p != c)
        prec = tp / (tp + fp) if tp + fp else 0.0
        rec = tp / (tp + fn) if tp + fn else 0.0
        f1 = 2 * prec * rec / (prec + rec) if prec + rec else 0.0
        f1s.append(f1)
        out["per_class"][c] = {"precision": round(prec, 3), "recall": round(rec, 3), "f1": round(f1, 3), "support": tp + fn}
    out["accuracy"] = round(sum(t == p for t, p in zip(y_true, y_pred)) / len(y_true), 3)
    out["macro_f1"] = round(sum(f1s) / len(f1s), 3)
    return out


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data", default=str(REPO / "data/splits/test.csv"))
    ap.add_argument("--per-class", type=int, default=50)
    ap.add_argument("--batch", type=int, default=15)
    ap.add_argument("--seed", type=int, default=7)
    ap.add_argument("--yes", action="store_true", help="confirm spending Anthropic credits")
    args = ap.parse_args()
    sys.stdout.reconfigure(encoding="utf-8")

    df = pd.read_csv(args.data)
    text_col = "original_text" if "original_text" in df.columns else "text"
    df = df[df[text_col].astype(str).str.len().between(3, 1500)]
    sample = (df.groupby("label", group_keys=False)
                .apply(lambda g: g.sample(min(len(g), args.per_class), random_state=args.seed))
                .sample(frac=1, random_state=args.seed).reset_index(drop=True))
    calls = -(-len(sample) // args.batch)
    s = get_settings()
    print(f"{len(sample)} items ({dict(Counter(sample.label))}), {calls} API calls to {s.anthropic_model} (effort {s.anthropic_effort}).")
    if not args.yes:
        print("Dry run. Re-run with --yes to call the API.")
        return

    engine = ClaudeEngine()
    preds, errors, t0 = {}, [], time.time()
    for i in range(0, len(sample), args.batch):
        chunk = sample.iloc[i:i + args.batch]
        items = [EngineItem(id=str(idx), text=str(r[text_col])) for idx, r in chunk.iterrows()]
        try:
            for v in engine.analyze(items):
                preds[v.id] = v
        except Exception as exc:  # noqa: BLE001 - record and continue
            errors.append({"batch": i // args.batch, "error": str(exc)})
        print(f"  batch {i // args.batch + 1}/{calls} done")
    elapsed = time.time() - t0

    rows = [(r.label, preds[str(idx)].classification) for idx, r in sample.iterrows() if str(idx) in preds]
    m = metrics([t for t, _ in rows], [p for _, p in rows])
    # Errors that matter most for CDD's "don't silence" principle:
    m["nag_concealed_as_oag"] = m["confusion"]["NAG"]["OAG"]
    m["oag_left_untouched_as_nag"] = m["confusion"]["OAG"]["NAG"]
    report = {
        "created_at": datetime.now(timezone.utc).isoformat(),
        "model": s.anthropic_model, "effort": s.anthropic_effort, "data": Path(args.data).name,
        "evaluated": len(rows), "requested": len(sample), "errors": errors,
        "seconds": round(elapsed, 1), **m,
        "examples": [
            {"label": r.label, "pred": preds[str(idx)].classification, "text": str(r[text_col])[:160],
             "rationale": preds[str(idx)].rationale}
            for idx, r in sample.iterrows() if str(idx) in preds and preds[str(idx)].classification != r.label
        ][:25],
    }
    out = REPO / "results/claude_eval.json"
    out.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({k: report[k] for k in ("evaluated", "accuracy", "macro_f1", "per_class", "confusion", "seconds")}, indent=1))
    print(f"wrote {out}")


if __name__ == "__main__":
    main()
