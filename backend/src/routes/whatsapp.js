const express = require('express');
const router = express.Router();
const defaultDb = require('../config/db');
const { authMiddleware } = require('../middleware/auth');
const whatsappService = require('../services/whatsappService');
const approvalService = require('../services/approvalService');
const blackoutService = require('../services/blackoutService');
const swapService = require('../services/swapService');
const rehearsalService = require('../services/rehearsalService');
const whatsappCommandService = require('../services/whatsappCommandService');
const { isValidCalendarDate } = require('../validation');
const { WA_INTERNAL_TOKEN, timingSafeBearerMatch } = require('../config/env');

function isLegacyIsaacFallbackEnabled() {
  return String(process.env.WHATSAPP_HUB_LEGACY_ISAAC || '').toLowerCase() === 'true';
}

function isLegacyIsaacAdmin(user) {
  if (!user) return false;
  if (String(user.role || '').toLowerCase() !== 'admin') return false;
  const username = String(user.username || '').trim().toLowerCase();
  const name = String(user.name || '').trim().toLowerCase();
  return username === 'isaac' || name === 'isaac';
}

/**
 * Check if a user is an authorized WhatsApp Hub administrator via wa_identities.is_whatsapp_hub_admin.
 * Temporary legacy username fallback is gated behind WHATSAPP_HUB_LEGACY_ISAAC=true (default off).
 */
async function isWhatsAppHubAdmin(user, dbClient = defaultDb) {
  if (!user) return false;
  const role = String(user.role || '').toLowerCase();
  if (role !== 'admin') return false;
  if (user.is_whatsapp_hub_admin === true) return true;

  if (user.id && dbClient) {
    try {
      const res = await dbClient.query(
        `SELECT 1 FROM wa_identities
         WHERE user_id = $1 AND verified = true AND is_whatsapp_hub_admin = true
         LIMIT 1`,
        [user.id]
      );
      if (res.rows.length > 0) return true;
    } catch (_) {}
  }

  if (isLegacyIsaacFallbackEnabled() && isLegacyIsaacAdmin(user)) {
    return true;
  }
  return false;
}

/**
 * Middleware: Allow only authorized WhatsApp Hub administrators.
 */
async function requireWhatsAppHubAdmin(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'Unauthorized: Authentication required' });
  }
  const allowed = await isWhatsAppHubAdmin(req.user, defaultDb);
  if (!allowed) {
    return res.status(403).json({
      error: 'Forbidden: The In-App WhatsApp Messenger Hub is restricted to authorized WhatsApp Hub administrators.',
    });
  }
  next();
}

/**
 * Middleware: Verify internal webhook token from whatsapp-gateway
 */
function verifyGatewayToken(req, res, next) {
  const auth = req.headers.authorization;
  if (!timingSafeBearerMatch(auth, WA_INTERNAL_TOKEN)) {
    return res.status(403).json({ error: 'Unauthorized gateway webhook token' });
  }
  next();
}

/**
 * Match a raw phone number, JID, or @lid against `wa_identities` and `musicians`.
 * Compares normalized digits, DB-stored @lid mappings, and contact name.
 */
async function matchMusicianByPhone(dbClient, rawPhoneOrJid, contactName = null, chatJid = null) {
  let lookupStr = String(rawPhoneOrJid || '').trim().toLowerCase();
  const jidLower = String(chatJid || lookupStr).trim().toLowerCase();

  // 1. Check DB-backed wa_identities table (replaces hardcoded KNOWN_LID_MAP)
  try {
    const waRes = await dbClient.query(
      `SELECT m.id, m.name, m.phone, m.email, m.roles, m.ministry, m.status, m.role, m.user_id, wi.phone_e164
       FROM wa_identities wi
       JOIN musicians m ON m.id = wi.musician_id
       WHERE m.active = true AND wi.verified = true
         AND (LOWER(wi.wa_lid) = $1 OR LOWER(wi.wa_lid) = $2 OR wi.phone_e164 = $3)
       LIMIT 1`,
      [jidLower, lookupStr, whatsappService.normalizePhoneDigits(lookupStr)]
    );
    if (waRes.rows.length > 0) {
      return waRes.rows[0];
    }
  } catch (_) {}

  const isLid = lookupStr.endsWith('@lid') || (jidLower.endsWith('@lid') && lookupStr === jidLower.split('@')[0]);
  const targetDigits = isLid ? '' : whatsappService.normalizePhoneDigits(lookupStr);
  const targetTail = targetDigits.length >= 8 ? targetDigits.slice(-8) : '';

  const res = await dbClient.query(
    'SELECT id, name, phone, email, roles, ministry, status, role, user_id FROM musicians WHERE active = true ORDER BY created_at ASC'
  );

  // 1. Direct phone digit / tail match
  if (targetDigits && targetDigits.length >= 7) {
    for (const row of res.rows) {
      if (!row.phone) continue;
      const mDigits = whatsappService.normalizePhoneDigits(row.phone);
      if (!mDigits) continue;
      if (mDigits === targetDigits || (mDigits.length >= 8 && targetTail && mDigits.slice(-8) === targetTail)) {
        return row;
      }
    }
  }

  // 2. Match by contactName (pushname) if provided
  if (contactName && String(contactName).trim()) {
    const cleanName = String(contactName).trim().toLowerCase();
    const exactMatch = res.rows.find((r) => String(r.name || '').trim().toLowerCase() === cleanName);
    if (exactMatch) return exactMatch;
  }

  return null;
}

/**
 * Find the target upcoming service & active assignment for a musician replying on WhatsApp.
 */
