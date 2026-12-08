/**
 * Background Event & Reminder Watcher for IsaacLife
 * Periodically invokes /jarvis/isaaclife/event_notifier.py every 20s so due reminders
 * and upcoming calendar events are dispatched immediately to Matrix (primary) and WhatsApp.
 */

const { execFile } = require('child_process');

const NOTIFIER_SCRIPT = '/jarvis/isaaclife/event_notifier.py';
let isRunning = false;
let timerStarted = false;

function runNotifierCycle() {
  if (isRunning) return;
  isRunning = true;

  execFile('/usr/bin/python3', [NOTIFIER_SCRIPT], { timeout: 15000 }, (err, stdout, stderr) => {
    isRunning = false;
    if (stdout && stdout.trim()) {
      console.log(`[Reminder Scheduler] ${stdout.trim()}`);
    }
    if (err && stderr && stderr.trim()) {
      console.error(`[Reminder Scheduler] Error: ${stderr.trim()}`);
    }
  });
}

function startReminderScheduler() {
  if (timerStarted) return;
  timerStarted = true;
  console.log('[Reminder Scheduler] Active: Running /jarvis/isaaclife/event_notifier.py every 20s (Matrix + WhatsApp)...');
  setInterval(runNotifierCycle, 20000);
}

module.exports = { startReminderScheduler };
