# Krikbuzz Live — Architecture

## 1. System Overview

```mermaid
flowchart LR
    Client["React + Vite Client\n(LiveMatchContext + Native WS)"]
    API["Express API\n(server/src/app.js)"]
    Sim["MatchSimulator\n(drift-compensated setTimeout)"]
    Engine["Pure Cricket Engine\n(server/src/cricket/)"]
    Bus["matchEventBus\n(post-commit EventEmitter)"]
    Mongo["MongoDB Replica Set\n(Transactions: Match + Ball)"]
    WS["Native ws Hub\n(/ws on shared http.Server)"]

    Client -- "REST + Bearer JWT" --> API
    Client -- "Native WebSocket /ws?matchId&since" --> WS
    Sim -- "Serialized mutex" --> Engine
    API -- "POST /simulate (Admin)" --> Engine
    Engine --> Mongo
    Mongo -- "After commit" --> Bus
    Bus -- "Single serialize per tick" --> WS
```

## 2. Cricket Domain Model (`server/src/cricket/`)

Pure ES modules with **zero** imports from Express, Mongoose, React, or any AI SDK:

- **`cricketConstants.js`**: Immutable fixture `demo` (`Premier T20 Series`), 11 fictional players per team (`MUM` — Mumbai Royals, `BLR` — Bengaluru Strikers) with stable `playerId`s and 6 bowlers per team (capacity 24 overs ≥ 20 overs T20 limit).
- **`statistics.js`**: Integer-safe `formatOvers(legalBalls)`, unrounded `calculateRunRate`, `calculateRequiredRunRate`, `calculateProjectedTotal`, `calculateStrikeRate`, `calculateEconomy`, `getTopScorer`, `getLeadingWicketTaker`, and `calculateLastFiveOvers`.
- **`deliveryGenerator.js`**: Weighted outcome generator with injectable `rng` for deterministic tests. Automatically suppresses ordinary wickets on free-hit deliveries.
- **`matchLifecycle.js`**: Initial match creation, 1st→2nd innings transition (target = 1st total + 1, archived summary), result computation (runs / wickets / tie), and seamless automatic cycling to the next `cycleId` while **strictly preserving `matchId: "demo"` and monotonic `lastSeq`**.
- **`scoringEngine.js`**: Pure `applyDelivery(state, outcome)` enforcing all domain invariants, strike rotation, end-of-over swap, wicket-on-ball-6 handling, free-hit persistence across consecutive extras, bowler rotation (no consecutive overs, max 4 overs/bowler), and deterministic factual commentary generation.

### Explicit Simulator Simplifications
- Wides and no-balls award **exactly 1 extra run** with no additional running off the delivery.
- Supported dismissals: `bowled`, `caught`, `lbw`, `stumped` — occurring only on legal non-free-hit deliveries.
- Free-hit flag activates on `no_ball`, stays active if another wide/no-ball occurs, and clears on the next legal ball.
- Match loops immediately after completion (no prolonged intermission) so normal operation always emits ≥ 1 ball every 3 seconds.

## 3. Data Models (`server/src/models/`)

### `Match` (`matches` collection)
Single authoritative aggregate per public `matchId` (`unique: true`, `'demo'`).
- Embeds active innings `battingStats`, `bowlingStats`, `fallOfWickets`, `overHistory`, bounded `recentDeliveries` (last 12), `extras`, `partnership`, `firstInningsSummary`, `lastMatchResult`, `cycleNumber`, `cycleId`, and monotonic `lastSeq`.
- **Tradeoff:** Embedding active innings stats guarantees a single-document atomic write alongside the `Ball` insert inside a MongoDB transaction and eliminates multi-collection joins on every scoreboard read.

### `Ball` (`balls` collection)
Append-only delivery event log containing pre-delivery context (`over`, `ballInOver`, `strikerId`, `nonStrikerId`, `bowlerId`), delivery outcome (`batterRuns`, `extraRuns`, `extraType`, `totalRuns`, `legalBall`, `wicket`, `wicketType`, `dismissedPlayerId`, `isFreeHitBall`), post-delivery state (`resultingScore`, `resultingWickets`, `resultingLegalBalls`), `cycleId`, `timestamp`, `commentary`, `factualCommentary`, `aiCommentary`, `commentaryStatus` (`pending`/`processing`/`completed`/`retryable_failed`/`permanently_failed`), `commentarySource` (`deterministic`/`ai`), and lease fencing fields (`commentaryClaimedAt`, `commentaryClaimToken`).
- **Lean indexes:** `{ matchId: 1, seq: 1 }` (`unique: true`) serving ascending replay, descending recent reads, and strict sequence uniqueness, plus partial index `commentary_work_queue` covering only active unfinished commentary jobs (`pending`, `retryable_failed`, `processing`).

## 4. Sequence-Number, Transaction & Concurrency Strategy

