# CDD product milestones

Status record for the CodeMix DeepDefender product build (web + API + extension).
"Verified" means run and observed, not just written.

## ✅ Milestone 1: Foundation
- npm-workspaces monorepo (`apps/web`, `apps/extension`, `packages/*`); Python API in `apps/api` with its own venv. Existing research code untouched.
- `packages/shared-types` (TS contract), `packages/design-tokens` (tokens, treatments, Guardian).
- FastAPI + SQLAlchemy 2 + Alembic (`0001_initial_schema`, verified on SQLite and rendered as PostgreSQL DDL), Redis with memory fallback.
- `docker-compose.yml` (postgres, redis, api, web), `infrastructure/docker/*.Dockerfile`, `.env.example`.
- No-Docker path: `npm run dev` (migrate + API + web). SQLite locally; **Neon/PostgreSQL verified** on a real PostgreSQL 16 server (migrations up/down/up, full API test suite), with pooler-safe engine settings and a direct-URL migration override.
- Docker files kept as optional; `docker compose up` not run (Docker not used).

## ✅ Milestone 2: Cinematic landing page
- Persistent R3F scene + 7 GSAP ScrollTrigger chapters, interactive treatment demo, extension demo with the Guardian and voice, command-center preview (labelled illustrative), final CTA.
- Adaptive quality (device tier, PerformanceMonitor, DPR), reduced-motion support, responsive layouts.
- Verified: production build, headless Chrome screenshots of every chapter (desktop) with software WebGL.

## ✅ Milestone 3: Web application
- Login, register, forgot/reset password; command center: Overview, Detection Laboratory, Protection History (+ detail), Website Analytics, Extension, Settings.
- Verified: browser E2E (unauthenticated redirect → register → dashboard → settings persist across reload → mobile layout), `tsc` + ESLint clean, production build of all 14 routes.

## ✅ Milestone 4: Claude integration
- `ClaudeEngine` with structured outputs + Pydantic validation, refusal fallback, typed error mapping, span validation (code points), result cache, engine registry (native/hybrid = coming soon).
- Verified: 25 API tests (auth rotation/reuse/grace, settings, detection limits, span validation incl. Devanagari/emoji, sessions, analytics, isolation between users, the Claude request shape and stop-reason handling against a stubbed SDK client).
- **Verified live** with `claude-opus-5-5`: Lab requests in the browser (~2 s), and a 150-item evaluation on held-out TRAC-1 data (accuracy 0.633, macro-F1 0.632, NAG→OAG 0/50). See `docs/CLAUDE_EVAL.md`.

## ✅ Milestone 5: Browser extension
- MV3 service worker (auth, devices, sessions, batching, `chrome.tts` voice), DOM extraction, renderer (glitch→blackout / blackout / blur, translucent CAG, reveal, dismissals), Guardian overlay, local OCR (tesseract.js eng+hin in an offscreen document) with coordinate validation, popup.
- Verified: 4 unit tests + **16/16 end-to-end checks in real Chrome** against the real API with a test-only keyword engine (`apps/api/tests/e2e_server.py`), including OCR inside an image and overlay tracking on scroll.

## ✅ Milestone 6: Production readiness (except extension packaging)
- Docs: `architecture.md`, `api-contract.md`, `database-schema.md`, `DEPLOYMENT.md`, `CLAUDE_EVAL.md`.
- Security: secrets only in `apps/api/.env`; the test suite is isolated from it (`CDD_ENV_FILE=""`); headers, rate limits, rotating refresh tokens; secrets scan clean.
- Password-reset email over SMTP (background task), tested end to end with a stubbed SMTP server.
- Accessibility: axe-core (WCAG 2.1 A/AA + best practice), **0 violations** on 10 pages (landing, auth, all dashboard pages).
- Responsive: landing verified at 1440×900, 820×1180 (tablet) and 390×844 (mobile); readability fixes for portrait.
- Still open:
  - a real Neon project (needs your account);
  - choosing a hosting provider, then deploying with HTTPS;
  - a CDD-policy-labelled evaluation set;
  - Chrome Web Store packaging and final icons (extension deferred by request);
  - a recorded guardian voice.

## Native engine slot
`app/engines/base.py` (`DetectionEngine`, `RawSpan` accepting offsets) + `registry.py`. To plug in the retrained XLM-R / IndicBERT / mBERT stack, implement `analyze()` around `src/stacking.StackingPredictor` and switch `cdd_native` from `coming_soon` to active.
