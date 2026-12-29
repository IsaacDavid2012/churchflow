const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const { Pool } = require('pg');
const { v4: uuidv4 } = require('uuid');

const { approveAction, approveAllPending, proposeApproval } = require('../src/services/approvalService');
const { createSwapRequest, respondToSwapRequest } = require('../src/services/swapService');
const { undoAuditAction } = require('../src/services/auditService');
const { autoShuffleService } = require('../src/services/shuffleService');
const { runDeadlineCheckJob, withAdvisoryJobLock } = require('../src/services/cronService');
const { withTransaction } = require('../src/db/tx');

const RUN_REAL_PG = process.env.REAL_PG_HOST || process.env.DB_HOST === '127.0.0.1';

describe('F-02: Real PostgreSQL 16 Concurrency, Locking & Rollback Tests', { skip: !RUN_REAL_PG }, () => {
  let pool;

  before(async () => {
    pool = new Pool({
      host: process.env.REAL_PG_HOST || '127.0.0.1',
      port: parseInt(process.env.REAL_PG_PORT || '5440', 10),
      user: process.env.DB_USER || 'servesync',
      password: process.env.DB_PASSWORD || 'fix_audit_db_password_123',
      database: process.env.DB_NAME || 'servesync_fix',
      max: 25,
    });
  });

  after(async () => {
    if (pool) await pool.end();
  });

  test('10 parallel approveAction calls -> exactly 1 succeeds, 9 return 409 (x20 runs)', async () => {
    const posId = (await pool.query("INSERT INTO positions_template (name, sort_order) VALUES ($1, 1) RETURNING id", [`RacePos_${Date.now()}`])).rows[0].id;
    const m1 = (await pool.query("INSERT INTO musicians (name, roles, active) VALUES ('R1', ARRAY['Drums'], true) RETURNING id")).rows[0].id;
    const m2 = (await pool.query("INSERT INTO musicians (name, roles, active) VALUES ('R2', ARRAY['Drums'], true) RETURNING id")).rows[0].id;
    const svcId = (await pool.query("INSERT INTO services (service_date, token, status) VALUES ('2028-01-01', $1, 'rostered') RETURNING id", [uuidv4().slice(0, 10)])).rows[0].id;
    const a1 = (await pool.query("INSERT INTO assignments (service_id, position_id, musician_id, role_slot, status) VALUES ($1, $2, $3, 'primary', 'pending') RETURNING id", [svcId, posId, m1])).rows[0].id;

    for (let iter = 0; iter < 20; iter++) {
      const prop = await proposeApproval(pool, {
        actionType: 'deadline_auto_promote',
        title: `Race Approve ${iter}`,
        summary: 'Race test',
        dedupeKey: `race_approve_${svcId}_${iter}`,
        payload: {
          serviceId: svcId,
          primaryAssignId: a1,
          backupAssignId: null,
          backupMusicianId: m2,
          positionName: 'Drums',
          oldPrimaryName: 'R1',
          promotedBackupName: 'R2',
        },
      });

      const results = await Promise.allSettled(
        Array.from({ length: 10 }, () => approveAction(pool, prop.approval.id, { id: null, name: 'Admin' }))
      );
      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const conflicts = results.filter((r) => r.status === 'rejected' && r.reason?.statusCode === 409);

      assert.strictEqual(fulfilled.length, 1, `Iter ${iter}: expected exactly 1 fulfilled`);
      assert.strictEqual(conflicts.length, 9, `Iter ${iter}: expected 9 conflicts (409)`);
    }
  });

  test('10 parallel respondToSwapRequest calls -> exactly 1 succeeds, 9 return 409 (x20 runs)', async () => {
    const posId = (await pool.query("INSERT INTO positions_template (name, sort_order) VALUES ('Keys', 2) ON CONFLICT (name) DO UPDATE SET sort_order = 2 RETURNING id")).rows[0].id;
    const m1 = (await pool.query("INSERT INTO musicians (name, roles, active) VALUES ('S1', ARRAY['Keys'], true) RETURNING id")).rows[0].id;
    const m2 = (await pool.query("INSERT INTO musicians (name, roles, active) VALUES ('S2', ARRAY['Keys'], true) RETURNING id")).rows[0].id;

    for (let iter = 0; iter < 20; iter++) {
      const svcId = (await pool.query("INSERT INTO services (service_date, token, status) VALUES ('2028-02-01', $1, 'rostered') RETURNING id", [uuidv4().slice(0, 10)])).rows[0].id;
      await pool.query(
        "INSERT INTO assignments (service_id, position_id, musician_id, role_slot, status) VALUES ($1, $2, $3, 'primary', 'confirmed')",
        [svcId, posId, m1]
      );
      const swap = await createSwapRequest(pool, {
        serviceId: svcId,
        positionId: posId,
        requesterMusicianId: m1,
        targetMusicianId: m2,
      });

      const results = await Promise.allSettled(
        Array.from({ length: 10 }, () => respondToSwapRequest(pool, swap.id, { responderMusicianId: m2, accept: true }))
      );
      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const conflicts = results.filter((r) => r.status === 'rejected' && r.reason?.statusCode === 409);
      assert.strictEqual(fulfilled.length, 1, `Iter ${iter}: expected 1 swap accept`);
      assert.strictEqual(conflicts.length, 9, `Iter ${iter}: expected 9 conflicts`);
    }
  });

  test('10 parallel undoAuditAction calls -> exactly 1 succeeds, 9 return 409 (x20 runs)', async () => {
    const posId = (await pool.query("INSERT INTO positions_template (name, sort_order) VALUES ('Bass', 3) ON CONFLICT (name) DO UPDATE SET sort_order = 3 RETURNING id")).rows[0].id;
    const svcId = (await pool.query("INSERT INTO services (service_date, token, status) VALUES ('2028-03-01', $1, 'rostered') RETURNING id", [uuidv4().slice(0, 10)])).rows[0].id;

    for (let iter = 0; iter < 20; iter++) {
      const logRes = await pool.query(
        "INSERT INTO notifications_log (service_id, type, message, metadata) VALUES ($1, 'role_removed', 'Race Undo', $2) RETURNING id",
        [svcId, JSON.stringify({ positionId: posId, positionName: 'Bass' })]
      );
      const logId = logRes.rows[0].id;

      const results = await Promise.allSettled(
        Array.from({ length: 10 }, () => undoAuditAction(pool, logId, { name: 'Admin' }))
      );
      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const conflicts = results.filter((r) => r.status === 'rejected' && r.reason?.statusCode === 409);
      assert.strictEqual(fulfilled.length, 1, `Iter ${iter}: expected 1 undo`);
      assert.strictEqual(conflicts.length, 9, `Iter ${iter}: expected 9 conflicts`);
    }
  });

  test('Mid-transaction failure rolls back completely with no half-written data', async () => {
    const posId = (await pool.query("INSERT INTO positions_template (name, sort_order) VALUES ('Vocals', 4) ON CONFLICT (name) DO UPDATE SET sort_order = 4 RETURNING id")).rows[0].id;
    const m1 = (await pool.query("INSERT INTO musicians (name, roles, active) VALUES ('V1', ARRAY['Vocals'], true) RETURNING id")).rows[0].id;
    const svcId = (await pool.query("INSERT INTO services (service_date, token, status) VALUES ('2028-04-01', $1, 'rostered') RETURNING id", [uuidv4().slice(0, 10)])).rows[0].id;
    const assignId = (await pool.query("INSERT INTO assignments (service_id, position_id, musician_id, role_slot, status) VALUES ($1, $2, $3, 'primary', 'pending') RETURNING id", [svcId, posId, m1])).rows[0].id;

    // Invalid backupMusicianId (non-existent UUID violates FK) forces mid-transaction failure
    const prop = await proposeApproval(pool, {
      actionType: 'deadline_auto_promote',
      title: 'Rollback Test',
      summary: 'Force mid-tx failure',
      payload: {
        serviceId: svcId,
        primaryAssignId: assignId,
        backupMusicianId: '00000000-0000-0000-0000-000000009999',
        positionName: 'Vocals',
      },
    });

    await assert.rejects(() => approveAction(pool, prop.approval.id, { id: null, name: 'Admin' }));

    // Status must still be 'pending' (NOT 'processing'!)
    const checkApp = await pool.query('SELECT status FROM pending_admin_approvals WHERE id = $1', [prop.approval.id]);
    assert.strictEqual(checkApp.rows[0].status, 'pending');
  });

  test('10 parallel autoShuffleService + simultaneous cron jobs stay consistent', async () => {
    const svcId = (await pool.query("INSERT INTO services (service_date, token, status) VALUES ('2028-05-01', $1, 'availability_open') RETURNING id", [uuidv4().slice(0, 10)])).rows[0].id;
    const shuffleResults = await Promise.all(
      Array.from({ length: 10 }, () => autoShuffleService(pool, svcId, { includeBackup: false }))
    );
    assert.strictEqual(shuffleResults.every((r) => r.success), true);

    const [cron1, cron2] = await Promise.all([runDeadlineCheckJob(pool), runDeadlineCheckJob(pool)]);
    assert.ok(Array.isArray(cron1) && Array.isArray(cron2));
  });

  test('F1: withTransaction on getClient()-only db wrapper rolls back fully and returns connection to pool', async () => {
    // Mimics backend/src/config/db.js wrapper (has query, getClient, pool; NO .connect)
    const dbWrapper = {
      query: (text, params) => pool.query(text, params),
      getClient: () => pool.connect(),
      pool,
    };
    const token = `f1_rb_${uuidv4().slice(0, 8)}`;

    await assert.rejects(
      () =>
        withTransaction(dbWrapper, async (tx) => {
          await tx.query(
            "INSERT INTO services (service_date, token, status) VALUES ('2028-06-01', $1, 'draft')",
            [token]
          );
          throw new Error('Intentional F1 rollback failure');
        }),
      /Intentional F1 rollback failure/
    );

    // Inserted row must be completely rolled back
    const rowCheck = await pool.query('SELECT id FROM services WHERE token = $1', [token]);
    assert.strictEqual(rowCheck.rows.length, 0, 'Row inserted before error must be rolled back');

    // All checked-out connections must be returned to the pool (zero active/waiting leaked clients)
    assert.strictEqual(pool.waitingCount, 0);
    assert.strictEqual(pool.totalCount - pool.idleCount, 0, 'Dedicated transaction client must be released back to pool');
  });

  test('F1: withAdvisoryJobLock on getClient()-only db wrapper blocks concurrent caller and releases lock after error', async () => {
    const dbWrapper = {
      query: (text, params) => pool.query(text, params),
      getClient: () => pool.connect(),
      pool,
    };
    const lockKey = `f1:test_lock:${uuidv4()}`;

    let concurrentRan = false;
    await assert.rejects(
      () =>
        withAdvisoryJobLock(dbWrapper, lockKey, async () => {
          // While lock is held, a concurrent caller must NOT execute its callback
          const concurrentRes = await withAdvisoryJobLock(dbWrapper, lockKey, async () => {
            concurrentRan = true;
            return ['should_not_run'];
          });
          assert.deepStrictEqual(concurrentRes, [], 'Concurrent advisory lock acquisition must be skipped');
          throw new Error('Intentional cron error');
        }),
      /Intentional cron error/
    );
    assert.strictEqual(concurrentRan, false);

    // After the error, the lock must be unlocked and the client released so a new caller succeeds immediately
    let secondRan = false;
    const secondRes = await withAdvisoryJobLock(dbWrapper, lockKey, async () => {
      secondRan = true;
      return ['acquired_after_error'];
    });
    assert.strictEqual(secondRan, true, 'Advisory lock must be released after error');
    assert.deepStrictEqual(secondRes, ['acquired_after_error']);
    assert.strictEqual(pool.totalCount - pool.idleCount, 0, 'Lock connection must be released back to pool');
  });
});
