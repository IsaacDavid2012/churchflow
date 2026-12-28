/**
 * ServeSync WhatsApp Automation Gateway
 * Handles automated WhatsApp messaging, notifications, roster nudges, and broadcast run-sheets.
 * Built for ServeSync / ChurchFlow with support for multi-app outbound dispatch.
 */

const express = require('express');
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const dns = require('dns');
const crypto = require('crypto');
const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcodeTerminal = require('qrcode-terminal');
const QRCode = require('qrcode');
const { startReminderScheduler } = require('./reminder_scheduler');
const {
  authenticateCaller,
  OutboundIdRegistry,
  parseAllowlist,
  routeInboundMessage,
} = require('./router');

dns.setDefaultResultOrder('ipv4first');

// Configuration
const PORT = parseInt(process.env.PORT || process.env.WA_GATEWAY_PORT || '8001', 10);
const LEGACY_INTERNAL_TOKEN =
  process.env.WA_INTERNAL_TOKEN && process.env.WA_INTERNAL_TOKEN.trim().length >= 32
    ? process.env.WA_INTERNAL_TOKEN.trim()
    : process.env.NODE_ENV === 'test'
    ? 'test_only_wa_internal_token_min_32_chars_2026'
    : null;
const WA_TOKEN_SERVESYNC =
  process.env.WA_TOKEN_SERVESYNC && process.env.WA_TOKEN_SERVESYNC.trim().length >= 32
    ? process.env.WA_TOKEN_SERVESYNC.trim()
    : LEGACY_INTERNAL_TOKEN;
const WA_TOKEN_MAILFLARE =
  process.env.WA_TOKEN_MAILFLARE && process.env.WA_TOKEN_MAILFLARE.trim().length >= 32
    ? process.env.WA_TOKEN_MAILFLARE.trim()
    : null;
const INTERNAL_TOKEN = WA_TOKEN_SERVESYNC || WA_TOKEN_MAILFLARE;
if (!INTERNAL_TOKEN) {
  console.error('[FATAL] At least one of WA_INTERNAL_TOKEN, WA_TOKEN_SERVESYNC, or WA_TOKEN_MAILFLARE (>= 32 chars) is required.');
  process.exit(1);
}
const SESSION_DATA_PATH = process.env.SESSION_DATA_PATH || path.join(__dirname, 'data', 'wwebjs_auth');
const CLIENT_ID = process.env.CLIENT_ID || 'isaac_ai_session';
const outboundRegistry = new OutboundIdRegistry(path.join(SESSION_DATA_PATH, 'outbound_registry.json'));
const MAILFLARE_ALLOWLIST = parseAllowlist(process.env.WA_MAILFLARE_ALLOWED_NUMBERS);
const WA_MAILFLARE_WEBHOOK_URL = (process.env.WA_MAILFLARE_WEBHOOK_URL || '').trim();
const WA_INBOUND_TOKEN_MAILFLARE = (process.env.WA_INBOUND_TOKEN_MAILFLARE || '').trim();
const SERVESYNC_WEBHOOK_URLS = (
  process.env.SERVESYNC_WEBHOOK_URL ||
  'http://127.0.0.1:3030/api/whatsapp/webhook,http://127.0.0.1:3000/api/whatsapp/webhook'
)
  .split(',')
  .map((u) => u.trim())
  .filter(Boolean);

/**
 * Forward inbound/outbound WhatsApp events to a target backend webhook
 */
function postWebhookUrl(urlStr, payload, bearerToken = INTERNAL_TOKEN) {
  return new Promise((resolve) => {
    try {
      const parsedUrl = new URL(urlStr);
      const data = JSON.stringify(payload);
      const lib = parsedUrl.protocol === 'https:' ? https : http;
      const req = lib.request(
        {
          hostname: parsedUrl.hostname,
          port: parsedUrl.port || (parsedUrl.protocol === 'https:' ? 443 : 80),
          path: parsedUrl.pathname + parsedUrl.search,
          method: 'POST',
          timeout: 6000,
          headers: {
            Authorization: `Bearer ${bearerToken}`,
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(data),
          },
        },
        (res) => {
          let body = '';
          res.on('data', (chunk) => (body += chunk));
          res.on('end', () => {
            if (res.statusCode >= 200 && res.statusCode < 300) {
              try {
                resolve({ ok: true, data: JSON.parse(body || '{}') });
              } catch (_) {
                resolve({ ok: true, data: {} });
              }
            } else {
              resolve({ ok: false, status: res.statusCode });
            }
          });
        }
      );
      req.on('timeout', () => {
        req.destroy();
        resolve({ ok: false, error: 'timeout' });
      });
      req.on('error', (err) => resolve({ ok: false, error: err.message }));
      req.write(data);
      req.end();
    } catch (err) {
      resolve({ ok: false, error: err.message });
    }
  });
}

