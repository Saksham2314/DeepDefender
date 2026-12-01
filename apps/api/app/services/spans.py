"""Span validation: map engine quotes onto the ORIGINAL input.

Offsets are Unicode code points (Python str indices). A span is kept only
if its quoted text really occurs in the input; nothing is invented or
widened, and an unlocatable span is dropped rather than replaced by the
whole sentence.
"""

from __future__ import annotations

import re

from app.engines.base import RawSpan
from app.schemas.detection import DetectedSpan


def _clamp01(x: float) -> float:
    try:
        return round(min(1.0, max(0.0, float(x))), 3)
    except (TypeError, ValueError):
        return 0.0


def _locate(text: str, quote: str, occurrence: int) -> tuple[int, int] | None:
    quote = quote.strip()
    if not quote or occurrence < 1:
        return None
    for flags in (0, re.IGNORECASE):  # exact first, then case-insensitive
        matches = list(re.finditer(re.escape(quote), text, flags))
        if len(matches) >= occurrence:
            m = matches[occurrence - 1]
            return m.start(), m.end()
        if matches:
            return None  # quote exists but occurrence is wrong: ambiguous, drop
    return None


def resolve_spans(text: str, raw: list[RawSpan]) -> list[DetectedSpan]:
    found: list[DetectedSpan] = []
    for sp in raw:
        if sp.start is not None and sp.end is not None:
            pos = (sp.start, sp.end) if 0 <= sp.start < sp.end <= len(text) else None
        else:
            pos = _locate(text, sp.quote or "", sp.occurrence)
        if pos is None:
            continue
        s, e = pos
        found.append(DetectedSpan(start=s, end=e, text=text[s:e], category=sp.category, confidence=_clamp01(sp.confidence)))

    # Merge overlapping spans (keep the higher-confidence category).
    found.sort(key=lambda d: (d.start, -d.end))
    merged: list[DetectedSpan] = []
    for d in found:
        if merged and d.start < merged[-1].end:
            last = merged[-1]
            end = max(last.end, d.end)
            best = last if last.confidence >= d.confidence else d
            merged[-1] = DetectedSpan(start=last.start, end=end, text=text[last.start:end],
                                      category=best.category, confidence=max(last.confidence, d.confidence))
        else:
            merged.append(d)
    return merged


clamp01 = _clamp01
