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

describe('F-05 (Zod Validation & Error Sanitization) & F-13 (Helmet, CSP, RequestId)', () => {
  let memPool;
  let server;
  let baseUrl;
  let adminToken;
  let musicianId;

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
    const schemaSql = fs.readFileSync(path.join(__dirname, '../src/db/schema.sql'), 'utf8');
    memDb.public.none(
      schemaSql
        .replace(/CREATE EXTENSION IF NOT EXISTS "pgcrypto";/gi, '')
        .replace(/CREATE EXTENSION IF NOT EXISTS pgcrypto;/gi, '')
    );
    const adapter = memDb.adapters.createPg();
    memPool = new adapter.Pool();
    db.query = (text, params) => memPool.query(text, params);
    db.getClient = () => memPool.connect();

    const u = (
      await memPool.query(
        `INSERT INTO users (username, password_hash, name, role, status, token_version)
         VALUES ('val_admin', 'hash', 'Val Admin', 'admin', 'active', 0) RETURNING *`
      )
    ).rows[0];
    adminToken = generateAccessToken(u);
    musicianId = (
      await memPool.query(`INSERT INTO musicians (name, roles, active) VALUES ('Val Mus', ARRAY['Drums'], true) RETURNING id`)
    ).rows[0].id;
  });

  test('F-05: Rejects invalid calendar date, negative BPM, javascript: URL, and unknown keys with 400', async () => {
    const badDate = await fetch(`${baseUrl}/api/musicians/${musicianId}/blackouts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ start_date: '9999-99-99' }),
    });
    assert.strictEqual(badDate.status, 400);

    const badTrack = await fetch(`${baseUrl}/api/songbook/songs/s1/practice-tracks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ title: 'T', audio_url: 'javascript:alert(1)', bpm: -999 }),
    });
    assert.strictEqual(badTrack.status, 400);

    const unknownKey = await fetch(`${baseUrl}/api/musicians/${musicianId}/blackouts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ start_date: '2027-07-01', extraEvilField: true }),
    });
    assert.strictEqual(unknownKey.status, 400);
  });

  test('F-13: Helmet CSP, no X-Powered-By, and X-Request-Id header present', async () => {
    const res = await fetch(`${baseUrl}/health`);
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.headers.get('x-powered-by'), null);
    assert.ok(res.headers.get('content-security-policy'));
    assert.ok(res.headers.get('x-request-id'));
  });
});
