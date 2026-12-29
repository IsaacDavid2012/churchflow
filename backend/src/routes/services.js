const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const db = require('../config/db');
const { authMiddleware, requireRole } = require('../middleware/auth');
const { ROLES, hasRole } = require('../../../shared/roles');
const { serializeMusician } = require('../utils/piiSerializer');
const whatsappService = require('../services/whatsappService');
const analyticsService = require('../services/analyticsService');
const templateService = require('../services/templateService');
const swapService = require('../services/swapService');
const rehearsalService = require('../services/rehearsalService');
const { z, uuidSchema, swapBodySchema, rehearsalBodySchema, validate } = require('../validation');
const {
  autoShuffleService,
  manualOverrideSlot,
  checkDeadlineAndAutoPromote,
  computeFairnessRankings,
  getEligibleCandidatesForPosition,
  matchesRole,
} = require('../services/shuffleService');

router.use(authMiddleware);
router.use('/types', require('./serviceTypes'));

// GET /api/services/analytics/overview - Fairness, Burnout & Song Analytics
router.get('/analytics/overview', requireRole([ROLES.ADMIN, ROLES.PASTOR, ROLES.MANAGER, ROLES.LEADER]), async (req, res) => {
  try {
    const [team, songs] = await Promise.all([
      analyticsService.getTeamFairnessAndBurnout(db),
      analyticsService.getSongAnalytics(db),
    ]);
    res.json({ ...team, ...songs });
  } catch (err) {
    console.error('Analytics overview error:', err);
    res.status(500).json({ error: 'Failed to load analytics' });
  }
});

// Service-Type Templates (1-Click Service Creation)
router.get('/templates/:typeName', async (req, res) => {
  try {
    const template = await templateService.getTemplateByTypeName(db, req.params.typeName);
    res.json({ template });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load template' });
  }
});

router.post('/templates', requireRole([ROLES.ADMIN, ROLES.PASTOR, ROLES.MANAGER, ROLES.LEADER]), async (req, res) => {
  try {
    const { service_type_name, position_ids = [], default_time = '10:00 AM', default_runsheet = [], notes = '' } = req.body || {};
    if (!service_type_name) return res.status(400).json({ error: 'service_type_name is required' });
    const template = await templateService.upsertTemplate(db, {
      serviceTypeName: service_type_name,
      positionIds: position_ids,
      defaultTime: default_time,
      defaultRunsheet: default_runsheet,
      notes,
    });
    res.status(201).json({ success: true, template });
  } catch (err) {
    res.status(500).json({ error: 'Failed to save template' });
  }
});

router.post('/from-template', requireRole([ROLES.ADMIN, ROLES.PASTOR, ROLES.MANAGER, ROLES.LEADER]), async (req, res) => {
  try {
    const { service_type_name, service_date, campus_id = null, theme = '' } = req.body || {};
    if (!service_type_name || !service_date) {
      return res.status(400).json({ error: 'service_type_name and service_date are required' });
    }
    const result = await templateService.createServiceFromTemplate(db, {
      serviceTypeName: service_type_name,
      serviceDate: service_date,
      campusId: campus_id,
      theme,
    });
    res.status(201).json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ error: 'Failed to create service from template' });
  }
});

// Peer Swap & Rehearsal Routes
router.get('/:id/swaps', async (req, res) => {
  try {
    const swaps = await swapService.listSwapsForService(db, req.params.id);
    res.json({ swaps });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load swap requests' });
  }
});

async function isOwnMusician(user, musicianId) {
  if (!user?.id || !musicianId) return false;
  if (hasRole(user.role, [ROLES.ADMIN, ROLES.PASTOR, ROLES.MANAGER, ROLES.LEADER])) return true;
  const mRes = await db.query('SELECT user_id FROM musicians WHERE id = $1 LIMIT 1', [musicianId]);
  return Boolean(mRes.rows[0]?.user_id && String(mRes.rows[0].user_id) === String(user.id));
}

router.post('/:id/swaps', validate({ params: z.object({ id: uuidSchema }), body: swapBodySchema }), async (req, res) => {
  try {
    const { position_id, requester_musician_id, target_musician_id, reason = '' } = req.body || {};
    if (!(await isOwnMusician(req.user, requester_musician_id))) {
      return res.status(403).json({ error: 'Forbidden: You can only request swaps for your own assignment' });
    }
    const swap = await swapService.createSwapRequest(db, {
      serviceId: req.params.id,
      positionId: position_id,
      requesterMusicianId: requester_musician_id,
      targetMusicianId: target_musician_id,
      reason,
    });
    res.status(201).json({ success: true, swap });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message || 'Failed to create swap request' });
  }
});

router.post('/swaps/:swapId/respond', async (req, res) => {
  try {
    const { responder_musician_id, accept = true } = req.body || {};
    if (!(await isOwnMusician(req.user, responder_musician_id))) {
      return res.status(403).json({ error: 'Forbidden: You can only respond to swaps addressed to you' });
    }
    const result = await swapService.respondToSwapRequest(db, req.params.swapId, {
      responderMusicianId: responder_musician_id,
      accept: Boolean(accept),
    });
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message || 'Failed to respond to swap' });
  }
});

router.get('/:id/rehearsal', async (req, res) => {
  try {
    const rehearsal = await rehearsalService.getRehearsalForService(db, req.params.id);
    res.json({ rehearsal });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load rehearsal' });
  }
});

router.post('/:id/rehearsal', requireRole([ROLES.ADMIN, ROLES.PASTOR, ROLES.MANAGER, ROLES.LEADER]), validate({ params: z.object({ id: uuidSchema }), body: rehearsalBodySchema }), async (req, res) => {
  try {
    const { rehearsal_date, call_time, location = 'Main Sanctuary', notes = '' } = req.body || {};
    if (!rehearsal_date || !call_time) {
      return res.status(400).json({ error: 'rehearsal_date and call_time are required' });
    }
    const rehearsal = await rehearsalService.upsertRehearsal(db, req.params.id, {
      rehearsalDate: rehearsal_date,
      callTime: call_time,
      location,
      notes,
    });
    res.status(201).json({ success: true, rehearsal });
  } catch (err) {
    res.status(500).json({ error: 'Failed to save rehearsal' });
  }
});