async function notifyServeSyncWebhook(payload) {
  for (const url of SERVESYNC_WEBHOOK_URLS) {
    const res = await postWebhookUrl(url, payload, INTERNAL_TOKEN);
    if (res.ok) {
      return res.data;
    }
  }
  return null;
}

async function notifyMailflareWebhook(payload) {
  if (!WA_MAILFLARE_WEBHOOK_URL || !WA_INBOUND_TOKEN_MAILFLARE) {
    console.warn('[Router] Mailflare webhook URL or token not configured; dropping message', payload.id);
    return null;
  }
  const res = await postWebhookUrl(WA_MAILFLARE_WEBHOOK_URL, payload, WA_INBOUND_TOKEN_MAILFLARE);
  if (!res.ok) {
    console.warn(`[Router] Mailflare webhook failed (${res.status || res.error}) for ${payload.id}`);
    return null;
  }
  return res.data;
}

// Chrome executable discovery: Always prefer native Google Chrome over Snap Chromium
function resolveChromePath() {
  if (process.env.PUPPETEER_EXECUTABLE_PATH && fs.existsSync(process.env.PUPPETEER_EXECUTABLE_PATH)) {
    return process.env.PUPPETEER_EXECUTABLE_PATH;
  }
  const candidates = [
    '/usr/bin/google-chrome-stable',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      return p;
    }
  }
  return undefined;
}

const chromePath = resolveChromePath();
console.log(`[WhatsApp Gateway] Using Chrome executable: ${chromePath || 'Puppeteer bundled'}`);

const app = express();
app.use(express.json());

let isReady = false;
let latestQrRaw = null;
let latestQrDataUrl = null;

// Initialize WhatsApp Web Client with persistent LocalAuth
const client = new Client({
  userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36',
  authStrategy: new LocalAuth({
    dataPath: SESSION_DATA_PATH,
    clientId: CLIENT_ID,
  }),
  puppeteer: {
    executablePath: chromePath,
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-accelerated-2d-canvas',
      '--no-first-run',
      '--no-zygote',
      '--disable-gpu',
    ],
  },
});

client.on('qr', async (qr) => {
  latestQrRaw = qr;
  isReady = false;
  try {
    latestQrDataUrl = await QRCode.toDataURL(qr, { scale: 8, margin: 2 });
  } catch (err) {
    console.error('Error creating QR data URL:', err);
  }

  console.log('\n======================================================');
  console.log('📲 Scan this QR code in WhatsApp to link ServeSync:');
  console.log('======================================================\n');
  qrcodeTerminal.generate(qr, { small: true });
});

client.on('authenticated', () => {
  console.log('🔐 [WhatsApp Gateway] Authentication successful!');
  latestQrRaw = null;
  latestQrDataUrl = null;
});

client.on('auth_failure', (msg) => {
  console.error('❌ [WhatsApp Gateway] Authentication failed:', msg);
  isReady = false;
});

client.on('ready', () => {
  isReady = true;
  latestQrRaw = null;
  latestQrDataUrl = null;
  const user = client.info ? client.info.wid?._serialized : 'Connected';
  console.log(`✅ [WhatsApp Gateway] Ready and connected as ${user}!`);
  startReminderScheduler(client);
});

client.on('disconnected', (reason) => {
  isReady = false;
  console.warn('⚠️ [WhatsApp Gateway] WhatsApp disconnected:', reason);
});

