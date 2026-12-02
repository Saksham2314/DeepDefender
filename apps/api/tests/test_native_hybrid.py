"""CDD Native and Hybrid engines, against a fake native-engine service (no network)."""

import json

import httpx
import pytest

from app.engines import registry
from app.engines.base import RawVerdict
from app.engines.hybrid import blend, claude_distribution
from app.engines.native import NativeEngine


def _probs(nag, cag, oag):
    return {"NAG": nag, "CAG": cag, "OAG": oag}


def _service(rules, status=200, seen=None):
    """Fake /classify: rules maps a substring to a probability triple."""

    def handler(request: httpx.Request):
        if seen is not None:
            seen.append(request)
        if status != 200:
            return httpx.Response(status, json={"detail": "x"})
        texts = json.loads(request.read())["texts"]
        results = []
        for t in texts:
            p = next((v for k, v in rules.items() if k in t.lower()), _probs(0.8, 0.15, 0.05))
            cls = max(p, key=p.get)
            results.append({"classification": cls, "confidence": p[cls], "probabilities": p,
                            "models": {"xlm_roberta": p, "indicbert": p, "mbert": p}})
        return httpx.Response(200, json={"results": results, "models": ["xlm_roberta", "indicbert", "mbert"], "ms": 5})

    return httpx.Client(transport=httpx.MockTransport(handler), base_url="http://native",
                        headers={"Authorization": "Bearer k"})


@pytest.fixture
def native_engine():
    def install(rules=None, status=200, seen=None):
        eng = NativeEngine(client=_service(rules or {}, status, seen))
        registry.set_engine("cdd_native", eng)
        return eng

    yield install
    registry.set_engine("cdd_native", None)


def test_native_engine_classifies_with_the_ensemble(client, auth, native_engine):
    seen = []
    native_engine({"chutiya": _probs(0.05, 0.15, 0.80)}, seen=seen)
    engines = {e["id"]: e for e in client.get("/api/v1/detection/engines", headers=auth).json()}
    assert engines["cdd_native"]["status"] == "active" and "XLM-R" in engines["cdd_native"]["model"]

    r = client.post("/api/v1/detection/analyze/batch", headers=auth, json={"engine": "cdd_native", "items": [
        {"id": "a", "text": "tu chutiya hai"}, {"id": "b", "text": "kya mast video"}]})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["engine"] == "cdd_native"
    a, b = body["results"]
    assert (a["classification"], a["recommended_action"]) == ("OAG", "GLITCH_BLACKOUT")
    assert a["reasoning_category"] == "native_ensemble" and "OAG 0.80" in a["rationale"]
    # the ensemble gives no word offsets: the swear-word list marks the word
    assert [s["text"] for s in a["detected_spans"]] == ["chutiya"]
    assert b["classification"] == "NAG" and b["detected_spans"] == []
    assert seen[0].headers["authorization"] == "Bearer k"


@pytest.mark.parametrize("status,code", [(503, "engine_starting"), (500, "engine_unavailable")])
def test_native_engine_errors_are_reported(client, auth, native_engine, status, code):
    native_engine(status=status)
    r = client.post("/api/v1/detection/analyze", headers=auth, json={"engine": "cdd_native", "text": "hello"})
    assert r.json()["error"]["code"] == code


def test_claude_distribution_and_blend():
    assert claude_distribution("OAG", 0.9) == pytest.approx(_probs(0.05, 0.05, 0.9))
    claude = RawVerdict("1", "NAG", 0.6, "none", "ok")
    native = {"probabilities": _probs(0.1, 0.2, 0.7)}
    cls, conf, p = blend(claude, native, 0.5)
    # NAG: .5*.6+.5*.1=.35  CAG: .5*.2+.5*.2=.2  OAG: .5*.2+.5*.7=.45
    assert cls == "OAG" and conf == pytest.approx(0.45) and sum(p.values()) == pytest.approx(1.0)
    assert blend(claude, native, 1.0)[0] == "NAG"  # Claude alone
    assert blend(claude, native, 0.0)[0] == "OAG"  # ensemble alone


def test_hybrid_votes_and_keeps_claude_spans(client, auth, fake_engine, native_engine):
    # Claude: "chutiya" -> OAG 0.93 ; plain text -> NAG 0.97 ; "nobel" -> CAG 0.7
    native_engine({"chutiya": _probs(0.1, 0.3, 0.6), "nobel": _probs(0.85, 0.1, 0.05)})
    r = client.post("/api/v1/detection/analyze/batch", headers=auth, json={"engine": "hybrid", "items": [
        {"id": "a", "text": "abe tu chutiya hai"}, {"id": "b", "text": "isko nobel de do"}]})
    assert r.status_code == 200, r.text
    a, b = r.json()["results"]
    assert a["engine"] == "hybrid" and a["classification"] == "OAG"
    assert [s["text"] for s in a["detected_spans"]] == ["chutiya"]  # Claude's span, validated
    assert a["rationale"].startswith("[Claude OAG 0.93; ensemble OAG 0.60; combined OAG")
    # Claude CAG 0.70 vs ensemble NAG 0.85 (w=0.3): NAG .3*.15+.7*.85=.64 > CAG .3*.7+.7*.1=.28 -> NAG wins
    assert b["classification"] == "NAG" and b["reasoning_category"] == "hybrid_vote"
    assert b["detected_spans"] == []  # Claude's sarcasm span is dropped for a NAG result


