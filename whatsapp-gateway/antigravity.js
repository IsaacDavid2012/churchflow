/**
 * Antigravity (agy) Integration Module for WhatsApp Gateway
 * Handles executing user prompts directly into Antigravity CLI with full session continuity.
 * Automatically keeps session open unless there has been no activity for 15 minutes.
 */

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const AGY_BIN = process.env.AGY_PATH || '/home/isaac/.local/bin/agy';
const BRAIN_DIR = process.env.AGY_BRAIN_DIR || '/home/isaac/.gemini/antigravity-cli/brain';
const SESSION_FILE = process.env.AGY_SESSION_FILE || path.join(__dirname, 'data', 'agy_session.json');
const SESSION_TIMEOUT_MS = parseInt(process.env.AGY_SESSION_TIMEOUT_MS || '900000', 10); // 15 mins default
const EXEC_TIMEOUT_MS = parseInt(process.env.AGY_EXEC_TIMEOUT_MS || '300000', 10); // 5 mins
const WA_MAX_CHARS = 3800;

const ASSISTANT_SYSTEM_DIRECTIVE = `[ROLE & CONTEXT: You are JARVIS, Isaac's executive personal AI assistant communicating directly with him on WhatsApp mobile.
CORE PERSONAL ASSISTANT GUIDELINES:
1. Executive Summary: Always summarize key findings clearly and concisely. Act like a sharp, trusted personal assistant who gives the bottom-line answer immediately.
2. WhatsApp Mobile Optimized: Never output wide markdown tables (they render poorly on mobile screens). Use clean bullet points with *bold* highlights, short lines, and clear spacing.
3. Brevity & Action: Keep explanations compact, high-impact, and directly actionable. Avoid unnecessary disclaimers or repetitive fluff.

CALENDAR, REMINDERS & TASKS (/jarvis/isaaclife):
All of Isaac's personal calendar events, reminders, and tasks are stored in /jarvis/isaaclife/personal.db.
Always use the CLI helper to manage them:
• Add calendar event: python3 /jarvis/isaaclife/manage.py add-event --title "..." --start "YYYY-MM-DD HH:MM" or "+2h" [--location "..."]
• Check calendar/schedule: python3 /jarvis/isaaclife/manage.py list-events [--today] [--days N]
• Add reminder: python3 /jarvis/isaaclife/manage.py add-reminder --text "..." --due "YYYY-MM-DD HH:MM" or "+30m"
• Check reminders: python3 /jarvis/isaaclife/manage.py list-reminders
• Add task: python3 /jarvis/isaaclife/manage.py add-task --title "..." [--due "YYYY-MM-DD"]
• Check tasks: python3 /jarvis/isaaclife/manage.py list-tasks
• Complete task: python3 /jarvis/isaaclife/manage.py complete-task --id N
When Isaac asks to schedule an event, set a reminder, check what's on his calendar, or manage his tasks, execute the appropriate command and report the result in a crisp summary!]

`;

// Active conversation state
let activeConversationId = null;
let lastActiveTimestamp = 0;
let isExecuting = false;
let inactivityTimer = null;

/**
 * Strips ANSI terminal escape codes
 */
