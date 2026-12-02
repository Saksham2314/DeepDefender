"""Detection contract. Mirrors packages/shared-types/src/index.ts."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

Classification = Literal["NAG", "OAG", "CAG"]
RecommendedAction = Literal["NONE", "GLITCH_BLACKOUT", "TRANSLUCENT"]
EngineId = Literal["claude", "cdd_native", "hybrid"]
DetectionSource = Literal["lab", "extension_dom", "extension_ocr"]

DEFAULT_ACTION: dict[str, str] = {"NAG": "NONE", "OAG": "GLITCH_BLACKOUT", "CAG": "TRANSLUCENT"}


class DetectedSpan(BaseModel):
    start: int = Field(..., description="Unicode code-point offset (inclusive).")
    end: int = Field(..., description="Unicode code-point offset (exclusive).")
    text: str
    category: str
    confidence: float


class DetectionResult(BaseModel):
    request_id: str
    engine: EngineId
    model: str | None
    classification: Classification
    confidence: float
    reasoning_category: str
    rationale: str
    detected_spans: list[DetectedSpan]
    recommended_action: RecommendedAction
    processing_time_ms: int


class AnalyzeRequest(BaseModel):
    text: str = Field(..., min_length=1)
    engine: EngineId | None = None  # None = the engine chosen in the user's settings
    source: DetectionSource = "lab"


class BatchItem(BaseModel):
    id: str = Field(..., min_length=1, max_length=64)
    text: str = Field(..., min_length=1)


class BatchAnalyzeRequest(BaseModel):
    items: list[BatchItem] = Field(..., min_length=1)
    engine: EngineId | None = None  # None = the engine chosen in the user's settings
    source: DetectionSource = "extension_dom"
    session_id: str | None = None


class BatchItemResult(DetectionResult):
    id: str


class BatchAnalyzeResponse(BaseModel):
    engine: EngineId
    model: str | None
    results: list[BatchItemResult]
    processing_time_ms: int


class EngineInfoOut(BaseModel):
    id: EngineId
    name: str
    status: Literal["active", "offline", "unconfigured", "coming_soon"]
    description: str
    model: str | None = None
