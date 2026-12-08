# ServeSync / ChurchFlow — Comprehensive Security, QA & DevOps Audit Report

**Audit Date:** 2026-12-09  
**Scope:** Full-stack audit across `backend/`, `frontend/`, `mobile/`, `whatsapp-gateway/`, `shared/`, Docker, CI/CD, and PostgreSQL 16 (isolated audit stack on ports `3099` / `5439`; zero production data or real WhatsApp numbers touched).

---

## 1. Executive Summary

**Overall Risk Rating:** **HIGH** (due to stale 30-day JWTs surviving user disable/deletion, race conditions on approvals/swaps/undo, IDOR on blackouts/practice-tracks, un-sanitized stored XSS payloads, and missing UI wiring for 8 new features).

### Top 10 Issues
1. **[CRITICAL] Stale 30-Day JWTs Survive User Disable & Deletion** (`backend/src/middleware/auth.js:52-75`) — Disabled or deleted users retain full API access for up to 30 days.
2. **[CRITICAL] Parallel Race Conditions on Approvals, Swaps & Audit Undo** (`approvalService.js`, `swapService.js`, `auditService.js`) — No `BEGIN`/`COMMIT` transactions or `FOR UPDATE` row locks; concurrent requests both succeed (`200`, `200`).
3. **[HIGH] IDOR on Volunteer Blackouts & Unauthenticated Role Check on Practice Tracks** (`musicians.js:502-540`, `songbook.js:754-797`) — Any `member` can create/delete blackout dates for **other** members and create/delete song practice tracks.
4. **[HIGH] Hardcoded Fallback Secrets in Auth, DB & WhatsApp Gateway** (`auth.js:4-5`, `db.js:13`, `whatsapp.js:9`, `whatsapp-gateway/index.js:22`) — Predictable defaults if env vars are omitted.
5. **[HIGH] No Input Schema Validation (`zod`/`joi`) & Stored XSS / Unchecked URLs** (`feed.js`, `songbook.js`, `musicians.js`, `whatsapp.js`) — `javascript:alert(1)` accepted in `practice-tracks`, `<script>`/`<img onerror>` stored raw in `feed`, invalid dates return `500` with DB error details.
6. **[HIGH] Backend `npm audit`: 1 Critical (`proxy-addr` IP spoofing) + 2 High** (`backend/package.json`); Mobile `56` vulns (`3` critical); Gateway `23` vulns (`1` critical).
7. **[HIGH] 8 New Backend Features Have Zero Web/Mobile UI Wiring** (`frontend/src/components/`, `mobile/src/screens/`) — `getBlackouts`, `createSwapRequest`, `saveServiceRehearsal`, `getAnalyticsOverview`, `createServiceFromTemplate`, `getPracticeTracks`, `getAuditTrail`, `undoAuditAction` have `0` UI call sites.
8. **[MEDIUM] Swap Requests Allow Blacked-Out Teammates** (`swapService.js:4-44`) — `createSwapRequest` does not check `blackoutService.isBlackoutActiveOnDate`.
9. **[MEDIUM] Web `frontend/src/api.js:20-24` Lacks `/auth/refresh` Retry & Stores JWT in `localStorage`** — Any `401` logs the user out immediately; `localStorage` exposes tokens to XSS.
10. **[MEDIUM] Performance Bottleneck on `GET /api/services` & DevOps Hygiene** — `GET /services` (500 rows, unpaginated) hits `p95=3.78s` at 200 concurrent users; `188 MB` of binaries (`.mp4`, `.apk`) tracked in Git; `Dockerfile` runs as `root`.

---

## 2. Findings Table

