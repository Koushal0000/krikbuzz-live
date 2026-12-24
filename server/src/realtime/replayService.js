import { Ball } from '../models/Ball.js';
import { Match } from '../models/Match.js';
import { serializeBallEvent } from '../services/match.service.js';
import {
  DEFAULT_MAX_BUFFERED_BYTES,
  DEFAULT_REPLAY_BATCH_SIZE,
  serializeControlMessage,
  WS_CLOSE_CODES,
} from './protocol.js';

const WS_OPEN = 1;
const MAX_RECOVERY_ROUNDS = 3;

function sendPayload(entry, payload, maxBufferedBytes, onSlowClient) {
  const { ws } = entry;
  if (!ws || ws.readyState !== WS_OPEN || entry.state === 'CLOSING') {
    return false;
  }

  if (ws.bufferedAmount > maxBufferedBytes) {
    onSlowClient(entry, 'WebSocket send buffer threshold exceeded.');
    return false;
  }

  ws.send(payload);
  return true;
}

/**
 * Fetches and sends persisted deliveries in bounded ascending batches from
 * `(entry.lastSentSeq, targetHighWater]` without loading an unbounded history
 * array into Node memory.
 */
async function streamPersistedRange({
  entry,
  targetHighWater,
  batchSize,
  maxBufferedBytes,
  onSlowClient,
}) {
  let sentCount = 0;

  while (entry.state === 'REPLAYING' && entry.lastSentSeq < targetHighWater) {
    const docs = await Ball.find({
      matchId: entry.matchId,
      seq: { $gt: entry.lastSentSeq, $lte: targetHighWater },
    })
      .sort({ seq: 1 })
      .limit(batchSize)
      .lean();

    if (entry.state !== 'REPLAYING') {
      return sentCount;
    }

    if (docs.length === 0) {
      break;
    }

    for (const doc of docs) {
      if (entry.state !== 'REPLAYING') {
        return sentCount;
      }

      if (doc.seq <= entry.lastSentSeq) {
        continue;
      }

      const event = serializeBallEvent(doc);
      const sent = sendPayload(entry, JSON.stringify(event), maxBufferedBytes, onSlowClient);
      if (!sent) {
        return sentCount;
      }

      entry.lastSentSeq = event.seq;
      sentCount += 1;
    }
  }

  return sentCount;
}

/**
 * Executes the race-free historical replay and atomic buffer-drain transition
 * from `REPLAYING` → `LIVE`.
 *
 * Precondition: `entry` MUST already be added to `ConnectionRegistry` in state
 * `REPLAYING` before this function starts, so every live event committed during
 * any database query is captured in `entry.pendingLiveBuffer`.
 */
