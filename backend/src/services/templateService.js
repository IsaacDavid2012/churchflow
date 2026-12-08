const { v4: uuidv4 } = require('uuid');
const db = require('../config/db');

async function upsertTemplate(dbClient = db, { serviceTypeName, positionIds = [], defaultTime = '10:00 AM', defaultRunsheet = [], notes = '' }) {
  const res = await dbClient.query(
    `INSERT INTO service_type_templates (service_type_name, position_ids, default_time, default_runsheet, notes, updated_at)
     VALUES ($1, $2, $3, $4, $5, NOW())
     ON CONFLICT (service_type_name)
     DO UPDATE SET position_ids = EXCLUDED.position_ids,
                   default_time = EXCLUDED.default_time,
                   default_runsheet = EXCLUDED.default_runsheet,
                   notes = EXCLUDED.notes,
                   updated_at = NOW()
     RETURNING *`,
    [
      serviceTypeName,
      Array.isArray(positionIds) && positionIds.length > 0 ? positionIds : null,
      defaultTime || '10:00 AM',
      JSON.stringify(Array.isArray(defaultRunsheet) ? defaultRunsheet : []),
      notes || null,
    ]
  );
  return res.rows[0];
}

async function getTemplateByTypeName(dbClient = db, serviceTypeName) {
  const res = await dbClient.query(
    `SELECT * FROM service_type_templates WHERE LOWER(service_type_name) = LOWER($1) LIMIT 1`,
    [serviceTypeName]
  );
  return res.rows[0] || null;
}

async function createServiceFromTemplate(dbClient = db, { serviceTypeName, serviceDate, campusId = null, theme = '' }) {
  const template = await getTemplateByTypeName(dbClient, serviceTypeName);
  const token = uuidv4().replace(/-/g, '').slice(0, 12);
  const resolvedTime = template?.default_time || '10:00 AM';
  const resolvedPosIds = template?.position_ids || null;
  const resolvedNotes = template?.notes || '';

  const svcRes = await dbClient.query(
    `INSERT INTO services (service_date, service_time, service_type, campus_id, theme, token, notes, status, position_ids)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'draft', $8)
     RETURNING *`,
    [
      String(serviceDate).slice(0, 10),
      resolvedTime,
      serviceTypeName,
      campusId,
      theme || `${serviceTypeName} Service`,
      token,
      resolvedNotes,
      resolvedPosIds,
    ]
  );
  const service = svcRes.rows[0];

  const runsheet = Array.isArray(template?.default_runsheet) ? template.default_runsheet : [];
  for (let i = 0; i < runsheet.length; i++) {
    const item = runsheet[i];
    try {
      await dbClient.query(
        `INSERT INTO service_plan_items (service_id, title, item_type, duration_minutes, sort_order, notes)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          service.id,
          item.title || `Item ${i + 1}`,
          item.item_type || 'other',
          item.duration_minutes || 5,
          i + 1,
          item.notes || null,
        ]
      );
    } catch (_) {}
  }

  return { service, templateUsed: Boolean(template), runsheetItemsCreated: runsheet.length };
}

module.exports = {
  upsertTemplate,
  getTemplateByTypeName,
  createServiceFromTemplate,
};