| ID | Severity | Area | File:Line | Evidence | Impact | Fix | Effort | Repro Script |
|---|---|---|---|---|---|---|---|---|
| F-01 | **Critical** | Auth | `backend/src/middleware/auth.js:52-75` | `Old JWT reuse after DISABLE on /api/services: 200`; `Old JWT reuse after DELETE: 200` (`audit/evidence/phase1a_auth.txt`) | Disabled/deleted admins keep full access for 30 days; no `/auth/logout` (`404`) | Check `users.status` / `token_version` in DB (or short-lived 15m JWT + `/auth/logout` revocation) | M | `audit/repro/phase1a_auth_test.js` |
| F-02 | **Critical** | Races / DB | `backend/src/services/approvalService.js:180-220`, `swapService.js:46-114`, `auditService.js:25-76` | `Parallel double-approve: 200 200`; `double-accept swap: 200 200`; `double-undo: 200 200` (`audit/evidence/phase1c_1d.txt`) | Duplicate promotions, duplicate WhatsApp sends, double-applied undos | Wrap in `BEGIN` / `SELECT ... FOR UPDATE` / `COMMIT` / `ROLLBACK` | M | `audit/repro/phase1c_1d_test.js` |
| F-03 | **High** | RBAC / IDOR | `backend/src/routes/musicians.js:502-540`, `backend/src/routes/songbook.js:754-797` | `POST /musicians/:id/blackouts (IDOR check)` as `member`: `201`; `POST /songbook/songs/s1/practice-tracks` as `member`: `201` (`audit/evidence/phase1b_rbac.txt`) | Any member can sabotage another member's availability or alter song tracks | Enforce ownership (`req.user` linked musician or Admin/Leader) on blackouts; require Leader+ on practice tracks | S | `audit/repro/phase1b_rbac_test.js` |
| F-04 | **High** | Secrets | `backend/src/middleware/auth.js:4-5`, `db.js:13`, `whatsapp.js:9`, `whatsapp-gateway/index.js:22` | `grep` confirmed hardcoded fallback strings in all 4 files (`audit/evidence/phase1a_auth.txt`) | Token forgery if env var is missing in deployment | Fail fast on startup if `NODE_ENV=production` and secrets are missing | S | — |
| F-05 | **High** | Validation / XSS | `backend/src/routes/songbook.js:764`, `feed.js:115`, `musicians.js:510`, `whatsapp.js` | `javascript:alert(1)` & `bpm=-999` -> `201`; `<script>alert(1)</script>` -> `201`; `AWAY 9999-99-99` -> `500` leaking PG error (`audit/evidence/phase1c_1d.txt`, `phase1e_1f.txt`) | Stored XSS risk, invalid URLs, DB error leakage | Add `zod` validation on all routes (UUID, URL `https?://`, date, bounds) & sanitize error responses | M | `audit/repro/phase1c_1d_test.js`, `phase1e_1f_test.js` |
| F-06 | **High** | Dependencies | `backend/package.json`, `mobile/package.json`, `whatsapp-gateway/package.json` | Backend `npm audit`: `5` vulns (`1` critical `proxy-addr` GHSA-jqcg-44mw-7w3h, `2` high); Mobile `56`; Gateway `23` (`audit/evidence/phase1c_1g_static.txt`) | IP spoofing via `proxy-addr` trust-proxy, DoS via `qs` | Run `npm --prefix backend audit fix` and update dependencies | S | — |
| F-07 | **High** | Web / Mobile UI | `frontend/src/components/`, `mobile/src/screens/` | `grep` count = `0` for all 8 new feature client methods (`audit/evidence/phase4_frontend.txt`, `phase5_mobile.txt`) | Users must use WhatsApp or raw API for Blackouts, Swaps, Rehearsals, Analytics, Templates, Practice Tracks, Audit Undo | Build UI panels/modals in Web & Mobile | L | — |
| F-08 | **Medium** | Business Logic | `backend/src/services/swapService.js:4-44` | `Swap with blacked-out teammate: 201` (`audit/evidence/phase3_logic.txt`) | Volunteers can request swaps with teammates who are away | Call `blackoutService.isBlackoutActiveOnDate` inside `createSwapRequest` | S | `audit/repro/phase3_edge_cases.js` |
| F-09 | **Medium** | Web Auth / XSS | `frontend/src/api.js:20-24`, `mobile/src/api/client.js:38` | `frontend/src/api.js` logs out on any `401`; stores JWT in `localStorage`; Mobile uses unencrypted `AsyncStorage` (`phase4_frontend.txt`, `phase5_mobile.txt`) | Poor UX on token expiry; XSS token theft on Web | Add `/auth/refresh` retry in `frontend/src/api.js`; use `expo-secure-store` on Mobile | M | — |
| F-10 | **Medium** | Privacy / PDPA | `backend/src/routes/musicians.js` | `Member GET /api/musicians[0]`: `phone=true, email=true`, includes `address`, `birthday`, `notes` (`audit/evidence/phase9_privacy.txt`) | Regular members can scrape all 200 members' private PII | Strip `phone`, `email`, `address`, `birthday`, `notes` for non-Leader/Admin callers | S | — |
| F-11 | **Medium** | Perf / Load | `backend/src/routes/services.js:21-75` | `GET /services` (500 rows) `p95=3777.3ms` at `c=200` (`audit/evidence/phase7_perf.txt`) | Severe latency under load | Add pagination (`LIMIT`/`OFFSET`), index `services(service_date)`, simplify correlated subqueries | M | `audit/repro/phase7_load_test.js` |
| F-12 | **Medium** | DevOps / Hygiene | `.gitignore`, `Dockerfile`, `cronService.js`, `whatsapp-gateway/index.js` | `188 MB` binaries in Git (`ChurchFlow_vs.mp4` x2, `churchflow.apk`); `Dockerfile` runs as `root`; `cronService` lacks `isRunning` lock; gateway lacks outbound queue/rate-limit (`audit/evidence/phase6_8.txt`) | Bloated repo, container privilege risk, cron overlap, WhatsApp ban risk | Move binaries to object storage + `git filter-repo`; add `USER node` + `HEALTHCHECK`; add `isRunning` lock & gateway send queue | M | — |
| F-13 | **Low** | Headers | `backend/src/server.js` | `x-powered-by: Express`; `strict-transport-security: null`; `content-security-policy: null` (`audit/evidence/phase1e_1f.txt`) | Fingerprinting & missing HSTS/CSP defense-in-depth | Add `helmet()` and `app.disable('x-powered-by')` | S | `audit/repro/phase1e_1f_test.js` |

