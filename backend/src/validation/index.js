const { z } = require('zod');

function isValidCalendarDate(str) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(str))) return false;
  const [y, m, d] = str.split('-').map(Number);
  if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

const uuidSchema = z.string().uuid('Invalid UUID format');

const calendarDateSchema = z
  .string()
  .trim()
  .refine(isValidCalendarDate, 'Invalid calendar date (expected YYYY-MM-DD)');

const httpUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(2048)
  .refine((u) => {
    try {
      const parsed = new URL(u);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }, 'URL must use http:// or https://');

const blackoutBodySchema = z
  .object({
    start_date: calendarDateSchema,
    end_date: calendarDateSchema.optional(),
    recurrence_rule: z.enum(['none', 'first_sunday', 'last_sunday', 'every_sunday']).optional(),
    reason: z.string().trim().max(500).optional(),
  })
  .strict();

const practiceTrackBodySchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    track_type: z.enum(['reference', 'click', 'stem']).optional(),
    audio_url: httpUrlSchema,
    bpm: z.coerce.number().int().min(20).max(400).nullable().optional(),
    capo: z.coerce.number().int().min(0).max(12).optional(),
  })
  .strict();

const swapBodySchema = z
  .object({
    position_id: uuidSchema,
    requester_musician_id: uuidSchema,
    target_musician_id: uuidSchema,
    reason: z.string().trim().max(500).optional(),
  })
  .strict();

const rehearsalBodySchema = z
  .object({
    rehearsal_date: calendarDateSchema,
    call_time: z.string().trim().min(1).max(50),
    location: z.string().trim().max(255).optional(),
    notes: z.string().trim().max(1000).optional(),
  })
  .strict();

const approvalDecisionSchema = z
  .object({
    note: z.string().trim().max(500).optional(),
  })
  .strict();

function validate(schemas = {}) {
  return (req, res, next) => {
    const errors = [];
    if (schemas.params) {
      const r = schemas.params.safeParse(req.params);
      if (!r.success) errors.push(...r.error.issues);
      else req.params = r.data;
    }
    if (schemas.query) {
      const r = schemas.query.safeParse(req.query);
      if (!r.success) errors.push(...r.error.issues);
      else req.query = r.data;
    }
    if (schemas.body) {
      const r = schemas.body.safeParse(req.body);
      if (!r.success) errors.push(...r.error.issues);
      else req.body = r.data;
    }
    if (errors.length > 0) {
      return res.status(400).json({
        error: 'Validation failed',
        details: errors.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`),
      });
    }
    next();
  };
}

module.exports = {
  z,
  isValidCalendarDate,
  uuidSchema,
  calendarDateSchema,
  httpUrlSchema,
  blackoutBodySchema,
  practiceTrackBodySchema,
  swapBodySchema,
  rehearsalBodySchema,
  approvalDecisionSchema,
  validate,
};
