# Krikbuzz Live

> **Every ball. Every moment.** — A real-time, AI-ready cricket match centre built for India AI Open Round 2 (Full Stack Developer — Build track).

## Current Milestone Status

**Milestone 6 — Asynchronous Per-Ball AI Commentary, Grounded Cricket Q&A & Innings Summaries** (Complete — verified live against `gemini-3.5-flash-lite`)

| Area | Status | Notes |
| --- | --- | --- |
| Monorepo foundation & JWT auth (M1) | Complete | MongoDB + Mongoose, bcrypt, Zod, RBAC middleware |
| Arctic Blue & Coral visual identity (M1.2) | Complete | `Plus Jakarta Sans` + `Manrope`, responsive light/dark broadcast rhythm |
| Pure cricket scoring engine (M2) | Complete | Deterministic, zero framework/DB/LLM dependencies |
| Persistent `Match` & `Ball` models (M2) | Complete | Unique `{ matchId, seq }` index, monotonic `seq` across cycles |
| Always-live `demo` simulator (M2) | Complete | Drift-compensated `setTimeout`, 2.5s default interval, MongoDB transactions |
| Native `ws` WebSocket & ordered replay (M3) | Complete | `/ws?matchId=<id>&since=<seq>` attached to shared HTTP server, race-free replay |
| Over predictions & live leaderboard (M4) | Complete | Unique compound index, race-free locking (incl. wides/no-balls), idempotent settlement |
| Fan Chat, rate limiting & AI moderation (M5) | Complete | `POST/GET /api/matches/:id/chat`, 5 req/10s sliding window, live `gemini-3.5-flash-lite` |
| Async batched AI commentary (M6) | Complete | Durable `Ball` queue (`batchSize=5`), strict `seq` validation, WS enrichment, factual fallback |
| Grounded Ask the Match Q&A (M6) | Complete | Public `POST /api/matches/:id/ask`, consistent `asOfSeq` snapshot, evidence ID check, honest refusal |
| Async AI innings summaries (M6) | Complete | Idempotent 3-highlight `InningsSummary` per `(matchId, cycleId, innings)` |

## Technology Stack

- **Frontend (`client/`):** React 19, Vite 6, Tailwind CSS v4, React Router v7, Motion, Lucide React, native browser `WebSocket`, Vitest + React Testing Library.
- **Backend (`server/`):** Node.js (≥ 20), Express 4, native `ws` WebSocket server, MongoDB Atlas + Mongoose 8 (transactions), Zod, bcrypt, JWT Bearer (`HS256`), Helmet, CORS allowlist, `express-rate-limit`, Vitest + Supertest + `MongoMemoryReplSet`.

## Local Setup

```bash
npm --prefix server install
npm --prefix client install

cp server/.env.example server/.env
cp client/.env.example client/.env
```

### Key Environment Variables

**`server/.env`**
- `MONGODB_URI` — MongoDB Atlas replica-set URI (required for transactions)
- `JWT_SECRET` — Random secret (≥ 32 characters)
- `CORS_ORIGIN` — Exact frontend origin(s), e.g. `http://localhost:5173`
- `SIMULATOR_ENABLED` — `true` (default outside tests) or `false`
- `SIMULATOR_INTERVAL_MS` — Delivery cadence in ms (default `2500`, must stay `< 3000` for competition)
- `WS_HEARTBEAT_INTERVAL_MS` — Ping/pong heartbeat interval in ms (default `25000`)
- `WS_MAX_CONNECTIONS` — Concurrent WebSocket cap (default `500`)
- `WS_MAX_BUFFERED_BYTES` — Per-client slow-consumer send buffer cap (default `524288`)
- `WS_MAX_PENDING_BUFFER` — Per-client live event buffer cap during replay (default `500`)
- `WS_REPLAY_BATCH_SIZE` — MongoDB ascending batch size during replay (default `200`)
- `AI_PROVIDER` — `gemini` (default), `groq`, or `openrouter`
- `AI_API_KEY` — Server-only LLM API key (NEVER expose via `VITE_`; required for live chat moderation)
- `AI_MODEL` — Optional model override (default `gemini-3.5-flash-lite` for Gemini)
- `AI_TIMEOUT_MS` — Bounded interactive LLM timeout in ms (default `8000` for chat moderation & Q&A)
- `AI_MAX_CONCURRENCY` — Max parallel interactive LLM requests (default `10`; commentary pool capped at ≤ 2)
- `AI_COMMENTARY_ENABLED` — `true` (default outside tests) or `false`
- `AI_COMMENTARY_TIMEOUT_MS` — Dedicated commentary & innings-summary timeout in ms (default `20000`, reconciled with measured 16.4s 5-ball Gemini batches)
- `AI_COMMENTARY_BATCH_SIZE` — Balls per Gemini batch (default `5`, range `1–20`)
- `AI_COMMENTARY_MAX_WAIT_MS` — Max wait before flushing partial batch (default `12000`)
- `AI_PROVIDER` / `AI_API_KEY` / `AI_MODEL` — Sole AI provider: **Groq** (`groq` / `openai/gpt-oss-20b`; server-only, Gemini removed)
- `AI_INTERACTIVE_RESERVE_RPD` — Minimum Groq requests/day kept strictly reserved for chat moderation & Ask the Match (default `70`)
- `AI_INTERACTIVE_RESERVE_TPM` — Minimum Groq tokens/minute kept strictly reserved for interactive requests (default `2500`)
- `AI_COMMENTARY_BATCH_SIZE` — Balls per background commentary batch (default `10`)
- `AI_COMMENTARY_MAX_WAIT_MS` — Max wait to fill a batch before flushing (default `25000`)
- `AI_COMMENTARY_MAX_RPM` — Background commentary request budget per minute (default `2`)
- `AI_COMMENTARY_MAX_RPD` — Rolling 24h background commentary cap (default `20`, leaving `≥ 80/100` RPD for interactive features)
- `AI_COMMENTARY_MAX_RETRIES` — Max retry attempts per ball for non-429 errors (default `3`; HTTP `429` stays `retryable_failed`)
- `AI_COMMENTARY_CONCURRENCY` — Concurrent background commentary batches (`1` or `2`, default `1`)
- `CHAT_RATE_LIMIT_MAX` — Max chat submission attempts per window (default `5`)
- `CHAT_RATE_LIMIT_WINDOW_MS` — Sliding window duration in ms (default `10000`)

