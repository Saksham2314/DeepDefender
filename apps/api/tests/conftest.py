import os
import sys
import tempfile
from pathlib import Path

import pytest

# Configure BEFORE importing the app (settings are cached).
_tmp = tempfile.mkdtemp(prefix="cdd-test-")
# SQLite by default; set CDD_TEST_DATABASE_URL to run the suite on PostgreSQL (e.g. Neon).
os.environ["DATABASE_URL"] = os.environ.get("CDD_TEST_DATABASE_URL") or f"sqlite:///{Path(_tmp) / 'test.db'}"
os.environ["CDD_ENV"] = "test"
os.environ["CDD_ENV_FILE"] = ""  # never read apps/api/.env (real secrets) in tests
os.environ.pop("ANTHROPIC_API_KEY", None)
os.environ.pop("NATIVE_ENGINE_URL", None)
os.environ.pop("NATIVE_ENGINE_KEY", None)
os.environ.pop("REDIS_URL", None)
os.environ["RATE_LIMIT_AUTH_PER_MIN"] = "1000"
os.environ["JWT_SECRET"] = "test-secret-test-secret-test-secret-1234"
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from fastapi.testclient import TestClient  # noqa: E402

from app.core import cache  # noqa: E402
from app.db.models import Base  # noqa: E402
from app.db.session import engine  # noqa: E402
from app.engines import registry  # noqa: E402
from app.engines.base import EngineInfo, RawSpan, RawVerdict  # noqa: E402
from app.main import app  # noqa: E402


class FakeEngine:
    """Deterministic stand-in for Claude: rule-based, test-only."""

    id = "claude"

    def __init__(self):
        self.calls = 0

    def info(self):
        return EngineInfo(id="claude", name="Claude Intelligence", status="active", description="fake", model="fake-model")

    def analyze(self, items):
        self.calls += 1
        out = []
        for it in items:
            t = it.text
            if "chutiya" in t.lower():
                out.append(RawVerdict(it.id, "OAG", 0.93, "targeted_abuse", "Direct insult.",
                                      [RawSpan("profanity", 0.95, quote="chutiya"),
                                       RawSpan("profanity", 0.5, quote="not-in-text")]))
            elif "नोबेल" in t or "nobel" in t.lower():
                out.append(RawVerdict(it.id, "CAG", 0.7, "sarcasm", "Mocking praise.",
                                      [RawSpan("sarcasm", 0.7, quote="नोबेल प्राइज़"),
                                       RawSpan("sarcasm", 0.4, quote="nobel", occurrence=5)]))
            elif "fucking" in t.lower():
                out.append(RawVerdict(it.id, "NAG", 0.8, "profanity", "Casual swearing, not aimed at anyone.",
                                      [RawSpan("profanity", 0.9, quote="fucking"), RawSpan("ambiguous", 0.3, quote="great")]))
            else:
                out.append(RawVerdict(it.id, "NAG", 0.97, "none", "Ordinary text.", [RawSpan("ambiguous", 0.2, quote="x")]))
        return out


@pytest.fixture(autouse=True)
def _fresh_db():
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    cache.reset_for_tests()
    for engine_id in registry.ENGINE_IDS:
        registry.set_engine(engine_id, None)
    yield


@pytest.fixture
def client():
    with TestClient(app) as c:
        yield c


@pytest.fixture
def fake_engine():
    eng = FakeEngine()
    registry.set_engine("claude", eng)
    yield eng
    registry.set_engine("claude", None)


def register_and_login(client, email="asha@example.com", password="correct-horse-battery", kind="extension"):
    r = client.post("/api/v1/auth/register", json={"email": email, "password": password, "display_name": "Asha"})
    assert r.status_code == 201, r.text
    r = client.post("/api/v1/auth/login", json={"email": email, "password": password, "client": kind})
    assert r.status_code == 200, r.text
    return r.json()


@pytest.fixture
def auth(client):
    tokens = register_and_login(client)
    return {"Authorization": f"Bearer {tokens['access_token']}"}
