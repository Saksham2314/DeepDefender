from tests.conftest import register_and_login


def test_register_validation_and_duplicates(client):
    r = client.post("/api/v1/auth/register", json={"email": "bad", "password": "short"})
    assert r.status_code == 422
    assert r.json()["error"]["code"] == "validation_error"
    register_and_login(client)
    r = client.post("/api/v1/auth/register", json={"email": "ASHA@example.com", "password": "another-password-1"})
    assert r.status_code == 409 and r.json()["error"]["code"] == "email_taken"


def test_login_wrong_password(client):
    register_and_login(client)
    r = client.post("/api/v1/auth/login", json={"email": "asha@example.com", "password": "nope-nope-nope"})
    assert r.status_code == 401 and r.json()["error"]["code"] == "invalid_credentials"


def test_extension_refresh_rotation_and_reuse_detection(client):
    tokens = register_and_login(client)
    first = tokens["refresh_token"]
    assert first
    second = client.post("/api/v1/auth/refresh", json={"refresh_token": first}).json()["refresh_token"]
    assert second and second != first
    third = client.post("/api/v1/auth/refresh", json={"refresh_token": second}).json()["refresh_token"]
    assert third
    # `first`'s successor has been used: replaying `first` is theft -> family revoked.
    r = client.post("/api/v1/auth/refresh", json={"refresh_token": first})
    assert r.status_code == 401 and r.json()["error"]["code"] == "refresh_reused"
    r = client.post("/api/v1/auth/refresh", json={"refresh_token": third})
    assert r.status_code == 401


def test_lost_refresh_response_is_recovered_within_grace(client):
    """Client never received the rotated token (navigated away mid-refresh)."""
    first = register_and_login(client)["refresh_token"]
    lost = client.post("/api/v1/auth/refresh", json={"refresh_token": first}).json()["refresh_token"]
    r = client.post("/api/v1/auth/refresh", json={"refresh_token": first})
    assert r.status_code == 200 and r.json()["refresh_token"]
    # The unused successor was retired, the new one works.
    assert client.post("/api/v1/auth/refresh", json={"refresh_token": lost}).status_code == 401


def test_replay_outside_grace_is_reuse(client, monkeypatch):
    from datetime import timedelta

    from app.routers import auth as auth_router

    monkeypatch.setattr(auth_router, "REUSE_GRACE", timedelta(seconds=-1))
    first = register_and_login(client)["refresh_token"]
    client.post("/api/v1/auth/refresh", json={"refresh_token": first})
    r = client.post("/api/v1/auth/refresh", json={"refresh_token": first})
    assert r.status_code == 401 and r.json()["error"]["code"] == "refresh_reused"


def test_web_login_uses_httponly_cookie(client):
    client.post("/api/v1/auth/register", json={"email": "w@example.com", "password": "correct-horse-battery"})
    r = client.post("/api/v1/auth/login", json={"email": "w@example.com", "password": "correct-horse-battery", "client": "web"})
    assert r.status_code == 200
    assert r.json()["refresh_token"] is None
    cookies = {c.split("=", 1)[0]: c.lower() for c in r.headers.get_list("set-cookie")}
    assert "httponly" in cookies["cdd_rt"] and "samesite=strict" in cookies["cdd_rt"]
    # The session marker is readable by JS and carries no secret.
    assert cookies["cdd_session"].startswith("cdd_session=1;") and "httponly" not in cookies["cdd_session"]
    client.cookies.set("cdd_rt", r.cookies.get("cdd_rt"), path="/api/v1/auth")
    r2 = client.post("/api/v1/auth/refresh")
    assert r2.status_code == 200 and r2.json()["access_token"]
    r3 = client.post("/api/v1/auth/logout")
    assert r3.status_code == 204
    cleared = " ".join(r3.headers.get_list("set-cookie"))
    assert "cdd_rt=" in cleared and "cdd_session=" in cleared


def test_me_requires_valid_token(client, auth):
    assert client.get("/api/v1/users/me").status_code == 401
    assert client.get("/api/v1/users/me", headers={"Authorization": "Bearer garbage"}).status_code == 401
    r = client.get("/api/v1/users/me", headers=auth)
    assert r.status_code == 200 and r.json()["email"] == "asha@example.com"
    assert "password_hash" not in r.json()


