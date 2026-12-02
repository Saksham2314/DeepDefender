from types import SimpleNamespace

import pytest

from app.engines.base import EngineError, EngineItem, RawSpan
from app.engines.claude import ClaudeEngine, _BatchVerdict
from app.services.spans import resolve_spans


def test_unconfigured_claude_is_an_honest_503(client, auth):
    r = client.post("/api/v1/detection/analyze", json={"text": "hello"}, headers=auth)
    assert r.status_code == 503
    assert r.json()["error"]["code"] == "engine_unconfigured"
    engines = client.get("/api/v1/detection/engines", headers=auth).json()
    assert {e["id"]: e["status"] for e in engines} == {"claude": "unconfigured", "cdd_native": "unconfigured", "hybrid": "unconfigured"}


def test_unconfigured_native_engines_are_refused(client, auth, fake_engine):
    for engine in ("cdd_native", "hybrid"):
        r = client.post("/api/v1/detection/analyze", json={"text": "hello", "engine": engine}, headers=auth)
        assert r.status_code == 503 and r.json()["error"]["code"] == "engine_unconfigured"
    r = client.patch("/api/v1/settings", json={"engine": "cdd_native"}, headers=auth)
    assert r.status_code == 409 and r.json()["error"]["code"] == "engine_not_available"


def test_oag_spans_are_validated_against_input(client, auth, fake_engine):
    text = "abe tu chutiya hai 😂, sach me CHUTIYA"
    r = client.post("/api/v1/detection/analyze", json={"text": text}, headers=auth)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["classification"] == "OAG"
    assert body["recommended_action"] == "GLITCH_BLACKOUT"
    assert body["engine"] == "claude" and body["model"] == "fake-model"
    spans = body["detected_spans"]
    # The hallucinated quote "not-in-text" was dropped; the model's real span stays,
    # and the safety-net list adds the second (upper-case) occurrence it missed.
    assert [x["text"] for x in spans] == ["chutiya", "CHUTIYA"]
    s = spans[0]
    assert list(text)[s["start"]:s["end"]] == list("chutiya")
    assert all(list(text)[x["start"]:x["end"]] == list(x["text"]) for x in spans)


def test_cag_devanagari_offsets_are_code_points(client, auth, fake_engine):
    text = "वाह 👏 इसे नोबेल प्राइज़ दे दो"
    r = client.post("/api/v1/detection/analyze", json={"text": text}, headers=auth)
    body = r.json()
    assert body["classification"] == "CAG" and body["recommended_action"] == "TRANSLUCENT"
    (span,) = body["detected_spans"]  # wrong-occurrence span dropped
    assert text[span["start"]:span["end"]] == "नोबेल प्राइज़"


def test_nag_never_returns_spans(client, auth, fake_engine):
    body = client.post("/api/v1/detection/analyze", json={"text": "mera kutta bahut cute hai"}, headers=auth).json()
    assert body["classification"] == "NAG" and body["detected_spans"] == [] and body["recommended_action"] == "NONE"


def test_batch_limits_and_cache(client, auth, fake_engine):
    items = [{"id": "a", "text": "kya mast video"}, {"id": "a", "text": "x"}]
    r = client.post("/api/v1/detection/analyze/batch", json={"items": items}, headers=auth)
    assert r.status_code == 422 and r.json()["error"]["code"] == "duplicate_ids"
    r = client.post("/api/v1/detection/analyze/batch", json={"items": [{"id": "a", "text": "z" * 6000}]}, headers=auth)
    assert r.status_code == 422 and r.json()["error"]["code"] == "text_too_long"

    items = [{"id": "a", "text": "kya mast video"}, {"id": "b", "text": "tu chutiya"}]
    r1 = client.post("/api/v1/detection/analyze/batch", json={"items": items}, headers=auth)
    assert r1.status_code == 200
    assert [x["id"] for x in r1.json()["results"]] == ["a", "b"]
    calls = fake_engine.calls
    client.post("/api/v1/detection/analyze/batch", json={"items": items}, headers=auth)
    assert fake_engine.calls == calls  # served from the short-lived cache


def test_resolve_spans_merges_overlaps_and_rejects_bad_offsets():
    text = "tum bilkul pagal ho"
    spans = resolve_spans(text, [
        RawSpan("profanity", 0.6, quote="bilkul pagal"),
        RawSpan("profanity", 0.9, quote="pagal ho"),
        RawSpan("profanity", 0.9, start=5, end=999),
    ])
    assert len(spans) == 1
    assert (spans[0].start, spans[0].end, spans[0].text) == (4, 19, "bilkul pagal ho")


# --- ClaudeEngine against a stubbed SDK client (no network) ----------------------

class _StubMessages:
    def __init__(self, response):
        self.response, self.kwargs = response, None

    def parse(self, **kwargs):
        self.kwargs = kwargs
        return self.response


def _stub_client(response):
    msgs = _StubMessages(response)
    return SimpleNamespace(beta=SimpleNamespace(messages=msgs)), msgs


def test_claude_engine_builds_structured_request_and_parses():
    parsed = _BatchVerdict.model_validate({"results": [
        {"id": "1", "classification": "OAG", "confidence": 1.4, "reasoning_category": "targeted_abuse",
         "rationale": "insult", "spans": [{"quote": "chutiya", "occurrence": 1, "category": "profanity", "confidence": 0.9}]},
    ]})
    client, msgs = _stub_client(SimpleNamespace(stop_reason="end_turn", parsed_output=parsed))
    out = ClaudeEngine(client=client).analyze([EngineItem("1", "tu chutiya")])
    assert out[0].classification == "OAG" and out[0].spans[0].quote == "chutiya"
    kw = msgs.kwargs
    assert kw["output_format"] is _BatchVerdict
    assert kw["output_config"]["effort"] == "low"
    assert kw["fallbacks"] == "default" and kw["betas"] == ["server-side-fallback-2026-07-01"]
    assert "thinking" not in kw
    assert "untrusted" in kw["messages"][0]["content"]


