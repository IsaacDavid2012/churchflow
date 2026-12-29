const crypto = require('crypto');
const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { v4: uuidv4 } = require('uuid');
const db = require('../config/db');
const {
  JWT_SECRET,
  generateAccessToken,
  authMiddleware,
  requireRole,
} = require('../middleware/auth');
const { ROLES } = require('../../../shared/roles');

const BCRYPT_COST = 12;
const REFRESH_COOKIE_NAME = 'servesync_refresh';
const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;
// Precomputed bcrypt(12) hash for constant-time dummy comparison on unknown username
const DUMMY_BCRYPT_HASH = '$2b$12$C6UzMDM.H6dfI/f/IKcEeO7eW4P8rU1L4G/3B3h1T4wH7Q8K9J0eK';

function hashRefreshToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

function getBcryptCost(hashStr) {
  const m = String(hashStr || '').match(/^\$2[aby]\$(\d{2})\$/);
  return m ? parseInt(m[1], 10) : 0;
}

function setRefreshCookie(res, rawRefreshToken, req) {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https' || process.env.NODE_ENV === 'production';
  res.cookie(REFRESH_COOKIE_NAME, rawRefreshToken, {
    httpOnly: true,
    secure: Boolean(isHttps),
    sameSite: 'strict',
    path: '/api/auth',
    maxAge: REFRESH_TTL_MS,
  });
}

function clearRefreshCookie(res, req) {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https' || process.env.NODE_ENV === 'production';
  res.clearCookie(REFRESH_COOKIE_NAME, {
    httpOnly: true,
    secure: Boolean(isHttps),
    sameSite: 'strict',
    path: '/api/auth',
  });
}

async function issueSessionTokens(user, familyId = null) {
  const token = generateAccessToken(user);
  const rawRefresh = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashRefreshToken(rawRefresh);
  const expiresAt = new Date(Date.now() + REFRESH_TTL_MS);
  const resolvedFamily = familyId || uuidv4();
  const id = uuidv4();

  await db.query(
    `INSERT INTO refresh_tokens (id, user_id, token_hash, family_id, expires_at, revoked)
     VALUES ($1, $2, $3, $4, $5, false)`,
    [id, user.id, tokenHash, resolvedFamily, expiresAt]
  );

  return { token, refreshToken: rawRefresh, refreshId: id, familyId: resolvedFamily };
}

async function revokeUserSessions(userId) {
  await db.query(
    `UPDATE users SET token_version = COALESCE(token_version, 0) + 1, updated_at = NOW() WHERE id = $1`,
    [userId]
  );
  await db.query(
    `UPDATE refresh_tokens SET revoked = true, revoked_at = NOW() WHERE user_id = $1 AND revoked = false`,
    [userId]
  );
}

async function resolveWhatsAppHubAdminFlag(user) {
  if (!user || String(user.role || '').toLowerCase() !== 'admin') return false;
  try {
    const res = await db.query(
      `SELECT 1 FROM wa_identities
       WHERE user_id = $1 AND verified = true AND is_whatsapp_hub_admin = true
       LIMIT 1`,
      [user.id]
    );
    if (res.rows.length > 0) return true;
  } catch (_) {}
  if (String(process.env.WHATSAPP_HUB_LEGACY_ISAAC || '').toLowerCase() === 'true') {
    const username = String(user.username || '').trim().toLowerCase();
    const name = String(user.name || '').trim().toLowerCase();
    return username === 'isaac' || name === 'isaac';
  }
  return false;
}