**`client/.env`**
- `VITE_API_BASE_URL` — Backend URL without trailing slash (default `http://localhost:5000`)
- `VITE_WS_BASE_URL` — Native WebSocket base URL without trailing slash (default `ws://localhost:5000`; use `wss://` in production)

## Development, Test, Lint, Build & Load-Test Commands

```bash
# Start BOTH backend API + native WebSocket server (with live simulator) + frontend together
npm run dev

# Or start individually
npm --prefix server run dev       # API + WS + live demo simulator on :5000
npm --prefix client run dev       # Frontend on :5173

# Tests, Lint & Build
npm test
npm run lint
npm run build

# 50-client steady load test (62s) + concurrent reconnect storm (12 of 50 drop & replay)
npm run test:load
# Against a deployed WSS endpoint:
# WS_LOAD_URL=wss://your-deploy.example.com/ws?matchId=demo npm run test:load
```

> **Local MongoDB vs. Atlas:** On a standalone local MongoDB instance (`NODE_ENV=development`), the simulator uses optimistic `lastSeq` updates with compensating rollback and logs a one-time notice. On **MongoDB Atlas** or a replica set (required in `production`), it automatically uses full multi-document ACID transactions (`session.withTransaction`).

## Implemented API & WebSocket Contracts

| Method & Path | Auth | Response |
| --- | --- | --- |
| `GET /api/health` | Public | `200 { "status": "ok" }` |
| `POST /api/auth/signup` | Public | `201 { token, user }` (role strictly `"fan"`) |
| `POST /api/auth/login` | Public | `200 { token, user }` |
| `GET /api/auth/me` | Bearer JWT | `200 { user }` |
| `GET /api/matches` | Public | `200 { matches: [demoSnapshot] }` |
| `GET /api/matches/:id` | Public | `200 { match: snapshot }` |
| `GET /api/matches/:id/balls?since=<seq>` | Public | `200 { balls: [...] }` (exact replay contract, ascending, no truncation; omitted `since` defaults to `0`) |
| `GET /api/matches/:id/balls/recent?limit=30` | Public | `200 { balls: [...], latestSeq }` (bounded UI hydration, `limit` 1–100) |
| `POST /api/matches/:id/simulate` | Admin Bearer | `201 { ball, match, transition }` (401 unauth, 403 fan) |
| `POST /api/matches/:id/predictions` | Bearer JWT | `201 { prediction, window }` (`409` duplicate / locked / stale cycle) |
| `GET /api/matches/:id/predictions/window` | Public | `200 { window }` (open/locked target over) |
| `GET /api/matches/:id/predictions/me` | Bearer JWT | `200 { window, currentPrediction, lockedPrediction, stats, history }` |
| `GET /api/matches/:id/leaderboard` | Public | `200 { matchId, scope, cycleId, totalParticipants, leaderboard }` (`?scope=all|cycle&limit=1..100`) |
| `POST /api/matches/:id/chat` | Bearer JWT | `201 { message, moderation }` (`422` AI abuse block, `429` >5/10s + `Retry-After`, `503` fail-closed outage) |
| `GET /api/matches/:id/chat` | Public | `200 { matchId, messages, hasOlder, hasNewer, oldestCursor, newestCursor }` (`?limit=1..100&before|after=<cursor>`) |
| `POST /api/matches/:id/ask` | Public | `200 { answer, answerable, evidenceIds, snapshot }` (grounded Q&A, honest refusal, `503` on outage) |
| `GET /api/matches/:id/innings-summaries` | Public | `200 { matchId, summaries }` (3-highlight AI summaries per completed innings) |
| `GET /api/matches/:id/commentary/diagnostics` | Admin Bearer | `200 { totalEligibleBalls, aiCompletedBalls, pendingBalls, failedBalls, coveragePercent, ... }` |
| `WS /ws?matchId=<id>&since=<seq>` | Public | Native `ws` stream emitting `{ type: "ball", seq, ... }` plus non-ball `replay_complete`, `prediction_window`, `prediction_settled`, `leaderboard`, `chat`, `commentary`, `innings_summary` |

