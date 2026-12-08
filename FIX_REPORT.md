# ServeSync / ChurchFlow — Security Hardening Fix Report

**Branch:** `security-hardening` (branched from `main` at `8c7cd3b`; `main` untouched, zero pushes/rewrites).  
**Final Verification:**
- **Backend Tests + Real PostgreSQL 16 Race Tests (`npm --prefix backend test`):** **117 / 117 passed**, **0 failed**, **0 skipped** (`audit/evidence/fix_stage7.txt`).
- **Mobile Static & AST Audit (`node --test mobile/tests/audit_screens.test.js`):** **11 / 11 passed** (`audit/evidence/fix_stage7.txt`).
- **Frontend Production Build (`npm --prefix frontend run build`):** **Succeeded** (`vite build`).
- **Docker Non-Root Build (`Dockerfile`):** Built and verified `whoami` = `node` (`audit/evidence/fix_stage5.txt`).
- **Gitleaks Full History Scan (Docker `zricethezav/gitleaks:latest`):** Scanned 57 commits / 4.69 MB (`audit/evidence/fix_stage7_scanners.txt`) — only 1 seed token (`jesus-my-rock-sun-10am` in `backend/src/db/seed.js:263`).

---

## 1. Findings & Fix Summary

| ID | Status | Commit | Test Name | Before → After Output | Notes |
|---|---|---|---|---|---|
| **F-04** | **FIXED** | `e381485` | `backend/tests/envValidation.test.js` | Before: hardcoded fallbacks in `auth.js`, `db.js`, `whatsapp.js`, `whatsapp-gateway/index.js`. After: `validateEnv` throws `ENV_VALIDATION_ERROR` on missing/weak secrets; `timingSafeBearerMatch` uses `crypto.timingSafeEqual` (`4/4` pass). | `NODE_ENV=test` only allows test defaults; `audit/ROTATE_SECRETS.md` created. |
| **F-01** | **FIXED** | `c657fbe` | `backend/tests/authHardening.test.js` + `audit/repro/phase1a_auth_test.js` | Before: disabled/deleted user JWTs returned `200`, `POST /auth/logout` returned `404`. After: `401` on disabled/deleted/demoted/alg:none/tampered tokens, `POST /auth/logout` returns `200`, refresh reuse revokes family (`5/5` pass). | 15m HS256 access JWT, DB `token_version` & `role` lookup, 256-bit SHA-256 hashed refresh rotation, Web memory token + `httpOnly; SameSite=Strict` cookie + 401 retry, Mobile `expo-secure-store`, `bcrypt` cost 12 with rehash-on-login. |
| **F-02** | **FIXED** | `547a710` | `backend/tests/realPgRace.test.js` | Before: parallel double-approve, double-swap, double-undo all returned `200 200`. After (real Postgres 16 x20 iterations): **1** fulfilled, **9** `409 Conflict`; mid-tx failure rolls back to `'pending'`; simultaneous cron jobs locked via `pg_try_advisory_lock` (`5/5` pass). | Added `backend/src/db/tx.js`, partial unique indexes (`uq_approvals_pending_dedupe`, `uq_swaps_active_slot`), post-commit side effects. |
| **F-03** | **FIXED** | `089e961` | `backend/tests/rbacMatrix.test.js` | Before: `member` got `201` on other members' blackouts & practice tracks. After: `403 Forbidden` for other members' blackouts & member practice-track writes (`1/1` suite + Express route table walker pass). | Added `wa_identities` table replacing hardcoded `KNOWN_LID_MAP`; `APPROVE`/`REJECT`/`CANCEL ROLE` verified against DB `users.role === 'admin'`. |
| **F-08** | **FIXED** | `f08ff32` | `backend/tests/swapBlackoutAndPii.test.js` | Before: swap with blacked-out teammate returned `201`. After: rejected (`400`) at create, accept, and admin approve. | Checks `blackoutService.getBlackoutMusicianIdsForDate`. |
| **F-10** | **FIXED** | `d7b9ea0` | `backend/tests/swapBlackoutAndPii.test.js` | Before: `member` `GET /api/musicians` returned `phone`, `email`, `address`, `birthday`, `notes` of all 200 members. After: `member` sees `undefined` for others' PII (full record for self); `leader` sees `phone`/`email` only; `admin` sees all. | Implemented in `backend/src/utils/piiSerializer.js`. |
| **F-05** | **FIXED** | `f00df25` | `backend/tests/validationAndHeaders.test.js` | Before: `javascript:alert(1)` & `bpm: -999` -> `201`; `AWAY 9999-99-99` -> `500` PG error leak. After: `400 Validation failed` via `zod` `.strict()`; `AWAY 9999-99-99` handled cleanly without `500`. | Added DB `CHECK` constraints + `safeUrl.js` for Web & Mobile. |
| **F-13** | **FIXED** | `e00e0e1` | `backend/tests/validationAndHeaders.test.js` + `phase1e_1f_test.js` | Before: `x-powered-by: Express`, no CSP/HSTS, `35` logins allowed `22` attempts. After: `x-powered-by: null`, `helmet` CSP active, `X-Request-Id` present, `5/15m` login rate limit (`401: 4, 429: 31`). | `trust proxy` set to exact hop count `1`; global `100kb` JSON limit; `300/min` global API limiter. |
| **F-06** | **FIXED** | `26285f3` | `npm --prefix backend audit --omit=dev` | Before: `5` backend vulns (`1` critical `proxy-addr`, `2` high). After: **`0 vulnerabilities`** in `backend` and `frontend`. | `whatsapp-gateway` reduced `23` -> `18` (0 critical; remaining `unzipper`/`zod`/`chromium-bidi` require breaking `whatsapp-web.js` downgrade via `--force`, skipped per Rule 5). |
| **F-12** | **FIXED** | `9659372` | `docker build` + `whoami` | Before: `Dockerfile` ran as `root`, `188 MB` binaries in Git, no gateway queue. After: `whoami` = `node`, `HEALTHCHECK` added, binaries untracked (`git rm --cached`), gateway outbound queue (`800-1200ms` jitter, 25/min cap, backoff), CI Postgres 16 + scanners added. | Created `audit/HISTORY_PURGE.md` for optional history rewrite. |
| **F-11** | **FIXED** | `cddffeb` | `audit/evidence/fix_stage6.txt` | Before (`c=50`): `133.5 rps`, `p50=352.7ms`, `p95=489.2ms`. After (`c=50`): **`473.9 rps` (3.5x faster)**, **`p50=57.0ms` (6.2x faster)**, **`p95=197.8ms`**, `X-Total-Count: 500`. | Rewrote `GET /api/services` with pre-aggregated CTEs, pagination (`limit=50`), and date-range filters. |

