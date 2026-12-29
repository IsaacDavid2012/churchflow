const db = require('../config/db');
const { withTransaction } = require('../db/tx');
const whatsappService = require('./whatsappService');
const { autoShuffleService, handleMusicianDeclined } = require('./shuffleService');
const { getBlackoutMusicianIdsForDate } = require('./blackoutService');

let approvalsTableReady = false;

async function ensureApprovalsTable(dbClient = db) {
  if (approvalsTableReady && dbClient === db) return;
  try {
    await dbClient.query('SELECT 1 FROM pending_admin_approvals LIMIT 1');
    if (dbClient === db) approvalsTableReady = true;
    return;
  } catch (_) {}
  await dbClient.query(`
    CREATE TABLE IF NOT EXISTS pending_admin_approvals (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      action_type VARCHAR(60) NOT NULL,
      title VARCHAR(255) NOT NULL,
      summary TEXT NOT NULL,
      payload JSONB NOT NULL DEFAULT '{}'::jsonb,
      dedupe_key VARCHAR(255),
      status VARCHAR(30) NOT NULL DEFAULT 'pending',
      requested_by VARCHAR(100) DEFAULT 'system_cron',
      reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
      reviewed_by_name VARCHAR(255),
      decision_note TEXT,
      reviewed_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
  `);
  if (dbClient === db) approvalsTableReady = true;
}

async function proposeApproval(
  dbClient,
  { actionType, title, summary, payload = {}, dedupeKey = null, requestedBy = 'system_cron' }
) {
  await ensureApprovalsTable(dbClient);

  if (dedupeKey) {
    const existing = await dbClient.query(
      `SELECT * FROM pending_admin_approvals WHERE dedupe_key = $1 AND status = 'pending' LIMIT 1`,
      [dedupeKey]
    );
    if (existing.rows.length > 0) {
      return { created: false, approval: existing.rows[0] };
    }
  }

  try {
    const res = await dbClient.query(
      `INSERT INTO pending_admin_approvals (action_type, title, summary, payload, dedupe_key, status, requested_by)
       VALUES ($1, $2, $3, $4, $5, 'pending', $6)
       RETURNING *`,
      [actionType, title, summary, JSON.stringify(payload || {}), dedupeKey, requestedBy]
    );
    return { created: true, approval: res.rows[0] };
  } catch (err) {
    // Handle concurrent insert hitting uq_approvals_pending_dedupe
    if (err.code === '23505' && dedupeKey) {
      const existing = await dbClient.query(
        `SELECT * FROM pending_admin_approvals WHERE dedupe_key = $1 AND status = 'pending' LIMIT 1`,
        [dedupeKey]
      );
      if (existing.rows.length > 0) {
        return { created: false, approval: existing.rows[0] };
      }
    }
    throw err;
  }
}

async function listApprovals(dbClient = db, status = 'pending') {
  await ensureApprovalsTable(dbClient);
  if (status && status !== 'all') {
    const res = await dbClient.query(
      `SELECT * FROM pending_admin_approvals WHERE status = $1 ORDER BY created_at DESC LIMIT 100`,
      [status]
    );
    return res.rows;
  }
  const res = await dbClient.query(
    `SELECT * FROM pending_admin_approvals ORDER BY created_at DESC LIMIT 100`
  );
  return res.rows;
}

/**
 * Execute ONLY DB mutations inside the transaction.
 * External side effects (WhatsApp, FCM) are returned to run AFTER commit.
 */