async function findTargetAssignmentForReply(dbClient, musicianId, quotedMsgId = null) {
  // 1. If the volunteer quoted a specific invite message, check whatsapp_messages for that service_id
  if (quotedMsgId) {
    try {
      const qRes = await dbClient.query(
        'SELECT service_id FROM whatsapp_messages WHERE wa_message_id = $1 AND service_id IS NOT NULL LIMIT 1',
        [quotedMsgId]
      );
      if (qRes.rows.length > 0 && qRes.rows[0].service_id) {
        const assignRes = await dbClient.query(
          `SELECT a.*, s.service_date, s.service_time, s.service_type, s.theme, s.status AS service_status,
                  p.name AS position_name
           FROM assignments a
           JOIN services s ON s.id = a.service_id
           JOIN positions_template p ON p.id = a.position_id
           WHERE a.service_id = $1 AND a.musician_id = $2
           ORDER BY CASE WHEN a.status IN ('pending', 'promoted') THEN 0 ELSE 1 END, a.assigned_at DESC
           LIMIT 1`,
          [qRes.rows[0].service_id, musicianId]
        );
        if (assignRes.rows.length > 0) {
          return assignRes.rows[0];
        }
      }
    } catch (_) {}
  }

  // 2. Check the most recent RSVP invite/reminder/promotion sent to this musician in whatsapp_messages
  try {
    const recentInviteRes = await dbClient.query(
      `SELECT wm.service_id
       FROM whatsapp_messages wm
       JOIN services s ON s.id = wm.service_id
       WHERE wm.musician_id = $1
         AND wm.direction = 'outbound'
         AND wm.service_id IS NOT NULL
         AND wm.message_type IN ('rsvp_invite', 'rsvp_reminder', 'rsvp_promotion', 'schedule_update')
         AND s.service_date >= CURRENT_DATE - INTERVAL '1 day'
       ORDER BY wm.created_at DESC
       LIMIT 1`,
      [musicianId]
    );

    if (recentInviteRes.rows.length > 0 && recentInviteRes.rows[0].service_id) {
      const assignRes = await dbClient.query(
        `SELECT a.*, s.service_date, s.service_time, s.service_type, s.theme, s.status AS service_status,
                p.name AS position_name
         FROM assignments a
         JOIN services s ON s.id = a.service_id
         JOIN positions_template p ON p.id = a.position_id
         WHERE a.service_id = $1 AND a.musician_id = $2 AND a.status != 'declined'
         ORDER BY CASE WHEN a.status IN ('pending', 'promoted') THEN 0 ELSE 1 END, a.assigned_at DESC
         LIMIT 1`,
        [recentInviteRes.rows[0].service_id, musicianId]
      );
      if (assignRes.rows.length > 0) {
        return assignRes.rows[0];
      }
    }
  } catch (_) {}

  // 3. Fallback: Prioritize PENDING or PROMOTED assignments first (ordered by most recently assigned!),
  // so a volunteer's reply always targets the schedule slot they were just assigned/invited to.
  const upcomingRes = await dbClient.query(
    `SELECT a.*, s.service_date, s.service_time, s.service_type, s.theme, s.status AS service_status,
            p.name AS position_name
     FROM assignments a
     JOIN services s ON s.id = a.service_id
     JOIN positions_template p ON p.id = a.position_id
     WHERE a.musician_id = $1
       AND a.status IN ('pending', 'promoted', 'confirmed')
       AND s.service_date >= CURRENT_DATE - INTERVAL '1 day'
     ORDER BY
       CASE WHEN a.status IN ('pending', 'promoted') THEN 0 ELSE 1 END,
       a.assigned_at DESC,
       s.service_date DESC
     LIMIT 1`,
    [musicianId]
  );

  return upcomingRes.rows[0] || null;
}

/**
 * Core processor for inbound/outbound WhatsApp webhook events.
 * Strictly accepts ONLY "YES", "NO", "yes", "no", "Yes", "No" for RSVP confirmation/decline.
 * If a volunteer with a pending/promoted assignment replies with anything else, prompts them to reply YES or NO.
 */
