#!/usr/bin/env node
/**
 * Grant WhatsApp Hub Admin access to an existing admin user via wa_identities.is_whatsapp_hub_admin.
 * Usage: node backend/scripts/set-hub-admin.js <username>
 */

const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });
require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });

const db = require('../src/config/db');
const whatsappService = require('../src/services/whatsappService');

async function main() {
  const rawUsername = process.argv[2];
  if (!rawUsername || !rawUsername.trim()) {
    console.error('Usage: node backend/scripts/set-hub-admin.js <username>');
    process.exit(1);
  }
  const username = rawUsername.trim();

  const userRes = await db.query(
    `SELECT id, username, name, role, status FROM users WHERE LOWER(username) = LOWER($1) LIMIT 1`,
    [username]
  );
  if (userRes.rows.length === 0) {
    console.error(`User not found: ${username}`);
    process.exit(1);
  }
  const user = userRes.rows[0];
  if (String(user.role || '').toLowerCase() !== 'admin') {
    console.error(`User "${user.username}" has role "${user.role}". Only active admin users can be WhatsApp Hub admins.`);
    process.exit(1);
  }

  const musRes = await db.query(
    `SELECT id, phone FROM musicians WHERE user_id = $1 ORDER BY created_at ASC LIMIT 1`,
    [user.id]
  );
  const musician = musRes.rows[0] || null;
  const phoneE164 = musician?.phone ? whatsappService.normalizePhoneDigits(musician.phone) : null;

  const existing = await db.query(
    `SELECT id FROM wa_identities WHERE user_id = $1 OR ($2::uuid IS NOT NULL AND musician_id = $2) LIMIT 1`,
    [user.id, musician?.id || null]
  );

  let row;
  if (existing.rows.length > 0) {
    const upd = await db.query(
      `UPDATE wa_identities
       SET user_id = $1,
           musician_id = COALESCE(musician_id, $2),
           phone_e164 = COALESCE(phone_e164, $3),
           is_whatsapp_hub_admin = true,
           verified = true
       WHERE id = $4
       RETURNING id, user_id, musician_id, phone_e164, is_whatsapp_hub_admin, verified`,
      [user.id, musician?.id || null, phoneE164, existing.rows[0].id]
    );
    row = upd.rows[0];
  } else {
    const ins = await db.query(
      `INSERT INTO wa_identities (user_id, musician_id, phone_e164, is_whatsapp_hub_admin, verified)
       VALUES ($1, $2, $3, true, true)
       RETURNING id, user_id, musician_id, phone_e164, is_whatsapp_hub_admin, verified`,
      [user.id, musician?.id || null, phoneE164]
    );
    row = ins.rows[0];
  }

  console.log(`WhatsApp Hub Admin enabled for user "${user.username}" (${user.name}):`);
  console.log(JSON.stringify(row, null, 2));
  process.exit(0);
}

main().catch((err) => {
  console.error('Failed to set WhatsApp Hub Admin:', err.message || err);
  process.exit(1);
});
