"""/api/v1/users, /api/v1/settings, /api/v1/extension."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Request, Response, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import ApiError
from app.db.models import ExtensionDevice, User, UserSettings
from app.db.session import get_db
from app.deps import current_user
from app.engines.registry import engine_info, user_engine
from app.schemas.account import (
    DeviceOut, DeviceRegisterRequest, ExtensionStatusOut, SettingsOut, SettingsPatch, UserOut,
)
from app.schemas.detection import EngineInfoOut

users = APIRouter(prefix="/api/v1/users", tags=["users"])
settings_router = APIRouter(prefix="/api/v1/settings", tags=["settings"])
extension = APIRouter(prefix="/api/v1/extension", tags=["extension"])

CONNECTED_WINDOW = timedelta(minutes=10)


def _settings_of(db: Session, user: User) -> UserSettings:
    if user.settings is None:
        user.settings = UserSettings(excluded_domains=[])
        db.commit()
    return user.settings


@users.get("/me", response_model=UserOut)
def me(user: User = Depends(current_user)):
    return user


@settings_router.get("", response_model=SettingsOut)
def get_settings_(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return _settings_of(db, user)


@settings_router.patch("", response_model=SettingsOut)
def patch_settings(body: SettingsPatch, user: User = Depends(current_user), db: Session = Depends(get_db)):
    s = _settings_of(db, user)
    changes = body.model_dump(exclude_unset=True)
    if changes.get("engine") not in (None, "claude"):
        # Engine preferences never silently change: engines that are not running are refused.
        info = engine_info(changes["engine"])
        if info.status != "active":
            raise ApiError(409, "engine_not_available", f"{info.name} is not available on this server.")
    for key, value in changes.items():
        if value is not None:
            setattr(s, key, value)
    s.updated_at = datetime.now(timezone.utc)
    db.commit()
    return s


# --- extension -------------------------------------------------------------------

def _aware(dt):
    return dt if dt is None or dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _active_devices(db: Session, user: User) -> list[ExtensionDevice]:
    return list(db.scalars(select(ExtensionDevice).where(
        ExtensionDevice.user_id == user.id, ExtensionDevice.revoked_at.is_(None)).order_by(ExtensionDevice.created_at.desc())))


def extension_connected(db: Session, user: User) -> bool:
    cutoff = datetime.now(timezone.utc) - CONNECTED_WINDOW
    return any(d.last_seen_at and _aware(d.last_seen_at) >= cutoff for d in _active_devices(db, user))


@extension.post("/register", response_model=DeviceOut, status_code=status.HTTP_201_CREATED)
def register_device(body: DeviceRegisterRequest, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if len(_active_devices(db, user)) >= 10:
        raise ApiError(409, "too_many_devices", "Remove an existing device before adding another (max 10).")
    dev = ExtensionDevice(user_id=user.id, name=body.name.strip(), browser=body.browser,
                          extension_version=body.extension_version, last_seen_at=datetime.now(timezone.utc))
    db.add(dev)
    db.commit()
    return dev


@extension.get("/status", response_model=ExtensionStatusOut)
def extension_status(request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)):
    # The extension identifies itself with X-CDD-Device; that call doubles as a heartbeat.
    device_id = request.headers.get("x-cdd-device")
    if device_id:
        dev = db.get(ExtensionDevice, device_id)
        if dev and dev.user_id == user.id and dev.revoked_at is None:
            dev.last_seen_at = datetime.now(timezone.utc)
            db.commit()
    info = engine_info(user_engine(user))
    return ExtensionStatusOut(connected=extension_connected(db, user), devices=_active_devices(db, user),
                              engine=EngineInfoOut(**info.__dict__))


@extension.delete("/devices/{device_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_device(device_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    dev = db.get(ExtensionDevice, device_id)
    if dev is None or dev.user_id != user.id or dev.revoked_at is not None:
        raise ApiError(404, "device_not_found", "Device not found.")
    dev.revoked_at = datetime.now(timezone.utc)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
