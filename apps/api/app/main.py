"""CodeMix DeepDefender API.

    cd apps/api && .venv/Scripts/python -m uvicorn app.main:app --reload --port 8080
"""

from __future__ import annotations

import logging
import uuid

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware

from app.core.cache import backend_name
from app.core.config import get_settings
from app.core.errors import install_error_handlers
from app.engines.registry import engine_info, get_engine
from app.routers import account, activity, auth, detection, native_engine

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")

settings = get_settings()

app = FastAPI(
    title="CodeMix DeepDefender API",
    version="0.1.0",
    description="Three-class (NAG / CAG / OAG) harmful-content detection for Hindi-English code-mixed text.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_origin_regex=settings.cors_origin_regex,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-CDD-Device"],
)


@app.middleware("http")
async def _request_id(request: Request, call_next):
    request.state.request_id = request.headers.get("x-request-id") or str(uuid.uuid4())
    response = await call_next(request)
    response.headers["X-Request-ID"] = request.state.request_id
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "no-referrer"
    return response


install_error_handlers(app)

for r in (auth.router, account.users, account.settings_router, account.extension, detection.router,
          activity.protection, activity.history, activity.analytics, native_engine.router):
    app.include_router(r)


@app.get("/api/v1/health", tags=["meta"])
def health():
    engine = get_engine("claude").info()
    return {
        "status": "ok",
        "version": app.version,
        "engine": {"id": engine.id, "status": engine.status, "model": engine.model},
        "native_engine": engine_info("cdd_native").status,
        "cache_backend": backend_name(),
        "database": "sqlite" if settings.is_sqlite else "postgresql",
    }
