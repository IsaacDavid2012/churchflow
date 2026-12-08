/**
 * Run `fn(txClient)` inside an explicit PostgreSQL transaction (BEGIN/COMMIT/ROLLBACK)
 * using a single dedicated client checked out from the pool.
 */
async function withTransaction(dbClient, fn) {
  if (dbClient && dbClient._inServeSyncTx) {
    return fn(dbClient);
  }

  // If dbClient is a Pool (has .connect), check out a dedicated client
  if (dbClient && typeof dbClient.connect === 'function') {
    const client = await dbClient.connect();
    client._inServeSyncTx = true;
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch (_) {}
      throw err;
    } finally {
      client._inServeSyncTx = false;
      client.release();
    }
  }

  // Fallback for single-client / pg-mem pool without .connect
  dbClient._inServeSyncTx = true;
  await dbClient.query('BEGIN');
  try {
    const result = await fn(dbClient);
    await dbClient.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await dbClient.query('ROLLBACK');
    } catch (_) {}
    throw err;
  } finally {
    dbClient._inServeSyncTx = false;
  }
}

async function acquireXactAdvisoryLock(txClient, lockKey) {
  try {
    await txClient.query('SELECT pg_advisory_xact_lock(hashtext($1::text))', [String(lockKey)]);
  } catch (_) {
    // pg-mem does not implement pg_advisory_xact_lock
  }
}

module.exports = {
  withTransaction,
  acquireXactAdvisoryLock,
};