async function executeDbMutation(txClient, row, outerDbClient = db) {
  const payload = typeof row.payload === 'string' ? JSON.parse(row.payload) : (row.payload || {});

  switch (row.action_type) {
    case 'deadline_auto_promote': {
      const {
        serviceId,
        primaryAssignId,
        backupAssignId,
        backupMusicianId,
        positionName,
        oldPrimaryName,
        promotedBackupName,
      } = payload;

      await txClient.query(
        `UPDATE assignments SET musician_id = $1, status = 'promoted', assigned_at = NOW() WHERE id = $2`,
        [backupMusicianId, primaryAssignId]
      );
      if (backupAssignId) {
        await txClient.query(
          `UPDATE assignments SET musician_id = NULL, status = 'pending' WHERE id = $1`,
          [backupAssignId]
        );
      }

      const msg = `[Admin-Approved Promotion] ${positionName}: ${oldPrimaryName || 'Primary'} did not confirm. Backup ${promotedBackupName} promoted to Primary.`;
      await txClient.query(
        `INSERT INTO notifications_log (service_id, type, message, metadata) VALUES ($1, 'promotion', $2, $3)`,
        [
          serviceId,
          msg,
          JSON.stringify({
            position: positionName,
            oldPrimary: oldPrimaryName,
            promotedBackup: promotedBackupName,
            reason: 'admin_approved_deadline_promotion',
            approvalId: row.id,
          }),
        ]
      );
      return { dbResult: { executed: true, message: msg }, sideEffect: null };
    }

    case 'whatsapp_24h_reminder': {
      const { musician, service, positionName, hoursRemaining } = payload;
      const msg = `Sent 24h reminder to ${musician.name} for ${positionName}`;
      await txClient.query(
        `INSERT INTO notifications_log (service_id, type, message, metadata)
         VALUES ($1, 'whatsapp_24h_reminder', $2, $3)`,
        [
          service.id,
          msg,
          JSON.stringify({
            musician_id: musician.id,
            musician_name: musician.name,
            phone: musician.phone,
            position_name: positionName,
            hours_until_service: hoursRemaining,
            approvalId: row.id,
          }),
        ]
      );
      return {
        dbResult: { executed: true, message: msg },
        sideEffect: async () => {
          const sendRes = await whatsappService.sendVolunteerReminderNudge({
            musician,
            service,
            positionName,
            hoursRemaining,
          });
          if (!sendRes || !sendRes.success) {
            console.error(`[Approval ${row.id}] Post-commit WhatsApp reminder failed:`, sendRes?.error || 'unknown');
          }
        },
      };
    }

    case 'decline_auto_promote': {
      const { serviceId, musicianId } = payload;
      await txClient.query(
        `UPDATE assignments SET status = 'pending' WHERE service_id = $1 AND musician_id = $2 AND status = 'declined'`,
        [serviceId, musicianId]
      );
      const result = await handleMusicianDeclined(txClient, serviceId, musicianId, { deferNotifications: true });
      const { dispatchNotifications, ...dbResultPayload } = result;
      return {
        dbResult: { executed: true, result: dbResultPayload },
        sideEffect:
          typeof dispatchNotifications === 'function'
            ? () => dispatchNotifications(outerDbClient)
            : null,
      };
    }

    case 'auto_shuffle': {
      const { serviceId, options = {} } = payload;
      const result = await autoShuffleService(txClient, serviceId, options);
      return { dbResult: { executed: true, result }, sideEffect: null };
    }

    case 'swap_request': {
      const {
        swapId,
        serviceId,
        positionId,
        positionName,
        requesterName,
        targetMusicianId,
        targetName,
      } = payload;

      const svcRes = await txClient.query('SELECT service_date FROM services WHERE id = $1', [serviceId]);
      if (svcRes.rows.length > 0) {
        const blockedIds = await getBlackoutMusicianIdsForDate(txClient, svcRes.rows[0].service_date);
        if (blockedIds.has(targetMusicianId)) {
          const err = new Error(`${targetName || 'Target teammate'} now has an active blackout date on this service date`);
          err.statusCode = 400;
          throw err;
        }
      }

      // Prevent double-booking: verify target teammate is not already assigned to another position in this service
      const conflictRes = await txClient.query(
        `SELECT a.position_id, p.name AS position_name
         FROM assignments a
         LEFT JOIN positions_template p ON p.id = a.position_id
         WHERE a.service_id = $1
           AND a.musician_id = $2
           AND a.position_id != $3
           AND a.status != 'declined'
         LIMIT 1`,
        [serviceId, targetMusicianId, positionId]
      );
      if (conflictRes.rows.length > 0) {
        const conflictRole = conflictRes.rows[0].position_name || 'another position';
        const err = new Error(`${targetName || 'Target teammate'} is already assigned to ${conflictRole} in this service`);
        err.statusCode = 409;
        throw err;
      }

      await txClient.query(
        `UPDATE assignments
         SET musician_id = $1, status = 'confirmed', assigned_at = NOW()
         WHERE service_id = $2 AND position_id = $3 AND role_slot = 'primary'`,
        [targetMusicianId, serviceId, positionId]
      );

      if (swapId) {
        await txClient.query(
          `UPDATE swap_requests SET status = 'approved', updated_at = NOW() WHERE id = $1`,
          [swapId]
        );
      }

      const msg = `[Admin-Approved Swap] ${positionName}: ${requesterName} swapped with ${targetName}.`;
      await txClient.query(
        `INSERT INTO notifications_log (service_id, type, message, metadata) VALUES ($1, 'swap_approved', $2, $3)`,
        [
          serviceId,
          msg,
          JSON.stringify({ swapId, positionName, requesterName, targetName, approvalId: row.id }),
        ]
      );
      return { dbResult: { executed: true, message: msg }, sideEffect: null };
    }

    default:
      throw new Error(`Unsupported approval action_type: ${row.action_type}`);
  }
}

