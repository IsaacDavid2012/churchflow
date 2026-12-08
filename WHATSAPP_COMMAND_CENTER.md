# ChurchFlow WhatsApp Command Center — Dummy-Proof Design & Copy-Paste Templates

> **How to use this file**: Read or edit any part of this file (`WHATSAPP_COMMAND_CENTER.md`). Every flow below is designed to be **100% dummy-proof** for busy Pastors, Admins, and Ministry Leaders on their phones.

---

## 🛡️ 5 Dummy-Proof Safeguards (Why Leaders Can't Mess It Up)

1. **Preview Before Sending Invites (No Accidental Mass-Texting)**
   - When a leader pastes a filled schedule template, ChurchFlow **does NOT immediately blast the volunteers** in case the leader made a typo!
   - Instead, it shows a clean **Preview Summary** first:
     > *"Here is the matched lineup for Sunday, 6 Dec. Reply **1** (or **SEND**) to send out the WhatsApp invites, or paste again if you want to fix anything."*
2. **Guided "Tap-a-Number" Swap Mode (Zero Copy-Paste Needed to Change 1 Person)**
   - Don't want to copy-paste a template just to swap 1 person?
   - Reply **`3`** (*Change 1 Person*) &rarr; Bot lists the roles as **`1, 2, 3...`** &rarr; You reply **`2`** (*OBS*) &rarr; Bot lists available people for OBS as **`1, 2, 3...`** &rarr; You reply **`1`** (*Daniel Joshua*).
   - Done in 3 number taps (`3` &rarr; `2` &rarr; `1`) with zero typing!
3. **Smart Duplicate-Name & Typo Resolver (`Daniel` vs `Jason`, or Misspelled Names)**
   - Your directory has two Daniels (*Daniel Raj* & *Daniel Joshua*) and two Jasons (*Jason Manimaran* & *Jason Philip*).
   - **Rule A**: If someone writes `SOUND: Daniel`, only *Daniel Raj* plays `SOUND`, so the bot automatically picks *Daniel Raj*!
   - **Rule B**: If someone writes `OBS: Daniel` (and both Daniels play `OBS`), the bot never guesses wrong—it asks:
     > *"🤔 For **OBS**, did you mean **1** (Daniel Joshua) or **2** (Daniel Raj)?"*
   - **Rule C**: Minor spelling typos (like `Tushal`, `Ashly`, `Shaine`, `Yovan`) are automatically matched to `Tushaal Raj`, `Ashley Shakyna`, `Shayne Jeremiah`, `Yovaan saravanakumar`.
   - **Rule D**: Every volunteer in the cheat-sheet also has a number (`#1`, `#2`, `#3`...), so leaders can even write `OBS: 2` instead of typing the name!
4. **Pre-Filled Next Sunday Date & Natural Date Understanding**
   - Whenever you ask for a blank template, the bot **automatically pre-fills the upcoming Sunday's date** (e.g. `DATE: 2026-12-06`) so the leader doesn't even have to touch the date line.
   - If they do change the date, they can write `6 Dec`, `Dec 6`, `6/12`, `This Sunday`, `Next Sunday`, or `2026-12-06`—all of them work.
   - Even if they forget `#PLAN` at the top, any message containing `ROLE: Name` lines is automatically understood.
5. **Always an Escape Hatch (`Reply 0 or MENU anytime`)**
   - Every bot message ends with: `💡 Reply *0* or *MENU* anytime to start over.`
   - Leaders can never get stuck in a broken state.

---

## 📱 Step-by-Step Dummy-Proof WhatsApp Flow

### Step 1: Text `"Hi"` or `"Menu"` to ChurchFlow WhatsApp (`+60327039047`)
ChurchFlow checks if your phone number belongs to an **Admin, Pastor, or Ministry Leader** and replies:

```text
🕊️ *ChurchFlow WhatsApp Command Center*
Hi *Isaac David* (Admin)! What would you like to do?

Reply with a number (*1–6*):
*1* — 📅 *Plan a New Service* (Copy-paste template)
  • *1A* — Full Service (All 17 Roles)
  • *1B* — Media & Sound Only (7 Roles)
  • *1C* — Worship Team Only (10 Roles)
  • *1D* — 🎯 *Pick Only Specific Roles by Number* (Custom Role List)
*2* — 📊 *Check Upcoming Service Status* (See who confirmed/declined)
*3* — 🔄 *Change 1 Person* (Simple step-by-step number picker)
*4* — 👥 *See Available Volunteers by Role*
*5* — ⚡ *Auto-Fill All Empty Roles* (Fairness engine)
*6* — ✅ *Finalise & Broadcast Confirmed Lineup*
```

---

### 🎯 Creating a Service with ONLY Some Specific Roles (Two Dummy-Proof Ways)

