def test_settings_roundtrip(client, auth):
    s = client.get("/api/v1/settings", headers=auth).json()
    assert s["oag_masking_mode"] == "glitch" and s["cag_treatment"] == "translucent" and s["engine"] == "claude"
    r = client.patch("/api/v1/settings", json={"oag_masking_mode": "blur", "excluded_domains": ["https://WWW.Example.com/x", "a.com"]}, headers=auth)
    assert r.status_code == 200
    assert r.json()["oag_masking_mode"] == "blur"
    assert r.json()["excluded_domains"] == ["www.example.com", "a.com"]
    assert client.patch("/api/v1/settings", json={"engine": "hybrid"}, headers=auth).status_code == 409
    assert client.patch("/api/v1/settings", json={"unknown": 1}, headers=auth).status_code == 422


def test_extension_device_and_status(client, auth):
    st = client.get("/api/v1/extension/status", headers=auth).json()
    assert st["connected"] is False and st["devices"] == []
    dev = client.post("/api/v1/extension/register", json={"name": "Laptop Chrome", "extension_version": "1.0.0"}, headers=auth).json()
    st = client.get("/api/v1/extension/status", headers={**auth, "X-CDD-Device": dev["id"]}).json()
    assert st["connected"] is True and st["devices"][0]["name"] == "Laptop Chrome"
    assert client.delete(f"/api/v1/extension/devices/{dev['id']}", headers=auth).status_code == 204


def test_session_detection_history_and_analytics(client, auth, fake_engine):
    r = client.post("/api/v1/protection/sessions", json={"url": "https://www.youtube.com/watch?v=secret&t=1"}, headers=auth)
    assert r.status_code == 201, r.text
    sess = r.json()
    assert sess["website"] == "youtube.com"  # hostname only, no path or query

    items = [{"id": "n1", "text": "great video bhai"}, {"id": "o1", "text": "tu chutiya hai"},
             {"id": "c1", "text": "isko nobel de do"}]
    r = client.post("/api/v1/detection/analyze/batch",
                    json={"items": items, "session_id": sess["id"], "source": "extension_dom"}, headers=auth)
    assert r.status_code == 200, r.text

    # Client reports 5 concealments but only 1 OAG was detected: capped at 1.
    r = client.patch(f"/api/v1/protection/sessions/{sess['id']}",
                     json={"delta": {"oag_concealed": 5, "cag_revealed": 1}, "ended": True}, headers=auth)
    body = r.json()
    assert body["counts"] == {"nag": 1, "cag": 1, "oag": 1}
    assert body["oag_concealed"] == 1 and body["cag_revealed"] == 1 and body["ended_at"]

    page = client.get("/api/v1/history", headers=auth).json()
    assert page["total"] == 1 and page["items"][0]["id"] == sess["id"]
    detail = client.get(f"/api/v1/history/{sess['id']}", headers=auth).json()
    assert sorted(e["classification"] for e in detail["events"]) == ["CAG", "NAG", "OAG"]
    assert "text" not in detail["events"][0]  # no page text is stored

    ov = client.get("/api/v1/analytics/overview?days=7", headers=auth).json()
    assert ov["protected_websites"] == 1 and ov["protection_sessions"] == 1
    assert ov["totals"] == {"nag": 1, "cag": 1, "oag": 1} and ov["oag_concealed"] == 1
    assert len(ov["daily"]) == 7 and ov["daily"][-1]["oag"] == 1
    sites = client.get("/api/v1/analytics/websites", headers=auth).json()
    assert sites[0]["website"] == "youtube.com" and sites[0]["sessions"] == 1

    assert client.delete("/api/v1/history", headers=auth).status_code == 204
    assert client.get("/api/v1/history", headers=auth).json()["total"] == 0
    assert client.get("/api/v1/analytics/overview", headers=auth).json()["totals"] == {"nag": 0, "cag": 0, "oag": 0}


def test_users_cannot_touch_each_others_sessions(client, auth, fake_engine):
    sess = client.post("/api/v1/protection/sessions", json={"url": "https://x.com"}, headers=auth).json()
    from tests.conftest import register_and_login
    other = register_and_login(client, email="ravi@example.com")
    h2 = {"Authorization": f"Bearer {other['access_token']}"}
    assert client.get(f"/api/v1/history/{sess['id']}", headers=h2).status_code == 404
    r = client.post("/api/v1/detection/analyze/batch",
                    json={"items": [{"id": "1", "text": "hi"}], "session_id": sess["id"]}, headers=h2)
    assert r.status_code == 404


def test_excluded_domain_and_bad_url(client, auth):
    client.patch("/api/v1/settings", json={"excluded_domains": ["bank.com"]}, headers=auth)
    assert client.post("/api/v1/protection/sessions", json={"url": "https://bank.com/login"}, headers=auth).status_code == 409
    assert client.post("/api/v1/protection/sessions", json={"url": "file:///etc/passwd"}, headers=auth).status_code == 422


def test_health(client):
    h = client.get("/api/v1/health").json()
    assert h["status"] == "ok" and h["engine"]["status"] == "unconfigured" and h["cache_backend"] == "memory"


def test_cors_origins_parse_from_comma_separated_env(monkeypatch):
    from app.core.config import Settings

    monkeypatch.setenv("CORS_ORIGINS", "http://localhost:3000, https://cdd.example")
    assert Settings(_env_file=None).cors_origins == ["http://localhost:3000", "https://cdd.example"]


def test_neon_style_urls_use_psycopg3(monkeypatch):
    from app.core.config import Settings

    neon = "postgresql://u:p@ep-cool-1234-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require"
    monkeypatch.setenv("DATABASE_URL", neon)
    assert Settings(_env_file=None).database_url.startswith("postgresql+psycopg://u:p@ep-cool-1234-pooler")
    monkeypatch.setenv("DATABASE_URL", "postgres://u:p@h/db")
    assert Settings(_env_file=None).database_url == "postgresql+psycopg://u:p@h/db"
