# CodeMix DeepDefender: product architecture

> "The internet is unfiltered, but your experience doesn't have to be."
> Principle: **protect the user, not silence the internet.**

CDD is three independently deployable apps sharing two packages, added
beside the existing ML research code (which is untouched):

```
apps/
  web/         Next.js 16 (App Router, Cache Components) · R3F/Drei/three · GSAP · Framer Motion · Tailwind 4
  api/         FastAPI · SQLAlchemy 2 · Alembic · PostgreSQL (SQLite for dev/tests) · Redis (memory fallback) · Anthropic SDK
  extension/   Chrome Manifest V3 (no bundler for core code) · tesseract.js (local OCR)
packages/
  shared-types/   TypeScript contract mirrored by the Pydantic schemas and the extension's JSDoc
  design-tokens/  colours, fonts, treatments.css (OAG/CAG visuals), guardian.js + guardian.css (the Guardian)
infrastructure/docker/   api.Dockerfile, web.Dockerfile
docker-compose.yml       postgres + redis + api + web
src/, api/, extension/, configs/, data/, artifacts/   existing DeepDefender research (native models, prototype API/extension)
```

## Request flow

```
 Browser page ──(text nodes / OCR lines)──▶ content scripts ──runtime message──▶ service worker
                                                                                     │ Bearer access token
 Web app (same-origin /api/v1/* rewrite) ─────────────────────────────────────────▶ │
                                                                                     ▼
                                                                     FastAPI /api/v1
                                     auth · settings · protection sessions · detection · analytics
                                                                                     │
                                                         detection service: validate → cache → engine
                                                                                     │
                                                         EngineRegistry → ClaudeEngine (only active engine)
                                                                                     │  structured output (JSON schema)
                                                                                     ▼
                                                                      Anthropic Messages API
```

### Detection pipeline (apps/api/app/services/detection.py)

1. **Validate** batch shape and limits (≤ 40 segments, ≤ 5 000 chars each, ≤ 20 000 total, unique ids).
2. **Cache**: short-lived (10 min) result cache keyed by `sha256(engine|model|policy|text)`; Redis when configured, else in-process.
3. **Engine**: `ClaudeEngine` sends one Messages API call per batch with a stable, cache-friendly moderation policy as the system prompt and the segments as untrusted JSON data. Output is constrained with structured outputs and validated with Pydantic (`client.beta.messages.parse(..., output_format=_BatchVerdict)`), effort `low` by default, with Anthropic's server-side refusal fallback (`fallbacks="default"`). A missing verdict, refusal, truncation or schema mismatch is an error, never a guessed NAG.
4. **Spans**: the model *quotes* the offending words (plus the occurrence number); `services/spans.py` locates each quote in the original input and emits **Unicode code-point** offsets. Quotes that do not occur are dropped, overlaps are merged, nothing is widened to the whole sentence.
5. **Record**: per-segment metadata (class, confidence, reason, lengths, timings; **never text**) into `detection_events` when the user allows history, and aggregates into the session and `daily_analytics`.

### Engines

`app/engines/base.py` defines `DetectionEngine` (`info()`, `analyze(items) -> RawVerdict[]`). `RawSpan` accepts either a quote or `start/end` offsets, so the future native ensemble (XLM-R / IndicBERT / mBERT stacking in `src/`) can return offsets directly. The registry lists `cdd_native` and `hybrid` as `coming_soon`; requesting them is a `409`, and the UI shows them disabled. The native models are **not** loaded.

## Web (apps/web)

* **Landing** (`components/landing/*`): one persistent R3F canvas behind seven scroll chapters. GSAP ScrollTrigger writes the active chapter into a mutable `sceneState`; the scene reads it every frame (no React re-renders). The scene has the Aegis (faceted PBR core lit by in-scene light formers, so there's no HDR download; geodesic lattice; fresnel shell; orbital rings), a neural field with travelling pulses (custom shaders), Hinglish text fragments that go from chaos to orbit (aggressive ones collapse into redaction bars), volumetric-style light shafts and dust. Device tier and `PerformanceMonitor` scale particle counts and DPR; `prefers-reduced-motion` freezes the scene (`frameloop="demand"`) and skips text animation. GSAP lag smoothing is off and a 3 s safety net guarantees the hero copy is visible even on a struggling GPU.
* **Auth**: access token in memory only; refresh token in an httpOnly, `SameSite=Strict`, path-scoped cookie. The browser reaches the API through a same-origin `/api/v1/*` rewrite, so the cookie is first-party and no API origin or secret reaches client code.
* **Command center** (`app/dashboard/*`): client-gated (`instant = false`), data from the real API only; empty states instead of mock numbers. The landing page's command-center preview is labelled "ILLUSTRATIVE PREVIEW · NOT REAL DATA".

## Extension (apps/extension)

| Piece | Role |
|---|---|
| `background/service-worker.js` + `api.js` | The only network layer: login (`client: "extension"`), rotating refresh token in `chrome.storage.local`, access token in `chrome.storage.session`, device registration + heartbeat, settings cache, sessions, batched detection, per-tab badge, `chrome.tts` voice |
| `content/extractor.js` | TreeWalker over visible text; excludes scripts/styles/code, inputs, textareas, `contenteditable`, password forms, `aria-hidden`/hidden; viewport-first via IntersectionObserver; throttled MutationObserver; ignores nodes CDD itself created |
| `content/renderer.js` | Splits text nodes at validated spans (code points → UTF-16), wraps with `.cdd-oag` / `.cdd-cag`, glitch settles to blackout after 480 ms, reveal chips, session-scoped CAG dismissals, `unwrapAll()` restores the page |
| `content/guardian.js` | Closed Shadow DOM overlay, `pointer-events: none` except Mute/Skip, Esc closes, auto-closes at ~4.3 s, once per site per browser session; caption always shown |
| `content/ocr.js` + `offscreen/` + `background/ocr.js` | Opt-in (optional `<all_urls>` permission): capture visible tab → crop candidate `<img>/<canvas>` regions → tesseract.js (eng + hin, vendored) in an offscreen document → classify lines → overlays stored as fractions of the element and recomputed from its live rect on scroll/resize; results discarded if scroll/viewport/DPR/rect changed during OCR; never captures while the guardian overlay is up |
| `content/main.js` | Orchestration: session → detection starts immediately → guardian on top → batched flush (≤ 30 segments / 9 000 chars, ≤ 2 in flight, rate-limit backoff) → counters reported every 5 s and on `pagehide` |

Default treatments: **NAG → none · OAG → GLITCH_BLACKOUT · CAG → TRANSLUCENT**. The OAG style (glitch / blackout / blur) and CAG style (translucent / indicator only) are user preferences that never alter the classification. An OAG verdict without a validated span shows an indicator chip and conceals nothing.

## Security & privacy summary

* `ANTHROPIC_API_KEY` and `JWT_SECRET` exist only in the API's environment. Nothing in `apps/web` or `apps/extension` references them.
* Passwords: bcrypt (cost 12) over a SHA-256 pre-hash. Refresh tokens: random 48-byte, stored as SHA-256, rotated on use, family revoked on reuse (30 s grace for a lost response whose successor was never used).
* Rate limits: auth 10/min per IP(+email), detection 60 req/min per user with batch cost = segments.
* CORS: web origin list + `chrome-extension://` regex. Errors use one envelope; no stack traces leave the server.
* Stored per page: hostname only (no path/query), class counts, timings. Users can disable per-event history and erase everything (`DELETE /api/v1/history`).