#### Way A: Reply `1D` and Pick Role Numbers (e.g. `2, 3, 7`)
1. Reply **`1D`** (*Pick Only Specific Roles*).
2. The bot lists all 17 roles with numbers:
   ```text
   🎯 *Which roles do you need for this service?*
   Reply with the numbers separated by spaces or commas (e.g. *2 3 4 7*):

   *1* — LIVE CAMERA STAGE
   *2* — OBS
   *3* — PP7
   *4* — LIVE CAMERA
   *5* — PHOTOGRAPHER 1
   *6* — PHOTOGRAPHER 2
   *7* — SOUND
   *8* — WORSHIP LEADER
   *9* — Lead Vocals
   *10* — BACKUP 1
   *11* — BACKUP 2
   *12* — BACKUP 3
   *13* — BASS
   *14* — DRUMS
   *15* — RHYTHM GUITAR
   *16* — LEAD GUITAR
   *17* — PIANO
   ```
3. You reply **`2 3 7`** (just OBS, PP7, and SOUND).
4. The bot sends you a **custom mini-template with ONLY those 3 roles** (and shows available volunteers for only those 3 roles):
   ```text
   SERVICE: Sunday Morning Celebration
   DATE: 2026-12-06
   TIME: 10:00 AM

   OBS:
   PP7:
   SOUND:
   ```
5. When saved, the service in ChurchFlow is created with **only those 3 roles** (`position_ids` locked to just those 3 positions—none of the other 14 roles appear on the service!).

#### Way B: Just Leave Unwanted Roles Blank (or Delete the Line) in Any Template!
- Even if you start from `1A`, `1B`, or `1C`, **any role you leave blank** (or delete from the message) is **automatically excluded** from the service!
- Example: If you paste:
  ```text
  SERVICE: Youth Service
  DATE: 2026-12-05
  TIME: 8:30 PM

  OBS: Joel
  PP7: Ashley
  SOUND: Daniel Raj
  ```
  ChurchFlow creates the service with **only `OBS`, `PP7`, and `SOUND`**!
- *(Tip: If you ever want a role included on the service as an empty/vacant slot to fill later, just write `TBD` or `OPEN` next to it, like `LIVE CAMERA: TBD`.)*

---

### Step 2: Reply `1B` (Media & Sound) or `1A` (All Roles) or `1C` (Worship)
The bot sends **2 messages**:

#### Message 1: Numbered Volunteer Cheat-Sheet (So you don't even have to remember spelling!)
```text
👥 *Available Volunteers by Role (Least Recently Served First):*

• *LIVE CAMERA STAGE*: [1] Joel
• *OBS*: [1] Joel, [2] Daniel Joshua, [3] Jason Manimaran, [4] Yovaan, [5] Josh Alex, [6] Ashley, [7] Tushaal, [8] Shayne, [9] Daniel Raj
• *PP7*: [2] Daniel Joshua, [3] Jason Manimaran, [6] Ashley, [10] Alisha, [9] Daniel Raj
• *LIVE CAMERA*: [1] Joel, [2] Daniel Joshua, [3] Jason Manimaran, [4] Yovaan, [6] Ashley, [7] Tushaal, [8] Shayne
• *PHOTOGRAPHER 1*: [11] Hannah, [12] Shelomith, [13] Esther, [4] Yovaan, [1] Joel
• *PHOTOGRAPHER 2*: [4] Yovaan, [1] Joel, [9] Daniel Raj
• *SOUND*: [14] Isaac David, [7] Tushaal, [9] Daniel Raj

👇 *HOW TO USE:*
1. Copy the template in the next message
2. Paste it and type the *Name* (or *#Number*, or *AUTO*) after each role
3. Leave any role blank if not needed, and send it back!
```

#### Message 2: Clean Copy-Paste Template (Pre-filled with next Sunday's date!)

##### Template 1A: Full Sunday Service (All 17 Roles)
```text
SERVICE: Sunday Morning Celebration
DATE: 2026-12-06
TIME: 10:00 AM
THEME:

LIVE CAMERA STAGE:
OBS:
PP7:
LIVE CAMERA:
PHOTOGRAPHER 1:
PHOTOGRAPHER 2:
SOUND:
WORSHIP LEADER:
Lead Vocals:
BACKUP 1:
BACKUP 2:
BACKUP 3:
BASS:
DRUMS:
RHYTHM GUITAR:
LEAD GUITAR:
PIANO:
```

##### Template 1B: Media & Sound Team Only
```text
SERVICE: Sunday Morning Celebration
DATE: 2026-12-06
TIME: 10:00 AM

LIVE CAMERA STAGE:
OBS:
PP7:
LIVE CAMERA:
PHOTOGRAPHER 1:
PHOTOGRAPHER 2:
SOUND:
```

##### Template 1C: Worship Team Only
```text
SERVICE: Sunday Morning Celebration
DATE: 2026-12-06
TIME: 10:00 AM
THEME:

WORSHIP LEADER:
Lead Vocals:
BACKUP 1:
BACKUP 2:
BACKUP 3:
BASS:
DRUMS:
RHYTHM GUITAR:
LEAD GUITAR:
PIANO:
```

