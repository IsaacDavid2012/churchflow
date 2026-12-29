const test = require('node:test');
const assert = require('node:assert/strict');
const { newDb, DataType } = require('pg-mem');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const { processInboundWhatsAppWebhook } = require('../src/routes/whatsapp');
const { VOLUNTEER_MENU_TEXT, ADMIN_MENU_TEXT } = require('../src/services/whatsappCommandService');

function createTestDb() {
  const mem = newDb();
  mem.public.registerFunction({
    name: 'gen_random_uuid',
    returns: DataType.uuid,
    implementation: () => crypto.randomUUID(),
    impure: true,
  });
  const pg = mem.adapters.createPg();
  const pool = new pg.Pool();
  return pool;
}

async function seedSchemaAndUsers(db) {
  const schemaSql = fs.readFileSync(path.join(__dirname, '../src/db/schema.sql'), 'utf8');
  // pg-mem doesn't support gen_random_uuid() unless registered or replaced; register a simple uuid v4 generator
  await db.query(`
    CREATE TABLE IF NOT EXISTS users (
      id UUID PRIMARY KEY,
      email VARCHAR(255) UNIQUE,
      username VARCHAR(100) UNIQUE NOT NULL,
      password_hash VARCHAR(255) NOT NULL,
      role VARCHAR(50) NOT NULL DEFAULT 'volunteer',
      name VARCHAR(100) NOT NULL,
      status VARCHAR(50) NOT NULL DEFAULT 'active',
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS musicians (
      id UUID PRIMARY KEY,
      user_id UUID REFERENCES users(id) ON DELETE SET NULL,
      name VARCHAR(255) NOT NULL,
      email VARCHAR(255),
      phone VARCHAR(50),
      roles TEXT[] NOT NULL DEFAULT '{}',
      ministry VARCHAR(100) DEFAULT 'Worship Team',
      status VARCHAR(50) NOT NULL DEFAULT 'member',
      role VARCHAR(50) NOT NULL DEFAULT 'member',
      active BOOLEAN DEFAULT true
    );
    CREATE TABLE IF NOT EXISTS wa_identities (
      id UUID PRIMARY KEY,
      user_id UUID REFERENCES users(id) ON DELETE CASCADE,
      musician_id UUID REFERENCES musicians(id) ON DELETE CASCADE,
      phone_e164 VARCHAR(50) UNIQUE,
      wa_lid VARCHAR(100) UNIQUE,
      is_whatsapp_hub_admin BOOLEAN DEFAULT false,
      verified BOOLEAN DEFAULT true
    );
    CREATE TABLE IF NOT EXISTS positions_template (
      id UUID PRIMARY KEY,
      name VARCHAR(100) NOT NULL,
      sort_order INT DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS services (
      id UUID PRIMARY KEY,
      service_date DATE NOT NULL,
      service_time VARCHAR(50),
      service_type VARCHAR(100),
      theme VARCHAR(255),
      status VARCHAR(50) DEFAULT 'draft',
      position_ids JSONB
    );
    CREATE TABLE IF NOT EXISTS assignments (
      id UUID PRIMARY KEY,
      service_id UUID REFERENCES services(id) ON DELETE CASCADE,
      position_id UUID REFERENCES positions_template(id) ON DELETE CASCADE,
      musician_id UUID REFERENCES musicians(id) ON DELETE CASCADE,
      role_slot VARCHAR(50) DEFAULT 'primary',
      status VARCHAR(50) DEFAULT 'pending',
      assigned_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS availability (
      musician_id UUID,
      service_id UUID,
      status VARCHAR(50),
      responded_at TIMESTAMPTZ,
      PRIMARY KEY (musician_id, service_id)
    );
    CREATE TABLE IF NOT EXISTS notifications_log (
      id SERIAL PRIMARY KEY,
      service_id UUID,
      type VARCHAR(50),
      message TEXT,
      metadata JSONB,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS whatsapp_messages (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      wa_message_id VARCHAR(255) UNIQUE,
      chat_jid VARCHAR(100) NOT NULL,
      phone VARCHAR(50),
      contact_name VARCHAR(255),
      musician_id UUID,
      service_id UUID,
      position_id UUID,
      direction VARCHAR(20) NOT NULL,
      message_type VARCHAR(50) NOT NULL DEFAULT 'chat',
      intent VARCHAR(60),
      body TEXT NOT NULL,
      status VARCHAR(30) DEFAULT 'sent',
      metadata JSONB DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS whatsapp_pending_states (
      musician_id UUID PRIMARY KEY,
      pending_type VARCHAR(60) NOT NULL,
      context JSONB DEFAULT '{}'::jsonb,
      expires_at TIMESTAMPTZ NOT NULL,
      updated_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS whatsapp_leader_sessions (
      musician_id UUID PRIMARY KEY,
      phone VARCHAR(50),
      step VARCHAR(60) NOT NULL DEFAULT 'idle',
      state JSONB DEFAULT '{}'::jsonb,
      updated_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS groups (
      id UUID PRIMARY KEY,
      name VARCHAR(100),
      leader_id UUID,
      leader_name VARCHAR(100)
    );
    CREATE TABLE IF NOT EXISTS approvals (
      id UUID PRIMARY KEY,
      title VARCHAR(255),
      status VARCHAR(50)
    );
  `);
  void schemaSql;
}

