const http = require('http');
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const { newDb } = require('pg-mem');
const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');

const db = require('../src/config/db');
const app = require('../src/server');
const { generateAccessToken } = require('../src/middleware/auth');

function extractExpressRoutes(stack, prefix = '') {
  const routes = [];
  for (const layer of stack || []) {
    if (layer.route && layer.route.path) {
      const paths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
      const methods = Object.keys(layer.route.methods).filter((m) => layer.route.methods[m]);
      for (const p of paths) {
        for (const m of methods) {
          routes.push(`${m.toUpperCase()} ${prefix}${p === '/' ? '' : p}` || '/');
        }
      }
    } else if (layer.name === 'router' && layer.handle?.stack) {
      const rawRegex = layer.regexp?.source || '';
      const cleaned = rawRegex
        .replace(/^\^\\/, '')
        .replace(/\\\/\?\(\?=\\\/\|\$\)$/, '')
        .replace(/\\\//g, '/');
      const subPrefix = cleaned.startsWith('/') ? `${prefix}${cleaned}` : `${prefix}/${cleaned}`;
      routes.push(...extractExpressRoutes(layer.handle.stack, subPrefix.replace(/\/+/g, '/')));
    }
  }
  return routes;
}

describe('F-03: Express Route Table Coverage & RBAC/IDOR Guard', () => {
  let server;
  let baseUrl;
  let memPool;
  const tokens = {};
  let m1Id;
  let m2Id;

  before(async () => {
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

    for (const r of ['admin', 'pastor', 'manager', 'leader', 'member']) {
      const u = (
        await memPool.query(
          `INSERT INTO users (username, password_hash, name, role, status, token_version)
           VALUES ($1, 'hash', $2, $3, 'active', 0) RETURNING *`,
          [`rbac_${r}`, `RBAC ${r}`, r]
        )
      ).rows[0];
      tokens[r] = generateAccessToken(u);
      if (r === 'member') {
        m1Id = (
          await memPool.query(
            `INSERT INTO musicians (name, user_id, roles, active) VALUES ('Member One', $1, ARRAY['Drums'], true) RETURNING id`,
            [u.id]
          )
        ).rows[0].id;
      }
    }
    m2Id = (
      await memPool.query(`INSERT INTO musicians (name, roles, active) VALUES ('Member Two', ARRAY['Bass'], true) RETURNING id`)
    ).rows[0].id;

    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
  });

  async function req(p, role = null, opts = {}) {
    const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
    if (role && tokens[role]) headers.Authorization = `Bearer ${tokens[role]}`;
    const res = await fetch(`${baseUrl}${p}`, { ...opts, headers });
    return res.status;
  }

  test('All Express API routes are enumerated and critical RBAC/IDOR boundaries hold', async () => {
    const discovered = extractExpressRoutes(app._router.stack).filter((r) => r.includes('/api/'));
    assert.ok(discovered.length >= 40, `Expected >=40 API routes, found ${discovered.length}`);

    // Save discovered route list to backend/tests/rbac.matrix.json if not present or verify all critical routes exist
    const matrixPath = path.join(__dirname, 'rbac.matrix.json');
    const matrix = JSON.parse(fs.readFileSync(matrixPath, 'utf8'));
    for (const requiredRoute of Object.keys(matrix)) {
      assert.ok(discovered.includes(requiredRoute), `Route ${requiredRoute} missing from Express router`);
    }

    // 1. Blackouts IDOR: member cannot create/view/delete m2's blackout, CAN manage own (m1)
    assert.strictEqual(await req(`/api/musicians/${m2Id}/blackouts`, 'member', { method: 'POST', body: JSON.stringify({ start_date: '2027-05-01' }) }), 403);
    assert.strictEqual(await req(`/api/musicians/${m2Id}/blackouts`, 'member'), 403);
    assert.strictEqual(await req(`/api/musicians/${m1Id}/blackouts`, 'member', { method: 'POST', body: JSON.stringify({ start_date: '2027-05-01' }) }), 201);
    assert.strictEqual(await req(`/api/musicians/${m2Id}/blackouts`, 'leader', { method: 'POST', body: JSON.stringify({ start_date: '2027-05-01' }) }), 201);

    // 2. Practice tracks RBAC: member blocked (403), leader allowed (201)
    assert.strictEqual(await req('/api/songbook/songs/s1/practice-tracks', 'member', { method: 'POST', body: JSON.stringify({ title: 'T', audio_url: 'https://example.com/a.mp3' }) }), 403);
    assert.strictEqual(await req('/api/songbook/songs/s1/practice-tracks', 'leader', { method: 'POST', body: JSON.stringify({ title: 'T', audio_url: 'https://example.com/a.mp3' }) }), 201);

    // 3. Approvals & Audit Undo: strictly Admin only
    assert.strictEqual(await req('/api/approvals', 'pastor'), 403);
    assert.strictEqual(await req('/api/approvals', 'admin'), 200);
    assert.strictEqual(await req('/api/approvals/audit', 'pastor'), 403);
    assert.strictEqual(await req('/api/approvals/audit', 'admin'), 200);

    // 4. Analytics overview: Leader+ only (member blocked 403, leader & admin allowed 200)
    assert.strictEqual(await req('/api/services/analytics/overview', 'member'), 403);
    assert.strictEqual(await req('/api/services/analytics/overview', 'leader'), 200);
    assert.strictEqual(await req('/api/services/analytics/overview', 'admin'), 200);
  });
});
