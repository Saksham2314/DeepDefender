"""Websites, protection sessions and daily aggregates."""

from __future__ import annotations

from datetime import datetime, timezone
from urllib.parse import urlsplit

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.errors import ApiError
from app.db.models import DailyAnalytics, ProtectionSession, Website
from app.schemas.activity import ClassCounts, SessionOut


def domain_of(url: str) -> str:
    """Hostname only (no path/query): that is all CDD keeps about a page."""
    parts = urlsplit(url.strip())
    if parts.scheme not in ("http", "https") or not parts.hostname:
        raise ApiError(422, "invalid_url", "Only http(s) URLs can be protected.")
    host = parts.hostname.lower().rstrip(".")
    return host[4:] if host.startswith("www.") else host


def get_or_create_website(db: Session, domain: str) -> Website:
    site = db.scalar(select(Website).where(Website.domain == domain))
    if site:
        return site
    site = Website(domain=domain)
    db.add(site)
    try:
        with db.begin_nested():
            db.flush()
    except IntegrityError:  # created concurrently
        site = db.scalar(select(Website).where(Website.domain == domain))
    return site


def daily_row(db: Session, user_id: str, website_id: str) -> DailyAnalytics:
    today = datetime.now(timezone.utc).date()
    row = db.scalar(select(DailyAnalytics).where(
        DailyAnalytics.user_id == user_id, DailyAnalytics.website_id == website_id, DailyAnalytics.day == today))
    if row is None:
        row = DailyAnalytics(user_id=user_id, website_id=website_id, day=today, sessions=0,
                             nag_count=0, cag_count=0, oag_count=0, oag_concealed=0, cag_revealed=0)
        db.add(row)
        db.flush()
    return row


def get_user_session(db: Session, user_id: str, session_id: str) -> ProtectionSession:
    sess = db.get(ProtectionSession, session_id)
    if sess is None or sess.user_id != user_id:
        raise ApiError(404, "session_not_found", "Protection session not found.")
    return sess


def session_out(sess: ProtectionSession) -> SessionOut:
    return SessionOut(
        id=sess.id, website=sess.website.domain, engine=sess.engine, started_at=sess.started_at,
        ended_at=sess.ended_at, counts=ClassCounts(nag=sess.nag_count, cag=sess.cag_count, oag=sess.oag_count),
        oag_concealed=sess.oag_concealed, cag_revealed=sess.cag_revealed, ocr_used=sess.ocr_used,
    )
