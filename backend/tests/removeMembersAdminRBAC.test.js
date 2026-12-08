const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert');
const { newDb } = require('pg-mem');
const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const { ROLES, normalizeRole, hasRole } = require('../../shared/roles');

describe('Remove Members Admin-Only RBAC & Directory Sync', () => {
  let dbClient;

  beforeEach(async () => {
    const memDb = newDb();
    memDb.public.registerFunction({
      name: 'gen_random_uuid',
      impure: true,
      implementation: () => uuidv4(),
    });

    const schemaSql = fs.readFileSync(
      path.join(__dirname, '../src/db/schema.sql'),
      'utf8'
    );
    const sanitizedSql = schemaSql
      .replace(/CREATE EXTENSION IF NOT EXISTS "pgcrypto";/gi, '')
      .replace(/CREATE EXTENSION IF NOT EXISTS "uuid-ossp";/gi, '');

    memDb.public.none(sanitizedSql);
    dbClient = memDb.adapters.createPg().Client;
    const client = new dbClient();
    await client.connect();
    dbClient = client;
  });

  test('RBAC Rule: Remove members can strictly ONLY be done by Admin', () => {
    const canRemoveMember = (role) => {
      const normalized = normalizeRole(role);
      return normalized === ROLES.ADMIN;
    };

    assert.strictEqual(canRemoveMember('admin'), true);
    assert.strictEqual(canRemoveMember('ADMIN'), true);
    assert.strictEqual(canRemoveMember('pastor'), false);
    assert.strictEqual(canRemoveMember('manager'), false);
    assert.strictEqual(canRemoveMember('leader'), false);
    assert.strictEqual(canRemoveMember('member'), false);
    assert.strictEqual(canRemoveMember('volunteer'), false);
  });

  test('Directory Member Removal: Deactivates member, unenrolls from ministries, and syncs counts', async () => {
    // 1. Create a Ministry Group
    const groupRes = await dbClient.query(`
      INSERT INTO groups (name, category, leader_name, active, member_count)
      VALUES ('Media Team', 'Production', 'Isaac David', true, 0)
      RETURNING id
    `);
    const ministryId = groupRes.rows[0].id;

    // 2. Insert Active Church Member
    const memberRes = await dbClient.query(`
      INSERT INTO musicians (name, email, phone, roles, ministry, status, active)
      VALUES ('John Volunteer', 'john@example.com', '+60123456789', ARRAY['Vocals'], 'Media Team', 'member', true)
      RETURNING id, name, active
    `);
    assert.strictEqual(memberRes.rows.length, 1);
    const musicianId = memberRes.rows[0].id;
    assert.strictEqual(memberRes.rows[0].active, true);

    // 3. Enroll Member into Ministry
    await dbClient.query(`
      INSERT INTO ministry_members (ministry_id, musician_id, role)
      VALUES ($1, $2, 'member')
    `, [ministryId, musicianId]);

    // Update group member_count to 1
    await dbClient.query(`
      UPDATE groups 
      SET member_count = (SELECT COUNT(*) FROM ministry_members WHERE ministry_id = $1)
      WHERE id = $1
    `, [ministryId]);

    const countBefore = await dbClient.query('SELECT member_count FROM groups WHERE id = $1', [ministryId]);
    assert.strictEqual(parseInt(countBefore.rows[0].member_count, 10), 1);

    // 4. Admin removes member (DELETE /api/musicians/:id logic)
    const updateRes = await dbClient.query(`
      UPDATE musicians SET active = false, updated_at = NOW() WHERE id = $1 RETURNING *
    `, [musicianId]);
    assert.strictEqual(updateRes.rows[0].active, false);

    // Auto unenroll from ministry memberships and update counts
    await dbClient.query('DELETE FROM ministry_members WHERE musician_id = $1', [musicianId]);
    await dbClient.query(`
      UPDATE groups 
      SET member_count = (SELECT COUNT(*) FROM ministry_members WHERE ministry_id = $1)
      WHERE id = $1
    `, [ministryId]);

    // 5. Verify member is removed from active directory
    const activeMembers = await dbClient.query(`
      SELECT * FROM musicians WHERE active = true AND id = $1
    `, [musicianId]);
    assert.strictEqual(activeMembers.rows.length, 0);

    // 6. Verify ministry membership is cleaned up and count is 0
    const countAfter = await dbClient.query('SELECT member_count FROM groups WHERE id = $1', [ministryId]);
    assert.strictEqual(parseInt(countAfter.rows[0].member_count, 10), 0);
  });

  test('Ministry-Specific Member Removal: Removes person from ministry group and decrements count', async () => {
    // 1. Create a Ministry Group
    const groupRes = await dbClient.query(`
      INSERT INTO groups (name, category, leader_name, active, member_count)
      VALUES ('Worship Team', 'Music', 'Isaac', true, 0)
      RETURNING id
    `);
    const ministryId = groupRes.rows[0].id;

    // 2. Insert Two Musicians
    const m1 = (await dbClient.query(`
      INSERT INTO musicians (name, active) VALUES ('Alice Singer', true) RETURNING id
    `)).rows[0].id;
    const m2 = (await dbClient.query(`
      INSERT INTO musicians (name, active) VALUES ('Bob Guitarist', true) RETURNING id
    `)).rows[0].id;

    // 3. Enroll both into Ministry
    await dbClient.query('INSERT INTO ministry_members (ministry_id, musician_id, role) VALUES ($1, $2, $3)', [ministryId, m1, 'member']);
    await dbClient.query('INSERT INTO ministry_members (ministry_id, musician_id, role) VALUES ($1, $2, $3)', [ministryId, m2, 'member']);
    await dbClient.query(`UPDATE groups SET member_count = 2 WHERE id = $1`, [ministryId]);

    // 4. Admin removes Alice from Worship Team
    await dbClient.query('DELETE FROM ministry_members WHERE ministry_id = $1 AND musician_id = $2', [ministryId, m1]);
    await dbClient.query(`
      UPDATE groups 
      SET member_count = (SELECT COUNT(*) FROM ministry_members WHERE ministry_id = $1)
      WHERE id = $1
    `, [ministryId]);

    // 5. Check remaining members
    const remaining = await dbClient.query('SELECT musician_id FROM ministry_members WHERE ministry_id = $1', [ministryId]);
    assert.strictEqual(remaining.rows.length, 1);
    assert.strictEqual(remaining.rows[0].musician_id, m2);

    const groupCount = await dbClient.query('SELECT member_count FROM groups WHERE id = $1', [ministryId]);
    assert.strictEqual(parseInt(groupCount.rows[0].member_count, 10), 1);
  });

  test('Ministry Hub Query: Never returns inactive/removed musicians even if residual row existed', async () => {
    // Group
    const gId = (await dbClient.query(`
      INSERT INTO groups (name, category, active) VALUES ('Audio Team', 'Tech', true) RETURNING id
    `)).rows[0].id;

    // Musician (deactivated: active = false)
    const mId = (await dbClient.query(`
      INSERT INTO musicians (name, active) VALUES ('Inactive Person', false) RETURNING id
    `)).rows[0].id;

    // Residual membership row
    await dbClient.query('INSERT INTO ministry_members (ministry_id, musician_id, role) VALUES ($1, $2, $3)', [gId, mId, 'member']);

    // Query like GET /api/ministries/:id/members
    const res = await dbClient.query(`
      SELECT mm.id, m.name, m.active
      FROM ministry_members mm
      JOIN musicians m ON m.id = mm.musician_id
      WHERE mm.ministry_id = $1 AND m.active = true
    `, [gId]);

    assert.strictEqual(res.rows.length, 0, 'Inactive musicians must not be returned in ministry hub members query');
  });

  test('Client API Contract: deletePerson, deleteMusician, and removeMinistryMember are functions', () => {
    const mobileClientContent = fs.readFileSync(path.join(__dirname, '../../mobile/src/api/client.js'), 'utf8');
    assert.ok(mobileClientContent.includes('deletePerson(id)'), 'mobile api/client.js must define deletePerson');
    assert.ok(mobileClientContent.includes('deleteMusician(id)'), 'mobile api/client.js must define deleteMusician');
    assert.ok(mobileClientContent.includes('removeMinistryMember('), 'mobile api/client.js must define removeMinistryMember');

    const webApiContent = fs.readFileSync(path.join(__dirname, '../../frontend/src/api.js'), 'utf8');
    assert.ok(webApiContent.includes('deletePerson:'), 'frontend api.js must define deletePerson');
    assert.ok(webApiContent.includes('deleteMusician:'), 'frontend api.js must define deleteMusician');
    assert.ok(webApiContent.includes('removeMinistryMember:'), 'frontend api.js must define removeMinistryMember');
  });
});
