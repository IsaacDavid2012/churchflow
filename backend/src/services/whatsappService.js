const http = require('http');
const defaultDb = require('../config/db');

const WA_GATEWAY_HOST = process.env.WA_GATEWAY_HOST || '192.168.192.1';
const WA_GATEWAY_PORT = parseInt(process.env.WA_GATEWAY_PORT || '8001', 10);
const WA_INTERNAL_TOKEN = process.env.WA_INTERNAL_TOKEN || 'jarvis_internal_token_v2_994821a8c';
const PUBLIC_BASE_URL = process.env.COOLIFY_URL || 'https://serve.creativeclicks.art';

let tableInitialized = false;

/**
 * Ensure whatsapp_messages table exists in PostgreSQL
 */
async function ensureWhatsAppTable(dbClient = defaultDb) {
  if (tableInitialized && dbClient === defaultDb) return;
  try {
    await dbClient.query(`
      CREATE TABLE IF NOT EXISTS whatsapp_messages (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          wa_message_id VARCHAR(255) UNIQUE,
          chat_jid VARCHAR(100) NOT NULL,
          phone VARCHAR(50),
          contact_name VARCHAR(255),
          musician_id UUID REFERENCES musicians(id) ON DELETE SET NULL,
          service_id UUID REFERENCES services(id) ON DELETE SET NULL,
          position_id UUID REFERENCES positions_template(id) ON DELETE SET NULL,
          direction VARCHAR(20) NOT NULL,
          message_type VARCHAR(50) NOT NULL DEFAULT 'chat',
          body TEXT NOT NULL,
          status VARCHAR(30) DEFAULT 'sent',
          metadata JSONB DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    if (dbClient === defaultDb) {
      tableInitialized = true;
    }
  } catch (err) {
    // Non-fatal in mock/unit environments without table
  }
}

/**
 * Normalize Malaysian & international phone numbers into clean digit string (e.g. "60176001484")
 */
function normalizePhoneDigits(phone) {
  if (!phone) return '';
  const str = String(phone).trim();
  const rawPart = str.includes('@') ? str.split('@')[0] : str;
  let digits = rawPart.replace(/\D/g, '');
  if (!digits) return '';

  if (digits.startsWith('600')) {
    digits = '60' + digits.substring(3);
  } else if (digits.startsWith('0')) {
    digits = '60' + digits.substring(1);
  } else if (digits.startsWith('1') && (digits.length === 9 || digits.length === 10)) {
    digits = '60' + digits;
  }
  return digits;
}

/**
 * Format raw phone number into clean WhatsApp JID
 * E.g., "+60 17-600 1484" -> "60176001484@c.us"
 */
function formatWhatsAppJid(phone) {
  if (!phone) return null;
  const str = String(phone).trim();
  if (str.includes('@')) return str; // Already a JID (e.g. group @g.us or user @c.us)
  const digits = normalizePhoneDigits(str);
  if (!digits) return null;
  return `${digits}@c.us`;
}

/**
 * Generic HTTP Request to WhatsApp Gateway
 */
function makeGatewayRequest(path, method = 'GET', payload = null) {
  return new Promise((resolve) => {
    const data = payload ? JSON.stringify(payload) : null;
    const options = {
      hostname: WA_GATEWAY_HOST,
      port: WA_GATEWAY_PORT,
      path,
      method,
      timeout: 10000,
      headers: {
        Authorization: `Bearer ${WA_INTERNAL_TOKEN}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
    };

    if (data) {
      options.headers['Content-Length'] = Buffer.byteLength(data);
    }

    const req = http.request(options, (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => {
        try {
          const parsed = JSON.parse(body || '{}');
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve({ success: true, status: res.statusCode, data: parsed });
          } else {
            resolve({ success: false, status: res.statusCode, error: parsed.error || body });
          }
        } catch (e) {
          resolve({ success: false, status: res.statusCode, error: body });
        }
      });
    });

    req.on('timeout', () => {
      req.destroy();
      resolve({ success: false, error: 'Gateway request timed out' });
    });

    req.on('error', (err) => {
      resolve({ success: false, error: err.message });
    });

    if (data) req.write(data);
    req.end();
  });
}

