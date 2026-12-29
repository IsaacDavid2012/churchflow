const db = require('../config/db');
const { withTransaction } = require('../db/tx');
const { matchesRole } = require('./shuffleService');
const { proposeApproval } = require('./approvalService');
const { getBlackoutMusicianIdsForDate } = require('./blackoutService');

async function createSwapRequest(dbClient = db, { serviceId, positionId, requesterMusicianId, targetMusicianId, reason = '' }) {
  if (!serviceId || !positionId || !requesterMusicianId || !targetMusicianId) {
    const err = new Error('serviceId, positionId, requesterMusicianId, and targetMusicianId are required');
    err.statusCode = 400;
    throw err;
  }
  if (requesterMusicianId === targetMusicianId) {
    const err = new Error('Cannot swap with yourself');
    err.statusCode = 400;
    throw err;
  }

  const posRes = await dbClient.query('SELECT id, name FROM positions_template WHERE id = $1', [positionId]);
  if (posRes.rows.length === 0) {
    const err = new Error('Position not found');
    err.statusCode = 404;
    throw err;
  }
  const posName = posRes.rows[0].name;

  // Verify the requester actually holds this position in this service
  const ownerRes = await dbClient.query(
    `SELECT id FROM assignments
     WHERE service_id = $1 AND position_id = $2 AND musician_id = $3 AND role_slot = 'primary' AND status != 'declined'
     LIMIT 1`,
    [serviceId, positionId, requesterMusicianId]
  );
  if (ownerRes.rows.length === 0) {
    const err = new Error('Requester is not currently assigned to this position for this service');
    err.statusCode = 400;
    throw err;
  }

  const targetRes = await dbClient.query('SELECT id, name, roles FROM musicians WHERE id = $1 AND active = true', [targetMusicianId]);
  if (targetRes.rows.length === 0) {
    const err = new Error('Target teammate not found');
    err.statusCode = 404;
    throw err;
  }
  const target = targetRes.rows[0];

  if (!matchesRole(posName, target.roles)) {
    const err = new Error(`${target.name} is not eligible for ${posName}`);
    err.statusCode = 400;
    throw err;
  }

  // Reject swap if target teammate has an active blackout on service_date
  const svcRes = await dbClient.query('SELECT service_date FROM services WHERE id = $1', [serviceId]);
  if (svcRes.rows.length === 0) {
    const err = new Error('Service not found');
    err.statusCode = 404;
    throw err;
  }
  const blockedIds = await getBlackoutMusicianIdsForDate(dbClient, svcRes.rows[0].service_date);
  if (blockedIds.has(targetMusicianId)) {
    const err = new Error(`${target.name} has an active blackout date on this service date`);
    err.statusCode = 400;
    throw err;
  }

  const res = await dbClient.query(
    `INSERT INTO swap_requests (service_id, position_id, requester_musician_id, target_musician_id, status, reason)
     VALUES ($1, $2, $3, $4, 'pending_peer', $5)
     RETURNING *`,
    [serviceId, positionId, requesterMusicianId, targetMusicianId, reason || null]
  );

  return res.rows[0];
}

async function respondToSwapRequest(dbClient = db, swapId, { responderMusicianId, accept = true }) {
  return withTransaction(dbClient, async (tx) => {
    // Atomic claim: only 1 concurrent caller can transition 'pending_peer' -> 'processing'
    const claimRes = await tx.query(
      `UPDATE swap_requests
       SET status = 'processing', updated_at = NOW()
       WHERE id = $1 AND status = 'pending_peer'
       RETURNING *`,
      [swapId]
    );

    if (claimRes.rows.length === 0) {
      const checkRes = await tx.query('SELECT status FROM swap_requests WHERE id = $1 LIMIT 1', [swapId]);
      if (checkRes.rows.length === 0) {
        const err = new Error('Swap request not found');
        err.statusCode = 404;
        throw err;
      }
      const err = new Error(`Swap request is already ${checkRes.rows[0].status}`);
      err.statusCode = 409;
      throw err;
    }

    const claimed = claimRes.rows[0];
    if (responderMusicianId && String(claimed.target_musician_id) !== String(responderMusicianId)) {
      const err = new Error('Only the requested teammate can respond to this swap');
      err.statusCode = 403;
      throw err;
    }

    if (!accept) {
      const rejected = await tx.query(
        `UPDATE swap_requests SET status = 'rejected', updated_at = NOW() WHERE id = $1 RETURNING *`,
        [swapId]
      );
      return { swap: rejected.rows[0], queuedForAdmin: false };
    }

    const detailsRes = await tx.query(
      `SELECT s.service_date, s.service_type, p.name AS position_name,
              req_m.name AS requester_name, tgt_m.name AS target_name
       FROM services s
       JOIN positions_template p ON p.id = $2
       JOIN musicians req_m ON req_m.id = $3
       JOIN musicians tgt_m ON tgt_m.id = $4
       WHERE s.id = $1`,
      [claimed.service_id, claimed.position_id, claimed.requester_musician_id, claimed.target_musician_id]
    );
    const d = detailsRes.rows[0] || {};
    if (accept && d.service_date) {
      const blockedIds = await getBlackoutMusicianIdsForDate(tx, d.service_date);
      if (blockedIds.has(claimed.target_musician_id)) {
        const err = new Error(`${d.target_name || 'Teammate'} has an active blackout date on this service date`);
        err.statusCode = 400;
        throw err;
      }
    }

    const approval = await proposeApproval(tx, {
      actionType: 'swap_request',
      title: `Approve Swap: ${d.requester_name || 'Member'} → ${d.target_name || 'Teammate'} (${d.position_name || 'Role'})`,
      summary: `${d.target_name || 'Teammate'} accepted a swap from ${d.requester_name || 'Member'} for ${d.position_name || 'Role'} on ${String(d.service_date || '').slice(0, 10)} (${d.service_type || 'Service'}).`,
      dedupeKey: `swap_request:${claimed.id}`,
      requestedBy: 'peer_swap',
      payload: {
        swapId: claimed.id,
        serviceId: claimed.service_id,
        positionId: claimed.position_id,
        positionName: d.position_name,
        requesterMusicianId: claimed.requester_musician_id,
        requesterName: d.requester_name,
        targetMusicianId: claimed.target_musician_id,
        targetName: d.target_name,
      },
    });

    const updated = await tx.query(
      `UPDATE swap_requests SET status = 'pending_admin', approval_id = $1, updated_at = NOW() WHERE id = $2 RETURNING *`,
      [approval.approval?.id || null, swapId]
    );

    return { swap: updated.rows[0], approval: approval.approval, queuedForAdmin: true };
  });
}

async function listSwapsForService(dbClient = db, serviceId) {
  const res = await dbClient.query(
    `SELECT sr.*, p.name AS position_name, req_m.name AS requester_name, tgt_m.name AS target_name
     FROM swap_requests sr
     JOIN positions_template p ON p.id = sr.position_id
     JOIN musicians req_m ON req_m.id = sr.requester_musician_id
     JOIN musicians tgt_m ON tgt_m.id = sr.target_musician_id
     WHERE sr.service_id = $1
     ORDER BY sr.created_at DESC`,
    [serviceId]
  );
  return res.rows;
}

module.exports = {
  createSwapRequest,
  respondToSwapRequest,
  listSwapsForService,
};
