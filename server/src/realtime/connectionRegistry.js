/**
 * Match-scoped WebSocket connection registry.
 * Stores active clients in `Map<matchId, Set<ConnectionEntry>>` so events for
 * one match never leak to subscribers of another match, and closed connections
 * are cleanly pruned.
 */
export class ConnectionRegistry {
  constructor() {
    this.byMatch = new Map();
    this.totalCount = 0;
  }

  createEntry({ ws, matchId, since }) {
    return {
      ws,
      matchId,
      since,
      state: 'REPLAYING', // 'REPLAYING' | 'LIVE' | 'CLOSING'
      lastSentSeq: since,
      pendingLiveBuffer: [],
      isAlive: true,
      connectedAt: Date.now(),
    };
  }

  add(entry) {
    let set = this.byMatch.get(entry.matchId);
    if (!set) {
      set = new Set();
      this.byMatch.set(entry.matchId, set);
    }
    if (!set.has(entry)) {
      set.add(entry);
      this.totalCount += 1;
    }
  }

  remove(entry) {
    const set = this.byMatch.get(entry.matchId);
    if (!set) return false;
    const deleted = set.delete(entry);
    if (deleted) {
      this.totalCount = Math.max(0, this.totalCount - 1);
    }
    if (set.size === 0) {
      this.byMatch.delete(entry.matchId);
    }
    entry.state = 'CLOSING';
    entry.pendingLiveBuffer.length = 0;
    return deleted;
  }

  getByMatch(matchId) {
    return this.byMatch.get(matchId) || null;
  }

  getMatchCount(matchId) {
    return this.byMatch.get(matchId)?.size || 0;
  }

  getTotalCount() {
    return this.totalCount;
  }

  *allEntries() {
    for (const set of this.byMatch.values()) {
      for (const entry of set) {
        yield entry;
      }
    }
  }

  clear() {
    for (const entry of this.allEntries()) {
      entry.state = 'CLOSING';
      entry.pendingLiveBuffer.length = 0;
    }
    this.byMatch.clear();
    this.totalCount = 0;
  }
}