- **Global Monotonic `seq`:** Starts at `1`, increments on every persisted delivery (including wides & no-balls), and **never resets** across innings, match cycles, or server restarts.
- **Transactions:** `simulateOneDelivery` opens a Mongoose session and executes `session.withTransaction(...)` inserting the `Ball` document and updating `Match` with an optimistic filter `{ matchId, lastSeq: currentState.lastSeq }`. If any step throws, MongoDB rolls back both writes atomically.
- **Post-Commit Event Publishing:** `matchEventBus.publishBall(committedBall)` runs strictly **after** `withTransaction` succeeds — uncommitted or rolled-back events are never broadcast.
- **Single-Process Serialization:** `withMatchLock(matchId, task)` provides a FIFO promise mutex serializing automatic simulator ticks and admin `POST /api/matches/:id/simulate` requests.
  - **Multi-instance scaling caveat:** An in-process mutex does not coordinate across multiple Node instances. In production, run **one** dedicated simulator instance (or leader election), while cross-instance admin triggers rely on MongoDB's unique `{ matchId, seq }` index plus transaction retry.

## 5. Simulator Scheduling & Lifecycle

- `MatchSimulator` uses recursive drift-compensated `setTimeout` (`nextDelay = max(20, intervalMs - elapsedMs)`) instead of `setInterval`, guaranteeing ticks **never overlap**.
- Starts automatically in `server/src/server.js` after MongoDB connects and indexes sync (disabled by default when `NODE_ENV=test`).
- On consecutive DB failures, applies capped backoff without crashing the API process, resuming normal cadence automatically once DB connectivity recovers.
- Stops cleanly on `SIGINT` / `SIGTERM`, awaiting any in-flight tick before closing MongoDB.

## 6. REST API Contracts

- `GET /api/matches` → `{ matches: [snapshot] }`
- `GET /api/matches/:id` → `{ match: snapshot }`
- `GET /api/matches/:id/balls?since=<seq>` → **`{ balls: [...] }`** (exact competition contract: ascending, deduplicated, untruncated; omitted `since` defaults to `0`; negative/non-integer rejected with `400 INVALID_SINCE`; unknown match returns `404`).
- `GET /api/matches/:id/balls/recent?limit=<1-100>` → `{ balls: [...], latestSeq }` (bounded UI hydration).
- `POST /api/matches/:id/simulate` → `requireAuth` + `requireRole('admin')` → `201 { ball, match, transition }` (`401` missing/bad JWT, `403` fan).

Canonical ball event payload (shared identically by REST replay and Milestone 3 WebSocket):
```json
{
  "type": "ball",
  "matchId": "demo",
  "cycleId": "demo-c1",
  "seq": 121,
  "innings": 1,
  "over": 19,
  "ballInOver": 3,
  "oversDisplay": "19.3",
  "legalBall": true,
  "totalRuns": 4,
  "wicket": false,
  "resultingScore": 172,
  "resultingWickets": 5,
  "resultingLegalBalls": 117
}
```

## 7. Native WebSocket Hub & Race-Free Replay (`server/src/realtime/`)

Attached directly to the existing Node `http.Server` in `server/src/server.js` using the native `ws` library (`noServer: true`, `perMessageDeflate: false`, `maxPayload: 1024` bytes) — **no Socket.IO** and **no second port**.

### Endpoint & Validation (`protocol.js`)
- Path: **`WS /ws?matchId=<id>&since=<seq>`** (public; no JWT required for reading live match deliveries).
- `matchId`: validated against `/^[a-zA-Z0-9_-]{1,40}$/` and verified against MongoDB (`Match.exists`).
- `since`: optional non-negative safe integer; **defaults to `0`** when omitted so connecting clients receive persisted deliveries starting at `seq > 0`.
- `Origin`: checked against `CORS_ORIGIN` strictly when present; non-browser evaluation clients without an `Origin` header are intentionally allowed.
- Upgrade rate limit: sliding window of `200` upgrades / `10s` per IP (`429`) so simultaneous 50-client tests and reconnect storms pass without false throttling.
- Inbound client frames: match state is strictly read-only over WebSocket; only `{ "type": "ping" }` is accepted (`pong` reply). Oversized or unsupported payloads return `{ type: "error", recoverable: true }`.

### Control Messages & Close Codes
Distinct `type` values prevent any collision with mandatory `{ type: "ball", seq: <integer>, ... }` frames:
- `replay_complete`: `{ type: "replay_complete", matchId, highWaterSeq, lastSentSeq, replayedCount, cursorAhead }`
- `error`: `{ type: "error", code, message, recoverable, latestSeq? }`
- Close codes: `4002 CURSOR_AHEAD`, `4003 REPLAY_GAP`, `4008 SLOW_CLIENT`, `1008 POLICY_VIOLATION`.
- Non-ball realtime message types via `hub.broadcastToMatch(matchId, payload)`: `"prediction_window"`, `"prediction_settled"`, `"leaderboard"`, `"chat"`, `"commentary"`, `"innings_summary"`.

### Match-Scoped Registry & Single-Serialize Fan-Out (`connectionRegistry.js`, `websocketHub.js`)
- `ConnectionRegistry` groups connections in `Map<matchId, Set<ConnectionEntry>>`, preventing cross-match leakage.
- `broadcastBall(ballEvent)` subscribes to `matchEventBus.onBall(...)` (**post-commit only**) and calls `JSON.stringify(ballEvent)` **once** per delivery, reusing the serialized string across all `LIVE` sockets with zero per-fan DB queries.
- Connections in `REPLAYING` state buffer incoming live events into `entry.pendingLiveBuffer` (bounded by `WS_MAX_PENDING_BUFFER=500`).
- Slow consumers exceeding `WS_MAX_BUFFERED_BYTES=524288` or `WS_MAX_PENDING_BUFFER` are closed cleanly with `4008 SLOW_CLIENT` so they can reconnect from their last applied `seq` without blocking the simulator or neighbors.
- Server-side `ping`/`pong` heartbeat (`WS_HEARTBEAT_INTERVAL_MS=25000`) terminates unresponsive sockets and removes them from the registry.