router.post('/:id/rehearsal/attendance', async (req, res) => {
  try {
    const { musician_id, status = 'attending' } = req.body || {};
    if (!musician_id) return res.status(400).json({ error: 'musician_id is required' });
    if (!(await isOwnMusician(req.user, musician_id))) {
      return res.status(403).json({ error: 'Forbidden: You can only update your own rehearsal attendance' });
    }
    const rehearsal = await rehearsalService.getRehearsalForService(db, req.params.id);
    if (!rehearsal) return res.status(404).json({ error: 'No rehearsal scheduled for this service' });
    const record = await rehearsalService.setRehearsalAttendance(db, rehearsal.id, musician_id, status);
    res.json({ success: true, attendance: record });
  } catch (err) {
    res.status(500).json({ error: 'Failed to update rehearsal attendance' });
  }
});

// GET /api/services - List services (pre-aggregated CTEs, optional ?limit, ?offset, ?from_date, ?to_date, X-Total-Count)
router.get('/', async (req, res) => {
  try {
    const { limit, offset, from_date, to_date } = req.query;
    const params = [];
    const whereClauses = [];

    if (from_date) {
      params.push(from_date);
      whereClauses.push(`s.service_date >= $${params.length}`);
    }
    if (to_date) {
      params.push(to_date);
      whereClauses.push(`s.service_date <= $${params.length}`);
    }

    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';
    const countRes = await db.query(`SELECT COUNT(*) FROM services s ${whereSql}`, params);
    const totalCount = parseInt(countRes.rows[0]?.count || '0', 10);
    res.setHeader('X-Total-Count', String(totalCount));

    const resolvedLimit = limit !== undefined ? Math.min(500, Math.max(1, parseInt(limit, 10) || 50)) : 50;
    const resolvedOffset = offset !== undefined ? Math.max(0, parseInt(offset, 10) || 0) : 0;

    params.push(resolvedLimit, resolvedOffset);
    const limitParam = `$${params.length - 1}`;
    const offsetParam = `$${params.length}`;

    const query = `
      WITH paged_services AS (
        SELECT s.*
        FROM services s
        ${whereSql}
        ORDER BY s.service_date DESC
        LIMIT ${limitParam} OFFSET ${offsetParam}
      ),
      plan_counts AS (
        SELECT spi.service_id, COUNT(*) AS cnt
        FROM service_plan_items spi
        JOIN paged_services ps ON ps.id = spi.service_id
        WHERE spi.item_type != 'song'
        GROUP BY spi.service_id
      ),
      avail_counts AS (
        SELECT a.service_id,
               COUNT(*) FILTER (WHERE a.status = 'available') AS available_count,
               COUNT(*) FILTER (WHERE a.status = 'declined') AS declined_count
        FROM availability a
        JOIN paged_services ps ON ps.id = a.service_id
        GROUP BY a.service_id
      ),
      assign_stats AS (
        SELECT asg.service_id,
               COUNT(*) FILTER (
                 WHERE asg.musician_id IS NOT NULL AND asg.status = 'confirmed'
                   AND (ps.position_ids IS NULL OR asg.position_id = ANY(ps.position_ids))
               ) AS confirmed_assignments_count,
               COUNT(*) FILTER (
                 WHERE asg.musician_id IS NOT NULL
                   AND (ps.position_ids IS NULL OR asg.position_id = ANY(ps.position_ids))
               ) AS total_assignments_count,
               COALESCE(
                 json_agg(
                   json_build_object(
                     'positionName', pt.name,
                     'primary', json_build_object('name', m_asg.name)
                   )
                   ORDER BY pt.sort_order ASC, pt.name ASC
                 ) FILTER (
                   WHERE asg.role_slot = 'primary'
                     AND asg.musician_id IS NOT NULL
                     AND asg.status != 'declined'
                     AND (ps.position_ids IS NULL OR pt.id = ANY(ps.position_ids))
                 ),
                 '[]'::json
               ) AS lineup
        FROM assignments asg
        JOIN paged_services ps ON ps.id = asg.service_id
        JOIN positions_template pt ON pt.id = asg.position_id
        LEFT JOIN musicians m_asg ON m_asg.id = asg.musician_id
        GROUP BY asg.service_id
      ),
      total_pos AS (
        SELECT COUNT(*) AS cnt FROM positions_template
      )
      SELECT
        s.id,
        s.service_date::text AS service_date,
        s.service_time,
        s.service_type,
        s.campus_id,
        c.name AS campus_name,
        s.theme,
        s.token,
        s.worship_leader_id,
        s.notes,
        s.status,
        s.deadline_hours_before,
        s.position_ids,
        s.created_at,
        s.updated_at,
        wl.name AS worship_leader_name,
        COALESCE(pc.cnt, 0) AS plan_items_count,
        CASE
          WHEN s.position_ids IS NOT NULL THEN COALESCE(array_length(s.position_ids, 1), 0)
          ELSE (SELECT cnt FROM total_pos)
        END AS required_positions_count,
        COALESCE(ast.lineup, '[]'::json) AS lineup,
        COALESCE(av.available_count, 0) AS available_count,
        COALESCE(av.declined_count, 0) AS declined_count,
        COALESCE(ast.confirmed_assignments_count, 0) AS confirmed_assignments_count,
        COALESCE(ast.total_assignments_count, 0) AS total_assignments_count
      FROM paged_services s
      LEFT JOIN campuses c ON c.id = s.campus_id
      LEFT JOIN musicians wl ON wl.id = s.worship_leader_id
      LEFT JOIN plan_counts pc ON pc.service_id = s.id
      LEFT JOIN avail_counts av ON av.service_id = s.id
      LEFT JOIN assign_stats ast ON ast.service_id = s.id
      ORDER BY s.service_date DESC
    `;

    const result = await db.query(query, params);
    res.json(result.rows);
  } catch (err) {
    console.error('Fetch services error:', err);
    res.status(500).json({ error: 'Failed to fetch services' });
  }
});