async function processInboundWhatsAppWebhook(dbClient, payload) {
  await whatsappService.ensureWhatsAppTable(dbClient);

  const {
    event = 'message_inbound',
    wa_message_id = null,
    chat_jid,
    from,
    phone,
    contact_name,
    body = '',
    is_group = false,
    quoted_msg_id = null,
    message_type = 'chat',
    service_id = null,
    musician_id = null,
  } = payload || {};

  const targetJid = chat_jid || from || whatsappService.formatWhatsAppJid(phone);
  const trimmedBody = String(body || '').trim();
  if (!targetJid || !trimmedBody) {
    return { handled: false, reason: 'Empty message or JID' };
  }

  // Match sender/recipient to a musician in the directory
  let musician = null;
  if (musician_id) {
    const mRes = await dbClient.query('SELECT * FROM musicians WHERE id = $1 LIMIT 1', [musician_id]);
    musician = mRes.rows[0] || null;
  }
  // If volunteer quoted a specific message we sent them, we can also identify the musician from that quoted message
  if (!musician && quoted_msg_id) {
    try {
      const qMusRes = await dbClient.query(
        `SELECT m.* FROM whatsapp_messages wm
         JOIN musicians m ON m.id = wm.musician_id
         WHERE wm.wa_message_id = $1 AND wm.musician_id IS NOT NULL
         LIMIT 1`,
        [quoted_msg_id]
      );
      if (qMusRes.rows.length > 0) {
        musician = qMusRes.rows[0];
      }
    } catch (_) {}
  }
  if (!musician && !is_group) {
    musician = await matchMusicianByPhone(dbClient, phone || targetJid, contact_name, targetJid);
  }

  // Canonicalize chat_jid to the musician's phone JID if sender was an @lid so all messages stay in one thread
  const canonicalJid =
    !is_group && musician && musician.phone
      ? whatsappService.formatWhatsAppJid(musician.phone) || targetJid
      : targetJid;

  // Handle outbound sync events from phone/gateway
  if (event === 'message_outbound' || event === 'message_outbound_sync') {
    const saved = await whatsappService.logWhatsAppMessage({
      dbClient,
      waMessageId: wa_message_id,
      chatJid: targetJid,
      phone: phone || whatsappService.normalizePhoneDigits(targetJid),
      contactName: musician?.name || contact_name || null,
      musicianId: musician?.id || null,
      serviceId: service_id || null,
      direction: 'outbound',
      messageType: message_type || 'chat',
      body: trimmedBody,
      status: 'sent',
    });
    return { handled: true, direction: 'outbound', message: saved };
  }

  // 1. Check if sender is an authorized WhatsApp Hub admin (verified via wa_identities.is_whatsapp_hub_admin + active users.role='admin')
  const isHubAdminSender =
    musician && !is_group
      ? await whatsappCommandService.isWhatsAppHubAdminSender(dbClient, musician, { rawJid: targetJid, phone })
      : false;

  let leaderPrivilege = { isAuthorized: false, roleTitle: null };
  let leaderSession = { step: 'idle', state: {} };
  if (musician && !is_group) {
    if (isHubAdminSender) {
      leaderPrivilege = { isAuthorized: true, roleTitle: 'Admin' };
    } else {
      leaderPrivilege = await whatsappCommandService.getLeaderPrivilege(dbClient, musician);
    }
    if (leaderPrivilege.isAuthorized) {
      leaderSession = await whatsappCommandService.getLeaderSession(dbClient, musician.id);
    }
  }

  // 2. Check DB-backed pending clarification state (for numbered replies like 1/2/3)
  let pendingState = null;
  if (musician && !is_group) {
    pendingState = await whatsappService.getPendingState(dbClient, musician.id);
  }

  // 3. Check if this 1-on-1 inbound message is an RSVP response for an active service assignment
  let targetAssign = null;
  if (musician && !is_group) {
    targetAssign = await findTargetAssignmentForReply(dbClient, musician.id, quoted_msg_id);
  }

  let rsvpClassification = whatsappCommandService.classifyRsvpFreeText(trimmedBody);
  let resolvedClarificationSwapPrompt = false;
  if (pendingState && pendingState.pending_type === 'rsvp_clarification') {
    await whatsappService.clearPendingState(dbClient, musician.id);
    if (trimmedBody === '1') {
      rsvpClassification = { intent: 'yes' };
    } else if (trimmedBody === '2') {
      rsvpClassification = { intent: 'no' };
    } else if (trimmedBody === '3') {
      resolvedClarificationSwapPrompt = true;
    }
  }

  const isRsvpYes = rsvpClassification.intent === 'yes';
  const isRsvpNo = rsvpClassification.intent === 'no';
  const isCmdInput =
    (isHubAdminSender || leaderPrivilege.isAuthorized) &&
    whatsappCommandService.isCommandCenterInput(trimmedBody, leaderSession.step);

  // Determine message type before logging
  const inboundMsgType =
    targetAssign && (isRsvpYes || isRsvpNo)
      ? 'rsvp_reply'
      : isCmdInput
      ? 'command_center'
      : 'chat';

  // Persist inbound message to whatsapp_messages so Isaac sees it in the In-App WhatsApp Hub
  const savedInbound = await whatsappService.logWhatsAppMessage({
    dbClient,
    waMessageId: wa_message_id,
    chatJid: canonicalJid,
    phone: musician?.phone || phone || whatsappService.normalizePhoneDigits(canonicalJid),
    contactName: musician?.name || contact_name || null,
    musicianId: musician?.id || null,
    serviceId: targetAssign?.service_id || service_id || null,
    positionId: targetAssign?.position_id || null,
    direction: 'inbound',
    messageType: inboundMsgType,
    body: trimmedBody,
    status: 'received',
    metadata: {
      raw_jid: targetJid,
      quoted_msg_id,
      rsvp_candidate: Boolean(targetAssign),
      is_leader_command: Boolean(isCmdInput),
    },
  });

  if (resolvedClarificationSwapPrompt) {
    return {
      handled: true,
      intent: 'swap_prompt',
      autoReply: 'To request a swap, reply: swap <teammate name> (for example: swap Sarah).',
    };
  }

  // PRIORITY 1: Admin / Leader Command Center
  if (musician && !is_group && (isHubAdminSender || leaderPrivilege.isAuthorized) && isCmdInput) {
    if (isHubAdminSender && ['menu', 'help', 'start', 'hi', 'hello', 'hey'].includes(trimmedBody.toLowerCase()) && leaderSession.step === 'idle') {
      return {
        handled: true,
        isCommandCenter: true,
        musicianId: musician.id,
        musicianName: musician.name,
        autoReply: whatsappService.capWhatsAppReply(whatsappCommandService.ADMIN_MENU_TEXT),
      };
    }
    const cmdRes = await whatsappCommandService.handleLeaderCommand(
      dbClient,
      musician,
      leaderPrivilege,
      trimmedBody
    );
    const firstReply = cmdRes.autoReplies?.[0] || null;
    return {
      ...cmdRes,
      musicianId: musician.id,
      musicianName: musician.name,
      autoReply: firstReply,
    };
  }

  // PRIORITY 1.5: Parity & Volunteer Commands (APPROVE/REJECT for Isaac, AWAY/BLACKOUT/UNAVAILABLE, REHEARSAL, SWAP)
  if (musician && !is_group) {
    const upper = trimmedBody.toUpperCase();

    // A) Admin APPROVE / REJECT via WhatsApp (strictly admin Isaac via wa_identities)
    if (upper === 'APPROVE' || upper === 'REJECT') {
      if (!isHubAdminSender) {
        await whatsappService.markWhatsAppMessageIntent(dbClient, savedInbound?.id, 'admin_refused');
        return {
          handled: true,
          adminRefused: true,
          intent: 'admin_refused',
          autoReply: 'That command is for admins only.',
        };
      }
      const pending = await approvalService.listApprovals(dbClient, 'pending');
      if (pending.length === 0) {
        return { handled: true, featureCommand: 'approval', autoReply: '✅ No pending actions waiting for Admin approval.' };
      }
      const targetApproval = pending[0];
      if (upper === 'APPROVE') {
        await approvalService.approveAction(dbClient, targetApproval.id, { id: null, name: musician.name }, 'Approved via WhatsApp');
        return { handled: true, featureCommand: 'approve', approvalId: targetApproval.id, autoReply: `✅ Approved: *${targetApproval.title}*` };
      } else {
        await approvalService.rejectAction(dbClient, targetApproval.id, { id: null, name: musician.name }, 'Rejected via WhatsApp');
        return { handled: true, featureCommand: 'reject', approvalId: targetApproval.id, autoReply: `❌ Rejected: *${targetApproval.title}*` };
      }
    }

    // B) Volunteer AWAY / BLACKOUT / UNAVAILABLE YYYY-MM-DD
    const awayMatch = trimmedBody.match(/^(?:away|blackout|unavailable)\s+(\d{4}-\d{2}-\d{2})(?:\s+(?:to\s+)?(\d{4}-\d{2}-\d{2}))?(?:\s+(.+))?$/i);
    if (awayMatch) {
      const startDate = awayMatch[1];
      const endDate = awayMatch[2] || startDate;
      if (!isValidCalendarDate(startDate) || !isValidCalendarDate(endDate) || endDate < startDate) {
        return {
          handled: true,
          featureCommand: 'blackout_invalid_date',
          autoReply: '⚠️ Please enter a valid calendar date in YYYY-MM-DD format (e.g. AWAY 2026-12-20).',
        };
      }
      const reason = awayMatch[3] || 'Marked away via WhatsApp';
      const blackout = await blackoutService.addBlackout(dbClient, {
        musicianId: musician.id,
        startDate,
        endDate,
        reason,
      });
      return {
        handled: true,
        featureCommand: 'blackout',
        blackout,
        autoReply: `📅 Got it, *${musician.name}*! You are marked unavailable from *${startDate}* to *${endDate}*. The roster planner will skip you on those dates.`,
      };
    }

    // C) Volunteer REHEARSAL YES / REHEARSAL NO
    if (/^rehearsal\s+(yes|no)$/i.test(trimmedBody)) {
      const isYes = /yes$/i.test(trimmedBody);
      const svcRes = await dbClient.query(
        `SELECT s.id, s.service_date
         FROM services s
         JOIN assignments a ON a.service_id = s.id
         WHERE a.musician_id = $1 AND s.service_date >= CURRENT_DATE
         ORDER BY s.service_date ASC LIMIT 1`,
        [musician.id]
      );
      if (svcRes.rows.length > 0) {
        const rehearsal = await rehearsalService.getRehearsalForService(dbClient, svcRes.rows[0].id);
        if (rehearsal) {
          await rehearsalService.setRehearsalAttendance(dbClient, rehearsal.id, musician.id, isYes ? 'attending' : 'absent');
          return {
            handled: true,
            featureCommand: 'rehearsal_rsvp',
            status: isYes ? 'attending' : 'absent',
            autoReply: isYes
              ? `🎵 Thanks *${musician.name}*! Marked *attending* for rehearsal on *${rehearsal.rehearsal_date}* at *${rehearsal.call_time}*.`
              : `📝 Noted, *${musician.name}*. Marked *absent* for rehearsal on *${rehearsal.rehearsal_date}*.`,
          };
        }
      }
    }

    // D) Peer Swap: ACCEPT SWAP / DECLINE SWAP
    if (/^(accept|decline)\s+swap$/i.test(trimmedBody)) {
      const accept = /^accept/i.test(trimmedBody);
      const swapRes = await dbClient.query(
        `SELECT id FROM swap_requests WHERE target_musician_id = $1 AND status = 'pending_peer' ORDER BY created_at DESC LIMIT 1`,
        [musician.id]
      );
      if (swapRes.rows.length > 0) {
        const res = await swapService.respondToSwapRequest(dbClient, swapRes.rows[0].id, {
          responderMusicianId: musician.id,
          accept,
        });
        return {
          handled: true,
          featureCommand: 'swap_respond',
          swap: res.swap,
          autoReply: accept
            ? `🤝 Swap accepted, *${musician.name}*! Sent to Admin for final approval.`
            : `❌ Swap declined, *${musician.name}*.`,
        };
      }
    }

    // E) Peer Swap: SWAP <teammate name> (or "swap with <teammate name>")
    const swapReqMatch = trimmedBody.match(/^swap(?:\s+with)?\s+(.+)$/i) || (rsvpClassification.intent === 'swap' && rsvpClassification.swapTarget ? [null, rsvpClassification.swapTarget] : null);
    if (swapReqMatch && targetAssign) {
      const targetName = swapReqMatch[1].trim();
      const tgtRes = await dbClient.query(
        `SELECT id, name FROM musicians WHERE active = true AND LOWER(name) LIKE LOWER($1) AND id != $2 LIMIT 1`,
        [`%${targetName}%`, musician.id]
      );
      if (tgtRes.rows.length > 0) {
        try {
          const swap = await swapService.createSwapRequest(dbClient, {
            serviceId: targetAssign.service_id,
            positionId: targetAssign.position_id,
            requesterMusicianId: musician.id,
            targetMusicianId: tgtRes.rows[0].id,
            reason: 'Requested via WhatsApp',
          });
          return {
            handled: true,
            featureCommand: 'swap_create',
            swap,
            autoReply: `🔄 Swap request sent to *${tgtRes.rows[0].name}* for *${targetAssign.position_name}*. Once they accept, an Admin will approve it.`,
          };
        } catch (err) {
          return {
            handled: true,
            featureCommand: 'swap_create_error',
            autoReply: `⚠️ Could not create swap: ${err.message}`,
          };
        }
      }
    }

    // F) Admin-only CANCEL ROLE <role name>
    const cancelRoleMatch = trimmedBody.match(/^cancel\s+role\s+(.+)$/i);
    if (cancelRoleMatch) {
      if (!isHubAdminSender) {
        await whatsappService.markWhatsAppMessageIntent(dbClient, savedInbound?.id, 'admin_refused');
        return {
          handled: true,
          adminRefused: true,
          intent: 'admin_refused',
          autoReply: 'That command is for admins only.',
        };
      }
      const roleQuery = cancelRoleMatch[1].trim();
      const posRes = await dbClient.query(
        `SELECT id, name FROM positions_template WHERE LOWER(name) LIKE LOWER($1) ORDER BY sort_order ASC LIMIT 1`,
        [`%${roleQuery}%`]
      );
      const svcRes = await dbClient.query(
        `SELECT id, service_date, position_ids FROM services WHERE service_date >= CURRENT_DATE ORDER BY service_date ASC LIMIT 1`
      );
      if (posRes.rows.length > 0 && svcRes.rows.length > 0) {
        const pos = posRes.rows[0];
        const svc = svcRes.rows[0];
        let currentIds = Array.isArray(svc.position_ids) && svc.position_ids.length > 0 ? svc.position_ids : null;
        if (!currentIds) {
          const allPos = await dbClient.query(`SELECT id FROM positions_template ORDER BY sort_order ASC`);
          currentIds = allPos.rows.map((r) => r.id);
        }
        const updatedIds = currentIds.filter((pid) => String(pid) !== String(pos.id));
        if (updatedIds.length > 0) {
          await dbClient.query(`UPDATE services SET position_ids = $1, updated_at = NOW() WHERE id = $2`, [updatedIds, svc.id]);
          await dbClient.query(`DELETE FROM assignments WHERE service_id = $1 AND position_id = $2`, [svc.id, pos.id]);
          return {
            handled: true,
            featureCommand: 'cancel_role',
            autoReply: `🗑️ Removed cancelled role *${pos.name}* from service on *${svc.service_date}*.`,
          };
        }
      }
    }
  }

  if (is_group) {
    return {
      handled: false,
      logged: true,
      messageId: savedInbound?.id || null,
      musicianId: musician?.id || null,
    };
  }

  // Pending assignment RSVP handling (YES/NO, synonyms, natural free text, or ambiguous -> numbered clarification)
  if (musician && targetAssign && (targetAssign.status === 'pending' || targetAssign.status === 'promoted' || isRsvpYes || isRsvpNo)) {
    const serviceId = targetAssign.service_id;
    const sType = targetAssign.service_type || 'Sunday Service';
    const sDate = targetAssign.service_date || 'this Sunday';
    const sTime = targetAssign.service_time || '10:00 AM';
    const posName = targetAssign.position_name || 'Team Member';

    // CASE A: Volunteer confirmed (YES or synonym / natural affirmative)
    if (isRsvpYes) {
    await dbClient.query(
      `INSERT INTO availability (musician_id, service_id, status, responded_at)
       VALUES ($1, $2, 'available', NOW())
       ON CONFLICT (musician_id, service_id)
       DO UPDATE SET status = 'available', responded_at = NOW()`,
      [musician.id, serviceId]
    );

    const confirmRes = await dbClient.query(
      `UPDATE assignments
       SET status = 'confirmed'
       WHERE service_id = $1 AND musician_id = $2 AND status IN ('pending', 'promoted', 'confirmed')
       RETURNING id, position_id, role_slot`,
      [serviceId, musician.id]
    );

    await dbClient.query(
      `INSERT INTO notifications_log (service_id, type, message, metadata)
       VALUES ($1, 'availability_change', $2, $3)`,
      [
        serviceId,
        `[Confirmed via WhatsApp] ${musician.name} replied "${trimmedBody}" to confirm ${posName}.`,
        JSON.stringify({
          musicianId: musician.id,
          musicianName: musician.name,
          positionName: posName,
          status: 'confirmed',
          via: 'whatsapp_reply',
          reply: trimmedBody,
        }),
      ]
    );

    const autoReply = `✅ Confirmed! Thank you, *${musician.name}* — your attendance to serve as *${posName}* for *${sType}* (*${sDate} at ${sTime}*) is now *CONFIRMED*. See you there! 🙌`;

    // Notify the service's Leader/Admin on WhatsApp that this volunteer confirmed
    await whatsappCommandService.notifyServiceLeadersOnRsvp({
      dbClient,
      serviceId,
      serviceType: sType,
      serviceDate: sDate,
      musician,
      positionName: posName,
      rsvpStatus: 'confirmed',
    });

    return {
      handled: true,
      rsvpStatus: 'confirmed',
      serviceId,
      musicianId: musician.id,
      musicianName: musician.name,
      positionName: posName,
      updatedAssignments: confirmRes.rows.length,
      autoReply,
    };
  }

  // CASE B: Volunteer declined (NO or synonym / natural negative)
  if (isRsvpNo) {
    await dbClient.query(
      `INSERT INTO availability (musician_id, service_id, status, responded_at)
       VALUES ($1, $2, 'declined', NOW())
       ON CONFLICT (musician_id, service_id)
       DO UPDATE SET status = 'declined', responded_at = NOW()`,
      [musician.id, serviceId]
    );

    // Mark the declining volunteer's assignment as declined immediately,
    // then queue backup promotion / replacement for Admin approval.
    await dbClient.query(
      `UPDATE assignments SET status = 'declined' WHERE service_id = $1 AND musician_id = $2`,
      [serviceId, musician.id]
    );

    const approvalProposal = await approvalService.proposeApproval(dbClient, {
      actionType: 'decline_auto_promote',
      title: `Arrange Replacement for ${musician.name} (${posName})`,
      summary: `${musician.name} declined ${posName} for ${sType} (${sDate}) via WhatsApp. Approve to promote backup or auto-assign replacement.`,
      dedupeKey: `decline_promote:${serviceId}:${musician.id}`,
      requestedBy: 'whatsapp_rsvp',
      payload: {
        serviceId,
        musicianId: musician.id,
        musicianName: musician.name,
        positionName: posName,
      },
    });

    const reShuffleResult = {
      queuedForAdminApproval: true,
      approvalId: approvalProposal.approval?.id || null,
      notifications: [],
    };

    await dbClient.query(
      `INSERT INTO notifications_log (service_id, type, message, metadata)
       VALUES ($1, 'availability_change', $2, $3)`,
      [
        serviceId,
        `[Declined via WhatsApp] ${musician.name} replied "${trimmedBody}" to decline ${posName}.`,
        JSON.stringify({
          musicianId: musician.id,
          musicianName: musician.name,
          positionName: posName,
          status: 'declined',
          via: 'whatsapp_reply',
          reply: trimmedBody,
          reShuffle: reShuffleResult,
        }),
      ]
    );

    const autoReply = `❌ Confirmed: Got it, *${musician.name}*. We have recorded that you *cannot serve* as *${posName}* for *${sType}* (*${sDate}*) and will arrange a replacement. Thank you for letting us know! 🙏`;

    // Notify the service's Leader/Admin on WhatsApp that this volunteer declined and who was auto-invited
    await whatsappCommandService.notifyServiceLeadersOnRsvp({
      dbClient,
      serviceId,
      serviceType: sType,
      serviceDate: sDate,
      musician,
      positionName: posName,
      rsvpStatus: 'declined',
      reShuffleResult,
    });

    return {
      handled: true,
      rsvpStatus: 'declined',
      serviceId,
      musicianId: musician.id,
      musicianName: musician.name,
      positionName: posName,
      reShuffle: reShuffleResult,
      autoReply,
    };
  }

  // CASE C: Volunteer has a PENDING or PROMOTED assignment awaiting confirmation and replied something else
  if (targetAssign.status === 'pending' || targetAssign.status === 'promoted') {
    // Do not send an auto-prompt if the incoming message is an automated WhatsApp Business greeting
    const lowerBody = trimmedBody.toLowerCase();
    const isBusinessAutoGreeting =
      lowerBody.includes('thank you for your enquiry') ||
      lowerBody.includes('thank you for your message') ||
      lowerBody.includes('thank you for contacting') ||
      lowerBody.includes('received your message') ||
      lowerBody.includes('get back to you shortly') ||
      lowerBody.includes('we are currently away');

    if (isBusinessAutoGreeting) {
      return {
        handled: true,
        rsvpStatus: 'ignored_auto_greeting',
        serviceId,
        musicianId: musician.id,
        autoReply: null,
      };
    }

    if (rsvpClassification.intent === 'ambiguous') {
      await whatsappService.setPendingState(dbClient, musician.id, 'rsvp_clarification', {
        assignmentId: targetAssign.id,
        serviceId,
      });
      return {
        handled: true,
        rsvpStatus: 'clarification_requested',
        serviceId,
        musicianId: musician.id,
        autoReply: whatsappService.capWhatsAppReply(
          `Got it, ${musician.name}. For ${sType} (${sDate} - ${posName}), please reply with a number:\n1. Confirm YES\n2. Decline NO\n3. Swap with a teammate`
        ),
      };
    }

    // Check if they sent a volunteer command (like "my roster" or "menu") while having a pending invite
    const volCmdDuringPending = await whatsappCommandService.handleVolunteerCommand(dbClient, musician, trimmedBody);
    if (volCmdDuringPending) {
      if (volCmdDuringPending.adminRefused) {
        await whatsappService.markWhatsAppMessageIntent(dbClient, savedInbound?.id, 'admin_refused');
      }
      return {
        ...volCmdDuringPending,
        musicianId: musician.id,
        autoReply: whatsappService.capWhatsAppReply(volCmdDuringPending.autoReply),
      };
    }

    const autoReply = `🤖 Hi *${musician.name}*, please reply with *YES* to confirm you can serve, or *NO* if you cannot make it for *${sType}* (*${sDate}* — *${posName}*).`;
    return {
      handled: true,
      rsvpStatus: 'invalid_reply',
      serviceId,
      musicianId: musician.id,
      musicianName: musician.name,
      positionName: posName,
      autoReply: whatsappService.capWhatsAppReply(autoReply),
    };
  }
  } // end if (musician && targetAssign && ...)

  // No pending request: keyword/intent parsing for volunteer (or admin)
  const volResult = await whatsappCommandService.handleVolunteerCommand(dbClient, musician, trimmedBody);
  if (volResult) {
    if (volResult.adminRefused) {
      await whatsappService.markWhatsAppMessageIntent(dbClient, savedInbound?.id, 'admin_refused');
    } else if (volResult.intent) {
      await whatsappService.markWhatsAppMessageIntent(dbClient, savedInbound?.id, volResult.intent);
    }
    return {
      ...volResult,
      musicianId: musician?.id || null,
      autoReply: whatsappService.capWhatsAppReply(volResult.autoReply),
    };
  }

  // Unmatched fallback: log intent = 'unmatched' and reply with short help menu (never silent)
  await whatsappService.markWhatsAppMessageIntent(dbClient, savedInbound?.id, 'unmatched');
  const fallbackMenu = isHubAdminSender
    ? whatsappCommandService.ADMIN_MENU_TEXT
    : whatsappCommandService.VOLUNTEER_MENU_TEXT;
  return {
    handled: true,
    logged: true,
    intent: 'unmatched',
    messageId: savedInbound?.id || null,
    musicianId: musician?.id || null,
    autoReply: whatsappService.capWhatsAppReply(fallbackMenu),
  };
}

