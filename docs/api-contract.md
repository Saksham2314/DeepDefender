# CDD API contract (v1)

Base: `/api/v1`. JSON in/out. Authenticated endpoints need `Authorization: Bearer <access_token>`.
Types mirror `packages/shared-types/src/index.ts` and `apps/api/app/schemas/*.py`.
Interactive docs: `http://localhost:8080/docs`.

## Errors

Every error uses one envelope:

```json
{ "error": { "code": "engine_unconfigured", "message": "…", "request_id": "uuid" } }
```

| Status | Typical `code` |
|---|---|
| 401 | `unauthorized`, `token_invalid`, `invalid_credentials`, `refresh_invalid`, `refresh_reused`, `refresh_expired` |
| 404 | `session_not_found`, `device_not_found` |
| 409 | `email_taken`, `engine_not_available`, `domain_excluded`, `too_many_devices` |
| 422 | `validation_error` (+ `fields`), `text_too_long`, `batch_too_large`, `duplicate_ids`, `invalid_url` |
| 429 | `rate_limited`, `engine_rate_limited` (with `Retry-After`) |
| 502–504 | `engine_refusal`, `engine_truncated`, `engine_invalid_output`, `engine_incomplete`, `engine_unavailable`, `engine_timeout` |
| 503 | `engine_unconfigured` (no `ANTHROPIC_API_KEY`), `engine_auth_failed`, `engine_unreachable` |

## Auth

| Method | Path | Body | Response |
|---|---|---|---|
| POST | `/auth/register` | `{email, password (≥10), display_name?}` | `201 User` |
| POST | `/auth/login` | `{email, password, client: "web"\|"extension"}` | `TokenPair`; web: refresh token only in the `cdd_rt` httpOnly cookie (`refresh_token: null`) |
| POST | `/auth/refresh` | `{refresh_token?}` (or the cookie) | `TokenPair` (rotated) |
| POST | `/auth/logout` | `{refresh_token?}` (or the cookie) | `204` |
| POST | `/auth/password-reset/request` | `{email}` | `202 {status, email_delivery}` (always 202) |
| POST | `/auth/password-reset/confirm` | `{token, new_password}` | `204`, revokes all sessions |

`TokenPair = {access_token, refresh_token, token_type: "bearer", expires_in}`

## Users & settings

| Method | Path | Notes |
|---|---|---|
| GET | `/users/me` | `User {id, email, display_name, created_at}` |
| GET | `/settings` | `UserSettings` |
| PATCH | `/settings` | partial `UserSettings`; unknown fields → 422; `engine` other than `claude` → 409 |

`UserSettings = {protection_enabled, engine, oag_masking_mode: "glitch"|"blackout"|"blur", cag_treatment: "translucent"|"indicator_only", allow_reveal, remember_cag_dismissals, guardian_enabled, guardian_voice_enabled, reduced_motion, ocr_enabled, store_history, excluded_domains: string[], updated_at}`

## Detection

| Method | Path | Body |
|---|---|---|
| GET | `/detection/engines` | (none) → `EngineInfo[]` (`claude`: `active`\|`unconfigured`; `cdd_native`, `hybrid`: `coming_soon`) |
| POST | `/detection/analyze` | `{text, engine?: "claude", source?: "lab"}` → `DetectionResult` |
| POST | `/detection/analyze/batch` | `{items: [{id, text}], engine?, source?: "extension_dom"\|"extension_ocr"\|"lab", session_id?}` → `{engine, model, results: [DetectionResult & {id}], processing_time_ms}` |

```json
{
  "request_id": "6d0c…",
  "engine": "claude",
  "model": "claude-opus-5-5",
  "classification": "OAG",
  "confidence": 0.94,
  "reasoning_category": "targeted_abuse",
  "rationale": "Direct insult aimed at the reader.",
  "detected_spans": [{ "start": 23, "end": 30, "text": "chutiya", "category": "profanity", "confidence": 0.95 }],
  "recommended_action": "GLITCH_BLACKOUT",
  "processing_time_ms": 812
}
```

*(Illustrative shape, not real model output.)*

* `classification`: `NAG` | `OAG` | `CAG`; `recommended_action`: `NONE` | `GLITCH_BLACKOUT` | `TRANSLUCENT` (fixed per class).
* **Offsets are Unicode code points** into the submitted text (end exclusive). JavaScript must convert with `codePointToUtf16Offset()` (shared-types) / `cpToUtf16()` (extension) before slicing.
* Every span's `text` equals the input at those offsets: spans the server cannot locate are dropped. NAG never has spans. A non-NAG result **may have zero spans**; clients must then not conceal the whole text.
* `confidence` values are the model's own estimates (model-reported), not measured accuracy.

## Protection sessions, history, analytics

| Method | Path | Notes |
|---|---|---|
| POST | `/protection/sessions` | `{url, device_id?}` → `201 ProtectionSession` (hostname only is stored); `409 domain_excluded` |
| PATCH | `/protection/sessions/{id}` | `{delta?: {oag_concealed, cag_revealed}, ended?, ocr_used?}`; deltas are capped by server-side detections |
| GET | `/history?limit&offset&website` | `Page<ProtectionSession>` |
| GET | `/history/{id}` | session + `events` (metadata only) |
| DELETE | `/history` | erase sessions, events and analytics → `204` |
| GET | `/analytics/overview?days=1..90` | `{protected_websites, protection_sessions, totals, oag_concealed, cag_revealed, current_engine, extension_connected, daily[]}` |
| GET | `/analytics/websites` | `WebsiteStat[]` |

`ProtectionSession = {id, website, engine, started_at, ended_at, counts: {nag, cag, oag}, oag_concealed, cag_revealed, ocr_used}`. Class counts come only from server-side detection results; the client can only report concealments and reveals, and those are capped.

## Extension

| Method | Path | Notes |
|---|---|---|
| POST | `/extension/register` | `{name, browser, extension_version}` → `201 ExtensionDevice` (max 10 active) |
| GET | `/extension/status` | `{connected, devices, engine}`; with `X-CDD-Device: <id>` it doubles as a heartbeat (connected = seen in the last 10 min) |
| DELETE | `/extension/devices/{id}` | revoke a device |

## Meta

`GET /health` → `{status, version, engine: {id, status, model}, cache_backend: "redis"|"memory", database}`
