const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert');
const { newDb } = require('pg-mem');
const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');

const { runDeadlineCheckJob } = require('../src/services/cronService');
const { listApprovals, approveAction, rejectAction, proposeApproval } = require('../src/services/approvalService');
const swapService = require('../src/services/swapService');
const whatsappService = require('../src/services/whatsappService');

describe('Admin Approval Queue Governance', () => {
  let dbClient;

  beforeEach(async () => {
    const memDb = newDb();
    memDb.public.registerFunction({
      name: 'gen_random_uuid',
      impure: true,
      implementation: () => uuidv4(),
    });

    const schemaSql = fs.readFileSync(path.join(__dirname, '../src/db/schema.sql'), 'utf8');
    const sanitizedSql = schemaSql
      .replace(/CREATE EXTENSION IF NOT EXISTS "pgcrypto";/gi, '')
      .replace(/CREATE EXTENSION IF NOT EXISTS pgcrypto;/gi, '');

    memDb.public.none(sanitizedSql);
    const adapter = memDb.adapters.createPg();
    dbClient = new adapter.Pool();
  });

  test('Deadline auto-promotion is queued for Admin approval and only executes after approveAction', async () => {
    const posId = (
      await dbClient.query("INSERT INTO positions_template (name, sort_order) VALUES ('Drums', 1) RETURNING id")
    ).rows[0].id;
    const primaryId = (
      await dbClient.query("INSERT INTO musicians (name, roles, active) VALUES ('Alex Primary', ARRAY['Drums'], true) RETURNING id")
    ).rows[0].id;
    const backupId = (
      await dbClient.query("INSERT INTO musicians (name, roles, active) VALUES ('Sam Backup', ARRAY['Drums'], true) RETURNING id")
    ).rows[0].id;

    // Service today (past 48h deadline)
    const today = new Date().toISOString().split('T')[0];
    const svcId = (
      await dbClient.query(
        "INSERT INTO services (service_date, service_time, token, status, deadline_hours_before) VALUES ($1, '10:00 AM', 'tok-deadline-1', 'rostered', 48) RETURNING id",
        [today]
      )
    ).rows[0].id;

    await dbClient.query(
      "INSERT INTO assignments (service_id, position_id, musician_id, role_slot, status) VALUES ($1, $2, $3, 'primary', 'pending'), ($1, $2, $4, 'backup', 'pending')",
      [svcId, posId, primaryId, backupId]
    );

    const proposed = await runDeadlineCheckJob(dbClient);
    assert.strictEqual(proposed.length, 1);
    assert.strictEqual(proposed[0].action_type, 'deadline_auto_promote');

    // Primary slot should STILL be Alex until Admin approves
    const before = await dbClient.query(
      "SELECT musician_id, status FROM assignments WHERE service_id = $1 AND position_id = $2 AND role_slot = 'primary'",
      [svcId, posId]
    );
    assert.strictEqual(before.rows[0].musician_id, primaryId);
    assert.strictEqual(before.rows[0].status, 'pending');

    // Admin approves
    await approveAction(dbClient, proposed[0].id, { id: null, name: 'Admin' });

    const after = await dbClient.query(
      "SELECT musician_id, status FROM assignments WHERE service_id = $1 AND position_id = $2 AND role_slot = 'primary'",
      [svcId, posId]
    );
    assert.strictEqual(after.rows[0].musician_id, backupId);
    assert.strictEqual(after.rows[0].status, 'promoted');
  });

  test('Rejecting an approval marks it rejected without mutating the roster', async () => {
    const posId = (
      await dbClient.query("INSERT INTO positions_template (name, sort_order) VALUES ('Keys', 1) RETURNING id")
    ).rows[0].id;
    const primaryId = (
      await dbClient.query("INSERT INTO musicians (name, roles, active) VALUES ('Chris Keys', ARRAY['Keys'], true) RETURNING id")
    ).rows[0].id;
    const backupId = (
      await dbClient.query("INSERT INTO musicians (name, roles, active) VALUES ('Pat Backup', ARRAY['Keys'], true) RETURNING id")
    ).rows[0].id;

    const today = new Date().toISOString().split('T')[0];
    const svcId = (
      await dbClient.query(
        "INSERT INTO services (service_date, service_time, token, status, deadline_hours_before) VALUES ($1, '10:00 AM', 'tok-deadline-2', 'rostered', 48) RETURNING id",
        [today]
      )
    ).rows[0].id;

    await dbClient.query(
      "INSERT INTO assignments (service_id, position_id, musician_id, role_slot, status) VALUES ($1, $2, $3, 'primary', 'pending'), ($1, $2, $4, 'backup', 'pending')",
      [svcId, posId, primaryId, backupId]
    );

    const proposed = await runDeadlineCheckJob(dbClient);
    assert.strictEqual(proposed.length, 1);

    await rejectAction(dbClient, proposed[0].id, { id: null, name: 'Admin' }, 'Chris confirmed verbally');

    const pending = await listApprovals(dbClient, 'pending');
    assert.strictEqual(pending.length, 0);

    const rejected = await listApprovals(dbClient, 'rejected');
    assert.strictEqual(rejected.length, 1);
    assert.strictEqual(rejected[0].decision_note, 'Chris confirmed verbally');

    const primary = await dbClient.query(
      "SELECT musician_id, status FROM assignments WHERE service_id = $1 AND position_id = $2 AND role_slot = 'primary'",
      [svcId, posId]
    );
    assert.strictEqual(primary.rows[0].musician_id, primaryId);
    assert.strictEqual(primary.rows[0].status, 'pending');
  });

  test('decline_auto_promote sends no WhatsApp alerts if the approval transaction rolls back', async () => {
    const posId = (
      await dbClient.query("INSERT INTO positions_template (name, sort_order) VALUES ('Guitar', 1) RETURNING id")
    ).rows[0].id;
    const primaryId = (
      await dbClient.query("INSERT INTO musicians (name, phone, roles, active) VALUES ('G1 Decliner', '+60120000001', ARRAY['Guitar'], true) RETURNING id")
    ).rows[0].id;
    const backupId = (
      await dbClient.query("INSERT INTO musicians (name, phone, roles, active) VALUES ('G2 Backup', '+60120000002', ARRAY['Guitar'], true) RETURNING id")
    ).rows[0].id;

    const svcId = (
      await dbClient.query(
        "INSERT INTO services (service_date, service_time, token, status) VALUES ('2027-07-01', '10:00 AM', 'tok-wa-rollback', 'rostered') RETURNING id"
      )
    ).rows[0].id;

    await dbClient.query(
      "INSERT INTO assignments (service_id, position_id, musician_id, role_slot, status) VALUES ($1, $2, $3, 'primary', 'declined'), ($1, $2, $4, 'backup', 'pending')",
      [svcId, posId, primaryId, backupId]
    );

    const { approval } = await proposeApproval(dbClient, {
      actionType: 'decline_auto_promote',
      title: 'Promote Guitar backup',
      summary: 'Test rollback',
      payload: { serviceId: svcId, musicianId: primaryId },
    });

    // Spy on WhatsApp sends
    let promoSendCount = 0;
    let leaderSendCount = 0;
    const origPromo = whatsappService.sendEmergencyPromotionAlert;
    const origLeader = whatsappService.sendLeaderUnfilledSlotAlert;
    whatsappService.sendEmergencyPromotionAlert = async () => {
      promoSendCount += 1;
      return { success: true };
    };
    whatsappService.sendLeaderUnfilledSlotAlert = async () => {
      leaderSendCount += 1;
      return { success: true };
    };

    // Wrap dbClient.connect so the final approval UPDATE fails inside the transaction and triggers ROLLBACK
    let rollbackCalled = false;
    let shouldFail = true;
    const origConnect = dbClient.connect.bind(dbClient);
    const failingPool = {
      query: dbClient.query.bind(dbClient),
      connect: async () => {
        const client = await origConnect();
        const origQuery = client.query.bind(client);
        client.query = async (sql, params) => {
          if (typeof sql === 'string' && sql.trim().toUpperCase() === 'ROLLBACK') {
            rollbackCalled = true;
          }
          if (shouldFail && typeof sql === 'string' && sql.includes("SET status = 'approved'")) {
            throw new Error('Simulated DB failure before commit');
          }
          return origQuery(sql, params);
        };
        return client;
      },
    };

    try {
      await assert.rejects(
        () => approveAction(failingPool, approval.id, { id: null, name: 'Admin' }),
        /Simulated DB failure before commit/
      );
      assert.strictEqual(rollbackCalled, true, 'Transaction should have rolled back');
      assert.strictEqual(promoSendCount, 0, 'No promotion WhatsApp message should be sent on rollback');
      assert.strictEqual(leaderSendCount, 0, 'No leader WhatsApp message should be sent on rollback');

      // Reset row for commit check (pg-mem does not revert rows on ROLLBACK) and verify WhatsApp fires post-commit
      shouldFail = false;
      await dbClient.query("UPDATE pending_admin_approvals SET status = 'pending' WHERE id = $1", [approval.id]);
      await dbClient.query(
        "UPDATE assignments SET musician_id = $1, status = 'declined' WHERE service_id = $2 AND position_id = $3 AND role_slot = 'primary'",
        [primaryId, svcId, posId]
      );
      await dbClient.query(
        "UPDATE assignments SET musician_id = $1, status = 'pending' WHERE service_id = $2 AND position_id = $3 AND role_slot = 'backup'",
        [backupId, svcId, posId]
      );

      await approveAction(dbClient, approval.id, { id: null, name: 'Admin' });
      assert.strictEqual(promoSendCount, 1, 'Promotion WhatsApp message should be sent after commit');
    } finally {
      shouldFail = false;
      whatsappService.sendEmergencyPromotionAlert = origPromo;
      whatsappService.sendLeaderUnfilledSlotAlert = origLeader;
    }
  });

  test('Rejecting a swap_request approval also rejects swap_requests and unlocks the slot for a new swap', async () => {
    const posId = (
      await dbClient.query("INSERT INTO positions_template (name, sort_order) VALUES ('Bass', 1) RETURNING id")
    ).rows[0].id;
    const m1 = (
      await dbClient.query("INSERT INTO musicians (name, roles, active) VALUES ('B1 Requester', ARRAY['Bass'], true) RETURNING id")
    ).rows[0].id;
    const m2 = (
      await dbClient.query("INSERT INTO musicians (name, roles, active) VALUES ('B2 TargetOne', ARRAY['Bass'], true) RETURNING id")
    ).rows[0].id;
    const m3 = (
      await dbClient.query("INSERT INTO musicians (name, roles, active) VALUES ('B3 TargetTwo', ARRAY['Bass'], true) RETURNING id")
    ).rows[0].id;

    const svcId = (
      await dbClient.query(
        "INSERT INTO services (service_date, service_time, token, status) VALUES ('2027-08-01', '10:00 AM', 'tok-swap-rej', 'rostered') RETURNING id"
      )
    ).rows[0].id;
    await dbClient.query(
      "INSERT INTO assignments (service_id, position_id, musician_id, role_slot, status) VALUES ($1, $2, $3, 'primary', 'confirmed')",
      [svcId, posId, m1]
    );

    const swap1 = await swapService.createSwapRequest(dbClient, {
      serviceId: svcId,
      positionId: posId,
      requesterMusicianId: m1,
      targetMusicianId: m2,
    });
    const resp = await swapService.respondToSwapRequest(dbClient, swap1.id, {
      responderMusicianId: m2,
      accept: true,
    });
    assert.strictEqual(resp.swap.status, 'pending_admin');

    // Admin rejects the swap approval
    await rejectAction(dbClient, resp.approval.id, { id: null, name: 'Admin' }, 'Not approved');

    const rejectedSwap = (await dbClient.query('SELECT status FROM swap_requests WHERE id = $1', [swap1.id])).rows[0];
    assert.strictEqual(rejectedSwap.status, 'rejected', 'Linked swap_requests row should be marked rejected');

    // A new swap for the exact same (service_id, position_id) slot should now succeed
    const swap2 = await swapService.createSwapRequest(dbClient, {
      serviceId: svcId,
      positionId: posId,
      requesterMusicianId: m1,
      targetMusicianId: m3,
    });
    assert.strictEqual(swap2.status, 'pending_peer');
  });
});
