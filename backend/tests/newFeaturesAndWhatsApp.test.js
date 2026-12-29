const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert');
const { newDb } = require('pg-mem');
const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');

const blackoutService = require('../src/services/blackoutService');
const swapService = require('../src/services/swapService');
const rehearsalService = require('../src/services/rehearsalService');
const analyticsService = require('../src/services/analyticsService');
const templateService = require('../src/services/templateService');
const auditService = require('../src/services/auditService');
const { autoShuffleService, handleMusicianDeclined, manualOverrideSlot } = require('../src/services/shuffleService');
const { approveAction } = require('../src/services/approvalService');
const { processInboundWhatsAppWebhook } = require('../src/routes/whatsapp');

describe('All 8 New Features + WhatsApp Parity', () => {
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

  test('1. Blackout Dates: Skips unavailable volunteer in autoShuffle and supports WhatsApp AWAY command', async () => {
    const posId = (await dbClient.query("INSERT INTO positions_template (name, sort_order) VALUES ('Drums', 1) RETURNING id")).rows[0].id;
    const d1 = (await dbClient.query("INSERT INTO musicians (name, phone, roles, active) VALUES ('Alex Drummer', '+60121112222', ARRAY['Drums'], true) RETURNING id")).rows[0].id;
    const d2 = (await dbClient.query("INSERT INTO musicians (name, phone, roles, active) VALUES ('Ben Drummer', '+60123334444', ARRAY['Drums'], true) RETURNING id")).rows[0].id;

    // Alex marks blackout via WhatsApp
    const waRes = await processInboundWhatsAppWebhook(dbClient, {
      event: 'message_inbound',
      wa_message_id: 'wa-away-1',
      chat_jid: '60121112222@c.us',
      phone: '60121112222',
      body: 'AWAY 2026-12-20',
      is_group: false,
    });
    assert.strictEqual(waRes.handled, true);
    assert.strictEqual(waRes.featureCommand, 'blackout');

    const svcId = (await dbClient.query("INSERT INTO services (service_date, token, status) VALUES ('2026-12-20', 'tok-blk-1', 'availability_open') RETURNING id")).rows[0].id;
    await autoShuffleService(dbClient, svcId, { includeBackup: false });

    const assign = (await dbClient.query("SELECT musician_id FROM assignments WHERE service_id = $1 AND position_id = $2 AND role_slot = 'primary'", [svcId, posId])).rows[0];
    assert.strictEqual(assign.musician_id, d2, 'Ben should be scheduled because Alex has a blackout date');
  });

  test('1b. Blackout Dates: Excludes volunteer who previously marked available then added a blackout', async () => {
    const posId = (await dbClient.query("INSERT INTO positions_template (name, sort_order) VALUES ('Drums', 1) RETURNING id")).rows[0].id;
    const d1 = (await dbClient.query("INSERT INTO musicians (name, phone, roles, active) VALUES ('Alex AvailableThenAway', '+60121112223', ARRAY['Drums'], true) RETURNING id")).rows[0].id;
    const d2 = (await dbClient.query("INSERT INTO musicians (name, phone, roles, active) VALUES ('Ben Available', '+60123334445', ARRAY['Drums'], true) RETURNING id")).rows[0].id;

    const svcId = (await dbClient.query("INSERT INTO services (service_date, token, status) VALUES ('2026-12-21', 'tok-blk-avail-1', 'availability_open') RETURNING id")).rows[0].id;

    // Both respond available first
    await dbClient.query("INSERT INTO availability (musician_id, service_id, status) VALUES ($1, $2, 'available'), ($3, $2, 'available')", [d1, svcId, d2]);

    // Alex later adds a blackout date for that service
    await blackoutService.addBlackout(dbClient, { musicianId: d1, startDate: '2026-12-21', reason: 'Family trip' });

    await autoShuffleService(dbClient, svcId, { includeBackup: false });

    const assign = (await dbClient.query("SELECT musician_id FROM assignments WHERE service_id = $1 AND position_id = $2 AND role_slot = 'primary'", [svcId, posId])).rows[0];
    assert.strictEqual(assign.musician_id, d2, 'Ben should be scheduled even though Alex previously marked available');
  });

  test('1c. Decline Replacement: Excludes musicians with active blackout dates', async () => {
    const posId = (await dbClient.query("INSERT INTO positions_template (name, sort_order) VALUES ('Drums', 1) RETURNING id")).rows[0].id;
    const d1 = (await dbClient.query("INSERT INTO musicians (name, roles, active) VALUES ('Aaron Primary', ARRAY['Drums'], true) RETURNING id")).rows[0].id;
    const d2 = (await dbClient.query("INSERT INTO musicians (name, roles, active) VALUES ('Ben BlackedOut', ARRAY['Drums'], true) RETURNING id")).rows[0].id;
    const d3 = (await dbClient.query("INSERT INTO musicians (name, roles, active) VALUES ('Carl Available', ARRAY['Drums'], true) RETURNING id")).rows[0].id;

    const svcId = (await dbClient.query("INSERT INTO services (service_date, token, status) VALUES ('2026-12-22', 'tok-decl-blk-1', 'rostered') RETURNING id")).rows[0].id;
    await dbClient.query("INSERT INTO assignments (service_id, position_id, musician_id, role_slot, status) VALUES ($1, $2, $3, 'primary', 'confirmed')", [svcId, posId, d1]);
    await dbClient.query("INSERT INTO availability (musician_id, service_id, status) VALUES ($1, $2, 'available'), ($3, $2, 'available')", [d2, svcId, d3]);

    // Ben (who ranks alphabetically ahead of Carl) has a blackout on this service date
    await blackoutService.addBlackout(dbClient, { musicianId: d2, startDate: '2026-12-22', reason: 'Holiday' });

    const res = await handleMusicianDeclined(dbClient, svcId, d1);
    assert.strictEqual(res.modified, true);

    const primary = (await dbClient.query("SELECT musician_id FROM assignments WHERE service_id = $1 AND position_id = $2 AND role_slot = 'primary'", [svcId, posId])).rows[0];
    assert.strictEqual(primary.musician_id, d3, 'Carl should be chosen as replacement because Ben is blacked out');
  });

  test('2. Peer Swap Workflow: Teammate accepts -> queues Admin Approval -> Admin approves swap', async () => {
    const posId = (await dbClient.query("INSERT INTO positions_template (name, sort_order) VALUES ('Keys', 1) RETURNING id")).rows[0].id;
    const m1 = (await dbClient.query("INSERT INTO musicians (name, phone, roles, active) VALUES ('Rachel Keys', '+60125550001', ARRAY['Keys'], true) RETURNING id")).rows[0].id;
    const m2 = (await dbClient.query("INSERT INTO musicians (name, phone, roles, active) VALUES ('Hannah Keys', '+60125550002', ARRAY['Keys'], true) RETURNING id")).rows[0].id;

    const svcId = (await dbClient.query("INSERT INTO services (service_date, token, status) VALUES ('2026-12-27', 'tok-swap-1', 'rostered') RETURNING id")).rows[0].id;
    await dbClient.query("INSERT INTO assignments (service_id, position_id, musician_id, role_slot, status) VALUES ($1, $2, $3, 'primary', 'confirmed')", [svcId, posId, m1]);

    const swap = await swapService.createSwapRequest(dbClient, {
      serviceId: svcId,
      positionId: posId,
      requesterMusicianId: m1,
      targetMusicianId: m2,
      reason: 'Out of town',
    });
    assert.strictEqual(swap.status, 'pending_peer');

    // Hannah accepts via WhatsApp
    const waAccept = await processInboundWhatsAppWebhook(dbClient, {
      event: 'message_inbound',
      wa_message_id: 'wa-swap-acc-1',
      chat_jid: '60125550002@c.us',
      phone: '60125550002',
      body: 'ACCEPT SWAP',
      is_group: false,
    });
    assert.strictEqual(waAccept.handled, true);
    assert.strictEqual(waAccept.swap.status, 'pending_admin');

    // Admin approves
    await approveAction(dbClient, waAccept.swap.approval_id, { id: null, name: 'Admin' });
    const updatedAssign = (await dbClient.query("SELECT musician_id, status FROM assignments WHERE service_id = $1 AND position_id = $2 AND role_slot = 'primary'", [svcId, posId])).rows[0];
    assert.strictEqual(updatedAssign.musician_id, m2);
    assert.strictEqual(updatedAssign.status, 'confirmed');
  });

  test('3. Rehearsal Scheduling + WhatsApp REHEARSAL YES/NO', async () => {
    const posId = (await dbClient.query("INSERT INTO positions_template (name, sort_order) VALUES ('Bass', 1) RETURNING id")).rows[0].id;
    const m1 = (await dbClient.query("INSERT INTO musicians (name, phone, roles, active) VALUES ('Dan Bass', '+60127778888', ARRAY['Bass'], true) RETURNING id")).rows[0].id;
    const svcId = (await dbClient.query("INSERT INTO services (service_date, token, status) VALUES (CURRENT_DATE + INTERVAL '3 days', 'tok-reh-1', 'rostered') RETURNING id")).rows[0].id;
    await dbClient.query("INSERT INTO assignments (service_id, position_id, musician_id, role_slot, status) VALUES ($1, $2, $3, 'primary', 'confirmed')", [svcId, posId, m1]);

    const rehearsal = await rehearsalService.upsertRehearsal(dbClient, svcId, {
      rehearsalDate: '2026-12-19',
      callTime: '7:30 PM',
      location: 'Main Sanctuary',
    });
    assert.strictEqual(rehearsal.call_time, '7:30 PM');

    const waReh = await processInboundWhatsAppWebhook(dbClient, {
      event: 'message_inbound',
      wa_message_id: 'wa-reh-1',
      chat_jid: '60127778888@c.us',
      phone: '60127778888',
      body: 'REHEARSAL YES',
      is_group: false,
    });
    assert.strictEqual(waReh.handled, true);
    assert.strictEqual(waReh.status, 'attending');
  });

  test('4. Service-Type Templates, Analytics, Practice Tracks & 1-Click Audit Undo', async () => {
    const pos1 = (await dbClient.query("INSERT INTO positions_template (name, sort_order) VALUES ('Vocals', 1) RETURNING id")).rows[0].id;
    const pos2 = (await dbClient.query("INSERT INTO positions_template (name, sort_order) VALUES ('Guitar', 2) RETURNING id")).rows[0].id;

    // Template creation & 1-click service creation
    await templateService.upsertTemplate(dbClient, {
      serviceTypeName: 'Youth Night',
      positionIds: [pos1, pos2],
      defaultTime: '7:30 PM',
      defaultRunsheet: [{ title: 'Opening Praise', item_type: 'song', duration_minutes: 15 }],
    });
    const created = await templateService.createServiceFromTemplate(dbClient, {
      serviceTypeName: 'Youth Night',
      serviceDate: '2026-12-18',
    });
    assert.strictEqual(created.templateUsed, true);
    assert.strictEqual(created.runsheetItemsCreated, 1);

    // Practice Track insert
    const trackRes = await dbClient.query(
      "INSERT INTO song_practice_tracks (song_id, title, track_type, audio_url, bpm, capo) VALUES ('song-1', 'Click 120 BPM', 'click', 'https://example.com/click.mp3', 120, 2) RETURNING *"
    );
    assert.strictEqual(trackRes.rows[0].bpm, 120);

    // Fairness & Burnout Analytics
    const analytics = await analyticsService.getTeamFairnessAndBurnout(dbClient);
    assert.ok(Array.isArray(analytics.members));
    assert.ok(Array.isArray(analytics.burnoutAlerts));

    // Song Analytics from service_plan_items
    const songRow = (
      await dbClient.query("INSERT INTO songs (title, artist, default_key) VALUES ('Goodness of God', 'Bethel', 'A') RETURNING id")
    ).rows[0];
    await dbClient.query(
      "INSERT INTO service_plan_items (service_id, item_order, item_type, title, song_id, song_key) VALUES ($1, 1, 'song', 'Goodness of God', $2, 'A'), ($1, 2, 'song', 'Goodness of God', $2, 'G')",
      [created.service.id, songRow.id]
    );
    const songAnalytics = await analyticsService.getSongAnalytics(dbClient);
    assert.strictEqual(songAnalytics.topSongs.length, 1);
    assert.strictEqual(songAnalytics.topSongs[0].title, 'Goodness of God');
    assert.strictEqual(Number(songAnalytics.topSongs[0].play_count), 2);

    // Audit Trail & 1-Click Undo for role_removed
    const logRes = await dbClient.query(
      "INSERT INTO notifications_log (service_id, type, message, metadata) VALUES ($1, 'role_removed', 'Removed Guitar', $2) RETURNING id",
      [created.service.id, JSON.stringify({ positionId: pos2, positionName: 'Guitar' })]
    );
    // Simulate pos2 was removed from position_ids
    await dbClient.query("UPDATE services SET position_ids = $1 WHERE id = $2", [[pos1], created.service.id]);

    const undoRes = await auditService.undoAuditAction(dbClient, logRes.rows[0].id, { name: 'Admin' });
    assert.strictEqual(undoRes.undone, true);

    const restoredSvc = (await dbClient.query("SELECT position_ids FROM services WHERE id = $1", [created.service.id])).rows[0];
    assert.ok(restoredSvc.position_ids.includes(pos2), 'Undo should restore removed role back into position_ids');
  });

  test('5. Audit Undo for manualOverrideSlot restores previous musician and status', async () => {
    const posId = (await dbClient.query("INSERT INTO positions_template (name, sort_order) VALUES ('Keys', 1) RETURNING id")).rows[0].id;
    const m1 = (await dbClient.query("INSERT INTO musicians (name, roles, active) VALUES ('Original Keys', ARRAY['Keys'], true) RETURNING id")).rows[0].id;
    const m2 = (await dbClient.query("INSERT INTO musicians (name, roles, active) VALUES ('Override Keys', ARRAY['Keys'], true) RETURNING id")).rows[0].id;
    const svcId = (await dbClient.query("INSERT INTO services (service_date, token, status) VALUES ('2027-01-10', 'tok-undo-override', 'rostered') RETURNING id")).rows[0].id;

    await dbClient.query(
      "INSERT INTO assignments (service_id, position_id, musician_id, role_slot, status) VALUES ($1, $2, $3, 'primary', 'confirmed')",
      [svcId, posId, m1]
    );

    await manualOverrideSlot(dbClient, svcId, posId, 'primary', m2, 'Subbing in');

    const afterOverride = (
      await dbClient.query("SELECT musician_id, status FROM assignments WHERE service_id = $1 AND position_id = $2 AND role_slot = 'primary'", [svcId, posId])
    ).rows[0];
    assert.strictEqual(afterOverride.musician_id, m2);
    assert.strictEqual(afterOverride.status, 'pending');

    const logRow = (
      await dbClient.query("SELECT id FROM notifications_log WHERE service_id = $1 AND type = 'manual_override' ORDER BY created_at DESC LIMIT 1", [svcId])
    ).rows[0];
    assert.ok(logRow, 'manual_override audit log entry should exist');

    const undoRes = await auditService.undoAuditAction(dbClient, logRow.id, { name: 'Admin' });
    assert.strictEqual(undoRes.undone, true);

    const restored = (
      await dbClient.query("SELECT musician_id, status FROM assignments WHERE service_id = $1 AND position_id = $2 AND role_slot = 'primary'", [svcId, posId])
    ).rows[0];
    assert.strictEqual(restored.musician_id, m1, 'Undo should restore original musician');
    assert.strictEqual(restored.status, 'confirmed', 'Undo should restore previous assignment status');
  });
});
