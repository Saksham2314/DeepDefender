"""Fixed-window rate limiting (per minute) on top of app.core.cache."""

from __future__ import annotations

import time

from fastapi import Request

from app.core.cache import store
from app.core.config import get_settings
from app.core.errors import ApiError


def client_ip(request: Request) -> str:
    if get_settings().trust_proxy_headers:
        forwarded = request.headers.get("x-forwarded-for", "").split(",")[0].strip()
        if forwarded:
            return forwarded
        real = request.headers.get("x-real-ip", "").strip()
        if real:
            return real
    return request.client.host if request.client else "unknown"


def enforce(bucket: str, identity: str, limit_per_min: int, cost: int = 1) -> None:
    if limit_per_min <= 0:
        return
    window = int(time.time() // 60)
    key = f"rl:{bucket}:{identity}:{window}"
    count = store().incr_window(key, 61, max(1, cost))
    if count > limit_per_min:
        retry = 60 - int(time.time() % 60)
        raise ApiError(429, "rate_limited", "Too many requests. Please slow down.", headers={"Retry-After": str(retry)})