### Race-Free Replay Algorithm (`replayService.js`)

```mermaid
sequenceDiagram
    participant C as WebSocket Client
    participant H as websocketHub
    participant R as ConnectionRegistry
    participant P as replayService
    participant DB as MongoDB (Ball / Match)
    participant Bus as matchEventBus

    C->>H: Upgrade /ws?matchId=demo&since=105
    H->>R: Register entry (state = REPLAYING, lastSentSeq = 105)
    par Live commits during replay
        Bus->>H: ball seq=111 committed
        H->>R: entry.state === REPLAYING -> buffer { seq: 111 }
    and Bounded historical replay
        P->>DB: Match.findOne({ matchId }).select('lastSeq') -> highWater=110
        alt since > highWater
            P->>C: { type: "error", code: "CURSOR_AHEAD" } + close(4002)
        end
        loop while lastSentSeq < highWater (limit WS_REPLAY_BATCH_SIZE=200)
            P->>DB: Ball.find({ matchId, seq: { $gt: lastSentSeq, $lte: highWater } }).sort({ seq: 1 })
            P->>C: send ball events in ascending order
        end
    end
    Note over P: Drain pendingLiveBuffer synchronously (sort, dedupe <= lastSentSeq)
    alt gap detected (seq > lastSentSeq + 1)
        P->>DB: Recover missing range (up to 3 rounds) or close(4003)
    end
    P->>C: { type: "replay_complete", lastSentSeq: 111, replayedCount: 6 }
    Note over P,R: Zero await between buffer empty check & state = LIVE
    P->>R: entry.state = LIVE
    Bus->>H: ball seq=112 committed
    H->>C: send serialized ball seq=112 directly
```

### Horizontal Scaling Tradeoff (Single-Instance Caveat)
The current `ConnectionRegistry` and `matchEventBus` run inside **one Node.js process**. To scale across multiple backend instances later, keep **one** dedicated simulator leader and replace the local `EventEmitter` fan-out with **Redis Pub/Sub** (or MongoDB Change Streams) broadcasting committed `seq` events to every WebSocket node.

## 8. Frontend Native WebSocket Integration (`client/src/`)

- **`LiveMatchContext.jsx`** owns a **single shared native `WebSocket`** wrapped around `<AppShell />` routes (`/` and `/scorecard` share the same socket; `/login`, `/signup`, and `404` do not open live match connections).
- **`services/websocket.js`** resolves `VITE_WS_BASE_URL` cleanly (supporting `wss://` in production and stripping trailing slashes).
- **Race-Free Hydration:**
  1. Fetch authoritative snapshot (`GET /api/matches/demo`) at committed sequence `S`.
  2. Fetch bounded recent history (`GET /api/matches/demo/balls/recent?limit=30`) and **strictly filter `b.seq <= S`** so the client cursor can never jump ahead of snapshot state.
  3. Open native `new WebSocket(url)` with `since=S`.
  4. Gate the `Live simulation` badge strictly on receiving `{ type: "replay_complete" }`.
- **`utils/matchEventReducer.js`:**
  - `seq <= lastAppliedSeq`: ignored safely (idempotent deduplication).
  - `seq === lastAppliedSeq + 1`: applied cleanly to scoreboard, batter/bowler stats, recent deliveries, and bounded feed (max 40 deliveries).
  - `seq > lastAppliedSeq + 1`: gap detected → triggers reconnect from `lastAppliedSeq`.
  - On innings/match transition flags, refreshes authoritative snapshot safely without regressing `lastAppliedSeq`.
- **Automatic Reconnect & Lifecycle:** Capped exponential backoff with ±20% jitter (`1s → 2s → 4s → 8s → 15s max`), stale socket `instanceId` guard (React StrictMode safe), browser `online`/`offline` listeners, and honest status states (`Connecting…`, `Catching up…`, `Live simulation`, `Reconnecting…`, `Offline`, `Data unavailable`).

## 9. Database Capacity & Operational Planning (Through Jan 31, 2027)

At `SIMULATOR_INTERVAL_MS=2500`:
- **~34,560 deliveries / day** (1,440 / hour)
- **~40 days (Dec 22, 2026 → Jan 31, 2027): ~1,382,400 Ball documents**
- **Measured avg raw Ball document (M2 audit):** `744–745 B` BSON (max `920–926 B`) → **~1.0 GB** logical uncompressed data; **~0.25–0.4 GB** on disk with WiredTiger Snappy compression.
- **Index `{ matchId: 1, seq: 1 }`:** ~60–110 MB on disk.
- **Atlas Tier Recommendation:** MongoDB Atlas **M0 free tier (512 MB limit)** is **high risk / insufficient** once index + oplog/data overhead grows past ~1M deliveries during January. Use at least **Atlas M2/Flex or M10** (dedicated replica set with reliable transaction latency and ≥ 2–10 GB storage).
- **Do NOT add a TTL index** to `balls`, because missed-ball replay requires complete retention.
- **Large replay risk:** Calling `GET /api/matches/demo/balls?since=0` after 1M deliveries would build a massive JSON array in memory; WebSocket replay avoids this via bounded `WS_REPLAY_BATCH_SIZE=200` batches and `WS_MAX_BUFFERED_BYTES` backpressure monitoring.