/**
 * Persist an outbound or inbound WhatsApp message into PostgreSQL
 */
async function logWhatsAppMessage({
  dbClient = defaultDb,
  waMessageId = null,
  chatJid,
  phone = null,
  contactName = null,
  musicianId = null,
  serviceId = null,
  positionId = null,
  direction = 'outbound',
  messageType = 'chat',
  body,
  status = 'sent',
  metadata = {},
}) {
  if (!chatJid || !body) return null;
  try {
    await ensureWhatsAppTable(dbClient);
    const cleanPhone = phone || normalizePhoneDigits(chatJid);
    if (waMessageId) {
      const existing = await dbClient.query(
        'SELECT * FROM whatsapp_messages WHERE wa_message_id = $1 LIMIT 1',
        [waMessageId]
      );
      if (existing.rows.length > 0) {
        return existing.rows[0];
      }
    }
    const res = await dbClient.query(
      `INSERT INTO whatsapp_messages
        (wa_message_id, chat_jid, phone, contact_name, musician_id, service_id, position_id, direction, message_type, body, status, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       RETURNING *`,
      [
        waMessageId,
        chatJid,
        cleanPhone || null,
        contactName || null,
        musicianId || null,
        serviceId || null,
        positionId || null,
        direction,
        messageType,
        body,
        status,
        JSON.stringify(metadata || {}),
      ]
    );
    return res.rows[0] || null;
  } catch (err) {
    console.warn('[WhatsApp DB Log Warning]:', err.message);
    return null;
  }
}

/**
 * Check if the WhatsApp Gateway is connected and authenticated
 */
async function isReady() {
  const res = await makeGatewayRequest('/health', 'GET');
  return res.success && res.data?.ready === true;
}

/**
 * Get full gateway health + QR status
 */
async function getGatewayStatus() {
  const healthRes = await makeGatewayRequest('/health', 'GET');
  const qrRes = await makeGatewayRequest('/qr', 'GET');
  return {
    ready: Boolean(healthRes.success && healthRes.data?.ready),
    account: healthRes.data?.account || qrRes.data?.account || null,
    pushname: healthRes.data?.pushname || null,
    has_qr: Boolean(healthRes.data?.has_qr || qrRes.data?.qr_image),
    qr_image: qrRes.data?.qr_image || null,
  };
}

/**
 * Fetch live chats from WhatsApp Gateway
 */
async function getChats() {
  const res = await makeGatewayRequest('/chats', 'GET');
  if (res.success && Array.isArray(res.data?.chats)) {
    return res.data.chats;
  }
  return [];
}

/**
 * Fetch live messages for a specific chat JID from WhatsApp Gateway
 */
async function getChatMessages(jid, limit = 60) {
  const encoded = encodeURIComponent(jid);
  const res = await makeGatewayRequest(`/chats/${encoded}/messages?limit=${limit}`, 'GET');
  if (res.success && Array.isArray(res.data?.messages)) {
    return res.data.messages;
  }
  return [];
}

/**
 * Mark a chat as read on WhatsApp Gateway
 */
async function markChatRead(jid) {
  const encoded = encodeURIComponent(jid);
  return makeGatewayRequest(`/chats/${encoded}/read`, 'POST');
}

/**
 * Send a raw text message to a specific phone number or group JID
 */
