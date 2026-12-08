const BASE = 'http://127.0.0.1:3099/api';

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

  const positions = (await req('/positions', token)).body;
  const drumsPos = positions.find((p) => p.name === 'Drums');
  const keysPos = positions.find((p) => p.name === 'Keys');
  const musicians = (await req('/musicians', token)).body;

  // Find a musician who does NOT play Drums
  const nonDrummer = musicians.find((m) => !(m.roles || []).some((r) => r.toLowerCase().includes('drum')));
  const drummer1 = musicians.find((m) => (m.roles || []).some((r) => r.toLowerCase().includes('drum')));
  const drummer2 = musicians.find((m) => m.id !== drummer1.id && (m.roles || []).some((r) => r.toLowerCase().includes('drum')));

  // Create a fresh test service
  const svc = (await req('/services', token, {
    method: 'POST',
    body: JSON.stringify({
      service_date: '2027-02-14',
      service_time: '10:00 AM',
      service_type: 'Sunday Celebration',
      theme: 'Edge Case Audit',
      position_ids: [drumsPos.id, keysPos.id],
    }),
  })).body;
  const svcId = svc.id;

  console.log('=== 1. STRICT ROLE FILTERING ===');
  const badOverride = await req(`/services/${svcId}/override`, token, {
    method: 'POST',
    body: JSON.stringify({ position_id: drumsPos.id, role_slot: 'primary', musician_id: nonDrummer.id }),
  });
  console.log('Ineligible override status (expect 400):', badOverride.status, badOverride.body);

  const badWL = await req(`/services/${svcId}/select-worship-leader`, token, {
    method: 'POST',
    body: JSON.stringify({ worship_leader_id: nonDrummer.id }),
  });
  console.log('Ineligible worship leader status (expect 400):', badWL.status, badWL.body);

  console.log('\n=== 2. REMOVE CANCELLED ROLE + LAST ROLE GUARD ===');
  const remDrums = await req(`/services/${svcId}/positions/${drumsPos.id}`, token, { method: 'DELETE' });
  console.log('Remove Drums role (expect 200):', remDrums.status, remDrums.body?.position_ids?.length);

  const remLast = await req(`/services/${svcId}/positions/${keysPos.id}`, token, { method: 'DELETE' });
  console.log('Remove LAST remaining role (expect 400):', remLast.status, remLast.body);

  console.log('\n=== 3. SWAP WITH A BLACKED-OUT PERSON ===');
  await req(`/musicians/${drummer2.id}/blackouts`, token, {
    method: 'POST',
    body: JSON.stringify({ start_date: '2027-02-14', reason: 'Away' }),
  });
  const swapBlackout = await req(`/services/${svcId}/swaps`, token, {
    method: 'POST',
    body: JSON.stringify({ position_id: drumsPos.id, requester_musician_id: drummer1.id, target_musician_id: drummer2.id }),
  });
  console.log('Swap with blacked-out teammate (BUG if 201!):', swapBlackout.status, swapBlackout.body);

  console.log('\n=== 4. UNDO OF AN UNDO ===');
  const auditLogs = (await req('/approvals/audit?type=audit_undo', token)).body?.logs || [];
  if (auditLogs.length > 0) {
    const undoUndo = await req(`/approvals/audit/${auditLogs[0].id}/undo`, token, { method: 'POST' });
    console.log('Undo of an undo (expect 400):', undoUndo.status, undoUndo.body);
  }

  console.log('\n=== 5. PAST-DATED SERVICE + ANALYTICS ===');
  const analytics = await req('/services/analytics/overview', token);
  console.log('Analytics overview status:', analytics.status, 'members:', analytics.body?.members?.length, 'burnoutAlerts:', analytics.body?.burnoutAlerts?.length);
}

main().catch((e) => { console.error(e); process.exit(1); });
