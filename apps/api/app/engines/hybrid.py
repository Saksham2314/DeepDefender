"""Hybrid Intelligence: Claude and the CDD native ensemble vote on every segment.

Both engines run in parallel. Claude's verdict becomes a distribution (its
confidence on its class, the rest split evenly over the other two) and is
blended with the ensemble's probabilities:

    p = w * p_claude + (1 - w) * p_ensemble        (w = HYBRID_CLAUDE_WEIGHT)

The class is the arg-max of p. Word spans come from Claude (the ensemble
classifies whole segments); the detection service then validates them and,
for a NAG result, keeps only plain swear words as usual.

If one engine fails, the other's verdict is used on its own and the rationale
says so; only if both fail is the request an error.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor

from app.core.config import get_settings
from app.engines.base import EngineError, EngineInfo, EngineItem, RawVerdict
from app.engines.native import MODEL_NAME as NATIVE_MODEL
from app.engines.native import describe

CLASSES = ("NAG", "CAG", "OAG")
_pool = ThreadPoolExecutor(max_workers=8, thread_name_prefix="hybrid")


def claude_distribution(classification: str, confidence: float) -> dict[str, float]:
    c = min(1.0, max(0.0, confidence))
    rest = (1.0 - c) / 2
    return {k: (c if k == classification else rest) for k in CLASSES}


def blend(claude: RawVerdict, native: dict, w: float) -> tuple[str, float, dict[str, float]]:
    pc = claude_distribution(claude.classification, claude.confidence)
    pn = native["probabilities"]
    p = {k: w * pc[k] + (1 - w) * float(pn[k]) for k in CLASSES}
    best = max(CLASSES, key=lambda k: p[k])
    return best, p[best], p


class HybridEngine:
    id = "hybrid"

    def __init__(self, claude, native):
        self._claude, self._native = claude, native

    def info(self) -> EngineInfo:
        c, n = self._claude.info(), self._native.info()
        if c.status == "active" and n.status == "active":
            status = "active"
        elif c.status == "active" and n.status == "offline":
            status = "offline"
        else:
            status = "unconfigured"
        return EngineInfo(
            id="hybrid",
            name="Hybrid Intelligence",
            status=status,
            description="Claude and the CDD native ensemble both vote on every segment; Claude marks the exact words.",
            model=f"{c.model} + {NATIVE_MODEL}",
        )

    def analyze(self, items: list[EngineItem]) -> list[RawVerdict]:
        if not items:
            return []
        w = get_settings().hybrid_claude_weight
        fc = _pool.submit(self._claude.analyze, items)
        fn = _pool.submit(self._native.probabilities, items)
        claude, native, errors = None, None, []
        try:
            claude = {v.id: v for v in fc.result()}
        except EngineError as exc:
            errors.append(exc)
        try:
            native = fn.result()
        except EngineError as exc:
            errors.append(exc)
        if claude is None and native is None:
            raise errors[0]

        out: list[RawVerdict] = []
        for i, it in enumerate(items):
            if native is None:  # ensemble unavailable: Claude alone
                v = claude[it.id]
                out.append(RawVerdict(it.id, v.classification, v.confidence, v.reasoning_category,
                                      f"[Hybrid: native ensemble unavailable, Claude only.] {v.rationale}", v.spans))
                continue
            n = native[i]
            if claude is None:  # Claude unavailable: ensemble alone
                out.append(RawVerdict(it.id, n["classification"], float(n["confidence"]), "native_ensemble",
                                      f"[Hybrid: Claude unavailable, ensemble only.] {describe(n)}", []))
                continue
            c = claude[it.id]
            cls, conf, _ = blend(c, n, w)
            note = (f"Claude {c.classification} {c.confidence:.2f}; ensemble {n['classification']} "
                    f"{float(n['confidence']):.2f}; combined {cls} {conf:.2f}.")
            out.append(RawVerdict(it.id, cls, conf, c.reasoning_category if cls == c.classification else "hybrid_vote",
                                  f"[{note}] {c.rationale}", c.spans))
        return out