test('ServeSync WhatsApp: YES/NO, free-text pending match, clarification, unmatched logging, and admin vs volunteer roles', async () => {
  const db = createTestDb();
  await seedSchemaAndUsers(db);

  const adminUserId = '11111111-1111-4111-8111-111111111111';
  const adminMusId = '22222222-2222-4222-8222-222222222222';
  const volUserId = '33333333-3333-4333-8333-333333333333';
  const volMusId = '44444444-4444-4444-8444-444444444444';
  const posId = '55555555-5555-4555-8555-555555555555';
  const svcId = '66666666-6666-4666-8666-666666666666';
  const assignId = '77777777-7777-4777-8777-777777777777';

  await db.query(
    `INSERT INTO users (id, username, password_hash, role, name, status) VALUES
     ($1, 'isaac', 'hash', 'admin', 'Isaac', 'active'),
     ($2, 'sarah', 'hash', 'volunteer', 'Sarah', 'active')`,
    [adminUserId, volUserId]
  );
  await db.query(
    `INSERT INTO musicians (id, user_id, name, phone, role, status, active) VALUES
     ($1, $2, 'Isaac', '60176001484', 'admin', 'leader', true),
     ($3, $4, 'Sarah', '60123456789', 'member', 'member', true)`,
    [adminMusId, adminUserId, volMusId, volUserId]
  );
  await db.query(
    `INSERT INTO wa_identities (id, user_id, musician_id, phone_e164, is_whatsapp_hub_admin, verified) VALUES
     ('88888888-8888-4888-8888-888888888881', $1, $2, '60176001484', true, true),
     ('88888888-8888-4888-8888-888888888882', $3, $4, '60123456789', false, true)`,
    [adminUserId, adminMusId, volUserId, volMusId]
  );
  await db.query(`INSERT INTO positions_template (id, name, sort_order) VALUES ($1, 'Keys', 1)`, [posId]);
  await db.query(`INSERT INTO services (id, service_date, service_time, service_type, status) VALUES ($1, CURRENT_DATE + 3, '10:00 AM', 'Sunday Service', 'published')`, [svcId]);
  await db.query(`INSERT INTO assignments (id, service_id, position_id, musician_id, status) VALUES ($1, $2, $3, $4, 'pending')`, [assignId, svcId, posId, volMusId]);

  // 1. Ambiguous free-text reply ("maybe") asks numbered clarification and stores DB state
  const rAmbig = await processInboundWhatsAppWebhook(db, {
    wa_message_id: 'wa_test_1',
    chat_jid: '60123456789@c.us',
    phone: '60123456789',
    body: 'maybe',
  });
  assert.equal(rAmbig.rsvpStatus, 'clarification_requested');
  assert.ok(rAmbig.autoReply.includes('1. Confirm YES'));

  // 2. Replying "1" resolves the pending clarification to YES
  const rOne = await processInboundWhatsAppWebhook(db, {
    wa_message_id: 'wa_test_2',
    chat_jid: '60123456789@c.us',
    phone: '60123456789',
    body: '1',
  });
  assert.equal(rOne.rsvpStatus, 'confirmed');

  // 3. Reset to pending and test natural negative ("can't make it Sunday")
  await db.query(`UPDATE assignments SET status = 'pending' WHERE id = $1`, [assignId]);
  const rCant = await processInboundWhatsAppWebhook(db, {
    wa_message_id: 'wa_test_3',
    chat_jid: '60123456789@c.us',
    phone: '60123456789',
    body: "can't make it Sunday",
  });
  assert.equal(rCant.rsvpStatus, 'declined');

  // 4. Strict "yes" still works
  await db.query(`UPDATE assignments SET status = 'pending' WHERE id = $1`, [assignId]);
  const rYes = await processInboundWhatsAppWebhook(db, {
    wa_message_id: 'wa_test_4',
    chat_jid: '60123456789@c.us',
    phone: '60123456789',
    body: 'yes',
  });
  assert.equal(rYes.rsvpStatus, 'confirmed');

  // 5. Volunteer unmatched free text (no pending request) -> volunteer help menu + intent='unmatched'
  const rUnmatched = await processInboundWhatsAppWebhook(db, {
    wa_message_id: 'wa_test_5',
    chat_jid: '60123456789@c.us',
    phone: '60123456789',
    body: 'what is the weather like?',
  });
  assert.equal(rUnmatched.intent, 'unmatched');
  assert.equal(rUnmatched.autoReply, VOLUNTEER_MENU_TEXT);
  assert.ok(rUnmatched.autoReply.length < 1000);

  // 6. Volunteer trying admin command -> refused
  const rRefused = await processInboundWhatsAppWebhook(db, {
    wa_message_id: 'wa_test_6',
    chat_jid: '60123456789@c.us',
    phone: '60123456789',
    body: 'APPROVE',
  });
  assert.equal(rRefused.adminRefused, true);
  assert.equal(rRefused.autoReply, 'That command is for admins only.');

  // 7. Flagged WhatsApp Hub Admin gets full admin menu via webhook
  const rAdminMenu = await processInboundWhatsAppWebhook(db, {
    wa_message_id: 'wa_test_7',
    chat_jid: '60176001484@c.us',
    phone: '60176001484',
    body: 'menu',
  });
  assert.equal(rAdminMenu.autoReply, ADMIN_MENU_TEXT);
  assert.ok(rAdminMenu.autoReply.length < 1000);

  // 8. Unflagged admin (is_whatsapp_hub_admin = false) is NOT treated as hub admin for APPROVE
  const unflaggedAdminUserId = '99999999-9999-4999-8999-999999999991';
  const unflaggedAdminMusId = '99999999-9999-4999-8999-999999999992';
  await db.query(
    `INSERT INTO users (id, username, password_hash, role, name, status)
     VALUES ($1, 'otheradmin', 'hash', 'admin', 'Other Admin', 'active')`,
    [unflaggedAdminUserId]
  );
  await db.query(
    `INSERT INTO musicians (id, user_id, name, phone, role, status, active)
     VALUES ($1, $2, 'Other Admin', '60198887777', 'admin', 'leader', true)`,
    [unflaggedAdminMusId, unflaggedAdminUserId]
  );
  await db.query(
    `INSERT INTO wa_identities (id, user_id, musician_id, phone_e164, is_whatsapp_hub_admin, verified)
     VALUES ('88888888-8888-4888-8888-888888888883', $1, $2, '60198887777', false, true)`,
    [unflaggedAdminUserId, unflaggedAdminMusId]
  );
  const rUnflaggedApprove = await processInboundWhatsAppWebhook(db, {
    wa_message_id: 'wa_test_8',
    chat_jid: '60198887777@c.us',
    phone: '60198887777',
    body: 'APPROVE',
  });
  assert.equal(rUnflaggedApprove.adminRefused, true);
});
