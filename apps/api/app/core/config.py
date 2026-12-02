"""Runtime configuration, read from environment variables / apps/api/.env.

Secrets (ANTHROPIC_API_KEY, JWT_SECRET) live ONLY here, server-side. They
are never sent to the web frontend or the browser extension.
"""

from __future__ import annotations

import os
from functools import lru_cache
from typing import Annotated

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    environment: str = Field("development", alias="CDD_ENV")

    # --- persistence -------------------------------------------------------
    # PostgreSQL in docker-compose / production; SQLite is allowed for local
    # development and tests only.
    database_url: str = Field("sqlite:///./cdd_dev.db", alias="DATABASE_URL")
    redis_url: str | None = Field(None, alias="REDIS_URL")

    # --- auth --------------------------------------------------------------
    jwt_secret: str = Field("dev-only-change-me-dev-only-change-me", alias="JWT_SECRET")
    access_token_minutes: int = Field(15, alias="ACCESS_TOKEN_MINUTES")
    refresh_token_days: int = Field(30, alias="REFRESH_TOKEN_DAYS")
    cookie_secure: bool = Field(False, alias="COOKIE_SECURE")

    # --- CORS --------------------------------------------------------------
    # The web app normally reaches the API through its own /api/v1 proxy
    # (same origin). Extension origins are matched by regex below.
    # Comma-separated in the environment (NoDecode: not JSON).
    cors_origins: Annotated[list[str], NoDecode] = Field(default_factory=lambda: ["http://localhost:3000"], alias="CORS_ORIGINS")
    cors_origin_regex: str = Field(r"^chrome-extension://[a-p]{32}$", alias="CORS_ORIGIN_REGEX")

    # --- Claude Intelligence ------------------------------------------------
    anthropic_api_key: str | None = Field(None, alias="ANTHROPIC_API_KEY")
    anthropic_model: str = Field("claude-opus-5-5", alias="ANTHROPIC_MODEL")
    anthropic_effort: str = Field("low", alias="ANTHROPIC_EFFORT")
    # "default" = server-side refusal fallback chosen by Anthropic; "off" disables.
    anthropic_fallbacks: str = Field("default", alias="ANTHROPIC_FALLBACKS")
    anthropic_timeout_s: float = Field(45.0, alias="ANTHROPIC_TIMEOUT_S")
    # "default" leaves the model's thinking setting alone; "disabled" turns
    # thinking off (cheapest; fine for short classification calls).
    anthropic_thinking: str = Field("default", alias="ANTHROPIC_THINKING")

    # --- CDD native engine (trained XLM-R / IndicBERT / mBERT ensemble) -------
    # Served by services/native-engine. NATIVE_ENGINE_KEY is shared with it. The
    # URL is either fixed (NATIVE_ENGINE_URL) or reported by the engine runner
    # (services/native-engine/run_local.py, POST /native-engine/heartbeat); a
    # report older than NATIVE_ENGINE_STALE_S means the engine is offline.
    native_engine_url: str | None = Field(None, alias="NATIVE_ENGINE_URL")
    native_engine_key: str | None = Field(None, alias="NATIVE_ENGINE_KEY")
    native_engine_timeout_s: float = Field(20.0, alias="NATIVE_ENGINE_TIMEOUT_S")
    native_engine_stale_s: int = Field(180, alias="NATIVE_ENGINE_STALE_S")
    # Hybrid: share of Claude's vote (the ensemble gets the rest). 0.3 was best on
    # the validation split with claude-haiku-5-5 (test macro-F1: hybrid 0.672,
    # ensemble 0.653, Claude alone 0.462), see results/hybrid_calibration.json.
    hybrid_claude_weight: float = Field(0.3, alias="HYBRID_CLAUDE_WEIGHT", ge=0.0, le=1.0)

    # --- detection ---------------------------------------------------------
    max_text_chars: int = Field(5000, alias="DETECTION_MAX_TEXT_CHARS")
    max_batch_items: int = Field(40, alias="DETECTION_MAX_BATCH_ITEMS")
    max_batch_chars: int = Field(20000, alias="DETECTION_MAX_BATCH_CHARS")
    # Short-lived result cache keyed by a hash of the text. 0 disables.
    detection_cache_ttl_s: int = Field(600, alias="DETECTION_CACHE_TTL_S")

    # --- email (password reset); any SMTP provider ----------------------------
    smtp_host: str | None = Field(None, alias="SMTP_HOST")
    smtp_port: int = Field(587, alias="SMTP_PORT")
    smtp_user: str | None = Field(None, alias="SMTP_USER")
    smtp_password: str | None = Field(None, alias="SMTP_PASSWORD")
    smtp_from: str = Field("CodeMix DeepDefender <no-reply@localhost>", alias="SMTP_FROM")
    smtp_starttls: bool = Field(True, alias="SMTP_STARTTLS")
    web_base_url: str = Field("http://localhost:3000", alias="WEB_BASE_URL")

    @property
    def smtp_configured(self) -> bool:
        return bool(self.smtp_host)

    # --- rate limits (requests per minute) ----------------------------------
    rate_limit_auth_per_min: int = Field(10, alias="RATE_LIMIT_AUTH_PER_MIN")
    rate_limit_detect_per_min: int = Field(60, alias="RATE_LIMIT_DETECT_PER_MIN")
    # Behind a platform proxy that overwrites X-Forwarded-For (Vercel, Render,
    # Fly), take the client IP from it. Never enable when clients reach the
    # API directly: they could then pick their own rate-limit identity.
    trust_proxy_headers: bool = Field(False, alias="TRUST_PROXY_HEADERS")

    @field_validator("database_url", mode="after")
    @classmethod
    def _psycopg3_driver(cls, v: str) -> str:
        # Neon (and most hosts) hand out postgres:// or postgresql:// URLs;
        # use the installed psycopg 3 driver for them.
        for prefix in ("postgres://", "postgresql://"):
            if v.startswith(prefix):
                return "postgresql+psycopg://" + v[len(prefix):]
        return v

    @field_validator("native_engine_key", "native_engine_url", mode="after")
    @classmethod
    def _strip(cls, v: str | None) -> str | None:
        # values pasted or piped into a dashboard/CLI often carry a trailing newline
        return v.strip() if isinstance(v, str) else v

    @field_validator("cors_origins", mode="before")
    @classmethod
    def _split_origins(cls, v):
        if isinstance(v, str):
            return [o.strip() for o in v.split(",") if o.strip()]
        return v

    @model_validator(mode="after")
    def _production_guard(self):
        # Refuse to start a production deployment with settings that would
        # silently break it (sessions signed with a public key, data on an
        # ephemeral serverless disk).
        if self.environment == "production":
            if len(self.jwt_secret) < 32 or "dev-only" in self.jwt_secret:
                raise ValueError("JWT_SECRET must be set to 32+ random characters in production")
            if self.is_sqlite:
                raise ValueError("DATABASE_URL must point to PostgreSQL (e.g. Neon) in production")
        return self

    @property
    def is_sqlite(self) -> bool:
        return self.database_url.startswith("sqlite")

    @property
    def claude_configured(self) -> bool:
        return bool(self.anthropic_api_key and self.anthropic_api_key.strip())

    @property
    def native_configured(self) -> bool:
        return bool(self.native_engine_key and len(self.native_engine_key) >= 24)


@lru_cache
def get_settings() -> Settings:
    # CDD_ENV_FILE="" disables .env loading (the test suite uses this so it can
    # never pick up real secrets such as ANTHROPIC_API_KEY).
    env_file = os.environ.get("CDD_ENV_FILE", ".env") or None
    return Settings(_env_file=env_file)