async function approveAction(dbClient, approvalId, adminUser, note = '') {
  await ensureApprovalsTable(dbClient);

  const txOutcome = await withTransaction(dbClient, async (tx) => {
    // Atomic claim: only 1 concurrent caller can transition 'pending' -> 'processing'
    const claimRes = await tx.query(
      `UPDATE pending_admin_approvals
       SET status = 'processing'
       WHERE id = $1 AND status = 'pending'
       RETURNING *`,
      [approvalId]
    );

    if (claimRes.rows.length === 0) {
      const checkRes = await tx.query('SELECT status FROM pending_admin_approvals WHERE id = $1 LIMIT 1', [approvalId]);
      if (checkRes.rows.length === 0) {
        const err = new Error('Approval request not found');
        err.statusCode = 404;
        throw err;
      }
      const err = new Error(`Approval request already ${checkRes.rows[0].status}`);
      err.statusCode = 409;
      throw err;
    }

    const row = claimRes.rows[0];
    const { dbResult, sideEffect } = await executeDbMutation(tx, row, dbClient);

    const updated = await tx.query(
      `UPDATE pending_admin_approvals
       SET status = 'approved',
           reviewed_by = $1,
           reviewed_by_name = $2,
           decision_note = $3,
           reviewed_at = NOW()
       WHERE id = $4
       RETURNING *`,
      [adminUser?.id || null, adminUser?.name || 'Admin', note || null, approvalId]
    );

    return { approval: updated.rows[0], execution: dbResult, sideEffect };
  });

  // Run external side effects AFTER commit (never inside transaction)
  if (typeof txOutcome.sideEffect === 'function') {
    try {
      await txOutcome.sideEffect();
    } catch (err) {
      console.error(`[Approval ${approvalId}] Post-commit side effect error:`, err.message);
    }
  }

  return { approval: txOutcome.approval, execution: txOutcome.execution };
}

async function rejectAction(dbClient, approvalId, adminUser, note = '') {
  await ensureApprovalsTable(dbClient);

  return withTransaction(dbClient, async (tx) => {
    const updated = await tx.query(
      `UPDATE pending_admin_approvals
       SET status = 'rejected',
           reviewed_by = $1,
           reviewed_by_name = $2,
           decision_note = $3,
           reviewed_at = NOW()
       WHERE id = $4 AND status = 'pending'
       RETURNING *`,
      [adminUser?.id || null, adminUser?.name || 'Admin', note || null, approvalId]
    );

    if (updated.rows.length === 0) {
      const checkRes = await tx.query('SELECT status FROM pending_admin_approvals WHERE id = $1 LIMIT 1', [approvalId]);
      if (checkRes.rows.length === 0) {
        const err = new Error('Approval request not found');
        err.statusCode = 404;
        throw err;
      }
      const err = new Error(`Approval request already ${checkRes.rows[0].status}`);
      err.statusCode = 409;
      throw err;
    }

    const approval = updated.rows[0];
    if (approval.action_type === 'swap_request') {
      const payload = typeof approval.payload === 'string' ? JSON.parse(approval.payload) : (approval.payload || {});
      if (payload.swapId) {
        await tx.query(
          `UPDATE swap_requests SET status = 'rejected', updated_at = NOW() WHERE id = $1`,
          [payload.swapId]
        );
      } else {
        await tx.query(
          `UPDATE swap_requests SET status = 'rejected', updated_at = NOW() WHERE approval_id = $1`,
          [approval.id]
        );
      }
    }

    return { approval };
  });
}

async function approveAllPending(dbClient, adminUser, ids = null) {
  await ensureApprovalsTable(dbClient);
  let targetIds = Array.isArray(ids) && ids.length > 0 ? ids : null;

  if (!targetIds) {
    try {
      const res = await dbClient.query(
        `SELECT id FROM pending_admin_approvals WHERE status = 'pending' ORDER BY created_at ASC FOR UPDATE SKIP LOCKED`
      );
      targetIds = res.rows.map((r) => r.id);
    } catch (_) {
      const res = await dbClient.query(
        `SELECT id FROM pending_admin_approvals WHERE status = 'pending' ORDER BY created_at ASC`
      );
      targetIds = res.rows.map((r) => r.id);
    }
  }

  const results = [];
  for (const id of targetIds) {
    try {
      const r = await approveAction(dbClient, id, adminUser, 'Batch approved');
      results.push({ id, success: true, approval: r.approval });
    } catch (err) {
      results.push({ id, success: false, statusCode: err.statusCode || 500, error: err.message });
    }
  }
  return results;
}

module.exports = {
  ensureApprovalsTable,
  proposeApproval,
  listApprovals,
  approveAction,
  rejectAction,
  approveAllPending,
};
