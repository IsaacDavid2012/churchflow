const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert');
const { newDb } = require('pg-mem');
const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');

const whatsappService = require('../src/services/whatsappService');

describe('Admin Lineup Confirmed WhatsApp Notification', () => {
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

  test('sendAdminLineupConfirmedAlert sends formatted lineup to all active admins and deduplicates duplicate musician phones', async () => {
    // Seed 2 active admins (Isaac & Daniel Raj) + 1 non-admin volunteer + 1 disabled admin
    const isaacUserId = (
      await dbClient.query(
        "INSERT INTO users (username, password_hash, role, name, status) VALUES ('Isaac', 'hash', 'admin', 'Isaac David', 'active') RETURNING id"
      )
    ).rows[0].id;
    const danielUserId = (
      await dbClient.query(
        "INSERT INTO users (username, password_hash, role, name, status) VALUES ('danny92', 'hash', 'admin', 'Daniel Raj', 'active') RETURNING id"
      )
    ).rows[0].id;
    const volUserId = (
      await dbClient.query(
        "INSERT INTO users (username, password_hash, role, name, status) VALUES ('vol1', 'hash', 'volunteer', 'Joel', 'active') RETURNING id"
      )
    ).rows[0].id;
    const disabledAdminId = (
      await dbClient.query(
        "INSERT INTO users (username, password_hash, role, name, status) VALUES ('oldadmin', 'hash', 'admin', 'Old Admin', 'disabled') RETURNING id"
      )
    ).rows[0].id;

    // Seed musicians (including duplicate musician row for Daniel Raj with same phone)
    await dbClient.query(
      "INSERT INTO musicians (user_id, name, phone, role, active) VALUES ($1, 'Isaac David', '+60 17-600 1484', 'admin', true)",
      [isaacUserId]
    );
    await dbClient.query(
      "INSERT INTO musicians (user_id, name, phone, role, active) VALUES ($1, 'Daniel Raj', '+60163151671', 'admin', true)",
      [danielUserId]
    );
    await dbClient.query(
      "INSERT INTO musicians (user_id, name, phone, role, active) VALUES ($1, 'Daniel Raj', '+60163151671', 'admin', true)",
      [danielUserId]
    );
    const joelMusicianId = (
      await dbClient.query(
        "INSERT INTO musicians (user_id, name, phone, role, active) VALUES ($1, 'Joel', '+60111222333', 'member', true) RETURNING id",
        [volUserId]
      )
    ).rows[0].id;
    await dbClient.query(
      "INSERT INTO musicians (user_id, name, phone, role, active) VALUES ($1, 'Old Admin', '+60199999999', 'admin', true)",
      [disabledAdminId]
    );

    // Seed service, position, assignment, and setlist item
    const svcId = (
      await dbClient.query(
        "INSERT INTO services (service_date, service_time, service_type, theme, token, status) VALUES ('2026-12-27', '10:00 AM', 'Sunday Celebration', 'Faith Over Fear', 'tok-adm-1', 'confirmed') RETURNING id"
      )
    ).rows[0].id;
    const posId = (
      await dbClient.query("INSERT INTO positions_template (name, sort_order) VALUES ('Drums', 1) RETURNING id")
    ).rows[0].id;
    await dbClient.query(
      "INSERT INTO assignments (service_id, position_id, musician_id, role_slot, status) VALUES ($1, $2, $3, 'primary', 'confirmed')",
      [svcId, posId, joelMusicianId]
    );
    await dbClient.query(
      "INSERT INTO service_plan_items (service_id, item_order, title, duration_minutes) VALUES ($1, 1, 'Praise & Worship', 20)",
      [svcId]
    );

    const sentMessages = [];
    const origSendMessage = whatsappService.sendMessage;
    whatsappService.sendMessage = async (to, body, opts) => {
      sentMessages.push({ to, body, opts });
      return { success: true };
    };

    try {
      const res = await whatsappService.sendAdminLineupConfirmedAlert({
        dbClient,
        serviceId: svcId,
        confirmedBy: 'Isaac David',
      });

      assert.strictEqual(res.success, true);
      assert.strictEqual(res.totalAdmins, 2);
      assert.strictEqual(res.sentCount, 2);
      assert.strictEqual(sentMessages.length, 2);

      const phones = sentMessages.map((m) => whatsappService.normalizePhoneDigits(m.to)).sort();
      assert.deepStrictEqual(phones, ['60163151671', '60176001484']);

      const body = sentMessages[0].body;
      assert.ok(body.includes('Lineup Confirmed!'));
      assert.ok(body.includes('Sunday Celebration'));
      assert.ok(body.includes('2026-12-27'));
      assert.ok(body.includes('Confirmed by:* Isaac David'));
      assert.ok(body.includes('*Drums*: Joel'));
      assert.ok(body.includes('*Praise & Worship* (20m)'));
      assert.ok(body.includes('/avail/tok-adm-1'));
    } finally {
      whatsappService.sendMessage = origSendMessage;
    }
  });
});
