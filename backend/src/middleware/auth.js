const jwt = require('jsonwebtoken');
const db = require('../config/db');
const { ROLES, hasRole } = require('../../../shared/roles');
const { JWT_SECRET, JWT_REFRESH_SECRET } = require('../config/env');

const ACCESS_TOKEN_EXPIRY = '15m';
const REFRESH_TOKEN_EXPIRY = '30d';

/**
 * Generate Access Token (short-lived: 15m, HS256 pinned, includes tokenVersion)
 */
function generateAccessToken(user) {
  return jwt.sign(
    {
      id: user.id,
      email: user.email,
      username: user.username,
      role: user.role || ROLES.VOLUNTEER,
      name: user.name,
      status: user.status || 'active',
      tokenVersion: user.token_version ?? 0,
    },
    JWT_SECRET,
    { algorithm: 'HS256', expiresIn: ACCESS_TOKEN_EXPIRY }
  );
}

/**
 * Legacy JWT refresh generator (kept for helper compatibility; /auth/login & /auth/refresh use 256-bit opaque tokens)
 */
function generateRefreshToken(user) {
  return jwt.sign(
    {
      id: user.id,
      tokenType: 'refresh',
      tokenVersion: user.token_version ?? 0,
    },
    JWT_REFRESH_SECRET,
    { algorithm: 'HS256', expiresIn: REFRESH_TOKEN_EXPIRY }
  );
}

function generateToken(user) {
  return generateAccessToken(user);
}

/**
 * Verify JWT middleware + live DB user lookup (checks existence, disabled status, token_version, and uses DB role)
 */
async function authMiddleware(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Unauthorized: No token provided' });
  }

  const token = authHeader.split(' ')[1];
  let decoded;
  try {
    decoded = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({ error: 'Token expired', code: 'TOKEN_EXPIRED' });
    }
    return res.status(401).json({ error: 'Unauthorized: Invalid token' });
  }

  if (!decoded.id || decoded.type === 'avail_claim' || decoded.tokenType === 'refresh') {
    return res.status(401).json({ error: 'Unauthorized: Invalid session token' });
  }

  try {
    const userRes = await db.query(
      'SELECT id, email, username, role, name, status, token_version FROM users WHERE id = $1 LIMIT 1',
      [decoded.id]
    );
    if (userRes.rows.length === 0) {
      return res.status(401).json({ error: 'Unauthorized: Account no longer exists' });
    }

    const dbUser = userRes.rows[0];
    if (dbUser.status === 'disabled') {
      return res.status(401).json({ error: 'Unauthorized: Account is disabled' });
    }

    const dbVersion = dbUser.token_version ?? 0;
    const tokVersion = decoded.tokenVersion ?? 0;
    if (dbVersion !== tokVersion) {
      return res.status(401).json({ error: 'Unauthorized: Session has been revoked' });
    }

    req.user = {
      id: dbUser.id,
      email: dbUser.email,
      username: dbUser.username,
      role: dbUser.role, // Always take authoritative role from DB
      name: dbUser.name,
      status: dbUser.status,
      tokenVersion: dbVersion,
    };
    next();
  } catch (err) {
    console.error('Auth DB lookup error:', err);
    return res.status(500).json({ error: 'Authentication verification failed' });
  }
}

function requireRole(roles) {
  const allowed = Array.isArray(roles) ? roles : [roles];
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Unauthorized: Authentication required' });
    }

    if (!hasRole(req.user.role, allowed)) {
      return res.status(403).json({
        error: `Forbidden: Requires role '${allowed.join(' or ')}'`,
        userRole: req.user.role,
      });
    }

    next();
  };
}

module.exports = {
  JWT_SECRET,
  JWT_REFRESH_SECRET,
  ACCESS_TOKEN_EXPIRY,
  REFRESH_TOKEN_EXPIRY,
  generateAccessToken,
  generateRefreshToken,
  generateToken,
  authMiddleware,
  requireAuth: authMiddleware,
  requireRole,
};
