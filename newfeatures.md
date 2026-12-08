# ServeSync / ChurchFlow — New Features & Governance Roadmap

This document tracks the **Admin Approval Governance** system and upcoming **New Features** for ServeSync / ChurchFlow.

---

## 1. Admin Approval Governance (Implemented)

> **Policy:** YouTube Live stream detection, Home Feed auto-posting, and FCM push notifications remain **fully automatic**. All other automatic background actions, promotions, and reminder blasts **require explicit Admin approval** before executing. **Every feature must also work seamlessly via WhatsApp** (in addition to Web and Mobile).

| Action Type | Trigger | Behavior |
|---|---|---|
| `deadline_auto_promote` | `cronService.js` (`runDeadlineCheckJob`) | Proposes promoting an unconfirmed primary's backup to primary; executes only when Admin approves. |
| `whatsapp_24h_reminder` | `cronService.js` (`runPendingReminderJob`) | Queues 24h WhatsApp reminder nudges; sends only when Admin approves. |
| `decline_auto_promote` | WhatsApp `NO` reply (`routes/whatsapp.js`) | Records the volunteer's decline immediately, and queues the backup promotion / replacement for Admin approval. |
| `auto_shuffle` | Automated rostering (`auto_roster`) | Proposes drafted lineup into the Admin Approval Inbox before finalizing. |
| `youtube_live_broadcast` | `youtubeLiveService.js` (`syncLiveStreamJob`) | **Remains 100% Automatic** (auto-pins post as *Jesus My Rock* & sends FCM push). |

### 1.1 Implemented Quality-of-Life & Governance Features
- **Remove Cancelled Role from Service:** Leaders/Admins can remove a cancelled role from a single service (`DELETE /api/services/:id/positions/:positionId`, Web & Mobile) without recreating the service or deleting the global role template.
- **Strict Role-Only Candidate Filtering:** Selecting a role or Worship Leader on Web, Mobile, and Backend strictly shows and permits only members tagged for that role.

---

## 2. Planned New Features

### 2.1 Volunteer Blackout Dates & Recurring Unavailability
- **Goal:** Prevent scheduling conflicts before they happen.
- **How it works:**
  - Add `musician_blackouts` table (`musician_id`, `start_date`, `end_date`, `recurrence_rule`, `reason`).
  - Musicians set blackout dates in Web, Mobile, or via WhatsApp command.
  - `shuffleService.js` excludes musicians with matching blackout dates before proposing any roster.

### 2.2 Peer Swap / Sub-Request Workflow (Admin-Approved)
- **Goal:** Let confirmed volunteers find their own replacement while keeping Admin oversight.
- **How it works:**
  - Confirmed volunteer picks an eligible teammate for their slot (Web/Mobile/WhatsApp).
  - Teammate receives a swap request and taps **Accept**.
  - Once accepted, a `swap_request` item is created in the **Admin Approval Inbox** for 1-tap finalization.

### 2.3 Offline SongBook & Setlist Cache (Mobile)
- **Goal:** Zero disruption during Sunday worship if sanctuary Wi-Fi drops.
- **How it works:**
  - Cache active Sunday setlists, ChordPro charts, transpose overrides, and `.sbp` data in `AsyncStorage` / local device storage.
  - Show an offline-ready badge on cached setlists and sync updates automatically when back online.

### 2.4 Rehearsal & Soundcheck Scheduling + Check-In
- **Goal:** Track mid-week and Sunday morning soundcheck attendance separately from the main service.
- **How it works:**
  - Add `service_rehearsals` table linked to `services.id` (`rehearsal_date`, `call_time`, `location`, `notes`).
  - Volunteers RSVP to both rehearsal and service; worship leaders see a live check-in list.

### 2.5 Practice Mode (Audio Stems / Click / Reference Tracks + BPM & Capo)
- **Goal:** Help musicians rehearse with the exact arrangement and tempo.
- **How it works:**
  - Support uploading/linking MP3/M4A reference tracks, click tracks, and BPM/capo metadata per song in SongBook.
  - Built-in audio player inside the ChordPro reader on Web & Mobile.

### 2.6 Fairness, Burnout & Song Analytics Dashboard
- **Goal:** Protect volunteer health and keep worship setlists balanced.
- **How it works:**
  - Highlight consecutive Sundays served (burnout warnings), confirmation/decline rates, and most-played songs + key usage per worship leader.

### 2.7 Service-Type Templates (1-Click Service Creation)
- **Goal:** Eliminate repetitive setup when creating weekly services.
- **How it works:**
  - Save preset position lineups and standard Order of Service blocks per `service_type` (e.g., *Sunday Celebration*, *Youth Night*, *Prayer Meeting*).

### 2.8 Admin Audit Trail & 1-Click Undo
- **Goal:** Full accountability and safe recovery from accidental changes.
- **How it works:**
  - Searchable audit log of all Admin approvals/rejections, manual roster overrides, role updates, and WhatsApp broadcasts, with 1-click rollback for recent roster mutations.

---

## 3. WhatsApp Parity Requirement (Mandatory for All Features)

Every new feature above **must also work through WhatsApp** (via `whatsappCommandService.js` and `routes/whatsapp.js`):
- **Admin Approvals:** Admins can reply `APPROVE` / `REJECT` to pending approval alerts sent on WhatsApp.
- **Blackout Dates:** Volunteers can message *"away 12 Dec"* or *"not available next Sunday"* on WhatsApp.
- **Peer Swap:** Volunteers can reply `SWAP` to request a teammate replacement, and teammates can reply `ACCEPT` on WhatsApp.
- **Rehearsal RSVP:** Rehearsal reminders support `YES` / `NO` replies on WhatsApp.
- **Remove Cancelled Role:** Leaders/Admins can cancel/remove a role from a service directly via the WhatsApp Command Center.