// ============================================================================
// 1. INTERNAL GATEWAY WEBHOOK (Called by whatsapp-gateway on inbound/outbound)
// ============================================================================
router.post('/webhook', verifyGatewayToken, async (req, res) => {
  try {
    const result = await processInboundWhatsAppWebhook(defaultDb, req.body);
    res.json(result);
  } catch (err) {
    console.error('[WhatsApp Webhook Error]:', err);
    res.status(500).json({ error: 'Failed to process WhatsApp webhook', details: err.message });
  }
});

// ============================================================================
// 2. ISAAC-ONLY IN-APP WHATSAPP MESSENGER HUB ENDPOINTS
// ============================================================================

// GET /api/whatsapp/status - Check gateway connection & QR code (Isaac Admin Only)
router.get('/status', authMiddleware, requireWhatsAppHubAdmin, async (req, res) => {
  try {
    const status = await whatsappService.getGatewayStatus();
    res.json(status);
  } catch (err) {
    res.status(500).json({ ready: false, error: err.message });
  }
});

// GET /api/whatsapp/conversations - Get merged WhatsApp conversations + Church Directory members (Isaac Admin Only)
router.get('/conversations', authMiddleware, requireWhatsAppHubAdmin, async (req, res) => {
  try {
    await whatsappService.ensureWhatsAppTable(defaultDb);

    // 1. Fetch all active church directory members with their upcoming service assignment (if any)
    const membersRes = await defaultDb.query(`
      SELECT m.id, m.name, m.phone, m.email, m.roles, m.ministry, m.status, m.role,
             a.service_id AS upcoming_service_id,
             a.position_id AS upcoming_position_id,
             a.status AS upcoming_assignment_status,
             p.name AS upcoming_position_name,
             s.service_date AS upcoming_service_date,
             s.service_time AS upcoming_service_time,
             s.service_type AS upcoming_service_type
      FROM musicians m
      LEFT JOIN LATERAL (
        SELECT asg.service_id, asg.position_id, asg.status
        FROM assignments asg
        JOIN services srv ON srv.id = asg.service_id
        WHERE asg.musician_id = m.id
          AND asg.role_slot = 'primary'
          AND srv.service_date >= CURRENT_DATE - INTERVAL '1 day'
        ORDER BY srv.service_date ASC
        LIMIT 1
      ) a ON true
      LEFT JOIN positions_template p ON p.id = a.position_id
      LEFT JOIN services s ON s.id = a.service_id
      WHERE m.active = true
      ORDER BY m.name ASC
    `);

    // 2. Fetch latest persisted message per chat_jid from whatsapp_messages
    const dbChatsRes = await defaultDb.query(`
      SELECT DISTINCT ON (chat_jid)
        chat_jid, phone, contact_name, musician_id, service_id, direction, message_type, body, status, created_at
      FROM whatsapp_messages
      ORDER BY chat_jid, created_at DESC
    `);

    // 3. Fetch live chats from whatsapp-gateway (if connected)
    const liveChats = await whatsappService.getChats();

    // Map by normalized JID or phone tail
    const conversationsMap = new Map();

    // Seed with Church Directory members who have phone numbers
    for (const member of membersRes.rows) {
      const jid = whatsappService.formatWhatsAppJid(member.phone);
      if (!jid) continue;
      conversationsMap.set(jid, {
        jid,
        phone: member.phone,
        cleanPhone: whatsappService.normalizePhoneDigits(member.phone),
        name: member.name,
        isGroup: false,
        isChurchMember: true,
        musicianId: member.id,
        ministry: member.ministry || 'Worship Team',
        roles: member.roles || [],
        memberRole: member.role,
        upcomingAssignment: member.upcoming_service_id
          ? {
              serviceId: member.upcoming_service_id,
              positionId: member.upcoming_position_id,
              positionName: member.upcoming_position_name,
              status: member.upcoming_assignment_status,
              serviceDate: member.upcoming_service_date,
              serviceTime: member.upcoming_service_time,
              serviceType: member.upcoming_service_type,
            }
          : null,
        unreadCount: 0,
        lastMessage: null,
        timestamp: 0,
      });
    }

    // Merge DB message summaries
    for (const row of dbChatsRes.rows) {
      const jid = row.chat_jid;
      const existing = conversationsMap.get(jid);
      const ts = row.created_at ? new Date(row.created_at).getTime() : 0;
      const msgSummary = {
        body: row.body,
        fromMe: row.direction === 'outbound',
        messageType: row.message_type,
        timestamp: ts,
      };

      if (existing) {
        if (ts >= (existing.timestamp || 0)) {
          existing.lastMessage = msgSummary;
          existing.timestamp = ts;
        }
      } else {
        conversationsMap.set(jid, {
          jid,
          phone: row.phone || jid.split('@')[0],
          cleanPhone: whatsappService.normalizePhoneDigits(row.phone || jid),
          name: row.contact_name || row.phone || jid.split('@')[0],
          isGroup: jid.endsWith('@g.us'),
          isChurchMember: Boolean(row.musician_id),
          musicianId: row.musician_id || null,
          ministry: null,
          roles: [],
          upcomingAssignment: null,
          unreadCount: 0,
          lastMessage: msgSummary,
          timestamp: ts,
        });
      }
    }

    // Merge live chats from WhatsApp Gateway
    for (const chat of liveChats) {
      const jid = chat.jid;
      if (!jid) continue;

      // Also check if phone tail matches an existing church member key
      let matchedKey = conversationsMap.has(jid) ? jid : null;
      if (!matchedKey && !chat.isGroup && chat.phone) {
        const tail = chat.phone.slice(-8);
        for (const [k, v] of conversationsMap.entries()) {
          if (v.cleanPhone && v.cleanPhone.slice(-8) === tail) {
            matchedKey = k;
            break;
          }
        }
      }

      const targetKey = matchedKey || jid;
      const existing = conversationsMap.get(targetKey);
      const liveTs = chat.lastMessage?.timestamp || chat.timestamp || 0;

      if (existing) {
        existing.unreadCount = chat.unreadCount || existing.unreadCount || 0;
        if (chat.lastMessage && liveTs >= (existing.timestamp || 0)) {
          existing.lastMessage = chat.lastMessage;
          existing.timestamp = liveTs;
        }
      } else {
        conversationsMap.set(targetKey, {
          jid,
          phone: chat.phone || (chat.isGroup ? '' : jid.split('@')[0]),
          cleanPhone: chat.phone || '',
          name: chat.name || chat.phone || jid,
          isGroup: Boolean(chat.isGroup),
          isChurchMember: false,
          musicianId: null,
          ministry: null,
          roles: [],
          upcomingAssignment: null,
          unreadCount: chat.unreadCount || 0,
          lastMessage: chat.lastMessage || null,
          timestamp: liveTs,
        });
      }
    }

    const conversations = Array.from(conversationsMap.values()).sort((a, b) => {
      if ((b.timestamp || 0) !== (a.timestamp || 0)) {
        return (b.timestamp || 0) - (a.timestamp || 0);
      }
      return String(a.name || '').localeCompare(String(b.name || ''));
    });

    res.json({ conversations });
  } catch (err) {
    console.error('[WhatsApp Conversations Error]:', err);
    res.status(500).json({ error: 'Failed to load WhatsApp conversations' });
  }
});

