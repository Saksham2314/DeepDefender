"""CDD Native Engine: DeepDefender's own trained models.

XLM-R, IndicBERT v2 and mBERT fine-tuned on NAG / CAG / OAG, combined by the
stacking meta-classifier (test split macro-F1 0.652). They run in a separate
service (services/native-engine) because the weights do not fit in a
serverless function; this class is the HTTP client for it.

The models classify whole segments; they do not point at words. Spans come
from the deterministic swear-word list (app/services/lexicon.py), which the
detection service applies to every engine. An OAG verdict without a listed
word is therefore shown as an indicator, never by hiding the whole text.
"""

from __future__ import annotations

import time
from datetime import datetime, timedelta, timezone

import httpx

from app.core.config import get_settings
from app.engines.base import EngineError, EngineInfo, EngineItem, RawVerdict

MODEL_NAME = "cdd-ensemble (XLM-R + IndicBERT + mBERT)"
_SHORT = {"xlm_roberta": "XLM-R", "indicbert": "IndicBERT", "mbert": "mBERT"}
# failures that mean "not reachable right now" (as opposed to a bad request)
UNAVAILABLE = {"engine_offline", "engine_unreachable", "engine_timeout", "engine_starting", "engine_unavailable"}
_LOOKUP_TTL_S = 10.0
_DOWN_FOR_S = 30.0  # after a failed call, report offline for this long (callers switch to Claude)


def _aware(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def reported_endpoint() -> tuple[str, str] | None:
    """(url, backend) last reported by the engine runner, if still fresh."""
    from app.db.models import NativeEndpoint
    from app.db.session import SessionLocal

    s = get_settings()
    with SessionLocal() as db:
        row = db.get(NativeEndpoint, 1)
    if row is None or _aware(row.updated_at) < datetime.now(timezone.utc) - timedelta(seconds=s.native_engine_stale_s):
        return None
    return row.url, row.backend


class NativeEngine:
    id = "cdd_native"

    def __init__(self, client: httpx.Client | None = None):
        self._settings = get_settings()
        self._client = client  # tests inject a client with a fixed transport
        self._http_clients: dict[str, httpx.Client] = {}
        self._lookup: tuple[float, tuple[str, str] | None] = (0.0, None)
        self._down_until = 0.0

    def endpoint(self) -> tuple[str, str] | None:
        """Where the engine answers right now: (url, backend) or None if offline."""
        s = self._settings
        if time.monotonic() < self._down_until:
            return None
        if s.native_engine_url and s.native_engine_url.strip():
            return s.native_engine_url.strip().rstrip("/"), "fixed"
        at, value = self._lookup
        if time.monotonic() - at > _LOOKUP_TTL_S:
            try:
                value = reported_endpoint()
            except Exception:  # database hiccup: treat as offline, never crash detection
                value = None
            self._lookup = (time.monotonic(), value)
        return value

    def info(self) -> EngineInfo:
        if self._client is not None:
            status, model = "active", MODEL_NAME
        elif not self._settings.native_configured:
            status, model = "unconfigured", MODEL_NAME
        else:
            ep = self.endpoint()
            status = "active" if ep else "offline"
            model = f"{MODEL_NAME} · {ep[1]}" if ep and ep[1] not in ("", "fixed") else MODEL_NAME
        return EngineInfo(
            id="cdd_native",
            name="CDD Native Engine",
            status=status,
            description="DeepDefender's own XLM-R / IndicBERT / mBERT stacking ensemble, trained on Hinglish aggression data.",
            model=model,
        )

    def _http(self) -> httpx.Client:
        if self._client is not None:
            return self._client
        s = self._settings
        if not s.native_configured:
            raise EngineError(503, "engine_unconfigured", "The CDD native engine is not configured on this server.")
        ep = self.endpoint()
        if ep is None:
            raise EngineError(503, "engine_offline", "The CDD native engine is offline right now.")
        url = ep[0]
        if url not in self._http_clients:
            self._http_clients = {url: httpx.Client(
                base_url=url, headers={"Authorization": f"Bearer {s.native_engine_key}"}, timeout=s.native_engine_timeout_s)}
        return self._http_clients[url]

    def probabilities(self, items: list[EngineItem]) -> list[dict]:
        """Raw ensemble output per item: classification, confidence, probabilities, models."""
        try:
            return self._call(items)
        except EngineError as exc:
            if exc.code in UNAVAILABLE and self._client is None:
                # the machine or its tunnel went away: look the endpoint up again, and
                # report offline meanwhile so detection switches to Claude
                self._lookup = (0.0, None)
                self._down_until = time.monotonic() + _DOWN_FOR_S
            raise

    def _call(self, items: list[EngineItem]) -> list[dict]:
        try:
            r = self._http().post("/classify", json={"texts": [it.text for it in items]})
        except httpx.TimeoutException as exc:
            raise EngineError(504, "engine_timeout", "The CDD native engine did not respond in time.") from exc
        except httpx.HTTPError as exc:
            raise EngineError(503, "engine_unreachable", "Could not reach the CDD native engine.") from exc
        if r.status_code == 503:
            raise EngineError(503, "engine_starting", "The CDD native engine is starting up; try again shortly.", 20)
        if r.status_code != 200:
            raise EngineError(502, "engine_unavailable", f"The CDD native engine returned an error ({r.status_code}).")
        try:
            results = r.json().get("results") or []
        except ValueError as exc:  # e.g. a tunnel error page
            raise EngineError(502, "engine_unavailable", "The CDD native engine returned an invalid response.") from exc
        if len(results) != len(items):
            raise EngineError(502, "engine_incomplete", "The CDD native engine did not return a verdict for every segment.")
        return results

    def analyze(self, items: list[EngineItem]) -> list[RawVerdict]:
        if not items:
            return []
        return [
            RawVerdict(
                id=it.id,
                classification=res["classification"],
                confidence=float(res["confidence"]),
                reasoning_category="native_ensemble",
                rationale=describe(res),
                spans=[],
            )
            for it, res in zip(items, self.probabilities(items))
        ]


def describe(res: dict) -> str:
    p = res["probabilities"]
    votes = ", ".join(f"{_SHORT.get(k, k)} {max(v, key=v.get)}" for k, v in res.get("models", {}).items())
    return f"Ensemble NAG {p['NAG']:.2f} · CAG {p['CAG']:.2f} · OAG {p['OAG']:.2f} ({votes})."
