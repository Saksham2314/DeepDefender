"""/api/v1/native-engine: the engine runner reports where it currently answers.

Only the holder of NATIVE_ENGINE_KEY (the runner on the owner's machine) can
call this. The URL must be https; the API sends detection text there, with the
same key, only while the report is fresh (NATIVE_ENGINE_STALE_S).
"""

from __future__ import annotations

import hmac
from datetime import datetime, timezone
from urllib.parse import urlparse

from fastapi import APIRouter, Depends, Header
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import ApiError
from app.db.models import NativeEndpoint
from app.db.session import get_db

router = APIRouter(prefix="/api/v1/native-engine", tags=["native-engine"])


class Heartbeat(BaseModel):
    url: str = Field(..., min_length=8, max_length=300)
    backend: str = Field("", max_length=40)


def _check_key(authorization: str) -> None:
    key = get_settings().native_engine_key
    if not get_settings().native_configured or not hmac.compare_digest(authorization.encode(), f"Bearer {key}".encode()):
        raise ApiError(401, "unauthorized", "Invalid engine key.")


@router.post("/heartbeat")
def heartbeat(body: Heartbeat, authorization: str = Header(default=""), db: Session = Depends(get_db)):
    _check_key(authorization)
    u = urlparse(body.url.strip())
    if u.scheme != "https" or not u.hostname or u.username or u.password:
        raise ApiError(422, "invalid_url", "The engine URL must be a plain https:// URL.")
    url = f"https://{u.netloc}{u.path.rstrip('/')}"
    row = db.get(NativeEndpoint, 1)
    if row is None:
        row = NativeEndpoint(id=1, url=url)
        db.add(row)
    row.url, row.backend, row.updated_at = url, body.backend.strip(), datetime.now(timezone.utc)
    db.commit()
    return {"ok": True, "stale_after_s": get_settings().native_engine_stale_s}


@router.delete("/heartbeat")
def sign_off(authorization: str = Header(default=""), db: Session = Depends(get_db)):
    """The runner is shutting down: mark the engine offline right away."""
    _check_key(authorization)
    row = db.get(NativeEndpoint, 1)
    if row is not None:
        db.delete(row)
        db.commit()
    return {"ok": True}