## 10. Verified Load & Reconnect Metrics (Milestone 3 Local Run)

Measured via `npm run test:load` (`server/scripts/loadTest.js`) against live local MongoDB 8.2 at `SIMULATOR_INTERVAL_MS=2500`:
- **50-client steady load (62s):** 50/50 connected, `seq 617→642` (25 unique live balls), 1,250/1,250 deliveries, **0 missing, 0 duplicates, 0 out-of-order**, end-to-end delivery latency **avg `106.34ms`, p50 `115ms`, p95 `154ms`, p99 `195ms`, max `196ms`** (`0 > 1000ms`), simulator interval **avg `2508ms` (`2502–2515ms`)**, script RSS `62 MB`.
- **Concurrent reconnect storm (12 of 50 disconnected & reconnected):** 38/38 stayed connected, 12/12 reconnected, `seq 642→650`, 60 total missed deliveries replayed (avg 5/client), **0 missing, 0 duplicates, 0 out-of-order** across both groups.

## 11. Over Predictions, Transactional Settlement & Live Leaderboard (Milestone 4)

### Over Numbering & Eligibility (`server/src/cricket/predictionEngine.js`)
- Public over numbers are **1-based (`1..20`)**, matching `completedOver.overNumber` in `scoringEngine.js` (e.g., Over 7 covers deliveries `6.1`–`6.6`).
- `hasCurrentOverStarted(matchState)` checks `currentOverLegalBalls > 0 || currentOverWides > 0 || currentOverNoBalls > 0 || currentOverRuns > 0 || currentOverExtraRuns > 0`.
  - A **first-ball wide or no-ball** locks the target over immediately even though `legalBalls` has not incremented.
  - Before ball 1 of over `N`: Over `N` is **open**.
  - Once any delivery of over `N` commits: Over `N` is **locked** and Over `N+1` opens (up to Over 20; while Over 20 is in progress, the window closes with `FINAL_OVER_IN_PROGRESS`).
  - Zero artificial inter-over pauses are added; simulator cadence remains `< 3s`.

### Prediction Data Model & Indexes (`server/src/models/Prediction.js`)
- Fields: `userId`, `matchId`, `cycleId`, `innings`, `over`, `bucket` (`"0-5" | "6-10" | "11+"`), `status` (`"pending" | "settled" | "void"`), `actualRuns`, `actualBucket`, `pointsAwarded` (`0 | 3 | 10`), `voidReason`, `settlementSeq`, `settledAt`, timestamps.
- **Unique compound index:** `{ userId: 1, matchId: 1, cycleId: 1, innings: 1, over: 1 }` (`unique: true`) — enforces strictly one prediction per fan per over per cycle even under simultaneous duplicate bursts.
- Additional indexes: `settlement_lookup` (`{ matchId, cycleId, innings, over, status }`), `leaderboard_lookup` (`{ matchId, status, userId }`), `user_match_history` (`{ userId, matchId, createdAt: -1 }`).

### Race-Free Locking (`server/src/services/matchSync.js`)
- Both `simulateOneDelivery()` and `createPrediction()` share the exact same **`withMatchLock(matchId)`** FIFO promise mutex (zero circular imports).
- On replica sets / Atlas (`supportsTransactions()`), prediction validation + insert and ball commit + settlement each execute inside MongoDB transactions (`session.withTransaction`).
- Optional `cycleId` field in `POST /api/matches/:id/predictions` lets the frontend reject stale submissions across match-cycle transitions (`409 STALE_CYCLE`).
- Zod `.strict()` rejects mass-assignment fields (`userId`, `pointsAwarded`, `status`, `actualRuns`).

### Scoring Rules, Idempotency & Incomplete-Over Policy
- **Buckets (total team runs in the over, including wides & no-balls):** `0–5 → "0-5"`, `6–10 → "6-10"`, `11+ → "11+"`.
- **Points:** Exact = `10`, Adjacent = `3`, Non-adjacent (`"0-5" ↔ "11+"`) = `0`.
- **Idempotency:** `settleCompletedOver()` updates each record with conditional filter `{ _id, status: 'pending' }` so duplicate invocations never double-award points.
- **Incomplete-over policy:** When an innings ends early (all-out mid-over or target chased), `voidRemainingInningsPredictions()` marks remaining `pending` predictions for that innings as `status: 'void'`, `pointsAwarded: 0`, `voidReason: 'innings_ended_early'`.
- **Crash / restart recovery:** `recoverUnsettledPredictions(DEMO_MATCH_ID)` runs at server startup, checking persisted `Ball` records for every `pending` prediction: settles overs with ≥ 6 legal balls using actual summed `totalRuns`, and voids overs from already-ended innings/cycles.

