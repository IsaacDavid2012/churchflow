const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert');
const { newDb } = require('pg-mem');
const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');

const { runDeadlineCheckJob } = require('../src/services/cronService');
const { listApprovals, approveAction, rejectAction } = require('../src/services/approvalService');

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
});
