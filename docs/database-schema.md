# CDD database schema

SQLAlchemy models: `apps/api/app/db/models.py`. Migrations: `apps/api/alembic/versions/` (`0001_initial_schema`).
PostgreSQL in docker-compose/production; SQLite for local development and tests (same migration).
Primary keys are UUID strings; timestamps are timezone-aware UTC.

**No table stores webpage text.** The only page-derived data is the hostname and numeric metadata.

| Table | Purpose | Key columns |
|---|---|---|
| `users` | accounts | `email` (unique), `password_hash` (bcrypt over SHA-256), `display_name`, `is_active` |
| `refresh_tokens` | rotating refresh tokens | `token_hash` (SHA-256, unique), `client` (`web`/`extension`), `device_id`, `expires_at`, `revoked_at`, `replaced_by_id` (rotation chain) |
| `password_reset_tokens` | single-use, 30-min reset links | `token_hash` (unique), `expires_at`, `used_at` |
| `user_settings` | 1:1 preferences | `protection_enabled`, `engine`, `oag_masking_mode`, `cag_treatment`, `allow_reveal`, `remember_cag_dismissals`, `guardian_enabled`, `guardian_voice_enabled`, `reduced_motion`, `ocr_enabled`, `store_history`, `excluded_domains` (JSON) |
| `extension_devices` | registered browsers | `name`, `browser`, `extension_version`, `last_seen_at`, `revoked_at` |
| `websites` | domain registry | `domain` (unique, hostname only) |
| `protection_sessions` | one protected page view | `user_id`, `website_id`, `device_id`, `engine`, `model`, `started_at`, `ended_at`, `nag_count`, `cag_count`, `oag_count`, `oag_concealed`, `cag_revealed`, `ocr_used` |
| `detection_events` | one classified segment (only if `store_history`) | `session_id`, `website_id`, `request_id`, `engine`, `model`, `source`, `classification`, `confidence`, `reasoning_category`, `span_count`, `text_length`, `processing_time_ms` |
| `daily_analytics` | per user × website × day aggregates | unique (`user_id`, `website_id`, `day`); `sessions`, `nag_count`, `cag_count`, `oag_count`, `oag_concealed`, `cag_revealed` |

`password_reset_tokens` is a ninth table beyond the eight in the original brief: the forgot-password page needed somewhere to keep single-use reset tokens.

## Relationships

```
users 1─1 user_settings
users 1─* refresh_tokens *─0..1 extension_devices
users 1─* extension_devices
users 1─* protection_sessions *─1 websites
protection_sessions 1─* detection_events
users 1─* daily_analytics *─1 websites
```

Deleting a user cascades to everything they own. `DELETE /api/v1/history` removes a user's
`detection_events`, `protection_sessions` and `daily_analytics`.

## Indexes

`users.email`, `refresh_tokens.user_id`, `password_reset_tokens.user_id`, `extension_devices.user_id`,
`websites.domain`, `protection_sessions(user_id, started_at)`, `protection_sessions.website_id`,
`detection_events(user_id, created_at)`, `detection_events.session_id`, `daily_analytics.user_id`.

## Redis

Used when `REDIS_URL` is set (docker-compose), with an in-process fallback otherwise:

* `rl:<bucket>:<identity>:<minute>`: fixed-window rate-limit counters (61 s TTL).
* `det:<sha256>`: detection results for identical text, 10 min TTL (`DETECTION_CACHE_TTL_S`, `0` disables). Keys are hashes; values hold the verdict and the short quoted spans, which expire on their own.
