const BASE = 'http://127.0.0.1:3099/api';

async function req(p, token = null, opts = {}) {
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}${p}`, { ...opts, headers });
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { body = text; }
  return { status: res.status, body };
}

async function main() {
  const roles = ['admin', 'pastor', 'manager', 'leader', 'member'];
  const tokens = { anon: null };

  for (const r of roles) {
    const login = await req('/auth/login', null, {
      method: 'POST',
      body: JSON.stringify({ username: `audit_${r}`, password: 'AuditPass123!' }),
    });
    if (!login.body?.token) throw new Error(`Failed login for ${r}: ${JSON.stringify(login)}`);
    tokens[r] = login.body.token;
  }

  // Get sample IDs as admin
  const svcList = await req('/services', tokens.admin);
  const sampleSvcId = svcList.body[0]?.id;
  const musList = await req('/musicians', tokens.admin);
  const m1 = musList.body[0]?.id;
  const m2 = musList.body[1]?.id;
  const posList = await req('/positions', tokens.admin);
  const posId = posList.body[0]?.id;

  const endpoints = [
    { name: 'GET /auth/users', method: 'GET', path: '/auth/users', expected: { admin: 200, pastor: 200, manager: 403, leader: 403, member: 403, anon: 401 } },
    { name: 'GET /approvals', method: 'GET', path: '/approvals', expected: { admin: 200, pastor: 403, manager: 403, leader: 403, member: 403, anon: 401 } },
    { name: 'GET /approvals/audit', method: 'GET', path: '/approvals/audit', expected: { admin: 200, pastor: 403, manager: 403, leader: 403, member: 403, anon: 401 } },
    { name: 'POST /approvals/audit/fake/undo', method: 'POST', path: '/approvals/audit/00000000-0000-0000-0000-000000000000/undo', expected: { admin: 404, pastor: 403, manager: 403, leader: 403, member: 403, anon: 401 } },
    { name: 'GET /services', method: 'GET', path: '/services', expected: { admin: 200, pastor: 200, manager: 200, leader: 200, member: 200, anon: 401 } },
    { name: 'POST /services (create)', method: 'POST', path: '/services', body: {}, expected: { admin: 400, pastor: 400, manager: 400, leader: 400, member: 403, anon: 401 } },
    { name: 'POST /services/:id/override', method: 'POST', path: `/services/${sampleSvcId}/override`, body: {}, expected: { admin: 400, pastor: 400, manager: 400, leader: 400, member: 403, anon: 401 } },
    { name: 'POST /services/:id/select-worship-leader', method: 'POST', path: `/services/${sampleSvcId}/select-worship-leader`, body: { worship_leader_id: null }, expected: { admin: 200, pastor: 200, manager: 200, leader: 200, member: 403, anon: 401 } },
    { name: 'DELETE /services/:id/positions/:posId', method: 'DELETE', path: `/services/${sampleSvcId}/positions/00000000-0000-0000-0000-000000000000`, expected: { admin: 404, pastor: 404, manager: 404, leader: 404, member: 403, anon: 401 } },
    { name: 'GET /services/analytics/overview', method: 'GET', path: '/services/analytics/overview', expected: { admin: 200, pastor: 200, manager: 200, leader: 200, member: 200, anon: 401 } },
    { name: 'POST /services/templates', method: 'POST', path: '/services/templates', body: {}, expected: { admin: 400, pastor: 400, manager: 400, leader: 400, member: 403, anon: 401 } },
    { name: 'POST /services/:id/rehearsal', method: 'POST', path: `/services/${sampleSvcId}/rehearsal`, body: {}, expected: { admin: 400, pastor: 400, manager: 400, leader: 400, member: 403, anon: 401 } },
    { name: 'GET /musicians', method: 'GET', path: '/musicians', expected: { admin: 200, pastor: 200, manager: 200, leader: 200, member: 200, anon: 401 } },
    { name: 'DELETE /musicians/:id', method: 'DELETE', path: `/musicians/00000000-0000-0000-0000-000000000000`, expected: { admin: 404, pastor: 403, manager: 403, leader: 403, member: 403, anon: 401 } },
    { name: 'GET /musicians/:id/blackouts', method: 'GET', path: `/musicians/${m1}/blackouts`, expected: { admin: 200, pastor: 200, manager: 200, leader: 200, member: 200, anon: 401 } },
    { name: 'POST /musicians/:id/blackouts (IDOR check)', method: 'POST', path: `/musicians/${m2}/blackouts`, body: { start_date: '2027-01-10', reason: 'IDOR test' }, expected: { admin: 201, pastor: 201, manager: 201, leader: 201, member: 403, anon: 401 } },
    { name: 'GET /whatsapp/status (Isaac only)', method: 'GET', path: '/whatsapp/status', expected: { admin: 403, pastor: 403, manager: 403, leader: 403, member: 403, anon: 401 } },
    { name: 'GET /songbook/songs/s1/practice-tracks', method: 'GET', path: '/songbook/songs/s1/practice-tracks', expected: { admin: 200, pastor: 200, manager: 200, leader: 200, member: 200, anon: 401 } },
    { name: 'POST /songbook/songs/s1/practice-tracks', method: 'POST', path: '/songbook/songs/s1/practice-tracks', body: { title: 'Test', audio_url: 'https://example.com/a.mp3' }, expected: { admin: 201, pastor: 201, manager: 201, leader: 201, member: 403, anon: 401 } },
    { name: 'GET /feed', method: 'GET', path: '/feed', expected: { admin: 200, pastor: 200, manager: 200, leader: 200, member: 200, anon: 200 } },
    { name: 'POST /feed', method: 'POST', path: '/feed', body: { content: 'test' }, expected: { admin: 201, pastor: 201, manager: 201, leader: 403, member: 403, anon: 401 } },
    { name: 'GET /church', method: 'GET', path: '/church', expected: { admin: 200, pastor: 200, manager: 200, leader: 200, member: 200, anon: 200 } },
    { name: 'PUT /church', method: 'PUT', path: '/church', body: { name: 'Audit Church' }, expected: { admin: 200, pastor: 200, manager: 403, leader: 403, member: 403, anon: 401 } },
  ];

  console.log('=== RBAC MATRIX ===');
  const mismatches = [];
  for (const ep of endpoints) {
    const row = {};
    for (const idKey of ['admin', 'pastor', 'manager', 'leader', 'member', 'anon']) {
      const r = await req(ep.path, tokens[idKey], {
        method: ep.method,
        ...(ep.body ? { body: JSON.stringify(ep.body) } : {}),
      });
      row[idKey] = r.status;
      if (ep.expected[idKey] !== undefined && r.status !== ep.expected[idKey]) {
        mismatches.push({ endpoint: ep.name, identity: idKey, expected: ep.expected[idKey], actual: r.status });
      }
    }
    console.log(`${ep.name.padEnd(45)} | A:${row.admin} P:${row.pastor} Mg:${row.manager} L:${row.leader} Mb:${row.member} Anon:${row.anon}`);
  }

  console.log('\n=== MISMATCHES (RBAC/IDOR FINDINGS) ===');
  console.log(JSON.stringify(mismatches, null, 2));

  // Mass assignment check: can member register as admin or update own role?
  console.log('\n=== MASS ASSIGNMENT CHECK ===');
  const regAsAdmin = await req('/auth/register', tokens.member, {
    method: 'POST',
    body: JSON.stringify({ username: `esc_${Date.now()}`, password: 'Pass123!', name: 'Esc', role: 'admin' }),
  });
  console.log('Member calling POST /auth/register with role=admin:', regAsAdmin.status);
}

main().catch((e) => { console.error(e); process.exit(1); });
