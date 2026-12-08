# ChurchFlow: Complete iOS Sideloading & Server Guide

This guide explains how to install and manage **ChurchFlow** on iPhones across your ministry team using a Linux computer or server located at your church.

---

## 1. How It Works (Overview)

Apple restricts running unapproved apps on iOS unless they are distributed through the App Store, TestFlight, or **sideloaded via Apple Developer signing**.

Using **AltServer-Linux** and a local **Apple Anisette helper**, your church Linux server connects to your iPhone over USB, requests a valid development certificate from Apple using your Apple ID, signs `ChurchFlow.ipa` specifically for that iPhone, and installs it onto the device over USB multiplexing (`usbmuxd`).

```
+----------------------------------------------------------------------------+
|                         CHURCH LINUX SERVER                                |
|                                                                            |
|   +-----------------------+              +------------------------------+  |
|   | scripts/setup-server  |              | install-iphone.sh            |  |
|   +-----------+-----------+              +--------------+---------------+  |
|               |                                         |                  |
|               v                                         v                  |
|   +-----------------------+              +------------------------------+  |
|   | Docker: local-anisette| <--- 2FA --- | AltServer (Signer/Installer) |  |
|   | (Modern macOS auth)   |              +--------------+---------------+  |
|   +-----------+-----------+                             |                  |
|               ^                                         v                  |
|               |                             +------------------------+     |
|               |                             | usbmuxd (USB daemon)   |     |
+---------------|-----------------------------+-----------+------------+-----+
                |                                         | USB Cable
                v                                         v
   +-------------------------+               +--------------------------+
   | Apple Auth Servers      |               | Admin's iPhone           |
   | (GrandSlam & Developer) |               | (iOS 14.0 - 18.x)        |
   +-------------------------+               +--------------------------+
```

---

## 2. Apple ID Sideloading Rules & Account Types

Before onboarding your team, understand how Apple handles sideloaded apps:

| Feature | Free Personal Apple ID *(Current Setup)* | Paid Apple Developer Account |
| :--- | :--- | :--- |
| **Annual Cost** | **$0 / Free** | **$99 / year** |
| **App Expiration** | **7 Days** (requires weekly refresh) | **365 Days** (1 full year) |
| **Active Apps Limit**| **Max 3 apps** per iPhone | **Unlimited** |
| **Device Limit** | ~10 App IDs / devices registered per week | **100 iPhones per year** |
| **How to Refresh** | Re-connect phone to server & run script | Automatically valid for 1 year |
| **Recommended For** | Initial testing, pilot team, small teams | Permanent production church deployment |

> [!NOTE]
> **Can we use ONE Apple ID for all church admins?**  
> **Yes.** You can use the shared church Apple ID (`jmryouthsonfire@gmail.com`) to sign apps for multiple iPhones. Each iPhone can have up to 3 sideloaded apps under this account.

---

## 3. Server Setup (One-Time Setup at Church)

When bringing the `servesync` folder to a new computer or server at the church:

### Minimum Requirements:
- **Operating System:** Linux (Ubuntu 20.04/22.04/24.04 or Debian 11/12 recommended; Fedora/Arch also supported).
- **USB Ports:** At least one working USB port (USB-A or USB-C).
- **Cable:** An official Apple Lightning or USB-C cable (must support data transfer, not charge-only).
- **Internet Connection:** Needed to communicate with Apple's authentication servers.

### Setup Commands:
1. Open a terminal and navigate to the project directory:
   ```bash
   cd /path/to/servesync
   ```
2. Run the automated server setup script:
   ```bash
   bash scripts/setup-ios-server.sh
   ```
   *This script automatically:*
   - Installs `usbmuxd`, `libimobiledevice-utils`, and `ideviceinstaller`.
   - Starts and enables the `usbmuxd` USB daemon.
   - Spins up the `local-anisette` Docker container on `127.0.0.1:6969`.
   - Configures modern client signatures (`MacBookPro18,1` on macOS 14.5) to avoid Apple's HTTP 429 rate limits.
   - Verifies that `AltServer` is executable.

---

## 4. Step-by-Step: Installing ChurchFlow on Any Admin's iPhone

