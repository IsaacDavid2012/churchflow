const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const FOURTEEN_DAYS_MS = 14 * 24 * 60 * 60 * 1000;

function normalizeDigits(raw) {
  return String(raw || '').replace(/\D/g, '');
}

function parseAllowlist(envVal) {
  const raw = envVal !== undefined ? String(envVal) : '60176001484';
  return new Set(
    raw
      .split(',')
      .map((s) => normalizeDigits(s))
      .filter(Boolean)
  );
}

function constantTimeTokenMatch(authHeader, expectedToken) {
  if (!authHeader || !authHeader.startsWith('Bearer ') || !expectedToken) {
    return false;
  }
  const provided = Buffer.from(authHeader.slice(7), 'utf8');
  const expected = Buffer.from(String(expectedToken), 'utf8');
  if (provided.length !== expected.length) {
    crypto.timingSafeEqual(provided, provided);
    return false;
  }
  return crypto.timingSafeEqual(provided, expected);
}

/**
 * Identify caller ("servesync" | "mailflare") from Authorization Bearer header.
 */
function authenticateCaller(authHeader, tokens = {}) {
  const candidates = [
    ['mailflare', tokens.mailflare],
    ['servesync', tokens.servesync],
    ['servesync', tokens.legacyInternal],
  ];
  for (const [caller, token] of candidates) {
    if (token && constantTimeTokenMatch(authHeader, token)) {
      return caller;
    }
  }
  return null;
}

/**
 * Persistent 14-day TTL registry mapping outbound WhatsApp message_id -> caller.
 */
class OutboundIdRegistry {
  constructor(filePath, ttlMs = FOURTEEN_DAYS_MS) {
    this.filePath = filePath;
    this.ttlMs = ttlMs;
    this.entries = new Map();
    this.load();
  }

  load() {
    try {
      if (!fs.existsSync(this.filePath)) return;
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw || '{}');
      const now = Date.now();
      for (const [id, rec] of Object.entries(parsed)) {
        if (rec && rec.caller && typeof rec.expiresAt === 'number' && rec.expiresAt > now) {
          this.entries.set(id, rec);
        }
      }
    } catch (err) {
      console.warn('[OutboundRegistry] Failed to load:', err.message);
    }
  }

  prune(now = Date.now()) {
    let changed = false;
    for (const [id, rec] of this.entries.entries()) {
      if (!rec || rec.expiresAt <= now) {
        this.entries.delete(id);
        changed = true;
      }
    }
    return changed;
  }

  save() {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const obj = {};
      for (const [id, rec] of this.entries.entries()) {
        obj[id] = rec;
      }
      const tmp = `${this.filePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(obj), 'utf8');
      fs.renameSync(tmp, this.filePath);
    } catch (err) {
      console.warn('[OutboundRegistry] Failed to save:', err.message);
    }
  }

  record(messageId, caller, now = Date.now()) {
    if (!messageId || !caller) return;
    this.prune(now);
    this.entries.set(String(messageId), {
      caller: String(caller),
      createdAt: now,
      expiresAt: now + this.ttlMs,
    });
    this.save();
  }

  getCaller(messageId, now = Date.now()) {
    if (!messageId) return null;
    const rec = this.entries.get(String(messageId));
    if (!rec) return null;
    if (rec.expiresAt <= now) {
      this.entries.delete(String(messageId));
      this.save();
      return null;
    }
    return rec.caller;
  }

  has(messageId, now = Date.now()) {
    return this.getCaller(messageId, now) !== null;
  }
}

/**
 * Resolve sender digits from raw JID / resolved phone / KNOWN_LID_PHONES.
 */
function resolveSenderDigits(senderJid, resolvedPhone, knownLidPhones = {}) {
  const cleanPhone = normalizeDigits(resolvedPhone);
  if (cleanPhone) return cleanPhone;
  const jidLower = String(senderJid || '').trim().toLowerCase();
  if (knownLidPhones[jidLower]) {
    return normalizeDigits(knownLidPhones[jidLower]);
  }
  if (jidLower && !jidLower.endsWith('@g.us') && !jidLower.endsWith('@lid')) {
    return normalizeDigits(jidLower.split('@')[0]);
  }
  return '';
}

/**
 * Deterministic inbound message router.
 * Returns { action: 'ignore' | 'drop' | 'route', target?: 'mailflare' | 'servesync', body?: string, reason: string }
 */
function routeInboundMessage({
  id,
  fromMe = false,
  chatId = '',
  senderJid = '',
  phone = '',
  body = '',
  quotedMessageId = null,
  knownLidPhones = {},
  allowlist = new Set(['60176001484']),
  registry = null,
}) {
  if (fromMe) {
    return { action: 'ignore', reason: 'fromMe' };
  }
  if (chatId === 'status@broadcast' || senderJid === 'status@broadcast') {
    return { action: 'ignore', reason: 'status@broadcast' };
  }
  if (id && registry && registry.has(id)) {
    return { action: 'ignore', reason: 'self_outbound_id' };
  }

  const trimmedBody = String(body || '').trim();
  if (!trimmedBody) {
    return { action: 'ignore', reason: 'empty_body' };
  }

  const senderDigits = resolveSenderDigits(senderJid || chatId, phone, knownLidPhones);
  const isAllowlisted = Boolean(senderDigits && allowlist.has(senderDigits));

  // Rule 1: Quoted reply to an outbound message in the registry
  if (quotedMessageId && registry) {
    const quotedCaller = registry.getCaller(quotedMessageId);
    if (quotedCaller === 'mailflare') {
      if (!isAllowlisted) {
        return { action: 'drop', reason: 'non_allowlisted_reply_to_mailflare' };
      }
      return {
        action: 'route',
        target: 'mailflare',
        body: trimmedBody,
        senderDigits,
        isAllowlisted,
        reason: 'quoted_mailflare_id',
      };
    }
    if (quotedCaller === 'servesync') {
      return {
        action: 'route',
        target: 'servesync',
        body: trimmedBody,
        senderDigits,
        isAllowlisted,
        reason: 'quoted_servesync_id',
      };
    }
  }

  // Rule 2: Allowlisted sender with /mail prefix (case-insensitive)
  const mailMatch = trimmedBody.match(/^\/mail(?:\s+([\s\S]*))?$/i);
  if (isAllowlisted && mailMatch) {
    return {
      action: 'route',
      target: 'mailflare',
      body: (mailMatch[1] || '').trim(),
      senderDigits,
      isAllowlisted,
      reason: 'mail_prefix_allowlisted',
    };
  }

  // Rule 3: Default to ServeSync (preserving /mail prefix for non-allowlisted senders)
  return {
    action: 'route',
    target: 'servesync',
    body: trimmedBody,
    senderDigits,
    isAllowlisted,
    reason: 'default_servesync',
  };
}

module.exports = {
  FOURTEEN_DAYS_MS,
  normalizeDigits,
  parseAllowlist,
  constantTimeTokenMatch,
  authenticateCaller,
  OutboundIdRegistry,
  resolveSenderDigits,
  routeInboundMessage,
};
