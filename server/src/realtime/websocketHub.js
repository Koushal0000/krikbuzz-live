import { WebSocketServer } from 'ws';
import { Match } from '../models/Match.js';
import { matchEventBus } from '../services/matchEventBus.js';
import { performance, recordFanoutPerf } from '../services/perfMetrics.js';
import { ConnectionRegistry } from './connectionRegistry.js';
import {
  DEFAULT_HEARTBEAT_INTERVAL_MS,
  DEFAULT_MAX_BUFFERED_BYTES,
  DEFAULT_MAX_CONNECTIONS,
  DEFAULT_MAX_PENDING_BUFFER,
  DEFAULT_REPLAY_BATCH_SIZE,
  MAX_INBOUND_MESSAGE_BYTES,
  parseClientMessage,
  parseUpgradeRequest,
  serializeControlMessage,
  WS_CLOSE_CODES,
} from './protocol.js';
import { runRaceFreeReplay } from './replayService.js';

const WS_OPEN = 1;

function rejectUpgrade(socket, statusCode, message) {
  const statusText =
    statusCode === 400
      ? 'Bad Request'
      : statusCode === 403
      ? 'Forbidden'
      : statusCode === 404
      ? 'Not Found'
      : statusCode === 429
      ? 'Too Many Requests'
      : 'Service Unavailable';

  const body = JSON.stringify({ error: message });
  socket.write(
    `HTTP/1.1 ${statusCode} ${statusText}\r\n` +
      `Content-Type: application/json\r\n` +
      `Content-Length: ${Buffer.byteLength(body)}\r\n` +
      `Connection: close\r\n\r\n` +
      body
  );
  socket.destroy();
}

/**
 * Attaches a native `ws` WebSocket server onto the existing Node `http.Server`
 * at `/ws?matchId=<id>&since=<seq>`.
 *
 * Future realtime channels (`chat`, `leaderboard`, `commentary`, `innings_summary`)
 * can broadcast over the exact same `ConnectionRegistry` via `hub.broadcastToMatch()`.
 */