// POST /api/services - Create a new service (Admin, Pastor, Manager)
router.post('/', requireRole([ROLES.ADMIN, ROLES.PASTOR, ROLES.MANAGER, ROLES.LEADER]), async (req, res) => {
  const { service_date, service_time, service_type, campus_id, theme, notes, deadline_hours_before, position_ids } = req.body;
  if (!service_date) {
    return res.status(400).json({ error: 'Service date is required' });
  }

  try {
    const token = uuidv4();
    const resolvedPositionIds = Array.isArray(position_ids) && position_ids.length > 0 ? position_ids : null;
    const result = await db.query(
      `
      INSERT INTO services (service_date, service_time, service_type, campus_id, theme, token, notes, status, deadline_hours_before, position_ids)
      VALUES ($1, $2, $3, $4, $5, $6, $7, 'availability_open', $8, $9)
      RETURNING *
    `,
      [
        service_date,
        service_time || '10:00 AM',
        service_type || 'Sunday Morning Celebration',
        campus_id || null,
        theme || '',
        token,
        notes || '',
        parseInt(deadline_hours_before || '48', 10),
        resolvedPositionIds,
      ]
    );

    const service = result.rows[0];

    // Log notification
    await db.query(
      `
      INSERT INTO notifications_log (service_id, type, message, metadata)
      VALUES ($1, 'service_created', $2, $3)
    `,
      [
        service.id,
        `New service created for ${service.service_date}`,
        JSON.stringify({ createdBy: req.user.name, serviceDate: service.service_date, positionIds: resolvedPositionIds }),
      ]
    );

    res.status(201).json(service);
  } catch (err) {
    console.error('Create service error:', err);
    res.status(500).json({ error: 'Failed to create service' });
  }
});

// PUT /api/services/:id - Update service details (Admin, Pastor, Manager only)
router.put('/:id', requireRole([ROLES.ADMIN, ROLES.PASTOR, ROLES.MANAGER, ROLES.LEADER]), async (req, res) => {
  const { id } = req.params;
  const { service_date, service_time, service_type, campus_id, theme, notes, deadline_hours_before, status, position_ids } = req.body;

  try {
    const result = await db.query(
      `
      UPDATE services
      SET 
        service_date = COALESCE($1, service_date),
        service_time = COALESCE($2, service_time),
        service_type = COALESCE($3, service_type),
        campus_id = COALESCE($4, campus_id),
        theme = COALESCE($5, theme),
        notes = COALESCE($6, notes),
        deadline_hours_before = COALESCE($7, deadline_hours_before),
        status = COALESCE($8, status),
        position_ids = COALESCE($9, position_ids),
        updated_at = NOW()
      WHERE id = $10
      RETURNING *
    `,
      [
        service_date,
        service_time,
        service_type,
        campus_id !== undefined ? campus_id : null,
        theme,
        notes,
        deadline_hours_before !== undefined ? parseInt(deadline_hours_before, 10) : undefined,
        status,
        Array.isArray(position_ids) && position_ids.length > 0 ? position_ids : null,
        id
      ]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Service not found' });
    }

    res.json(result.rows[0]);
  } catch (err) {
    console.error('Update service error:', err);
    res.status(500).json({ error: 'Failed to update service' });
  }
});

// DELETE /api/services/:id - Delete a service (Admin and Pastor only - Managers cannot delete)
router.delete('/:id', requireRole([ROLES.ADMIN, ROLES.PASTOR]), async (req, res) => {
  const { id } = req.params;
  try {
    const result = await db.query('DELETE FROM services WHERE id = $1 RETURNING *', [id]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Service not found' });
    }
    res.json({ success: true, message: 'Service deleted successfully', service: result.rows[0] });
  } catch (err) {
    console.error('Delete service error:', err);
    res.status(500).json({ error: 'Failed to delete service' });
  }
});

// GET /api/services/:id - Get full service details & current lineup
router.get('/:id', async (req, res) => {
  const { id } = req.params;

  try {
    // 1. Fetch service info
    const serviceRes = await db.query(
      `
      SELECT 
        s.id,
        s.service_date::text AS service_date,
        s.service_time,
        s.service_type,
        s.campus_id,
        c.name AS campus_name,
        s.theme,
        s.token,
        s.worship_leader_id,
        s.notes,
        s.status,
        s.deadline_hours_before,
        s.position_ids,
        s.created_at,
        s.updated_at,
        wl.name AS worship_leader_name,
        wl.email AS worship_leader_email,
        wl.phone AS worship_leader_phone
      FROM services s
      LEFT JOIN campuses c ON c.id = s.campus_id
      LEFT JOIN musicians wl ON wl.id = s.worship_leader_id
      WHERE s.id = $1
    `,
      [id]
    );

    if (serviceRes.rows.length === 0) {
      return res.status(404).json({ error: 'Service not found' });
    }
    const service = serviceRes.rows[0];

    // 2. Fetch enabled positions for this service (or all positions if position_ids is NULL)
    const activePositionIds = Array.isArray(service.position_ids) && service.position_ids.length > 0 ? service.position_ids : null;
    const posRes = await db.query(
      'SELECT * FROM positions_template WHERE ($1::uuid[] IS NULL OR id = ANY($1::uuid[])) ORDER BY sort_order ASC, name ASC',
      [activePositionIds]
    );
    const positions = posRes.rows;

    // 3. Fetch assignments with musician details
    const assignmentsRes = await db.query(
      `
      SELECT 
        a.id AS assignment_id,
        a.position_id,
        a.musician_id,
        a.role_slot,
        a.status AS assignment_status,
        a.notes,
        a.assigned_at,
        m.name AS musician_name,
        m.email AS musician_email,
        m.phone AS musician_phone,
        m.roles AS musician_roles
      FROM assignments a
      LEFT JOIN musicians m ON m.id = a.musician_id
      WHERE a.service_id = $1
    `,
      [id]
    );

    // Compute fairness ranking to show last served date for each assigned musician
    const fairnessScores = await computeFairnessRankings(db, service.service_date);
    const scoreMap = new Map();
    fairnessScores.forEach((m) => {
      scoreMap.set(m.id, {
        lastServedDate: m.last_served_date,
        daysSinceLastServed: m.days_since_last_served,
        totalConfirmedServes: m.total_confirmed_serves,
      });
    });

    // 4. Fetch availability counts
    const availRes = await db.query(
      `
      SELECT 
        av.status,
        COUNT(av.id) AS count,
        json_agg(
          json_build_object(
            'musician_id', m.id,
            'name', m.name,
            'roles', m.roles,
            'phone', m.phone,
            'responded_at', av.responded_at
          )
        ) AS responders
      FROM availability av
      JOIN musicians m ON m.id = av.musician_id
      WHERE av.service_id = $1
      GROUP BY av.status
    `,
      [id]
    );

    const availabilitySummary = {
      available: [],
      declined: [],
    };

    availRes.rows.forEach((row) => {
      if (row.status === 'available') {
        availabilitySummary.available = row.responders || [];
      } else if (row.status === 'declined') {
        availabilitySummary.declined = row.responders || [];
      }
    });

    // Structure lineup by position
    const lineup = positions.map((pos) => {
      const posAssignments = assignmentsRes.rows.filter((a) => a.position_id === pos.id);
      const primary = posAssignments.find((a) => a.role_slot === 'primary') || null;
      const backup = posAssignments.find((a) => a.role_slot === 'backup') || null;

      const enrichMusician = (asg) => {
        if (!asg || !asg.musician_id) return null;
        const score = scoreMap.get(asg.musician_id) || {};
        return {
          assignmentId: asg.assignment_id,
          musicianId: asg.musician_id,
          name: asg.musician_name,
          email: asg.musician_email,
          phone: asg.musician_phone,
          roles: asg.musician_roles,
          status: asg.assignment_status,
          notes: asg.notes,
          assignedAt: asg.assigned_at,
          lastServedDate: score.lastServedDate || null,
          daysSinceLastServed: score.daysSinceLastServed ?? null,
          totalConfirmedServes: score.totalConfirmedServes || 0,
        };
      };

      return {
        positionId: pos.id,
        positionName: pos.name,
        ministry: pos.ministry || 'Worship Team',
        sortOrder: pos.sort_order,
        primary: enrichMusician(primary),
        backup: enrichMusician(backup),
      };
    });

    // 5. Fetch Service Plan / Order of Service items
    const planRes = await db.query(
      `
      SELECT 
        spi.*,
        sng.title AS song_title,
        sng.artist AS song_artist,
        sng.bpm AS song_bpm,
        sng.time_signature AS song_time_signature,
        sng.ccli_number AS song_ccli,
        sng.chart_url AS song_chart_url,
        sng.youtube_url AS song_youtube_url
      FROM service_plan_items spi
      LEFT JOIN songs sng ON sng.id = spi.song_id
      WHERE spi.service_id = $1
      ORDER BY spi.item_order ASC, spi.created_at ASC
    `,
      [id]
    );

    res.json({
      service,
      lineup,
      planItems: planRes.rows,
      availability: availabilitySummary,
    });
  } catch (err) {
    console.error('Fetch service detail error:', err);
    res.status(500).json({ error: 'Failed to fetch service detail' });
  }
});

