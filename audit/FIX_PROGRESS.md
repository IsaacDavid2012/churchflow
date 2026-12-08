# ServeSync / ChurchFlow — Security Hardening Fix Progress

| Stage | Finding(s) | Task | Status | Evidence |
|---|---|---|---|---|
| 0 | Setup | Create `security-hardening` branch, Postgres 16 container, `audit/FIX_PROGRESS.md` | DONE | — |
| 1 | F-04 | `backend/src/config/env.js` fail-fast validation, remove hardcoded secrets, `timingSafeEqual`, `audit/ROTATE_SECRETS.md` | DONE | `audit/evidence/fix_f04.txt` |
| 1 | F-01 | `users.token_version`, `refresh_tokens` table, 15m HS256 JWT, DB lookup in `authMiddleware`, `/auth/logout` & `/auth/logout-all`, Web httpOnly cookie + refresh retry, Mobile `SecureStore` | DONE | `audit/evidence/fix_f01.txt` |
| 2 | F-02 | Real-Postgres transactions + `FOR UPDATE` / `SKIP LOCKED` / `pg_advisory_xact_lock` in `approvalService`, `swapService`, `auditService`, `shuffleService`, `cronService` + partial unique indexes | DONE | `audit/evidence/fix_f02.txt` |
| 3 | F-03, F-08, F-10 | Blackouts IDOR, Practice Tracks RBAC, `rbac.matrix.json` Express route walker, PII serializer, swap-vs-blackout check, DB-backed WhatsApp identities (`wa_identities`), approval policy tests | DONE | `audit/evidence/fix_f03.txt`, `audit/evidence/fix_stage3.txt` |
| 4 | F-05, F-13 | `zod` validation middleware (`validate()`), DB `CHECK` constraints, central error handler with requestId, `safeUrl`, `helmet` + CSP + `trust proxy` + `100kb` limit + strict rate limits | DONE | `audit/evidence/fix_stage4.txt` |
| 5 | F-06, F-12 | `npm audit fix` (no `--force`), non-root `Dockerfile` + `HEALTHCHECK`, compose hardening, gateway outbound queue, `.gitignore` + `git rm --cached` binaries + `audit/HISTORY_PURGE.md`, CI updates | DONE | `audit/evidence/fix_f06.txt`, `audit/evidence/fix_stage5.txt` |
| 6 | F-11 | `GET /api/services` index + aggregate rewrite + pagination + `X-Total-Count` + before/after load test | DONE | `audit/evidence/fix_stage6.txt` |
| 7 | All | Re-run all `audit/repro/` scripts, run `gitleaks`/`trivy` via Docker, full regression (`117/117` backend + real Postgres 16, `11/11` mobile, frontend build), write `FIX_REPORT.md` | DONE | `audit/evidence/fix_stage7.txt`, `audit/evidence/fix_stage7_scanners.txt` |
