function checkoutDedicatedClient(dbClient) {
  if (!dbClient) return null;
  if (typeof dbClient.connect === 'function') return dbClient.connect();
  if (typeof dbClient.getClient === 'function') return dbClient.getClient();
  if (dbClient.pool && typeof dbClient.pool.connect === 'function') return dbClient.pool.connect();
  return null;
}

/**
 * Run `fn(txClient)` inside an explicit PostgreSQL transaction (BEGIN/COMMIT/ROLLBACK)
 * using a single dedicated client checked out from the pool.
 */
async function withTransaction(dbClient, fn) {
  if (dbClient && dbClient._inServeSyncTx) {
    return fn(dbClient);
  }

  // Always check out a dedicated client when given a Pool or config/db wrapper (connect / getClient / pool)
  const dedicatedPromise = checkoutDedicatedClient(dbClient);
  if (dedicatedPromise) {
    const client = await dedicatedPromise;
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
      if (typeof client.release === 'function') {
        client.release();
      }
    }
  }

  // Fallback for single-client / mock without pool checkout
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
