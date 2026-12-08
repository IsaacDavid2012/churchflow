const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const request = require('supertest');
const { newDb } = require('pg-mem');
const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');

const db = require('../src/config/db');
const app = require('../src/server');
const { JWT_SECRET, generateAccessToken } = require('../src/middleware/auth');

describe('F-01: Auth Hardening (15m HS256 JWT, DB Status/Role/Version, Refresh Rotation & Logout)', () => {
  let memPool;
  let adminUser;
  let adminToken;

  beforeEach(async () => {
    const memDb = newDb();
    memDb.public.registerFunction({
      name: 'gen_random_uuid',
      impure: true,
      implementation: () => uuidv4(),
    });
    const schemaSql = fs.readFileSync(path.join(__dirname, '../src/db/schema.sql'), 'utf8');
    const sanitized = schemaSql
      .replace(/CREATE EXTENSION IF NOT EXISTS "pgcrypto";/gi, '')
      .replace(/CREATE EXTENSION IF NOT EXISTS pgcrypto;/gi, '');
    memDb.public.none(sanitized);
    const adapter = memDb.adapters.createPg();
    memPool = new adapter.Pool();

    // Point shared db module to pg-mem pool for route tests
    db.query = (text, params) => memPool.query(text, params);
    db.getClient = () => memPool.connect();

    const pwHash = await bcrypt.hash('Password123!', 10);
    const res = await memPool.query(
      `INSERT INTO users (username, email, password_hash, name, role, status, token_version)
       VALUES ('admin_f01', 'admin_f01@test.local', $1, 'Admin F01', 'admin', 'active', 0)
       RETURNING *`,
      [pwHash]
    );
    adminUser = res.rows[0];
    adminToken = generateAccessToken(adminUser);
  });

  test('Disabled user old JWT is immediately rejected with 401', async () => {
    const uRes = await memPool.query(
      `INSERT INTO users (username, password_hash, name, role, status, token_version)
       VALUES ('u_disable', 'hash', 'Victim', 'admin', 'active', 0) RETURNING *`
    );
    const uToken = generateAccessToken(uRes.rows[0]);

    const okRes = await request(app).get('/api/services').set('Authorization', `Bearer ${uToken}`);
    assert.strictEqual(okRes.status, 200);

    await request(app)
      .put(`/api/auth/users/${uRes.rows[0].id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'disabled' })
      .expect(200);

    const blocked = await request(app).get('/api/services').set('Authorization', `Bearer ${uToken}`);
    assert.strictEqual(blocked.status, 401);
  });

  test('Deleted user old JWT is immediately rejected with 401', async () => {
    const uRes = await memPool.query(
      `INSERT INTO users (username, password_hash, name, role, status, token_version)
       VALUES ('u_delete', 'hash', 'Victim2', 'admin', 'active', 0) RETURNING *`
    );
    const uToken = generateAccessToken(uRes.rows[0]);

    await request(app)
      .delete(`/api/auth/users/${uRes.rows[0].id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    const blocked = await request(app).get('/api/services').set('Authorization', `Bearer ${uToken}`);
    assert.strictEqual(blocked.status, 401);
  });

  test('Role downgrade takes effect immediately on existing JWT', async () => {
    const uRes = await memPool.query(
      `INSERT INTO users (username, password_hash, name, role, status, token_version)
       VALUES ('u_demote', 'hash', 'Demoted', 'admin', 'active', 0) RETURNING *`
    );
    const uToken = generateAccessToken(uRes.rows[0]);

    // Admin route works before downgrade
    await request(app).get('/api/approvals').set('Authorization', `Bearer ${uToken}`).expect(200);

    // Downgrade to member
    await request(app)
      .put(`/api/auth/users/${uRes.rows[0].id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ role: 'member' })
      .expect(200);

    // Old admin JWT is rejected (401 because token_version incremented; even if same version, DB role is member -> 403)
    const after = await request(app).get('/api/approvals').set('Authorization', `Bearer ${uToken}`);
    assert.ok(after.status === 401 || after.status === 403);
  });

  test('alg:none, tampered, and wrong-secret JWTs are rejected with 401', async () => {
    const h = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const p = Buffer.from(JSON.stringify({ id: adminUser.id, role: 'admin', tokenVersion: 0 })).toString('base64url');
    const algNone = await request(app).get('/api/services').set('Authorization', `Bearer ${h}.${p}.`);
    assert.strictEqual(algNone.status, 401);

    const tampered = await request(app).get('/api/services').set('Authorization', `Bearer ${adminToken}x`);
    assert.strictEqual(tampered.status, 401);

    const wrongSec = jwt.sign({ id: adminUser.id, role: 'admin' }, 'wrong_secret_key_32_chars_long_12');
    const wrongRes = await request(app).get('/api/services').set('Authorization', `Bearer ${wrongSec}`);
    assert.strictEqual(wrongRes.status, 401);
  });

  test('Refresh token rotation, reuse family revocation, and /auth/logout', async () => {
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ username: 'admin_f01', password: 'Password123!' })
      .expect(200);

    const r1 = loginRes.body.refreshToken;
    assert.ok(r1);

    // Rotate r1 -> r2
    const ref1 = await request(app).post('/api/auth/refresh').send({ refreshToken: r1 }).expect(200);
    const r2 = ref1.body.refreshToken;
    assert.ok(r2 && r2 !== r1);

    // Reuse r1 -> triggers family revocation (401) and revokes r2 as well
    const reuse = await request(app).post('/api/auth/refresh').send({ refreshToken: r1 });
    assert.strictEqual(reuse.status, 401);

    const r2AfterReuse = await request(app).post('/api/auth/refresh').send({ refreshToken: r2 });
    assert.strictEqual(r2AfterReuse.status, 401);

    // Re-login and test /auth/logout
    const login2 = await request(app)
      .post('/api/auth/login')
      .send({ username: 'admin_f01', password: 'Password123!' })
      .expect(200);

    await request(app)
      .post('/api/auth/logout')
      .send({ refreshToken: login2.body.refreshToken })
      .expect(200);

    const afterLogout = await request(app)
      .post('/api/auth/refresh')
      .send({ refreshToken: login2.body.refreshToken });
    assert.strictEqual(afterLogout.status, 401);
  });
});
