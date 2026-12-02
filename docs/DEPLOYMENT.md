# Running and deploying CDD without Docker

## Local development

```bash
npm install
cd apps/api && python -m venv .venv && .venv/Scripts/pip install -r requirements.txt && cd ../..
cp .env.example apps/api/.env      # set ANTHROPIC_API_KEY, JWT_SECRET (and DATABASE_URL for Neon)
npm run dev                        # migrates, then runs API :8080 + web :3000
```

## Live deployment: Vercel (web + API) and Neon

| | Vercel project | URL | Root |
|---|---|---|---|
| Web | `codemix-deepdefender` | https://codemix-deepdefender.vercel.app | `apps/web` (deployed from the repo root; `.vercelignore` uploads only the workspace manifests, `apps/web`, `packages/`) |
| API | `codemix-deepdefender-api` | https://codemix-deepdefender-api.vercel.app | `apps/api` (framework preset **FastAPI**, region `sin1` next to the Neon database in `ap-southeast-1`) |

* The web project's `CDD_API_ORIGIN` points at the API; browsers only ever talk to the web origin (`/api/v1` is proxied), so the refresh cookie stays first-party.
* The API's build step (`apps/api/vercel_build.py`) runs `alembic upgrade head` against Neon's direct endpoint (`DATABASE_URL_UNPOOLED`, set by the Neon integration) before every deploy.
* API production variables: `CDD_ENV=production`, `JWT_SECRET`, `ANTHROPIC_API_KEY`, `COOKIE_SECURE=true`, `TRUST_PROXY_HEADERS=true`, `CORS_ORIGINS`, `WEB_BASE_URL`, plus the Neon integration's `DATABASE_URL*`. In production the API refuses to start without a real `JWT_SECRET` or with SQLite.
* Redeploy: `cd apps/api && npx vercel deploy --prod` (API) and `npx vercel deploy --prod` from the repo root (web).
* The extension download is served by the website itself (`/download`, file `/downloads/cdd-extension.zip`). Run `npm run package:extension` before deploying the web app after any extension change; the zip is a build output (git-ignored) uploaded with the deploy. GitHub releases remain the backup download.

## Database: Neon (serverless PostgreSQL)

1. Create a project at https://neon.tech (free tier is enough) and a database (default `neondb`).
2. In **Connect**, copy two connection strings:
   * the **pooled** one (host contains `-pooler`) → `DATABASE_URL`
   * the **direct** one → `MIGRATION_DATABASE_URL` (migrations should not go through PgBouncer)
3. Paste both into `apps/api/.env` exactly as Neon shows them (`postgresql://…?sslmode=require`). The API switches them to the psycopg 3 driver itself.
4. `npm run dev` (or `cd apps/api && .venv/Scripts/alembic upgrade head`) creates the tables.

The engine is configured for Neon's pooler (no server-side prepared statements) and for computes that suspend when idle (`pool_pre_ping`, `pool_recycle=300`). The full API test suite passes on PostgreSQL. To run it against your own database:
`CDD_TEST_DATABASE_URL=postgresql+psycopg://… .venv/Scripts/python -m pytest -q` (use an empty, throwaway database: the tests drop and recreate tables).

Any other managed Postgres (Supabase, Railway, Render, Azure, RDS) works the same way via `DATABASE_URL`.

**Redis is optional.** Without `REDIS_URL` the API uses an in-process store for rate limits and the detection cache. That is fine for a single API instance; for several instances, add Upstash (`REDIS_URL=rediss://…`).

## Email

Set `SMTP_HOST/PORT/USER/PASSWORD/FROM` (Brevo, Resend, Mailgun, SES, Gmail app password…) and `WEB_BASE_URL` (where the reset link points). Port 465 uses implicit TLS; others use STARTTLS.

## Production checklist

| Setting | Value |
|---|---|
| `CDD_ENV` | `production` (disables logging reset links) |
| `JWT_SECRET` | 48+ random bytes, unique per environment |
| `COOKIE_SECURE` | `true` (HTTPS only) |
| `CORS_ORIGINS` | your web origin(s), comma-separated |
| `DATABASE_URL` / `MIGRATION_DATABASE_URL` | Neon pooled / direct |
| `ANTHROPIC_API_KEY` | from a dedicated key; rotate if exposed |
| `WEB_BASE_URL`, `SMTP_*` | for password reset |

Suggested hosting (no Docker required):
* **API**: Render / Railway / Fly.io Python service.
  * Build: `pip install -r requirements.txt`
  * Start: `alembic upgrade head && uvicorn app.main:app --host 0.0.0.0 --port $PORT --proxy-headers`
  * Root: `apps/api`
* **Web**: Vercel (root `apps/web`). Set `CDD_API_ORIGIN=https://your-api-host` **before building**: the `/api/v1` rewrite is baked in at build time, which keeps the refresh cookie first-party.
* **Extension**: set its API URL in the popup's *Advanced* section to the HTTPS API origin.

The Docker files (`docker-compose.yml`, `infrastructure/docker/`) remain as an optional alternative.
