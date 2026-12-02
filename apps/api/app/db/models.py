"""Database schema (9 tables). See docs/database-schema.md.

Privacy: no table stores webpage text. detection_events keeps only
metadata (classification, counts, lengths, timings).
"""

from __future__ import annotations

import uuid
from datetime import date, datetime, timezone

from sqlalchemy import true as sa_true
from sqlalchemy import (
    JSON, Boolean, Date, DateTime, Float, ForeignKey, Integer, String, UniqueConstraint, Index,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


def _uuid() -> str:
    return str(uuid.uuid4())


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Base(DeclarativeBase):
    pass


class User(Base):
    __tablename__ = "users"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    email: Mapped[str] = mapped_column(String(320), unique=True, index=True)
    password_hash: Mapped[str] = mapped_column(String(255))
    display_name: Mapped[str | None] = mapped_column(String(80))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)

    settings: Mapped["UserSettings"] = relationship(back_populates="user", uselist=False, cascade="all, delete-orphan")


class RefreshToken(Base):
    __tablename__ = "refresh_tokens"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    # SHA-256 of the opaque token; the token itself is never stored.
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    client: Mapped[str] = mapped_column(String(16), default="web")  # web | extension
    device_id: Mapped[str | None] = mapped_column(ForeignKey("extension_devices.id", ondelete="SET NULL"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    replaced_by_id: Mapped[str | None] = mapped_column(String(36))


class PasswordResetToken(Base):
    """Single-use, 30-minute password reset tokens (stored hashed)."""

    __tablename__ = "password_reset_tokens"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class UserSettings(Base):
    __tablename__ = "user_settings"

    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    protection_enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    engine: Mapped[str] = mapped_column(String(16), default="claude")
    oag_masking_mode: Mapped[str] = mapped_column(String(16), default="glitch")  # glitch | blackout | blur
    cag_treatment: Mapped[str] = mapped_column(String(16), default="translucent")  # translucent | indicator_only
    allow_reveal: Mapped[bool] = mapped_column(Boolean, default=True)
    remember_cag_dismissals: Mapped[bool] = mapped_column(Boolean, default=True)
    guardian_enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    guardian_voice_enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    reduced_motion: Mapped[bool] = mapped_column(Boolean, default=False)
    # Read text inside images (locally in the extension) on every page.
    ocr_enabled: Mapped[bool] = mapped_column(Boolean, default=True, server_default=sa_true())
    # Blur images the extension's local classifier rates as 18+.
    block_explicit_images: Mapped[bool] = mapped_column(Boolean, default=True, server_default=sa_true())
    # Also black out plain swear words in otherwise harmless text (NAG stays NAG).
    mask_profanity: Mapped[bool] = mapped_column(Boolean, default=True, server_default=sa_true())
    store_history: Mapped[bool] = mapped_column(Boolean, default=True)
    excluded_domains: Mapped[list] = mapped_column(JSON, default=list)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)

    user: Mapped[User] = relationship(back_populates="settings")


class ExtensionDevice(Base):
    __tablename__ = "extension_devices"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(80))
    browser: Mapped[str] = mapped_column(String(40), default="chrome")
    extension_version: Mapped[str] = mapped_column(String(20), default="0.0.0")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    last_seen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Website(Base):
    """Registry of domains (hostname only, never full URLs or paths)."""

    __tablename__ = "websites"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    domain: Mapped[str] = mapped_column(String(253), unique=True, index=True)
    first_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class ProtectionSession(Base):
    __tablename__ = "protection_sessions"
    __table_args__ = (Index("ix_sessions_user_started", "user_id", "started_at"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    website_id: Mapped[str] = mapped_column(ForeignKey("websites.id"), index=True)
    device_id: Mapped[str | None] = mapped_column(ForeignKey("extension_devices.id", ondelete="SET NULL"))
    engine: Mapped[str] = mapped_column(String(16))
    model: Mapped[str | None] = mapped_column(String(64))
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    nag_count: Mapped[int] = mapped_column(Integer, default=0)
    cag_count: Mapped[int] = mapped_column(Integer, default=0)
    oag_count: Mapped[int] = mapped_column(Integer, default=0)
    oag_concealed: Mapped[int] = mapped_column(Integer, default=0)
    cag_revealed: Mapped[int] = mapped_column(Integer, default=0)
    ocr_used: Mapped[bool] = mapped_column(Boolean, default=False)

    website: Mapped[Website] = relationship()


class DetectionEvent(Base):
    """One classified text segment. Metadata only: no text is stored."""

    __tablename__ = "detection_events"
    __table_args__ = (Index("ix_events_user_created", "user_id", "created_at"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    session_id: Mapped[str | None] = mapped_column(ForeignKey("protection_sessions.id", ondelete="CASCADE"), index=True)
    website_id: Mapped[str | None] = mapped_column(ForeignKey("websites.id"))
    request_id: Mapped[str] = mapped_column(String(36))
    engine: Mapped[str] = mapped_column(String(16))
    model: Mapped[str | None] = mapped_column(String(64))
    source: Mapped[str] = mapped_column(String(16))  # lab | extension_dom | extension_ocr
    classification: Mapped[str] = mapped_column(String(3))
    confidence: Mapped[float] = mapped_column(Float)
    reasoning_category: Mapped[str] = mapped_column(String(32))
    span_count: Mapped[int] = mapped_column(Integer, default=0)
    text_length: Mapped[int] = mapped_column(Integer)
    processing_time_ms: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class DailyAnalytics(Base):
    """Per-user, per-website, per-day aggregate counters (extension traffic only)."""

    __tablename__ = "daily_analytics"
    __table_args__ = (UniqueConstraint("user_id", "website_id", "day", name="uq_daily_user_site_day"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    website_id: Mapped[str] = mapped_column(ForeignKey("websites.id"))
    day: Mapped[date] = mapped_column(Date)
    sessions: Mapped[int] = mapped_column(Integer, default=0)
    nag_count: Mapped[int] = mapped_column(Integer, default=0)
    cag_count: Mapped[int] = mapped_column(Integer, default=0)
    oag_count: Mapped[int] = mapped_column(Integer, default=0)
    oag_concealed: Mapped[int] = mapped_column(Integer, default=0)
    cag_revealed: Mapped[int] = mapped_column(Integer, default=0)


class NativeEndpoint(Base):
    """Where the CDD native engine currently answers (one row, id=1).

    The engine runner on the owner's machine opens a tunnel with a changing
    public URL and reports it here every minute (POST /native-engine/heartbeat,
    authenticated with NATIVE_ENGINE_KEY). A stale row means the engine is offline.
    """

    __tablename__ = "native_endpoint"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    url: Mapped[str] = mapped_column(String(300))
    backend: Mapped[str] = mapped_column(String(40), default="")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
