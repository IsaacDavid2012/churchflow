const http = require('http');
const { test, describe, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const { newDb } = require('pg-mem');
const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');

const db = require('../src/config/db');
const app = require('../src/server');
const { generateAccessToken } = require('../src/middleware/auth');
const blackoutService = require('../src/services/blackoutService');
const swapService = require('../src/services/swapService');
const { approveAction } = require('../src/services/approvalService');

describe('F-08 (Swap vs Blackout) & F-10 (Role-Based PII Serializer)', () => {
  let memPool;
  let server;
  let baseUrl;
  const tokens = {};
  let m1Id;
  let m2Id;
  let svcId;
  let posId;

  before(async () => {
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(async () => {
    const memDb = newDb();
    memDb.public.registerFunction({
      name: 'gen_random_uuid',
      impure: true,
      implementation: () => uuidv4(),
    });
    memDb.public.registerFunction({
      name: 'trim',
      args: ['text'],
      returns: 'text',
      implementation: (str) => (str == null ? null : String(str).trim()),
    });
    memDb.public.registerFunction({
      name: 'length',
      args: ['text'],
      returns: 'integer',
      implementation: (str) => (str == null ? null : String(str).length),
    });
    memDb.public.registerFunction({
      name: 'regexp_replace',
      args: ['text', 'text', 'text', 'text'],
      returns: 'text',
      implementation: (str, pattern, replacement, flags) =>
        str == null ? null : String(str).replace(new RegExp(pattern, flags || ''), replacement),
    });
    const schemaSql = fs.readFileSync(path.join(__dirname, '../src/db/schema.sql'), 'utf8');
    memDb.public.none(
      schemaSql
        .replace(/CREATE EXTENSION IF NOT EXISTS "pgcrypto";/gi, '')
        .replace(/CREATE EXTENSION IF NOT EXISTS pgcrypto;/gi, '')
    );
    const adapter = memDb.adapters.createPg();
    memPool = new adapter.Pool();
    db.query = (text, params) => {
      const sql = typeof text === 'string' ? text.replace(/s\.service_date::text/g, 's.service_date') : text;
      return memPool.query(sql, params);
    };
    db.getClient = () => memPool.connect();

    for (const r of ['admin', 'pastor', 'manager', 'leader', 'member']) {
      const u = (
        await memPool.query(
          `INSERT INTO users (username, password_hash, name, role, status, token_version)
           VALUES ($1, 'hash', $2, $3, 'active', 0) RETURNING *`,
          [`pii_${r}`, `PII ${r}`, r]
        )
      ).rows[0];
      tokens[r] = generateAccessToken(u);
      if (r === 'member') {
        m1Id = (
          await memPool.query(
            `INSERT INTO musicians (name, user_id, phone, email, address, birthday, notes, roles, active)
             VALUES ('Own Member', $1, '+60121111111', 'own@test.local', '123 Own St', '1995-01-01', 'Own note', ARRAY['Drums'], true) RETURNING id`,
            [u.id]
          )
        ).rows[0].id;
      }
    }

    m2Id = (
      await memPool.query(
        `INSERT INTO musicians (name, phone, email, address, birthday, notes, roles, active)
         VALUES ('Other Member', '+60129999999', 'other@test.local', '999 Secret Rd', '1990-05-05', 'Private pastoral note', ARRAY['Drums'], true) RETURNING id`
      )
    ).rows[0].id;

    posId = (await memPool.query("INSERT INTO positions_template (name, sort_order) VALUES ('Drums', 1) RETURNING id")).rows[0].id;
    svcId = (await memPool.query("INSERT INTO services (service_date, token, status) VALUES ('2027-06-15', 'tok-f08-1', 'rostered') RETURNING id")).rows[0].id;
  });

  async function req(p, role) {
    const res = await fetch(`${baseUrl}${p}`, {
      headers: { Authorization: `Bearer ${tokens[role]}` },
    });
    return { status: res.status, body: await res.json() };
  }

  test('F-08: Swap request is rejected when target teammate has a blackout date', async () => {
    await memPool.query(
      "INSERT INTO assignments (service_id, position_id, musician_id, role_slot, status) VALUES ($1, $2, $3, 'primary', 'confirmed')",
      [svcId, posId, m1Id]
    );
    await blackoutService.addBlackout(memPool, { musicianId: m2Id, startDate: '2027-06-15', reason: 'Travel' });

    await assert.rejects(
      () =>
        swapService.createSwapRequest(memPool, {
          serviceId: svcId,
          positionId: posId,
          requesterMusicianId: m1Id,
          targetMusicianId: m2Id,
        }),
      /active blackout date/
    );
  });

  test('A5: Swap request is rejected when requester does not hold the slot', async () => {
    await assert.rejects(
      () =>
        swapService.createSwapRequest(memPool, {
          serviceId: svcId,
          positionId: posId,
          requesterMusicianId: m1Id,
          targetMusicianId: m2Id,
        }),
      /not currently assigned to this position/
    );
  });

  test('A5: Swap approval is rejected if target teammate is already assigned to another position in the service', async () => {
    const otherPosId = (
      await memPool.query("INSERT INTO positions_template (name, sort_order) VALUES ('Bass', 2) RETURNING id")
    ).rows[0].id;
    await memPool.query(
      "INSERT INTO assignments (service_id, position_id, musician_id, role_slot, status) VALUES ($1, $2, $3, 'primary', 'confirmed')",
      [svcId, posId, m1Id]
    );

    const swap = await swapService.createSwapRequest(memPool, {
      serviceId: svcId,
      positionId: posId,
      requesterMusicianId: m1Id,
      targetMusicianId: m2Id,
    });
    const resp = await swapService.respondToSwapRequest(memPool, swap.id, {
      responderMusicianId: m2Id,
      accept: true,
    });

    // Target is assigned to another position before admin approves the swap
    await memPool.query(
      "INSERT INTO assignments (service_id, position_id, musician_id, role_slot, status) VALUES ($1, $2, $3, 'primary', 'confirmed')",
      [svcId, otherPosId, m2Id]
    );

    await assert.rejects(
      () => approveAction(memPool, resp.approval.id, { id: null, name: 'Admin' }),
      /already assigned to Bass in this service/
    );
  });

  test('F-10 / F3: Only admin & pastor (or own record) see phone/email/PII on GET /api/musicians', async () => {
    // 1. Member view: zero PII of others, keeps own fields
    const memRes = await req('/api/musicians', 'member');
    assert.strictEqual(memRes.status, 200);
    const otherAsMember = memRes.body.find((m) => m.id === m2Id);
    const ownAsMember = memRes.body.find((m) => m.id === m1Id);

    assert.strictEqual(otherAsMember.phone, undefined);
    assert.strictEqual(otherAsMember.email, undefined);
    assert.strictEqual(otherAsMember.address, undefined);
    assert.strictEqual(otherAsMember.birthday, undefined);
    assert.strictEqual(otherAsMember.notes, undefined);
    assert.strictEqual(ownAsMember.phone, '+60121111111');
    assert.strictEqual(ownAsMember.email, 'own@test.local');

    // 2. Leader & Manager views: NO phone, email, address, birthday, or notes of others
    for (const r of ['leader', 'manager']) {
      const res = await req('/api/musicians', r);
      assert.strictEqual(res.status, 200);
      const other = res.body.find((m) => m.id === m2Id);
      assert.strictEqual(other.phone, undefined, `${r} must not see other phone`);
      assert.strictEqual(other.email, undefined, `${r} must not see other email`);
      assert.strictEqual(other.address, undefined, `${r} must not see other address`);
      assert.strictEqual(other.birthday, undefined, `${r} must not see other birthday`);
      assert.strictEqual(other.notes, undefined, `${r} must not see other notes`);
    }

    // 3. Pastor & Admin views: full PII including phone and email
    for (const r of ['pastor', 'admin']) {
      const res = await req('/api/musicians', r);
      assert.strictEqual(res.status, 200);
      const other = res.body.find((m) => m.id === m2Id);
      assert.strictEqual(other.phone, '+60129999999', `${r} should see phone`);
      assert.strictEqual(other.email, 'other@test.local', `${r} should see email`);
      assert.strictEqual(other.address, '999 Secret Rd', `${r} should see address`);
      assert.strictEqual(other.notes, 'Private pastoral note', `${r} should see notes`);
    }
  });

  test('B1 / F3: GET /api/musicians/:id redacts PII by role & GET /api/musicians/households blocks members', async () => {
    const hh = (
      await memPool.query(
        `INSERT INTO households (name, primary_phone, address) VALUES ('Secret Family', '+60120001111', '88 Private Lane') RETURNING id`
      )
    ).rows[0];
    await memPool.query('UPDATE musicians SET household_id = $1 WHERE id IN ($2, $3)', [hh.id, m1Id, m2Id]);

    // Member, leader, and manager viewing another person: no phone/email/address/birthday/notes/household_address
    for (const r of ['member', 'leader', 'manager']) {
      const otherRes = await req(`/api/musicians/${m2Id}`, r);
      assert.strictEqual(otherRes.status, 200);
      assert.strictEqual(otherRes.body.musician.phone, undefined, `${r} must not see other phone on /:id`);
      assert.strictEqual(otherRes.body.musician.email, undefined, `${r} must not see other email on /:id`);
      assert.strictEqual(otherRes.body.musician.address, undefined, `${r} must not see other address on /:id`);
      assert.strictEqual(otherRes.body.musician.birthday, undefined, `${r} must not see other birthday on /:id`);
      assert.strictEqual(otherRes.body.musician.notes, undefined, `${r} must not see other notes on /:id`);
      assert.strictEqual(otherRes.body.musician.household_address, undefined, `${r} must not see household_address on /:id`);
    }

    // Member viewing own record: keeps own fields + household_address
    const ownAsMember = await req(`/api/musicians/${m1Id}`, 'member');
    assert.strictEqual(ownAsMember.status, 200);
    assert.strictEqual(ownAsMember.body.musician.phone, '+60121111111');
    assert.strictEqual(ownAsMember.body.musician.email, 'own@test.local');
    assert.strictEqual(ownAsMember.body.musician.address, '123 Own St');
    assert.strictEqual(ownAsMember.body.musician.household_address, '88 Private Lane');

    // Pastor & Admin viewing another person: sees everything including phone, email, and household_address
    for (const r of ['pastor', 'admin']) {
      const otherRes = await req(`/api/musicians/${m2Id}`, r);
      assert.strictEqual(otherRes.status, 200);
      assert.strictEqual(otherRes.body.musician.phone, '+60129999999');
      assert.strictEqual(otherRes.body.musician.email, 'other@test.local');
      assert.strictEqual(otherRes.body.musician.address, '999 Secret Rd');
      assert.strictEqual(otherRes.body.musician.notes, 'Private pastoral note');
      assert.strictEqual(otherRes.body.musician.household_address, '88 Private Lane');
    }

    // Households endpoint: member gets 403, leader and admin pass role guard (200)
    const hhMember = await req('/api/musicians/households', 'member');
    assert.strictEqual(hhMember.status, 403);

    // pg-mem does not support json_build_object + h.* GROUP BY, so stub that query to verify leader/admin pass requireRole
    const origDbQuery = db.query;
    db.query = (text, params) => {
      if (typeof text === 'string' && text.includes('FROM households h') && text.includes('json_build_object')) {
        return Promise.resolve({ rows: [{ id: hh.id, name: 'Secret Family', members: [] }] });
      }
      return origDbQuery(text, params);
    };
    try {
      const hhLeader = await req('/api/musicians/households', 'leader');
      assert.strictEqual(hhLeader.status, 200);
      const hhAdmin = await req('/api/musicians/households', 'admin');
      assert.strictEqual(hhAdmin.status, 200);
    } finally {
      db.query = origDbQuery;
    }
  });

  test('B3: GET /api/public/avail/:token includes minimal musician_directory while keeping deprecated fields', async () => {
    const res = await fetch(`${baseUrl}/api/public/avail/tok-f08-1`);
    assert.strictEqual(res.status, 200);
    const body = await res.json();

    // Backward-compatible deprecated fields remain present
    assert.ok(Array.isArray(body.musicians) && body.musicians.length >= 2);
    const legacyOther = body.musicians.find((m) => m.id === m2Id);
    assert.ok(legacyOther);
    assert.ok('current_status' in legacyOther);
    assert.ok('responded_at' in legacyOther);

    // New minimal musician_directory has only id + display_name (first name + last initial), no phone/email/surname
    assert.ok(Array.isArray(body.musician_directory) && body.musician_directory.length === body.musicians.length);
    const dirOther = body.musician_directory.find((m) => m.id === m2Id);
    assert.deepStrictEqual(Object.keys(dirOther).sort(), ['display_name', 'id']);
    assert.strictEqual(dirOther.display_name, 'Other M.');
    assert.strictEqual(dirOther.phone, undefined);
    assert.strictEqual(dirOther.email, undefined);
    assert.ok(!dirOther.display_name.includes('Member'), 'Full surname must not appear in display_name');
  });
});
