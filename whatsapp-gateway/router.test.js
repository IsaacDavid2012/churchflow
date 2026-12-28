const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  authenticateCaller,
  OutboundIdRegistry,
  parseAllowlist,
  routeInboundMessage,
} = require('./router');

function makeTempRegistryPath() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-router-test-'));
  return path.join(dir, 'outbound_registry.json');
}

test('authenticateCaller identifies servesync vs mailflare and rejects bad tokens', () => {
  const tokens = {
    servesync: 'servesync_token_min_32_characters_1234',
    mailflare: 'mailflare_token_min_32_characters_5678',
  };
  assert.equal(authenticateCaller(`Bearer ${tokens.servesync}`, tokens), 'servesync');
  assert.equal(authenticateCaller(`Bearer ${tokens.mailflare}`, tokens), 'mailflare');
  assert.equal(authenticateCaller('Bearer wrong_token', tokens), null);
  assert.equal(authenticateCaller(undefined, tokens), null);
});

test('OutboundIdRegistry persists across restarts and respects 14-day TTL', () => {
  const filePath = makeTempRegistryPath();
  const now = Date.now();
  const reg1 = new OutboundIdRegistry(filePath, 14 * 24 * 60 * 60 * 1000);
  reg1.record('msg_mail_1', 'mailflare', now);
  reg1.record('msg_sync_1', 'servesync', now);

  // Simulate process restart with a fresh instance
  const reg2 = new OutboundIdRegistry(filePath, 14 * 24 * 60 * 60 * 1000);
  assert.equal(reg2.getCaller('msg_mail_1', now + 1000), 'mailflare');
  assert.equal(reg2.getCaller('msg_sync_1', now + 1000), 'servesync');

  // Expired after 14 days
  const after15Days = now + 15 * 24 * 60 * 60 * 1000;
  assert.equal(reg2.getCaller('msg_mail_1', after15Days), null);
  assert.equal(fs.existsSync(filePath), true);
});

test('Router rules: quoted replies, /mail prefix, non-allowlisted drop, fromMe, self-id', () => {
  const filePath = makeTempRegistryPath();
  const registry = new OutboundIdRegistry(filePath);
  registry.record('out_mail_1', 'mailflare');
  registry.record('out_sync_1', 'servesync');
  const allowlist = parseAllowlist('60176001484');
  const knownLidPhones = { '8353845620953@lid': '60176001484' };

  // 1. Reply to Mailflare id from allowlisted number -> Mailflare
  const r1 = routeInboundMessage({
    id: 'in_1',
    senderJid: '60176001484@c.us',
    body: 'reply to mail alert',
    quotedMessageId: 'out_mail_1',
    allowlist,
    knownLidPhones,
    registry,
  });
  assert.equal(r1.action, 'route');
  assert.equal(r1.target, 'mailflare');

  // 2. Reply to ServeSync id -> ServeSync
  const r2 = routeInboundMessage({
    id: 'in_2',
    senderJid: '60123456789@c.us',
    body: 'yes',
    quotedMessageId: 'out_sync_1',
    allowlist,
    knownLidPhones,
    registry,
  });
  assert.equal(r2.action, 'route');
  assert.equal(r2.target, 'servesync');

  // 3. /mail from allowlisted @lid -> Mailflare with prefix stripped
  const r3 = routeInboundMessage({
    id: 'in_3',
    senderJid: '8353845620953@lid',
    body: '/MAIL check inbox',
    allowlist,
    knownLidPhones,
    registry,
  });
  assert.equal(r3.action, 'route');
  assert.equal(r3.target, 'mailflare');
  assert.equal(r3.body, 'check inbox');

  // 4. /mail from anyone else -> ServeSync with prefix kept
  const r4 = routeInboundMessage({
    id: 'in_4',
    senderJid: '60123456789@c.us',
    body: '/mail check inbox',
    allowlist,
    knownLidPhones,
    registry,
  });
  assert.equal(r4.action, 'route');
  assert.equal(r4.target, 'servesync');
  assert.equal(r4.body, '/mail check inbox');

  // 5. Non-allowlisted sender replying to Mailflare id -> dropped
  const r5 = routeInboundMessage({
    id: 'in_5',
    senderJid: '60123456789@c.us',
    body: 'trying to reply to mailflare',
    quotedMessageId: 'out_mail_1',
    allowlist,
    knownLidPhones,
    registry,
  });
  assert.equal(r5.action, 'drop');

  // 6. fromMe ignored
  const r6 = routeInboundMessage({
    id: 'in_6',
    fromMe: true,
    senderJid: '60176001484@c.us',
    body: 'echo',
    allowlist,
    knownLidPhones,
    registry,
  });
  assert.equal(r6.action, 'ignore');

  // 7. Self outbound id in registry ignored even after restart
  const reloaded = new OutboundIdRegistry(filePath);
  const r7 = routeInboundMessage({
    id: 'out_mail_1',
    senderJid: '60176001484@c.us',
    body: '*[Mailflare]* alert',
    allowlist,
    knownLidPhones,
    registry: reloaded,
  });
  assert.equal(r7.action, 'ignore');
  assert.equal(r7.reason, 'self_outbound_id');
});
