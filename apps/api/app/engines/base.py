"""Provider-independent detection engine interface.

An engine turns text segments into raw verdicts. Span offsets are NOT the
engine's job: engines quote the offending text and the detection service
(app/services/spans.py) locates it in the original input, so a future
native model that returns offsets directly can plug in through the same
`RawSpan` type (set `start`/`end` instead of `quote`).
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Protocol


class EngineError(Exception):
    """Engine failure the API should surface (not a crash).

    status/code are mapped straight onto the HTTP error envelope.
    """

    def __init__(self, status: int, code: str, message: str, retry_after: int | None = None):
        super().__init__(message)
        self.status, self.code, self.message, self.retry_after = status, code, message, retry_after


@dataclass
class EngineItem:
    id: str
    text: str


@dataclass
class RawSpan:
    category: str
    confidence: float
    quote: str | None = None
    occurrence: int = 1
    start: int | None = None  # code-point offsets, if the engine provides them
    end: int | None = None


@dataclass
class RawVerdict:
    id: str
    classification: str
    confidence: float
    reasoning_category: str
    rationale: str
    spans: list[RawSpan] = field(default_factory=list)


@dataclass
class EngineInfo:
    id: str
    name: str
    status: str  # active | unconfigured | coming_soon
    description: str
    model: str | None = None


class DetectionEngine(Protocol):
    id: str

    def info(self) -> EngineInfo: ...

    def analyze(self, items: list[EngineItem]) -> list[RawVerdict]: ...