---

## 3. RBAC Matrix (Tested Live Against Isolated Stack on Port 3099)
*(Evidence: `audit/evidence/phase1b_rbac.txt` — `A`=Admin, `P`=Pastor, `Mg`=Manager, `L`=Leader, `Mb`=Member, `Anon`=Unauthenticated)*

| Endpoint | A | P | Mg | L | Mb | Anon | Status |
|---|---|---|---|---|---|---|---|
| `GET /auth/users` | 200 | 200 | 403 | 403 | 403 | 401 | PASS |
| `GET /approvals` | 200 | 403 | 403 | 403 | 403 | 401 | PASS |
| `GET /approvals/audit` | 200 | 403 | 403 | 403 | 403 | 401 | PASS |
| `POST /approvals/audit/:id/undo` | 404 | 403 | 403 | 403 | 403 | 401 | PASS |
| `POST /services` | 400 | 400 | 400 | 400 | 403 | 401 | PASS |
| `POST /services/:id/override` | 400 | 400 | 400 | 400 | 403 | 401 | PASS |
| `DELETE /services/:id/positions/:posId` | 404 | 404 | 404 | 404 | 403 | 401 | PASS |
| `DELETE /musicians/:id` | 404 | 403 | 403 | 403 | 403 | 401 | PASS |
| `POST /musicians/:id/blackouts` (other member) | 201 | 201 | 201 | 201 | **201** | 401 | **FAIL (IDOR)** |
| `POST /songbook/songs/:id/practice-tracks` | 201 | 201 | 201 | 201 | **201** | 401 | **FAIL (Missing RBAC)** |
| `GET /whatsapp/status` (Isaac-only) | 403 | 403 | 403 | 403 | 403 | 401 | PASS |
| `PUT /church` | 200 | 200 | 403 | 403 | 403 | 401 | PASS |

---

## 4. Full Command & Evidence Log

| Phase | Command / Script | Result | Evidence File |
|---|---|---|---|
| 0 | `npm --prefix backend test` (x3), `audit_screens.test.js` (x3), `vite build` (x3) | 98/98 pass, 11/11 pass, build pass (0 flaky) | `audit/evidence/phase0_baseline.txt` |
| 0 | `schema.sql` + `audit/repro/seed_audit_db.js` (200 members, 500 services, 50 songs) | Exit 0 | `audit/evidence/phase0_stack.txt` |
| 1A | `node audit/repro/phase1a_auth_test.js` + git secret grep + Docker check | Stale JWT reuse & missing logout proved | `audit/evidence/phase1a_auth.txt` |
| 1B | `node audit/repro/phase1b_rbac_test.js` | IDOR & RBAC gaps proved | `audit/evidence/phase1b_rbac.txt` |
| 1C–1D | `node audit/repro/phase1c_1d_test.js` | Validation gaps, XSS, 3 race bugs proved | `audit/evidence/phase1c_1d.txt` |
| 1C, 1G | SQLi/XSS grep + `npm audit` (4 packages) | 0 SQL interp, 0 `dangerouslySetInnerHTML`, 84 total vulns | `audit/evidence/phase1c_1g_static.txt` |
| 1E–1F | `node audit/repro/phase1e_1f_test.js` | Webhook auth pass, `AWAY` 500 leak, missing HSTS/CSP | `audit/evidence/phase1e_1f.txt` |
| 2 | Schema idempotency + `EXPLAIN ANALYZE` + `pg_dump` / restore | Pass (`200` musicians, `500` services, `50` songs restored) | `audit/evidence/phase2_db.txt` |
| 3 | `node audit/repro/phase3_edge_cases.js` + `--experimental-test-coverage` | Swap-with-blackout bug proved; `75.00%` line coverage | `audit/evidence/phase3_logic.txt`, `phase3_coverage.txt` |
| 4–5 | Web & Mobile static/API/UI parity checks | `0` UI wiring for 8 new features; Web 401 refresh gap | `audit/evidence/phase4_frontend.txt`, `phase5_mobile.txt` |
| 6, 8 | Gateway reliability + Git binaries + Cron/DB pool checks | `188 MB` git binaries; missing cron lock & gateway queue | `audit/evidence/phase6_8.txt` |
| 7 | `node audit/repro/phase7_load_test.js` (10 / 50 / 200 concurrency) | `GET /services` `p95=3.78s` at `c=200` | `audit/evidence/phase7_perf.txt` |
| 9 | PII exposure check (`member` `/api/musicians` & anon `/public/avail`) | `member` receives all members' phone/email/address/birthday | `audit/evidence/phase9_privacy.txt` |

