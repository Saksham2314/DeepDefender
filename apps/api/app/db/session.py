"""SQLAlchemy engine/session factory.

Works with SQLite (local dev/tests) and PostgreSQL, including Neon:
* `prepare_threshold=None` disables psycopg's automatic server-side prepared
  statements, which break behind Neon's pooled (PgBouncer, transaction-mode)
  endpoint;
* `pool_pre_ping` + `pool_recycle` survive Neon suspending an idle compute.
"""

from __future__ import annotations

from collections.abc import Iterator

from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import get_settings

_settings = get_settings()

if _settings.is_sqlite:
    engine = create_engine(_settings.database_url, connect_args={"check_same_thread": False}, pool_pre_ping=True)

    @event.listens_for(engine, "connect")
    def _sqlite_fk(dbapi_conn, _):  # pragma: no cover - trivial
        dbapi_conn.execute("PRAGMA foreign_keys=ON")
else:
    engine = create_engine(
        _settings.database_url,
        connect_args={"prepare_threshold": None},
        pool_pre_ping=True,
        pool_recycle=300,
        pool_size=5,
        max_overflow=5,
    )

SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


def get_db() -> Iterator[Session]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
