const express = require('express');
const router = express.Router();
const db = require('../config/db');
const { authMiddleware, requireRole } = require('../middleware/auth');
const { ROLES } = require('../../../shared/roles');
const approvalService = require('../services/approvalService');
const auditService = require('../services/auditService');
const { z, uuidSchema, approvalDecisionSchema, validate } = require('../validation');

// All approval endpoints are strictly Admin-only
router.use(authMiddleware, requireRole(ROLES.ADMIN));

// GET /api/approvals/audit?search=&type=
router.get('/audit', async (req, res) => {
  try {
    const { search = '', type = 'all', limit = 100 } = req.query;
    const logs = await auditService.listAuditTrail(db, { search, type, limit });
    res.json({ logs });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load audit trail' });
  }
});

// POST /api/approvals/audit/:logId/undo
router.post('/audit/:logId/undo', validate({ params: z.object({ logId: uuidSchema }) }), async (req, res) => {
  try {
    const result = await auditService.undoAuditAction(db, req.params.logId, req.user);
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message || 'Failed to undo action' });
  }
});

// GET /api/approvals?status=pending
router.get('/', async (req, res) => {
  try {
    const status = req.query.status || 'pending';
    const approvals = await approvalService.listApprovals(db, status);
    const pendingCount =
      status === 'pending'
        ? approvals.length
        : (await approvalService.listApprovals(db, 'pending')).length;

    res.json({ approvals, pendingCount });
  } catch (err) {
    console.error('List approvals error:', err);
    res.status(500).json({ error: 'Failed to load pending approvals' });
  }
});

// POST /api/approvals/:id/approve
router.post('/:id/approve', validate({ params: z.object({ id: uuidSchema }), body: approvalDecisionSchema.optional() }), async (req, res) => {
  try {
    const { note } = req.body || {};
    const result = await approvalService.approveAction(db, req.params.id, req.user, note);
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message || 'Failed to approve action' });
  }
});

// POST /api/approvals/:id/reject
router.post('/:id/reject', validate({ params: z.object({ id: uuidSchema }), body: approvalDecisionSchema.optional() }), async (req, res) => {
  try {
    const { note } = req.body || {};
    const result = await approvalService.rejectAction(db, req.params.id, req.user, note);
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message || 'Failed to reject action' });
  }
});

// POST /api/approvals/approve-all
router.post('/approve-all', async (req, res) => {
  try {
    const { ids } = req.body || {};
    const results = await approvalService.approveAllPending(db, req.user, ids);
    res.json({ success: true, count: results.filter((r) => r.success).length, results });
  } catch (err) {
    res.status(500).json({ error: 'Failed to batch approve' });
  }
});

module.exports = router;