---

## 5. NOT RUN List (Missing Tools & Alternatives Run)
- **`gitleaks`:** Missing binary (`which gitleaks` failed; attempted in Phase 0). **Alternative run:** `git log --all -S` and `git log --all -G` regex secret scan across full history (`phase1a_auth.txt`).
- **`trivy`:** Missing binary (`which trivy` failed). **Alternative run:** Manual `Dockerfile` & `docker-compose.yml` inspection + `npm audit` across all 4 packages (`phase1c_1g_static.txt`).
- **`semgrep`:** Missing binary (`which semgrep` failed). **Alternative run:** `grep -rn` for raw SQL `${...}` and `dangerouslySetInnerHTML` (`phase1c_1g_static.txt`).
- **`zap-baseline.py`:** Missing binary (`which zap-baseline.py` failed). **Alternative run:** Direct HTTP header, CORS, SQLi, XSS, and auth attack scripts (`phase1a_auth.txt`, `phase1c_1d.txt`, `phase1e_1f.txt`).
- **`lighthouse` & `axe-core`:** Missing binaries (`which lighthouse` failed). **Alternative run:** Vite bundle inspection, PWA `manifest.json` check, and mobile AST audit (`phase4_frontend.txt`, `phase5_mobile.txt`).

---

## 6. Prioritized Fix Plan
1. **Critical Security (Immediate):**
   - [Quick Win <1h] Enforce `users.status` / `token_version` check in `authMiddleware` + add `/api/auth/logout` (F-01).
   - [Quick Win <1h] Fail fast if `JWT_SECRET` / `WA_INTERNAL_TOKEN` / `DB_PASSWORD` missing in production (F-04).
   - [Quick Win <1h] Fix IDOR on `musicians/:id/blackouts` & add RBAC to `songbook/songs/:id/practice-tracks` (F-03).
   - [Quick Win <1h] Run `npm --prefix backend audit fix` (F-06).
2. **Data Integrity & Races:**
   - Wrap `approveAction`, `respondToSwapRequest`, and `undoAuditAction` in `BEGIN` / `SELECT ... FOR UPDATE` / `COMMIT` (F-02).
   - Add `zod` validation on all routes & sanitize `500` error responses (F-05).
3. **Broken / Missing Edge Cases & UI:**
   - Check `blackoutService.isBlackoutActiveOnDate` in `createSwapRequest` (F-08).
   - Add `/auth/refresh` retry in `frontend/src/api.js` & `SecureStore` in Mobile (F-09).
   - Build Web & Mobile UIs for the 8 new features (F-07).
4. **Performance & Privacy:**
   - Paginate `GET /api/services` + index `service_date` (F-11).
   - Mask PII fields on `GET /api/musicians` for `member` role (F-10).
5. **DevOps & Polish:**
   - Add `helmet()`, `isRunning` cron lock, `USER node` + `HEALTHCHECK` in `Dockerfile`, gateway send queue, and purge `188 MB` binaries from Git (F-12, F-13).

---

## 7. Missing Tests to Add
*(Repro scripts already written and run in `audit/repro/`: `phase1a_auth_test.js`, `phase1b_rbac_test.js`, `phase1c_1d_test.js`, `phase1e_1f_test.js`, `phase3_edge_cases.js`, `phase7_load_test.js`.)*
1. Disabled/deleted user JWT rejection test in `backend/tests/auth.test.js`.
2. Concurrent double-approve, double-swap, and double-undo race tests.
3. IDOR tests for `POST/DELETE /api/musicians/:id/blackouts` and `POST/DELETE /api/songbook/songs/:id/practice-tracks`.
4. Swap request rejection when target teammate is on a blackout date.
5. `youtubeLiveService.js` `syncLiveStreamJob` integration test (currently `48.15%` coverage).
6. `whatsappService.js` & `whatsappCommandService.js` edge-case tests (`55.67%` / `59.07%` coverage).

---

**Completeness Check:** `audit/AUDIT_PROGRESS.md` has every item marked `DONE` or `NOT RUN` (with alternatives run); `0` items remain `PENDING`. No application code was modified. Waiting for your approval before applying fixes.