// Middleware: Authenticate internal requests (constant-time comparison, per-caller tagging)
function verifyToken(req, res, next) {
  const caller = authenticateCaller(req.headers.authorization, {
    servesync: WA_TOKEN_SERVESYNC,
    mailflare: WA_TOKEN_MAILFLARE,
    legacyInternal: LEGACY_INTERNAL_TOKEN,
  });
  if (!caller) {
    return res.status(403).json({ error: 'Unauthorized bearer token' });
  }
  req.waCaller = caller;
  next();
}

// Known WhatsApp LID -> Phone mappings (populated dynamically via getContactLidAndPhone & outbound sends)
const KNOWN_LID_PHONES = {
  '8353845620953@lid': '60176001484',
  '8353845620953': '60176001484',
  '106464219791432@lid': '60362054391',
  '199746060853481@lid': '60123091484',
  '135948650164227@lid': '60163151671',
};

// Track messages dispatched via POST /send so client.on('message_create') doesn't duplicate them
const recentApiOutboundBodies = new Set();

// Helper to resolve contact phone & display name from a message or JID (including @lid JIDs)
async function extractContactInfo(msg, targetJid) {
  let phone = '';
  let contactName = msg?._data?.notifyName || '';
  const rawJid = String(targetJid || msg?.from || '').trim();
  const jid = rawJid.toLowerCase();

  if (KNOWN_LID_PHONES[jid]) {
    phone = KNOWN_LID_PHONES[jid];
  } else if (jid && !jid.endsWith('@g.us') && !jid.endsWith('@lid')) {
    phone = jid.split('@')[0].replace(/\D/g, '');
  }

  // Use WhatsApp Web's built-in getContactLidAndPhone to resolve any @lid to its real phone number (pn)
  if (!phone && jid.endsWith('@lid') && isReady) {
    try {
      const lidPnList = await client.getContactLidAndPhone([rawJid]);
      if (Array.isArray(lidPnList) && lidPnList[0] && lidPnList[0].pn) {
        const resolvedPn = String(lidPnList[0].pn).split('@')[0].replace(/\D/g, '');
        if (resolvedPn) {
          phone = resolvedPn;
          KNOWN_LID_PHONES[jid] = resolvedPn;
        }
      }
    } catch (_) {}
  }

  try {
    const contact = msg ? await msg.getContact() : null;
    if (contact) {
      if (!phone && contact.number) {
        const clean = String(contact.number).replace(/\D/g, '');
        const lidUser = jid.split('@')[0];
        if (clean && clean !== lidUser) {
          phone = clean;
          if (jid.endsWith('@lid')) {
            KNOWN_LID_PHONES[jid] = clean;
          }
        }
      }
      contactName = contact.name || contact.pushname || contact.shortName || contactName;
    }
  } catch (_) {}

  return { phone, contactName };
}

