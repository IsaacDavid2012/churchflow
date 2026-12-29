const crypto = require('crypto');
const whatsappService = require('./whatsappService');
const { computeFairnessRankings, matchesRole, autoShuffleService } = require('./shuffleService');

let sessionTableInitialized = false;

/**
 * Ensure whatsapp_leader_sessions table exists
 */
async function ensureLeaderSessionTable(dbClient) {
  if (sessionTableInitialized) return;
  try {
    await dbClient.query(`
      CREATE TABLE IF NOT EXISTS whatsapp_leader_sessions (
          musician_id UUID PRIMARY KEY REFERENCES musicians(id) ON DELETE CASCADE,
          phone VARCHAR(50),
          step VARCHAR(60) NOT NULL DEFAULT 'idle',
          state JSONB DEFAULT '{}'::jsonb,
          updated_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    sessionTableInitialized = true;
  } catch (_) {}
}

/**
 * Check if a musician is an Admin, Pastor, Manager, or Ministry Leader
 */
async function getLeaderPrivilege(dbClient, musician) {
  if (!musician || !musician.id) return { isAuthorized: false, roleTitle: null };

  const mRole = String(musician.role || '').toLowerCase();
  const mStatus = String(musician.status || '').toLowerCase();

  if (mRole === 'admin') return { isAuthorized: true, roleTitle: 'Admin' };
  if (mRole === 'pastor') return { isAuthorized: true, roleTitle: 'Pastor' };
  if (mRole === 'manager' || mRole === 'leader' || mStatus === 'leader') {
    return { isAuthorized: true, roleTitle: 'Leader' };
  }

  // Check linked user account role
  try {
    const uRes = await dbClient.query(
      `SELECT role FROM users
       WHERE id = $1
          OR (email IS NOT NULL AND LOWER(email) = LOWER($2))
          OR LOWER(name) = LOWER($3)
       LIMIT 1`,
      [musician.user_id || null, musician.email || '', musician.name || '']
    );
    if (uRes.rows.length > 0) {
      const uRole = String(uRes.rows[0].role || '').toLowerCase();
      if (['admin', 'pastor', 'manager', 'leader'].includes(uRole)) {
        return {
          isAuthorized: true,
          roleTitle: uRole.charAt(0).toUpperCase() + uRole.slice(1),
        };
      }
    }
  } catch (_) {}

  // Check if assigned as leader_id of any Ministry in groups
  try {
    const gRes = await dbClient.query(
      'SELECT name FROM groups WHERE leader_id = $1 OR LOWER(leader_name) = LOWER($2) LIMIT 1',
      [musician.id, musician.name || '']
    );
    if (gRes.rows.length > 0) {
      return { isAuthorized: true, roleTitle: `${gRes.rows[0].name} Leader` };
    }
  } catch (_) {}

  return { isAuthorized: false, roleTitle: null };
}

/**
 * Load or initialize leader session state
 */
async function getLeaderSession(dbClient, musicianId) {
  await ensureLeaderSessionTable(dbClient);
  try {
    const res = await dbClient.query(
      'SELECT * FROM whatsapp_leader_sessions WHERE musician_id = $1 LIMIT 1',
      [musicianId]
    );
    if (res.rows.length > 0) {
      return {
        step: res.rows[0].step || 'idle',
        state: res.rows[0].state || {},
      };
    }
  } catch (_) {}
  return { step: 'idle', state: {} };
}

/**
 * Save leader session state
 */
async function saveLeaderSession(dbClient, musician, step = 'idle', state = {}) {
  await ensureLeaderSessionTable(dbClient);
  try {
    await dbClient.query(
      `INSERT INTO whatsapp_leader_sessions (musician_id, phone, step, state, updated_at)
       VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT (musician_id)
       DO UPDATE SET phone = EXCLUDED.phone, step = EXCLUDED.step, state = EXCLUDED.state, updated_at = NOW()`,
      [musician.id, musician.phone || null, step, JSON.stringify(state || {})]
    );
  } catch (err) {
    console.warn('[Leader Session Save Warning]:', err.message);
  }
}

/**
 * Format any person's name into clean Title Case (e.g. "Yovaan saravanakumar" -> "Yovaan Saravanakumar")
 */
function formatPersonName(rawName) {
  if (!rawName) return '';
  return String(rawName)
    .trim()
    .split(/\s+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ');
}

/**
 * Role emoji helper for clean, professional WhatsApp message formatting
 */
function getRoleEmoji(positionName) {
  const p = String(positionName || '').toLowerCase();
  if (p.includes('camera')) return '🎥';
  if (p.includes('obs') || p.includes('stream')) return '💻';
  if (p.includes('pp7') || p.includes('slide')) return '🖥️';
  if (p.includes('photo')) return '📸';
  if (p.includes('sound') || p.includes('audio')) return '🔊';
  if (p.includes('worship leader')) return '🎤';
  if (p.includes('vocal') || p.includes('backup')) return '🎙️';
  if (p.includes('drum')) return '🥁';
  if (p.includes('bass') || p.includes('guitar')) return '🎸';
  if (p.includes('piano') || p.includes('key')) return '🎹';
  return '🔹';
}

/**
 * Compute upcoming Sunday's date as YYYY-MM-DD (using Malaysia UTC+8 timezone so Sunday morning is accurate)
 */
function getNextSundayDateString() {
  const now = new Date(Date.now() + 8 * 3600 * 1000);
  const day = now.getUTCDay(); // 0 = Sun
  const daysUntilSunday = day === 0 ? 7 : 7 - day;
  const target = new Date(now.getTime() + daysUntilSunday * 86400000);
  return target.toISOString().slice(0, 10);
}

/**
 * Parse natural date input ("2026-12-06", "6 Dec", "Dec 6", "6/12", "This Sunday", "Next Sunday")
 */
function parseFlexibleDate(rawDateStr) {
  if (!rawDateStr) return getNextSundayDateString();
  const str = String(rawDateStr).trim();
  if (!str) return getNextSundayDateString();

  // Exact YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    return str;
  }

  const lower = str.toLowerCase();
  if (lower.includes('this sunday') || lower.includes('upcoming sunday') || lower === 'sunday') {
    return getNextSundayDateString();
  }
  if (lower.includes('next sunday')) {
    const base = new Date(getNextSundayDateString() + 'T00:00:00Z');
    const next = new Date(base.getTime() + 7 * 86400000);
    return next.toISOString().slice(0, 10);
  }

  // DD/MM/YYYY or DD/MM or D-M-YYYY
  const slashMatch = str.match(/^(\d{1,2})[\/\-](\d{1,2})(?:[\/\-](\d{2,4}))?$/);
  if (slashMatch) {
    const day = String(slashMatch[1]).padStart(2, '0');
    const month = String(slashMatch[2]).padStart(2, '0');
    let year = slashMatch[3] ? String(slashMatch[3]) : String(new Date().getFullYear());
    if (year.length === 2) year = '20' + year;
    return `${year}-${month}-${day}`;
  }

  // "6 Dec", "6 Dec 2026", "Dec 6", "December 6 2026"
  const months = {
    jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06',
    jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12',
  };
  const wordMatch1 = lower.match(/^(\d{1,2})\s+([a-z]{3,9})(?:\s+(\d{4}))?/);
  if (wordMatch1) {
    const day = String(wordMatch1[1]).padStart(2, '0');
    const mKey = wordMatch1[2].slice(0, 3);
    if (months[mKey]) {
      const year = wordMatch1[3] || String(new Date().getFullYear());
      return `${year}-${months[mKey]}-${day}`;
    }
  }
  const wordMatch2 = lower.match(/^([a-z]{3,9})\s+(\d{1,2})(?:,?\s+(\d{4}))?/);
  if (wordMatch2) {
    const mKey = wordMatch2[1].slice(0, 3);
    const day = String(wordMatch2[2]).padStart(2, '0');
    if (months[mKey]) {
      const year = wordMatch2[3] || String(new Date().getFullYear());
      return `${year}-${months[mKey]}-${day}`;
    }
  }

  const parsed = new Date(str);
  if (!isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return getNextSundayDateString();
}

/**
 * Levenshtein edit distance for typo-tolerant volunteer name matching
 */
function levenshteinDistance(a, b) {
  const s = String(a || '').toLowerCase();
  const t = String(b || '').toLowerCase();
  if (!s.length) return t.length;
  if (!t.length) return s.length;
  const dp = Array.from({ length: s.length + 1 }, () => new Array(t.length + 1).fill(0));
  for (let i = 0; i <= s.length; i++) dp[i][0] = i;
  for (let j = 0; j <= t.length; j++) dp[0][j] = j;
  for (let i = 1; i <= s.length; i++) {
    for (let j = 1; j <= t.length; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[s.length][t.length];
}

/**
 * Determine whether an incoming message from an Admin/Pastor/Leader is intended for the Command Center
 * rather than a personal "YES" / "NO" serving reply.
 *
 * CRITICAL RULE:
 * - "YES" / "NO" (case-insensitive) is ALWAYS reserved for personal serving invitations.
 * - Command Center uses "SEND" / "CONFIRM", numbers ("0", "1", "1A".."1D", "2".."6"), "Hi", "Menu", or templates.
 */
function isCommandCenterInput(trimmedBody, sessionStep = 'idle') {
  if (!trimmedBody) return false;
  const clean = String(trimmedBody).trim();
  const lower = clean.toLowerCase();

  // Strictly reserve YES and NO for personal serving RSVP replies
  if (lower === 'yes' || lower === 'no') {
    return false;
  }

  // If the leader is currently inside an active multi-step Command Center wizard, handle their input
  if (sessionStep && sessionStep !== 'idle') {
    return true;
  }

  // Explicit single-word or short commands
  const directCommands = new Set([
    'hi', 'hello', 'hey', 'menu', 'help', 'start', '0',
    '1', '1a', '1b', '1c', '1d', '2', '3', '4', '5', '6',
    'plan', 'status', 'edit', 'swap', 'send', 'confirm', 'cancel',
  ]);
  if (directCommands.has(lower)) {
    return true;
  }

  if (lower.startsWith('#plan') || lower.startsWith('assign ') || lower.startsWith('service:')) {
    return true;
  }

  // Multi-line message with ROLE: Name lines
  const lines = clean.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const colonLines = lines.filter((l) => l.includes(':'));
  if (colonLines.length >= 2) {
    return true;
  }

  return false;
}

/**
 * Fetch ordered positions and active musicians with fairness rankings
 */
async function loadPositionsAndRankedMusicians(dbClient, targetDate = null) {
  const posRes = await dbClient.query(
    'SELECT id, name, ministry, sort_order FROM positions_template ORDER BY sort_order ASC, name ASC'
  );
  const positions = posRes.rows;

  const refDate = targetDate || getNextSundayDateString();
  const rankedMusicians = await computeFairnessRankings(dbClient, refDate);

  // Assign stable 1-based directory numbers and clean Title-Cased names
  const numberedMusicians = rankedMusicians.map((m, idx) => ({
    ...m,
    name: formatPersonName(m.name),
    dirNumber: idx + 1,
  }));

  return { positions, musicians: numberedMusicians };
}

/**
 * Filter positions by template preset ('1a' = all, '1b' = media & sound, '1c' = worship, or custom IDs)
 */
function filterPositionsByMode(positions, mode = '1a', customPositionIds = null) {
  if (Array.isArray(customPositionIds) && customPositionIds.length > 0) {
    const idSet = new Set(customPositionIds);
    return positions.filter((p) => idSet.has(p.id));
  }

  const m = String(mode || '1a').toLowerCase();
  if (m === '1b') {
    return positions.filter((p) => {
      const min = String(p.ministry || '').toLowerCase();
      const name = String(p.name || '').toLowerCase();
      return (
        min.includes('media') ||
        min.includes('sound') ||
        name.includes('camera') ||
        name.includes('obs') ||
        name.includes('pp7') ||
        name.includes('photo') ||
        name.includes('sound')
      );
    });
  }

  if (m === '1c') {
    return positions.filter((p) => {
      const min = String(p.ministry || '').toLowerCase();
      const name = String(p.name || '').toLowerCase();
      const isMediaOrSound =
        min.includes('media') ||
        min.includes('sound') ||
        name.includes('camera') ||
        name.includes('obs') ||
        name.includes('pp7') ||
        name.includes('photo') ||
        name === 'sound';
      return !isMediaOrSound;
    });
  }

  return positions;
}

/**
 * Build the 2-bubble Plan Service response:
 * Bubble 1: Cleanly formatted, vertically listed Eligible Volunteers per Role (ONLY eligible people shown!)
 * Bubble 2: Clean Copy-Paste Blank Template (pre-filled with upcoming Sunday's date)
 */
function buildPlanTemplateMessages(
  selectedPositions,
  numberedMusicians,
  serviceDate = null,
  serviceType = 'Sunday Morning Celebration',
  serviceTime = '10:00 AM'
) {
  const dateStr = serviceDate || getNextSundayDateString();

  let cheatSheet =
    `🕊️ *CHURCHFLOW — ELIGIBLE VOLUNTEERS*\n` +
    `🗓️ *Target Date:* ${dateStr} (${serviceTime})\n` +
    `_(Ranked by Fairness — Least Recently Served First)_\n` +
    `───────────────────────\n\n`;

  for (const pos of selectedPositions) {
    const emoji = getRoleEmoji(pos.name);
    const qualified = numberedMusicians.filter((m) => matchesRole(pos.name, m.roles));
    cheatSheet += `${emoji} *${pos.name}*\n`;
    if (qualified.length > 0) {
      qualified.forEach((m, idx) => {
        cheatSheet += `   *${idx + 1}.* ${formatPersonName(m.name)}\n`;
      });
    } else {
      cheatSheet += `   _No eligible volunteers tagged_\n`;
    }
    cheatSheet += `\n`;
  }

  cheatSheet +=
    `───────────────────────\n` +
    `📋 *HOW TO SCHEDULE:*\n` +
    `1️⃣ *Copy* the template in the next message\n` +
    `2️⃣ *Paste* and type the *Name* (or *Role #1, #2...*, or *AUTO*) after each colon (:)\n` +
    `3️⃣ Leave unneeded roles blank and send!\n` +
    `💡 _Reply *0* anytime for Main Menu._`;

  let templateBubble = `SERVICE: ${serviceType}\n`;
  templateBubble += `DATE: ${dateStr}\n`;
  templateBubble += `TIME: ${serviceTime}\n\n`;
  for (const pos of selectedPositions) {
    templateBubble += `${pos.name}: \n`;
  }

  return [cheatSheet, templateBubble.trim()];
}

/**
 * Match a role label from a template line against `positions_template`
 */
function resolvePositionFromLabel(positions, rawLabel) {
  const clean = String(rawLabel || '').trim().toLowerCase();
  if (!clean) return null;

  // 1. Exact case-insensitive match
  const exact = positions.find((p) => p.name.trim().toLowerCase() === clean);
  if (exact) return exact;

  // 2. Partial or normalized match
  return (
    positions.find((p) => {
      const pLower = p.name.trim().toLowerCase();
      return pLower === clean || pLower.includes(clean) || clean.includes(pLower);
    }) || null
  );
}

/**
 * Resolve a volunteer from a template input ("Joel", "Tushal", "1", "#2", "[2]", "Daniel")
 * Strictly restricts matching to volunteers eligible for `positionName`!
 */
function resolveMusicianFromInput(rawInput, positionName, numberedMusicians, assignedIds = new Set()) {
  const clean = String(rawInput || '').trim();
  if (!clean) return { type: 'blank' };

  // Strictly filter to ONLY volunteers eligible for this specific role
  const eligibleMusicians = numberedMusicians.filter((m) => matchesRole(positionName, m.roles));

  const lower = clean.toLowerCase();
  if (lower === 'auto' || lower === 'shuffle') {
    const candidate =
      eligibleMusicians.find((m) => !assignedIds.has(m.id)) || eligibleMusicians[0] || null;
    if (candidate) {
      return { type: 'matched', musician: candidate, autoPicked: true };
    }
    return { type: 'tbd' };
  }

  if (['tbd', 'open', 'vacant', 'none', '-'].includes(lower)) {
    return { type: 'tbd' };
  }

  // 1. Check if input is a Role List number ("1", "2", "#2", "[2]")
  const numMatch = clean.match(/^[\[#]?(\d+)[\].]?$/);
  if (numMatch) {
    const num = parseInt(numMatch[1], 10);
    // Primary: 1-based index within this role's eligible list!
    if (num >= 1 && num <= eligibleMusicians.length) {
      return { type: 'matched', musician: eligibleMusicians[num - 1] };
    }
    // Fallback: global directory number if that person is eligible for this role
    const byGlobalNum = eligibleMusicians.find((m) => m.dirNumber === num);
    if (byGlobalNum) {
      return { type: 'matched', musician: byGlobalNum };
    }
    return {
      type: 'unrecognized',
      rawInput: `${clean} (Please pick 1–${eligibleMusicians.length} from ${positionName})`,
    };
  }

  // 2. Exact full name match among eligible volunteers
  const exactFull = eligibleMusicians.filter((m) => m.name.trim().toLowerCase() === lower);
  if (exactFull.length === 1) {
    return { type: 'matched', musician: exactFull[0] };
  }

  // 3. Exact first-name or prefix match among eligible volunteers
  const firstMatches = eligibleMusicians.filter((m) => {
    const fullLower = m.name.trim().toLowerCase();
    const firstWord = fullLower.split(/\s+/)[0];
    return firstWord === lower || fullLower.startsWith(lower + ' ') || fullLower.includes(lower);
  });

  if (firstMatches.length === 1) {
    return { type: 'matched', musician: firstMatches[0] };
  }

  if (firstMatches.length > 1) {
    return {
      type: 'ambiguous',
      candidates: firstMatches,
      rawInput: clean,
    };
  }

  // 4. Typo-tolerant Fuzzy Match among eligible volunteers (Levenshtein distance <= 2)
  let bestCandidate = null;
  let bestDist = 99;
  for (const m of eligibleMusicians) {
    const fullLower = m.name.trim().toLowerCase();
    const firstWord = fullLower.split(/\s+/)[0];
    const dFirst = levenshteinDistance(lower, firstWord);
    const dFull = levenshteinDistance(lower, fullLower);
    const d = Math.min(dFirst, dFull);
    if (d <= 2 && d < bestDist) {
      bestDist = d;
      bestCandidate = m;
    }
  }

  if (bestCandidate) {
    return { type: 'matched', musician: bestCandidate, fuzzyMatched: true };
  }

  // Check if they typed a valid person's name who is simply NOT eligible for this specific role
  const inDirectoryButIneligible = numberedMusicians.find((m) => {
    const fullLower = m.name.trim().toLowerCase();
    const firstWord = fullLower.split(/\s+/)[0];
    return fullLower === lower || firstWord === lower;
  });

  if (inDirectoryButIneligible) {
    return {
      type: 'unrecognized',
      rawInput: `${inDirectoryButIneligible.name} (Not tagged for ${positionName})`,
    };
  }

  return { type: 'unrecognized', rawInput: clean };
}

/**
 * Format a draft preview message before sending out WhatsApp invites
 */
function formatDraftPreviewMessage(draft) {
  let msg =
    `📋 *PREVIEW SCHEDULE — PLEASE CONFIRM*\n` +
    `🗓️ *${draft.serviceType}*\n` +
    `⏰ *${draft.serviceDate} at ${draft.serviceTime}*\n`;
  if (draft.theme) {
    msg += `🎯 *Theme:* "${draft.theme}"\n`;
  }
  msg += `───────────────────────\n\n`;

  let inviteCount = 0;
  for (const slot of draft.slots) {
    const emoji = getRoleEmoji(slot.positionName);
    const cleanName = formatPersonName(slot.musicianName);
    if (slot.musicianId) {
      const autoTag = slot.autoPicked ? ' _(Auto-Picked)_' : '';
      if (slot.isSelfLeader) {
        msg += `${emoji} *${slot.positionName}*\n   → *${cleanName}*${autoTag} (✅ Self-Confirmed)\n\n`;
      } else {
        inviteCount++;
        msg += `${emoji} *${slot.positionName}*\n   → *${cleanName}*${autoTag} (⏳ Will send invite)\n\n`;
      }
    } else if (slot.keepVacant) {
      msg += `${emoji} *${slot.positionName}*\n   → _Open / TBD_\n\n`;
    }
  }

  if (draft.unrecognized && draft.unrecognized.length > 0) {
    msg += `⚠️ *Not Eligible / Unmatched:*\n`;
    for (const u of draft.unrecognized) {
      msg += `   • *${u.positionName}*: "${u.rawInput}"\n`;
    }
    msg += `\n`;
  }

  msg +=
    `───────────────────────\n` +
    `👉 Reply *SEND* (or *CONFIRM*) to save and dispatch WhatsApp invites to *${inviteCount}* volunteer${inviteCount === 1 ? '' : 's'}!\n` +
    `✏️ _Want to change anything? Just edit and paste the list again._\n` +
    `💡 _Reply *0* for Main Menu._`;

  return msg;
}

/**
 * Execute a confirmed draft: create/update the service, save assignments, and send invites ONLY to new/changed volunteers
 */
async function commitDraftAndSendInvites(dbClient, leaderMusician, draft) {
  const { serviceDate, serviceTime, serviceType, theme, slots } = draft;
  const activePositionIds = slots.map((s) => s.positionId);

  // 1. Check if a service already exists on that date & time (or date)
  const existingSrvRes = await dbClient.query(
    'SELECT * FROM services WHERE service_date = $1 ORDER BY created_at DESC LIMIT 1',
    [serviceDate]
  );

  let service;
  if (existingSrvRes.rows.length > 0) {
    const srvId = existingSrvRes.rows[0].id;
    const updRes = await dbClient.query(
      `UPDATE services
       SET service_type = $1,
           service_time = $2,
           theme = COALESCE($3, theme),
           position_ids = $4,
           status = CASE WHEN status = 'draft' THEN 'rostered' ELSE status END,
           updated_at = NOW()
       WHERE id = $5
       RETURNING *`,
      [serviceType, serviceTime, theme || null, activePositionIds, srvId]
    );
    service = updRes.rows[0];
  } else {
    const token = crypto.randomBytes(16).toString('hex');
    const insRes = await dbClient.query(
      `INSERT INTO services (service_date, service_time, service_type, theme, token, status, position_ids)
       VALUES ($1, $2, $3, $4, $5, 'rostered', $6)
       RETURNING *`,
      [serviceDate, serviceTime, serviceType, theme || null, token, activePositionIds]
    );
    service = insRes.rows[0];
  }

  // 2. Load current assignments for this service so we ONLY notify newly assigned or changed people!
  const currentAssignRes = await dbClient.query(
    `SELECT position_id, musician_id, status FROM assignments WHERE service_id = $1 AND role_slot = 'primary'`,
    [service.id]
  );
  const currentByPos = new Map();
  for (const r of currentAssignRes.rows) {
    currentByPos.set(r.position_id, r);
  }

  // Remove any primary assignments for positions that were excluded from this service
  if (activePositionIds.length > 0) {
    await dbClient.query(
      `DELETE FROM assignments WHERE service_id = $1 AND NOT (position_id = ANY($2::uuid[]))`,
      [service.id, activePositionIds]
    );
  }

  const notifiedList = [];
  const unchangedList = [];
  const selfConfirmedList = [];
  const openList = [];

  for (const slot of slots) {
    const prev = currentByPos.get(slot.positionId);

    if (!slot.musicianId) {
      await dbClient.query(
        `INSERT INTO assignments (service_id, position_id, musician_id, role_slot, status, assigned_at)
         VALUES ($1, $2, NULL, 'primary', 'pending', NOW())
         ON CONFLICT (service_id, position_id, role_slot)
         DO UPDATE SET musician_id = NULL, status = 'pending', assigned_at = NOW()`,
        [service.id, slot.positionId]
      );
      openList.push(slot.positionName);
      continue;
    }

    // If the leader assigned themselves, mark them confirmed automatically without sending a self-invite!
    if (slot.isSelfLeader) {
      await dbClient.query(
        `INSERT INTO assignments (service_id, position_id, musician_id, role_slot, status, assigned_at)
         VALUES ($1, $2, $3, 'primary', 'confirmed', NOW())
         ON CONFLICT (service_id, position_id, role_slot)
         DO UPDATE SET musician_id = EXCLUDED.musician_id, status = 'confirmed', assigned_at = NOW()`,
        [service.id, slot.positionId, slot.musicianId]
      );
      selfConfirmedList.push({ positionName: slot.positionName, musicianName: slot.musicianName });
      continue;
    }

    const isSamePerson = prev && prev.musician_id === slot.musicianId && prev.status !== 'declined';
    if (isSamePerson) {
      unchangedList.push({
        positionName: slot.positionName,
        musicianName: slot.musicianName,
        status: prev.status,
      });
      continue;
    }

    // New or changed assignment -> set to 'pending' and clear stale availability
    await dbClient.query('DELETE FROM availability WHERE service_id = $1 AND musician_id = $2', [
      service.id,
      slot.musicianId,
    ]);

    await dbClient.query(
      `INSERT INTO assignments (service_id, position_id, musician_id, role_slot, status, assigned_at)
       VALUES ($1, $2, $3, 'primary', 'pending', NOW())
       ON CONFLICT (service_id, position_id, role_slot)
       DO UPDATE SET musician_id = EXCLUDED.musician_id, status = 'pending', assigned_at = NOW()`,
      [service.id, slot.positionId, slot.musicianId]
    );

    if (slot.musicianPhone) {
      await whatsappService.sendVolunteerRsvpInvite({
        musician: { id: slot.musicianId, name: slot.musicianName, phone: slot.musicianPhone },
        service,
        positionName: slot.positionName,
        positionId: slot.positionId,
        dbClient,
      });
      notifiedList.push({ positionName: slot.positionName, musicianName: slot.musicianName });
    } else {
      notifiedList.push({
        positionName: slot.positionName,
        musicianName: `${slot.musicianName} (No phone on record)`,
      });
    }
  }

  // Log in notifications_log with the leader's phone so live YES/NO updates come back to this leader
  await dbClient.query(
    `INSERT INTO notifications_log (service_id, type, message, metadata)
     VALUES ($1, 'whatsapp_command_plan', $2, $3)`,
    [
      service.id,
      `Service planned via WhatsApp Command Center by ${leaderMusician.name} (${notifiedList.length} invites sent).`,
      JSON.stringify({
        leaderMusicianId: leaderMusician.id,
        leaderName: leaderMusician.name,
        leaderPhone: leaderMusician.phone,
        notifiedCount: notifiedList.length,
      }),
    ]
  );

  let summary =
    `✅ *Service Saved & WhatsApp Invites Sent!*\n` +
    `🗓️ *${service.service_type}*\n` +
    `⏰ *${service.service_date} at ${service.service_time}*\n` +
    `───────────────────────\n\n`;

  if (notifiedList.length > 0) {
    summary += `📤 *WhatsApp Invites Sent (⏳ Pending YES/NO):*\n`;
    for (const item of notifiedList) {
      summary += `   • *${item.positionName}* → *${formatPersonName(item.musicianName)}*\n`;
    }
    summary += `\n`;
  }

  if (selfConfirmedList.length > 0) {
    summary += `✅ *Self-Assigned & Confirmed:*\n`;
    for (const item of selfConfirmedList) {
      summary += `   • *${item.positionName}* → *${formatPersonName(item.musicianName)}*\n`;
    }
    summary += `\n`;
  }

  if (unchangedList.length > 0) {
    summary += `🔒 *Unchanged (Not Re-Messaged):*\n`;
    for (const item of unchangedList) {
      const icon = item.status === 'confirmed' ? '✅' : '⏳';
      summary += `   • *${item.positionName}* → *${formatPersonName(item.musicianName)}* (${icon} ${item.status})\n`;
    }
    summary += `\n`;
  }

  if (openList.length > 0) {
    summary += `⚪ *Open / TBD Roles:* ${openList.join(', ')}\n\n`;
  }

  summary +=
    `───────────────────────\n` +
    `🔔 You will receive instant WhatsApp updates here as each person replies *YES* or *NO*!\n` +
    `💡 _Reply *2* to check status, *3* to change 1 person, or *0* for Main Menu._`;

  return { service, summary, notifiedCount: notifiedList.length };
}

/**
 * Parse a pasted SERVICE/ROLE template into a structured draft (or ambiguity prompt)
 */
async function parsePastedTemplate(dbClient, leaderMusician, rawText) {
  const lines = String(rawText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#') && !l.startsWith('['));

  let serviceType = 'Sunday Morning Celebration';
  let serviceDate = getNextSundayDateString();
  let serviceTime = '10:00 AM';
  let theme = '';
  const roleLines = [];

  for (const line of lines) {
    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) continue;
    const key = line.slice(0, colonIdx).trim();
    const val = line.slice(colonIdx + 1).trim();
    const keyLower = key.toLowerCase();

    if (keyLower === 'service' || keyLower === 'service type') {
      if (val) serviceType = val;
    } else if (keyLower === 'date') {
      if (val) serviceDate = parseFlexibleDate(val);
    } else if (keyLower === 'time') {
      if (val) serviceTime = val;
    } else if (keyLower === 'theme') {
      if (val) theme = val;
    } else {
      roleLines.push({ key, val });
    }
  }

  const { positions, musicians } = await loadPositionsAndRankedMusicians(dbClient, serviceDate);

  const slots = [];
  const unrecognized = [];
  const ambiguities = [];
  const assignedMusicianIds = new Set();

  for (const { key, val } of roleLines) {
    const pos = resolvePositionFromLabel(positions, key);
    if (!pos) continue;

    const resolution = resolveMusicianFromInput(val, pos.name, musicians, assignedMusicianIds);
    if (resolution.type === 'blank') {
      // Blank roles are automatically excluded so leaders can create services with ONLY the roles they fill in!
      continue;
    }

    if (resolution.type === 'tbd') {
      slots.push({
        positionId: pos.id,
        positionName: pos.name,
        musicianId: null,
        musicianName: null,
        musicianPhone: null,
        keepVacant: true,
      });
    } else if (resolution.type === 'matched') {
      const m = resolution.musician;
      assignedMusicianIds.add(m.id);
      slots.push({
        positionId: pos.id,
        positionName: pos.name,
        musicianId: m.id,
        musicianName: m.name,
        musicianPhone: m.phone || null,
        autoPicked: Boolean(resolution.autoPicked),
        isSelfLeader: m.id === leaderMusician.id,
      });
    } else if (resolution.type === 'ambiguous') {
      ambiguities.push({
        positionId: pos.id,
        positionName: pos.name,
        rawInput: resolution.rawInput,
        candidates: resolution.candidates.map((c) => ({
          id: c.id,
          name: c.name,
          phone: c.phone || null,
        })),
      });
    } else if (resolution.type === 'unrecognized') {
      unrecognized.push({
        positionId: pos.id,
        positionName: pos.name,
        rawInput: resolution.rawInput,
      });
    }
  }

  return {
    draft: {
      serviceType,
      serviceDate,
      serviceTime,
      theme,
      slots,
      unrecognized,
    },
    ambiguities,
  };
}

/**
 * Main handler for Admin / Pastor / Leader WhatsApp Command Center messages
 */
async function handleLeaderCommand(dbClient, musician, privilege, rawText) {
  const clean = String(rawText || '').trim();
  const lower = clean.toLowerCase();
  const session = await getLeaderSession(dbClient, musician.id);

  // 0. Universal Escape Hatch: "0", "menu", "hi", "hello", "hey", "help", "cancel"
  if (['0', 'menu', 'hi', 'hello', 'hey', 'help', 'start', 'cancel'].includes(lower)) {
    await saveLeaderSession(dbClient, musician, 'idle', {});

    // Check if this leader ALSO has a pending personal serving assignment so we can mention it clearly
    const selfPendingRes = await dbClient.query(
      `SELECT s.service_date, s.service_type, p.name AS position_name
       FROM assignments a
       JOIN services s ON s.id = a.service_id
       JOIN positions_template p ON p.id = a.position_id
       WHERE a.musician_id = $1 AND a.status IN ('pending', 'promoted')
         AND s.service_date >= CURRENT_DATE - INTERVAL '1 day'
       ORDER BY a.assigned_at DESC LIMIT 1`,
      [musician.id]
    );

    let selfBanner = '';
    if (selfPendingRes.rows.length > 0) {
      const sp = selfPendingRes.rows[0];
      selfBanner = `\n🔔 _Note: You also have a personal serving invite for *${sp.position_name}* (${sp.service_date}). Reply *YES* or *NO* anytime to confirm/decline your own slot._\n`;
    }

    const menuMsg =
      `🕊️ *ChurchFlow WhatsApp Command Center*\n` +
      `Welcome, *${formatPersonName(musician.name)}* (${privilege.roleTitle})!\n` +
      `───────────────────────${selfBanner}\n` +
      `📅 *PLAN A SERVICE*\n` +
      `   *1A* — Full Service (All 17 Roles)\n` +
      `   *1B* — Media & Sound Only (7 Roles)\n` +
      `   *1C* — Worship Team Only (10 Roles)\n` +
      `   *1D* — Pick Specific Roles by Number\n\n` +
      `🛠️ *MANAGE & ROSTER*\n` +
      `   *2* — Check Upcoming Service Status\n` +
      `   *3* — Change 1 Person (3-Tap Picker)\n` +
      `   *4* — View Eligible Volunteers by Role\n` +
      `   *5* — Auto-Fill Empty Roles\n` +
      `   *6* — Finalise & Confirm Lineup\n` +
      `───────────────────────\n` +
      `👉 _Reply with a code above (e.g. *1B*, *1D*, *2*, *3*):_`;

    return { handled: true, isCommandCenter: true, autoReplies: [menuMsg] };
  }

  // ==========================================================================
  // ACTIVE WIZARD STEP A: Waiting for Custom Role Numbers ("1D")
  // ==========================================================================
  if (session.step === 'awaiting_custom_role_numbers') {
    const nums = (clean.match(/\d+/g) || []).map((n) => parseInt(n, 10));
    const { positions, musicians } = await loadPositionsAndRankedMusicians(dbClient);
    const pickedPositions = [];
    const seen = new Set();

    for (const n of nums) {
      const pos = positions[n - 1];
      if (pos && !seen.has(pos.id)) {
        seen.add(pos.id);
        pickedPositions.push(pos);
      }
    }

    if (pickedPositions.length === 0) {
      return {
        handled: true,
        isCommandCenter: true,
        autoReplies: [
          `⚠️ Please reply with one or more role numbers between *1* and *${positions.length}* (for example: *2 3 7*), or reply *0* for Main Menu.`,
        ],
      };
    }

    await saveLeaderSession(dbClient, musician, 'idle', {});
    const [cheatSheet, templateBubble] = buildPlanTemplateMessages(pickedPositions, musicians);
    return {
      handled: true,
      isCommandCenter: true,
      autoReplies: [cheatSheet, templateBubble],
    };
  }

  // ==========================================================================
  // ACTIVE WIZARD STEP B: Waiting for Duplicate-Name Disambiguation (A / B)
  // ==========================================================================
  if (session.step === 'awaiting_disambiguation' && session.state?.ambiguities?.length > 0) {
    const currentAmb = session.state.ambiguities[0];
    const remainingAmb = session.state.ambiguities.slice(1);
    const draft = session.state.draft;

    let chosen = null;
    const choiceUpper = clean.toUpperCase();
    if (/^[A-Z]$/.test(choiceUpper)) {
      const idx = choiceUpper.charCodeAt(0) - 65;
      chosen = currentAmb.candidates[idx] || null;
    } else if (/^\d+$/.test(clean)) {
      const idx = parseInt(clean, 10) - 1;
      chosen = currentAmb.candidates[idx] || null;
    }

    if (!chosen) {
      const optionsText = currentAmb.candidates
        .map((c, i) => `*${String.fromCharCode(65 + i)}* — ${c.name}`)
        .join('\n');
      return {
        handled: true,
        isCommandCenter: true,
        autoReplies: [
          `🤔 Please reply with the letter for *${currentAmb.positionName}*:\n${optionsText}\n\n💡 _Or reply *0* for Main Menu._`,
        ],
      };
    }

    draft.slots.push({
      positionId: currentAmb.positionId,
      positionName: currentAmb.positionName,
      musicianId: chosen.id,
      musicianName: chosen.name,
      musicianPhone: chosen.phone,
      isSelfLeader: chosen.id === musician.id,
    });

    if (remainingAmb.length > 0) {
      const nextAmb = remainingAmb[0];
      await saveLeaderSession(dbClient, musician, 'awaiting_disambiguation', {
        draft,
        ambiguities: remainingAmb,
      });
      const optionsText = nextAmb.candidates
        .map((c, i) => `*${String.fromCharCode(65 + i)}* — ${c.name}`)
        .join('\n');
      return {
        handled: true,
        isCommandCenter: true,
        autoReplies: [
          `🤔 For *${nextAmb.positionName}*, you wrote "${nextAmb.rawInput}". Which one did you mean?\n\n${optionsText}\n\n👉 _Reply with the letter (e.g. A or B):_`,
        ],
      };
    }

    await saveLeaderSession(dbClient, musician, 'awaiting_preview_send', { draft });
    return {
      handled: true,
      isCommandCenter: true,
      autoReplies: [formatDraftPreviewMessage(draft)],
    };
  }

  // ==========================================================================
  // ACTIVE WIZARD STEP C: Waiting for "SEND" / "CONFIRM" on Preview
  // ==========================================================================
  if (
    session.step === 'awaiting_preview_send' &&
    session.state?.draft &&
    ['send', 'confirm', '1', 'go'].includes(lower)
  ) {
    const draft = session.state.draft;
    await saveLeaderSession(dbClient, musician, 'idle', {});
    const { summary } = await commitDraftAndSendInvites(dbClient, musician, draft);
    return {
      handled: true,
      isCommandCenter: true,
      autoReplies: [summary],
    };
  }

  // ==========================================================================
  // ACTIVE WIZARD STEP D: 3-Tap "Change 1 Person" — Role Pick
  // ==========================================================================
  if (session.step === 'awaiting_swap_role_pick' && /^\d+$/.test(clean)) {
    const roleIdx = parseInt(clean, 10) - 1;
    const roleOptions = session.state?.roleOptions || [];
    const pickedRole = roleOptions[roleIdx];

    if (!pickedRole) {
      return {
        handled: true,
        isCommandCenter: true,
        autoReplies: [
          `⚠️ Please reply with a role number between *1* and *${roleOptions.length}*, or reply *0* for Main Menu.`,
        ],
      };
    }

    const { musicians } = await loadPositionsAndRankedMusicians(dbClient, session.state.serviceDate);
    // Strictly show ONLY people eligible for this specific role!
    const qualified = musicians.filter((m) => matchesRole(pickedRole.positionName, m.roles));

    const candidateOptions = qualified.map((m) => ({
      id: m.id,
      name: formatPersonName(m.name),
      phone: m.phone || null,
    }));

    await saveLeaderSession(dbClient, musician, 'awaiting_swap_person_pick', {
      serviceId: session.state.serviceId,
      serviceDate: session.state.serviceDate,
      serviceType: session.state.serviceType,
      pickedRole,
      candidateOptions,
    });

    const emoji = getRoleEmoji(pickedRole.positionName);
    let msg =
      `${emoji} *CHANGE ROLE: ${pickedRole.positionName}*\n` +
      `🗓️ *Date:* ${session.state.serviceDate}\n` +
      `👤 *Current:* ${formatPersonName(pickedRole.currentMusicianName) || 'Vacant'}\n` +
      `───────────────────────\n` +
      `*Eligible Volunteers (Fairness Order):*\n\n`;

    if (candidateOptions.length > 0) {
      candidateOptions.forEach((c, i) => {
        msg += `   *${i + 1}.* ${c.name}\n`;
      });
    } else {
      msg += `   _No eligible volunteers tagged for ${pickedRole.positionName}_\n`;
    }
    msg += `   *V.* ⚪ Leave Role Vacant\n\n`;
    msg += `───────────────────────\n`;
    msg += `👉 Reply with a number (*1–${candidateOptions.length}*), *V* for Vacant, or type an eligible name.\n`;
    msg += `💡 _Reply *0* for Main Menu._`;

    return {
      handled: true,
      isCommandCenter: true,
      autoReplies: [msg],
    };
  }

  // ==========================================================================
  // ACTIVE WIZARD STEP E: 3-Tap "Change 1 Person" — Person Pick
  // ==========================================================================
  if (session.step === 'awaiting_swap_person_pick' && session.state?.pickedRole) {
    const { serviceId, pickedRole, candidateOptions = [] } = session.state;
    const sRes = await dbClient.query('SELECT * FROM services WHERE id = $1', [serviceId]);
    const service = sRes.rows[0];
    if (!service) {
      await saveLeaderSession(dbClient, musician, 'idle', {});
      return {
        handled: true,
        isCommandCenter: true,
        autoReplies: [`⚠️ Service no longer exists. Reply *0* for Main Menu.`],
      };
    }

    if (lower === 'v' || lower === 'vacant' || lower === 'none') {
      await dbClient.query(
        `UPDATE assignments SET musician_id = NULL, status = 'pending', assigned_at = NOW()
         WHERE service_id = $1 AND position_id = $2 AND role_slot = 'primary'`,
        [service.id, pickedRole.positionId]
      );
      await saveLeaderSession(dbClient, musician, 'idle', {});
      return {
        handled: true,
        isCommandCenter: true,
        autoReplies: [
          `✅ *${pickedRole.positionName}* on *${service.service_date}* is now marked *Vacant*.\n💡 _Reply *3* to change another role or *0* for Main Menu._`,
        ],
      };
    }

    let chosenPerson = null;
    if (/^\d+$/.test(clean)) {
      const idx = parseInt(clean, 10) - 1;
      chosenPerson = candidateOptions[idx] || null;
    } else {
      const { musicians } = await loadPositionsAndRankedMusicians(dbClient, service.service_date);
      const res = resolveMusicianFromInput(clean, pickedRole.positionName, musicians);
      if (res.type === 'matched') {
        chosenPerson = {
          id: res.musician.id,
          name: res.musician.name,
          phone: res.musician.phone || null,
        };
      }
    }

    if (!chosenPerson) {
      return {
        handled: true,
        isCommandCenter: true,
        autoReplies: [
          `⚠️ Could not match "${clean}". Please reply with a number between *1* and *${candidateOptions.length}*, or reply *0* for Main Menu.`,
        ],
      };
    }

    const isSelf = chosenPerson.id === musician.id;
    const newStatus = isSelf ? 'confirmed' : 'pending';

    await dbClient.query('DELETE FROM availability WHERE service_id = $1 AND musician_id = $2', [
      service.id,
      chosenPerson.id,
    ]);

    await dbClient.query(
      `INSERT INTO assignments (service_id, position_id, musician_id, role_slot, status, assigned_at)
       VALUES ($1, $2, $3, 'primary', $4, NOW())
       ON CONFLICT (service_id, position_id, role_slot)
       DO UPDATE SET musician_id = EXCLUDED.musician_id, status = EXCLUDED.status, assigned_at = NOW()`,
      [service.id, pickedRole.positionId, chosenPerson.id, newStatus]
    );

    if (!isSelf && chosenPerson.phone) {
      await whatsappService.sendVolunteerRsvpInvite({
        musician: chosenPerson,
        service,
        positionName: pickedRole.positionName,
        positionId: pickedRole.positionId,
        dbClient,
      });
    }

    await saveLeaderSession(dbClient, musician, 'idle', {});

    const inviteNote = isSelf
      ? `(✅ Self-Confirmed)`
      : `(⏳ Sent WhatsApp YES/NO invite ONLY to ${chosenPerson.name})`;

    return {
      handled: true,
      isCommandCenter: true,
      autoReplies: [
        `✅ *Role Updated!*\n` +
          `🗓️ *${service.service_type}* (*${service.service_date}*)\n` +
          `───────────────────────\n` +
          `${getRoleEmoji(pickedRole.positionName)} *${pickedRole.positionName}* → *${formatPersonName(chosenPerson.name)}*\n` +
          `${inviteNote}\n\n` +
          `_No other volunteers were messaged._\n` +
          `💡 _Reply *3* to change another role, *2* to view full lineup, or *0* for Main Menu._`,
      ],
    };
  }

  // ==========================================================================
  // MENU OPTION 1 / 1A / 1B / 1C / 1D: Plan a Service
  // ==========================================================================
  if (lower === '1') {
    const subMenu =
      `📅 *Plan a New Service — Choose Your Template*\n\n` +
      `Reply with:\n` +
      `*1A* — Full Service (All 17 Roles)\n` +
      `*1B* — Media & Sound Team Only (7 Roles)\n` +
      `*1C* — Worship Team Only (10 Roles)\n` +
      `*1D* — 🎯 Pick Specific Roles by Number (Custom)\n\n` +
      `💡 _Reply *0* for Main Menu._`;
    return { handled: true, isCommandCenter: true, autoReplies: [subMenu] };
  }

  if (['1a', '1b', '1c'].includes(lower)) {
    const { positions, musicians } = await loadPositionsAndRankedMusicians(dbClient);
    const filteredPositions = filterPositionsByMode(positions, lower);
    const [cheatSheet, templateBubble] = buildPlanTemplateMessages(filteredPositions, musicians);
    return {
      handled: true,
      isCommandCenter: true,
      autoReplies: [cheatSheet, templateBubble],
    };
  }

  if (lower === '1d') {
    const { positions } = await loadPositionsAndRankedMusicians(dbClient);
    await saveLeaderSession(dbClient, musician, 'awaiting_custom_role_numbers', {});

    let msg = `🎯 *Pick Only the Roles You Need for This Service*\n`;
    msg += `Reply with the role numbers separated by spaces or commas (e.g. *2 3 7*):\n\n`;
    positions.forEach((p, idx) => {
      msg += `*${idx + 1}* — ${p.name} _(${p.ministry})_\n`;
    });
    msg += `\n💡 _Reply *0* for Main Menu._`;

    return {
      handled: true,
      isCommandCenter: true,
      autoReplies: [msg],
    };
  }

  // ==========================================================================
  // MENU OPTION 2: View Upcoming Services & Confirmation Status
  // ==========================================================================
  if (lower === '2' || lower === 'status') {
    const srvRes = await dbClient.query(
      `SELECT * FROM services
       WHERE service_date >= CURRENT_DATE - INTERVAL '1 day'
       ORDER BY service_date ASC
       LIMIT 3`
    );

    if (srvRes.rows.length === 0) {
      return {
        handled: true,
        isCommandCenter: true,
        autoReplies: [
          `📭 No upcoming services scheduled yet.\n👉 Reply *1A*, *1B*, *1C*, or *1D* to plan a service!`,
        ],
      };
    }

    let msg =
      `📊 *UPCOMING SERVICES & LIVE STATUS*\n` +
      `───────────────────────\n\n`;
    for (const srv of srvRes.rows) {
      const asgRes = await dbClient.query(
        `SELECT a.status, a.position_id, p.name AS position_name, m.name AS musician_name
         FROM assignments a
         JOIN positions_template p ON p.id = a.position_id
         LEFT JOIN musicians m ON m.id = a.musician_id
         WHERE a.service_id = $1 AND a.role_slot = 'primary'
           AND ($2::uuid[] IS NULL OR a.position_id = ANY($2::uuid[]))
         ORDER BY p.sort_order ASC, p.name ASC`,
        [srv.id, srv.position_ids || null]
      );

      const confirmedCount = asgRes.rows.filter((r) => r.musician_name && r.status === 'confirmed').length;
      const totalAssigned = asgRes.rows.filter((r) => r.musician_name).length;

      msg += `🗓️ *${srv.service_type}*\n`;
      msg += `⏰ *${srv.service_date} at ${srv.service_time}*\n`;
      msg += `📈 *Confirmed:* ${confirmedCount} of ${totalAssigned}\n\n`;

      if (asgRes.rows.length === 0) {
        msg += `   _No roles assigned yet_\n`;
      } else {
        for (const r of asgRes.rows) {
          if (!r.musician_name) {
            msg += `   ⚪ *${r.position_name}*: _Vacant_\n`;
          } else {
            const icon = r.status === 'confirmed' ? '✅' : r.status === 'declined' ? '❌' : '⏳';
            msg += `   ${icon} *${r.position_name}*: ${formatPersonName(r.musician_name)}\n`;
          }
        }
      }
      msg += `\n───────────────────────\n\n`;
    }

    msg += `💡 _Reply *3* to change 1 person, *6* to finalise lineup, or *0* for Main Menu._`;
    return { handled: true, isCommandCenter: true, autoReplies: [msg] };
  }

  // ==========================================================================
  // MENU OPTION 3: Guided 3-Tap "Change 1 Person" (plus pre-filled template)
  // ==========================================================================
  if (lower === '3' || lower === 'edit' || lower === 'swap') {
    const srvRes = await dbClient.query(
      `SELECT * FROM services
       WHERE service_date >= CURRENT_DATE - INTERVAL '1 day'
       ORDER BY service_date ASC
       LIMIT 1`
    );

    if (srvRes.rows.length === 0) {
      return {
        handled: true,
        isCommandCenter: true,
        autoReplies: [`📭 No upcoming service found to edit. Reply *1B* or *1A* to plan one first!`],
      };
    }

    const srv = srvRes.rows[0];
    const posRes = await dbClient.query(
      `SELECT p.id AS position_id, p.name AS position_name, a.musician_id, a.status, m.name AS musician_name
       FROM positions_template p
       LEFT JOIN assignments a ON a.position_id = p.id AND a.service_id = $1 AND a.role_slot = 'primary'
       LEFT JOIN musicians m ON m.id = a.musician_id
       WHERE ($2::uuid[] IS NULL OR p.id = ANY($2::uuid[]))
       ORDER BY p.sort_order ASC, p.name ASC`,
      [srv.id, srv.position_ids || null]
    );

    const roleOptions = posRes.rows.map((r) => ({
      positionId: r.position_id,
      positionName: r.position_name,
      currentMusicianId: r.musician_id || null,
      currentMusicianName: r.musician_name || null,
      status: r.status || 'pending',
    }));

    await saveLeaderSession(dbClient, musician, 'awaiting_swap_role_pick', {
      serviceId: srv.id,
      serviceDate: srv.service_date,
      serviceType: srv.service_type,
      roleOptions,
    });

    let msg =
      `🔄 *CHANGE 1 PERSON*\n` +
      `🗓️ *${srv.service_type}* (*${srv.service_date}*)\n` +
      `───────────────────────\n` +
      `Which role do you want to change?\n\n`;
    roleOptions.forEach((r, idx) => {
      const cleanName = formatPersonName(r.currentMusicianName);
      const statusText = !cleanName
        ? '⚪ Vacant'
        : r.status === 'confirmed'
        ? `${cleanName} ✅`
        : `${cleanName} ⏳`;
      msg += `   *${idx + 1}.* *${r.positionName}* — ${statusText}\n`;
    });
    msg += `\n───────────────────────\n`;
    msg += `👉 Reply with the role number (*1–${roleOptions.length}*).\n`;
    msg += `💡 _Reply *0* for Main Menu._`;

    return { handled: true, isCommandCenter: true, autoReplies: [msg] };
  }

  // ==========================================================================
  // MENU OPTION 4: Check Available Volunteers by Role
  // ==========================================================================
  if (lower === '4') {
    const { positions, musicians } = await loadPositionsAndRankedMusicians(dbClient);
    let msg =
      `🕊️ *CHURCHFLOW — ELIGIBLE VOLUNTEERS BY ROLE*\n` +
      `_(Ranked by Fairness — Least Recently Served First)_\n` +
      `───────────────────────\n\n`;

    for (const pos of positions) {
      const qualified = musicians.filter((m) => matchesRole(pos.name, m.roles));
      if (qualified.length > 0) {
        const emoji = getRoleEmoji(pos.name);
        msg += `${emoji} *${pos.name}*\n`;
        qualified.forEach((m, idx) => {
          msg += `   *${idx + 1}.* ${formatPersonName(m.name)}\n`;
        });
        msg += `\n`;
      }
    }
    msg += `───────────────────────\n`;
    msg += `💡 _Reply *1A*, *1B*, *1C*, or *1D* to plan a service, or *0* for Main Menu._`;
    return { handled: true, isCommandCenter: true, autoReplies: [msg] };
  }

  // ==========================================================================
  // MENU OPTION 5: Auto-Fill Open Roles on Upcoming Service
  // ==========================================================================
  if (lower === '5') {
    const srvRes = await dbClient.query(
      `SELECT * FROM services
       WHERE service_date >= CURRENT_DATE - INTERVAL '1 day'
       ORDER BY service_date ASC
       LIMIT 1`
    );
    if (srvRes.rows.length === 0) {
      return {
        handled: true,
        isCommandCenter: true,
        autoReplies: [`📭 No upcoming service found. Reply *1A* or *1B* to create one first!`],
      };
    }
    const srv = srvRes.rows[0];
    await autoShuffleService(dbClient, srv.id, { includeBackup: false, preserveExisting: true });
    return {
      handled: true,
      isCommandCenter: true,
      autoReplies: [
        `⚡ *Auto-Filled Open Roles* for *${srv.service_type}* (*${srv.service_date}*)!\n👉 Reply *2* to view the updated lineup or *3* to adjust any role.`,
      ],
    };
  }

  // ==========================================================================
  // MENU OPTION 6: Finalise & Confirm Upcoming Service Lineup
  // ==========================================================================
  if (lower === '6') {
    const srvRes = await dbClient.query(
      `SELECT * FROM services
       WHERE service_date >= CURRENT_DATE - INTERVAL '1 day'
       ORDER BY service_date ASC
       LIMIT 1`
    );
    if (srvRes.rows.length === 0) {
      return {
        handled: true,
        isCommandCenter: true,
        autoReplies: [`📭 No upcoming service found to finalise.`],
      };
    }
    const srv = srvRes.rows[0];
    await dbClient.query("UPDATE services SET status = 'confirmed', updated_at = NOW() WHERE id = $1", [
      srv.id,
    ]);
    await dbClient.query(
      "UPDATE assignments SET status = 'confirmed' WHERE service_id = $1 AND role_slot = 'primary' AND musician_id IS NOT NULL AND status != 'declined'",
      [srv.id]
    );

    whatsappService.sendAdminLineupConfirmedAlert({
      dbClient,
      serviceId: srv.id,
      confirmedBy: musician.name,
    }).catch((err) => console.error('[WhatsApp Admin Lineup Alert Error]:', err));

    return {
      handled: true,
      isCommandCenter: true,
      autoReplies: [
        `✅ *Lineup Finalised & Confirmed* for *${srv.service_type}* (*${srv.service_date}*)!\n💡 _Reply *2* to view the final lineup or *0* for Main Menu._`,
      ],
    };
  }

  // ==========================================================================
  // PASTED TEMPLATE PARSER (SERVICE: / DATE: / ROLE: Name)
  // ==========================================================================
  if (clean.includes(':')) {
    const { draft, ambiguities } = await parsePastedTemplate(dbClient, musician, clean);

    if (draft.slots.length === 0 && ambiguities.length === 0) {
      return {
        handled: true,
        isCommandCenter: true,
        autoReplies: [
          `⚠️ No filled roles were found in your template. Make sure you type a volunteer's name (or *AUTO*) after the colon (e.g. *OBS: Joel*).\n\n💡 _Reply *1B* or *1A* to get a fresh template, or *0* for Main Menu._`,
        ],
      };
    }

    if (ambiguities.length > 0) {
      const firstAmb = ambiguities[0];
      await saveLeaderSession(dbClient, musician, 'awaiting_disambiguation', {
        draft,
        ambiguities,
      });

      const optionsText = firstAmb.candidates
        .map((c, i) => `*${String.fromCharCode(65 + i)}* — ${c.name}`)
        .join('\n');

      return {
        handled: true,
        isCommandCenter: true,
        autoReplies: [
          `🤔 For *${firstAmb.positionName}*, you wrote "*${firstAmb.rawInput}*". Which person did you mean?\n\n${optionsText}\n\n👉 _Reply with the letter (e.g. *A* or *B*):_`,
        ],
      };
    }

    await saveLeaderSession(dbClient, musician, 'awaiting_preview_send', { draft });
    return {
      handled: true,
      isCommandCenter: true,
      autoReplies: [formatDraftPreviewMessage(draft)],
    };
  }

  // Fallback for unrecognized input from a leader
  return {
    handled: true,
    isCommandCenter: true,
    autoReplies: [
      `💡 Hi *${musician.name}*! Reply *0* or *MENU* to open the ChurchFlow WhatsApp Command Center.`,
    ],
  };
}

/**
 * Send a real-time WhatsApp status update to the service's Leader/Admin (and Isaac)
 * whenever a volunteer replies YES or NO.
 */
async function notifyServiceLeadersOnRsvp({
  dbClient,
  serviceId,
  serviceType,
  serviceDate,
  musician,
  positionName,
  rsvpStatus,
  reShuffleResult = null,
}) {
  try {
    // 1. Count current confirmed vs total assigned on this service
    const countRes = await dbClient.query(
      `SELECT
         COUNT(*) FILTER (WHERE musician_id IS NOT NULL AND status = 'confirmed') AS confirmed_count,
         COUNT(*) FILTER (WHERE musician_id IS NOT NULL AND status != 'declined') AS total_count
       FROM assignments
       WHERE service_id = $1 AND role_slot = 'primary'`,
      [serviceId]
    );
    const confirmedCount = parseInt(countRes.rows[0]?.confirmed_count || '0', 10);
    const totalCount = parseInt(countRes.rows[0]?.total_count || '0', 10);

    // 2. Collect leader phone numbers to notify (creator from notifications_log + Isaac Admin)
    const targetPhones = new Set(['60176001484']);
    const logRes = await dbClient.query(
      `SELECT metadata->>'leaderPhone' AS leader_phone
       FROM notifications_log
       WHERE service_id = $1 AND type = 'whatsapp_command_plan'
       ORDER BY created_at DESC LIMIT 3`,
      [serviceId]
    );
    for (const r of logRes.rows) {
      if (r.leader_phone) {
        const clean = whatsappService.normalizePhoneDigits(r.leader_phone);
        if (clean) targetPhones.add(clean);
      }
    }

    // Do not send a redundant leader alert to the volunteer themselves if they are the one who just replied YES/NO
    const volunteerDigits = whatsappService.normalizePhoneDigits(musician.phone);
    if (volunteerDigits) {
      targetPhones.delete(volunteerDigits);
    }

    if (targetPhones.size === 0) return;

    let alertText = '';
    if (rsvpStatus === 'confirmed') {
      alertText =
        `📣 *Lineup Update — ${serviceDate} (${serviceType})*\n` +
        `✅ *${musician.name}* just replied *YES* and is *CONFIRMED* for *${positionName}*!\n` +
        `📈 Progress: *${confirmedCount}/${totalCount} roles confirmed*\n` +
        `💡 _Reply *2* to view the full lineup._`;
    } else if (rsvpStatus === 'declined') {
      const replacementNote =
        reShuffleResult?.notifications?.length > 0
          ? `\n🔄 *Auto-Replacement:* ${reShuffleResult.notifications.join(' ')}`
          : `\n⚠️ *Slot Status:* Position is currently open.`;
      alertText =
        `🚨 *Lineup Alert — ${serviceDate} (${serviceType})*\n` +
        `❌ *${musician.name}* replied *NO* for *${positionName}*.${replacementNote}\n` +
        `💡 _Reply *3* if you want to assign someone else to ${positionName}._`;
    }

    if (!alertText) return;

    for (const phone of targetPhones) {
      await whatsappService.sendMessage(phone, alertText, {
        dbClient,
        serviceId,
        messageType: 'leader_alert',
      });
    }
  } catch (err) {
    console.warn('[Leader RSVP Alert Warning]:', err.message);
  }
}

const VOLUNTEER_MENU_TEXT = [
  'ServeSync Volunteer Menu:',
  '- my roster / schedule : view your upcoming services',
  '- songs : view songs for your next service',
  '- unavailable YYYY-MM-DD : mark dates away',
  '- rehearsal yes / no : reply to rehearsal',
  '- swap <name> : request a swap with a teammate',
  '- accept swap / decline swap : respond to a swap',
  '- menu / help : show this menu',
].join('\n');

const ADMIN_MENU_TEXT = [
  'ServeSync Admin Menu (Full):',
  '- plan / #plan : plan or auto-shuffle next service',
  '- status : view upcoming service lineup',
  '- edit / assign <role> <name> : edit roster',
  '- approve / reject : approve or reject pending action',
  '- cancel role <role> : remove a role from next service',
  '- send / confirm : send roster invites',
  '- my roster / songs / unavailable YYYY-MM-DD',
  '- menu / help : show this menu',
].join('\n');

/**
 * Strictly verify admin Isaac via wa_identities + active users table.
 * Never grants admin based solely on an unlinked phone number.
 */
async function isWhatsAppHubAdminSender(dbClient, musician, senderIdentifiers = {}) {
  const rawJid = String(senderIdentifiers.rawJid || '').trim().toLowerCase();
  const phoneDigits = whatsappService.normalizePhoneDigits(senderIdentifiers.phone || rawJid);
  const musicianId = musician?.id || null;
  const legacyIsaac = String(process.env.WHATSAPP_HUB_LEGACY_ISAAC || '').toLowerCase() === 'true';
  const hubAdminClause = legacyIsaac
    ? `(wi.is_whatsapp_hub_admin = true OR LOWER(u.username) = 'isaac' OR LOWER(u.name) = 'isaac')`
    : `wi.is_whatsapp_hub_admin = true`;

  try {
    const res = await dbClient.query(
      `SELECT u.id, u.username, u.name, u.role, u.status
       FROM wa_identities wi
       JOIN users u ON u.id = wi.user_id
       WHERE wi.verified = true
         AND u.status = 'active'
         AND LOWER(u.role) = 'admin'
         AND ${hubAdminClause}
         AND (
           ($1 <> '' AND LOWER(COALESCE(wi.wa_lid, '')) = $1)
           OR ($2 <> '' AND COALESCE(wi.phone_e164, '') = $2)
           OR wi.musician_id = $3
         )
       LIMIT 1`,
      [rawJid, phoneDigits, musicianId]
    );
    return res.rows.length > 0;
  } catch (_) {
    return false;
  }
}

const isIsaacWhatsAppAdmin = isWhatsAppHubAdminSender;

/**
 * Classify free-text replies to a pending RSVP/rehearsal/swap prompt.
 */
function classifyRsvpFreeText(text) {
  const clean = String(text || '').trim();
  const lower = clean.toLowerCase().replace(/[.!?]+$/g, '').trim();
  if (!lower) return { intent: null };

  const swapWithMatch = clean.match(/\bswap(?:\s+with)?\s+([a-z][a-z\s.'-]{1,40})$/i);
  if (swapWithMatch) {
    return { intent: 'swap', swapTarget: swapWithMatch[1].trim() };
  }

  const ambiguousPhrases = [
    'maybe', 'not sure', 'unsure', 'might', 'depends', 'let me check', 'checking',
    'i will check', "i'll check", 'not certain', 'possibly',
  ];
  if (ambiguousPhrases.some((p) => lower === p || lower.includes(p))) {
    return { intent: 'ambiguous' };
  }

  const exactYes = new Set([
    'yes', 'y', 'confirm', 'confirmed', 'accept', 'accepted', 'ok', 'okay', 'sure',
    'available', 'free', "i'm free", 'im free', 'i am free', 'can', 'can make it',
    'i can make it', 'count me in', 'attending', 'will be there', "i'll be there",
  ]);
  if (exactYes.has(lower)) {
    return { intent: 'yes' };
  }

  const exactNo = new Set([
    'no', 'n', 'decline', 'declined', 'cant', "can't", 'cannot', 'unavailable',
    'busy', 'not available', 'not free', 'unable', "can't make it", 'cant make it',
    'cannot make it', "i can't make it", 'i cant make it', 'i cannot make it',
    'skip', 'pass', 'absent',
  ]);
  if (exactNo.has(lower)) {
    return { intent: 'no' };
  }

  if (/\b(can't make it|cant make it|cannot make it|not available|unavailable|not free|won't be able|wont be able|unable to make|busy)\b/i.test(lower)) {
    return { intent: 'no' };
  }
  if (/\b(i'm free|im free|i am free|i can make it|available to serve|count me in|confirming)\b/i.test(lower)) {
    return { intent: 'yes' };
  }

  return { intent: null };
}

function isAdminOnlyCommandText(text) {
  const clean = String(text || '').trim();
  const lower = clean.toLowerCase();
  const adminExact = new Set([
    'approve', 'reject', 'plan', 'edit', 'send', 'confirm', 'cancel',
    '0', '1', '1a', '1b', '1c', '1d', '2', '3', '4', '5', '6',
    'admin', 'admin menu', 'people', 'users', 'messenger', 'hub',
  ]);
  if (adminExact.has(lower)) return true;
  if (
    lower.startsWith('#plan') ||
    lower.startsWith('assign ') ||
    lower.startsWith('service:') ||
    lower.startsWith('cancel role ') ||
    lower.startsWith('edit ') ||
    lower.startsWith('approve ') ||
    lower.startsWith('reject ')
  ) {
    return true;
  }
  const lines = clean.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.filter((l) => l.includes(':')).length >= 2) {
    return true;
  }
  return false;
}

async function handleVolunteerCommand(dbClient, musician, rawText) {
  const clean = String(rawText || '').trim();
  const lower = clean.toLowerCase();

  if (isAdminOnlyCommandText(clean)) {
    return {
      handled: true,
      adminRefused: true,
      intent: 'admin_refused',
      autoReply: 'That command is for admins only.',
    };
  }

  if (['menu', 'help', 'start', 'hi', 'hello', 'hey'].includes(lower)) {
    return {
      handled: true,
      intent: 'menu',
      autoReply: VOLUNTEER_MENU_TEXT,
    };
  }

  if (/\b(my roster|roster|my schedule|schedule|upcoming)\b/i.test(lower)) {
    if (!musician?.id) {
      return {
        handled: true,
        intent: 'roster',
        autoReply: 'Your number is not linked to a volunteer profile yet. Contact an admin to link your account.',
      };
    }
    const res = await dbClient.query(
      `SELECT s.service_date, s.service_time, s.service_type, p.name AS position_name, a.status
       FROM assignments a
       JOIN services s ON s.id = a.service_id
       JOIN positions_template p ON p.id = a.position_id
       WHERE a.musician_id = $1 AND s.service_date >= CURRENT_DATE
       ORDER BY s.service_date ASC
       LIMIT 5`,
      [musician.id]
    );
    if (res.rows.length === 0) {
      return {
        handled: true,
        intent: 'roster',
        autoReply: `Hi ${musician.name}, you have no upcoming scheduled services.`,
      };
    }
    const lines = res.rows.map(
      (r) => `- ${r.service_date} (${r.service_type || 'Service'}): ${r.position_name} [${r.status}]`
    );
    return {
      handled: true,
      intent: 'roster',
      autoReply: `Upcoming roster for ${musician.name}:\n${lines.join('\n')}`,
    };
  }

  if (/\b(songs|setlist|song list)\b/i.test(lower)) {
    const svcRes = await dbClient.query(
      `SELECT id, service_date, service_type FROM services WHERE service_date >= CURRENT_DATE ORDER BY service_date ASC LIMIT 1`
    );
    if (svcRes.rows.length === 0) {
      return { handled: true, intent: 'songs', autoReply: 'No upcoming service found.' };
    }
    const svc = svcRes.rows[0];
    const songsRes = await dbClient.query(
      `SELECT sg.title, ss.key_override, sg.default_key
       FROM service_songs ss
       JOIN songs sg ON sg.id = ss.song_id
       WHERE ss.service_id = $1
       ORDER BY ss.sort_order ASC
       LIMIT 10`,
      [svc.id]
    ).catch(() => ({ rows: [] }));
    if (songsRes.rows.length === 0) {
      return {
        handled: true,
        intent: 'songs',
        autoReply: `No songs set yet for ${svc.service_date} (${svc.service_type || 'Service'}).`,
      };
    }
    const lines = songsRes.rows.map((s, idx) => `${idx + 1}. ${s.title}${s.key_override || s.default_key ? ` (${s.key_override || s.default_key})` : ''}`);
    return {
      handled: true,
      intent: 'songs',
      autoReply: `Songs for ${svc.service_date}:\n${lines.join('\n')}`,
    };
  }

  if (/^(unavailable|away|blackout)$/i.test(lower)) {
    return {
      handled: true,
      intent: 'unavailable_help',
      autoReply: 'To mark dates away, reply: unavailable YYYY-MM-DD (or: away YYYY-MM-DD to YYYY-MM-DD).',
    };
  }

  return null;
}

module.exports = {
  VOLUNTEER_MENU_TEXT,
  ADMIN_MENU_TEXT,
  getLeaderPrivilege,
  isWhatsAppHubAdminSender,
  isIsaacWhatsAppAdmin,
  getLeaderSession,
  saveLeaderSession,
  isCommandCenterInput,
  classifyRsvpFreeText,
  isAdminOnlyCommandText,
  handleVolunteerCommand,
  parseFlexibleDate,
  resolveMusicianFromInput,
  parsePastedTemplate,
  handleLeaderCommand,
  notifyServiceLeadersOnRsvp,
};
