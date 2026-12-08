# ServeSync / ChurchFlow — Worship Team, Production & Ministry OS

**ServeSync / ChurchFlow** is a self-hosted, full-stack worship team scheduling, production run-sheet, SongBook Pro, community feed, and WhatsApp operations platform built for **Jesus My Rock Church** (`https://serve.creativeclicks.art`).

---

## Architecture

| Component | Stack | Port / Entry | Description |
|---|---|---|---|
| **Backend API** | Node.js 20/22 + Express | `3000` (Docker `3030`) — `backend/src/server.js` | REST API (`/api/*`), static PWA & marketing site (`/`, `/app`, `/avail/:token`, `/join`), background cron jobs. |
| **Database** | PostgreSQL 16 (`postgres:16-alpine`) | `5432` — `backend/src/db/schema.sql` | Users, musicians, positions, services, assignments, SongBook, ministry classrooms, feed, WhatsApp messages/identities, `pending_admin_approvals`. |
| **Web Frontend** | React 18 + Vite + Tailwind CSS | Dev `5173`, Prod `frontend/dist` | Responsive Web/PWA portal with in-memory JWT + `httpOnly` refresh cookie rotation. |
| **Mobile App** | React Native (Expo `~51.0.0`) | `mobile/App.js` | Android & iOS app with `expo-secure-store` token storage, SongBook reader, Live Theater, Approvals Inbox, FCM push. |
| **WhatsApp Gateway** | Node.js + `whatsapp-web.js` | `8001` — `whatsapp-gateway/index.js` | Persistent `LocalAuth` session, rate-limited outbound queue (`800–1200ms` jitter, 25/min cap), webhook bridge to `/api/whatsapp/webhook`. |
| **ProPresenter Bridge** | Node.js local booth server | `tools/propresenter-booth-bridge/bridge-server.js` | Local Mac/Windows bridge for pushing SongBook setlists over Wi-Fi to ProPresenter. |

---

## Core Features

### 1. Admin Approval Governance
- **YouTube Live stays 100% automatic:** Detects live broadcasts, pins a Home Feed post as *Jesus My Rock*, and dispatches FCM push notifications (`youtubeLiveService.js`).
- **All other automatic actions require Admin approval:** Deadline auto-promotions (`deadline_auto_promote`), 24h WhatsApp reminders (`whatsapp_24h_reminder`), WhatsApp `NO` decline replacements (`decline_auto_promote`), and peer swaps (`swap_request`) queue in `pending_admin_approvals` and execute atomically only after Admin sign-off in the **Approvals Inbox** (Web, Mobile, or WhatsApp `APPROVE`/`REJECT`).

### 2. Smart Rostering & Role Safety
- **Strict Role-Only Candidate Filtering:** API (`GET /api/services/:id/candidates/:positionId`, `POST /override`, `POST /select-worship-leader`) and Web/Mobile UIs only allow members tagged for that role.
- **Remove Cancelled Role:** `DELETE /api/services/:id/positions/:positionId` removes a cancelled role from a single service without recreating the service or deleting global role templates.
- **Volunteer Blackout Dates (`musician_blackouts`):** Members set away/recurring blackout dates (Web/Mobile/API or WhatsApp `AWAY YYYY-MM-DD`); `autoShuffleService` skips unavailable members.
- **Peer Swap Workflow (`swap_requests`):** Confirmed volunteers request a swap with an eligible, non-blacked-out teammate; peer acceptance queues into the Admin Approval Inbox.
- **Rehearsal & Soundcheck Scheduling (`service_rehearsals`):** Separate call-time RSVP and check-in per service.
- **Service-Type Templates (`service_type_templates`):** 1-click service creation pre-filling positions and Order of Service blocks.
- **Fairness, Burnout & Song Analytics:** Consecutive-service burnout alerts (`>= 3`), confirmation rates, and most-played songs/keys.
- **Admin Audit Trail & 1-Click Undo:** Searchable audit log with atomic rollback for recent roster overrides and removed roles.

### 3. WhatsApp Command Center & Parity
- Volunteers confirm/decline via `YES` / `NO`, mark blackouts (`AWAY YYYY-MM-DD`), RSVP to rehearsals (`REHEARSAL YES` / `REHEARSAL NO`), and manage swaps (`SWAP <name>`, `ACCEPT SWAP`, `DECLINE SWAP`).
- Admins/Leaders can approve/reject pending items (`APPROVE` / `REJECT`), cancel a role (`CANCEL ROLE <role>`), and run roster commands via `whatsappCommandService.js`.

### 4. SongBook Pro, Practice Mode & Offline Cache
- ChordPro viewer/transposer, guitar & piano chord diagrams, `.sbp` / `.pro` / `.proplaylist` / PDF booklet export, ProPresenter Wi-Fi push, **Practice Mode** audio stems/click tracks with BPM & capo, and **Offline SongBook Cache** (`AsyncStorage` / `localStorage`).

---

## Security Architecture
- **Fail-Fast Startup Validation (`backend/src/config/env.js`):** Refuses to start outside `NODE_ENV=test` if `JWT_SECRET`, `JWT_REFRESH_SECRET`, `WA_INTERNAL_TOKEN` (min 32 chars each), or `DB_PASSWORD` are missing or weak.
- **Short-Lived HS256 JWTs + Refresh Rotation:** 15-minute access tokens verified against live DB `users.status`, `users.role`, and `users.token_version`; 256-bit SHA-256 hashed refresh tokens with reuse-detection family revocation; Web stores access token in memory + refresh token in `httpOnly; SameSite=Strict` cookie; Mobile uses `expo-secure-store`.
- **Atomic Concurrency Locking:** PostgreSQL `BEGIN`/`COMMIT`/`ROLLBACK` transactions, `UPDATE ... WHERE status = 'pending'`, `FOR UPDATE SKIP LOCKED`, and `pg_advisory_xact_lock` / `pg_try_advisory_lock`.
- **Input Validation & Headers:** `zod` `.strict()` validation (`backend/src/validation/`), DB `CHECK` constraints, `helmet` CSP, `X-Request-Id`, `100kb` JSON limit, `trust proxy` hop count `1`, and tiered `express-rate-limit` (5/15m login).
- **PDPA PII Serialization:** `backend/src/utils/piiSerializer.js` restricts sensitive contact/personal fields by viewer role.

---

## Quick Start

### Docker Compose (Production)
1. Copy `.env.example` to `.env` and generate strong secrets (see [audit/ROTATE_SECRETS.md](audit/ROTATE_SECRETS.md)):
   ```bash
   openssl rand -hex 48 # JWT_SECRET, JWT_REFRESH_SECRET, WA_INTERNAL_TOKEN
   ```
2. Start PostgreSQL 16 + App:
   ```bash
   docker compose up -d --build
   ```

### Local Development
```bash
npm run install:all
npm run dev:backend     # API on :3000
npm run dev:frontend    # Vite on :5173
npm --prefix whatsapp-gateway start   # Gateway on :8001
npm --prefix mobile start             # Expo Dev Server
```

---

## Testing & Verification
```bash
npm --prefix backend test                       # 117/117 backend + real Postgres 16 race tests
node --test mobile/tests/audit_screens.test.js  # 11/11 mobile static & AST checks
npm --prefix frontend run build                 # Vite production build
```
CI runs all checks automatically via `.github/workflows/ci.yml` (including PostgreSQL 16 service container, `npm audit --audit-level=high`, `gitleaks`, and `trivy`).