// GET /api/services/:id/plan - Get Order of Service items
router.get('/:id/plan', async (req, res) => {
  const { id } = req.params;
  try {
    const planRes = await db.query(
      `
      SELECT 
        spi.*,
        sng.title AS song_title,
        sng.artist AS song_artist,
        sng.bpm AS song_bpm,
        sng.time_signature AS song_time_signature,
        sng.chart_url AS song_chart_url,
        sng.youtube_url AS song_youtube_url
      FROM service_plan_items spi
      LEFT JOIN songs sng ON sng.id = spi.song_id
      WHERE spi.service_id = $1
      ORDER BY spi.item_order ASC
    `,
      [id]
    );
    res.json(planRes.rows);
  } catch (err) {
    console.error('Fetch plan error:', err);
    res.status(500).json({ error: 'Failed to fetch service plan' });
  }
});

// POST /api/services/:id/plan - Add an item to Order of Service (Admin, Pastor, Manager only)
router.post('/:id/plan', requireRole([ROLES.ADMIN, ROLES.PASTOR, ROLES.MANAGER, ROLES.LEADER]), async (req, res) => {
  const { id } = req.params;
  const { item_type, title, duration_minutes, leader, presenter, song_id, song_key, notes } = req.body;

  if (!title) {
    return res.status(400).json({ error: 'Item title is required' });
  }

  try {
    const maxOrderRes = await db.query('SELECT MAX(item_order) as max_order FROM service_plan_items WHERE service_id = $1', [id]);
    const nextOrder = (maxOrderRes.rows[0].max_order || 0) + 1;

    const result = await db.query(
      `
      INSERT INTO service_plan_items (
        service_id, item_order, item_type, title, duration_minutes, leader, song_id, song_key, notes
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      RETURNING *
    `,
      [
        id,
        nextOrder,
        item_type || 'item',
        title.trim(),
        duration_minutes ? parseInt(duration_minutes, 10) : 5,
        leader || presenter || '',
        song_id || null,
        song_key || null,
        notes || ''
      ]
    );

    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('Add plan item error:', err);
    res.status(500).json({ error: 'Failed to add plan item' });
  }
});

// PUT /api/services/:id/plan/:itemId - Update an Order of Service item (Admin, Pastor, Manager only)
router.put('/:id/plan/:itemId', requireRole([ROLES.ADMIN, ROLES.PASTOR, ROLES.MANAGER, ROLES.LEADER]), async (req, res) => {
  const { id, itemId } = req.params;
  const { item_type, title, duration_minutes, leader, presenter, song_id, song_key, notes, item_order } = req.body;

  try {
    const resolvedLeader = leader !== undefined ? leader : presenter;
    const result = await db.query(
      `
      UPDATE service_plan_items
      SET 
        item_type = COALESCE($1, item_type),
        title = COALESCE($2, title),
        duration_minutes = COALESCE($3, duration_minutes),
        leader = COALESCE($4, leader),
        song_id = $5,
        song_key = $6,
        notes = COALESCE($7, notes),
        item_order = COALESCE($8, item_order)
      WHERE id = $9 AND service_id = $10
      RETURNING *
    `,
      [
        item_type,
        title ? title.trim() : undefined,
        duration_minutes !== undefined ? parseInt(duration_minutes, 10) : undefined,
        resolvedLeader,
        song_id || null,
        song_key || null,
        notes,
        item_order !== undefined ? parseInt(item_order, 10) : undefined,
        itemId,
        id
      ]
    );

    if (result.rows.length === 0) return res.status(404).json({ error: 'Plan item not found' });
    res.json(result.rows[0]);
  } catch (err) {
    console.error('Update plan item error:', err);
    res.status(500).json({ error: 'Failed to update plan item' });
  }
});

