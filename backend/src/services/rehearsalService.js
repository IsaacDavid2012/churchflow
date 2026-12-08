const db = require('../config/db');

async function upsertRehearsal(dbClient = db, serviceId, { rehearsalDate, callTime, location = 'Main Sanctuary', notes = '' }) {
  const res = await dbClient.query(
    `INSERT INTO service_rehearsals (service_id, rehearsal_date, call_time, location, notes)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (service_id)
     DO UPDATE SET rehearsal_date = EXCLUDED.rehearsal_date,
                   call_time = EXCLUDED.call_time,
                   location = EXCLUDED.location,
                   notes = EXCLUDED.notes
     RETURNING id, service_id, rehearsal_date, call_time, location, notes, created_at`,
    [serviceId, String(rehearsalDate).slice(0, 10), callTime, location || 'Main Sanctuary', notes || null]
  );
  return res.rows[0];
}

async function getRehearsalForService(dbClient = db, serviceId) {
  const rRes = await dbClient.query(
    `SELECT id, service_id, rehearsal_date, call_time, location, notes, created_at
     FROM service_rehearsals WHERE service_id = $1 LIMIT 1`,
    [serviceId]
  );
  if (rRes.rows.length === 0) return null;
  const rehearsal = rRes.rows[0];

  const attRes = await dbClient.query(
    `SELECT ra.*, m.name AS musician_name, m.phone AS musician_phone
     FROM rehearsal_attendance ra
     JOIN musicians m ON m.id = ra.musician_id
     WHERE ra.rehearsal_id = $1
     ORDER BY m.name ASC`,
    [rehearsal.id]
  );

  return { ...rehearsal, attendance: attRes.rows };
}

async function setRehearsalAttendance(dbClient = db, rehearsalId, musicianId, status) {
  const valid = ['pending', 'attending', 'absent', 'checked_in'];
  const normalized = valid.includes(status) ? status : 'attending';
  const checkedInAt = normalized === 'checked_in' ? new Date() : null;

  const res = await dbClient.query(
    `INSERT INTO rehearsal_attendance (rehearsal_id, musician_id, status, checked_in_at, updated_at)
     VALUES ($1, $2, $3, $4, NOW())
     ON CONFLICT (rehearsal_id, musician_id)
     DO UPDATE SET status = EXCLUDED.status,
                   checked_in_at = COALESCE(EXCLUDED.checked_in_at, rehearsal_attendance.checked_in_at),
                   updated_at = NOW()
     RETURNING *`,
    [rehearsalId, musicianId, normalized, checkedInAt]
  );
  return res.rows[0];
}

module.exports = {
  upsertRehearsal,
  getRehearsalForService,
  setRehearsalAttendance,
};
