const { test, describe } = require('node:test');
const assert = require('node:assert');
const { validateEnv, timingSafeBearerMatch } = require('../src/config/env');

describe('F-04: Startup Env Validation & Timing-Safe Token Comparison', () => {
  test('validateEnv throws when required secrets are missing in production', () => {
    assert.throws(
      () => validateEnv({ NODE_ENV: 'production' }),
      /JWT_SECRET is required/
    );
  });

  test('validateEnv throws when JWT_SECRET or WA_INTERNAL_TOKEN is under 32 chars', () => {
    assert.throws(
      () =>
        validateEnv({
          NODE_ENV: 'production',
          JWT_SECRET: 'short',
          JWT_REFRESH_SECRET: 'b'.repeat(32),
          DB_PASSWORD: 'pw',
          WA_INTERNAL_TOKEN: 'short',
        }),
      /must be at least 32 characters/
    );
  });

  test('validateEnv succeeds with strong secrets in production', () => {
    const cfg = validateEnv({
      NODE_ENV: 'production',
      JWT_SECRET: 'a'.repeat(48),
      JWT_REFRESH_SECRET: 'b'.repeat(48),
      DB_PASSWORD: 'strong_db_password',
      WA_INTERNAL_TOKEN: 'c'.repeat(48),
    });
    assert.strictEqual(cfg.NODE_ENV, 'production');
    assert.strictEqual(cfg.JWT_SECRET.length, 48);
  });

  test('timingSafeBearerMatch compares tokens in constant time', () => {
    const expected = 'secret_token_32_chars_long_12345';
    assert.strictEqual(timingSafeBearerMatch(`Bearer ${expected}`, expected), true);
    assert.strictEqual(timingSafeBearerMatch('Bearer wrong', expected), false);
    assert.strictEqual(timingSafeBearerMatch('Bearer ' + 'x'.repeat(expected.length), expected), false);
    assert.strictEqual(timingSafeBearerMatch('', expected), false);
  });
});
