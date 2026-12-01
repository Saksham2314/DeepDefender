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
    set_cookie = r.headers["set-cookie"].lower()
    assert "cdd_rt=" in set_cookie and "httponly" in set_cookie and "samesite=strict" in set_cookie
    client.cookies.set("cdd_rt", r.cookies.get("cdd_rt"), path="/api/v1/auth")
    r2 = client.post("/api/v1/auth/refresh")
    assert r2.status_code == 200 and r2.json()["access_token"]
    r3 = client.post("/api/v1/auth/logout")
    assert r3.status_code == 204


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
