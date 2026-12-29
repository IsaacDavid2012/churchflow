const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert');
const { newDb } = require('pg-mem');
const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');

const whatsappService = require('../src/services/whatsappService');
const {
  isWhatsAppHubAdmin,
  requireWhatsAppHubAdmin,
  matchMusicianByPhone,
  processInboundWhatsAppWebhook,
} = require('../src/routes/whatsapp');

describe('WhatsApp YES/NO Reply Confirmation, Single-Person Notify & Isaac-Only WhatsApp Hub', () => {
  let dbClient;
  let sentMessages = [];

  beforeEach(async () => {
    sentMessages = [];

    // Mock whatsappService.sendMessage so tests do not make real HTTP calls to gateway
    whatsappService.sendMessage = async (to, text, context = {}) => {
      const targetJid = whatsappService.formatWhatsAppJid(to);
      const waMsgId = `mock-wa-${uuidv4()}`;
      sentMessages.push({ to: targetJid, text, context, waMessageId: waMsgId });

      if (context && context.skipLog !== true && dbClient) {
        await whatsappService.logWhatsAppMessage({
          dbClient: context.dbClient || dbClient,
          waMessageId: waMsgId,
          chatJid: targetJid,
          phone: whatsappService.normalizePhoneDigits(to),
          contactName: context.contactName || null,
          musicianId: context.musicianId || null,
          serviceId: context.serviceId || null,
          positionId: context.positionId || null,
          direction: 'outbound',
          messageType: context.messageType || 'chat',
          body: text,
          status: 'sent',
          metadata: context.metadata || {},
        });
      }

      return {
        success: true,
        status: 200,
        data: { success: true, sent_to: targetJid, message_id: waMsgId },
      };
    };

    const memDb = newDb();
    memDb.public.registerFunction({
      name: 'gen_random_uuid',
      impure: true,
      implementation: () => uuidv4(),
    });

    const schemaSql = fs.readFileSync(path.join(__dirname, '../src/db/schema.sql'), 'utf8');
    const sanitizedSql = schemaSql
      .replace(/CREATE EXTENSION IF NOT EXISTS "pgcrypto";/gi, '')
      .replace(/CREATE EXTENSION IF NOT EXISTS "uuid-ossp";/gi, '');

    memDb.public.none(sanitizedSql);
    const Client = memDb.adapters.createPg().Client;
    const client = new Client();
    await client.connect();
    dbClient = client;
  });

  test('1. Outbound RSVP, Reminder, and Promotion messages instruct YES/NO replies and omit confirmation links', async () => {
    const musRes = await dbClient.query(`
      INSERT INTO musicians (name, phone, roles, status)
      VALUES ('Daniel Drummer', '+60 12-345 6789', ARRAY['Drums'], 'member')
      RETURNING *
    `);
    const musician = musRes.rows[0];

    const srvRes = await dbClient.query(`
      INSERT INTO services (service_date, service_time, service_type, token, status)
      VALUES (CURRENT_DATE + INTERVAL '3 days', '10:00 AM', 'Sunday Celebration', 'tok_test_123', 'rostered')
      RETURNING *
    `);
    const service = srvRes.rows[0];

    await whatsappService.sendVolunteerRsvpInvite({
      musician,
      service,
      positionName: 'Drums',
      dbClient,
    });

    await whatsappService.sendVolunteerReminderNudge({
      musician,
      service,
      positionName: 'Drums',
      hoursRemaining: 24,
      dbClient,
    });

    await whatsappService.sendEmergencyPromotionAlert({
      musician,
      service,
      positionName: 'Drums',
      declinedByName: 'Aaron',
      dbClient,
    });

    assert.strictEqual(sentMessages.length, 3);
    for (const msg of sentMessages) {
      assert.ok(msg.text.includes('*YES*'), 'Message should instruct volunteer to reply YES');
      assert.ok(msg.text.includes('*NO*'), 'Message should instruct volunteer to reply NO');
      assert.strictEqual(
        msg.text.includes('/avail/'),
        false,
        'Invite/reminder/promotion messages should NOT include the /avail/ confirmation link'
      );
    }
  });

  test('2. Strict YES/yes/Yes replies confirm assignment & availability, while non-YES/NO replies prompt user to reply YES or NO', async () => {
    const posRes = await dbClient.query(`
      INSERT INTO positions_template (name, ministry, sort_order)
      VALUES ('Acoustic Guitar', 'Worship Team', 1)
      RETURNING *
    `);
    const position = posRes.rows[0];

    const musRes = await dbClient.query(`
      INSERT INTO musicians (name, phone, roles, status)
      VALUES ('Sarah Guitarist', '017-888 9900', ARRAY['Acoustic Guitar'], 'member')
      RETURNING *
    `);
    const sarah = musRes.rows[0];

    const srvRes = await dbClient.query(`
      INSERT INTO services (service_date, service_time, service_type, token, status)
      VALUES (CURRENT_DATE + INTERVAL '2 days', '10:00 AM', 'Sunday Celebration', 'tok_sarah_1', 'rostered')
      RETURNING *
    `);
    const service = srvRes.rows[0];

    await dbClient.query(
      `INSERT INTO assignments (service_id, position_id, musician_id, role_slot, status)
       VALUES ($1, $2, $3, 'primary', 'pending')`,
      [service.id, position.id, sarah.id]
    );

    // Send invite first
    await whatsappService.sendVolunteerRsvpInvite({
      musician: sarah,
      service,
      positionName: position.name,
      positionId: position.id,
      dbClient,
    });

    // A. Volunteer replies with something other than YES/NO ("Maybe later" or "Y")
    const invalidRes = await processInboundWhatsAppWebhook(dbClient, {
      event: 'message_inbound',
      wa_message_id: 'in-msg-invalid-1',
      chat_jid: '60178889900@c.us',
      phone: '60178889900',
      body: 'What time is rehearsal?',
      is_group: false,
    });

    assert.strictEqual(invalidRes.handled, true);
    assert.strictEqual(invalidRes.rsvpStatus, 'invalid_reply');
    assert.ok(
      invalidRes.autoReply.includes('please reply with *YES* to confirm') &&
        invalidRes.autoReply.includes('or *NO*'),
      'Invalid reply should prompt the volunteer to reply YES or NO'
    );

    // Assignment must still be pending
    const checkPending = await dbClient.query(
      'SELECT status FROM assignments WHERE service_id = $1 AND musician_id = $2',
      [service.id, sarah.id]
    );
    assert.strictEqual(checkPending.rows[0].status, 'pending');

    // B. Volunteer replies "yes" (lowercase)
    const confirmRes = await processInboundWhatsAppWebhook(dbClient, {
      event: 'message_inbound',
      wa_message_id: 'in-msg-yes-1',
      chat_jid: '60178889900@c.us',
      phone: '60178889900',
      body: 'yes',
      is_group: false,
    });

    assert.strictEqual(confirmRes.handled, true);
    assert.strictEqual(confirmRes.rsvpStatus, 'confirmed');
    assert.ok(confirmRes.autoReply.includes('CONFIRMED'));

    const checkConfirmed = await dbClient.query(
      'SELECT status FROM assignments WHERE service_id = $1 AND musician_id = $2',
      [service.id, sarah.id]
    );
    assert.strictEqual(checkConfirmed.rows[0].status, 'confirmed');

    const checkAvail = await dbClient.query(
      'SELECT status FROM availability WHERE service_id = $1 AND musician_id = $2',
      [service.id, sarah.id]
    );
    assert.strictEqual(checkAvail.rows[0].status, 'available');
  });

  test('3. Strict NO/no/No reply declines assignment and queues backup promotion for Admin approval', async () => {
    const posRes = await dbClient.query(`
      INSERT INTO positions_template (name, ministry, sort_order)
      VALUES ('Bass', 'Worship Team', 2)
      RETURNING *
    `);
    const position = posRes.rows[0];

    const primaryRes = await dbClient.query(`
      INSERT INTO musicians (name, phone, roles, status)
      VALUES ('Mark Bassist', '+60123334444', ARRAY['Bass'], 'member')
      RETURNING *
    `);
    const mark = primaryRes.rows[0];

    const backupRes = await dbClient.query(`
      INSERT INTO musicians (name, phone, roles, status)
      VALUES ('Luke Backup', '+60125556666', ARRAY['Bass'], 'member')
      RETURNING *
    `);
    const luke = backupRes.rows[0];

    const srvRes = await dbClient.query(`
      INSERT INTO services (service_date, service_time, service_type, token, status)
      VALUES (CURRENT_DATE + INTERVAL '4 days', '10:00 AM', 'Sunday Celebration', 'tok_bass_1', 'rostered')
      RETURNING *
    `);
    const service = srvRes.rows[0];

    await dbClient.query(
      `INSERT INTO assignments (service_id, position_id, musician_id, role_slot, status)
       VALUES ($1, $2, $3, 'primary', 'pending'), ($1, $2, $4, 'backup', 'pending')`,
      [service.id, position.id, mark.id, luke.id]
    );

    // Mark replies "NO"
    const declineRes = await processInboundWhatsAppWebhook(dbClient, {
      event: 'message_inbound',
      wa_message_id: 'in-msg-no-1',
      chat_jid: '60123334444@c.us',
      phone: '60123334444',
      body: 'NO',
      is_group: false,
    });

    assert.strictEqual(declineRes.handled, true);
    assert.strictEqual(declineRes.rsvpStatus, 'declined');
    assert.ok(declineRes.autoReply.includes('cannot serve'));
    assert.strictEqual(declineRes.reShuffle.queuedForAdminApproval, true);

    // Backup Luke is NOT auto-promoted until Admin approves
    const beforeApprove = await dbClient.query(
      `SELECT musician_id, status FROM assignments WHERE service_id = $1 AND position_id = $2 AND role_slot = 'primary'`,
      [service.id, position.id]
    );
    assert.strictEqual(beforeApprove.rows[0].status, 'declined');

    // Admin approves the queued decline_auto_promote action
    const { approveAction } = require('../src/services/approvalService');
    await approveAction(dbClient, declineRes.reShuffle.approvalId, { id: null, name: 'Admin' });

    // Verify Luke is now promoted to Primary for Bass
    const primarySlot = await dbClient.query(
      `SELECT musician_id, status FROM assignments WHERE service_id = $1 AND position_id = $2 AND role_slot = 'primary'`,
      [service.id, position.id]
    );
    assert.strictEqual(primarySlot.rows[0].musician_id, luke.id);
    assert.strictEqual(primarySlot.rows[0].status, 'promoted');
  });

  test('4. Single-person schedule notification messages ONLY the targeted person', async () => {
    const m1Res = await dbClient.query(`
      INSERT INTO musicians (name, phone, roles, status)
      VALUES ('Person One', '+60111111111', ARRAY['Camera 1'], 'member')
      RETURNING *
    `);
    const m2Res = await dbClient.query(`
      INSERT INTO musicians (name, phone, roles, status)
      VALUES ('Person Two', '+60122222222', ARRAY['Camera 2'], 'member')
      RETURNING *
    `);
    const srvRes = await dbClient.query(`
      INSERT INTO services (service_date, service_time, service_type, token, status)
      VALUES (CURRENT_DATE + INTERVAL '5 days', '10:00 AM', 'Sunday Service', 'tok_single_1', 'rostered')
      RETURNING *
    `);

    sentMessages = [];
    const sendRes = await whatsappService.sendSingleVolunteerScheduleUpdate({
      musician: m2Res.rows[0],
      service: srvRes.rows[0],
      positionName: 'Camera 2',
      dbClient,
    });

    assert.strictEqual(sendRes.success, true);
    assert.strictEqual(sentMessages.length, 1);
    assert.strictEqual(sentMessages[0].to, '60122222222@c.us');
    assert.ok(sentMessages[0].text.includes('Person Two'));
    assert.strictEqual(sentMessages[0].text.includes('Person One'), false);
  });

  test('5. WhatsApp Hub Admin RBAC enforces wa_identities.is_whatsapp_hub_admin flag (with legacy env fallback off by default)', async () => {
    const prevLegacy = process.env.WHATSAPP_HUB_LEGACY_ISAAC;
    delete process.env.WHATSAPP_HUB_LEGACY_ISAAC;

    try {
      // Seed flagged admin, unflagged admin, and non-admin user in wa_identities
      const flaggedAdmin = (
        await dbClient.query(
          `INSERT INTO users (username, password_hash, role, name, status)
           VALUES ('hubadmin', 'hash', 'admin', 'Hub Admin', 'active') RETURNING *`
        )
      ).rows[0];
      await dbClient.query(
        `INSERT INTO wa_identities (user_id, phone_e164, is_whatsapp_hub_admin, verified)
         VALUES ($1, '60120001111', true, true)`,
        [flaggedAdmin.id]
      );

      const unflaggedAdmin = (
        await dbClient.query(
          `INSERT INTO users (username, password_hash, role, name, status)
           VALUES ('david', 'hash', 'admin', 'David Admin', 'active') RETURNING *`
        )
      ).rows[0];
      await dbClient.query(
        `INSERT INTO wa_identities (user_id, phone_e164, is_whatsapp_hub_admin, verified)
         VALUES ($1, '60120002222', false, true)`,
        [unflaggedAdmin.id]
      );

      const unflaggedPastor = (
        await dbClient.query(
          `INSERT INTO users (username, password_hash, role, name, status)
           VALUES ('pastor1', 'hash', 'pastor', 'Pastor One', 'active') RETURNING *`
        )
      ).rows[0];

      // Flagged admin allowed (via DB flag and via hydrated payload flag)
      assert.strictEqual(await isWhatsAppHubAdmin(flaggedAdmin, dbClient), true);
      assert.strictEqual(await isWhatsAppHubAdmin({ id: flaggedAdmin.id, role: 'admin', is_whatsapp_hub_admin: true }, dbClient), true);

      // Unflagged admin and non-admin users rejected
      assert.strictEqual(await isWhatsAppHubAdmin(unflaggedAdmin, dbClient), false);
      assert.strictEqual(await isWhatsAppHubAdmin(unflaggedPastor, dbClient), false);
      assert.strictEqual(await isWhatsAppHubAdmin({ username: 'isaac', name: 'Isaac', role: 'admin' }, dbClient), false);
      assert.strictEqual(await isWhatsAppHubAdmin({ username: 'leader1', name: 'John Leader', role: 'leader' }, dbClient), false);
      assert.strictEqual(await isWhatsAppHubAdmin({ username: 'member1', name: 'Grace', role: 'volunteer' }, dbClient), false);

      // Legacy fallback works only when WHATSAPP_HUB_LEGACY_ISAAC=true
      process.env.WHATSAPP_HUB_LEGACY_ISAAC = 'true';
      assert.strictEqual(await isWhatsAppHubAdmin({ username: 'isaac', name: 'Isaac', role: 'admin' }, dbClient), true);
      delete process.env.WHATSAPP_HUB_LEGACY_ISAAC;

      // Verify middleware blocks unflagged admin with updated message
      let statusSet = null;
      let jsonBody = null;
      const mockRes = {
        status(code) {
          statusSet = code;
          return this;
        },
        json(payload) {
          jsonBody = payload;
          return this;
        },
      };

      let nextCalled = false;
      await requireWhatsAppHubAdmin({ user: { username: 'otheradmin', role: 'admin' } }, mockRes, () => {
        nextCalled = true;
      });
      assert.strictEqual(nextCalled, false);
      assert.strictEqual(statusSet, 403);
      assert.ok(jsonBody.error.includes('WhatsApp Hub administrators'));

      // Verify middleware allows flagged admin
      let allowedNext = false;
      await requireWhatsAppHubAdmin({ user: { id: flaggedAdmin.id, role: 'admin', is_whatsapp_hub_admin: true } }, mockRes, () => {
        allowedNext = true;
      });
      assert.strictEqual(allowedNext, true);
    } finally {
      if (prevLegacy === undefined) delete process.env.WHATSAPP_HUB_LEGACY_ISAAC;
      else process.env.WHATSAPP_HUB_LEGACY_ISAAC = prevLegacy;
    }
  });
});
