"""Engine registry.

Only Claude Intelligence is active. CDD Native and Hybrid are listed as
"coming_soon" so the UI can show them disabled; requesting them is a 409.
The native models are being retrained and are deliberately not loaded.
"""

from __future__ import annotations

from app.engines.base import DetectionEngine, EngineError, EngineInfo
from app.engines.claude import ClaudeEngine

_COMING_SOON = {
    "cdd_native": EngineInfo(
        id="cdd_native", name="CDD Native Engine", status="coming_soon",
        description="DeepDefender's own XLM-R / IndicBERT / mBERT stacking ensemble (retraining in progress).",
    ),
    "hybrid": EngineInfo(
        id="hybrid", name="Hybrid Intelligence", status="coming_soon",
        description="Native ensemble first, Claude for ambiguous cases.",
    ),
}

_engines: dict[str, DetectionEngine] = {}


def get_engine(engine_id: str = "claude") -> DetectionEngine:
    if engine_id in _COMING_SOON:
        raise EngineError(409, "engine_not_available", f"{_COMING_SOON[engine_id].name} is not available yet.")
    if engine_id != "claude":
        raise EngineError(400, "engine_unknown", f"Unknown engine '{engine_id}'.")
    if "claude" not in _engines:
        _engines["claude"] = ClaudeEngine()
    return _engines["claude"]


def set_engine(engine_id: str, engine: DetectionEngine | None) -> None:
    """Test hook: inject a fake engine (or None to reset)."""
    if engine is None:
        _engines.pop(engine_id, None)
    else:
        _engines[engine_id] = engine


def list_engines() -> list[EngineInfo]:
    return [get_engine("claude").info(), *_COMING_SOON.values()]