export async function runRaceFreeReplay({
  entry,
  batchSize = DEFAULT_REPLAY_BATCH_SIZE,
  maxBufferedBytes = DEFAULT_MAX_BUFFERED_BYTES,
  onSlowClient,
  beforeReplayQueryHook = null,
  beforeBufferDrainHook = null,
}) {
  try {
    if (typeof beforeReplayQueryHook === 'function') {
      await beforeReplayQueryHook({ entry });
    }

    if (entry.state !== 'REPLAYING') return;

    const matchMeta = await Match.findOne({ matchId: entry.matchId })
      .select('lastSeq')
      .lean();

    if (!matchMeta) {
      if (entry.ws.readyState === WS_OPEN) {
        entry.ws.send(
          serializeControlMessage('error', {
            code: 'MATCH_NOT_FOUND',
            message: `Match not found: ${entry.matchId}`,
            recoverable: false,
          })
        );
        entry.ws.close(WS_CLOSE_CODES.POLICY_VIOLATION, 'Match not found');
      }
      entry.state = 'CLOSING';
      return;
    }

    const highWaterSeq = matchMeta.lastSeq;

    // Handle cursors ahead of the server's committed sequence explicitly.
    if (entry.since > highWaterSeq) {
      if (entry.ws.readyState === WS_OPEN) {
        entry.ws.send(
          serializeControlMessage('error', {
            code: 'CURSOR_AHEAD',
            message: `Requested cursor seq=${entry.since} is ahead of committed seq=${highWaterSeq}.`,
            latestSeq: highWaterSeq,
            recoverable: true,
          })
        );
        entry.ws.close(WS_CLOSE_CODES.CURSOR_AHEAD, 'Cursor ahead of committed state');
      }
      entry.state = 'CLOSING';
      return;
    }

    let replayedCount = await streamPersistedRange({
      entry,
      targetHighWater: highWaterSeq,
      batchSize,
      maxBufferedBytes,
      onSlowClient,
    });

    if (entry.state !== 'REPLAYING') return;

    // Deterministic test hook for injecting a delivery right before buffer drain
    if (typeof beforeBufferDrainHook === 'function') {
      await beforeBufferDrainHook({ entry, highWaterSeq });
    }

    if (entry.state !== 'REPLAYING') return;

    // Drain buffered live events synchronously; if a gap is discovered (e.g.
    // delayed post-commit event publication), recover missing persisted range
    // from MongoDB before transitioning atomically to LIVE.
    let recoveryRounds = 0;
    while (entry.state === 'REPLAYING') {
      const pending = entry.pendingLiveBuffer
        .slice()
        .sort((a, b) => a.event.seq - b.event.seq);
      entry.pendingLiveBuffer.length = 0;

      let gapTargetSeq = null;

      for (const item of pending) {
        const { event, serialized } = item;
        if (event.seq <= entry.lastSentSeq) {
          continue; // Deduplicate already-replayed event
        }
        if (event.seq > entry.lastSentSeq + 1) {
          // Sequence gap detected — put remaining events back & recover from DB
          gapTargetSeq = event.seq;
          entry.pendingLiveBuffer.push(
            ...pending.filter((p) => p.event.seq >= event.seq)
          );
          break;
        }

        const sent = sendPayload(entry, serialized, maxBufferedBytes, onSlowClient);
        if (!sent) return;
        entry.lastSentSeq = event.seq;
        replayedCount += 1;
      }

      if (gapTargetSeq !== null) {
        recoveryRounds += 1;
        if (recoveryRounds > MAX_RECOVERY_ROUNDS) {
          if (entry.ws.readyState === WS_OPEN) {
            entry.ws.send(
              serializeControlMessage('error', {
                code: 'REPLAY_GAP',
                message: 'Could not resolve sequence gap during replay. Please reconnect.',
                lastSentSeq: entry.lastSentSeq,
                recoverable: true,
              })
            );
            entry.ws.close(WS_CLOSE_CODES.REPLAY_GAP, 'Replay gap recovery exceeded');
          }
          entry.state = 'CLOSING';
          return;
        }

        replayedCount += await streamPersistedRange({
          entry,
          targetHighWater: gapTargetSeq,
          batchSize,
          maxBufferedBytes,
          onSlowClient,
        });
        continue;
      }

      // Synchronous transition to LIVE — zero `await` between empty buffer check
      // and setting `entry.state = 'LIVE'`, preventing any async race window.
      const controlSent = sendPayload(
        entry,
        serializeControlMessage('replay_complete', {
          matchId: entry.matchId,
          highWaterSeq: entry.lastSentSeq,
          lastSentSeq: entry.lastSentSeq,
          replayedCount,
          cursorAhead: false,
        }),
        maxBufferedBytes,
        onSlowClient
      );

      if (!controlSent) return;
      entry.state = 'LIVE';
      break;
    }
  } catch (err) {
    console.error(`[ws] Replay error for match "${entry.matchId}":`, err.message);
    if (entry.ws.readyState === WS_OPEN) {
      entry.ws.send(
        serializeControlMessage('error', {
          code: 'REPLAY_FAILED',
          message: 'Failed to replay missed deliveries. Please reconnect.',
          recoverable: true,
        })
      );
      entry.ws.close(WS_CLOSE_CODES.INTERNAL_ERROR, 'Replay failure');
    }
    entry.state = 'CLOSING';
  }
}