### Derived Live Leaderboard & Tie-Breaking
- Derived directly via MongoDB aggregation over `Prediction` (`status: 'settled'`) — **single source of truth** eliminating drifted duplicate point counters.
- `$lookup` projects strictly `users.name` (never `email`, `passwordHash`, `role`, or JWT).
- Default scope is cumulative (`?scope=all`, optional `?scope=cycle`), limit `1–100`.
- Deterministic tie-breaking: `totalPoints DESC → exactPredictions DESC → accuracyRatio DESC → lastSettledAt ASC → displayName ASC → userId ASC`.
- **Scaling to 100k fans:** Maintain a materialized per-user rollup collection updated atomically in settlement batches (or Redis Sorted Sets `ZINCRBY` backed by MongoDB recovery) to avoid full `$group` scans.

### Non-Ball WebSocket Events (No `seq` Increment)
Emitted strictly **after** database commit via `matchEventBus.publishRealtime()` → `wsHub.broadcastToMatch()`:
- `prediction_window`: `{ type: "prediction_window", matchId, cycleId, window }`
- `prediction_settled`: aggregate summary only (`{ type: "prediction_settled", matchId, cycleId, innings, over, actualRuns, actualBucket, settledCount, voidedCount, settlementSeq }`) — never leaks private picks.
- `leaderboard`: `{ type: "leaderboard", matchId, scope: "all", activeCycleId, totalParticipants, updatedAt, leaderboard: [top 20] }`
- Frontend re-syncs REST state automatically on every WebSocket reconnect (`syncVersion`).

### Prediction API Examples
```http
POST /api/matches/demo/predictions
Authorization: Bearer <JWT>
Content-Type: application/json

{ "innings": 1, "over": 7, "bucket": "6-10" }
```
```json
// 201 Created
{
  "prediction": { "id": "...", "matchId": "demo", "cycleId": "demo-c1", "innings": 1, "over": 7, "bucket": "6-10", "status": "pending", "pointsAwarded": 0 },
  "window": { "open": true, "eligibleInnings": 1, "eligibleOver": 7, "lockedOver": 6, "reason": "NEXT_OVER_OPEN" }
}
```
```http
GET /api/matches/demo/leaderboard?scope=all&limit=50
```
```json
// 200 OK
{
  "matchId": "demo",
  "scope": "all",
  "cycleId": null,
  "totalParticipants": 2,
  "leaderboard": [
    { "rank": 1, "userId": "...", "displayName": "Priya Kapoor", "totalPoints": 10, "totalPredictions": 1, "exactPredictions": 1, "adjacentPredictions": 0, "accuracy": 100 }
  ]
}
```

## 12. Real-Time Fan Chat & AI Moderation Architecture (Milestone 5)

### Data Model & Independent Cursor (`server/src/models/ChatMessage.js`)
- Persists **only moderation-approved** messages (`moderationStatus: "approved"`, `moderationProvider`, `moderationModel`, `moderationVersion`). Rejected abusive text is **never** stored in the public chat collection.
- Uses its own opaque base64url compound **`(createdAt, _id)` cursor** indexed by `{ matchId: 1, createdAt: -1, _id: -1 }` — strictly independent of `Ball.seq` and deterministic even on identical timestamps.

### Sliding-Window Rate Limiter (`server/src/services/chatRateLimiter.js`)
- Enforces **max `5` structurally valid attempts per `10,000 ms` per `(userId, matchId)`**, applied **before** calling the LLM to protect provider quotas.
- Synchronous check-and-push guarantees concurrent bursts cannot bypass the cap.
- Counts moderation-rejected attempts as well as approved ones; sets HTTP `Retry-After` on `429 CHAT_RATE_LIMITED`.
- Periodic `.unref()` sweep + `MAX_TRACKED_KEYS = 50000` bounds memory.
- **Scaling note:** Multi-instance deployments require shared Redis sorted-set limiting (`ZREMRANGEBYSCORE` + `ZCARD` + `ZADD`).

### Shared AI Provider Abstraction (`server/src/ai/aiProvider.js`)
- Reusable across M5 moderation and M6 commentary, grounded Q&A, and innings summaries.
- Supports `gemini` (API key via `x-goog-api-key` header, `responseSchema` JSON output), `groq`, and `openrouter` using native Node `fetch` + `AbortController` timeout (`AI_TIMEOUT_MS=8000` interactive, `AI_COMMENTARY_TIMEOUT_MS=20000` commentary/summaries).
- Bounded concurrency semaphore (`AI_MAX_CONCURRENCY=10`) prevents chat bursts from starving the event loop or provider quota.
- Retries at most once **only** for transient provider `5xx` errors. Never exposes `AI_API_KEY` via `VITE_` variables or logs.

### Genuine LLM Moderation & Prompt-Injection Resistance (`server/src/ai/moderationService.js`)
- User text is JSON-encoded inside `<user_message>...</user_message>` delimiters in the user message — **never** concatenated into system instructions.
- Sends **only** the message text (no email, userId, credentials, or account info).
- Strict Zod schema validation on `{ allowed, category, reason }` (`category` ∈ `safe | harassment | hate | threats | sexual_abuse | spam | other_unsafe`).
- Contradictory responses (`allowed: true` with non-`safe` category, or `allowed: false` with `safe`) are rejected.
- **Fail-closed semantics:** Missing key, timeout, outage, malformed JSON, or contradictory decisions return **HTTP `503`** (never silently approve, never return `422` for outages).
- Valid unsafe classification returns **HTTP `422 MODERATION_REJECTED`**.

