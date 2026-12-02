"""Engine registry.

* claude: Claude Intelligence (needs ANTHROPIC_API_KEY).
* cdd_native: DeepDefender's trained ensemble, served by services/native-engine
  (needs NATIVE_ENGINE_URL + NATIVE_ENGINE_KEY).
* hybrid: both of the above vote on every segment (needs both).

An engine that is not configured is listed as "unconfigured" (503
engine_unconfigured when requested); a configured native engine whose runner
has not reported in recently is "offline" (503 engine_offline). Requests that
do not name an engine use the user's choice, or Claude while it is offline.
"""

from __future__ import annotations

from app.engines.base import DetectionEngine, EngineError, EngineInfo
from app.engines.claude import ClaudeEngine

ENGINE_IDS = ("claude", "cdd_native", "hybrid")
_engines: dict[str, DetectionEngine] = {}


def _build(engine_id: str) -> DetectionEngine:
    if engine_id == "claude":
        return ClaudeEngine()
    if engine_id == "cdd_native":
        from app.engines.native import NativeEngine

        return NativeEngine()
    from app.engines.hybrid import HybridEngine

    return HybridEngine(_get("claude"), _get("cdd_native"))


def _get(engine_id: str) -> DetectionEngine:
    if engine_id not in ENGINE_IDS:
        raise EngineError(400, "engine_unknown", f"Unknown engine '{engine_id}'.")
    if engine_id not in _engines:
        _engines[engine_id] = _build(engine_id)
    return _engines[engine_id]


def get_engine(engine_id: str = "claude") -> DetectionEngine:
    engine = _get(engine_id)
    if engine_id != "claude":  # Claude reports its own missing key when called
        info = engine.info()
        if info.status == "offline":
            raise EngineError(503, "engine_offline", f"{info.name} is offline right now.")
        if info.status != "active":
            raise EngineError(503, "engine_unconfigured", f"{info.name} is not configured on this server.")
    return engine


def engine_info(engine_id: str) -> EngineInfo:
    return _get(engine_id).info()


def user_engine(user) -> str:
    """The engine this user chose in settings (Claude if unset or unknown)."""
    chosen = getattr(getattr(user, "settings", None), "engine", None)
    return chosen if chosen in ENGINE_IDS else "claude"


def effective_engine(user) -> str:
    """The user's engine if it is running right now, otherwise Claude (protection never stops)."""
    chosen = user_engine(user)
    if chosen != "claude" and engine_info(chosen).status != "active":
        return "claude"
    return chosen


def set_engine(engine_id: str, engine: DetectionEngine | None) -> None:
    """Test hook: inject a fake engine (or None to reset). Resets hybrid too."""
    if engine is None:
        _engines.pop(engine_id, None)
    else:
        _engines[engine_id] = engine
    if engine_id != "hybrid":
        _engines.pop("hybrid", None)


def list_engines() -> list[EngineInfo]:
    return [engine_info(e) for e in ENGINE_IDS]