## Local 50-Client Load Test Results (Milestone 3)

Measured locally against live MongoDB 8.2 (`SIMULATOR_INTERVAL_MS=2500`, `npm run test:load`):

- **Steady 50-client test (62s):** 50/50 connected, 25 live balls (`seq 617→642`), 1,250/1,250 deliveries, **0 missing, 0 duplicates, 0 out-of-order**, latency **avg `106.34ms` / p50 `115ms` / p95 `154ms` / p99 `195ms` / max `196ms`** (`0` over 1000ms), simulator interval **avg `2508ms` (`2502–2515ms`)**.
- **Concurrent reconnect storm (12 of 50 disconnected):** 12/12 reconnected, 60 total missed deliveries replayed (avg 5/client), **0 missing / 0 duplicates / 0 out-of-order** across both reconnected and uninterrupted clients.

> Deployment load verification against MongoDB Atlas + HTTPS/WSS remains pending until cloud deployment credentials are configured.

## Admin Provisioning

```powershell
$env:ADMIN_NAME="Krikbuzz Admin"
$env:ADMIN_EMAIL="admin@example.com"
$env:ADMIN_PASSWORD="ReplaceWithStrongUniquePassword!"
npm --prefix server run admin:provision
```

## Storage & Operational Notes

At a `2500ms` cadence, the simulator generates ~**34,560 deliveries/day** (~**1.38 million** over ~40 days through January 31, 2027). Do **not** configure a TTL index that drops deliveries required for replay. See `ARCHITECTURE.md` for measured document size estimates, index overhead, and Atlas tier guidance.

## Known Limitations & Verified Production Status (Submission Freeze — M8.3)

- **Latest production deployment (Dec 25, 2026):**
  - **Frontend (Vercel Hobby):** `https://krikbuzz-live-eight-psi.vercel.app` (`dd598f9`)
  - **Backend (Render Free, Oregon US-West):** `https://krikbuzz-live-qnc1.onrender.com` (`fb050f1` / `dd598f9`, `broadcastAt` live)
  - **Database (MongoDB Atlas M0, AWS Mumbai `ap-south-1`):** 3-node replica set with ACID transactions
- **Measured 50-client production WSS metrics (post-`fb050f1`, Oregon ↔ Mumbai):**
  - **Correctness:** `50/50` connected, `650/650` expected deliveries, **`0` missing / `0` duplicates / `0` out-of-order**, reconnect storm `12/12` (`60` replayed, `0` loss).
  - **Simulator cadence:** avg **`2,500 ms`** (`2,499–2,502 ms`, `over3000ms: 0`).
  - **Post-commit broadcast latency (`receivedAt − broadcastAt`):** avg **`29.66 ms`**, p50 **`14 ms`**, p95 **`66 ms`**, max **`473 ms`**, **`0` over `1,000 ms`**.
  - **End-to-end latency (`receivedAt − ball.timestamp`):** avg **`1,036.66 ms`** (improved from `1,266.89 ms` pre-`fb050f1`, **−230 ms**), p50 **`985 ms`**, p95 **`1,229 ms`**, max **`1,464 ms`**, **`300/650` (`46.2%`) over `1,000 ms`** due to Oregon ↔ Mumbai cross-region RTT. Co-locating Render closest to Mumbai (Singapore) would reduce this further.
