"""/api/v1/protection, /api/v1/history, /api/v1/analytics."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.core.errors import ApiError
from app.db.models import DailyAnalytics, DetectionEvent, ExtensionDevice, ProtectionSession, User, Website
from app.db.session import get_db
from app.deps import current_user
from app.engines.registry import effective_engine, engine_info, user_engine
from app.routers.account import extension_connected
from app.schemas.activity import (
    AnalyticsOverview, ClassCounts, DailyPoint, DetectionEventOut, Page, SessionCreate, SessionDetailOut,
    SessionOut, SessionUpdate, WebsiteStat,
)
from app.schemas.detection import EngineInfoOut
from app.services.activity import daily_row, domain_of, get_or_create_website, get_user_session, session_out

protection = APIRouter(prefix="/api/v1/protection", tags=["protection"])
history = APIRouter(prefix="/api/v1/history", tags=["history"])
analytics = APIRouter(prefix="/api/v1/analytics", tags=["analytics"])


# --- protection sessions -------------------------------------------------------

@protection.post("/sessions", response_model=SessionOut, status_code=status.HTTP_201_CREATED)
def create_session(body: SessionCreate, user: User = Depends(current_user), db: Session = Depends(get_db)):
    domain = domain_of(body.url)
    if user.settings and domain in (user.settings.excluded_domains or []):
        raise ApiError(409, "domain_excluded", "Protection is disabled for this website in your settings.")
    device_id = None
    if body.device_id:
        dev = db.get(ExtensionDevice, body.device_id)
        if dev is None or dev.user_id != user.id or dev.revoked_at is not None:
            raise ApiError(404, "device_not_found", "Device not found.")
        dev.last_seen_at = datetime.now(timezone.utc)
        device_id = dev.id
    site = get_or_create_website(db, domain)
    info = engine_info(effective_engine(user))
    sess = ProtectionSession(user_id=user.id, website_id=site.id, device_id=device_id, engine=info.id, model=info.model)
    db.add(sess)
    daily_row(db, user.id, site.id).sessions += 1
    db.commit()
    db.refresh(sess)
    return session_out(sess)


@protection.patch("/sessions/{session_id}", response_model=SessionOut)
def update_session(session_id: str, body: SessionUpdate, user: User = Depends(current_user), db: Session = Depends(get_db)):
    sess = get_user_session(db, user.id, session_id)
    if body.delta and (body.delta.oag_concealed or body.delta.cag_revealed):
        # A client can never report more concealments/reveals than detections.
        concealed = min(body.delta.oag_concealed, max(0, sess.oag_count - sess.oag_concealed))
        revealed = min(body.delta.cag_revealed, max(0, sess.cag_count - sess.cag_revealed))
        sess.oag_concealed += concealed
        sess.cag_revealed += revealed
        day = daily_row(db, user.id, sess.website_id)
        day.oag_concealed += concealed
        day.cag_revealed += revealed
    if body.ocr_used:
        sess.ocr_used = True
    if body.ended and sess.ended_at is None:
        sess.ended_at = datetime.now(timezone.utc)
    db.commit()
    return session_out(sess)


# --- history ---------------------------------------------------------------------

@history.get("", response_model=Page[SessionOut])
def list_history(
    limit: int = Query(20, ge=1, le=100), offset: int = Query(0, ge=0),
    website: str | None = Query(None, max_length=253),
    user: User = Depends(current_user), db: Session = Depends(get_db),
):
    q = select(ProtectionSession).where(ProtectionSession.user_id == user.id)
    if website:
        q = q.join(Website).where(Website.domain == website.lower())
    total = db.scalar(select(func.count()).select_from(q.subquery()))
    rows = db.scalars(q.order_by(ProtectionSession.started_at.desc()).limit(limit).offset(offset))
    return Page[SessionOut](items=[session_out(s) for s in rows], total=total or 0, limit=limit, offset=offset)


@history.get("/{session_id}", response_model=SessionDetailOut)
def history_detail(session_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    sess = get_user_session(db, user.id, session_id)
    events = db.scalars(select(DetectionEvent).where(DetectionEvent.session_id == sess.id)
                        .order_by(DetectionEvent.created_at.desc()).limit(500))
    return SessionDetailOut(**session_out(sess).model_dump(), events=[
        DetectionEventOut(id=e.id, created_at=e.created_at, source=e.source, classification=e.classification,
                          confidence=e.confidence, reasoning_category=e.reasoning_category, span_count=e.span_count,
                          text_length=e.text_length, processing_time_ms=e.processing_time_ms)
        for e in events
    ])


@history.delete("", status_code=status.HTTP_204_NO_CONTENT)
def delete_history(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Erase all protection history and analytics for the current user."""
    db.execute(delete(DetectionEvent).where(DetectionEvent.user_id == user.id))
    db.execute(delete(ProtectionSession).where(ProtectionSession.user_id == user.id))
    db.execute(delete(DailyAnalytics).where(DailyAnalytics.user_id == user.id))
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# --- analytics -------------------------------------------------------------------

