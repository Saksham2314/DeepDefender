"""TEST-ONLY API server for end-to-end extension tests.

Runs the real CDD API (auth, sessions, span validation, analytics) on a
throwaway SQLite database, with the Claude engine replaced by a small
deterministic keyword engine so browser tests run without an Anthropic key
and without spending money. Never used by the product.

    python tests/e2e_server.py --port 8081
"""

from __future__ import annotations

import argparse
import os
import sys
import tempfile
from pathlib import Path

_tmp = tempfile.mkdtemp(prefix="cdd-e2e-")
os.environ["DATABASE_URL"] = f"sqlite:///{Path(_tmp) / 'e2e.db'}"
os.environ["CDD_ENV"] = "test"
os.environ["CDD_ENV_FILE"] = ""  # never read apps/api/.env
os.environ["RATE_LIMIT_AUTH_PER_MIN"] = "1000"
os.environ["RATE_LIMIT_DETECT_PER_MIN"] = "10000"
os.environ.pop("ANTHROPIC_API_KEY", None)
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import uvicorn  # noqa: E402

from app.db.models import Base  # noqa: E402
from app.db.session import engine  # noqa: E402
from app.engines import registry  # noqa: E402
from app.engines.base import EngineInfo, RawSpan, RawVerdict  # noqa: E402
from app.main import app  # noqa: E402

OAG_WORDS = ["chutiya", "madarchod", "bhosdike"]
CAG_PHRASES = ["nobel prize de do", "waqt sabka aata hai"]
SWEAR_WORDS = ["fucking"]  # casual profanity: NAG, but the word is reported as a "profanity" span


class KeywordTestEngine:
    id = "claude"

    def info(self):
        return EngineInfo(id="claude", name="Claude Intelligence", status="active",
                          description="E2E test double (keyword rules)", model="e2e-keyword-test-engine")

    def analyze(self, items):
        out = []
        for it in items:
            low = it.text.lower()
            oag = [w for w in OAG_WORDS if w in low]
            cag = [p for p in CAG_PHRASES if p in low]
            if oag:
                spans = [RawSpan("profanity", 0.95, quote=w) for w in oag]
                out.append(RawVerdict(it.id, "OAG", 0.95, "targeted_abuse", "test", spans))
            elif cag:
                spans = [RawSpan("sarcasm", 0.7, quote=p) for p in cag]
                out.append(RawVerdict(it.id, "CAG", 0.7, "sarcasm", "test", spans))
            else:
                spans = [RawSpan("profanity", 0.9, quote=w) for w in SWEAR_WORDS if w in low]
                out.append(RawVerdict(it.id, "NAG", 0.9, "profanity" if spans else "none", "test", spans))
        return out


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8081)
    args = ap.parse_args()
    Base.metadata.create_all(engine)
    registry.set_engine("claude", KeywordTestEngine())
    uvicorn.run(app, host="127.0.0.1", port=args.port, log_level="warning")