- **Render Free idle sleeping:** Free Web Services sleep after **15 minutes** without inbound HTTP traffic (pausing the simulator, ~30–60s cold start).
- **Atlas M0 Free (`512 MB`) logical quota constraint:** Atlas M0 enforces its `512 MB` limit on **uncompressed logical BSON (`dataSize`) + indexes (`indexSize`)**, *not* compressed physical disk. At measured `1,115 B/ball` + `~65–87 B/ball` indexes (`3.60 MB / 512 MB` used at `2,699` balls):
  - **24/7 continuous simulation (`34,560 balls/day`):** burns `~38.9–39.6 MB/day` → **`~1,442–1,468 MB` over 37 days** (exhausts `512 MB` in **~13 days / ~Jan 7, 2027**). **Continuous 24/7 sustainability through Jan 31, 2027 is NOT guaranteed on Atlas M0.**
  - **Actual observed duty cycle (`~3,668 balls/day` incl. idle sleep):** burns `~4.2 MB/day` → **`~162 MB` over 37 days** (fits inside `512 MB` only when Render sleeps off-peak).
- **Sole Groq AI provider & honest free-tier quota limitations:**
  - **Gemini removed entirely.** All AI features (chat moderation, Ask the Match, batched commentary, and innings summaries) run through **Groq `openai/gpt-oss-20b`** (`strict: true` JSON Schema, `reasoning_effort: 'low'`, `max_completion_tokens >= 768`; retired `llama-3.1-8b-instant` is not available).
  - **Measured Groq account quotas:** **`100` RPD** (rolling `resetRequests: 14m24s`), **`8,000` TPM** (`resetTokens: 2.01s`). Verified live: **`6/6` moderation (`442–635 ms`)**, **`3/3` grounded Q&A (`413–430 ms`)**.
  - **Strict interactive quota reservation:** Live `x-ratelimit-*` headers are tracked on every Groq response. Background commentary and innings summaries yield whenever interactive calls are active, during the `4 s` quiet window, on persisted `Match.commentaryCooldownUntil`, whenever `remainingRequests <= 70` (`AI_INTERACTIVE_RESERVE_RPD`) or `remainingTokens <= 2500` (`AI_INTERACTIVE_RESERVE_TPM`), or after `20` background requests/day (`AI_COMMENTARY_MAX_RPD`).
  - **Honest per-ball AI limitation:** Continuous 24/7 simulation produces **`34,560 balls/day`**. Measured Groq `batchSize=20`: **`20/20` accepted in `1,098 ms` (`2,085` tokens = `26.1%` of `8,000` TPM)**; even at `batchSize=20`, covering every ball requires **`1,728` RPD** (`17.3×` over Groq's `100` RPD free tier). Under `AI_COMMENTARY_MAX_RPD=20`, Groq enriches up to **`200` balls/day** (`batchSize=10`) or **`400` balls/day** (`batchSize=20`), while **≥ `70–80` RPD** stay reserved for chat/Q&A. Interleaved scheduling (`oldest` ↔ `newest`) prevents recent deliveries from being starved by older backlog while keeping pending balls durably queued. Remaining balls are honestly labeled `FACTUAL`.
  - **Grounded Q&A & transparent factual fallback:** `Ask the Match` computes authoritative cross-innings facts (`match_top_scorer`, `leading_scorer` with strike rate and ties, `last_over`, `extras`, etc.) on the server. When Groq is unavailable, times out, returns invalid JSON, or falsely refuses a directly recorded stat, supported statistical questions return a clearly tagged **`source: "factual_fallback"`** database-derived answer (rendered visibly with a `FACTUAL FALLBACK` label vs `AI`); unsupported or prompt-injection questions always receive an honest refusal. Hallucinated numbers in LLM responses are still rejected strictly to `HONEST_REFUSAL`.
- **Production dependency audit (`--omit=dev`):** Client has **`0`** vulnerabilities. Server has **`3`** SemVer-major-only advisories (`mongoose@8.24.15` pinning nested `mongodb@6.20.0`, while top-level `mongodb` is `6.22.0`; `zod@3.25.76` mitigated by `16kb` Express JSON limits and strict bounded schemas). OIDC callback advisory is unused; no forced breaking upgrades applied before submission.
- **LLM grounding validation boundary:** Ask the Match validates schema, exact cited `evidenceIds`, HTML safety, and deterministic numerical tokens (`hasUnsupportedNumericalClaim`), catching obvious invented stats without mathematically guaranteeing zero subtle hallucinations.
- **Single-process scaling & cricket simplification:** WebSocket hub, simulator, `withMatchLock`, `SlidingWindowChatLimiter`, and `CommentaryWorker` run in one Node process (see `ARCHITECTURE.md` for Redis scaling notes). Wides and no-balls use the documented 1-run extra model without additional running.
- **Known test timing note:** Under heavy parallel CPU contention (`npm test` + concurrent lint), `server/tests/chat.integration.test.js` line 323 (`expect(ballDurationMs).toBeLessThan(250)`) once measured `253 ms` (3 ms jitter). The strict `< 250 ms` assertion is intentionally preserved; rerun standalone if triggered.
