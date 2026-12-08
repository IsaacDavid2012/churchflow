# ServeSync / ChurchFlow Audit Progress

| Phase | Check | Status | Evidence |
|---|---|---|---|
| 0 | Environment & Tooling Check | DONE | `audit/evidence/phase0_tools.txt` |
| 0 | Baseline Tests (3x backend, 3x mobile, 3x frontend build) | DONE | `audit/evidence/phase0_baseline.txt` |
| 0 | Local Stack / Docker & DB Check + Seed Data (200 members, 500 services, 50 songs) | DONE | `audit/evidence/phase0_stack.txt` |
| 1A | Auth & Secrets (JWT disable/delete reuse, alg:none, rate limit, git secret scan, Docker) | DONE | `audit/evidence/phase1a_auth.txt` |
| 1B | RBAC Matrix (all key routes x 6 identities, IDOR, mass assignment) | DONE | `audit/evidence/phase1b_rbac.txt` |
| 1C | Input Validation & Injection (SQLi, malformed types, XSS, grep) | DONE | `audit/evidence/phase1c_1d.txt`, `audit/evidence/phase1c_1g_static.txt` |
| 1D | Transactions & Race Conditions (double-approve, double-swap, double-undo) | DONE | `audit/evidence/phase1c_1d.txt` |
| 1E | WhatsApp Command Security & Approval Policy | DONE | `audit/evidence/phase1e_1f.txt` |
| 1F | Transport, Headers, CORS | DONE | `audit/evidence/phase1e_1f.txt` |
| 1F | OWASP ZAP Scan (`zap-baseline.py` not installed; header/CORS/XSS/SQLi tested directly) | NOT RUN | `audit/evidence/phase0_tools.txt` |
| 1G | Dependencies (`npm audit` across all 4 packages) | DONE | `audit/evidence/phase1c_1g_static.txt` |
| 1G | Container Scan (`trivy` not installed) | NOT RUN | `audit/evidence/phase0_tools.txt` |
| 2 | Data & Database (schema idempotency, EXPLAIN ANALYZE, pg_dump/restore) | DONE | `audit/evidence/phase2_db.txt` |
| 3 | Functional / Business Logic & Edge Cases + Coverage (`--experimental-test-coverage`) | DONE | `audit/evidence/phase3_logic.txt`, `audit/evidence/phase3_coverage.txt` |
| 4 | Web Frontend (401/refresh gap, localStorage JWT, UI parity, bundle, PWA manifest) | DONE | `audit/evidence/phase4_frontend.txt` |
| 4 | Web Lighthouse & axe-core (`lighthouse` / `axe-core` not installed) | NOT RUN | `audit/evidence/phase0_tools.txt` |
| 5 | Mobile (11 AST tests, AsyncStorage vs SecureStore, UI parity, app.json) | DONE | `audit/evidence/phase5_mobile.txt` |
| 6 | WhatsApp Gateway Reliability (reconnect, queue, rate limiting) | DONE | `audit/evidence/phase6_8.txt` |
| 7 | Performance & Load (10 / 50 / 200 concurrent load test, DB pool, cron lock) | DONE | `audit/evidence/phase7_perf.txt`, `audit/evidence/phase6_8.txt` |
| 8 | DevOps & Repo Hygiene (.gitignore, git binaries 188MB, CI, Dockerfile, compose) | DONE | `audit/evidence/phase6_8.txt` |
| 9 | Privacy & Compliance (PDPA PII mapping, member directory & public avail exposure) | DONE | `audit/evidence/phase9_privacy.txt` |