async function sendMessage(to, text, context = {}) {
  const targetJid = formatWhatsAppJid(to);
  if (!targetJid) {
    return { success: false, error: 'Invalid phone number or JID' };
  }

  const res = await makeGatewayRequest('/send', 'POST', { to: targetJid, text });
  if (res.success) {
    console.log(`[WhatsApp] Sent message to ${targetJid}`);
  } else {
    console.warn(`[WhatsApp] Failed sending to ${targetJid}:`, res.error);
  }

  // Persist outbound message in whatsapp_messages table
  if (context && context.skipLog !== true) {
    await logWhatsAppMessage({
      dbClient: context.dbClient || defaultDb,
      waMessageId: res.data?.message_id || null,
      chatJid: targetJid,
      phone: normalizePhoneDigits(to),
      contactName: context.contactName || null,
      musicianId: context.musicianId || null,
      serviceId: context.serviceId || null,
      positionId: context.positionId || null,
      direction: 'outbound',
      messageType: context.messageType || 'chat',
      body: text,
      status: res.success ? 'sent' : 'failed',
      metadata: context.metadata || {},
    });
  }

  return res;
}

/**
 * Send an RSVP Attendance Invitation to a scheduled volunteer.
 * Volunteers confirm or decline by replying YES or NO directly on WhatsApp (no link required).
 */
async function sendVolunteerRsvpInvite({ musician, service, positionName, positionId = null, dbClient = defaultDb }) {
  if (!musician || !musician.phone) {
    return { success: false, error: 'Volunteer has no phone number on record' };
  }

  const sDate = service.service_date || 'Sunday';
  const sTime = service.service_time || '10:00 AM';
  const sType = service.service_type || 'Sunday Celebration';

  const text = `🕊️ *ChurchFlow Sunday Roster Alert*

Hi *${musician.name}*, you have been scheduled to serve for:
🗓️ *${sType}*
⏰ *${sDate} at ${sTime}*
🎸 Role: *${positionName || 'Team Member'}*
${service.theme ? `🎯 Theme: "${service.theme}"\n` : ''}
👉 *Please reply directly to this message with:*
✅ *YES* — to confirm you can serve
❌ *NO* — if you cannot make it

_Jesus My Rock Church Management Ecosystem_`;

  return module.exports.sendMessage(musician.phone, text, {
    dbClient,
    contactName: musician.name,
    musicianId: musician.id || null,
    serviceId: service.id || null,
    positionId: positionId || null,
    messageType: 'rsvp_invite',
    metadata: { positionName: positionName || 'Team Member', serviceDate: sDate, serviceType: sType },
  });
}

/**
 * Send a 24h Deadline WhatsApp Reminder to a volunteer who hasn't confirmed yet.
 * Volunteers reply YES or NO directly on WhatsApp (no link required).
 */
async function sendVolunteerReminderNudge({
  musician,
  service,
  positionName,
  positionId = null,
  hoursRemaining = 24,
  dbClient = defaultDb,
}) {
  if (!musician || !musician.phone) {
    return { success: false, error: 'Volunteer has no phone number on record' };
  }

  const sDate = service.service_date || 'upcoming service';
  const sTime = service.service_time || '10:00 AM';
  const sType = service.service_type || 'Upcoming Service';

  const text = `⏰ *ChurchFlow Serving Reminder*

Hi *${musician.name}*, just a friendly reminder regarding your roster:
🗓️ *${sType}*
⏰ *${sDate} at ${sTime}*
🎸 Role: *${positionName || 'Team Member'}*
⏳ *${hoursRemaining}h remaining* until service deadline

You are currently marked as *Pending*.
👉 *Please reply directly to this message with:*
✅ *YES* — to confirm you can serve
❌ *NO* — if you cannot make it

Thank you for serving with gladness! 🙏
_Jesus My Rock Church_`;

  return module.exports.sendMessage(musician.phone, text, {
    dbClient,
    contactName: musician.name,
    musicianId: musician.id || null,
    serviceId: service.id || null,
    positionId: positionId || null,
    messageType: 'rsvp_reminder',
    metadata: { positionName: positionName || 'Team Member', hoursRemaining },
  });
}

/**
 * Send Lineup Finalised & Setlist notification to a confirmed/scheduled volunteer.
 * Informs the volunteer that the lineup has been locked in and sends out the final setlist,
 * without asking them to confirm again.
 */