export function attachWebSocketServer(
  httpServer,
  {
    allowedOrigins = [],
    heartbeatIntervalMs = DEFAULT_HEARTBEAT_INTERVAL_MS,
    maxConnections = DEFAULT_MAX_CONNECTIONS,
    maxBufferedBytes = DEFAULT_MAX_BUFFERED_BYTES,
    maxPendingBuffer = DEFAULT_MAX_PENDING_BUFFER,
    replayBatchSize = DEFAULT_REPLAY_BATCH_SIZE,
    beforeReplayQueryHook = null,
    beforeBufferDrainHook = null,
  } = {}
) {
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_INBOUND_MESSAGE_BYTES,
    perMessageDeflate: false, // Disabled to avoid CPU spikes during high-fanout broadcasts
  });

  const registry = new ConnectionRegistry();
  let shuttingDown = false;

  const terminateSlowClient = (entry, reason) => {
    if (entry.state === 'CLOSING') return;
    entry.state = 'CLOSING';
    registry.remove(entry);
    try {
      if (entry.ws.readyState === WS_OPEN) {
        entry.ws.send(
          serializeControlMessage('error', {
            code: 'SLOW_CLIENT',
            message: reason,
            lastSentSeq: entry.lastSentSeq,
            recoverable: true,
          })
        );
        entry.ws.close(WS_CLOSE_CODES.SLOW_CLIENT, 'Slow client');
      } else {
        entry.ws.terminate();
      }
    } catch {
      entry.ws.terminate();
    }
  };

  /**
   * Fans out a committed live ball event to every client subscribed to `matchId`.
   * Serializes the payload ONCE per broadcast — never runs DB queries per fan.
   */
  const broadcastBall = (ballEvent) => {
    const subscribers = registry.getByMatch(ballEvent.matchId);
    if (!subscribers || subscribers.size === 0) return;

    const fanoutStart = performance.now();
    const serialized = JSON.stringify(ballEvent);

    // Copy reference list so removals during iteration never skip neighbors
    for (const entry of [...subscribers]) {
      if (entry.state === 'CLOSING') {
        registry.remove(entry);
        continue;
      }

      if (entry.state === 'REPLAYING') {
        if (entry.pendingLiveBuffer.length >= maxPendingBuffer) {
          terminateSlowClient(entry, 'Pending live buffer exceeded during replay.');
          continue;
        }
        entry.pendingLiveBuffer.push({ event: ballEvent, serialized });
        continue;
      }

      // LIVE state
      if (entry.ws.readyState !== WS_OPEN) {
        registry.remove(entry);
        continue;
      }

      if (ballEvent.seq <= entry.lastSentSeq) {
        continue;
      }

      if (entry.ws.bufferedAmount > maxBufferedBytes) {
        terminateSlowClient(entry, 'Client send buffer exceeded threshold.');
        continue;
      }

      entry.ws.send(serialized);
      entry.lastSentSeq = ballEvent.seq;
    }

    recordFanoutPerf(performance.now() - fanoutStart);
  };

  /**
   * Extensible broadcast helper for future typed messages (`chat`, `leaderboard`,
   * `commentary`, `innings_summary`) without interfering with ball sequence cursor.
   */
  const broadcastToMatch = (matchId, messageObj) => {
    const subscribers = registry.getByMatch(matchId);
    if (!subscribers || subscribers.size === 0) return;

    const serialized = JSON.stringify(messageObj);
    for (const entry of [...subscribers]) {
      if (entry.state !== 'LIVE' || entry.ws.readyState !== WS_OPEN) continue;
      if (entry.ws.bufferedAmount > maxBufferedBytes) {
        terminateSlowClient(entry, 'Client send buffer exceeded threshold.');
        continue;
      }
      entry.ws.send(serialized);
    }
  };

  const unsubscribeBall = matchEventBus.onBall(broadcastBall);
  const unsubscribeRealtime = matchEventBus.onRealtime(({ matchId, message }) => {
    broadcastToMatch(matchId, message);
  });

  // Heartbeat loop detecting dead/abandoned connections without blocking simulation
  const heartbeatTimer = setInterval(() => {
    for (const entry of [...registry.allEntries()]) {
      if (!entry.isAlive) {
        registry.remove(entry);
        entry.ws.terminate();
        continue;
      }
      entry.isAlive = false;
      try {
        if (entry.ws.readyState === WS_OPEN) {
          entry.ws.ping();
        }
      } catch {
        registry.remove(entry);
        entry.ws.terminate();
      }
    }
  }, heartbeatIntervalMs);
  heartbeatTimer.unref?.();

  // Simple sliding-window upgrade throttle (generous: 200 upgrades / 10s per IP
  // so 50-client simultaneous connects and reconnect storms pass effortlessly).
  const upgradeHitsByIp = new Map();
  const UPGRADE_WINDOW_MS = 10000;
  const UPGRADE_MAX_PER_IP = 200;

  const isUpgradeRateLimited = (ip) => {
    const now = Date.now();
    const hits = (upgradeHitsByIp.get(ip) || []).filter(
      (ts) => now - ts < UPGRADE_WINDOW_MS
    );
    if (hits.length >= UPGRADE_MAX_PER_IP) {
      upgradeHitsByIp.set(ip, hits);
      return true;
    }
    hits.push(now);
    upgradeHitsByIp.set(ip, hits);
    return false;
  };

  const onUpgrade = async (req, socket, head) => {
    if (shuttingDown) {
      rejectUpgrade(socket, 503, 'Server is shutting down.');
      return;
    }

    const parsed = parseUpgradeRequest(req, allowedOrigins);
    if (!parsed.ok) {
      rejectUpgrade(socket, parsed.status, parsed.message);
      return;
    }

    const clientIp = req.socket?.remoteAddress || 'unknown';
    if (isUpgradeRateLimited(clientIp)) {
      rejectUpgrade(socket, 429, 'Too many WebSocket connection attempts.');
      return;
    }

    if (registry.getTotalCount() >= maxConnections) {
      rejectUpgrade(socket, 503, 'Maximum WebSocket connections reached.');
      return;
    }

    let matchExists;
    try {
      matchExists = await Match.exists({ matchId: parsed.matchId });
    } catch {
      rejectUpgrade(socket, 503, 'Unable to verify match availability.');
      return;
    }

    if (!matchExists) {
      rejectUpgrade(socket, 404, `Match not found: ${parsed.matchId}`);
      return;
    }

    if (shuttingDown || socket.destroyed) {
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, parsed);
    });
  };

  const onConnection = (ws, { matchId, since }) => {
    const entry = registry.createEntry({ ws, matchId, since });
    // Register in REPLAYING state BEFORE any async database query!
    registry.add(entry);

    ws.on('pong', () => {
      entry.isAlive = true;
    });

    ws.on('message', (rawData) => {
      const parsed = parseClientMessage(rawData);
      if (!parsed.ok) {
        if (ws.readyState === WS_OPEN) {
          ws.send(
            serializeControlMessage('error', {
              code: parsed.code,
              message: parsed.message,
              recoverable: true,
            })
          );
        }
        return;
      }

      if (parsed.type === 'ping' && ws.readyState === WS_OPEN) {
        ws.send(serializeControlMessage('pong', { ts: Date.now() }));
      }
    });

    ws.on('close', () => {
      registry.remove(entry);
    });

    ws.on('error', () => {
      registry.remove(entry);
      try {
        ws.terminate();
      } catch {
        // ignore double-close errors
      }
    });

    runRaceFreeReplay({
      entry,
      batchSize: replayBatchSize,
      maxBufferedBytes,
      onSlowClient: terminateSlowClient,
      beforeReplayQueryHook,
      beforeBufferDrainHook,
    });
  };

  wss.on('connection', onConnection);
  httpServer.on('upgrade', onUpgrade);

  const close = () =>
    new Promise((resolve) => {
      if (shuttingDown) {
        resolve();
        return;
      }
      shuttingDown = true;
      clearInterval(heartbeatTimer);
      unsubscribeBall();
      unsubscribeRealtime();
      httpServer.off('upgrade', onUpgrade);

      for (const entry of [...registry.allEntries()]) {
        try {
          if (entry.ws.readyState === WS_OPEN) {
            entry.ws.close(WS_CLOSE_CODES.GOING_AWAY, 'Server shutting down');
          } else {
            entry.ws.terminate();
          }
        } catch {
          entry.ws.terminate();
        }
      }
      registry.clear();
      wss.close(() => resolve());
    });

  return {
    wss,
    registry,
    broadcastToMatch,
    getActiveCount: (matchId) =>
      matchId ? registry.getMatchCount(matchId) : registry.getTotalCount(),
    close,
  };
}