def test_hybrid_falls_back_to_claude_when_native_is_down(client, auth, fake_engine, native_engine):
    native_engine(status=500)
    r = client.post("/api/v1/detection/analyze", headers=auth, json={"engine": "hybrid", "text": "tu chutiya hai"})
    body = r.json()
    assert r.status_code == 200 and body["classification"] == "OAG"
    assert body["rationale"].startswith("[Hybrid: native ensemble unavailable, Claude only.]")


def test_engine_setting_drives_detection_and_overview(client, auth, fake_engine, native_engine):
    native_engine({"chutiya": _probs(0.05, 0.15, 0.80)})
    assert client.patch("/api/v1/settings", json={"engine": "hybrid"}, headers=auth).json()["engine"] == "hybrid"
    # no engine in the request: the user's choice is used (that is what the extension does)
    r = client.post("/api/v1/detection/analyze/batch", headers=auth, json={"items": [{"id": "a", "text": "tu chutiya"}]})
    assert r.json()["engine"] == "hybrid"
    assert client.get("/api/v1/extension/status", headers=auth).json()["engine"]["id"] == "hybrid"
    assert client.patch("/api/v1/settings", json={"engine": "claude"}, headers=auth).json()["engine"] == "claude"
    r = client.post("/api/v1/detection/analyze/batch", headers=auth, json={"items": [{"id": "a", "text": "tu chutiya"}]})
    assert r.json()["engine"] == "claude"


# --- engine runner heartbeat ------------------------------------------------------

KEY = "k" * 32


@pytest.fixture
def keyed(monkeypatch):
    from app.core.config import get_settings

    monkeypatch.setattr(get_settings(), "native_engine_key", KEY)
    registry.set_engine("cdd_native", None)  # rebuilt with the key; Claude (fake) stays
    yield
    registry.set_engine("cdd_native", None)


def test_heartbeat_puts_the_engine_online_and_offline(client, auth, fake_engine, keyed, monkeypatch):
    statuses = lambda: {e["id"]: e["status"] for e in client.get("/api/v1/detection/engines", headers=auth).json()}  # noqa: E731
    assert statuses()["cdd_native"] == "offline" and statuses()["hybrid"] == "offline"
    hb = {"url": "https://abc-def.trycloudflare.com/", "backend": "gpu"}
    assert client.post("/api/v1/native-engine/heartbeat", json=hb).status_code == 401
    assert client.post("/api/v1/native-engine/heartbeat", json=hb, headers={"Authorization": "Bearer wrong"}).status_code == 401
    bad = client.post("/api/v1/native-engine/heartbeat", json={"url": "http://x.example"}, headers={"Authorization": f"Bearer {KEY}"})
    assert bad.status_code == 422
    assert client.post("/api/v1/native-engine/heartbeat", json=hb, headers={"Authorization": f"Bearer {KEY}"}).status_code == 200
    registry.set_engine("cdd_native", None)  # drop the 10 s endpoint lookup cache
    native = registry.engine_info("cdd_native")
    assert native.status == "active" and native.model.endswith("· gpu")
    assert registry.get_engine("cdd_native").endpoint() == ("https://abc-def.trycloudflare.com", "gpu")
    assert client.delete("/api/v1/native-engine/heartbeat", headers={"Authorization": f"Bearer {KEY}"}).status_code == 200
    registry.set_engine("cdd_native", None)
    assert registry.engine_info("cdd_native").status == "offline"


def test_offline_choice_falls_back_to_claude(client, auth, fake_engine, keyed):
    # a user who picked Hybrid while the engine was up keeps protection when it goes down
    from app.db.models import UserSettings
    from app.db.session import SessionLocal

    with SessionLocal() as db:
        for row in db.query(UserSettings).all():
            row.engine = "hybrid"
        db.commit()
    r = client.post("/api/v1/detection/analyze/batch", headers=auth, json={"items": [{"id": "a", "text": "tu chutiya"}]})
    assert r.status_code == 200 and r.json()["engine"] == "claude"
    assert client.get("/api/v1/extension/status", headers=auth).json()["engine"]["status"] == "offline"
    # asking for it explicitly (the laboratory) says it is offline
    r = client.post("/api/v1/detection/analyze", headers=auth, json={"text": "hi", "engine": "cdd_native"})
    assert r.status_code == 503 and r.json()["error"]["code"] == "engine_offline"


def test_native_choice_failing_mid_session_falls_back_to_claude(client, auth, fake_engine, native_engine):
    native_engine({"chutiya": _probs(0.05, 0.15, 0.80)})
    client.patch("/api/v1/settings", json={"engine": "cdd_native"}, headers=auth)
    native_engine(status=502)  # e.g. the owner's machine just went off; its last heartbeat is still fresh
    r = client.post("/api/v1/detection/analyze/batch", headers=auth, json={"items": [{"id": "a", "text": "tu chutiya"}]})
    assert r.status_code == 200 and r.json()["engine"] == "claude"
    assert r.json()["results"][0]["classification"] == "OAG"
    # an explicit request still reports the real problem
    r = client.post("/api/v1/detection/analyze/batch", headers=auth,
                    json={"engine": "cdd_native", "items": [{"id": "a", "text": "tu chutiya"}]})
    assert r.status_code == 502 and r.json()["error"]["code"] == "engine_unavailable"
