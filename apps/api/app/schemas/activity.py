"""Protection sessions, history and analytics schemas."""

from __future__ import annotations

from datetime import datetime
from typing import Generic, TypeVar

from pydantic import BaseModel, Field

from app.schemas.detection import EngineId, EngineInfoOut

T = TypeVar("T")


class ClassCounts(BaseModel):
    nag: int = 0
    cag: int = 0
    oag: int = 0


class SessionCreate(BaseModel):
    url: str = Field(..., min_length=4, max_length=2048)
    device_id: str | None = None


class SessionDelta(BaseModel):
    # Only client-side actions are reported by the extension. Class counts
    # are computed server-side from actual detection results.
    oag_concealed: int = Field(0, ge=0, le=10000)
    cag_revealed: int = Field(0, ge=0, le=10000)


class SessionUpdate(BaseModel):
    ended: bool = False
    delta: SessionDelta | None = None
    ocr_used: bool | None = None


class SessionOut(BaseModel):
    id: str
    website: str
    engine: EngineId
    started_at: datetime
    ended_at: datetime | None
    counts: ClassCounts
    oag_concealed: int
    cag_revealed: int
    ocr_used: bool


class DetectionEventOut(BaseModel):
    id: str
    created_at: datetime
    source: str
    classification: str
    confidence: float
    reasoning_category: str
    span_count: int
    text_length: int
    processing_time_ms: int


class SessionDetailOut(SessionOut):
    events: list[DetectionEventOut]


class Page(BaseModel, Generic[T]):
    items: list[T]
    total: int
    limit: int
    offset: int


class DailyPoint(ClassCounts):
    date: str


class AnalyticsOverview(BaseModel):
    protected_websites: int
    protection_sessions: int
    totals: ClassCounts
    oag_concealed: int
    cag_revealed: int
    current_engine: EngineInfoOut
    extension_connected: bool
    daily: list[DailyPoint]


class WebsiteStat(ClassCounts):
    website: str
    sessions: int
    oag_concealed: int
    last_seen_at: datetime | None
