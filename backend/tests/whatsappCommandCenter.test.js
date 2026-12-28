const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert');
const { newDb } = require('pg-mem');
const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');

const whatsappService = require('../src/services/whatsappService');
const { processInboundWhatsAppWebhook } = require('../src/routes/whatsapp');

describe('Dummy-Proof WhatsApp Command Center for Admins, Pastors & Leaders', () => {
  let dbClient;
  let sentMessages = [];

  beforeEach(async () => {
    sentMessages = [];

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

    // Seed positions
    await dbClient.query(`
      INSERT INTO positions_template (name, ministry, sort_order) VALUES
      ('LIVE CAMERA STAGE', 'MEDIA TEAM', 1),
      ('OBS', 'Media Team', 2),
      ('PP7', 'Media Team', 3),
      ('SOUND', 'SOUND TEAM', 4),
      ('DRUMS', 'WORSHIP TEAM', 5)
    `);

    // Seed Admin, Pastor, and Members (including duplicate first name "Daniel")
    await dbClient.query(`
      INSERT INTO musicians (name, phone, roles, role, status, active) VALUES
      ('Isaac David', '+60 17-600 1484', ARRAY['SOUND', 'DRUMS'], 'admin', 'active', true),
      ('Daniel Raj', '+60163151671', ARRAY['OBS', 'PP7', 'SOUND', 'DRUMS'], 'admin', 'member', true),
      ('Daniel Joshua', '+60102203138', ARRAY['OBS', 'PP7'], 'member', 'member', true),
      ('Jason Philip', '+60172976243', ARRAY['DRUMS', 'OBS'], 'pastor', 'member', true),
      ('Joel', '+60123091484', ARRAY['LIVE CAMERA STAGE', 'OBS'], 'member', 'member', true),
      ('Tushaal Raj', '+60149134483', ARRAY['OBS', 'SOUND'], 'member', 'member', true),
      ('Ashley Shakyna', '+60122252751', ARRAY['PP7', 'OBS'], 'member', 'member', true)
    `);
  });

  test('1. Leader/Admin/Pastor vs. Volunteer Differentiation: Leaders can use Command Center AND confirm their own YES/NO serving slots without conflict', async () => {
    // Schedule Daniel Raj (Admin) to serve on SOUND so he has a pending personal invite
    const posRes = await dbClient.query("SELECT id FROM positions_template WHERE name = 'SOUND' LIMIT 1");
    const soundPosId = posRes.rows[0].id;
    const danielRes = await dbClient.query("SELECT id FROM musicians WHERE name = 'Daniel Raj' LIMIT 1");
    const danielId = danielRes.rows[0].id;

    const srvRes = await dbClient.query(`
      INSERT INTO services (service_date, service_time, service_type, token, status)
      VALUES (CURRENT_DATE + INTERVAL '3 days', '10:00 AM', 'Sunday Morning Celebration', 'tok_diff_1', 'rostered')
      RETURNING *
    `);
    const service = srvRes.rows[0];

    await dbClient.query(
      `INSERT INTO assignments (service_id, position_id, musician_id, role_slot, status)
       VALUES ($1, $2, $3, 'primary', 'pending')`,
      [service.id, soundPosId, danielId]
    );

    // A. Daniel Raj texts "Hi" -> opens Command Center Menu (NOT nagged by "Please reply YES or NO"!)
    const menuRes = await processInboundWhatsAppWebhook(dbClient, {
      event: 'message_inbound',
      chat_jid: '60163151671@c.us',
      phone: '60163151671',
      body: 'Hi',
      is_group: false,
    });

    assert.strictEqual(menuRes.handled, true);
    assert.strictEqual(menuRes.isCommandCenter, true);
    assert.ok(menuRes.autoReply.includes('ChurchFlow WhatsApp Command Center'));
    assert.ok(menuRes.autoReply.includes('You also have a personal serving invite for *SOUND*'));

    // B. Daniel Raj replies "YES" -> confirms his personal SOUND serving slot!
    const yesRes = await processInboundWhatsAppWebhook(dbClient, {
      event: 'message_inbound',
      chat_jid: '60163151671@c.us',
      phone: '60163151671',
      body: 'YES',
      is_group: false,
    });

    assert.strictEqual(yesRes.handled, true);
    assert.strictEqual(yesRes.rsvpStatus, 'confirmed');
    const asgCheck = await dbClient.query(
      'SELECT status FROM assignments WHERE service_id = $1 AND musician_id = $2',
      [service.id, danielId]
    );
    assert.strictEqual(asgCheck.rows[0].status, 'confirmed');
  });

  test('2. Option 1D: Pick Specific Roles by Number generates custom mini-template with ONLY those roles', async () => {
    // Isaac sends "1D"
    const step1 = await processInboundWhatsAppWebhook(dbClient, {
      event: 'message_inbound',
      chat_jid: '60176001484@c.us',
      phone: '60176001484',
      body: '1D',
      is_group: false,
    });

    assert.strictEqual(step1.isCommandCenter, true);
    assert.ok(step1.autoReply.includes('Pick Only the Roles You Need'));

    // Isaac replies "2 4" (OBS and SOUND)
    const step2 = await processInboundWhatsAppWebhook(dbClient, {
      event: 'message_inbound',
      chat_jid: '60176001484@c.us',
      phone: '60176001484',
      body: '2 4',
      is_group: false,
    });

    assert.strictEqual(step2.isCommandCenter, true);
    assert.strictEqual(step2.autoReplies.length, 2);
    const templateBubble = step2.autoReplies[1];
    assert.ok(templateBubble.includes('OBS:'));
    assert.ok(templateBubble.includes('SOUND:'));
    assert.strictEqual(templateBubble.includes('DRUMS:'), false, 'Unpicked role DRUMS must not be in template');
  });

  test('3. Two-Step Preview & SEND + Typo Forgiveness + Self-Assignment + Blank Role Exclusion', async () => {
    sentMessages = [];

    // Isaac pastes a template with a typo ("Tushal"), a self-assignment ("Isaac David"), and a blank role ("DRUMS:")
    const pasted = `
SERVICE: Sunday Morning Celebration
DATE: 2026-12-06
TIME: 10:00 AM

OBS: Tushal
PP7: Ashley
SOUND: Isaac David
DRUMS:
    `.trim();

    const previewRes = await processInboundWhatsAppWebhook(dbClient, {
      event: 'message_inbound',
      chat_jid: '60176001484@c.us',
      phone: '60176001484',
      body: pasted,
      is_group: false,
    });

    // Must show preview FIRST and NOT send invites yet!
    assert.strictEqual(previewRes.isCommandCenter, true);
    assert.ok(previewRes.autoReply.toLowerCase().includes('preview schedule'));
    assert.ok(previewRes.autoReply.includes('Tushaal Raj'));
    assert.ok(previewRes.autoReply.includes('Ashley Shakyna'));
    assert.ok(previewRes.autoReply.includes('Isaac David') && previewRes.autoReply.includes('Self-Confirmed'));
    assert.strictEqual(sentMessages.length, 0, 'No volunteer invites should be sent during preview step');

    // Now Isaac replies "SEND" to confirm the preview
    const commitRes = await processInboundWhatsAppWebhook(dbClient, {
      event: 'message_inbound',
      chat_jid: '60176001484@c.us',
      phone: '60176001484',
      body: 'SEND',
      is_group: false,
    });

    assert.strictEqual(commitRes.isCommandCenter, true);
    assert.ok(commitRes.autoReply.includes('Service Saved & WhatsApp Invites Sent'));

    // Only Tushaal and Ashley should receive WhatsApp invites (2 invites; Isaac self-assigned and DRUMS was blank)
    assert.strictEqual(sentMessages.length, 2);
    const recipients = sentMessages.map((m) => m.to).sort();
    assert.deepStrictEqual(recipients, ['60122252751@c.us', '60149134483@c.us']);

    // Verify service has only 3 active position_ids (OBS, PP7, SOUND — not DRUMS)
    const srvCheck = await dbClient.query("SELECT * FROM services WHERE service_date = '2026-12-06'");
    assert.strictEqual(srvCheck.rows.length, 1);
    assert.strictEqual(srvCheck.rows[0].position_ids.length, 3);
  });

  test('4. Duplicate First-Name Disambiguation (Daniel Joshua vs Daniel Raj) & Real-Time Leader Push Updates', async () => {
    const futureDate = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
    // Isaac pastes "OBS: Daniel" (both Daniel Joshua and Daniel Raj have OBS!) and "SOUND: Daniel" (only Daniel Raj has SOUND!)
    const pasted = `
SERVICE: Sunday Morning Celebration
DATE: ${futureDate}
TIME: 10:00 AM

SOUND: Daniel
OBS: Daniel
    `.trim();

    const ambRes = await processInboundWhatsAppWebhook(dbClient, {
      event: 'message_inbound',
      chat_jid: '60176001484@c.us',
      phone: '60176001484',
      body: pasted,
      is_group: false,
    });

    // SOUND: Daniel automatically resolved to Daniel Raj (since only Daniel Raj plays SOUND),
    // while OBS: Daniel prompts for A or B!
    assert.ok(ambRes.autoReply.includes('For *OBS*, you wrote "*Daniel*"'));
    assert.ok(ambRes.autoReply.includes('Daniel Joshua'));
    assert.ok(ambRes.autoReply.includes('Daniel Raj'));

    // Isaac replies "A" (picking first candidate for OBS)
    const resolveRes = await processInboundWhatsAppWebhook(dbClient, {
      event: 'message_inbound',
      chat_jid: '60176001484@c.us',
      phone: '60176001484',
      body: 'A',
      is_group: false,
    });

    assert.ok(resolveRes.autoReply.toLowerCase().includes('preview schedule'));

    // Isaac replies "SEND"
    sentMessages = [];
    await processInboundWhatsAppWebhook(dbClient, {
      event: 'message_inbound',
      chat_jid: '60176001484@c.us',
      phone: '60176001484',
      body: 'SEND',
      is_group: false,
    });

    // Now Daniel Joshua replies "YES" -> Isaac automatically receives a live Lineup Update on WhatsApp!
    sentMessages = [];
    const djYes = await processInboundWhatsAppWebhook(dbClient, {
      event: 'message_inbound',
      chat_jid: '60102203138@c.us',
      phone: '60102203138',
      body: 'YES',
      is_group: false,
    });

    assert.strictEqual(djYes.rsvpStatus, 'confirmed');
    const leaderUpdate = sentMessages.find((m) => m.to === '60176001484@c.us');
    assert.ok(leaderUpdate, 'Leader (Isaac) should receive a live WhatsApp update when volunteer replies YES');
    assert.ok(leaderUpdate.text.includes('Lineup Update'));
    assert.ok(leaderUpdate.text.includes('Daniel Joshua'));
  });
});
