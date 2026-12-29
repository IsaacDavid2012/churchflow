/**
 * ServeSync Background Cron / Interval Service
 * YouTube Live detection & auto-posting stays 100% automatic.
 * Deadline auto-promotions and 24h WhatsApp reminders are queued for Admin approval.
 */

const db = require('../config/db');
const { parseServiceDateTime } = require('./shuffleService');
const { proposeApproval } = require('./approvalService');
const { syncLiveStreamJob } = require('./youtubeLiveService');

let cronInterval = null;
let youtubeLiveInterval = null;
let isDeadlineRunning = false;
let isReminderRunning = false;
let isYouTubeRunning = false;

function checkoutLockClient(dbClient) {
  if (!dbClient) return null;
  if (typeof dbClient.connect === 'function') return dbClient.connect();
  if (typeof dbClient.getClient === 'function') return dbClient.getClient();
  if (dbClient.pool && typeof dbClient.pool.connect === 'function') return dbClient.pool.connect();
  return null;
}

async function withAdvisoryJobLock(dbClient, jobKey, fn) {
  let lockConn = null;
  let acquired = true;
  let pgLockHeld = false;
  try {
    const checkoutPromise = checkoutLockClient(dbClient);
    if (checkoutPromise) {
      lockConn = await checkoutPromise;
      try {
        const res = await lockConn.query('SELECT pg_try_advisory_lock(hashtext($1::text)) AS locked', [jobKey]);
        acquired = Boolean(res.rows[0]?.locked);
        pgLockHeld = acquired;
      } catch (_) {
        acquired = true; // pg-mem fallback
      }
    }
    if (!acquired) return [];
    return await fn();
  } finally {
    if (lockConn) {
      if (pgLockHeld) {
        try {
          await lockConn.query('SELECT pg_advisory_unlock(hashtext($1::text))', [jobKey]);
        } catch (_) {}
      }
      if (typeof lockConn.release === 'function') {
        lockConn.release();
      }
    }
  }
}

async function runDeadlineCheckJob(dbClient = db) {
  if (isDeadlineRunning) return [];
  isDeadlineRunning = true;
  try {
    return await withAdvisoryJobLock(dbClient, 'cron:deadline_check', async () => {
    const servicesRes = await dbClient.query(
      `SELECT id, service_date, service_time, deadline_hours_before, theme, service_type
       FROM services
       WHERE status IN ('rostered', 'availability_open')
         AND service_date >= CURRENT_DATE - INTERVAL '1 day'`
    );

    const now = new Date();
    const proposed = [];

    for (const service of servicesRes.rows) {
      const serviceDateTime = parseServiceDateTime(service.service_date, service.service_time);
      const deadlineMs = (service.deadline_hours_before || 48) * 60 * 60 * 1000;
      const deadlineThreshold = new Date(serviceDateTime.getTime() - deadlineMs);

      if (isNaN(deadlineThreshold.getTime()) || now < deadlineThreshold) {
        continue;
      }

      const pendingPrimaries = await dbClient.query(
        `
        SELECT
          p_assign.id AS primary_assign_id,
          p_assign.musician_id AS primary_musician_id,
          p_assign.position_id,
          pos.name AS position_name,
          m_pri.name AS primary_musician_name,
          b_assign.id AS backup_assign_id,
          b_assign.musician_id AS backup_musician_id,
          m_bak.name AS backup_musician_name
        FROM assignments p_assign
        JOIN positions_template pos ON pos.id = p_assign.position_id
        LEFT JOIN musicians m_pri ON m_pri.id = p_assign.musician_id
        LEFT JOIN assignments b_assign ON b_assign.service_id = p_assign.service_id
             AND b_assign.position_id = p_assign.position_id
             AND b_assign.role_slot = 'backup'
             AND b_assign.musician_id IS NOT NULL
             AND b_assign.status != 'declined'
        LEFT JOIN musicians m_bak ON m_bak.id = b_assign.musician_id
        WHERE p_assign.service_id = $1
          AND p_assign.role_slot = 'primary'
          AND p_assign.status = 'pending'
          AND b_assign.musician_id IS NOT NULL
        `,
        [service.id]
      );

      for (const row of pendingPrimaries.rows) {
        const res = await proposeApproval(dbClient, {
          actionType: 'deadline_auto_promote',
          title: `Promote ${row.backup_musician_name} to ${row.position_name}`,
          summary: `Deadline passed for ${service.service_date} (${service.service_type || 'Service'}). ${row.primary_musician_name || 'Primary'} has not confirmed. Promote backup ${row.backup_musician_name} to Primary?`,
          dedupeKey: `deadline_promote:${service.id}:${row.position_id}:${row.backup_musician_id}`,
          requestedBy: 'deadline_cron',
          payload: {
            serviceId: service.id,
            serviceDate: service.service_date,
            primaryAssignId: row.primary_assign_id,
            backupAssignId: row.backup_assign_id,
            backupMusicianId: row.backup_musician_id,
            positionName: row.position_name,
            oldPrimaryName: row.primary_musician_name,
            promotedBackupName: row.backup_musician_name,
          },
        });
        if (res.created) {
          proposed.push(res.approval);
        }
      }
    }

    if (proposed.length > 0) {
      console.log(`[Cron] Queued ${proposed.length} deadline promotion(s) for Admin approval.`);
    }
    return proposed;
    });
  } catch (err) {
    console.error('[Cron] Error in deadline check job:', err);
    return [];
  } finally {
    isDeadlineRunning = false;
  }
}