// Inbound message routing:
// Deterministic router for Mailflare and ServeSync on one WhatsApp number.
client.on('message', async (msg) => {
  try {
    if (!msg || msg.fromMe) return;
    const sender = msg.from || '';
    if (!sender || sender === 'status@broadcast') return;

    const msgId = msg.id ? msg.id._serialized : null;
    if (msgId && outboundRegistry.has(msgId)) return;

    const body = msg.body ? msg.body.trim() : '';
    if (!body) return;

    const isGroup = sender.endsWith('@g.us');
    const { phone, contactName } = await extractContactInfo(msg, sender);

    let quotedMsgId = null;
    let quotedBody = null;
    if (msg.hasQuotedMsg) {
      try {
        const quoted = await msg.getQuotedMessage();
        if (quoted) {
          quotedMsgId = quoted.id ? quoted.id._serialized : null;
          quotedBody = quoted.body || null;
        }
      } catch (_) {}
    }

    const routeRes = routeInboundMessage({
      id: msgId,
      fromMe: Boolean(msg.fromMe),
      chatId: sender,
      senderJid: sender,
      phone,
      body,
      quotedMessageId: quotedMsgId,
      knownLidPhones: KNOWN_LID_PHONES,
      allowlist: MAILFLARE_ALLOWLIST,
      registry: outboundRegistry,
    });

    if (routeRes.action === 'ignore') {
      return;
    }

    if (routeRes.action === 'drop') {
      console.warn(`[Router] Dropped message ${msgId || 'unknown'} (${routeRes.reason}) from ${routeRes.senderDigits || sender}`);
      return;
    }

    const routedTo = routeRes.target;
    const preview = routeRes.isAllowlisted ? routeRes.body : routeRes.body.slice(0, 50);
    console.log(`[Router] msg=${msgId || 'unknown'} routed_to=${routedTo} reason=${routeRes.reason} body="${preview}"`);

    const fromLid = sender.toLowerCase().endsWith('@lid') ? sender : null;
    const tsMs = msg.timestamp ? msg.timestamp * 1000 : Date.now();
    const payload = {
      id: msgId,
      from: routeRes.senderDigits,
      from_lid: fromLid,
      name: contactName,
      body: routeRes.body,
      timestamp: tsMs,
      chat_id: sender,
      is_group: isGroup,
      quoted_message_id: quotedMsgId,
      routed_to: routedTo,
      // ServeSync backward-compatible fields
      event: 'message_inbound',
      wa_message_id: msgId,
      chat_jid: sender,
      phone: routeRes.senderDigits || phone,
      contact_name: contactName,
      quoted_msg_id: quotedMsgId,
      quoted_body: quotedBody,
    };

    const webhookRes =
      routedTo === 'mailflare'
        ? await notifyMailflareWebhook(payload)
        : await notifyServeSyncWebhook(payload);

    const singleReply = webhookRes && (webhookRes.autoReply || webhookRes.reply);
    if (webhookRes && (singleReply || (Array.isArray(webhookRes.autoReplies) && webhookRes.autoReplies.length > 0))) {
      try {
        await msg.react(
          webhookRes.rsvpStatus === 'confirmed'
            ? '✅'
            : webhookRes.rsvpStatus === 'declined'
            ? '🙏'
            : webhookRes.isCommandCenter
            ? '🕊️'
            : '🤖'
        );
      } catch (_) {}

      const repliesToSend =
        Array.isArray(webhookRes.autoReplies) && webhookRes.autoReplies.length > 0
          ? webhookRes.autoReplies.filter(Boolean)
          : [singleReply].filter(Boolean);

      for (let i = 0; i < repliesToSend.length; i++) {
        const replyText = repliesToSend[i];
        const bodyKey = String(replyText).trim().slice(0, 120);
        recentApiOutboundBodies.add(bodyKey);
        setTimeout(() => recentApiOutboundBodies.delete(bodyKey), 15000);

        const sentReply = i === 0 ? await msg.reply(replyText) : await client.sendMessage(sender, replyText);
        const sentReplyId = sentReply && sentReply.id ? sentReply.id._serialized : null;
        if (sentReplyId) {
          outboundRegistry.record(sentReplyId, routedTo);
        }
        console.log(`💬 [${routedTo} Auto-Reply ${i + 1}/${repliesToSend.length}] to ${sender}: "${replyText.slice(0, 50)}..."`);

        if (routedTo === 'servesync' && sentReplyId) {
          notifyServeSyncWebhook({
            event: 'message_outbound',
            wa_message_id: sentReplyId,
            chat_jid: sender,
            phone: routeRes.senderDigits || phone,
            contact_name: contactName,
            body: replyText,
            message_type: webhookRes.isCommandCenter ? 'command_center' : 'rsvp_reply',
            service_id: webhookRes.serviceId || null,
            musician_id: webhookRes.musicianId || null,
            timestamp: Date.now(),
          }).catch(() => {});
        }

        if (repliesToSend.length > 1 && i < repliesToSend.length - 1) {
          await new Promise((r) => setTimeout(r, 600));
        }
      }
      return;
    }

    console.log(`📥 [${routedTo} Inbox] Stored message from ${contactName || routeRes.senderDigits || sender}: "${routeRes.body.slice(0, 50)}"`);
  } catch (err) {
    console.error('Inbound message processing error:', err.message);
  }
});

