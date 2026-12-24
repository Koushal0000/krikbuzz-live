import mongoose from 'mongoose';

let cachedTxSupport = null;

/**
 * Checks whether the active MongoDB connection supports multi-document ACID
 * transactions (replica set or mongos / MongoDB Atlas).
 */
export async function supportsTransactions() {
  const key = `${mongoose.connection.host}:${mongoose.connection.port}/${mongoose.connection.name}`;
  if (cachedTxSupport !== null && cachedTxSupport.uri === key) {
    return cachedTxSupport.supported;
  }
  const hello = await mongoose.connection.db.admin().command({ hello: 1 });
  const supported = Boolean(hello?.setName || hello?.msg === 'isdbgrid');
  cachedTxSupport = { uri: key, supported };
  return supported;
}

export function resetTransactionSupportCache() {
  cachedTxSupport = null;
}

/**
 * Single-process FIFO mutex per matchId.
 *
 * Shared by:
 *   - automatic simulator ticks (`simulateOneDelivery`)
 *   - admin manual simulation (`POST /api/matches/:id/simulate`)
 *   - prediction submission & eligibility locking (`createPrediction`)
 *   - startup settlement recovery (`recoverUnsettledPredictions`)
 *
 * Ensures prediction eligibility validation + insert and delivery generation
 * NEVER interleave inside the Node process.
 *
 * Multi-instance scaling note:
 *   Run one dedicated simulator leader; cross-instance correctness relies on
 *   MongoDB transactions, the unique `{ userId, matchId, cycleId, innings, over }`
 *   prediction index, and the unique `{ matchId, seq }` ball index.
 */
const matchLocks = new Map();

export function withMatchLock(matchId, task) {
  const previous = matchLocks.get(matchId) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => {
    release = resolve;
  });
  matchLocks.set(matchId, previous.then(() => current));

  return previous.then(async () => {
    try {
      return await task();
    } finally {
      release();
      if (matchLocks.get(matchId) === current) {
        matchLocks.delete(matchId);
      }
    }
  });
}
