const http = require('http');
const { test, describe, beforeEach, before, after } = require('node:test');
const assert = require('node:assert');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { newDb } = require('pg-mem');
const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');

const db = require('../src/config/db');
const app = require('../src/server');
const { generateAccessToken } = require('../src/middleware/auth');

describe('F-01: Auth Hardening (15m HS256 JWT, DB Status/Role/Version, Refresh Rotation & Logout)', () => {
  let memPool;
  let adminUser;
  let adminToken;
  let server;
  let baseUrl;

  before(async () => {
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
  });

  async function req(p, opts = {}) {
    const res = await fetch(`${baseUrl}${p}`, {
      ...opts,
      headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    });
    const text = await res.text();
    let body;
    try { body = JSON.parse(text); } catch { body = text; }
    return { status: res.status, body };
  }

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

    const okRes = await req('/api/positions', { headers: { Authorization: `Bearer ${uToken}` } });
    assert.strictEqual(okRes.status, 200);

    const disRes = await req(`/api/auth/users/${uRes.rows[0].id}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ status: 'disabled' }),
    });
    assert.strictEqual(disRes.status, 200);

    const blocked = await req('/api/positions', { headers: { Authorization: `Bearer ${uToken}` } });
    assert.strictEqual(blocked.status, 401);
  });

  test('Deleted user old JWT is immediately rejected with 401', async () => {
    const uRes = await memPool.query(
      `INSERT INTO users (username, password_hash, name, role, status, token_version)
       VALUES ('u_delete', 'hash', 'Victim2', 'admin', 'active', 0) RETURNING *`
    );
    const uToken = generateAccessToken(uRes.rows[0]);

    const delRes = await req(`/api/auth/users/${uRes.rows[0].id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.strictEqual(delRes.status, 200);

    const blocked = await req('/api/positions', { headers: { Authorization: `Bearer ${uToken}` } });
    assert.strictEqual(blocked.status, 401);
  });

  test('Role downgrade takes effect immediately on existing JWT', async () => {
    const uRes = await memPool.query(
      `INSERT INTO users (username, password_hash, name, role, status, token_version)
       VALUES ('u_demote', 'hash', 'Demoted', 'admin', 'active', 0) RETURNING *`
    );
    const uToken = generateAccessToken(uRes.rows[0]);

    const before = await req('/api/approvals', { headers: { Authorization: `Bearer ${uToken}` } });
    assert.strictEqual(before.status, 200);

    const demoteRes = await req(`/api/auth/users/${uRes.rows[0].id}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ role: 'member' }),
    });
    assert.strictEqual(demoteRes.status, 200);

    const after = await req('/api/approvals', { headers: { Authorization: `Bearer ${uToken}` } });
    assert.ok(after.status === 401 || after.status === 403);
  });

  test('alg:none, tampered, and wrong-secret JWTs are rejected with 401', async () => {
    const h = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const p = Buffer.from(JSON.stringify({ id: adminUser.id, role: 'admin', tokenVersion: 0 })).toString('base64url');
    const algNone = await req('/api/positions', { headers: { Authorization: `Bearer ${h}.${p}.` } });
    assert.strictEqual(algNone.status, 401);

    const tampered = await req('/api/positions', { headers: { Authorization: `Bearer ${adminToken}x` } });
    assert.strictEqual(tampered.status, 401);

    const wrongSec = jwt.sign({ id: adminUser.id, role: 'admin' }, 'wrong_secret_key_32_chars_long_12');
    const wrongRes = await req('/api/positions', { headers: { Authorization: `Bearer ${wrongSec}` } });
    assert.strictEqual(wrongRes.status, 401);
  });

  test('Refresh token rotation, reuse family revocation, and /auth/logout', async () => {
    const loginRes = await req('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'admin_f01', password: 'Password123!' }),
    });
    assert.strictEqual(loginRes.status, 200);

    const r1 = loginRes.body.refreshToken;
    assert.ok(r1);

    const ref1 = await req('/api/auth/refresh', {
      method: 'POST',
      body: JSON.stringify({ refreshToken: r1 }),
    });
    assert.strictEqual(ref1.status, 200);
    const r2 = ref1.body.refreshToken;
    assert.ok(r2 && r2 !== r1);

    const reuse = await req('/api/auth/refresh', {
      method: 'POST',
      body: JSON.stringify({ refreshToken: r1 }),
    });
    assert.strictEqual(reuse.status, 401);

    const r2AfterReuse = await req('/api/auth/refresh', {
      method: 'POST',
      body: JSON.stringify({ refreshToken: r2 }),
    });
    assert.strictEqual(r2AfterReuse.status, 401);

    const login2 = await req('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'admin_f01', password: 'Password123!' }),
    });
    assert.strictEqual(login2.status, 200);

    const logoutRes = await req('/api/auth/logout', {
      method: 'POST',
      body: JSON.stringify({ refreshToken: login2.body.refreshToken }),
    });
    assert.strictEqual(logoutRes.status, 200);

    const afterLogout = await req('/api/auth/refresh', {
      method: 'POST',
      body: JSON.stringify({ refreshToken: login2.body.refreshToken }),
    });
    assert.strictEqual(afterLogout.status, 401);
  });
});