def test_claude_engine_haiku_without_thinking_or_fallback():
    from app.core.config import Settings

    parsed = _BatchVerdict.model_validate({"results": [
        {"id": "1", "classification": "NAG", "confidence": 0.9, "reasoning_category": "none", "rationale": "ok", "spans": []},
    ]})
    client, msgs = _stub_client(SimpleNamespace(stop_reason="end_turn", parsed_output=parsed))
    engine = ClaudeEngine(client=client)
    engine._settings = Settings(_env_file=None, ANTHROPIC_MODEL="claude-haiku-5-5", ANTHROPIC_THINKING="disabled")
    engine.analyze([EngineItem("1", "kya mast video")])
    kw = msgs.kwargs
    assert kw["model"] == "claude-haiku-5-5"
    assert kw["thinking"] == {"type": "disabled"}
    assert "fallbacks" not in kw and "betas" not in kw  # Haiku has no server-side fallback


@pytest.mark.parametrize("stop,code", [("refusal", "engine_refusal"), ("max_tokens", "engine_truncated")])
def test_claude_engine_stop_reasons_become_errors(stop, code):
    client, _ = _stub_client(SimpleNamespace(stop_reason=stop, parsed_output=None))
    with pytest.raises(EngineError) as e:
        ClaudeEngine(client=client).analyze([EngineItem("1", "x")])
    assert e.value.code == code


def test_claude_engine_missing_verdict_is_an_error():
    parsed = _BatchVerdict.model_validate({"results": []})
    client, _ = _stub_client(SimpleNamespace(stop_reason="end_turn", parsed_output=parsed))
    with pytest.raises(EngineError) as e:
        ClaudeEngine(client=client).analyze([EngineItem("1", "x")])
    assert e.value.code == "engine_incomplete"


def test_nag_keeps_only_profanity_spans(client, auth, fake_engine):
    r = client.post("/api/v1/detection/analyze", json={"text": "fucking great match yaar"}, headers=auth)
    body = r.json()
    assert r.status_code == 200 and body["classification"] == "NAG"
    # only the swear word survives; the non-profanity span is dropped for NAG
    assert [(s["text"], s["category"]) for s in body["detected_spans"]] == [("fucking", "profanity")]
    assert body["recommended_action"] == "NONE"


def test_mask_profanity_setting_defaults_on_and_persists(client, auth):
    assert client.get("/api/v1/settings", headers=auth).json()["mask_profanity"] is True
    assert client.patch("/api/v1/settings", json={"mask_profanity": False}, headers=auth).json()["mask_profanity"] is False
    assert client.get("/api/v1/settings", headers=auth).json()["mask_profanity"] is False


def test_image_settings_default_on(client, auth):
    s = client.get("/api/v1/settings", headers=auth).json()
    assert s["ocr_enabled"] is True and s["block_explicit_images"] is True
    assert client.patch("/api/v1/settings", json={"block_explicit_images": False}, headers=auth).json()["block_explicit_images"] is False


def test_lexicon_safety_net_marks_swear_words_the_model_missed(client, auth, fake_engine):
    # The stub engine returns NAG with no profanity span for this text.
    r = client.post("/api/v1/detection/analyze", json={"text": "Bhai ye movie bc ekdum bakwas hai, shitty acting"}, headers=auth)
    body = r.json()
    assert body["classification"] == "NAG"  # the class is never changed by the list
    assert [(s["text"], s["category"]) for s in body["detected_spans"]] == [("bc", "profanity"), ("shitty", "profanity")]


def test_lexicon_does_not_duplicate_model_spans(client, auth, fake_engine):
    r = client.post("/api/v1/detection/analyze", json={"text": "tu chutiya hai"}, headers=auth)
    spans = r.json()["detected_spans"]
    assert [s["text"] for s in spans] == ["chutiya"]


def test_lexicon_word_boundaries():
    from app.services.lexicon import lexicon_matches

    def words(t):
        return [t[s:e] for s, e in lexicon_matches(t)]

    assert words("Fucking great, I love all you fuckers") == ["Fucking", "fuckers"]
    assert words("what the f*ck, sh*t happens") == ["f*ck", "sh*t"]
    assert words("तू बहुत बड़ा चूतिया है") == ["चूतिया"]
    for clean in ["300 BC to 200 AD", "cocktail", "Scunthorpe", "class", "passion", "chod do yaar",
                  "mera kutta cute hai", "Shitake mushrooms", "the MC was great", "bitcoin", "analysis"]:
        assert words(clean) == [], clean


def test_claude_engine_asks_again_for_skipped_segments():
    def verdict(i):
        return {"id": i, "classification": "NAG", "confidence": 0.9, "reasoning_category": "none", "rationale": "ok", "spans": []}

    replies = [_BatchVerdict.model_validate({"results": [verdict("1")]}),  # skipped "2"
               _BatchVerdict.model_validate({"results": [verdict("2")]})]
    asked = []

    class _Seq:
        def parse(self, **kwargs):
            asked.append(kwargs["messages"][0]["content"])
            return SimpleNamespace(stop_reason="end_turn", parsed_output=replies[len(asked) - 1])

    client = SimpleNamespace(beta=SimpleNamespace(messages=_Seq()))
    out = ClaudeEngine(client=client).analyze([EngineItem("1", "kya mast video"), EngineItem("2", "accha hai")])
    assert [v.id for v in out] == ["1", "2"]
    assert len(asked) == 2 and "accha hai" in asked[1] and "kya mast video" not in asked[1]