// GET /api/whatsapp/conversations/:jid/messages - Fetch merged chat thread (Isaac Admin Only)
router.get('/conversations/:jid/messages', authMiddleware, requireWhatsAppHubAdmin, async (req, res) => {
  try {
    await whatsappService.ensureWhatsAppTable(defaultDb);
    const rawJid = decodeURIComponent(req.params.jid || '');
    const targetJid = whatsappService.formatWhatsAppJid(rawJid);
    if (!targetJid) {
      return res.status(400).json({ error: 'Invalid chat JID or phone number' });
    }

    const cleanDigits = whatsappService.normalizePhoneDigits(targetJid);
    const tail = cleanDigits.length >= 8 ? cleanDigits.slice(-8) : cleanDigits;

    // 1. Fetch persisted messages from PostgreSQL
    const dbMsgsRes = await defaultDb.query(
      `SELECT wm.*, s.service_date, s.service_type, p.name AS position_name
       FROM whatsapp_messages wm
       LEFT JOIN services s ON s.id = wm.service_id
       LEFT JOIN positions_template p ON p.id = wm.position_id
       WHERE wm.chat_jid = $1
          OR ($2 != '' AND wm.phone LIKE '%' || $2)
       ORDER BY wm.created_at ASC
       LIMIT 200`,
      [targetJid, tail]
    );

    // 2. Fetch live messages from WhatsApp Gateway (if connected)
    const liveMsgs = await whatsappService.getChatMessages(targetJid, 80);

    // Merge and deduplicate by wa_message_id or (direction + body + close timestamp)
    const byWaId = new Map();
    const merged = [];

    for (const row of dbMsgsRes.rows) {
      const item = {
        id: row.id,
        wa_message_id: row.wa_message_id,
        chat_jid: row.chat_jid,
        direction: row.direction,
        message_type: row.message_type,
        body: row.body,
        status: row.status,
        service_id: row.service_id,
        service_date: row.service_date || null,
        service_type: row.service_type || null,
        position_name: row.position_name || row.metadata?.positionName || null,
        timestamp: row.created_at ? new Date(row.created_at).getTime() : Date.now(),
      };
      if (row.wa_message_id) {
        byWaId.set(row.wa_message_id, item);
      }
      merged.push(item);
    }

    for (const lMsg of liveMsgs) {
      if (!lMsg.body) continue;
      if (lMsg.wa_message_id && byWaId.has(lMsg.wa_message_id)) {
        continue;
      }
      // Check if an identical message body & direction exists within 15 seconds in merged
      const isDuplicate = merged.some(
        (m) =>
          m.direction === lMsg.direction &&
          m.body.trim() === lMsg.body.trim() &&
          Math.abs((m.timestamp || 0) - (lMsg.timestamp || 0)) < 15000
      );
      if (!isDuplicate) {
        merged.push({
          id: lMsg.wa_message_id || `live-${lMsg.timestamp}-${Math.random()}`,
          wa_message_id: lMsg.wa_message_id,
          chat_jid: targetJid,
          direction: lMsg.direction,
          message_type: 'chat',
          body: lMsg.body,
          status: 'delivered',
          timestamp: lMsg.timestamp || Date.now(),
        });
      }
    }

    merged.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));

    // Mark chat as read asynchronously
    whatsappService.markChatRead(targetJid).catch(() => {});

    res.json({ jid: targetJid, messages: merged });
  } catch (err) {
    console.error('[WhatsApp Messages Error]:', err);
    res.status(500).json({ error: 'Failed to load chat messages' });
  }
});