async function sendLineupFinalisedAlert({
  musician,
  service,
  positionName,
  positionId = null,
  setlistSongs = [],
  dbClient = defaultDb,
}) {
  if (!musician || !musician.phone) {
    return { success: false, error: 'Volunteer has no phone number on record' };
  }

  const sDate = service.service_date || 'Sunday';
  const sTime = service.service_time || '10:00 AM';
  const sType = service.service_type || 'Sunday Celebration';

  let songListText = '';
  if (setlistSongs && setlistSongs.length > 0) {
    songListText =
      '\n🎵 *Worship Setlist & Order of Service:*\n' +
      setlistSongs
        .map((s, idx) => {
          const duration = s.duration_minutes ? ` (${s.duration_minutes}m)` : '';
          const keyStr = s.song_key || s.key ? ` [Key ${s.song_key || s.key}]` : '';
          const presenter = s.leader || s.presenter ? ` — ${s.leader || s.presenter}` : '';
          return `${idx + 1}. *${s.title}*${keyStr}${duration}${presenter}`;
        })
        .join('\n') +
      '\n';
  }

  const text = `🕊️ *ChurchFlow: Serving Lineup Finalised*

Hi *${musician.name}*! The roster & lineup for this Sunday has been *finalised & locked in*:
🗓️ *${sType}*
⏰ *${sDate} at ${sTime}*
🎸 Your Role: *${positionName || 'Team Member'}*
${service.theme ? `🎯 Theme: "${service.theme}"\n` : ''}${songListText}
Thank you for serving with gladness! Let's worship together this Sunday! 🙌
_Jesus My Rock Church_`;

  return module.exports.sendMessage(musician.phone, text, {
    dbClient,
    contactName: musician.name,
    musicianId: musician.id || null,
    serviceId: service.id || null,
    positionId: positionId || null,
    messageType: 'lineup_finalised',
    metadata: { positionName: positionName || 'Team Member' },
  });
}

/**
 * Send an Instant Emergency Backup Promotion Alert.
 * Promoted volunteer replies YES or NO directly on WhatsApp (no link required).
 */
async function sendEmergencyPromotionAlert({
  musician,
  service,
  positionName,
  positionId = null,
  declinedByName,
  dbClient = defaultDb,
}) {
  if (!musician || !musician.phone) {
    return { success: false, error: 'Promoted volunteer has no phone number on record' };
  }

  const sDate = service.service_date || 'this Sunday';
  const declinedText = declinedByName ? ` (${declinedByName} cannot make it)` : '';

  const text = `🚨 *ChurchFlow Urgent: Roster Promotion*

Hi *${musician.name}*! A serving slot has opened up${declinedText}:
🗓️ Service: *${service.service_type || 'Sunday Service'}* (*${sDate}*)
🎸 Position: *${positionName}*

You have been automatically promoted to serve as *Primary*!
👉 *Please reply directly to this message with:*
✅ *YES* — to confirm you can step in and serve
❌ *NO* — if you cannot make it

Thank you for standing in the gap! 🙏`;

  return module.exports.sendMessage(musician.phone, text, {
    dbClient,
    contactName: musician.name,
    musicianId: musician.id || null,
    serviceId: service.id || null,
    positionId: positionId || null,
    messageType: 'rsvp_promotion',
    metadata: { positionName, declinedByName: declinedByName || null },
  });
}

/**
 * Send a Direct 1-on-1 Schedule Change / Individual Notification to ONE specific volunteer
 * so the rest of the team does not get messaged again.
 */
async function sendSingleVolunteerScheduleUpdate({
  musician,
  service,
  positionName,
  positionId = null,
  customMessage = null,
  isFinalised = false,
  setlistSongs = [],
  dbClient = defaultDb,
}) {
  if (!musician || !musician.phone) {
    return { success: false, error: 'Volunteer has no phone number on record' };
  }

  if (customMessage && String(customMessage).trim()) {
    return module.exports.sendMessage(musician.phone, String(customMessage).trim(), {
      dbClient,
      contactName: musician.name,
      musicianId: musician.id || null,
      serviceId: service?.id || null,
      positionId: positionId || null,
      messageType: 'schedule_update',
      metadata: { positionName: positionName || null, custom: true },
    });
  }

  if (isFinalised) {
    return module.exports.sendLineupFinalisedAlert({
      musician,
      service,
      positionName,
      positionId,
      setlistSongs,
      dbClient,
    });
  }

  return module.exports.sendVolunteerRsvpInvite({
    musician,
    service,
    positionName,
    positionId,
    dbClient,
  });
}

