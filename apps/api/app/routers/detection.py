"""/api/v1/detection: single and batch analysis, engine catalogue."""

from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.core import ratelimit
from app.core.config import get_settings
from app.core.errors import ApiError
from app.db.models import User
from app.db.session import get_db
from app.deps import current_user
from app.engines.base import EngineError
from app.engines.native import UNAVAILABLE
from app.engines.registry import effective_engine, list_engines
from app.schemas.detection import (
    AnalyzeRequest, BatchAnalyzeRequest, BatchAnalyzeResponse, DetectionResult, EngineInfoOut,
)
from app.services import detection as svc

router = APIRouter(prefix="/api/v1/detection", tags=["detection"])


def _engine_error(exc: EngineError) -> ApiError:
    headers = {"Retry-After": str(exc.retry_after)} if exc.retry_after else None
    return ApiError(exc.status, exc.code, exc.message, headers=headers)


@router.get("/engines", response_model=list[EngineInfoOut])
def engines(_: User = Depends(current_user)):
    return [EngineInfoOut(**e.__dict__) for e in list_engines()]


@router.post("/analyze", response_model=DetectionResult)
def analyze(body: AnalyzeRequest, user: User = Depends(current_user), db: Session = Depends(get_db)):
    ratelimit.enforce("detect", user.id, get_settings().rate_limit_detect_per_min)
    try:
        results, _, _ = svc.analyze(db, user, [("0", body.text)], body.engine or effective_engine(user), body.source)
    except EngineError as exc:
        raise _engine_error(exc) from exc
    data = results[0].model_dump(exclude={"id"})
    return DetectionResult(**data)


@router.post("/analyze/batch", response_model=BatchAnalyzeResponse)
def analyze_batch(body: BatchAnalyzeRequest, user: User = Depends(current_user), db: Session = Depends(get_db)):
    # Cost = number of segments, so batching does not bypass the limit.
    ratelimit.enforce("detect", user.id, get_settings().rate_limit_detect_per_min * 10, cost=len(body.items))
    engine = body.engine or effective_engine(user)
    items = [(i.id, i.text) for i in body.items]
    try:
        try:
            results, model, ms = svc.analyze(db, user, items, engine, body.source, body.session_id)
        except EngineError as exc:
            # The user's own choice (not an explicit request) is unreachable right now:
            # protect with Claude instead of failing the page.
            if body.engine or engine == "claude" or exc.code not in UNAVAILABLE:
                raise
            engine = "claude"
            results, model, ms = svc.analyze(db, user, items, engine, body.source, body.session_id)
    except EngineError as exc:
        raise _engine_error(exc) from exc
    return BatchAnalyzeResponse(engine=engine, model=model, results=results, processing_time_ms=ms)