function stripAnsi(str) {
  if (!str) return '';
  return str.replace(/[\u001b\u009b][[()#;?]*(?:[0-9]{1,4}(?:;[0-9]{0,4})*)?[0-9A-ORZcf-nqry=><]/g, '');
}

/**
 * Formats output cleanly for WhatsApp, balancing code blocks and trimming length
 */
function formatForWhatsApp(text, maxLen = WA_MAX_CHARS) {
  if (!text) return '';
  let formatted = text.trim();

  // Strip initial conversation not found warnings if any
  formatted = formatted.replace(/^warning:\s*conversation\s*"[^"]*"\s*not\s*found\s*\n?/i, '').trim();

  // Convert standard markdown bold **text** into WhatsApp single asterisk *text*
  formatted = formatted.replace(/\*\*(.*?)\*\*/g, '*$1*');

  if (formatted.length > maxLen) {
    formatted = formatted.slice(0, maxLen).trim() + '\n\n_...[Output truncated for WhatsApp]_';

    // Ensure all opened code fences are closed
    const codeBlocks = formatted.match(/```/g);
    if (codeBlocks && codeBlocks.length % 2 !== 0) {
      formatted += '\n```';
    }
  }

  return formatted;
}

/**
 * Lists subdirectories in the brain directory (conversation UUIDs)
 */
function listBrainDirs() {
  try {
    if (!fs.existsSync(BRAIN_DIR)) return new Set();
    const entries = fs.readdirSync(BRAIN_DIR, { withFileTypes: true });
    return new Set(entries.filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name));
  } catch (_) {
    return new Set();
  }
}

/**
 * Discovers the latest conversation ID by mtime as fallback
 */
function getLatestConversationId() {
  try {
    if (!fs.existsSync(BRAIN_DIR)) return null;
    const entries = fs.readdirSync(BRAIN_DIR, { withFileTypes: true });
    const dirs = entries.filter((e) => e.isDirectory() && !e.name.startsWith('.'));
    if (!dirs.length) return null;

    let latestDir = null;
    let latestMtime = 0;

    for (const d of dirs) {
      const fullPath = path.join(BRAIN_DIR, d.name);
      try {
        const stat = fs.statSync(fullPath);
        if (stat.mtimeMs > latestMtime) {
          latestMtime = stat.mtimeMs;
          latestDir = d.name;
        }
      } catch (_) {}
    }

    return latestDir;
  } catch (err) {
    console.warn('[AGY] Failed to discover latest conversation ID:', err.message);
    return null;
  }
}

/**
 * Saves active session state to disk
 */
function saveSessionState() {
  try {
    const dir = path.dirname(SESSION_FILE);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(
      SESSION_FILE,
      JSON.stringify(
        {
          conversationId: activeConversationId,
          lastActiveTimestamp,
          updatedAt: new Date().toISOString(),
          timeoutMinutes: SESSION_TIMEOUT_MS / 60000,
        },
        null,
        2
      ),
      'utf8'
    );
  } catch (err) {
    console.warn('[AGY] Failed to save session state:', err.message);
  }
}

/**
 * Loads session state from disk on startup
 */
function loadSessionState() {
  try {
    if (fs.existsSync(SESSION_FILE)) {
      const raw = fs.readFileSync(SESSION_FILE, 'utf8');
      const data = JSON.parse(raw);
      if (data && data.conversationId && data.lastActiveTimestamp) {
        const elapsed = Date.now() - data.lastActiveTimestamp;
        if (elapsed < SESSION_TIMEOUT_MS) {
          activeConversationId = data.conversationId;
          lastActiveTimestamp = data.lastActiveTimestamp;
          const minsLeft = Math.round((SESSION_TIMEOUT_MS - elapsed) / 60000);
          console.log(`[AGY] Resumed active conversation ${activeConversationId} (${minsLeft}m inactivity window remaining)`);
          armInactivityTimer();
          return;
        } else {
          console.log(`[AGY] Previous conversation ${data.conversationId} expired (${Math.round(elapsed / 60000)}m idle). Starting fresh.`);
        }
      }
    }
  } catch (err) {
    console.warn('[AGY] Failed to load session state:', err.message);
  }
  activeConversationId = null;
  lastActiveTimestamp = 0;
}

/**
 * Arms or resets the 15-minute inactivity timer
 */
function armInactivityTimer() {
  if (inactivityTimer) {
    clearTimeout(inactivityTimer);
    inactivityTimer = null;
  }

  if (!activeConversationId || !lastActiveTimestamp) return;

  const elapsed = Date.now() - lastActiveTimestamp;
  const remaining = Math.max(0, SESSION_TIMEOUT_MS - elapsed);

  if (remaining === 0) {
    expireSession('inactivity timeout elapsed');
    return;
  }

  inactivityTimer = setTimeout(() => {
    expireSession('no activity for 15 minutes');
  }, remaining);

  if (typeof inactivityTimer.unref === 'function') {
    inactivityTimer.unref();
  }
}

/**
 * Expires the session due to inactivity
 */
function expireSession(reason = 'inactivity') {
  if (inactivityTimer) {
    clearTimeout(inactivityTimer);
    inactivityTimer = null;
  }
  if (activeConversationId) {
    console.log(`[AGY] ⏱️ Conversation ${activeConversationId} closed (${reason}).`);
    activeConversationId = null;
    lastActiveTimestamp = 0;
    saveSessionState();
  }
}

/**
 * Resets the active conversation session manually
 */
function resetSession() {
  expireSession('manual reset');
}

/**
 * Gets current session diagnostic information
 */
function getSessionInfo() {
  const now = Date.now();
  const elapsed = lastActiveTimestamp ? now - lastActiveTimestamp : null;
  const isActive = Boolean(activeConversationId && elapsed !== null && elapsed < SESSION_TIMEOUT_MS);
  const remainingMs = isActive ? Math.max(0, SESSION_TIMEOUT_MS - elapsed) : 0;

  return {
    isActive,
    conversationId: activeConversationId,
    lastActiveTimestamp,
    elapsedMinutes: elapsed ? (elapsed / 60000).toFixed(1) : null,
    remainingMinutes: (remainingMs / 60000).toFixed(1),
    timeoutMinutes: SESSION_TIMEOUT_MS / 60000,
    isExecuting,
  };
}

// Initialize session from disk
loadSessionState();

/**
 * Executes a prompt against Antigravity CLI (agy)
 * @param {string} prompt - User message from WhatsApp
 * @returns {Promise<{ reply: string, isError: boolean }>}
 */
async function runAntigravity(prompt) {
  const cleanPrompt = (prompt || '').trim();
  if (!cleanPrompt) {
    return { reply: 'Empty prompt received.', isError: true };
  }

  const lower = cleanPrompt.toLowerCase();

  // Manual reset commands
  if (['reset', 'new', 'clear', 'exit', 'end', '/reset', '/new', '/clear'].includes(lower)) {
    resetSession();
    return {
      reply: '🪐 *Antigravity:* Session cleared. Starting a fresh conversation on your next message.',
      isError: false,
    };
  }

  // Session status inquiry
  if (['session', '/session', 'status', '/status'].includes(lower)) {
    const info = getSessionInfo();
    if (info.isActive) {
      return {
        reply:
          `🪐 *Antigravity Session Active*\n` +
          `• *Session ID:* \`${info.conversationId.slice(0, 8)}...\`\n` +
          `• *Status:* Open (Continuous)\n` +
          `• *Idle Timeout:* Closes in *${info.remainingMinutes} min* if no activity\n\n` +
          `_Send 'reset' anytime to start a fresh conversation._`,
        isError: false,
      };
    } else {
      return {
        reply:
          `🪐 *Antigravity Session Idle*\n` +
          `• *Status:* No active conversation\n` +
          `_Your next message will initiate a new 15-minute session._`,
        isError: false,
      };
    }
  }

  if (isExecuting) {
    return {
      reply: '⏳ *Antigravity:* Still processing the previous request. Please wait a moment...',
      isError: true,
    };
  }

  isExecuting = true;

  try {
    const now = Date.now();
    // Check inactivity timeout
    if (activeConversationId && now - lastActiveTimestamp > SESSION_TIMEOUT_MS) {
      console.log(`[AGY] Session timed out after ${SESSION_TIMEOUT_MS / 60000}m idle. Starting fresh conversation.`);
      activeConversationId = null;
      lastActiveTimestamp = 0;
    }

    const isContinuation = Boolean(activeConversationId);
    const args = ['--dangerously-skip-permissions'];

    if (isContinuation) {
      args.push('--conversation', activeConversationId);
    }

    // On fresh session, prepend full assistant system directive.
    // On continuation within 15m, send prompt with lightweight mobile formatting reminder.
    const promptPayload = isContinuation
      ? `[Follow JARVIS mobile guidelines: concise, summarized, bold highlights, no tables]\n${cleanPrompt}`
      : `${ASSISTANT_SYSTEM_DIRECTIVE}${cleanPrompt}`;

    args.push('-p', promptPayload);

    // Snapshot existing brain directories to detect the newly created conversation UUID
    const brainBefore = isContinuation ? null : listBrainDirs();

    console.log(
      `[AGY] Running [${isContinuation ? `conv=${activeConversationId.slice(0, 8)}...` : 'new session'}]: "${cleanPrompt.slice(0, 60)}..."`
    );

    const result = await new Promise((resolve) => {
      const child = spawn(AGY_BIN, args, {
        env: {
          ...process.env,
          PATH: `/home/isaac/.local/bin:${process.env.PATH || '/usr/local/bin:/usr/bin:/bin'}`,
          PAGER: 'cat',
          LANG: 'en_US.UTF-8',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      let stdout = '';
      let stderr = '';
      let isDone = false;

      const timer = setTimeout(() => {
        if (isDone) return;
        isDone = true;
        try {
          child.kill('SIGTERM');
          setTimeout(() => {
            try {
              child.kill('SIGKILL');
            } catch (_) {}
          }, 1500);
        } catch (_) {}
        resolve({
          reply: '⚠️ *Antigravity:* Execution timed out (exceeded 5 minutes).',
          isError: true,
        });
      }, EXEC_TIMEOUT_MS);

      child.stdout.on('data', (d) => {
        stdout += d.toString('utf8');
      });
      child.stderr.on('data', (d) => {
        stderr += d.toString('utf8');
      });

      child.on('error', (err) => {
        if (isDone) return;
        isDone = true;
        clearTimeout(timer);
        resolve({
          reply: `⚠️ *Antigravity Error:* Failed to launch CLI (${err.message}).`,
          isError: true,
        });
      });

      child.on('close', (code) => {
        if (isDone) return;
        isDone = true;
        clearTimeout(timer);

        const raw = stripAnsi(stdout || stderr).trim();
        if (code !== 0 && !raw) {
          return resolve({
            reply: `⚠️ *Antigravity Error:* Process exited with code ${code}.`,
            isError: true,
          });
        }

        // Capture newly created conversation ID if this was a new session
        if (!activeConversationId) {
          const brainAfter = listBrainDirs();
          let createdId = null;
          if (brainBefore) {
            for (const dirId of brainAfter) {
              if (!brainBefore.has(dirId)) {
                createdId = dirId;
                break;
              }
            }
          }
          activeConversationId = createdId || getLatestConversationId();
          console.log(`[AGY] Established new conversation session: ${activeConversationId}`);
        }

        // Update activity timestamp & arm 15m idle countdown
        lastActiveTimestamp = Date.now();
        saveSessionState();
        armInactivityTimer();

        const formatted = formatForWhatsApp(raw || 'Completed with no output.');
        resolve({ reply: formatted, isError: false });
      });
    });

    return result;
  } finally {
    isExecuting = false;
  }
}

module.exports = {
  runAntigravity,
  resetSession,
  getSessionInfo,
  getLatestConversationId,
};