---

### Step 3: Paste Filled Template &rarr; Bot Shows Preview Before Sending Invites!
You paste the template with names (or numbers, or `AUTO`):

```text
SERVICE: Sunday Morning Celebration
DATE: 2026-12-06
TIME: 10:00 AM

LIVE CAMERA STAGE: Joel
OBS: Tushal
PP7: Ashley
LIVE CAMERA: Jason Manimaran
PHOTOGRAPHER 1: Hannah
PHOTOGRAPHER 2:
SOUND: AUTO
```

**Bot Replies with Dummy-Proof Preview (Notice how `Tushal` matched `Tushaal Raj` and `AUTO` picked `Daniel Raj`):**
```text
📋 *Preview Schedule — Please Confirm Before Invites Go Out!*
🗓️ *Sunday Morning Celebration* — *Sun, 6 Dec 2026 at 10:00 AM*

• *LIVE CAMERA STAGE*: Joel (⏳ Will send invite)
• *OBS*: Tushaal Raj (⏳ Will send invite)
• *PP7*: Ashley Shakyna (⏳ Will send invite)
• *LIVE CAMERA*: Jason Manimaran (⏳ Will send invite)
• *PHOTOGRAPHER 1*: Hannah Praveena (⏳ Will send invite)
• *SOUND*: Daniel Raj [Auto-Picked] (⏳ Will send invite)
• *PHOTOGRAPHER 2*: _Left Unassigned_

👉 *Reply 1 (or SEND)* to save and send WhatsApp invites to these 6 people!
✏️ _Want to change someone first? Just edit and paste the list again._
💡 _Reply 0 for Main Menu._
```

When you reply **`1`** (or **`SEND`**):
- ChurchFlow saves the schedule and dispatches the individual `Reply YES or NO` WhatsApp messages to those 6 people!

---

### Step 4: Dummy-Proof "Change 1 Person" (`Reply 3` — No Copy-Paste Needed!)
What if tomorrow you just want to change **1 person** on the schedule?
1. You text **`3`** (*Change 1 Person*).
2. Bot replies:
   ```text
   🔄 *Change 1 Person — Sun, 6 Dec (Sunday Morning Celebration)*
   Which role do you want to change?

   *1* — LIVE CAMERA STAGE (Joel — ✅ Confirmed)
   *2* — OBS (Tushaal Raj — ⏳ Pending)
   *3* — PP7 (Ashley Shakyna — ✅ Confirmed)
   *4* — LIVE CAMERA (Jason Manimaran — ✅ Confirmed)
   *5* — PHOTOGRAPHER 1 (Hannah Praveena — ⏳ Pending)
   *6* — PHOTOGRAPHER 2 (⚪ Vacant)
   *7* — SOUND (Daniel Raj — ✅ Confirmed)

   👉 _Reply with the role number (1–7):_
   ```
3. You reply **`2`** (*OBS*).
4. Bot replies:
   ```text
   👥 *Who should take OBS for Sun, 6 Dec?*
   (Currently: Tushaal Raj)

   *1* — Daniel Joshua (Qualified • Fairness #1)
   *2* — Yovaan saravanakumar (Qualified • Fairness #2)
   *3* — Josh Alex Christan (Qualified • Fairness #3)
   *4* — Shayne Jeremiah (Qualified • Fairness #4)
   *5* — ⚡ Auto-Pick Fairest Available
   *6* — ⚪ Leave Role Vacant

   👉 _Reply with a number (1–6) or type any name:_
   ```
5. You reply **`1`** (*Daniel Joshua*).
6. Bot assigns **Daniel Joshua** to `OBS`, sends the WhatsApp invite **ONLY to Daniel Joshua**, and replies:
   ```text
   ✅ *Updated!*
   *OBS* is now assigned to *Daniel Joshua* (⏳ Pending YES/NO invite sent).
   No other team members were messaged.
   ```

---

### Step 5: Live WhatsApp Updates When Someone Confirms (`YES`) or Cancels (`NO`)
Whenever a volunteer replies **`YES`** or **`NO`**:
- **On `YES`**:
  - You immediately receive on WhatsApp:
    `📣 *Lineup Update (Sun, 6 Dec — Sunday Morning Celebration)*`
    `✅ *Ashley Shakyna* replied *YES* for *PP7*! (4/6 roles confirmed)`
- **On `NO`**:
  - ChurchFlow automatically invites the next fairest qualified replacement AND texts you immediately:
    `🚨 *Lineup Alert (Sun, 6 Dec — Sunday Morning Celebration)*`
    `❌ *Joel* replied *NO* for *LIVE CAMERA STAGE*.`
    `🔄 ChurchFlow auto-assigned *Daniel Joshua* to *LIVE CAMERA STAGE* and sent their invite (⏳ Pending YES/NO).`
    `💡 _Want someone else instead? Reply *3* to swap this role._`