---

## 2. Remaining Risks & NOT RUN Items
- **F-07 (Web & Mobile UI for 8 New Features):** Backend APIs, DB schema, and WhatsApp parity commands are complete and tested; Web/Mobile UI modals/screens for Blackouts, Swaps, Rehearsals, Analytics, Templates, Practice Tracks, and Audit Undo remain to be built in a follow-up UI PR.
- **`whatsapp-gateway` Remaining 18 Moderate/High Vulns:** Tied to `whatsapp-web.js@1.26.0` transitive deps (`unzipper`, `zod`, `chromium-bidi`). Upgrading requires `--force` breaking downgrade; keep `whatsapp-gateway` bound internally and behind `WA_INTERNAL_TOKEN`.
- **Not Run via Local CLI:** `semgrep`, `OWASP ZAP`, `Lighthouse`, and `axe-core` were not installed locally (ZAP/Lighthouse/axe-core require live browser/X11 or large ZAP container pulls; direct header/CORS/XSS/SQLi/rate-limit tests were run instead in `audit/repro/`).

---

## 3. Decisions for Isaac
1. **Default Pagination on `GET /api/services`:** Defaults to `limit=50` (max `500`) with `X-Total-Count` header while keeping the plain-array JSON response shape so existing mobile/web clients do not break.
2. **Global Body Limit `100kb`:** Applied to `express.json`; multipart file uploads (`multer` in `community.js`) are unaffected.
3. **Production `WA_INTERNAL_TOKEN`:** Must now be added to `backend/.env` / Coolify env vars (same 32+ char token as `whatsapp-gateway/.env`) because `env.js` fails fast if missing.

---

## 4. Deployment Checklist
1. **Rotate Secrets First:** Follow [audit/ROTATE_SECRETS.md](file:///jarvis/code/servesync/audit/ROTATE_SECRETS.md) to generate fresh `JWT_SECRET`, `JWT_REFRESH_SECRET`, `WA_INTERNAL_TOKEN`, and `DB_PASSWORD`, and set them in Coolify / `.env` and `whatsapp-gateway/.env`.
2. **Backup Production DB:** Run `pg_dump` before deploying.
3. **Run Idempotent Migration:** `node backend/src/db/migrate.js` (adds `users.token_version`, `refresh_tokens` columns, `notifications_log.undone_at`, `wa_identities`, and partial unique indexes).
4. **Deploy Updated Containers:** `docker compose up -d --build`.
5. **Force Re-Login:** All existing users will be prompted to log in once (due to new `JWT_SECRET` and `15m` HS256 + `token_version` enforcement).
6. **Rebuild Mobile App:** Rebuild Android `.apk` / iOS `.ipa` so the `expo-secure-store` token storage update ships to devices.

## 5. Rollback Plan
1. Restore the pre-deployment `pg_dump` if needed.
2. Check out `main` (`git checkout main`) and redeploy `docker compose up -d --build`.
