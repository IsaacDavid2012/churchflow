const BASE = 'http://127.0.0.1:3099';
const WA_TOKEN = process.env.WA_INTERNAL_TOKEN || 'jarvis_internal_token_v2_994821a8c';

async function main() {
  console.log('=== PHASE 1E: WHATSAPP WEBHOOK SECURITY ===');
  // 1. No token
  const noTok = await fetch(`${BASE}/api/whatsapp/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ body: 'APPROVE' }),
  });
  console.log('Webhook NO token:', noTok.status);

  // 2. Wrong token
  const badTok = await fetch(`${BASE}/api/whatsapp/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer wrong_tok' },
    body: JSON.stringify({ body: 'APPROVE' }),
  });
  console.log('Webhook WRONG token:', badTok.status);

  // 3. Valid token, non-admin member (Member 1: +60121000000) trying APPROVE & CANCEL ROLE
  const memberApprove = await fetch(`${BASE}/api/whatsapp/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${WA_TOKEN}` },
    body: JSON.stringify({
      event: 'message_inbound',
      wa_message_id: `audit-wa-1-${Date.now()}`,
      chat_jid: '60121000000@c.us',
      phone: '60121000000',
      body: 'APPROVE',
      is_group: false,
    }),
  });
  console.log('Non-admin member sending APPROVE:', memberApprove.status, await memberApprove.json());

  const memberCancel = await fetch(`${BASE}/api/whatsapp/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${WA_TOKEN}` },
    body: JSON.stringify({
      event: 'message_inbound',
      wa_message_id: `audit-wa-2-${Date.now()}`,
      chat_jid: '60121000000@c.us',
      phone: '60121000000',
      body: 'CANCEL ROLE Drums',
      is_group: false,
    }),
  });
  console.log('Non-admin member sending CANCEL ROLE:', memberCancel.status, await memberCancel.json());

  // 4. Malformed date in AWAY command
  const badAway = await fetch(`${BASE}/api/whatsapp/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${WA_TOKEN}` },
    body: JSON.stringify({
      event: 'message_inbound',
      wa_message_id: `audit-wa-3-${Date.now()}`,
      chat_jid: '60121000000@c.us',
      phone: '0121000000',
      body: 'AWAY 9999-99-99',
      is_group: false,
    }),
  });
  console.log('Malformed date AWAY 9999-99-99 (012 prefix):', badAway.status, await badAway.json());

  console.log('\n=== PHASE 1F: TRANSPORT, HEADERS, CORS ===');
  const hRes = await fetch(`${BASE}/health`, { headers: { Origin: 'https://evil.example.com' } });
  console.log('Health headers:');
  for (const k of ['x-content-type-options', 'x-frame-options', 'referrer-policy', 'strict-transport-security', 'content-security-policy', 'access-control-allow-origin', 'x-powered-by']) {
    console.log(`  ${k}: ${hRes.headers.get(k)}`);
  }

  const goodCors = await fetch(`${BASE}/health`, { headers: { Origin: 'https://serve.creativeclicks.art' } });
  console.log('Allowed Origin CORS header:', goodCors.headers.get('access-control-allow-origin'));
}

main().catch((e) => { console.error(e); process.exit(1); });