/**
 * Scans upcoming services (within next 24 hours) for pending primary volunteers
 * and queues 24h WhatsApp reminder nudges for Admin approval.
 */
async function runPendingReminderJob(dbClient = db) {
  if (isReminderRunning) return [];
  isReminderRunning = true;
  try {
    return await withAdvisoryJobLock(dbClient, 'cron:pending_reminder', async () => {
    const servicesRes = await dbClient.query(
      `SELECT id, service_date, service_time, service_type, theme, token, status
       FROM services
       WHERE status IN ('rostered', 'availability_open', 'draft', 'confirmed')
         AND service_date >= CURRENT_DATE
         AND service_date <= CURRENT_DATE + INTERVAL '2 days'`
    );

    const now = new Date();
    const queued = [];

    for (const service of servicesRes.rows) {
      const serviceDateTime = parseServiceDateTime(service.service_date, service.service_time);
      const msUntilService = serviceDateTime.getTime() - now.getTime();
      const hoursUntilService = msUntilService / (1000 * 60 * 60);

      if (hoursUntilService <= 0 || hoursUntilService > 24) {
        continue;
      }

      const pendingRes = await dbClient.query(
        `SELECT a.id, a.musician_id, a.position_id, a.status,
                m.name AS musician_name, m.phone AS musician_phone,
                p.name AS position_name
         FROM assignments a
         JOIN musicians m ON a.musician_id = m.id
         JOIN positions_template p ON a.position_id = p.id
         WHERE a.service_id = $1
           AND a.role_slot = 'primary'
           AND a.status = 'pending'
           AND m.phone IS NOT NULL
           AND m.phone != ''`,
        [service.id]
      );

      for (const row of pendingRes.rows) {
        const checkLog = await dbClient.query(
          `SELECT id FROM notifications_log
           WHERE service_id = $1
             AND type = 'whatsapp_24h_reminder'
             AND (metadata->>'musician_id' = $2 OR message LIKE $3)
             AND created_at >= NOW() - INTERVAL '24 hours'`,
          [service.id, row.musician_id, `%${row.musician_name}%`]
        );

        if (checkLog.rows.length > 0) {
          continue;
        }

        const hoursRemaining = Math.max(1, Math.round(hoursUntilService));
        const res = await proposeApproval(dbClient, {
          actionType: 'whatsapp_24h_reminder',
          title: `Send 24h WhatsApp Reminder to ${row.musician_name}`,
          summary: `Remind ${row.musician_name} (${row.position_name}) for ${service.service_date} (${hoursRemaining}h remaining).`,
          dedupeKey: `wa_24h_reminder:${service.id}:${row.musician_id}`,
          requestedBy: 'reminder_cron',
          payload: {
            musician: {
              id: row.musician_id,
              name: row.musician_name,
              phone: row.musician_phone,
            },
            service: {
              id: service.id,
              service_date: service.service_date,
              service_time: service.service_time,
              service_type: service.service_type,
              theme: service.theme,
              token: service.token,
            },
            positionName: row.position_name,
            hoursRemaining,
          },
        });

        if (res.created) {
          queued.push(res.approval);
        }
      }
    }

    if (queued.length > 0) {
      console.log(`[Cron] Queued ${queued.length} 24h WhatsApp reminder(s) for Admin approval.`);
    }
    return queued;
    });
  } catch (err) {
    console.error('[Cron] Error in runPendingReminderJob:', err);
    return [];
  } finally {
    isReminderRunning = false;
  }
}

async function runYouTubeLiveCheckJob() {
  if (isYouTubeRunning) return;
  isYouTubeRunning = true;
  try {
    await withAdvisoryJobLock(db, 'cron:youtube_live', async () => {
      // YouTube Live auto-posting & FCM notifications remain 100% automatic
      await syncLiveStreamJob(db);
    });
  } catch (err) {
    console.error('[Cron] Error checking YouTube live status:', err);
  } finally {
    isYouTubeRunning = false;
  }
}

async function runAllCronJobs() {
  await runDeadlineCheckJob();
  await runPendingReminderJob();
  await runYouTubeLiveCheckJob();
}

function startDeadlineMonitor(intervalMinutes = 15, liveCheckIntervalMinutes = 3) {
  if (cronInterval) clearInterval(cronInterval);
  if (youtubeLiveInterval) clearInterval(youtubeLiveInterval);

  console.log(`[Cron] Starting ServeSync monitor (approvals check: ${intervalMinutes}m, YouTube auto-live: ${liveCheckIntervalMinutes}m)...`);

  runAllCronJobs();

  cronInterval = setInterval(runAllCronJobs, intervalMinutes * 60 * 1000);
  youtubeLiveInterval = setInterval(runYouTubeLiveCheckJob, liveCheckIntervalMinutes * 60 * 1000);
  return { cronInterval, youtubeLiveInterval };
}

function stopDeadlineMonitor() {
  if (cronInterval) {
    clearInterval(cronInterval);
    cronInterval = null;
  }
  if (youtubeLiveInterval) {
    clearInterval(youtubeLiveInterval);
    youtubeLiveInterval = null;
  }
}

module.exports = {
  withAdvisoryJobLock,
  runDeadlineCheckJob,
  runPendingReminderJob,
  runAllCronJobs,
  startDeadlineMonitor,
  stopDeadlineMonitor,
};
