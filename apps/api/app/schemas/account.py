"""Auth, user, settings and extension-device schemas."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator

from app.schemas.detection import EngineId, EngineInfoOut

MaskingMode = Literal["glitch", "blackout", "blur"]
CagTreatment = Literal["translucent", "indicator_only"]


class RegisterRequest(BaseModel):
    email: EmailStr
    password: str = Field(..., min_length=10, max_length=256)
    display_name: str | None = Field(None, max_length=80)


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(..., min_length=1, max_length=256)
    # "web": refresh token only in an httpOnly cookie; "extension": in the body.
    client: Literal["web", "extension"] = "web"


class RefreshRequest(BaseModel):
    refresh_token: str | None = None


class TokenPair(BaseModel):
    access_token: str
    refresh_token: str | None
    token_type: Literal["bearer"] = "bearer"
    expires_in: int


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    email: str
    display_name: str | None
    created_at: datetime


class SettingsOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    protection_enabled: bool
    engine: EngineId
    oag_masking_mode: MaskingMode
    cag_treatment: CagTreatment
    allow_reveal: bool
    remember_cag_dismissals: bool
    guardian_enabled: bool
    guardian_voice_enabled: bool
    reduced_motion: bool
    ocr_enabled: bool
    mask_profanity: bool
    block_explicit_images: bool
    store_history: bool
    excluded_domains: list[str]
    updated_at: datetime


class SettingsPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    protection_enabled: bool | None = None
    engine: EngineId | None = None
    oag_masking_mode: MaskingMode | None = None
    cag_treatment: CagTreatment | None = None
    allow_reveal: bool | None = None
    remember_cag_dismissals: bool | None = None
    guardian_enabled: bool | None = None
    guardian_voice_enabled: bool | None = None
    reduced_motion: bool | None = None
    ocr_enabled: bool | None = None
    mask_profanity: bool | None = None
    block_explicit_images: bool | None = None
    store_history: bool | None = None
    excluded_domains: list[str] | None = Field(None, max_length=200)

    @field_validator("excluded_domains")
    @classmethod
    def _clean_domains(cls, v):
        if v is None:
            return v
        out = []
        for d in v:
            d = d.strip().lower().removeprefix("https://").removeprefix("http://").split("/")[0]
            if d and len(d) <= 253 and d not in out:
                out.append(d)
        return out


class DeviceRegisterRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=80)
    browser: str = Field("chrome", max_length=40)
    extension_version: str = Field("0.0.0", max_length=20)


class DeviceOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    name: str
    browser: str
    extension_version: str
    last_seen_at: datetime | None
    created_at: datetime


class ExtensionStatusOut(BaseModel):
    connected: bool
    devices: list[DeviceOut]
    engine: EngineInfoOut