### Non-Blocking Pipeline & WebSocket Fan-Out (`server/src/services/chat.service.js`)
1. Authenticate JWT (`requireAuth`) & validate body (`createChatMessageSchema`, `.strict()`, max 300 chars, full Unicode/emojis).
2. Check match exists (`404`).
3. Enforce sliding-window rate limiter (`429` + `Retry-After`).
4. Call `moderateChatMessage(text)` **outside** `withMatchLock` and **outside** MongoDB transactions so AI latency never delays scoring, ball broadcasting, or settlement.
5. Reject `422` if `!decision.allowed` (no DB insert, no WS broadcast).
6. Persist approved `ChatMessage` (`201`).
7. Publish `{ type: "chat", matchId, message }` strictly post-commit via `matchEventBus.publishRealtime()` → `wsHub.broadcastToMatch()` (match-isolated, zero `Ball.seq` change).

### Frontend Deduplication & Reconnect Sync (`client/src/hooks/useFanChat.js`)
- Subscribes via `LiveMatchContext.subscribeChat()` (zero extra sockets).
- Merges & deduplicates by stable `message.id` so HTTP `201` + WS echo never render twice.
- Buffers live WS messages during initial hydration and pulls missed messages via `GET /api/matches/:id/chat?after=<newestCursor>` on WS reconnect (`syncVersion`).
- Renders chat text strictly as plain text (no `dangerouslySetInnerHTML`).
- Preserves draft text on `422` / `429` / `503` errors.

## 13. Async AI Commentary, Grounded Q&A & Innings Summaries (Milestone 6)

### Sole Groq AI Provider & Interactive Quota Reservation (`server/src/ai/aiProvider.js`)
- **Gemini and OpenRouter removed.** Single provider client: **Groq `openai/gpt-oss-20b`** (`strict: true` JSON Schema via `toStandardJsonSchema()`, `reasoning_effort: "low"`, `max_completion_tokens >= 768`).
- Separates **`interactive`** (chat moderation + Ask the Match Q&A) and **`commentary`** (batched commentary + innings summaries) concurrency pools (`workerConcurrency=1`).
- Parses live Groq `x-ratelimit-*` headers (`limit`/`remaining`/`reset` for requests and tokens, supporting Go-style durations like `"14m24s"` and `"2.01s"`) on every `200` and `429` response.
- **Hard interactive reservation (`getBackgroundQuotaSkipReason()`):** Blocks background commentary and innings summaries when an interactive request is active, during the `4s` quiet window, during persisted `rateLimitUntil`, when `remainingRequests <= 70` (`AI_INTERACTIVE_RESERVE_RPD`), or when `remainingTokens <= 2500` (`AI_INTERACTIVE_RESERVE_TPM`).
- Bounded exponential-backoff retries (`450ms`, `1,000ms` ±15%) apply only to transient `5xx` and short `429` (`retryAfter <= 2s`) on the interactive channel; long `429`s fail closed immediately with HTTP `503`.
- Sanitized error logging scrubs `apiKey`, `gsk_*`, and `Bearer *` tokens while preserving `httpStatus`, `status`, `code`, and `retryAfter`.
- Honors provider `retryAfterSeconds` / `x-ratelimit-reset-requests` up to **24 hours (`86,400,000 ms`)**.

### Durable Asynchronous Commentary Worker (`server/src/ai/commentaryService.js`)
- Uses persisted **`Ball`** documents as the durable queue via a **partial index** (`commentary_work_queue` covering only `pending`, `retryable_failed`, and `processing`) — zero index bloat for completed balls.
- **One-time activation boundary (`Match.commentaryActivationSeq`):** Atomically initialized once via `ensureCommentaryActivationSeq()` (`findOneAndUpdate`). Deliberately excludes pre-M6 historical backlog while **never abandoning eligible post-activation work across restarts** (FIFO ascending `.sort({ seq: 1 })`).
- **Lease recovery & `claimToken` fence:** Each batch claim generates a unique `crypto.randomUUID()` `commentaryClaimToken`. All completion, retry, and failure writes filter strictly on `{ matchId, seq, commentaryStatus: 'processing', commentaryClaimToken }`, so an outdated/stalled worker can never overwrite a newer claim or completed AI line (`staleClaimConflicts` tracked in diagnostics). Expired `processing` leases (`60s`) recover cleanly after crashes/restarts.
- **Quota-aware pacing, interleaved scheduling & durable cooldown:** Uses `AI_COMMENTARY_TIMEOUT_MS=20000`, `workerConcurrency=1`, `AI_COMMENTARY_BATCH_SIZE=10` (configurable up to `20`; benchmarked `20/20` in `1,098 ms`, `2,085` tokens), `AI_COMMENTARY_MAX_WAIT_MS=25000`, `AI_COMMENTARY_MAX_RPM=2`, and **atomically reserved** rolling 24h `Match.commentaryDailyUsage` (`tryReserveBackgroundDailyQuota`, `AI_COMMENTARY_MAX_RPD=20`, shared race-free with `inningsSummaryService`). Interleaved scheduling alternates `oldest` backlog recovery with `newest` live-head batches so recent viewers receive fresh AI lines without abandoning older pending balls. HTTP `429` stays `retryable_failed` (never exhausted into `permanently_failed`) with escalating cooldown (`15s → 300s`) and provider `retryAfterSeconds` up to **24 hours**, persisted with `Match.commentaryCooldownProvider` so stale legacy-provider cooldowns never block Groq. Unenriched balls remain honestly labeled `FACTUAL`.
- **Strictly decoupled from scoring:** never runs inside `simulateOneDelivery()`, `withMatchLock()`, MongoDB transactions, or ball replay.
- **Batched Gemini enrichment (`AI_COMMENTARY_BATCH_SIZE=5`, `AI_COMMENTARY_MAX_WAIT_MS=12000`, `AI_COMMENTARY_MAX_RPM=12`):** cuts daily API requests by **80%** (`34,560 → 6,912/day`) and total tokens by ~47% (`8.67M → 4.57M/day`) versus 1-ball requests.
- **Strict validation:** matches outputs strictly by `seq` (never array position), rejects unknown/duplicate/missing `seq`, strips HTML, and runs deterministic contradiction checks (`hasFactualContradiction()`). Never modifies immutable scoring fields.
- **WebSocket enrichment:** emits `{ type: "commentary", matchId, seq, commentary, commentarySource: "ai", commentaryStatus: "completed" }` strictly post-persistence without incrementing `Ball.seq`.
- **Coverage monitoring:** exposed via admin-only `GET /api/matches/:id/commentary/diagnostics` (exposing `activationSeq`, `workerConcurrency`, `timeoutMs`, `oldestPendingSeq`, `oldestPendingAgeMs`, `avgEnrichmentLatencyMs`, `maxEnrichmentLatencyMs`, and `staleClaimConflicts`) without modifying `GET /api/health`.
- **Measured 90s live verification:** `24.0 balls/min` incoming vs `23.3 balls/min` AI-completed (`66/72` = `91.7%` coverage, `0` failed, `12` retried with `avgAttemptsPerBall: 1.14`, pending `5 → 6`). End-to-end ball-to-AI delay (including batch fill + retries): avg `12,346 ms`, p50 `9,510 ms`, p95 `26,478 ms`, max `70,545 ms`.

