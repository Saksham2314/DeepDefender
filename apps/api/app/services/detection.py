"""Detection orchestration: validate -> cache -> engine -> spans -> record."""

from __future__ import annotations

import hashlib
import time
import uuid
from dataclasses import asdict

from sqlalchemy.orm import Session

from app.core.cache import cache_get_json, cache_set_json
from app.core.config import get_settings
from app.core.errors import ApiError
from app.db.models import DetectionEvent, User
from app.engines.base import EngineItem, RawSpan, RawVerdict
from app.engines.registry import get_engine
from app.schemas.detection import DEFAULT_ACTION, BatchItemResult
from app.services.activity import daily_row, get_user_session
from app.schemas.detection import DetectedSpan
from app.services.lexicon import lexicon_matches
from app.services.spans import clamp01, resolve_spans

# Bump when the moderation prompt/policy changes so cached verdicts expire.
POLICY_VERSION = "2026-12-02.3"


def _cache_key(engine_id: str, model: str | None, text: str) -> str:
    h = hashlib.sha256(f"{engine_id}|{model}|{POLICY_VERSION}|{text}".encode("utf-8")).hexdigest()
    return f"det:{h}"


def _validate(items: list[tuple[str, str]]) -> None:
    s = get_settings()
    if len(items) > s.max_batch_items:
        raise ApiError(422, "batch_too_large", f"At most {s.max_batch_items} segments per request.")
    ids = [i for i, _ in items]
    if len(set(ids)) != len(ids):
        raise ApiError(422, "duplicate_ids", "Segment ids must be unique.")
    total = 0
    for _, text in items:
        if not text.strip():
            raise ApiError(422, "empty_text", "Segments must contain text.")
        if len(text) > s.max_text_chars:
            raise ApiError(422, "text_too_long", f"Each segment may have at most {s.max_text_chars} characters.")
        total += len(text)
    if total > s.max_batch_chars:
        raise ApiError(422, "batch_too_large", f"A request may contain at most {s.max_batch_chars} characters.")


def analyze(
    db: Session,
    user: User,
    items: list[tuple[str, str]],
    engine_id: str = "claude",
    source: str = "lab",
    session_id: str | None = None,
) -> tuple[list[BatchItemResult], str | None, int]:
    """Classify segments. Returns (results, model, total_ms)."""
    _validate(items)
    session = get_user_session(db, user.id, session_id) if session_id else None
    engine = get_engine(engine_id)
    info = engine.info()
    ttl = get_settings().detection_cache_ttl_s

    started = time.perf_counter()
    verdicts: dict[str, RawVerdict] = {}
    misses: list[EngineItem] = []
    for item_id, text in items:
        cached = cache_get_json(_cache_key(engine.id, info.model, text)) if ttl > 0 else None
        if cached:
            cached["spans"] = [RawSpan(**sp) for sp in cached["spans"]]
            verdicts[item_id] = RawVerdict(**{**cached, "id": item_id})
        else:
            misses.append(EngineItem(id=item_id, text=text))

    if misses:
        for v in engine.analyze(misses):
            verdicts[v.id] = v
            if ttl > 0:
                text = next(t for i, t in items if i == v.id)
                cache_set_json(_cache_key(engine.id, info.model, text), asdict(v), ttl)
    total_ms = int((time.perf_counter() - started) * 1000)

    results: list[BatchItemResult] = []
    for item_id, text in items:
        v = verdicts[item_id]
        # NAG keeps only plain swear words (the extension may black those out
        # when the user asks for it); everything else about it stays harmless.
        raw = v.spans if v.classification != "NAG" else [sp for sp in v.spans if sp.category == "profanity"]
        spans = _with_lexicon(text, resolve_spans(text, raw))
        results.append(BatchItemResult(
            id=item_id,
            request_id=str(uuid.uuid4()),
            engine=engine.id,
            model=info.model,
            classification=v.classification,
            confidence=clamp01(v.confidence),
            reasoning_category=v.reasoning_category,
            rationale=v.rationale.strip()[:400],
            detected_spans=spans,
            recommended_action=DEFAULT_ACTION[v.classification],
            processing_time_ms=total_ms,
        ))

    _record(db, user, results, items, source, session, info.model)
    return results, info.model, total_ms


def _with_lexicon(text: str, spans: list[DetectedSpan]) -> list[DetectedSpan]:
    """Add unambiguous swear words the model did not mark (never changes the class)."""
    extra = [
        DetectedSpan(start=s, end=e, text=text[s:e], category="profanity", confidence=0.99)
        for s, e in lexicon_matches(text)
        if not any(s < sp.end and sp.start < e for sp in spans)
    ]
    return sorted(spans + extra, key=lambda sp: sp.start) if extra else spans


def _record(db, user, results, items, source, session, model) -> None:
    store_history = user.settings.store_history if user.settings else True
    lengths = dict(items)
    counts = {"NAG": 0, "CAG": 0, "OAG": 0}
    for r in results:
        counts[r.classification] += 1
        if store_history:
            db.add(DetectionEvent(
                user_id=user.id, session_id=session.id if session else None,
                website_id=session.website_id if session else None, request_id=r.request_id,
                engine=r.engine, model=model, source=source, classification=r.classification,
                confidence=r.confidence, reasoning_category=r.reasoning_category,
                span_count=len(r.detected_spans), text_length=len(lengths[r.id]),
                processing_time_ms=r.processing_time_ms,
            ))
    if session is not None:
        session.nag_count += counts["NAG"]
        session.cag_count += counts["CAG"]
        session.oag_count += counts["OAG"]
        if source == "extension_ocr":
            session.ocr_used = True
        day = daily_row(db, user.id, session.website_id)
        day.nag_count += counts["NAG"]
        day.cag_count += counts["CAG"]
        day.oag_count += counts["OAG"]
    db.commit()