Follow these steps whenever a pastor, admin, or team member brings an iPhone:

### Step 1: Connect the iPhone
1. Plug the iPhone into the Linux server via USB cable.
2. **Unlock the iPhone screen**.
3. If an alert appears on the iPhone saying **"Trust This Computer?"**, tap **Trust** and enter your iPhone passcode.

---

### Step 2: Run the Installer
In the server terminal, run:
```bash
./install-iphone.sh
```

- The script automatically detects the connected iPhone, iOS version, and UDID.
- If multiple iPhones are connected, a menu allows you to select which phone to install to:
  ```
  [1] Isaac David Christopher’s iPhone (iOS 15.5) - UDID: 99531c61de9...
  [2] Pastor John’s iPhone (iOS 17.4) - UDID: 00008101-000...
  Enter choice [1-2]: 1
  ```

---

### Step 3: Apple ID & Password
- Press **Enter** to accept the default church Apple ID (`jmryouthsonfire@gmail.com`), or type a different Apple ID.
- Type the password for the Apple ID and press **Enter** (the input will be hidden for security).

---

### Step 4: Two-Factor Verification (2FA)
1. Within a few seconds, Apple will send a **6-digit verification code** to the iPhone screen (or other trusted Apple devices).
2. Look at the terminal for the prompt:
   ```
   Enter two factor code:
   ```
3. Type the 6 digits shown on the phone and press **Enter**.

AltServer will download the provisioning profile, codesign `ChurchFlow.ipa`, and install it onto the iPhone.

---

### Step 5: Trust Developer on the iPhone (First-Time Only)
When an app is sideloaded for the first time, iOS prevents opening it until the certificate is trusted:

1. On the iPhone, open **Settings**.
2. Go to **General** ➔ **VPN & Device Management** (or *Profiles & Device Management* on iOS 15).
3. Under **Developer App**, tap the Apple ID (`jmryouthsonfire@gmail.com`).
4. Tap **Trust "jmryouthsonfire@gmail.com"** and confirm **Trust**.
5. Return to your home screen and open **ChurchFlow**!

---

## 5. Weekly Refreshing (7-Day Workflow)

If using a **Free Apple ID**, Apple certificates expire after **7 days**:

- When the 7 days expire, tapping ChurchFlow will show `"ChurchFlow is no longer available"`.
- **Your data, settings, and login inside ChurchFlow are NOT lost.**
- **To refresh:**
  1. Plug the iPhone back into the church server via USB.
  2. Run:
     ```bash
     ./install-iphone.sh
     ```
  3. Enter the password (and 2FA code if requested).
  4. The app is instantly refreshed for another 7 days.

> [!TIP]
> If your church purchases an **Apple Developer Account ($99/year)**, this 7-day limit disappears completely. Each install will remain valid for **365 consecutive days**.

---

## 6. Troubleshooting & FAQs

### Q1: `No iPhone detected over USB`
- **Cause 1:** The iPhone screen is locked. Unlock the screen with your passcode and try again.
- **Cause 2:** The cable is charge-only or loose. Try an official Apple USB cable or a different USB port.
- **Cause 3:** The USB daemon needs a kick. Run:
  ```bash
  sudo systemctl restart usbmuxd
  ```

### Q2: `Lockdown error -8 (LOCKDOWN_E_PASSWORD_PROTECTED)`
- The iPhone has a passcode lock active. Unlock the phone screen, tap "Trust This Computer", and re-run `./install-iphone.sh`.

### Q3: `Server returned invalid response. Error: com.rileytestut.ALTAppleAPI (17) / HTTP 429`
- This indicates Apple edge servers flagged an outdated device profile.
- Fix: Ensure `local-anisette` is running with the macOS 14.5 profile:
  ```bash
  bash scripts/setup-ios-server.sh
  ```

### Q4: `This action cannot be completed at this time (-80046)`
- This occurs when the 2FA prompt was cancelled or not submitted in time. Re-run `./install-iphone.sh` and enter the 6-digit code promptly.

### Q5: How do I pre-check if a phone is detected before installing?
Run:
```bash
./install-iphone.sh --check
```
This tests the USB connection, device pairing, Anisette container, and IPA without asking for passwords.