// DELETE /api/services/:id/plan/:itemId - Delete an Order of Service item (Admin, Pastor, Manager only)
router.delete('/:id/plan/:itemId', requireRole([ROLES.ADMIN, ROLES.PASTOR, ROLES.MANAGER, ROLES.LEADER]), async (req, res) => {
  const { id, itemId } = req.params;
  try {
    const result = await db.query(
      'DELETE FROM service_plan_items WHERE id = $1 AND service_id = $2 RETURNING id',
      [itemId, id]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Plan item not found' });
    res.json({ message: 'Plan item deleted' });
  } catch (err) {
    console.error('Delete plan item error:', err);
    res.status(500).json({ error: 'Failed to delete plan item' });
  }
});

// POST /api/services/:id/select-worship-leader or /:id/worship-leader (Admin, Pastor, Manager only)
router.post(['/:id/select-worship-leader', '/:id/worship-leader'], requireRole([ROLES.ADMIN, ROLES.PASTOR, ROLES.MANAGER, ROLES.LEADER]), async (req, res) => {
  const { id } = req.params;
  const { worship_leader_id, auto_roster = false } = req.body;

  try {
    const sRes = await db.query('SELECT * FROM services WHERE id = $1', [id]);
    if (sRes.rows.length === 0) return res.status(404).json({ error: 'Service not found' });

    let wlName = 'None';
    if (worship_leader_id) {
      const mRes = await db.query('SELECT name, roles FROM musicians WHERE id = $1', [worship_leader_id]);
      if (mRes.rows.length === 0) {
        return res.status(404).json({ error: 'Selected team member not found' });
      }
      const m = mRes.rows[0];
      if (!matchesRole('Worship Leader', m.roles) && !matchesRole('Team Lead', m.roles)) {
        return res.status(400).json({ error: `${m.name} is not eligible for Worship Leader / Team Lead` });
      }
      wlName = m.name;
    }

    await db.query('UPDATE services SET worship_leader_id = $1, updated_at = NOW() WHERE id = $2', [
      worship_leader_id || null,
      id,
    ]);

    const wlPosRes = await db.query("SELECT id FROM positions_template WHERE LOWER(name) LIKE '%worship leader%' OR LOWER(name) LIKE '%team lead%' LIMIT 1");
    if (wlPosRes.rows.length > 0) {
      const wlPosId = wlPosRes.rows[0].id;
      if (worship_leader_id) {
        await db.query(
          `INSERT INTO assignments (service_id, position_id, musician_id, role_slot, status, assigned_at)
           VALUES ($1, $2, $3, 'primary', 'pending', NOW())
           ON CONFLICT (service_id, position_id, role_slot)
           DO UPDATE SET musician_id = EXCLUDED.musician_id, status = 'pending', assigned_at = NOW()`,
          [id, wlPosId, worship_leader_id]
        );
      } else {
        await db.query(
          `UPDATE assignments SET musician_id = NULL, status = 'pending', assigned_at = NOW()
           WHERE service_id = $1 AND position_id = $2 AND role_slot = 'primary'`,
          [id, wlPosId]
        );
      }
    }

    let shuffleResult = null;
    if (worship_leader_id && auto_roster === true) {
      // Only auto-draft the rest of the lineup if auto_roster toggle is explicitly enabled
      shuffleResult = await autoShuffleService(db, id, { includeBackup: false });
    }

    const msg = `Team Leader set to ${wlName} by ${req.user.name}${shuffleResult ? ' and remaining slots auto-scheduled.' : '.'}`;
    await db.query(
      'INSERT INTO notifications_log (service_id, type, message, metadata) VALUES ($1, $2, $3, $4)',
      [id, 'worship_leader_selected', msg, JSON.stringify({ worshipLeaderId: worship_leader_id, autoRoster: auto_roster, updatedBy: req.user.name, shuffleResult })]
    );

    res.json({ success: true, message: msg, worship_leader_id, shuffleResult });
  } catch (err) {
    console.error('Select worship leader error:', err);
    res.status(500).json({ error: 'Failed to update team leader' });
  }
});

// POST /api/services/:id/shuffle - Trigger auto-shuffle algorithm (Admin, Pastor, Manager)
router.post('/:id/shuffle', requireRole([ROLES.ADMIN, ROLES.PASTOR, ROLES.MANAGER, ROLES.LEADER]), async (req, res) => {
  const { id } = req.params;
  const { pool = 'auto' } = req.body;
  try {
    const result = await autoShuffleService(db, id, { pool, includeBackup: false });

    await db.query(
      'INSERT INTO notifications_log (service_id, type, message, metadata) VALUES ($1, $2, $3, $4)',
      [
        id,
        'reshuffle',
        `Auto-shuffle executed by ${req.user.name}: ${result.assignedCount} slots rostered.`,
        JSON.stringify({ triggeredBy: req.user.name, result }),
      ]
    );

    res.json(result);
  } catch (err) {
    console.error('Auto-shuffle error:', err);
    res.status(500).json({ error: err.message || 'Auto-shuffle failed' });
  }
});

// POST /api/services/:id/override or /:id/assignments/override (Admin, Pastor, Manager, Leader)
router.post(['/:id/override', '/:id/assignments/override'], requireRole([ROLES.ADMIN, ROLES.PASTOR, ROLES.MANAGER, ROLES.LEADER]), async (req, res) => {
  const { id } = req.params;
  const { position_id, role_slot, musician_id, notes, auto_roster = false, notify_whatsapp = false } = req.body;

  if (!position_id || !role_slot) {
    return res.status(400).json({ error: 'position_id and role_slot are required' });
  }

  try {
    const posRes = await db.query('SELECT name FROM positions_template WHERE id = $1', [position_id]);
    if (posRes.rows.length === 0) return res.status(404).json({ error: 'Position not found' });
    const posName = posRes.rows[0].name;

    let musName = 'Unassigned';
    let assignedMusician = null;
    if (musician_id) {
      const mRes = await db.query('SELECT id, name, phone, roles FROM musicians WHERE id = $1', [musician_id]);
      if (mRes.rows.length === 0) return res.status(404).json({ error: 'Team member not found' });
      assignedMusician = mRes.rows[0];
      if (!matchesRole(posName, assignedMusician.roles)) {
        return res.status(400).json({ error: `${assignedMusician.name} is not eligible for ${posName}` });
      }
      musName = assignedMusician.name || 'Member';
    }

    const result = await manualOverrideSlot(db, id, position_id, role_slot, musician_id || null, notes || '');

    let shuffleResult = null;
    if (musician_id && auto_roster === true) {
      shuffleResult = await autoShuffleService(db, id, { includeBackup: false, preserveExisting: true });
    }

    let whatsappResult = null;
    if (notify_whatsapp && assignedMusician && assignedMusician.phone) {
      const sRes = await db.query('SELECT * FROM services WHERE id = $1', [id]);
      const service = sRes.rows[0];
      if (service) {
        const sendRes = await whatsappService.sendSingleVolunteerScheduleUpdate({
          musician: assignedMusician,
          service,
          positionName: posName,
          positionId: position_id,
          isFinalised: false,
          dbClient: db,
        });
        whatsappResult = {
          sent: Boolean(sendRes.success),
          musician: assignedMusician.name,
          phone: assignedMusician.phone,
          error: sendRes.error || null,
        };
      }
    }

    const msg = `Manual assignment: ${posName} set to ${musName} by ${req.user.name}${shuffleResult ? ' (and remaining positions auto-filled)' : ''}${whatsappResult?.sent ? ' [WhatsApp invite sent]' : ''}.`;
    await db.query(
      'INSERT INTO notifications_log (service_id, type, message, metadata) VALUES ($1, $2, $3, $4)',
      [
        id,
        'manual_override',
        msg,
        JSON.stringify({
          positionId: position_id,
          roleSlot: role_slot,
          musicianId: musician_id,
          autoRoster: auto_roster,
          notifyWhatsapp: Boolean(notify_whatsapp),
          whatsappSent: Boolean(whatsappResult?.sent),
          updatedBy: req.user.name,
        }),
      ]
    );

    res.json({ success: true, message: msg, assignment: result, shuffleResult, whatsappResult });
  } catch (err) {
    console.error('Manual override error:', err);
    res.status(500).json({ error: err.message || 'Manual override failed' });
  }
});

// POST /api/services/:id/confirm or /:id/assignments/confirm (Admin, Pastor, Manager only)
router.post(['/:id/confirm', '/:id/assignments/confirm'], requireRole([ROLES.ADMIN, ROLES.PASTOR, ROLES.MANAGER, ROLES.LEADER]), async (req, res) => {
  const { id } = req.params;
  try {
    const sRes = await db.query(
      "UPDATE services SET status = 'confirmed', updated_at = NOW() WHERE id = $1 RETURNING *",
      [id]
    );

    if (sRes.rows.length === 0) return res.status(404).json({ error: 'Service not found' });

    await db.query(
      "UPDATE assignments SET status = 'confirmed' WHERE service_id = $1 AND role_slot = 'primary' AND musician_id IS NOT NULL AND status != 'declined'",
      [id]
    );

    const msg = `Service lineup for ${sRes.rows[0].service_date} confirmed by ${req.user.name}`;
    await db.query(
      'INSERT INTO notifications_log (service_id, type, message, metadata) VALUES ($1, $2, $3, $4)',
      [id, 'lineup_confirmed', msg, JSON.stringify({ confirmedBy: req.user.name })]
    );

    whatsappService.sendAdminLineupConfirmedAlert({
      dbClient: db,
      serviceId: id,
      confirmedBy: req.user.name,
    }).catch((err) => console.error('[WhatsApp Admin Lineup Alert Error]:', err));

    res.json({ success: true, message: msg, service: sRes.rows[0] });
  } catch (err) {
    console.error('Confirm lineup error:', err);
    res.status(500).json({ error: 'Failed to confirm lineup' });
  }
});

// POST /api/services/:id/check-deadline (Admin, Pastor, Manager only)
router.post('/:id/check-deadline', requireRole([ROLES.ADMIN, ROLES.PASTOR, ROLES.MANAGER, ROLES.LEADER]), async (req, res) => {
  const { id } = req.params;
  try {
    const result = await checkDeadlineAndAutoPromote(db, id);
    res.json(result);
  } catch (err) {
    console.error('Deadline check error:', err);
    res.status(500).json({ error: 'Failed to check deadline' });
  }
});

// GET /api/services/:id/candidates/:positionId
router.get('/:id/candidates/:positionId', async (req, res) => {
  const { id, positionId } = req.params;
  const { only_matching } = req.query;

  try {
    const sRes = await db.query('SELECT * FROM services WHERE id = $1', [id]);
    if (sRes.rows.length === 0) return res.status(404).json({ error: 'Service not found' });
    const service = sRes.rows[0];

    const posRes = await db.query('SELECT * FROM positions_template WHERE id = $1', [positionId]);
    if (posRes.rows.length === 0) return res.status(404).json({ error: 'Position not found' });
    const pos = posRes.rows[0];

    const musiciansRes = await db.query(
      `
      SELECT 
        m.id,
        m.name,
        m.roles,
        m.active,
        COALESCE(av.status, 'no_response') AS availability_status,
        MAX(s_prev.service_date) AS last_served_date,
        COUNT(a_prev.id) FILTER (WHERE a_prev.status = 'confirmed') AS total_confirmed_serves
      FROM musicians m
      LEFT JOIN availability av ON av.musician_id = m.id AND av.service_id = $1
      LEFT JOIN assignments a_prev ON a_prev.musician_id = m.id AND a_prev.status = 'confirmed'
      LEFT JOIN services s_prev ON s_prev.id = a_prev.service_id AND s_prev.service_date < $2
      WHERE m.active = true
      GROUP BY m.id, m.name, m.roles, m.active, av.status
      ORDER BY 
        (av.status = 'available') DESC,
        last_served_date ASC NULLS FIRST,
        total_confirmed_serves ASC,
        m.name ASC
    `,
      [id, service.service_date]
    );

    const currentAssignments = await db.query(
      'SELECT musician_id, role_slot, p.name as position_name FROM assignments a JOIN positions_template p ON p.id = a.position_id WHERE a.service_id = $1 AND a.musician_id IS NOT NULL AND a.status != $2',
      [id, 'declined']
    );

    const assignMap = new Map();
    currentAssignments.rows.forEach((a) => {
      assignMap.set(a.musician_id, `${a.position_name} (${a.role_slot})`);
    });

    let candidates = musiciansRes.rows.map((m) => {
      const hasRole = matchesRole(pos.name, m.roles);

      return {
        ...m,
        has_role: hasRole,
        is_worship_leader: service.worship_leader_id === m.id,
        currently_assigned_as: assignMap.get(m.id) || null,
      };
    });

    // Strictly return only candidates eligible for this role by default
    if (only_matching !== 'false') {
      candidates = candidates.filter((c) => c.has_role);
    }

    res.json({
      position: pos,
      candidates: candidates.map((c) => serializeMusician(c, req.user)),
    });
  } catch (err) {
    console.error('Candidate fetch error:', err);
    res.status(500).json({ error: 'Failed to fetch candidate list' });
  }
});

// DELETE /api/services/:id/positions/:positionId - Remove a cancelled role from this service only
router.delete('/:id/positions/:positionId', requireRole([ROLES.ADMIN, ROLES.PASTOR, ROLES.MANAGER, ROLES.LEADER]), async (req, res) => {
  const { id, positionId } = req.params;

  try {
    const sRes = await db.query('SELECT id, position_ids FROM services WHERE id = $1', [id]);
    if (sRes.rows.length === 0) {
      return res.status(404).json({ error: 'Service not found' });
    }
    const service = sRes.rows[0];

    const posRes = await db.query('SELECT id, name FROM positions_template WHERE id = $1', [positionId]);
    if (posRes.rows.length === 0) {
      return res.status(404).json({ error: 'Position not found' });
    }
    const posName = posRes.rows[0].name;

    let currentIds = Array.isArray(service.position_ids) && service.position_ids.length > 0
      ? service.position_ids
      : null;

    if (!currentIds) {
      const allPosRes = await db.query('SELECT id FROM positions_template ORDER BY sort_order ASC, name ASC');
      currentIds = allPosRes.rows.map((r) => r.id);
    }

    const updatedIds = currentIds.filter((pid) => String(pid) !== String(positionId));
    if (updatedIds.length === 0) {
      return res.status(400).json({ error: 'Cannot remove the last remaining role from a service.' });
    }

    await db.query('UPDATE services SET position_ids = $1, updated_at = NOW() WHERE id = $2', [
      updatedIds,
      id,
    ]);

    await db.query('DELETE FROM assignments WHERE service_id = $1 AND position_id = $2', [id, positionId]);

    const msg = `Removed cancelled role "${posName}" from this service by ${req.user?.name || 'Admin'}.`;
    await db.query(
      'INSERT INTO notifications_log (service_id, type, message, metadata) VALUES ($1, $2, $3, $4)',
      [id, 'role_removed', msg, JSON.stringify({ positionId, positionName: posName, removedBy: req.user?.name })]
    );

    res.json({ success: true, message: msg, position_ids: updatedIds, removedPositionId: positionId });
  } catch (err) {
    console.error('Remove service position error:', err);
    res.status(500).json({ error: 'Failed to remove role from service' });
  }
});

// GET /api/services/whatsapp/status - Check if WhatsApp automated gateway is connected
router.get('/whatsapp/status', requireRole([ROLES.ADMIN, ROLES.PASTOR, ROLES.MANAGER, ROLES.LEADER]), async (req, res) => {
  try {
    const ready = await whatsappService.isReady();
    res.json({ ready, gateway: ready ? 'connected' : 'disconnected' });
  } catch (err) {
    res.status(500).json({ ready: false, error: err.message });
  }
});

// POST /api/services/:id/whatsapp-notify-member - Send direct WhatsApp alert to ONE specific person on the schedule
// Accessible by Admin, Pastor, Manager, and Leaders so changing a single person does not require messaging everyone.
router.post('/:id/whatsapp-notify-member', requireRole([ROLES.ADMIN, ROLES.PASTOR, ROLES.MANAGER, ROLES.LEADER]), async (req, res) => {
  const { id } = req.params;
  const { musician_id, position_id, custom_message = null, mode = 'auto' } = req.body || {};

  if (!musician_id) {
    return res.status(400).json({ error: 'musician_id is required to notify a single member' });
  }

  try {
    const sRes = await db.query('SELECT * FROM services WHERE id = $1', [id]);
    if (sRes.rows.length === 0) return res.status(404).json({ error: 'Service not found' });
    const service = sRes.rows[0];

    const mRes = await db.query('SELECT id, name, phone FROM musicians WHERE id = $1', [musician_id]);
    if (mRes.rows.length === 0) return res.status(404).json({ error: 'Volunteer not found' });
    const musician = mRes.rows[0];

    if (!musician.phone) {
      return res.status(400).json({ error: `${musician.name} does not have a phone number on record` });
    }

    // Resolve position name & assignment status
    let positionName = 'Team Member';
    let resolvedPositionId = position_id || null;
    let assignmentStatus = 'pending';

    if (position_id) {
      const pRes = await db.query('SELECT id, name FROM positions_template WHERE id = $1', [position_id]);
      if (pRes.rows.length > 0) {
        positionName = pRes.rows[0].name;
      }
      const aRes = await db.query(
        'SELECT status FROM assignments WHERE service_id = $1 AND position_id = $2 AND musician_id = $3 LIMIT 1',
        [id, position_id, musician_id]
      );
      if (aRes.rows.length > 0) {
        assignmentStatus = aRes.rows[0].status;
      }
    } else {
      const aRes = await db.query(
        `SELECT a.position_id, a.status, p.name AS position_name
         FROM assignments a
         JOIN positions_template p ON p.id = a.position_id
         WHERE a.service_id = $1 AND a.musician_id = $2
         LIMIT 1`,
        [id, musician_id]
      );
      if (aRes.rows.length > 0) {
        resolvedPositionId = aRes.rows[0].position_id;
        positionName = aRes.rows[0].position_name;
        assignmentStatus = aRes.rows[0].status;
      }
    }

    // Only send the "Finalised (no RSVP)" message if explicitly requested OR both the service AND this volunteer's slot are already confirmed.
    // If the volunteer's slot is pending/promoted (e.g. newly assigned or swapped), always send the YES/NO RSVP invite!
    const isFinalised =
      mode === 'finalised' ||
      (mode === 'auto' && service.status === 'confirmed' && assignmentStatus === 'confirmed');
    let setlistSongs = [];
    if (isFinalised && !custom_message) {
      const planRes = await db.query(
        `SELECT spi.*, sng.title AS song_title, sng.default_key AS song_key
         FROM service_plan_items spi
         LEFT JOIN songs sng ON sng.id = spi.song_id
         WHERE spi.service_id = $1
         ORDER BY spi.item_order ASC`,
        [id]
      );
      setlistSongs = planRes.rows.map((r) => ({
        title: r.song_title || r.title,
        key: r.song_key,
        duration_minutes: r.duration_minutes,
        leader: r.leader,
        presenter: r.presenter,
      }));
    }

    const sendRes = await whatsappService.sendSingleVolunteerScheduleUpdate({
      musician,
      service,
      positionName,
      positionId: resolvedPositionId,
      customMessage: custom_message,
      isFinalised,
      setlistSongs,
      dbClient: db,
    });

    if (!sendRes.success) {
      return res.status(502).json({
        success: false,
        error: sendRes.error || `Failed to send WhatsApp message to ${musician.name}`,
      });
    }

    await db.query(
      'INSERT INTO notifications_log (service_id, type, message, metadata) VALUES ($1, $2, $3, $4)',
      [
        id,
        'whatsapp_single_notify',
        `Sent direct WhatsApp notification to ${musician.name} (${positionName}) by ${req.user.name}.`,
        JSON.stringify({
          musicianId: musician.id,
          musicianName: musician.name,
          phone: musician.phone,
          positionId: resolvedPositionId,
          positionName,
          sentBy: req.user.name,
        }),
      ]
    );

    res.json({
      success: true,
      musician: musician.name,
      phone: musician.phone,
      position: positionName,
      message: `WhatsApp notification sent directly to ${musician.name}!`,
    });
  } catch (err) {
    console.error('WhatsApp notify single member error:', err);
    res.status(500).json({ error: 'Failed to dispatch individual WhatsApp notification' });
  }
});

// POST /api/services/:id/whatsapp-notify-all - Send direct alerts to all scheduled primary volunteers
// If service is confirmed/finalised, sends Lineup Finalised & Setlist notification (does NOT ask for confirmation).
// If service is pending, sends RSVP attendance invitation.
router.post('/:id/whatsapp-notify-all', requireRole([ROLES.ADMIN, ROLES.PASTOR, ROLES.MANAGER, ROLES.LEADER]), async (req, res) => {
  const { id } = req.params;

  try {
    const sRes = await db.query('SELECT * FROM services WHERE id = $1', [id]);
    if (sRes.rows.length === 0) return res.status(404).json({ error: 'Service not found' });
    const service = sRes.rows[0];

    const assignRes = await db.query(
      `
      SELECT a.id, a.position_id, a.musician_id, a.role_slot, a.status,
             m.name AS musician_name, m.phone AS musician_phone,
             p.name AS position_name
      FROM assignments a
      JOIN musicians m ON m.id = a.musician_id
      JOIN positions_template p ON p.id = a.position_id
      WHERE a.service_id = $1 AND a.role_slot = 'primary' AND a.musician_id IS NOT NULL AND a.status != 'declined'
    `,
      [id]
    );

    const isFinalised = service.status === 'confirmed';

    // If finalised, fetch setlist songs from service_plan_items
    let setlistSongs = [];
    if (isFinalised) {
      const planRes = await db.query(
        `SELECT spi.*, sng.title AS song_title, sng.default_key AS song_key
         FROM service_plan_items spi
         LEFT JOIN songs sng ON sng.id = spi.song_id
         WHERE spi.service_id = $1
         ORDER BY spi.item_order ASC`,
        [id]
      );
      setlistSongs = planRes.rows.map((r) => ({
        title: r.song_title || r.title,
        key: r.song_key,
        duration_minutes: r.duration_minutes,
        leader: r.leader,
        presenter: r.presenter,
      }));
    }

    const results = [];
    for (const row of assignRes.rows) {
      if (!row.musician_phone) {
        results.push({ musician: row.musician_name, status: 'skipped', reason: 'No phone on record' });
        continue;
      }

      let sendRes;
      if (isFinalised) {
        sendRes = await whatsappService.sendLineupFinalisedAlert({
          musician: { id: row.musician_id, name: row.musician_name, phone: row.musician_phone },
          service,
          positionName: row.position_name,
          setlistSongs,
        });
      } else {
        sendRes = await whatsappService.sendVolunteerRsvpInvite({
          musician: { id: row.musician_id, name: row.musician_name, phone: row.musician_phone },
          service,
          positionName: row.position_name,
        });
      }

      results.push({
        musician: row.musician_name,
        phone: row.musician_phone,
        status: sendRes.success ? 'sent' : 'failed',
        error: sendRes.error || null,
      });

      // Human-like delay between sends to respect rate limits
      await new Promise((r) => setTimeout(r, 1500));
    }

    res.json({
      success: true,
      service_id: id,
      finalised: isFinalised,
      total: assignRes.rows.length,
      dispatched: results.filter((r) => r.status === 'sent').length,
      details: results,
    });
  } catch (err) {
    console.error('WhatsApp notify all error:', err);
    res.status(500).json({ error: 'Failed to dispatch WhatsApp notifications' });
  }
});

// POST /api/services/:id/whatsapp-broadcast - Broadcast full run-sheet and lineup to WhatsApp Group
router.post('/:id/whatsapp-broadcast', requireRole([ROLES.ADMIN, ROLES.PASTOR, ROLES.MANAGER, ROLES.LEADER]), async (req, res) => {
  const { id } = req.params;
  const { group_id } = req.body;

  if (!group_id) {
    return res.status(400).json({ error: 'group_id is required' });
  }

  try {
    const sRes = await db.query(
      `SELECT s.*, c.name as campus_name FROM services s LEFT JOIN campuses c ON c.id = s.campus_id WHERE s.id = $1`,
      [id]
    );
    if (sRes.rows.length === 0) return res.status(404).json({ error: 'Service not found' });
    const service = sRes.rows[0];

    // Fetch lineup
    const assignRes = await db.query(
      `
      SELECT a.id, a.position_id, a.role_slot, a.status,
             m.name AS musician_name,
             p.name AS position_name, p.sort_order
      FROM assignments a
      JOIN positions_template p ON p.id = a.position_id
      LEFT JOIN musicians m ON m.id = a.musician_id
      WHERE a.service_id = $1 AND a.role_slot = 'primary'
      ORDER BY p.sort_order ASC, p.name ASC
    `,
      [id]
    );

    const lineup = assignRes.rows.map((r) => ({
      positionName: r.position_name,
      primary: r.musician_name ? { name: r.musician_name, status: r.status } : null,
    }));

    // Fetch plan items
    const planRes = await db.query(
      `
      SELECT spi.*, sng.title AS song_title, sng.default_key AS song_key
      FROM service_plan_items spi
      LEFT JOIN songs sng ON sng.id = spi.song_id
      WHERE spi.service_id = $1
      ORDER BY spi.item_order ASC
    `,
      [id]
    );

    const broadcastRes = await whatsappService.broadcastServiceRunSheet({
      groupId: group_id,
      service,
      lineup,
      planItems: planRes.rows,
    });

    if (!broadcastRes.success) {
      return res.status(500).json({ error: broadcastRes.error || 'Failed to broadcast to WhatsApp group' });
    }

    res.json({ success: true, message: 'Service run-sheet successfully broadcasted to WhatsApp group!' });
  } catch (err) {
    console.error('WhatsApp broadcast error:', err);
    res.status(500).json({ error: 'Failed to broadcast run-sheet' });
  }
});

module.exports = router;
