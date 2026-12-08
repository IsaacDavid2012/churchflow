const db = require('../config/db');
const { withTransaction } = require('../db/tx');

async function listAuditTrail(dbClient = db, { search = '', type = 'all', limit = 100 } = {}) {
  const conditions = [];
  const params = [];

  if (type && type !== 'all') {
    params.push(type);
    conditions.push(`type = $${params.length}`);
  }
  if (search && search.trim()) {
    params.push(`%${search.trim()}%`);
    conditions.push(`message ILIKE $${params.length}`);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  params.push(Math.min(200, Math.max(1, parseInt(limit, 10) || 100)));

  const res = await dbClient.query(
    `SELECT * FROM notifications_log ${where} ORDER BY created_at DESC LIMIT $${params.length}`,
    params
  );
  return res.rows;
}

/**
 * 1-Click Undo for recent roster mutations (manual_override, role_removed).
 * Uses atomic row-lock / conditional update to prevent double-undo races and undo-of-undo loops.
 */
async function undoAuditAction(dbClient = db, logId, adminUser) {
  return withTransaction(dbClient, async (tx) => {
    const claimRes = await tx.query(
      `UPDATE notifications_log
       SET undone_at = NOW(), undone_by = $2
       WHERE id = $1 AND undone_at IS NULL AND type IN ('role_removed', 'manual_override')
       RETURNING *`,
      [logId, adminUser?.name || 'Admin']
    );

    if (claimRes.rows.length === 0) {
      const checkRes = await tx.query('SELECT id, type, undone_at FROM notifications_log WHERE id = $1 LIMIT 1', [logId]);
      if (checkRes.rows.length === 0) {
        const err = new Error('Audit log entry not found');
        err.statusCode = 404;
        throw err;
      }
      const existing = checkRes.rows[0];
      if (existing.undone_at) {
        const err = new Error('Audit log entry has already been undone');
        err.statusCode = 409;
        throw err;
      }
      const err = new Error(`Undo is not supported for action type "${existing.type}"`);
      err.statusCode = 400;
      throw err;
    }

    const log = claimRes.rows[0];
    const meta = typeof log.metadata === 'string' ? JSON.parse(log.metadata) : (log.metadata || {});

    if (log.type === 'role_removed' && log.service_id && meta.positionId) {
      const sRes = await tx.query(`SELECT position_ids FROM services WHERE id = $1 FOR UPDATE`, [log.service_id]);
      if (sRes.rows.length > 0) {
        const current = Array.isArray(sRes.rows[0].position_ids) ? sRes.rows[0].position_ids : [];
        if (!current.includes(meta.positionId)) {
          const restored = [...current, meta.positionId];
          await tx.query(`UPDATE services SET position_ids = $1, updated_at = NOW() WHERE id = $2`, [
            restored,
            log.service_id,
          ]);
        }
      }
      const undoMsg = `[Undo] Restored role "${meta.positionName || 'Role'}" by ${adminUser?.name || 'Admin'}.`;
      await tx.query(
        `INSERT INTO notifications_log (service_id, type, message, metadata) VALUES ($1, 'audit_undo', $2, $3)`,
        [log.service_id, undoMsg, JSON.stringify({ undoneLogId: logId })]
      );
      return { undone: true, message: undoMsg };
    }

    if (log.type === 'manual_override' && log.service_id && meta.positionId) {
      const prevMusicianId = meta.previousMusicianId || null;
      const prevStatus = meta.previousStatus || 'pending';
      const slot = meta.roleSlot || 'primary';

      await tx.query(
        `UPDATE assignments SET musician_id = $1, status = $2, assigned_at = NOW()
         WHERE service_id = $3 AND position_id = $4 AND role_slot = $5`,
        [prevMusicianId, prevStatus, log.service_id, meta.positionId, slot]
      );

      const undoMsg = `[Undo] Reverted manual override for position ${meta.positionId} by ${adminUser?.name || 'Admin'}.`;
      await tx.query(
        `INSERT INTO notifications_log (service_id, type, message, metadata) VALUES ($1, 'audit_undo', $2, $3)`,
        [log.service_id, undoMsg, JSON.stringify({ undoneLogId: logId })]
      );
      return { undone: true, message: undoMsg };
    }

    const err = new Error(`Undo is not supported for action type "${log.type}"`);
    err.statusCode = 400;
    throw err;
  });
}

module.exports = {
  listAuditTrail,
  undoAuditAction,
};
