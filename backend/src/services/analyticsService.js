const db = require('../config/db');

async function getTeamFairnessAndBurnout(dbClient = db) {
  const musiciansRes = await dbClient.query(
    `SELECT m.id, m.name, m.roles,
            COUNT(a.id) FILTER (WHERE a.status IN ('confirmed', 'promoted')) AS total_serves,
            COUNT(a.id) FILTER (WHERE a.status = 'declined') AS total_declines,
            COUNT(a.id) AS total_invites,
            MAX(s.service_date) AS last_served_date
     FROM musicians m
     LEFT JOIN assignments a ON a.musician_id = m.id
     LEFT JOIN services s ON s.id = a.service_id AND s.service_date <= CURRENT_DATE
     WHERE m.active = true
     GROUP BY m.id, m.name, m.roles
     ORDER BY total_serves DESC, m.name ASC`
  );

  // Compute recent consecutive services served per musician
  const recentServicesRes = await dbClient.query(
    `SELECT id, service_date
     FROM services
     WHERE service_date <= CURRENT_DATE
     ORDER BY service_date DESC
     LIMIT 6`
  );
  const recentSvcIds = recentServicesRes.rows.map((s) => s.id);

  let streakMap = new Map();
  if (recentSvcIds.length > 0) {
    const recentAssigns = await dbClient.query(
      `SELECT service_id, musician_id
       FROM assignments
       WHERE service_id = ANY($1::uuid[])
         AND musician_id IS NOT NULL
         AND status IN ('confirmed', 'promoted')`,
      [recentSvcIds]
    );

    const bySvc = new Map();
    for (const row of recentAssigns.rows) {
      if (!bySvc.has(row.service_id)) bySvc.set(row.service_id, new Set());
      bySvc.get(row.service_id).add(row.musician_id);
    }

    for (const m of musiciansRes.rows) {
      let streak = 0;
      for (const svcId of recentSvcIds) {
        if (bySvc.get(svcId)?.has(m.id)) {
          streak += 1;
        } else {
          break;
        }
      }
      streakMap.set(m.id, streak);
    }
  }

  const members = musiciansRes.rows.map((m) => {
    const serves = parseInt(m.total_serves || 0, 10);
    const invites = parseInt(m.total_invites || 0, 10);
    const declines = parseInt(m.total_declines || 0, 10);
    const consecutive = streakMap.get(m.id) || 0;
    return {
      id: m.id,
      name: m.name,
      roles: m.roles || [],
      total_serves: serves,
      total_declines: declines,
      confirmation_rate: invites > 0 ? Math.round((serves / invites) * 100) : 100,
      consecutive_services: consecutive,
      burnout_risk: consecutive >= 3,
      last_served_date: m.last_served_date || null,
    };
  });

  const burnoutAlerts = members.filter((m) => m.burnout_risk);

  return { members, burnoutAlerts };
}

async function getSongAnalytics(dbClient = db) {
  try {
    const topSongsRes = await dbClient.query(
      `SELECT spi.song_id,
              COALESCE(s.title, MAX(spi.title), 'Song') AS title,
              COUNT(spi.id) AS play_count,
              ARRAY_AGG(DISTINCT spi.song_key) FILTER (WHERE spi.song_key IS NOT NULL) AS keys_used
       FROM service_plan_items spi
       LEFT JOIN songs s ON s.id = spi.song_id
       WHERE spi.song_id IS NOT NULL
       GROUP BY spi.song_id, s.title
       ORDER BY play_count DESC
       LIMIT 15`
    );
    return { topSongs: topSongsRes.rows };
  } catch (err) {
    console.error('[Analytics] getSongAnalytics failed:', err);
    throw err;
  }
}

module.exports = {
  getTeamFairnessAndBurnout,
  getSongAnalytics,
};