// Sync outbound messages sent directly from Isaac's phone / WhatsApp Web into ServeSync Inbox
// (Skips messages already sent and logged via ServeSync API POST /send)
client.on('message_create', async (msg) => {
  try {
    if (!msg || !msg.fromMe) return;
    const targetJid = msg.to || '';
    if (!targetJid || targetJid === 'status@broadcast') return;
    const body = msg.body ? msg.body.trim() : '';
    if (!body) return;

    // Skip if this message was just sent by ServeSync's own POST /send endpoint
    const bodyKey = body.slice(0, 120);
    if (recentApiOutboundBodies.has(bodyKey)) {
      return;
    }

    const { phone, contactName } = await extractContactInfo(msg, targetJid);

    notifyServeSyncWebhook({
      event: 'message_outbound_sync',
      wa_message_id: msg.id ? msg.id._serialized : null,
      chat_jid: targetJid,
      phone,
      contact_name: contactName,
      body,
      is_group: targetJid.endsWith('@g.us'),
      timestamp: msg.timestamp ? msg.timestamp * 1000 : Date.now(),
    }).catch(() => {});
  } catch (_) {}
});

// Health check endpoint (Queried by ServeSync /api/services/whatsapp/status)
app.get('/health', (req, res) => {
  res.json({
    status: isReady ? 'ok' : 'disconnected',
    service: 'servesync-wa-gateway',
    ready: isReady,
    has_qr: Boolean(latestQrRaw),
    account: client.info ? client.info.wid?._serialized : null,
    pushname: client.info ? client.info.pushname : null,
  });
});

// Request a phone-number pairing code (for "Link with phone number instead")
app.post('/pair-code', verifyToken, async (req, res) => {
  try {
    if (isReady) {
      return res.status(409).json({ error: 'Client is already linked and ready' });
    }
    const digits = String(req.body?.phone || '').replace(/\D/g, '');
    if (digits.length < 8 || digits.length > 15) {
      return res.status(400).json({ error: 'Valid international phone number required (digits only, e.g. 60123456789)' });
    }
    const code = await client.requestPairingCode(digits);
    return res.json({ ok: true, phone: digits, code });
  } catch (err) {
    console.error('[WA Gateway] Pairing code error:', err.message);
    return res.status(500).json({ error: 'Failed to request pairing code: ' + err.message });
  }
});

// Web page & API to scan or check QR (protected by internal gateway token)
app.get(['/', '/qr'], verifyToken, (req, res) => {
  if (req.headers.accept && req.headers.accept.includes('application/json') && !req.query.html) {
    return res.json({
      ready: isReady,
      account: client.info ? client.info.wid?._serialized : null,
      qr_raw: latestQrRaw,
      qr_image: latestQrDataUrl,
    });
  }

  if (isReady) {
    const user = client.info ? client.info.wid?._serialized : 'Connected';
    return res.send(`
      <!DOCTYPE html>
      <html>
      <head>
        <title>ServeSync WhatsApp Gateway</title>
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <style>
          body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; background: #0f172a; color: #f8fafc; text-align: center; }
          .card { background: #1e293b; padding: 2.5rem; border-radius: 1.5rem; box-shadow: 0 20px 25px -5px rgba(0,0,0,0.5); max-width: 420px; width: 90%; }
          .badge { display: inline-block; padding: 0.5rem 1rem; border-radius: 9999px; background: #059669; color: white; font-weight: bold; margin-bottom: 1rem; }
        </style>
      </head>
      <body>
        <div class="card">
          <div class="badge">CONNECTED</div>
          <h2>ServeSync WhatsApp Gateway</h2>
          <p>WhatsApp Web is active and authenticated.</p>
          <p style="color: #94a3b8; font-family: monospace;">Account: ${user}</p>
        </div>
      </body>
      </html>
    `);
  }

  if (!latestQrDataUrl) {
    return res.send(`
      <!DOCTYPE html>
      <html>
      <head>
        <title>ServeSync WhatsApp Gateway - Initializing</title>
        <meta http-equiv="refresh" content="3">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <style>
          body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; background: #0f172a; color: #f8fafc; text-align: center; }
          .card { background: #1e293b; padding: 2.5rem; border-radius: 1.5rem; max-width: 420px; width: 90%; }
        </style>
      </head>
      <body>
        <div class="card">
          <h2>Initializing WhatsApp Client...</h2>
          <p style="color: #94a3b8;">Generating QR code. This page will auto-refresh in 3 seconds.</p>
        </div>
      </body>
      </html>
    `);
  }

  res.send(`
    <!DOCTYPE html>
    <html>
    <head>
      <title>ServeSync WhatsApp Gateway - Scan QR</title>
      <meta http-equiv="refresh" content="10">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <style>
        body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; background: #0f172a; color: #f8fafc; text-align: center; }
        .card { background: #1e293b; padding: 2.5rem; border-radius: 1.5rem; box-shadow: 0 20px 25px -5px rgba(0,0,0,0.5); max-width: 440px; width: 90%; }
        img { border-radius: 1rem; border: 4px solid #334155; margin: 1.5rem 0; width: 280px; height: 280px; }
        .info { color: #94a3b8; font-size: 0.9rem; line-height: 1.4; }
      </style>
    </head>
    <body>
      <div class="card">
        <h2>Link WhatsApp to ServeSync</h2>
        <p class="info">Open WhatsApp on your phone &rarr; <b>Linked Devices</b> &rarr; <b>Link a device</b> and scan the code below:</p>
        <img src="${latestQrDataUrl}" alt="WhatsApp QR Code" />
        <p class="info">This page auto-refreshes every 10 seconds.</p>
      </div>
    </body>
    </html>
  `);
});

