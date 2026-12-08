const path = require('path');
const jwt = require(path.resolve(__dirname, '../../backend/node_modules/jsonwebtoken'));

const BASE = 'http://127.0.0.1:3099/api';

async function req(p, opts = {}) {
  const res = await fetch(`${BASE}${p}`, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json };
}

async function main() {
  console.log('=== 1. HEALTH CHECK ===');
  const h = await fetch('http://127.0.0.1:3099/health');
  console.log('Health:', h.status, await h.text());

  console.log('\n=== 2. LOGIN AS ADMIN ===');
  const adminLogin = await req('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'audit_admin', password: 'AuditPass123!' }),
  });
  console.log('Admin login:', adminLogin.status, 'hasToken:', Boolean(adminLogin.body?.token));
  const adminToken = adminLogin.body.token;

  console.log('\n=== 3. STALE 30-DAY JWT AFTER USER DISABLE & DELETE ===');
  const tempUserName = `temp_victim_${Date.now()}`;
  const created = await req('/auth/users', {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({ username: tempUserName, password: 'Password123!', name: 'Temp Victim', role: 'admin' }),
  });
  const victimId = created.body?.user?.id;
  const victimLogin = await req('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: tempUserName, password: 'Password123!' }),
  });
  const victimToken = victimLogin.body.token;

  // Disable user
  const disabled = await req(`/auth/users/${victimId}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({ status: 'disabled' }),
  });
  console.log('Disable user status:', disabled.status, disabled.body?.user?.status);

  // Reuse old JWT on /api/services (authMiddleware)
  const reuseAfterDisable = await req('/services', {
    headers: { Authorization: `Bearer ${victimToken}` },
  });
  console.log('Old JWT reuse after DISABLE on /api/services:', reuseAfterDisable.status, '(BUG if 200!)');

  // Delete user completely
  const deleted = await req(`/auth/users/${victimId}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  console.log('Delete user status:', deleted.status);

  const reuseAfterDelete = await req('/services', {
    headers: { Authorization: `Bearer ${victimToken}` },
  });
  console.log('Old JWT reuse after DELETE on /api/services:', reuseAfterDelete.status, '(BUG if 200!)');

  console.log('\n=== 4. JWT ATTACK VECTORS ===');
  // Tampered
  const tampered = await req('/services', { headers: { Authorization: `Bearer ${adminToken}tamper` } });
  console.log('Tampered token:', tampered.status, tampered.body);

  // alg: none
  const headerNone = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  const payloadAdmin = Buffer.from(JSON.stringify({ id: '00000000-0000-0000-0000-000000000001', role: 'admin', status: 'active' })).toString('base64url');
  const algNone = await req('/services', { headers: { Authorization: `Bearer ${headerNone}.${payloadAdmin}.` } });
  console.log('alg:none token:', algNone.status, algNone.body);

  // Wrong secret
  const wrongSecretTok = jwt.sign({ id: '123', role: 'admin', status: 'active' }, 'wrong_secret');
  const wrongSecret = await req('/services', { headers: { Authorization: `Bearer ${wrongSecretTok}` } });
  console.log('Wrong secret token:', wrongSecret.status, wrongSecret.body);

  // Hardcoded fallback secret
  const fallbackTok = jwt.sign({ id: '00000000-0000-0000-0000-000000000001', role: 'admin', name: 'Forged', status: 'active' }, 'servesync_jwt_super_secret_key_2026');
  const fallbackTest = await req('/services', { headers: { Authorization: `Bearer ${fallbackTok}` } });
  console.log('Hardcoded fallback secret forged token:', fallbackTest.status, '(CRITICAL if 200!)');

  // Expired
  const expiredTok = jwt.sign({ id: '123', role: 'admin', status: 'active' }, 'servesync_jwt_super_secret_key_2026', { expiresIn: '-10s' });
  const expiredTest = await req('/services', { headers: { Authorization: `Bearer ${expiredTok}` } });
  console.log('Expired token:', expiredTest.status, expiredTest.body);

  console.log('\n=== 5. USER ENUMERATION & LOGOUT ===');
  const badUser = await req('/auth/login', { method: 'POST', body: JSON.stringify({ username: 'nonexistent_xyz', password: 'abc' }) });
  const badPass = await req('/auth/login', { method: 'POST', body: JSON.stringify({ username: 'audit_member', password: 'wrongpassword' }) });
  console.log('Bad username msg:', badUser.status, badUser.body);
  console.log('Bad password msg:', badPass.status, badPass.body);

  const logoutRes = await req('/auth/logout', { method: 'POST', headers: { Authorization: `Bearer ${adminToken}` } });
  console.log('POST /api/auth/logout:', logoutRes.status);

  console.log('\n=== 6. BRUTE-FORCE RATE LIMIT TEST (35 bad logins) ===');
  const statuses = {};
  for (let i = 0; i < 35; i++) {
    const r = await req('/auth/login', { method: 'POST', body: JSON.stringify({ username: 'audit_member', password: `bad_${i}` }) });
    statuses[r.status] = (statuses[r.status] || 0) + 1;
  }
  console.log('35 login attempts status counts:', statuses);
}

main().catch((e) => { console.error(e); process.exit(1); });