def test_password_reset_flow(client, caplog):
    register_and_login(client)
    r = client.post("/api/v1/auth/password-reset/request", json={"email": "nobody@example.com"})
    assert r.status_code == 202  # no account enumeration
    r = client.post("/api/v1/auth/password-reset/confirm", json={"token": "x" * 30, "new_password": "brand-new-password"})
    assert r.status_code == 400


def test_password_reset_email_full_flow(client, monkeypatch):
    """SMTP configured: the email carries a working single-use link."""
    import smtplib

    from app.core.config import get_settings

    sent = []

    class FakeSMTP:
        def __init__(self, host, port, timeout=None):
            sent.append({"host": host, "port": port})

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def starttls(self, context=None):
            sent[-1]["tls"] = True

        def login(self, u, p):
            sent[-1]["login"] = u

        def send_message(self, msg):
            sent[-1]["to"] = msg["To"]
            sent[-1]["body"] = msg.get_content()

    monkeypatch.setattr(smtplib, "SMTP", FakeSMTP)
    s = get_settings()
    monkeypatch.setattr(s, "smtp_host", "smtp.example.com")
    monkeypatch.setattr(s, "smtp_user", "mailer")
    register_and_login(client, email="reset@example.com")
    r = client.post("/api/v1/auth/password-reset/request", json={"email": "reset@example.com"})
    assert r.status_code == 202 and r.json()["email_delivery"] == "sent"
    assert sent and sent[0]["to"] == "reset@example.com" and sent[0]["tls"] and sent[0]["login"] == "mailer"
    token = sent[0]["body"].split("token=")[1].split()[0]
    r = client.post("/api/v1/auth/password-reset/confirm", json={"token": token, "new_password": "a-brand-new-password"})
    assert r.status_code == 204
    r = client.post("/api/v1/auth/password-reset/confirm", json={"token": token, "new_password": "another-new-password"})
    assert r.status_code == 400  # single use
    r = client.post("/api/v1/auth/login", json={"email": "reset@example.com", "password": "a-brand-new-password"})
    assert r.status_code == 200


def test_production_refuses_unsafe_settings():
    import pytest
    from pydantic import ValidationError

    from app.core.config import Settings

    pg = "postgresql://u:p@host/db"
    with pytest.raises(ValidationError, match="JWT_SECRET"):
        Settings(_env_file=None, CDD_ENV="production", JWT_SECRET="dev-only-change-me-dev-only-change-me", DATABASE_URL=pg)
    with pytest.raises(ValidationError, match="PostgreSQL"):
        Settings(_env_file=None, CDD_ENV="production", JWT_SECRET="x" * 48, DATABASE_URL="sqlite:///x.db")
    ok = Settings(_env_file=None, CDD_ENV="production", JWT_SECRET="x" * 48, DATABASE_URL=pg)
    assert ok.database_url.startswith("postgresql+psycopg://")


def test_client_ip_uses_forwarded_header_only_when_trusted(monkeypatch):
    from starlette.requests import Request

    from app.core import ratelimit
    from app.core.config import Settings

    req = Request({"type": "http", "headers": [(b"x-forwarded-for", b"203.0.113.7, 10.0.0.1")],
                   "client": ("10.0.0.1", 1234)})
    monkeypatch.setattr(ratelimit, "get_settings", lambda: Settings(_env_file=None))
    assert ratelimit.client_ip(req) == "10.0.0.1"
    monkeypatch.setattr(ratelimit, "get_settings", lambda: Settings(_env_file=None, TRUST_PROXY_HEADERS="true"))
    assert ratelimit.client_ip(req) == "203.0.113.7"


def test_refresh_rate_limit_is_per_session_not_per_ip(client):
    # Many web users behind one proxy IP must not exhaust a shared refresh budget.
    from app.core.config import get_settings

    limit = get_settings().rate_limit_auth_per_min * 6
    for _ in range(limit + 5):
        r = client.post("/api/v1/auth/refresh", json={"refresh_token": "bogus-token"})
        assert r.status_code in (401, 429)
    r = client.post("/api/v1/auth/refresh", json={"refresh_token": "another-bogus-token"})
    assert r.status_code == 401