// POST /api/whatsapp/send - Send direct WhatsApp message from Isaac's In-App WhatsApp Hub
router.post('/send', authMiddleware, requireWhatsAppHubAdmin, async (req, res) => {
  const { to, musician_id, text, service_id, position_id, message_type = 'chat' } = req.body || {};

  if (!text || !String(text).trim()) {
    return res.status(400).json({ error: 'Message text is required' });
  }

  try {
    let targetPhoneOrJid = to;
    let musician = null;

    if (musician_id) {
      const mRes = await defaultDb.query('SELECT * FROM musicians WHERE id = $1 LIMIT 1', [musician_id]);
      if (mRes.rows.length > 0) {
        musician = mRes.rows[0];
        if (!targetPhoneOrJid) {
          targetPhoneOrJid = musician.phone;
        }
      }
    }

    if (!targetPhoneOrJid) {
      return res.status(400).json({ error: 'Recipient phone number or JID is required' });
    }

    const sendRes = await whatsappService.sendMessage(targetPhoneOrJid, String(text).trim(), {
      dbClient: defaultDb,
      contactName: musician?.name || null,
      musicianId: musician?.id || musician_id || null,
      serviceId: service_id || null,
      positionId: position_id || null,
      messageType: message_type,
      metadata: { sentBy: req.user.name || 'Isaac' },
    });

    if (!sendRes.success) {
      return res.status(502).json({
        success: false,
        error: sendRes.error || 'WhatsApp Gateway failed to deliver message',
      });
    }

    res.json({
      success: true,
      sent_to: whatsappService.formatWhatsAppJid(targetPhoneOrJid),
      message_id: sendRes.data?.message_id || null,
    });
  } catch (err) {
    console.error('[WhatsApp Direct Send Error]:', err);
    res.status(500).json({ error: 'Failed to send WhatsApp message' });
  }
});

module.exports = router;
module.exports.isWhatsAppHubAdmin = isWhatsAppHubAdmin;
module.exports.requireWhatsAppHubAdmin = requireWhatsAppHubAdmin;
module.exports.isIsaacAdmin = isWhatsAppHubAdmin;
module.exports.requireIsaacAdmin = requireWhatsAppHubAdmin;
module.exports.matchMusicianByPhone = matchMusicianByPhone;
module.exports.findTargetAssignmentForReply = findTargetAssignmentForReply;
module.exports.processInboundWhatsAppWebhook = processInboundWhatsAppWebhook;