// Outbound Rate-Limited Queue (sequential sending with delay+jitter, max 25/min, retry backoff, dedupe)
const SEND_QUEUE = [];
const RECENT_DEDUPE_KEYS = new Map();
const SENT_TIMESTAMPS = [];
const MAX_MSGS_PER_MINUTE = parseInt(process.env.WA_MAX_MSGS_PER_MIN || '25', 10);
let isQueueProcessing = false;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function processSendQueue() {
  if (isQueueProcessing) return;
  isQueueProcessing = true;
  try {
    while (SEND_QUEUE.length > 0) {
      const job = SEND_QUEUE.shift();
      // Enforce per-minute rate limit
      const now = Date.now();
      while (SENT_TIMESTAMPS.length > 0 && now - SENT_TIMESTAMPS[0] > 60000) {
        SENT_TIMESTAMPS.shift();
      }
      if (SENT_TIMESTAMPS.length >= MAX_MSGS_PER_MINUTE) {
        const waitMs = 60000 - (now - SENT_TIMESTAMPS[0]) + 250;
        await sleep(waitMs);
      }

      let lastErr = null;
      let sent = null;
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          sent = await client.sendMessage(job.targetJid, job.text);
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          await sleep(500 * Math.pow(2, attempt - 1));
        }
      }

      SENT_TIMESTAMPS.push(Date.now());
      if (lastErr) {
        job.reject(lastErr);
      } else {
        job.resolve(sent);
      }

      // Pacing delay + jitter (800ms - 1200ms) between messages
      if (SEND_QUEUE.length > 0) {
        await sleep(800 + Math.floor(Math.random() * 400));
      }
    }
  } finally {
    isQueueProcessing = false;
  }
}

function enqueueSend(targetJid, text, dedupeKey = null) {
  if (dedupeKey && RECENT_DEDUPE_KEYS.has(dedupeKey)) {
    return Promise.resolve({ deduped: true, id: null });
  }
  if (dedupeKey) {
    RECENT_DEDUPE_KEYS.set(dedupeKey, Date.now());
    setTimeout(() => RECENT_DEDUPE_KEYS.delete(dedupeKey), 60000);
  }
  return new Promise((resolve, reject) => {
    SEND_QUEUE.push({ targetJid, text, resolve, reject });
    processSendQueue();
  });
}

