import { EventEmitter } from 'node:events';

/**
 * Internal in-process event bus decoupling database persistence from future
 * WebSocket fan-out (Milestone 3).
 * Events are emitted strictly AFTER a MongoDB transaction commits.
 */
class MatchEventBus extends EventEmitter {
  publishBall(ballEvent) {
    this.emit('ball', ballEvent);
  }

  onBall(listener) {
    this.on('ball', listener);
    return () => this.off('ball', listener);
  }

  /**
   * Publishes non-ball typed realtime events (`prediction_window`,
   * `prediction_settled`, `leaderboard`, and future M5 events) strictly AFTER
   * database persistence succeeds. Does NOT increment ball sequence numbers.
   */
  publishRealtime(matchId, message) {
    this.emit('realtime', { matchId, message });
  }

  onRealtime(listener) {
    this.on('realtime', listener);
    return () => this.off('realtime', listener);
  }
}

export const matchEventBus = new MatchEventBus();
matchEventBus.setMaxListeners(50);
