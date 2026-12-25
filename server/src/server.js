import http from 'node:http';
import { getActiveAIConfig } from './ai/aiProvider.js';
import { CommentaryWorker, ensureCommentaryActivationSeq } from './ai/commentaryService.js';
import { generateInningsSummary } from './ai/inningsSummaryService.js';
import { createApp } from './app.js';
import { connectDB, disconnectDB } from './config/db.js';
import { getEnv } from './config/env.js';
import { registerCommentaryWorker } from './controllers/ai.controller.js';
import { DEMO_MATCH_ID } from './cricket/cricketConstants.js';
import { Ball } from './models/Ball.js';
import { ChatMessage } from './models/ChatMessage.js';
import { InningsSummary } from './models/InningsSummary.js';
import { Match } from './models/Match.js';
import { Prediction } from './models/Prediction.js';
import { attachWebSocketServer } from './realtime/websocketHub.js';
import { ensureDemoMatch } from './services/match.service.js';
import { matchEventBus } from './services/matchEventBus.js';
import { recoverUnsettledPredictions } from './services/prediction.service.js';
import { MatchSimulator } from './services/simulator.service.js';

/**
 * Checks for orphaned balls left behind by an abrupt crash in local standalone
 * MongoDB development mode (where multi-document transactions are unavailable).
 * Never deletes balls; fails loudly on unexpected divergence.
 */
async function verifyMatchSequenceIntegrity(matchId) {
  const [matchDoc, latestBall] = await Promise.all([
    Match.findOne({ matchId }).select('lastSeq').lean(),
    Ball.findOne({ matchId }).sort({ seq: -1 }).select('seq').lean(),
  ]);

  const maxBallSeq = latestBall?.seq ?? 0;
  const matchSeq = matchDoc?.lastSeq ?? 0;

  if (maxBallSeq !== matchSeq) {
    throw new Error(
      `Sequence integrity mismatch for "${matchId}": Match.lastSeq=${matchSeq}, max Ball.seq=${maxBallSeq}. Inspect and reconcile before restarting.`
    );
  }
}

/**
 * Entry point for the unified HTTP + native WebSocket server.
 * Both REST API (`/api/*`) and native `ws` (`/ws?matchId=<id>&since=<seq>`)
 * share the exact same `http.Server` and port.
 */