// Outbound Dispatch API (Called by ServeSync /backend/src/services/whatsappService.js)
app.post('/send', verifyToken, async (req, res) => {
  const { text, to, dedupe_key = null } = req.body;
  if (!text) {
    return res.status(400).json({ error: "Missing 'text' in payload" });
  }
  if (!to) {
    return res.status(400).json({ error: "Missing 'to' recipient JID or phone number in payload" });
  }

  // Format phone number into WhatsApp JID if not already formatted
  let targetJid = String(to).trim();
  if (!targetJid.includes('@')) {
    const digits = targetJid.replace(/\D/g, '');
    targetJid = `${digits}@c.us`;
  }

  if (!isReady) {
    console.warn(`[Offline/Unconnected Send] Target ${targetJid}: "${text.slice(0, 50)}..."`);
    return res.status(503).json({ success: false, status: 'disconnected', error: 'WhatsApp client is not connected' });
  }

  try {
    const bodyKey = String(text).trim().slice(0, 120);
    recentApiOutboundBodies.add(bodyKey);
    setTimeout(() => recentApiOutboundBodies.delete(bodyKey), 15000);

    // Pre-cache LID <-> Phone mapping for this recipient if possible
    if (targetJid.endsWith('@c.us')) {
      const digits = targetJid.split('@')[0].replace(/\D/g, '');
      client.getContactLidAndPhone([targetJid]).then((resList) => {
        if (Array.isArray(resList) && resList[0]?.lid && digits) {
          KNOWN_LID_PHONES[String(resList[0].lid).toLowerCase()] = digits;
        }
      }).catch(() => {});
    }

    const sent = await enqueueSend(targetJid, text, dedupe_key);
    const msgId = sent && sent.id ? sent.id._serialized : null;
    const caller = req.waCaller || 'servesync';
    if (msgId) {
      outboundRegistry.record(msgId, caller);
    }
    if (sent && sent.to && sent.to.endsWith('@lid') && targetJid.endsWith('@c.us')) {
      KNOWN_LID_PHONES[String(sent.to).toLowerCase()] = targetJid.split('@')[0].replace(/\D/g, '');
    }
    console.log(`📤 [${caller} Outbound] Sent to ${targetJid} (ID: ${msgId}): "${text.slice(0, 50)}..."`);
    res.json({ success: true, status: 'ok', sent_to: targetJid, message_id: msgId, caller });
  } catch (err) {
    console.error('⚠️ [Outbound Error]:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

// List WhatsApp Groups (Used by ChurchFlow for Ministry & Church Team groups)
app.get('/groups', verifyToken, async (req, res) => {
  if (!isReady) {
    return res.status(503).json({ error: 'WhatsApp client is not connected' });
  }

  try {
    const chats = await client.getChats();
    const groups = (chats || [])
      .filter((c) => c && c.isGroup)
      .map((g) => ({
        id: g.id?._serialized || g.id,
        name: g.name || 'Unnamed Group',
        unreadCount: g.unreadCount || 0,
      }));
    res.json(groups);
  } catch (err) {
    console.error('⚠️ Failed to fetch groups:', err);
    res.status(500).json({ error: String(err.message || err) });
  }
});

// List All Recent WhatsApp Chats (1-on-1 & Groups) for Isaac's In-App WhatsApp Hub
app.get('/chats', verifyToken, async (req, res) => {
  if (!isReady) {
    return res.status(503).json({ error: 'WhatsApp client is not connected' });
  }

  try {
    // Use resilient Store.Chat evaluation so malformed newsletter/community models never throw "r: r"
    const rawChats = await client.pupPage.evaluate(() => {
      try {
        const models = window.Store && window.Store.Chat ? window.Store.Chat.getModelsArray() : [];
        return models.slice(0, 100).map((c) => {
          const jid = c.id ? c.id._serialized : '';
          const lastMsg = c.msgs && c.msgs.getModelsArray().length > 0
            ? c.msgs.getModelsArray()[c.msgs.getModelsArray().length - 1]
            : null;
          return {
            jid,
            name: c.name || c.formattedTitle || jid,
            isGroup: Boolean(c.isGroup || jid.endsWith('@g.us')),
            unreadCount: c.unreadCount || 0,
            timestamp: c.t ? c.t * 1000 : null,
            lastMessage: lastMsg
              ? {
                  id: lastMsg.id ? lastMsg.id._serialized : null,
                  body: lastMsg.body || '',
                  fromMe: Boolean(lastMsg.id && lastMsg.id.fromMe),
                  timestamp: lastMsg.t ? lastMsg.t * 1000 : null,
                }
              : null,
          };
        });
      } catch (_) {
        return [];
      }
    });

    const formatted = (rawChats || [])
      .filter((c) => c && c.jid && c.jid !== 'status@broadcast')
      .map((c) => {
        const jidLower = c.jid.toLowerCase();
        const phone = KNOWN_LID_PHONES[jidLower]
          || (!c.isGroup && !jidLower.endsWith('@lid') ? c.jid.split('@')[0].replace(/\D/g, '') : '');
        return {
          ...c,
          phone,
        };
      });
    res.json({ chats: formatted });
  } catch (err) {
    res.json({ chats: [] });
  }
});

// Fetch Live Message History for a Specific Chat JID
app.get('/chats/:jid/messages', verifyToken, async (req, res) => {
  if (!isReady) {
    return res.status(503).json({ error: 'WhatsApp client is not connected' });
  }

  try {
    const rawJid = decodeURIComponent(req.params.jid || '');
    const limit = Math.min(parseInt(req.query.limit || '50', 10), 200);
    const targetJid = rawJid.includes('@') ? rawJid : `${rawJid.replace(/\D/g, '')}@c.us`;

    const chat = await client.getChatById(targetJid);
    if (!chat) {
      return res.json({ jid: targetJid, messages: [] });
    }

    const messages = await chat.fetchMessages({ limit });
    const formatted = (messages || []).map((m) => ({
      wa_message_id: m.id?._serialized || null,
      chat_jid: targetJid,
      direction: m.fromMe ? 'outbound' : 'inbound',
      body: m.body || '',
      timestamp: m.timestamp ? m.timestamp * 1000 : Date.now(),
      ack: m.ack,
    }));

    res.json({
      jid: targetJid,
      name: chat.name || targetJid,
      isGroup: Boolean(chat.isGroup),
      messages: formatted,
    });
  } catch (err) {
    // If chat doesn't exist yet on WhatsApp, return empty list cleanly
    res.json({ jid: req.params.jid, messages: [], note: err.message });
  }
});

// Mark a Chat as Seen/Read
app.post('/chats/:jid/read', verifyToken, async (req, res) => {
  if (!isReady) {
    return res.status(503).json({ error: 'WhatsApp client is not connected' });
  }
  try {
    const rawJid = decodeURIComponent(req.params.jid || '');
    const targetJid = rawJid.includes('@') ? rawJid : `${rawJid.replace(/\D/g, '')}@c.us`;
    const chat = await client.getChatById(targetJid);
    if (chat && typeof chat.sendSeen === 'function') {
      await chat.sendSeen();
    }
    res.json({ success: true });
  } catch (err) {
    res.json({ success: false, error: err.message });
  }
});

// Antigravity Session Endpoints (Disabled in WhatsApp Gateway; handled by Matrix service)
app.get('/agy/session', verifyToken, (req, res) => {
  res.json({
    status: 'disabled',
    message: 'Antigravity (agy) is disabled in WhatsApp Gateway',
  });
});

app.post('/agy/reset', verifyToken, (req, res) => {
  res.json({
    status: 'disabled',
    message: 'Antigravity (agy) is disabled in WhatsApp Gateway',
  });
});

// Start HTTP server on 0.0.0.0
app.listen(PORT, '0.0.0.0', () => {
  console.log(`🚀 ServeSync WhatsApp Gateway listening on http://0.0.0.0:${PORT}`);
});

// External reminder scheduler requires explicit opt-in (admin approval policy)
if (process.env.ENABLE_EXTERNAL_REMINDER_SCHEDULER === 'true') {
  startReminderScheduler(client);
} else {
  console.log('[Reminder Scheduler] Disabled by default (set ENABLE_EXTERNAL_REMINDER_SCHEDULER=true to enable).');
}

// Initialize client
if (process.env.NODE_ENV !== 'test') {
  client.initialize().catch((err) => console.error('Client Init Error:', err));
}

// Graceful shutdown
async function gracefulShutdown(signal) {
  console.log(`[WhatsApp Gateway] Received ${signal}, shutting down...`);
  try {
    await client.destroy();
  } catch (_) {}
  process.exit(0);
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

module.exports = { app, client };