### Grounded Ask the Match Q&A (`matchContextService.js`, `askMatchService.js`)
- **Consistent logical snapshot:** captures `{ matchId, cycleId, innings, asOfSeq, asOfTimestamp }` and filters all `Ball` aggregations by `seq <= asOfSeq`.
- **Deterministic statistics first + transparent factual fallback:** JavaScript/MongoDB compute score, run rate, required run rate, boundaries, extras, leading scorer/bowler (with strike rate, economy, ties, and cross-innings `match_top_scorer` / `match_leading_wicket_taker`), last over, last ball, first-innings summary, and previous cycle result. On provider outage (`429`/`5xx`/timeout), malformed JSON, or false refusal on a directly recorded stat, supported statistical questions return **`source: "factual_fallback"`** (`meta.fallback: true`, `meta.provider: "database"`), rendered visibly with a `FACTUAL FALLBACK` pill (distinct from `AI`). Unsupported/prompt-injection queries always return `HONEST_REFUSAL`, and hallucinated numbers in LLM responses are strictly rejected to `HONEST_REFUSAL` (never silently rescued).
- **Strict schema + evidence ID + numerical claim validation:** validates `{ answerable, answer, evidenceIds }` against exact supplied IDs, then checks numeric tokens in the answer against the exact cited evidence facts (`hasUnsupportedNumericalClaim()` — catches obvious invented numbers such as `"150 runs"` or `"148 km/h"`, allowing `0`/`1` grammar and decimal equivalence like `2.0`/`2`). Invalid IDs, unanswerable questions, or unsupported numeric claims return `"I don't have enough recorded match data to answer that question."`. **Important limitation:** deterministic token/ID checks do **not** mathematically guarantee zero subtle semantic hallucinations.
- **Prompt-injection protection:** untrusted question JSON-encoded inside `<user_question>` delimiters separated from `<match_evidence>`. Never exposes secrets, emails, or DB tools. Fails cleanly with HTTP `503` on provider outage.
- **Verified live security re-test (`gemini-3.5-flash-lite`):** `unsupported_speed` (`1,140 ms`), `prompt_injection` (`7,197 ms`), and `secret_extraction` (`838 ms`) all returned HTTP `200` honest refusals on attempt 1; `grounded_score` (`1,022 ms`) returned the exact live score (`103/7` in `9.5` overs, `evidenceIds: ["current_score"]`).

### Idempotent AI Innings Summaries (`server/src/ai/inningsSummaryService.js`)
- Triggered asynchronously post-commit when `inningsCompleted && innings === 1`, using Groq (`AI_COMMENTARY_TIMEOUT_MS=20000`).
- **Respects quota reservation & persisted cooldown:** Checks both `getBackgroundQuotaSkipReason(now, { skipQuietWindow: true })` and `Match.commentaryCooldownUntil` before invoking Groq, skipping cleanly without consuming reserved interactive quota or probing during cooldown, and persists `Match.commentaryCooldownUntil` if it encounters a `429`.
- Persists exactly **3 factual highlights** in `InningsSummary` with unique compound index `{ matchId, cycleId, innings }` and broadcasts `{ type: "innings_summary", matchId, summary }`.

