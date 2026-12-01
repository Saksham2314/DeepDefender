"""/api/v1/auth: register, login, refresh (rotating), logout, password reset.

Refresh tokens are opaque, stored hashed, rotated on every use, and a
reused (already-rotated) token revokes the user's whole token family.
The web client receives its refresh token only as an httpOnly cookie; the
extension receives it in the body and keeps it in chrome.storage.
"""

from __future__ import annotations

import logging
import secrets
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, BackgroundTasks, Depends, Request, Response, status
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.core import ratelimit
from app.core.config import get_settings
from app.core.errors import ApiError
from app.core.security import (
    create_access_token, hash_password, hash_refresh_token, new_refresh_token, verify_password,
)
from app.db.models import PasswordResetToken, RefreshToken, User, UserSettings
from app.db.session import get_db
from app.services.email import send_password_reset
from app.schemas.account import LoginRequest, RefreshRequest, RegisterRequest, TokenPair, UserOut
from pydantic import BaseModel, EmailStr, Field

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])
logger = logging.getLogger("cdd.auth")

COOKIE = "cdd_rt"
COOKIE_PATH = "/api/v1/auth"
# Non-secret marker readable by the web app: "a refresh cookie exists", so
# signed-out visitors don't fire a refresh request that can only fail.
SESSION_HINT = "cdd_session"


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _aware(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


REUSE_GRACE = timedelta(seconds=30)


def _within_grace(row: RefreshToken) -> bool:
    """A rotated token replayed within 30s, whose successor was never used."""
    if row.revoked_at is None or row.replaced_by_id is None:
        return False
    return _now() - _aware(row.revoked_at) <= REUSE_GRACE


def _issue(db: Session, user: User, client: str, device_id: str | None = None) -> tuple[TokenPair, str]:
    s = get_settings()
    access, expires_in = create_access_token(user.id)
    token, token_hash = new_refresh_token()
    row = RefreshToken(user_id=user.id, token_hash=token_hash, client=client, device_id=device_id,
                       expires_at=_now() + timedelta(days=s.refresh_token_days))
    db.add(row)
    db.flush()
    return TokenPair(access_token=access, refresh_token=token if client == "extension" else None,
                     expires_in=expires_in), token


def _set_cookie(resp: Response, token: str) -> None:
    s = get_settings()
    resp.set_cookie(COOKIE, token, max_age=s.refresh_token_days * 86400, httponly=True,
                    secure=s.cookie_secure, samesite="strict", path=COOKIE_PATH)
    resp.set_cookie(SESSION_HINT, "1", max_age=s.refresh_token_days * 86400, httponly=False,
                    secure=s.cookie_secure, samesite="strict", path="/")


def _clear_cookie(resp: Response) -> None:
    resp.delete_cookie(COOKIE, path=COOKIE_PATH)
    resp.delete_cookie(SESSION_HINT, path="/")


@router.post("/register", response_model=UserOut, status_code=status.HTTP_201_CREATED)
def register(body: RegisterRequest, request: Request, db: Session = Depends(get_db)):
    s = get_settings()
    ratelimit.enforce("register", ratelimit.client_ip(request), s.rate_limit_auth_per_min)
    email = body.email.lower()
    if db.scalar(select(User).where(User.email == email)):
        raise ApiError(409, "email_taken", "An account with this email already exists.")
    user = User(email=email, password_hash=hash_password(body.password),
                display_name=(body.display_name or "").strip() or None)
    user.settings = UserSettings(excluded_domains=[])
    db.add(user)
    db.commit()
    return user


@router.post("/login", response_model=TokenPair)
def login(body: LoginRequest, request: Request, response: Response, db: Session = Depends(get_db)):
    s = get_settings()
    email = body.email.lower()
    ratelimit.enforce("login", f"{ratelimit.client_ip(request)}:{email}", s.rate_limit_auth_per_min)
    user = db.scalar(select(User).where(User.email == email))
    if user is None or not user.is_active or not verify_password(body.password, user.password_hash):
        raise ApiError(401, "invalid_credentials", "Email or password is incorrect.")
    pair, token = _issue(db, user, body.client)
    db.commit()
    if body.client == "web":
        _set_cookie(response, token)
    return pair


@router.post("/refresh", response_model=TokenPair)
def refresh(request: Request, response: Response, body: RefreshRequest | None = None, db: Session = Depends(get_db)):
    s = get_settings()
    token = (body.refresh_token if body else None) or request.cookies.get(COOKIE)
    # Limit per session, not per IP: behind a proxy many users can share one IP.
    identity = hash_refresh_token(token)[:24] if token else ratelimit.client_ip(request)
    ratelimit.enforce("refresh", identity, s.rate_limit_auth_per_min * 6)
    if not token:
        raise ApiError(401, "refresh_missing", "No refresh token provided.")
    row = db.scalar(select(RefreshToken).where(RefreshToken.token_hash == hash_refresh_token(token)))
    if row is None:
        _clear_cookie(response)
        raise ApiError(401, "refresh_invalid", "Refresh token is invalid.")
    if row.revoked_at is not None and _within_grace(row):
        # The client lost the response that carried the rotated token (e.g. the
        # page navigated away mid-refresh). Within a short grace window, hand
        # out a fresh pair and retire the unused successor instead of treating
        # it as theft.
        successor = db.get(RefreshToken, row.replaced_by_id)
        if successor is not None and successor.revoked_at is None:  # successor never used
            successor.revoked_at = _now()
            row.revoked_at = None
    if row.revoked_at is not None:
        # Reuse of a rotated token: assume theft, revoke every session of this user.
        db.execute(update(RefreshToken).where(RefreshToken.user_id == row.user_id, RefreshToken.revoked_at.is_(None))
                   .values(revoked_at=_now()))
        db.commit()
        logger.warning("Refresh token reuse detected for user %s; all sessions revoked.", row.user_id)
        raise ApiError(401, "refresh_reused", "Session expired. Please sign in again.")
    if _aware(row.expires_at) <= _now():
        raise ApiError(401, "refresh_expired", "Session expired. Please sign in again.")
    user = db.get(User, row.user_id)
    if user is None or not user.is_active:
        raise ApiError(401, "unauthorized", "Account not found or disabled.")

    pair, new_token = _issue(db, user, row.client, row.device_id)
    row.revoked_at = _now()
    row.replaced_by_id = db.scalar(select(RefreshToken.id).where(RefreshToken.token_hash == hash_refresh_token(new_token)))
    db.commit()
    if row.client == "web":
        _set_cookie(response, new_token)
    return pair


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(request: Request, response: Response, body: RefreshRequest | None = None, db: Session = Depends(get_db)):
    token = (body.refresh_token if body else None) or request.cookies.get(COOKIE)
    if token:
        row = db.scalar(select(RefreshToken).where(RefreshToken.token_hash == hash_refresh_token(token)))
        if row and row.revoked_at is None:
            row.revoked_at = _now()
            db.commit()
    _clear_cookie(response)
    response.status_code = status.HTTP_204_NO_CONTENT
    return response


# --- password reset -------------------------------------------------------------

class ResetRequest(BaseModel):
    email: EmailStr


class ResetConfirm(BaseModel):
    token: str = Field(..., min_length=20, max_length=200)
    new_password: str = Field(..., min_length=10, max_length=256)


@router.post("/password-reset/request", status_code=status.HTTP_202_ACCEPTED)
def password_reset_request(body: ResetRequest, request: Request, background: BackgroundTasks, db: Session = Depends(get_db)):
    """Always 202 (no account enumeration). With SMTP configured the link is
    emailed; otherwise, in development only, it is written to the server log."""
    s = get_settings()
    ratelimit.enforce("reset", ratelimit.client_ip(request), s.rate_limit_auth_per_min)
    user = db.scalar(select(User).where(User.email == body.email.lower()))
    if user is not None:
        token = secrets.token_urlsafe(32)
        db.add(PasswordResetToken(user_id=user.id, token_hash=hash_refresh_token(token),
                                  expires_at=_now() + timedelta(minutes=30)))
        db.commit()
        if s.smtp_configured:
            background.add_task(send_password_reset, user.email, token)
        elif s.environment == "development":
            logger.warning("[dev] Password reset link: %s/reset-password?token=%s", s.web_base_url, token)
        else:
            logger.error("Password reset requested but SMTP is not configured.")
    return {"status": "accepted", "email_delivery": "sent" if s.smtp_configured else "not_configured"}


@router.post("/password-reset/confirm", status_code=status.HTTP_204_NO_CONTENT)
def password_reset_confirm(body: ResetConfirm, db: Session = Depends(get_db)):
    row = db.scalar(select(PasswordResetToken).where(PasswordResetToken.token_hash == hash_refresh_token(body.token)))
    if row is None or row.used_at is not None or _aware(row.expires_at) <= _now():
        raise ApiError(400, "reset_invalid", "This reset link is invalid or has expired.")
    user = db.get(User, row.user_id)
    user.password_hash = hash_password(body.new_password)
    row.used_at = _now()
    db.execute(update(RefreshToken).where(RefreshToken.user_id == user.id, RefreshToken.revoked_at.is_(None))
               .values(revoked_at=_now()))
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