// POST /api/auth/login
router.post('/login', async (req, res) => {
  const { username, email, password } = req.body;
  const rawIdentifier = (username || email || '').trim();

  if (!rawIdentifier || !password) {
    return res.status(400).json({ error: 'Username/Email and password are required' });
  }

  try {
    const identifier = rawIdentifier.toLowerCase();
    const phoneDigits = rawIdentifier.replace(/\D/g, '');

    const queryParams = [identifier];
    let phoneCondition = 'FALSE';
    if (phoneDigits.length >= 7) {
      const coreDigits = phoneDigits.replace(/^(60|0)/, '');
      let normDigits = phoneDigits;
      if (normDigits.startsWith('600')) normDigits = '60' + normDigits.slice(3);
      else if (normDigits.startsWith('60')) { /* already 60 */ }
      else if (normDigits.startsWith('0')) normDigits = '60' + normDigits.slice(1);
      else if (normDigits.startsWith('1')) normDigits = '60' + normDigits;

      const p1 = queryParams.length + 1;
      const p2 = queryParams.length + 2;
      queryParams.push(normDigits, coreDigits);

      phoneCondition = `u.id IN (
        SELECT user_id FROM musicians
        WHERE user_id IS NOT NULL
          AND (
            REGEXP_REPLACE(phone, '\\D', '', 'g') = $${p1}
            OR REGEXP_REPLACE(phone, '\\D', '', 'g') LIKE '%' || $${p2}
          )
      )`;
    }

    const result = await db.query(
      `SELECT u.id, u.email, u.username, u.password_hash, u.role, u.name, u.status, u.force_password_reset, u.token_version
       FROM users u
       WHERE LOWER(u.username) = $1
          OR (u.email IS NOT NULL AND LOWER(u.email) = $1)
          OR LOWER(u.name) = $1
          OR LOWER(u.name) LIKE $1 || ' %'
          OR ${phoneCondition}`,
      queryParams
    );

    if (result.rows.length === 0) {
      // Constant-time dummy compare to match wrong-password timing
      await bcrypt.compare(password, DUMMY_BCRYPT_HASH);
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    let matchedUser = null;
    for (const candidate of result.rows) {
      if (candidate.password_hash) {
        const isMatch = await bcrypt.compare(password, candidate.password_hash);
        if (isMatch) {
          matchedUser = candidate;
          break;
        }
      }
    }

    if (!matchedUser) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const user = matchedUser;
    if (user.status === 'disabled') {
      return res.status(403).json({ error: 'This account has been disabled. Please contact an administrator.' });
    }

    // Rehash-on-login if existing password hash cost < BCRYPT_COST (12)
    if (getBcryptCost(user.password_hash) < BCRYPT_COST) {
      try {
        const upgradedHash = await bcrypt.hash(password, BCRYPT_COST);
        await db.query('UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2', [upgradedHash, user.id]);
      } catch (_) {}
    }

    const { token, refreshToken } = await issueSessionTokens(user);
    setRefreshCookie(res, refreshToken, req);
    const is_whatsapp_hub_admin = await resolveWhatsAppHubAdminFlag(user);

    res.json({
      token,
      refreshToken,
      user: {
        id: user.id,
        email: user.email,
        username: user.username,
        role: user.role,
        name: user.name,
        status: user.status,
        force_password_reset: user.force_password_reset,
        is_whatsapp_hub_admin,
      },
    });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// POST /api/auth/refresh - Rotates 256-bit refresh token; revokes whole family on reuse
router.post('/refresh', async (req, res) => {
  const rawRefresh = req.body?.refreshToken || req.cookies?.[REFRESH_COOKIE_NAME];
  if (!rawRefresh || typeof rawRefresh !== 'string') {
    return res.status(400).json({ error: 'Refresh token is required' });
  }

  try {
    const tokenHash = hashRefreshToken(rawRefresh);
    const tokRes = await db.query(
      `SELECT id, user_id, family_id, expires_at, revoked, revoked_at
       FROM refresh_tokens
       WHERE token_hash = $1
       LIMIT 1`,
      [tokenHash]
    );

    if (tokRes.rows.length === 0) {
      clearRefreshCookie(res, req);
      return res.status(401).json({ error: 'Invalid or expired refresh token' });
    }

    const record = tokRes.rows[0];

    // Reuse detection: if already revoked, revoke entire family & increment token_version
    if (record.revoked || record.revoked_at) {
      if (record.family_id) {
        await db.query(
          `UPDATE refresh_tokens SET revoked = true, revoked_at = NOW() WHERE family_id = $1 AND revoked = false`,
          [record.family_id]
        );
      }
      await revokeUserSessions(record.user_id);
      clearRefreshCookie(res, req);
      return res.status(401).json({ error: 'Refresh token reuse detected; session family revoked' });
    }

    if (new Date(record.expires_at).getTime() <= Date.now()) {
      await db.query(`UPDATE refresh_tokens SET revoked = true, revoked_at = NOW() WHERE id = $1`, [record.id]);
      clearRefreshCookie(res, req);
      return res.status(401).json({ error: 'Invalid or expired refresh token' });
    }

    const userRes = await db.query(
      'SELECT id, email, username, role, name, status, token_version FROM users WHERE id = $1 LIMIT 1',
      [record.user_id]
    );
    if (userRes.rows.length === 0) {
      clearRefreshCookie(res, req);
      return res.status(401).json({ error: 'User no longer exists' });
    }

    const user = userRes.rows[0];
    if (user.status === 'disabled') {
      clearRefreshCookie(res, req);
      return res.status(403).json({ error: 'Account disabled' });
    }

    // Rotate refresh token
    const nextSession = await issueSessionTokens(user, record.family_id || uuidv4());
    await db.query(
      `UPDATE refresh_tokens SET revoked = true, revoked_at = NOW(), replaced_by = $1 WHERE id = $2`,
      [nextSession.refreshId, record.id]
    );

    setRefreshCookie(res, nextSession.refreshToken, req);
    res.json({
      token: nextSession.token,
      refreshToken: nextSession.refreshToken,
    });
  } catch (err) {
    console.error('Refresh error:', err);
    return res.status(401).json({ error: 'Invalid or expired refresh token' });
  }
});

// POST /api/auth/logout - Revokes current refresh token and clears cookie
router.post('/logout', async (req, res) => {
  const rawRefresh = req.body?.refreshToken || req.cookies?.[REFRESH_COOKIE_NAME];
  if (rawRefresh && typeof rawRefresh === 'string') {
    try {
      const tokenHash = hashRefreshToken(rawRefresh);
      await db.query(
        `UPDATE refresh_tokens SET revoked = true, revoked_at = NOW() WHERE token_hash = $1`,
        [tokenHash]
      );
    } catch (_) {}
  }
  clearRefreshCookie(res, req);
  res.json({ success: true, message: 'Logged out' });
});

// POST /api/auth/logout-all - Revokes all sessions & increments token_version
router.post('/logout-all', authMiddleware, async (req, res) => {
  try {
    await revokeUserSessions(req.user.id);
    clearRefreshCookie(res, req);
    res.json({ success: true, message: 'All sessions revoked' });
  } catch (err) {
    console.error('Logout-all error:', err);
    res.status(500).json({ error: 'Failed to revoke sessions' });
  }
});

// GET /api/auth/me
router.get('/me', authMiddleware, async (req, res) => {
  try {
    const result = await db.query(
      'SELECT id, email, username, role, name, status, force_password_reset, created_at FROM users WHERE id = $1',
      [req.user.id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }
    const meUser = result.rows[0];
    const is_whatsapp_hub_admin = await resolveWhatsAppHubAdminFlag(meUser);
    res.json({ user: { ...meUser, is_whatsapp_hub_admin } });
  } catch (err) {
    console.error('Auth check error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// POST /api/auth/register (Admin or Pastor only, or bootstrapping first user)
router.post('/register', async (req, res) => {
  const { username, email, password, name, role = ROLES.VOLUNTEER } = req.body;

  if (!username || !password || !name) {
    return res.status(400).json({ error: 'Username, password, and name are required' });
  }

  try {
    const userCountRes = await db.query('SELECT COUNT(*) FROM users');
    const totalUsers = parseInt(userCountRes.rows[0].count, 10);

    if (totalUsers > 0) {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return res.status(401).json({ error: 'Unauthorized: Admin authentication required to register new users' });
      }
      try {
        const decoded = jwt.verify(authHeader.split(' ')[1], JWT_SECRET, { algorithms: ['HS256'] });
        const callerRes = await db.query('SELECT role, status, token_version FROM users WHERE id = $1', [decoded.id]);
        if (callerRes.rows.length === 0 || callerRes.rows[0].status === 'disabled') {
          return res.status(401).json({ error: 'Unauthorized: Invalid caller account' });
        }
        const callerRole = callerRes.rows[0].role;
        if (callerRole !== ROLES.ADMIN && callerRole !== ROLES.PASTOR) {
          return res.status(403).json({ error: 'Forbidden: Only Admin or Pastor can create users' });
        }
      } catch (err) {
        return res.status(401).json({ error: 'Unauthorized: Invalid token' });
      }
    }

    const duplicateCheck = await db.query(
      'SELECT id FROM users WHERE LOWER(username) = LOWER($1) OR (email IS NOT NULL AND LOWER(email) = LOWER($2))',
      [username.trim(), (email || '').trim()]
    );

    if (duplicateCheck.rows.length > 0) {
      return res.status(409).json({ error: 'A user with that username or email already exists' });
    }

    const passwordHash = await bcrypt.hash(password, BCRYPT_COST);
    const assignedRole = totalUsers === 0 ? ROLES.ADMIN : role;

    const insertRes = await db.query(
      `INSERT INTO users (username, email, password_hash, name, role, status, token_version)
       VALUES ($1, $2, $3, $4, $5, 'active', 0)
       RETURNING id, username, email, name, role, status, token_version, created_at`,
      [username.trim(), email ? email.trim() : null, passwordHash, name.trim(), assignedRole]
    );

    const newUser = insertRes.rows[0];
    const { token, refreshToken } = await issueSessionTokens(newUser);
    setRefreshCookie(res, refreshToken, req);

    res.status(201).json({
      message: 'User created successfully',
      user: newUser,
      token,
      refreshToken,
    });
  } catch (err) {
    console.error('Registration error:', err);
    res.status(500).json({ error: 'Failed to create user' });
  }
});

// POST /api/auth/change-password
router.post('/change-password', authMiddleware, async (req, res) => {
  const { currentPassword, newPassword } = req.body;
  if (!currentPassword || !newPassword) {
    return res.status(400).json({ error: 'Current password and new password are required' });
  }

  if (newPassword.length < 6) {
    return res.status(400).json({ error: 'New password must be at least 6 characters long' });
  }

  try {
    const userRes = await db.query('SELECT id, password_hash FROM users WHERE id = $1', [req.user.id]);
    if (userRes.rows.length === 0) return res.status(404).json({ error: 'User not found' });

    const isMatch = await bcrypt.compare(currentPassword, userRes.rows[0].password_hash);
    if (!isMatch) {
      return res.status(400).json({ error: 'Current password is incorrect' });
    }

    const newHash = await bcrypt.hash(newPassword, BCRYPT_COST);
    await db.query('UPDATE users SET password_hash = $1, force_password_reset = false, updated_at = NOW() WHERE id = $2', [
      newHash,
      req.user.id,
    ]);
    await revokeUserSessions(req.user.id);

    res.json({ success: true, message: 'Password updated successfully' });
  } catch (err) {
    console.error('Change password error:', err);
    res.status(500).json({ error: 'Failed to change password' });
  }
});

// GET /api/auth/users (Admin & Pastor only)
router.get('/users', authMiddleware, requireRole([ROLES.ADMIN, ROLES.PASTOR]), async (req, res) => {
  try {
    const result = await db.query(
      'SELECT id, username, email, name, role, status, force_password_reset, created_at, updated_at FROM users ORDER BY created_at ASC'
    );
    res.json(result.rows);
  } catch (err) {
    console.error('Fetch users error:', err);
    res.status(500).json({ error: 'Failed to fetch users' });
  }
});

// POST /api/auth/users (Admin only - create new user)
router.post('/users', authMiddleware, requireRole(ROLES.ADMIN), async (req, res) => {
  const { username, email, password, name, role = ROLES.VOLUNTEER, status = 'active' } = req.body;

  if (!username || !password || !name) {
    return res.status(400).json({ error: 'Username, password, and name are required' });
  }

  try {
    const duplicateCheck = await db.query(
      'SELECT id FROM users WHERE LOWER(username) = LOWER($1) OR (email IS NOT NULL AND LOWER(email) = LOWER($2))',
      [username.trim(), (email || '').trim()]
    );

    if (duplicateCheck.rows.length > 0) {
      return res.status(409).json({ error: 'A user with that username or email already exists' });
    }

    const passwordHash = await bcrypt.hash(password, BCRYPT_COST);
    const insertRes = await db.query(
      `INSERT INTO users (username, email, password_hash, name, role, status, token_version)
       VALUES ($1, $2, $3, $4, $5, $6, 0)
       RETURNING id, username, email, name, role, status, created_at`,
      [username.trim(), email ? email.trim() : null, passwordHash, name.trim(), role, status]
    );

    res.status(201).json({ success: true, message: 'User created successfully', user: insertRes.rows[0] });
  } catch (err) {
    console.error('Create user error:', err);
    res.status(500).json({ error: 'Failed to create user' });
  }
});

// PUT /api/auth/users/:id (Admin only - update user details or password)
router.put('/users/:id', authMiddleware, requireRole(ROLES.ADMIN), async (req, res) => {
  const { id } = req.params;
  const { role, status, name, email, username, password } = req.body;

  try {
    const existingRes = await db.query('SELECT role, status FROM users WHERE id = $1', [id]);
    if (existingRes.rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }
    const prev = existingRes.rows[0];

    let passwordHash = null;
    if (password && password.trim().length > 0) {
      passwordHash = await bcrypt.hash(password.trim(), BCRYPT_COST);
    }

    const result = await db.query(
      `UPDATE users
       SET
         role = COALESCE($1, role),
         status = COALESCE($2, status),
         name = COALESCE($3, name),
         email = COALESCE($4, email),
         username = COALESCE($5, username),
         password_hash = CASE WHEN $6::text IS NOT NULL THEN $6::text ELSE password_hash END,
         updated_at = NOW()
       WHERE id = $7
       RETURNING id, username, email, name, role, status, updated_at`,
      [role, status, name, email, username, passwordHash, id]
    );

    const roleChanged = role && role !== prev.role;
    const disabled = status === 'disabled';
    if (roleChanged || disabled || passwordHash) {
      await revokeUserSessions(id);
    }

    res.json({ success: true, user: result.rows[0] });
  } catch (err) {
    console.error('Update user error:', err);
    res.status(500).json({ error: 'Failed to update user' });
  }
});

// POST /api/auth/users/:id/reset-password (Admin only)
router.post('/users/:id/reset-password', authMiddleware, requireRole(ROLES.ADMIN), async (req, res) => {
  const { id } = req.params;
  const { newPassword } = req.body;

  if (!newPassword || newPassword.length < 6) {
    return res.status(400).json({ error: 'New password must be at least 6 characters' });
  }

  try {
    const newHash = await bcrypt.hash(newPassword, BCRYPT_COST);
    const result = await db.query(
      'UPDATE users SET password_hash = $1, force_password_reset = false, updated_at = NOW() WHERE id = $2 RETURNING id, username, name',
      [newHash, id]
    );

    if (result.rows.length === 0) return res.status(404).json({ error: 'User not found' });
    await revokeUserSessions(id);
    res.json({ success: true, message: `Password reset successfully for ${result.rows[0].name}` });
  } catch (err) {
    console.error('Reset password error:', err);
    res.status(500).json({ error: 'Failed to reset password' });
  }
});

// DELETE /api/auth/users/:id (Admin only)
router.delete('/users/:id', authMiddleware, requireRole(ROLES.ADMIN), async (req, res) => {
  const { id } = req.params;

  try {
    if (req.user.id === id) {
      return res.status(400).json({ error: 'You cannot delete your own active account.' });
    }

    const result = await db.query('DELETE FROM users WHERE id = $1 RETURNING id, username, name', [id]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }

    res.json({ success: true, message: `User ${result.rows[0].name} deleted successfully.` });
  } catch (err) {
    console.error('Delete user error:', err);
    res.status(500).json({ error: 'Failed to delete user' });
  }
});

module.exports = router;