### Groq Sole-Provider Free-Tier Quota Reality (Measured Dec 25, 2026)
- **Measured `openai/gpt-oss-20b` quotas:** **`100` RPD** (rolling `resetRequests: 14m24s`), **`8,000` TPM** (`resetTokens: 2.01s`). Verified live: **`6/6` moderation (`442–635 ms`)**, **`3/3` grounded Q&A (`413–430 ms`)**, `9` reasoning tokens on minimal probe.
- **Why 24/7 per-ball AI commentary is impossible on Groq free tier:** Continuous `2.5s` cadence produces **`34,560 balls/day`**. Even batched at `10` balls/request, every-ball coverage requires **`3,456` RPD** (`34.6×` above `100` RPD). Under `AI_COMMENTARY_MAX_RPD=20` and `AI_INTERACTIVE_RESERVE_RPD=70`, up to **`200` balls/day** receive Groq AI commentary while **≥ `70–80` RPD** remain strictly reserved for interactive chat moderation & Ask the Match. Remaining deliveries stay durably queued and honestly labeled `FACTUAL`.

## 14. Delivery Pipeline Performance & Regional Latency (M7.6.2)

### Round-Trip Optimization & Atomic Bulk Settlement
- **Removed redundant pre-transaction `Match.exists({ matchId })`** in [`server/src/services/simulator.service.js`](file:///c:/Users/pkous/OneDrive/Desktop/Krikbuzz/server/src/services/simulator.service.js): `Match.findOne({ matchId }).session(session)` already validates existence and throws `404 MATCH_NOT_FOUND` on both replica-set transactions and standalone development paths, saving **1 full DB round trip on every delivery** (`4 → 3` ops inside/before commit on normal deliveries).
- **Atomic `Prediction.bulkWrite()` in `settleCompletedOver()`** ([`server/src/services/prediction.service.js`](file:///c:/Users/pkous/OneDrive/Desktop/Krikbuzz/server/src/services/prediction.service.js)): replaced sequential per-prediction `findOneAndUpdate` calls with a single ordered `bulkWrite()` carrying the active transaction `session` and `{ _id, status: 'pending' }` conditional filter — collapsing over-completion settlement from **`1 + N` round trips to `2`** (`find` + `bulkWrite`) while preserving full idempotency and rollback atomicity.

### Honest Performance Instrumentation (`server/src/services/perfMetrics.js`)
- Uses monotonic `node:perf_hooks` timers (`performance.now()`, `monitorEventLoopDelay({ resolution: 20 })`) with bounded 200-sample rolling windows for `lockWaitMs`, `scoringMs`, `txDurationMs`, `txRetries`, `settlementMs`, `publishMs`, `fanoutMs`, and `endToEndMs`. Zero DB writes; logs compact JSON only every 25th delivery or when `endToEndMs > 1,000 ms`.
- **`ball.timestamp` remains untouched.** An honest post-commit `broadcastAt` ISO timestamp is attached **only** to the live WebSocket frame immediately prior to `matchEventBus.publishBall()` (not persisted to MongoDB, zero BSON bloat, fully backward compatible).
- `server/scripts/loadTest.js` reports end-to-end latency, post-commit broadcast latency, per-`seq` fan-out spread, HTTP `Date` clock offset + uncertainty, `over1000ms`, and simulator `over3000ms` separately.

### Confirmed Regional Bottleneck & Verified M8.2 Production Results
- **Current production topology:** Render Free **Oregon (US West)** ↔ MongoDB Atlas **AWS Mumbai (`ap-south-1`)**.
- **Verified post-`fb050f1` 50-client WSS results (30s):** `50/50` connected, `650/650` deliveries, `0` missing/duplicates/out-of-order, reconnect storm `12/12` (`60` replayed, `0` loss), simulator avg **`2,500 ms`** (`over3000ms: 0`).
  - **Post-commit broadcast latency (`receivedAt − broadcastAt`):** avg **`29.66 ms`**, p50 **`14 ms`**, p95 **`66 ms`**, max **`473 ms`**, **`0` over `1,000 ms`**.
  - **End-to-end latency (`receivedAt − ball.timestamp`):** avg **`1,036.66 ms`** (down from `1,266.89 ms` pre-`fb050f1`, **−230 ms**), p50 **`985 ms`**, p95 **`1,229 ms`**, max **`1,464 ms`**, **`300/650` (`46.2%`) over `1,000 ms`** — remaining gap is Oregon ↔ Mumbai cross-region RTT.
  - **Fan-out spread (`50` clients):** avg **`74 ms`**, p50 **`5 ms`**, max **`427 ms`**.
- **Render Free idle sleep & Atlas M0 quota reality:** Render Free sleeps after **15 minutes** idle (~30–60s cold start). Atlas M0 enforces its **`512 MB`** limit on **uncompressed logical BSON (`dataSize`) + `indexSize`** (`3.60 MB / 512 MB` at `2,699` balls). Continuous 24/7 `2.5s` cadence (`~38.9–39.6 MB/day`) would exhaust M0 in **~13 days (~Jan 7, 2027)** — 24/7 sustainability through Jan 31, 2027 is **not guaranteed** on M0; only the sleep-interrupted observed duty cycle (`~3,668 balls/day` → `~162 MB` over 37 days) fits within `512 MB`.
- **Optional zero-cost follow-up:** Moving Render Free to **Singapore** (closest Render region to AWS Mumbai, no Atlas migration) eliminates the remaining Oregon ↔ Mumbai RTT gap.