@analytics.get("/overview", response_model=AnalyticsOverview)
def overview(days: int = Query(14, ge=1, le=90), user: User = Depends(current_user), db: Session = Depends(get_db)):
    D = DailyAnalytics
    totals = db.execute(select(
        func.coalesce(func.sum(D.nag_count), 0), func.coalesce(func.sum(D.cag_count), 0),
        func.coalesce(func.sum(D.oag_count), 0), func.coalesce(func.sum(D.oag_concealed), 0),
        func.coalesce(func.sum(D.cag_revealed), 0), func.count(func.distinct(D.website_id)),
    ).where(D.user_id == user.id)).one()
    sessions = db.scalar(select(func.count()).where(ProtectionSession.user_id == user.id)) or 0

    start = datetime.now(timezone.utc).date() - timedelta(days=days - 1)
    rows = db.execute(select(D.day, func.sum(D.nag_count), func.sum(D.cag_count), func.sum(D.oag_count))
                      .where(D.user_id == user.id, D.day >= start).group_by(D.day)).all()
    by_day = {r[0]: r for r in rows}
    daily = []
    for i in range(days):
        d = start + timedelta(days=i)
        r = by_day.get(d)
        daily.append(DailyPoint(date=d.isoformat(), nag=int(r[1]) if r else 0, cag=int(r[2]) if r else 0,
                                oag=int(r[3]) if r else 0))
    info = engine_info(user_engine(user))
    return AnalyticsOverview(
        protected_websites=int(totals[5]), protection_sessions=sessions,
        totals=ClassCounts(nag=int(totals[0]), cag=int(totals[1]), oag=int(totals[2])),
        oag_concealed=int(totals[3]), cag_revealed=int(totals[4]),
        current_engine=EngineInfoOut(**info.__dict__), extension_connected=extension_connected(db, user), daily=daily,
    )


@analytics.get("/websites", response_model=list[WebsiteStat])
def websites(limit: int = Query(50, ge=1, le=200), user: User = Depends(current_user), db: Session = Depends(get_db)):
    D = DailyAnalytics
    rows = db.execute(
        select(Website.domain, func.sum(D.sessions), func.sum(D.nag_count), func.sum(D.cag_count),
               func.sum(D.oag_count), func.sum(D.oag_concealed), func.max(D.day))
        .join(Website, Website.id == D.website_id).where(D.user_id == user.id)
        .group_by(Website.domain).order_by(func.sum(D.oag_count).desc(), func.sum(D.sessions).desc()).limit(limit)
    ).all()
    out = []
    for domain, sess, nag, cag, oag, concealed, last_day in rows:
        last = db.scalar(select(func.max(ProtectionSession.started_at)).join(Website)
                         .where(ProtectionSession.user_id == user.id, Website.domain == domain))
        out.append(WebsiteStat(website=domain, sessions=int(sess or 0), nag=int(nag or 0), cag=int(cag or 0),
                               oag=int(oag or 0), oag_concealed=int(concealed or 0), last_seen_at=last))
    return out
