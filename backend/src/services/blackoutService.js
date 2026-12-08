const db = require('../config/db');

function matchesRecurrenceRule(dateStr, rule) {
  if (!rule || rule === 'none') return false;
  const d = new Date(`${String(dateStr).slice(0, 10)}T12:00:00Z`);
  if (isNaN(d.getTime())) return false;
  const dayOfWeek = d.getUTCDay(); // 0 = Sunday
  const dayOfMonth = d.getUTCDate();

  if (rule === 'every_sunday') return dayOfWeek === 0;
  if (rule === 'first_sunday') return dayOfWeek === 0 && dayOfMonth <= 7;
  if (rule === 'last_sunday') {
    if (dayOfWeek !== 0) return false;
    const nextWeek = new Date(d.getTime() + 7 * 86400000);
    return nextWeek.getUTCMonth() !== d.getUTCMonth();
  }
  return false;
}

function isBlackoutActiveOnDate(blackout, targetDateStr) {
  const target = String(targetDateStr).slice(0, 10);
  const start = String(blackout.start_date).slice(0, 10);
  const end = String(blackout.end_date).slice(0, 10);

  if (blackout.recurrence_rule && blackout.recurrence_rule !== 'none') {
    return target >= start && matchesRecurrenceRule(target, blackout.recurrence_rule);
  }
  return target >= start && target <= end;
}

async function getBlackoutMusicianIdsForDate(dbClient = db, serviceDate) {
  const targetDate = String(serviceDate).slice(0, 10);
  try {
    const res = await dbClient.query(
      `SELECT musician_id, start_date, end_date, recurrence_rule
       FROM musician_blackouts`
    );
    const blocked = new Set();
    for (const row of res.rows) {
      if (isBlackoutActiveOnDate(row, targetDate)) {
        blocked.add(row.musician_id);
      }
    }
    return blocked;
  } catch (_) {
    return new Set();
  }
}

async function addBlackout(dbClient = db, { musicianId, startDate, endDate = null, recurrenceRule = 'none', reason = '' }) {
  const start = String(startDate).slice(0, 10);
  const end = String(endDate || startDate).slice(0, 10);
  const res = await dbClient.query(
    `INSERT INTO musician_blackouts (musician_id, start_date, end_date, recurrence_rule, reason)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, musician_id, start_date, end_date, recurrence_rule, reason, created_at`,
    [musicianId, start, end < start ? start : end, recurrenceRule || 'none', reason || null]
  );
  return res.rows[0];
}

async function listBlackoutsForMusician(dbClient = db, musicianId) {
  const res = await dbClient.query(
    `SELECT id, musician_id, start_date, end_date, recurrence_rule, reason, created_at
     FROM musician_blackouts
     WHERE musician_id = $1
     ORDER BY start_date ASC`,
    [musicianId]
  );
  return res.rows;
}

async function removeBlackout(dbClient = db, blackoutId, musicianId = null) {
  if (musicianId) {
    const res = await dbClient.query(
      `DELETE FROM musician_blackouts WHERE id = $1 AND musician_id = $2 RETURNING id`,
      [blackoutId, musicianId]
    );
    return res.rows.length > 0;
  }
  const res = await dbClient.query(`DELETE FROM musician_blackouts WHERE id = $1 RETURNING id`, [blackoutId]);
  return res.rows.length > 0;
}

module.exports = {
  isBlackoutActiveOnDate,
  getBlackoutMusicianIdsForDate,
  addBlackout,
  listBlackoutsForMusician,
  removeBlackout,
};
