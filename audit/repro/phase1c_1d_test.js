const path = require('path');
const { Pool } = require(path.resolve(__dirname, '../../backend/node_modules/pg'));

const BASE = 'http://127.0.0.1:3099/api';
const pool = new Pool({ host: '127.0.0.1', port: 5439, user: 'servesync', password: 'audit_secret', database: 'servesync_audit' });

async function req(p, token, opts = {}) {
  const res = await fetch(`${BASE}${p}`, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(opts.headers || {}) },
  });
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { body = text; }
  return { status: res.status, body };
}

async function main() {
  const login = await req('/auth/login', null, {
    method: 'POST',
    body: JSON.stringify({ username: 'audit_admin', password: 'AuditPass123!' }),
  });
  const token = login.body.token;
  const mus = (await req('/musicians', token)).body;
  const m1 = mus[0].id;
  const m2 = mus[1].id;
  const svcs = (await req('/services', token)).body;
  const svcId = svcs[0].id;
  const pos = (await req('/positions', token)).body;
  const posId = pos[0].id;

  console.log('=== PHASE 1C: INPUT VALIDATION, SQLi, XSS ===');
  // 1. SQLi payloads
  const sqliPath = await req("/services/' OR '1'='1", token);
  console.log('SQLi in path param /services/:id:', sqliPath.status, sqliPath.body);

  const sqliQuery = await req("/approvals/audit?search=' OR 1=1--", token);
  console.log('SQLi in query /approvals/audit?search=:', sqliQuery.status, 'rows:', sqliQuery.body?.logs?.length);

  // 2. Malformed types / invalid dates / objects for strings
  const badDate = await req(`/musicians/${m1}/blackouts`, token, {
    method: 'POST',
    body: JSON.stringify({ start_date: 'not-a-date', reason: { obj: 'nested' } }),
  });
  console.log('Invalid date + object-for-string in blackout:', badDate.status, badDate.body);

  const badBpm = await req('/songbook/songs/s1/practice-tracks', token, {
    method: 'POST',
    body: JSON.stringify({ title: 'Test', audio_url: 'javascript:alert(1)', bpm: -999, capo: 999 }),
  });
  console.log('Negative BPM + javascript: URL in practice-tracks:', badBpm.status, badBpm.body);

  // 3. Stored XSS in Feed & Blackout
  const xssFeed = await req('/feed', token, {
    method: 'POST',
    body: JSON.stringify({ title: '<script>alert(1)</script>', content: '<img src=x onerror=alert(1)>' }),
  });
  console.log('Stored XSS in POST /feed:', xssFeed.status, xssFeed.body?.post?.content || xssFeed.body);

  console.log('\n=== PHASE 1D: TRANSACTIONS & RACE CONDITIONS ===');
  // 1. Double-approve race condition on pending_admin_approvals
  const appInsert = await pool.query(
    `INSERT INTO pending_admin_approvals (action_type, title, summary, payload, status)
     VALUES ('auto_shuffle', 'Race Test Shuffle', 'Race test', $1, 'pending') RETURNING id`,
    [JSON.stringify({ serviceId: svcId, options: { includeBackup: false } })]
  );
  const appId = appInsert.rows[0].id;

  const [a1, a2] = await Promise.all([
    req(`/approvals/${appId}/approve`, token, { method: 'POST', body: JSON.stringify({}) }),
    req(`/approvals/${appId}/approve`, token, { method: 'POST', body: JSON.stringify({}) }),
  ]);
  console.log('Parallel double-approve statuses:', a1.status, a2.status, '(RACE BUG if both 200!)');

  // 2. Double-accept swap race condition
  // Find eligible target for posId
  const candRes = await req(`/services/${svcId}/candidates/${posId}`, token);
  const cands = candRes.body?.candidates || [];
  if (cands.length >= 2) {
    const swapCreate = await req(`/services/${svcId}/swaps`, token, {
      method: 'POST',
      body: JSON.stringify({ position_id: posId, requester_musician_id: cands[0].id, target_musician_id: cands[1].id }),
    });
    const swapId = swapCreate.body?.swap?.id;
    if (swapId) {
      const [s1, s2] = await Promise.all([
        req(`/services/swaps/${swapId}/respond`, token, { method: 'POST', body: JSON.stringify({ responder_musician_id: cands[1].id, accept: true }) }),
        req(`/services/swaps/${swapId}/respond`, token, { method: 'POST', body: JSON.stringify({ responder_musician_id: cands[1].id, accept: true }) }),
      ]);
      console.log('Parallel double-accept swap statuses:', s1.status, s2.status, '(RACE BUG if both 200!)');
    }
  }

  // 3. Double-undo race condition
  const logIns = await pool.query(
    `INSERT INTO notifications_log (service_id, type, message, metadata)
     VALUES ($1, 'role_removed', 'Race Undo Test', $2) RETURNING id`,
    [svcId, JSON.stringify({ positionId: posId, positionName: 'Test' })]
  );
  const logId = logIns.rows[0].id;
  const [u1, u2] = await Promise.all([
    req(`/approvals/audit/${logId}/undo`, token, { method: 'POST' }),
    req(`/approvals/audit/${logId}/undo`, token, { method: 'POST' }),
  ]);
  console.log('Parallel double-undo statuses:', u1.status, u2.status, '(BUG if both 200!)');

  await pool.end();
}

main().catch((e) => { console.error(e); process.exit(1); });