/**
 * Alert Worship Leader / Admin that all backups declined or no volunteers are left
 */
async function sendLeaderUnfilledSlotAlert({ leaderPhone, leaderName, service, positionName, declinedByName }) {
  if (!leaderPhone) return { success: false, error: 'Leader has no phone number' };

  const sDate = service.service_date || 'this Sunday';
  const text = `⚠️ *ChurchFlow Roster Alert: Unfilled Slot*

Hi *${leaderName || 'Leader'}*,
${declinedByName ? `${declinedByName} declined ` : ''}*${positionName}* for *${sDate}*, and *NO backup volunteers are available*.

The slot is currently vacant. Please check the lineup and assign a replacement:
👉 ${PUBLIC_BASE_URL}/services/${service.id || ''}`;

  return module.exports.sendMessage(leaderPhone, text, {
    contactName: leaderName || 'Leader',
    serviceId: service?.id || null,
    messageType: 'unfilled_alert',
  });
}

/**
 * Broadcast the full Sunday Order of Service & Lineup to the Church WhatsApp Group
 */
async function broadcastServiceRunSheet({ groupId, service, lineup = [], planItems = [] }) {
  if (!groupId) return { success: false, error: 'No group JID specified' };

  const sDate = service.service_date || 'Sunday';
  const sTime = service.service_time || '10:00 AM';
  const sType = service.service_type || 'Sunday Celebration';

  let msg = `🔥 *${sType.toUpperCase()}*
🗓️ *${sDate} | ${sTime}*
${service.campus_name ? `🏛️ Campus: ${service.campus_name}\n` : ''}${service.theme ? `🎯 Theme: "${service.theme}"\n` : ''}
───────────────────────
👥 *SERVING LINEUP:*
`;

  if (lineup.length > 0) {
    lineup.forEach((item) => {
      const pos = item.positionName || 'Role';
      const person = item.primary?.name || 'Unassigned';
      const statusIcon = item.primary?.status === 'confirmed' ? '✅' : '⏳';
      msg += `${statusIcon} *${pos}*: ${person}\n`;
    });
  } else {
    msg += `_Lineup pending confirmation_\n`;
  }

  if (planItems.length > 0) {
    msg += `\n───────────────────────\n📋 *ORDER OF SERVICE:*\n`;
    planItems.forEach((p, idx) => {
      const duration = p.duration_minutes ? ` (${p.duration_minutes}m)` : '';
      const songDetails = p.song_title ? ` [${p.song_title}${p.song_key ? ` in ${p.song_key}` : ''}]` : '';
      msg += `${idx + 1}. *${p.title}*${duration}${songDetails}\n`;
    });
  }

  msg += `\n───────────────────────\n🔗 View dynamic live run-sheet:\n${PUBLIC_BASE_URL}/avail/${service.token || ''}`;

  return module.exports.sendMessage(groupId, msg, {
    serviceId: service?.id || null,
    messageType: 'broadcast',
  });
}

module.exports = {
  WA_INTERNAL_TOKEN,
  ensureWhatsAppTable,
  normalizePhoneDigits,
  formatWhatsAppJid,
  logWhatsAppMessage,
  isReady,
  getGatewayStatus,
  getChats,
  getChatMessages,
  markChatRead,
  sendMessage,
  sendVolunteerRsvpInvite,
  sendLineupFinalisedAlert,
  sendVolunteerReminderNudge,
  sendEmergencyPromotionAlert,
  sendSingleVolunteerScheduleUpdate,
  sendLeaderUnfilledSlotAlert,
  broadcastServiceRunSheet,
};