async function startServer() {
  const env = getEnv();

  await connectDB(env.MONGODB_URI);
  console.log('[db] Connected to MongoDB.');

  await Promise.all([
    Match.syncIndexes(),
    Ball.syncIndexes(),
    Prediction.syncIndexes(),
    ChatMessage.syncIndexes(),
    InningsSummary.syncIndexes(),
  ]);
  const demoMatch = await ensureDemoMatch(DEMO_MATCH_ID);
  void demoMatch;
  await verifyMatchSequenceIntegrity(DEMO_MATCH_ID);
  const recovery = await recoverUnsettledPredictions(DEMO_MATCH_ID);
  if (recovery.recoveredSettled > 0 || recovery.recoveredVoided > 0) {
    console.log(
      `[predictions] Startup recovery complete (settled=${recovery.recoveredSettled}, voided=${recovery.recoveredVoided}).`
    );
  }
  console.log(`[match] Persistent demo match "${DEMO_MATCH_ID}" ready.`);

  const app = createApp();
  const server = http.createServer(app);

  const wsHub = attachWebSocketServer(server, {
    allowedOrigins: env.allowedOrigins,
    heartbeatIntervalMs: env.WS_HEARTBEAT_INTERVAL_MS,
    maxConnections: env.WS_MAX_CONNECTIONS,
    maxBufferedBytes: env.WS_MAX_BUFFERED_BYTES,
    maxPendingBuffer: env.WS_MAX_PENDING_BUFFER,
    replayBatchSize: env.WS_REPLAY_BATCH_SIZE,
  });
  console.log('[ws] Native WebSocket server attached at /ws.');

  const interactiveAI = getActiveAIConfig('interactive');
  const commentaryAI = getActiveAIConfig('commentary');
  console.log(
    `[ai] interactive=${interactiveAI.provider}/${interactiveAI.model} (key=${interactiveAI.apiKey ? 'set' : 'missing'}) commentary=${commentaryAI.provider}/${commentaryAI.model} (key=${commentaryAI.apiKey ? 'set' : 'missing'})`
  );

  let commentaryWorker = null;
  let unsubscribeInningsSummary = null;
  if (env.commentaryEnabled && commentaryAI.apiKey) {
    // Persisted one-time activation boundary: excludes pre-M6 backlog while
    // NEVER abandoning eligible post-activation balls across restarts.
    const activationSeq = await ensureCommentaryActivationSeq(DEMO_MATCH_ID);
    commentaryWorker = new CommentaryWorker({
      matchId: DEMO_MATCH_ID,
      batchSize: env.AI_COMMENTARY_BATCH_SIZE,
      maxWaitMs: env.AI_COMMENTARY_MAX_WAIT_MS,
      maxRpm: env.AI_COMMENTARY_MAX_RPM,
      maxRetries: env.AI_COMMENTARY_MAX_RETRIES,
      timeoutMs: env.AI_COMMENTARY_TIMEOUT_MS,
      workerConcurrency: env.AI_COMMENTARY_CONCURRENCY,
      minSeq: activationSeq,
    });
    const hydratedCooldown = await commentaryWorker.hydrateCooldownFromMatch();
    registerCommentaryWorker(commentaryWorker);
    commentaryWorker.start();
    console.log(
      `[commentary] Async worker started (provider=${commentaryAI.provider}/${commentaryAI.model}, batchSize=${env.AI_COMMENTARY_BATCH_SIZE}, timeoutMs=${env.AI_COMMENTARY_TIMEOUT_MS}, concurrency=${env.AI_COMMENTARY_CONCURRENCY}, maxWaitMs=${env.AI_COMMENTARY_MAX_WAIT_MS}, maxRpm=${env.AI_COMMENTARY_MAX_RPM}, activationSeq=${activationSeq}${hydratedCooldown ? `, cooldownUntil=${hydratedCooldown}` : ''}).`
    );

    // Async post-commit 3-highlight innings summary (never blocks ball pipeline)
    unsubscribeInningsSummary = matchEventBus.onBall((ballEvent) => {
      if (ballEvent.inningsCompleted && ballEvent.innings === 1) {
        generateInningsSummary({
          matchId: ballEvent.matchId,
          cycleId: ballEvent.cycleId,
          innings: 1,
        }).catch((err) => {
          console.error('[summary] Async innings summary failed:', err.message);
        });
      }
    });
  } else {
    console.log('[commentary] Async AI commentary worker disabled (no AI_API_KEY or AI_COMMENTARY_ENABLED=false).');
  }

  let simulator = null;
  if (env.simulatorEnabled) {
    simulator = new MatchSimulator({
      matchId: DEMO_MATCH_ID,
      intervalMs: env.SIMULATOR_INTERVAL_MS,
    });
    await simulator.start();
    console.log(
      `[simulator] Started background simulation for "${DEMO_MATCH_ID}" (interval=${env.SIMULATOR_INTERVAL_MS}ms).`
    );
  } else {
    console.log('[simulator] Background simulation disabled by configuration.');
  }

  server.listen(env.PORT, () => {
    console.log(
      `[server] Krikbuzz Live API + WS listening on port ${env.PORT} (${env.NODE_ENV})`
    );
  });

  let shuttingDown = false;
  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[server] Received ${signal}. Shutting down gracefully...`);

    const forceTimer = setTimeout(() => process.exit(1), 10000);
    forceTimer.unref?.();

    try {
      if (simulator) {
        await simulator.stop();
        console.log('[simulator] Stopped cleanly.');
      }
      if (unsubscribeInningsSummary) {
        unsubscribeInningsSummary();
      }
      if (commentaryWorker) {
        await commentaryWorker.stop();
        console.log('[commentary] Worker stopped cleanly.');
      }
      await wsHub.close();
      console.log('[ws] Closed cleanly.');

      await new Promise((resolve) => server.close(resolve));
      await disconnectDB();
      console.log('[db] Disconnected from MongoDB.');
      clearTimeout(forceTimer);
      process.exit(0);
    } catch (err) {
      console.error('[server] Error during shutdown:', err.message);
      clearTimeout(forceTimer);
      process.exit(1);
    }
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

startServer().catch((err) => {
  console.error('[server] Fatal startup error:', err.message);
  process.exit(1);
});
