const crypto = require('crypto');
const path = require('path');
const dotenv = require('dotenv');

const isNodeTestRunner = process.execArgv.includes('--test') || process.argv.includes('--test');

// Load .env from backend/.env or root .env if present (never override explicit env vars)
if (process.env.NODE_ENV !== 'test' && !isNodeTestRunner) {
  dotenv.config({ path: path.resolve(__dirname, '../../.env') });
  dotenv.config();
}

const TEST_DEFAULTS = {
  JWT_SECRET: 'test_only_jwt_secret_key_min_32_chars_2026',
  JWT_REFRESH_SECRET: 'test_only_refresh_secret_key_min_32_chars_2026',
  DB_PASSWORD: 'test_only_db_password',
  WA_INTERNAL_TOKEN: 'test_only_wa_internal_token_min_32_chars_2026',
};

function validateEnv(envObj = process.env) {
  const isTest = envObj.NODE_ENV === 'test' || (envObj === process.env && isNodeTestRunner);
  const errors = [];

  const getVal = (key, minLen = 1) => {
    const raw = envObj[key];
    if (raw && String(raw).trim().length >= minLen) {
      return String(raw).trim();
    }
    if (isTest && TEST_DEFAULTS[key]) {
      return TEST_DEFAULTS[key];
    }
    if (!raw || !String(raw).trim()) {
      errors.push(`${key} is required`);
    } else {
      errors.push(`${key} must be at least ${minLen} characters`);
    }
    return '';
  };

  const JWT_SECRET = getVal('JWT_SECRET', 32);
  const JWT_REFRESH_SECRET = getVal('JWT_REFRESH_SECRET', 32);
  const DB_PASSWORD = getVal('DB_PASSWORD', 1);
  const WA_INTERNAL_TOKEN = getVal('WA_INTERNAL_TOKEN', 32);

  if (errors.length > 0) {
    const err = new Error(`Environment validation failed:\n - ${errors.join('\n - ')}`);
    err.code = 'ENV_VALIDATION_ERROR';
    throw err;
  }

  return {
    NODE_ENV: envObj.NODE_ENV || 'development',
    PORT: parseInt(envObj.PORT || '3000', 10),
    JWT_SECRET,
    JWT_REFRESH_SECRET,
    DB_PASSWORD,
    WA_INTERNAL_TOKEN,
  };
}

function validateEnvOrExit() {
  try {
    return validateEnv(process.env);
  } catch (err) {
    console.error(`[FATAL] ${err.message}`);
    process.exit(1);
  }
}

function timingSafeStringEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    // Still run timingSafeEqual on equal-length buffer to avoid leaking length via timing
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

function timingSafeBearerMatch(authHeader, expectedToken) {
  if (!authHeader || typeof authHeader !== 'string' || !expectedToken) return false;
  if (!authHeader.startsWith('Bearer ')) return false;
  const provided = authHeader.slice(7);
  return timingSafeStringEqual(provided, expectedToken);
}

const config = validateEnv(process.env);

module.exports = {
  ...config,
  validateEnv,
  validateEnvOrExit,
  timingSafeStringEqual,
  timingSafeBearerMatch,
};
