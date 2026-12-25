# Coding Focus

**Stay on one coding problem until the timer hits zero.**

Coding Focus is a lightweight Chrome extension built for people solving coding problems on **[LeetCode](https://leetcode.com)**, **[GeeksforGeeks Practice](https://www.geeksforgeeks.org/explore)**, and **[HackerRank](https://www.hackerrank.com)**. Think of it like a **digital study timer that gently closes the doors to distracting websites** while you work—with a small countdown clock that floats right on your screen and a personal passcode (Master Key) so you can't quit early by impulse.

> **100% private & local:** No account, no internet server, no ads, and no tracking. Everything stays inside your own browser.

---

## Visual Preview

*Note: These are UI preview mockups illustrating the extension's design and states. You can replace them with live Chrome screenshots in `assets/screenshots/` anytime.*

### 1. Popup — Before You Start & While Focusing
![Coding Focus popup showing Idle state on the left and Active 24:38 session on the right](assets/screenshots/popup-states.jpg)

### 2. Minimal Floating Timer on a LeetCode Problem
Drag it anywhere on your screen. It stays small, never covers your code, and remembers where you put it.
![Compact floating Coding Focus countdown timer showing 24:38 on a dark LeetCode problem page](assets/screenshots/floating-timer.jpg)

### 3. Master Key Setup & Protected Pause / Resume / Stop
Create a passcode once; pausing, resuming, or stopping early always asks for it.
![Master Key first-time setup card on the left and Paused 18:42 verification card on the right](assets/screenshots/master-key-flow.jpg)

---

## What It Does (In Plain English)

- **Spots your problem automatically:** Open any problem on **LeetCode**, **GeeksforGeeks Practice**, or **HackerRank**, click the **CF** icon in Chrome, and it detects the platform and problem automatically.
- **Pick a focus block:** Choose **25, 45, 60, or 90 minutes**, or enter any **custom duration from 1 to 1440 minutes (24 hours)**, including decimals like `1.5`.
- **Completion notification & optional break reminder:** Get a friendly notification when time runs out, and optionally turn on a **5-minute break reminder**.
- **Lightweight local stats:** Click **Stats** in the popup to see your **Today / 7-Day / All-Time** focus time, completed vs. stopped sessions, streak, and last 5 sessions—stored 100% locally (capped at the latest 200 sessions, ~32 KB max on disk), never counting paused time, with a **Clear Stats** button.
- **Keeps you on that problem:** Blocks normal navigation to other websites (showing a friendly **"Stay Focused"** page with a button back to your problem) and automatically pulls you back if you click another problem or use Back/Forward mid-session. Legitimate tabs on the same problem (like **Description**, **Submissions**, and **Leaderboard**) keep working.
- **Switches to fullscreen:** Helps clear away tab clutter so your eyes stay on the problem.
- **Tiny movable countdown:** A small clock (`24:38`) sits on the page. Drag it to any corner—it stays visible even if you resize your window. Click it (without dragging) to toggle between compact and expanded views, and watch it flash green when your session completes.
- **Stops impulse quitting:** Want to pause, resume, or stop early? You have to enter your **Master Key** first. When no session is running, you can update your key anytime from **Stats → Change Master Key**.
- **Ends itself automatically:** When time runs out, the locks turn off, the timer disappears, and your browser window returns to normal—no passcode needed.
- **Won't trap you if you close the tab:** If you close the last tab (or window) showing your coding problem, Coding Focus **automatically pauses**, saves your remaining time, and turns off website blocking until you come back and enter your Master Key to resume. If you still have the same problem open in another tab, it quietly switches over to that tab.

---

## How to Install (Takes 1 Minute)

1. Download or clone this repository:
   ```bash
   git clone https://github.com/debugger-rana/Coding-Focus-Extension.git
   ```
2. Open Chrome and go to `chrome://extensions`.
3. Turn on **Developer mode** (top-right switch).
4. Click **Load unpacked** and select the `coding-focus-extension` folder.
5. *(Optional)* Click the puzzle-piece icon in Chrome's toolbar and **pin Coding Focus** so it's always one click away.

*(After changing code later, click the **Refresh** icon on the Coding Focus card in `chrome://extensions` and refresh your open LeetCode tab.)*

---

## How to Use It in 4 Steps

1. Open a LeetCode problem (example: `https://leetcode.com/problems/two-sum/`).
2. Click the **Coding Focus** icon and create your **Master Key** (first time only, at least 12 characters—write it down, because there is no "Forgot Password" server!).
3. Pick a duration (`25`, `45`, `60`, or `90` minutes) and click **Start Focus**.
4. Work until the clock hits `00:00`—or enter your Master Key anytime in the popup to **Pause**, **Resume**, or **Stop**.

---

## Privacy & Permissions (In Plain English)

Coding Focus **never** reads your browsing history, cookies, passwords, or login forms, and it **never** sends data to any external server.

Here is why Chrome asks for each permission:

| Permission | Plain-English Reason |
|---|---|
| `storage` | Remembers your active timer, where you dragged the little clock, and the scrambled (hashed) version of your Master Key. |
| `tabs` | Reads the current tab's web address so it knows which LeetCode problem you're solving. |
| `declarativeNetRequest` | Tells Chrome to send other websites to Coding Focus's friendly **"Stay Focused"** page during an active session. |
| `webNavigation` | Spots internal page switches inside LeetCode (like clicking another problem or pressing Back/Forward) and guides you back to your locked problem. |
| `alarms` | Sets a reliable wake-up alarm so the session ends on time even when Chrome puts background code to sleep. |
| `scripting` | Places the floating timer on an already-open problem tab right away without forcing a page reload. |
| `notifications` | Sends an optional notification when your focus session completes (and if enabled, a 5-minute break reminder). |
| `leetcode.com`, `geeksforgeeks.org`, `hackerrank.com` | Only accesses those three coding platforms (including `www.` and legacy `practice.geeksforgeeks.org`)—no other websites. |

---

## Honest Limitations (What It Can & Cannot Do)

- **Clicking inside LeetCode (SPA navigation — improved in V2 Stage 1):** Coding Focus now watches for internal route switches (`pushState`, `replaceState`, Back/Forward, and hash changes) and returns you to your locked problem with loop protection. Because LeetCode runs in the browser's JavaScript, the new page may briefly flash before the redirect completes—this is honest Chrome behavior, and live Chrome QA is still recommended.
- **Fullscreen can be exited:** You can press `Esc` or `F11`—extensions can't take over your computer.
- **OS shortcuts aren't blocked:** Chrome extensions can't stop `Alt+Tab` or switching to another app.
- **A focus barrier, not bank-level security:** Because everything runs locally on your own PC, someone with access to your browser settings can still disable or uninstall the extension.
- **No password recovery server:** If you forget your Master Key, wait for the timer to expire automatically or reinstall the extension.
- **Supported platforms (V2 Stage 3):** Supports **LeetCode** (`/problems/<slug>/`), **GeeksforGeeks Practice** (`/problems/<slug>/<version>`), and **HackerRank** (`/challenges/<slug>/`). Regular GeeksforGeeks tutorial articles are intentionally excluded so they don't trigger a coding session.
- **Ready-to-use icons included:** `16px`, `48px`, and `128px` PNG icons are now in `assets/icons/` and wired into `manifest.json`.

---

## Folder Structure

```text
coding-focus-extension/
├── manifest.json                 # Extension blueprint & minimal permissions
├── assets/
│   ├── icons/                    # CF extension icons (16, 48, 128px PNG)
│   └── screenshots/              # README visual previews
├── blocked/
│   ├── blocked.html              # Friendly "Stay Focused" page shown for blocked sites
│   ├── blocked.css               # Dark-mode styling for the blocked page
│   └── blocked.js                # Shows locked problem & countdown (read-only public state)
├── background/
│   └── service-worker.js         # "The brain" — checks messages, alarms & recovery
├── content/
│   └── floating-timer.js         # Tiny draggable timer shown on LeetCode
├── popup/
│   ├── popup.html                # Popup layout
│   ├── popup.css                 # Dark-mode styling
│   └── popup.js                  # Popup buttons, forms & live countdown
├── scripts/
│   ├── platforms.js              # Shared adapter for LeetCode, GeeksforGeeks & HackerRank
│   ├── analytics.js              # Local focus stats, streaks & capped history (no paused time)
│   ├── storage.js                # Safe local storage helpers (trusted pages only)
│   ├── security.js               # URL rules, website blocker & Master Key hashing
│   └── focus.js                  # Start / Pause / Resume / Stop / Recovery logic
├── lock/                         # Empty placeholder files kept from initial commit
├── tests/
│   └── extension.test.js         # Automated regression tests (run with: node --test)
└── README.md
```

---

# Interview Prep Guide (Quick Review Before Any Interview)

Read this section for 5 minutes before an interview—it gives you clear, confident answers backed by the real code in this repo.

### Your 30-Second Elevator Pitch
> "I built **Coding Focus**, a Manifest V3 Chrome extension using vanilla JavaScript, HTML, CSS, and Chrome APIs to help developers stay focused on a single LeetCode problem. It locks main-frame navigation to the active problem using dynamic `declarativeNetRequest` rules, shows a minimal draggable floating timer inside a closed Shadow DOM, and protects Pause, Resume, and Stop using a locally hashed PBKDF2-SHA256 Master Key verified inside the service worker. Everything runs locally with zero tracking, handles Manifest V3 service-worker sleep/restart recovery, and stays honest about browser limitations like SPA navigation."

### Architecture at a Glance

```mermaid
flowchart LR
    P["Popup UI (Trusted)"] -->|"Messages + Master Key"| SW["Service Worker (Controller)"]
    FT["Floating Timer (Closed Shadow DOM)"] -->|"GET_PUBLIC_SESSION & position"| SW
    SW -->|"SESSION_UPDATED (sanitized)"| FT
    SW --> S["chrome.storage.local (TRUSTED_CONTEXTS)"]
    SW --> DNR["declarativeNetRequest (Dynamic Rules)"]
    SW --> AL["chrome.alarms (Expiry Timer)"]
    SW --> W["chrome.windows (Fullscreen State)"]
```

**Core principle:** One authoritative controller (`service-worker.js` + `focus.js`). Neither the popup nor the floating timer runs its own independent countdown or touches business logic directly.

---

### 8 Major Engineering Points (And How to Explain Them)

| Topic | What We Built | Why (Interview Talking Point) |
|---|---|---|
| **1. MV3 Service Worker Recovery** | `recoverSessionState()` runs on wake-up, `onInstalled`, and `onStartup` (`focus.js`). | MV3 service workers are **ephemeral**—Chrome shuts them down after inactivity. Recovery is **idempotent**: running it twice never duplicates rules or alarms. |
| **2. Single Source of Truth** | Active sessions store `expiresAt` (timestamp); paused sessions store `remainingMs`. | Decrementing a counter with `setInterval` drifts when tabs sleep or workers stop. Subtracting `expiresAt - Date.now()` is always accurate. |
| **3. Exact Navigation Lock** | `declarativeNetRequest` **dynamic rules** (`main_frame` only) with priority `2` allow + priority `1` block using an RE2 `regexFilter`. | Dynamic rules survive browser/SW restarts (unlike session rules). `main_frame` keeps scripts, CSS, and LeetCode API calls working. Exact RE2 regex prevents `two-sum` from matching `two-sum-ii` or `evil.leetcode.com`. |
| **4. Master Key Cryptography** | Web Crypto API **PBKDF2-SHA256**, 16-byte random salt, **600,000 iterations** (~152 ms benchmarked locally), and `constantTimeEqual()` XOR byte compare. | Passwords should be **hashed, not encrypted**—never store plaintext. Salt stops rainbow tables/identical hashes. High iterations slow brute force. Constant-time comparison avoids timing leaks. |
| **5. Defense in Depth** | `setAccessLevel("TRUSTED_CONTEXTS")`, `isTrustedExtensionSender` (`!sender.tab`), inline verification per action, and sanitized `toPublicSession()`. | Content scripts on web pages can't read storage, can't spoof `STOP_FOCUS`, and never receive `tabId`, `windowId`, `salt`, or `verifier`. There is no "unlocked session" token—every action verifies fresh. |
| **6. Floating Timer Isolation** | Closed **Shadow DOM**, **Pointer Events** (`setPointerCapture`), viewport boundary clamping, `resize` listener, and duplicate-injection guard. | Shadow DOM keeps LeetCode's CSS from breaking our timer (and vice versa). Pointer Events handle both mouse and touch smoothly. Clamping guarantees the timer can never be dragged off-screen. |
| **7. `chrome.alarms` vs `setInterval`** | Automatic expiry uses `chrome.alarms`; early triggers reschedule to `session.expiresAt`. | `setInterval` dies when an MV3 service worker sleeps. `chrome.alarms` reliably wakes the worker back up at expiry. |
| **8. Failure Handling & Atomicity** | `runSerialized()` queues transitions; `startFocusSession()` rolls back alarm, DNR rules, window state, and session on partial failure; `stopFocusSession()` handles closed windows safely. | Prevents race conditions (double-clicking Start) and avoids leaving the user stuck with active blocking rules if fullscreen fails or a window closes. |

---

### Likely Interview Questions & Crisp Answers

1. **Q: Why did you choose Manifest V3 instead of V2, and what challenge did it introduce?**
   > MV3 is the current Chrome standard with better privacy and performance via `declarativeNetRequest` and ephemeral service workers. The main challenge is that the service worker can stop at any time, so I couldn't store state in memory or rely on `setInterval`. I solved that by storing the session in `chrome.storage.local`, using `chrome.alarms` for expiry, using dynamic DNR rules, and writing idempotent startup recovery.

2. **Q: Why `declarativeNetRequest` instead of `webRequest` blocking?**
   > MV3 restricts blocking `webRequest` for standard extensions. `declarativeNetRequest` lets Chrome enforce rules natively in the browser without inspecting every request payload—better for both performance and user privacy.

3. **Q: Why did you compare password hashes with a loop (`diff |= a[i] ^ b[i]`) instead of `===`?**
   > Standard string/array equality exits early on the first mismatching byte, which theoretically leaks timing information. A constant-time XOR comparison always checks all 32 bytes.

4. **Q: What's the biggest limitation of your project, and how would you talk about it?**
   > LeetCode is a single-page application (SPA), so History API navigation can switch problems without generating a `main_frame` HTTP request that DNR can intercept. Rather than adding invasive browsing surveillance, I documented the limitation accurately and hid the floating timer whenever the URL slug stops matching. Similarly, because this is a local extension, it's a productivity friction barrier—not OS-level kiosk security.

5. **Q: How did you test it?**
   > I ran `node --check` syntax checks on every JS file, validated `manifest.json`, benchmarked PBKDF2-SHA256 at 600k iterations (`152 ms`), and built an in-repo `node --test` suite (`tests/extension.test.js`, zero dependencies) using mocked `chrome.*` APIs and real `crypto.subtle`—covering DNR regex edge cases, SPA locking and redirect loop guards, tab/window closure rebinding and auto-pause, V1 schema migration, recovery, master-key secrecy, and static security checks—plus a manual Chrome checklist for live UI behavior.

6. **Q: What changed from V1 to V2?**
   > V2 added **layered SPA route locking** (`webNavigation` + DNR redirect to a friendly `blocked.html` page + redirect loop guard), **tab/window closure recovery** (rebind to another matching tab or auto-pause safely), a **shared zero-duplication platform adapter** (`scripts/platforms.js` for LeetCode, GeeksforGeeks, and HackerRank), **custom durations (1–1440 min)**, **compact/expanded floating timer + completion notifications**, **lightweight local analytics** (capped at 200 sessions, paused time excluded, DST-safe streaks), **Change Master Key** rotation (only when idle), **smooth PNG icons**, and an in-repo **`node:test`** regression suite (14 tests).

---

## Testing Checklist (Manual Chrome QA)

- [ ] First-time setup rejects `< 12` characters and mismatched confirmations.
- [ ] Starting a session activates fullscreen, dynamic blocking, and the floating timer without reloading.
- [ ] `/problems/<slug>/submissions/` loads normally; other problems and external sites are blocked.
- [ ] Floating timer drags smoothly, stays inside the viewport on resize, persists across allowed subpages, and never duplicates.
- [ ] Wrong Master Key fails safely on Pause, Resume, and Stop.
- [ ] Pause freezes time and turns off blocking; Resume continues from saved remaining time and re-enables blocking.
- [ ] Closing the tab/window mid-session or reloading the extension recovers cleanly with no stuck rules.

---

## License

No license has been selected yet. Add a `LICENSE` file before distributing packages or accepting external contributions.
