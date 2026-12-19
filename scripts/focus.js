// ==========================================
// FOCUS SESSION LIFECYCLE CONTROLLER
// ==========================================

const FOCUS_ALARM_NAME = "focus-session-expiry";
const ALLOWED_DURATIONS_MINUTES = new Set([25, 45, 60, 90]);
const FLOATING_TIMER_SCRIPT = "content/floating-timer.js";

// Serialize session state transitions inside a single SW execution context
let transitionQueue = Promise.resolve();

function runSerialized(task) {
    const result = transitionQueue.then(task, task);
    transitionQueue = result.catch(() => {});
    return result;
}

// ------------------------------------------
// 1. DURATION & SESSION HELPERS
// ------------------------------------------

function isValidDurationMinutes(duration) {
    return typeof duration === "number" &&
        Number.isInteger(duration) &&
        ALLOWED_DURATIONS_MINUTES.has(duration);
}

/**
 * Return only non-sensitive session fields safe to share with the
 * floating timer content script.
 */
function toPublicSession(session) {
    if (!session || session.active !== true) {
        return null;
    }

    return {
        active: true,
        status: session.status,
        platform: session.platform,
        problemSlug: session.problemSlug,
        startedAt: session.startedAt,
        durationMs: session.durationMs,
        expiresAt: session.expiresAt,
        remainingMs: session.remainingMs
    };
}

function isStoredSessionValid(session) {
    if (!session || session.active !== true) {
        return false;
    }
    if (session.status !== "active" && session.status !== "paused") {
        return false;
    }
    if (session.platform !== "leetcode" || !isValidProblemSlug(session.problemSlug)) {
        return false;
    }
    if (!Number.isFinite(session.durationMs) || session.durationMs <= 0) {
        return false;
    }
    if (session.status === "active" && !Number.isFinite(session.expiresAt)) {
        return false;
    }
    if (session.status === "paused" && !Number.isFinite(session.remainingMs)) {
        return false;
    }
    return true;
}

// ------------------------------------------
// 2. TAB & WINDOW HELPERS
// ------------------------------------------

async function getCurrentTab() {
    let currentWindow;
    try {
        currentWindow = await chrome.windows.getLastFocused();
    } catch {
        return null;
    }

    if (!currentWindow || typeof currentWindow.id !== "number") {
        return null;
    }

    const tabs = await chrome.tabs.query({
        active: true,
        windowId: currentWindow.id
    });

    if (tabs.length === 0 || !tabs[0].url) {
        return null;
    }

    return tabs[0];
}

async function getCurrentProblem() {
    const currentTab = await getCurrentTab();
    if (!currentTab) {
        return null;
    }
    return parseLeetCodeProblemUrl(currentTab.url);
}

async function safelyRestoreWindowState(windowId, originalWindowState) {
    if (typeof windowId !== "number" || !originalWindowState) {
        return;
    }

    const validStates = new Set(["normal", "minimized", "maximized", "fullscreen"]);
    const targetState = validStates.has(originalWindowState)
        ? originalWindowState
        : "normal";

    try {
        await chrome.windows.get(windowId);
        await chrome.windows.update(windowId, { state: targetState });
    } catch {
        // Window may already be closed or unavailable; cleanup must still finish.
    }
}

async function ensureFloatingTimerInjected(tabId) {
    if (typeof tabId !== "number") {
        return;
    }
    try {
        await chrome.scripting.executeScript({
            target: { tabId: tabId },
            files: [FLOATING_TIMER_SCRIPT]
        });
    } catch {
        // Tab may have been closed or navigated away; content_scripts handles future loads.
    }
}

async function notifySessionTab(session, publicSession) {
    const message = {
        action: "SESSION_UPDATED",
        session: publicSession
    };

    const targetTabIds = new Set();
    if (session && typeof session.tabId === "number") {
        targetTabIds.add(session.tabId);
    }

    try {
        const leetcodeTabs = await chrome.tabs.query({
            url: [
                "https://leetcode.com/problems/*",
                "https://www.leetcode.com/problems/*"
            ]
        });
        for (const tab of leetcodeTabs) {
            if (typeof tab.id === "number") {
                targetTabIds.add(tab.id);
            }
        }
    } catch {
        // Best-effort broadcast
    }

    for (const tabId of targetTabIds) {
        try {
            await chrome.tabs.sendMessage(tabId, message);
        } catch {
            // Content script may not be loaded on that tab yet.
        }
    }
}

// ------------------------------------------
// 3. START FOCUS SESSION
// ------------------------------------------

async function startFocusSession(duration) {
    return runSerialized(async () => {
        if (!isValidDurationMinutes(duration)) {
            throw new Error("Please select a valid focus duration (25, 45, 60, or 90 minutes).");
        }

        const keyConfigured = await hasMasterKey();
        if (!keyConfigured) {
            throw new Error("Please set up your master key before starting a focus session.");
        }

        const existingSession = await getSession();
        if (existingSession && existingSession.active) {
            // If a stale active session already expired, clean it up first.
            if (
                existingSession.status === "active" &&
                Number.isFinite(existingSession.expiresAt) &&
                Date.now() >= existingSession.expiresAt
            ) {
                await stopFocusSessionInternal(existingSession);
            } else {
                throw new Error("A focus session is already in progress.");
            }
        }

        const currentTab = await getCurrentTab();
        if (!currentTab) {
            throw new Error("No active browser tab found.");
        }

        const problem = parseLeetCodeProblemUrl(currentTab.url);
        if (!problem) {
            throw new Error("Open a supported LeetCode problem before starting a focus session.");
        }

        const currentWindow = await chrome.windows.get(currentTab.windowId);
        const originalWindowState = currentWindow.state || "normal";

        const now = Date.now();
        const durationMs = duration * 60 * 1000;
        const expiresAt = now + durationMs;

        const session = {
            active: true,
            status: "active",
            platform: problem.platform,
            problemSlug: problem.problemSlug,
            tabId: currentTab.id,
            windowId: currentTab.windowId,
            originalWindowState: originalWindowState,
            startedAt: now,
            durationMs: durationMs,
            expiresAt: expiresAt,
            remainingMs: null
        };

        let windowStateChanged = false;

        try {
            // Save authoritative session BEFORE enabling dependent features
            await saveSession(session);

            // Create expiry alarm (replace any stale alarm with the same name)
            await chrome.alarms.clear(FOCUS_ALARM_NAME);
            await chrome.alarms.create(FOCUS_ALARM_NAME, {
                when: expiresAt
            });

            // Activate dynamic DNR navigation lock
            await activateNavigationLock(session);

            // Enter fullscreen mode
            await chrome.windows.update(currentTab.windowId, {
                state: "fullscreen"
            });
            windowStateChanged = true;

            // Ensure floating timer appears immediately without requiring reload
            await ensureFloatingTimerInjected(currentTab.id);
            await notifySessionTab(session, toPublicSession(session));

            return session;
        } catch (error) {
            // Roll back all partial changes safely
            try {
                await chrome.alarms.clear(FOCUS_ALARM_NAME);
            } catch (cleanupError) {
                console.error("Failed to clear alarm during rollback:", cleanupError);
            }

            try {
                await deactivateNavigationLock();
            } catch (cleanupError) {
                console.error("Failed to remove DNR rules during rollback:", cleanupError);
            }

            if (windowStateChanged) {
                await safelyRestoreWindowState(currentTab.windowId, originalWindowState);
            }

            try {
                await clearSession();
            } catch (cleanupError) {
                console.error("Failed to clear session during rollback:", cleanupError);
            }

            await notifySessionTab(session, null);
            throw error;
        }
    });
}

// ------------------------------------------
// 4. PAUSE FOCUS SESSION
// ------------------------------------------

async function pauseFocusSession() {
    return runSerialized(async () => {
        const session = await getSession();
        if (!session || !isStoredSessionValid(session)) {
            throw new Error("No active focus session found.");
        }

        if (session.status === "paused") {
            return session;
        }

        const remainingMs = Math.max(0, session.expiresAt - Date.now());
        if (remainingMs <= 0) {
            await stopFocusSessionInternal(session);
            throw new Error("Focus session has already expired and was stopped.");
        }

        const pausedSession = {
            ...session,
            status: "paused",
            expiresAt: null,
            remainingMs: remainingMs
        };

        await saveSession(pausedSession);
        await chrome.alarms.clear(FOCUS_ALARM_NAME);
        await deactivateNavigationLock();
        await notifySessionTab(pausedSession, toPublicSession(pausedSession));

        return pausedSession;
    });
}

// ------------------------------------------
// 5. RESUME FOCUS SESSION
// ------------------------------------------

async function resumeFocusSession() {
    return runSerialized(async () => {
        const session = await getSession();
        if (!session || !isStoredSessionValid(session)) {
            throw new Error("No paused focus session found.");
        }

        if (session.status === "active") {
            return session;
        }

        const remainingMs = Number(session.remainingMs);
        if (!Number.isFinite(remainingMs) || remainingMs <= 0) {
            await stopFocusSessionInternal(session);
            throw new Error("No remaining time left. Focus session ended.");
        }

        const expiresAt = Date.now() + remainingMs;
        const resumedSession = {
            ...session,
            status: "active",
            expiresAt: expiresAt,
            remainingMs: null
        };

        try {
            await saveSession(resumedSession);
            await chrome.alarms.clear(FOCUS_ALARM_NAME);
            await chrome.alarms.create(FOCUS_ALARM_NAME, {
                when: expiresAt
            });
            await activateNavigationLock(resumedSession);
            await ensureFloatingTimerInjected(resumedSession.tabId);
            await notifySessionTab(resumedSession, toPublicSession(resumedSession));
            return resumedSession;
        } catch (error) {
            // Roll back to paused state safely if resume fails
            try {
                await chrome.alarms.clear(FOCUS_ALARM_NAME);
                await deactivateNavigationLock();
                await saveSession(session);
                await notifySessionTab(session, toPublicSession(session));
            } catch (cleanupError) {
                console.error("Failed to restore paused state:", cleanupError);
            }
            throw error;
        }
    });
}

// ------------------------------------------
// 6. STOP FOCUS SESSION
// ------------------------------------------

async function stopFocusSessionInternal(existingSession) {
    const session = existingSession !== undefined ? existingSession : await getSession();

    // Always clear alarm and DNR rules even if session object is missing or corrupted
    const cleanupErrors = [];

    try {
        await chrome.alarms.clear(FOCUS_ALARM_NAME);
    } catch (error) {
        cleanupErrors.push(error);
        console.error("Could not clear expiry alarm:", error);
    }

    try {
        await deactivateNavigationLock();
    } catch (error) {
        cleanupErrors.push(error);
        console.error("Could not remove DNR rules:", error);
    }

    if (session && typeof session.windowId === "number") {
        await safelyRestoreWindowState(session.windowId, session.originalWindowState);
    }

    try {
        await clearSession();
    } catch (error) {
        cleanupErrors.push(error);
        console.error("Could not clear saved session:", error);
    }

    await notifySessionTab(session, null);

    if (cleanupErrors.length > 0) {
        throw cleanupErrors[0];
    }

    return Boolean(session);
}

async function stopFocusSession() {
    return runSerialized(async () => stopFocusSessionInternal());
}

// ------------------------------------------
// 7. ALARM EXPIRY HANDLER
// ------------------------------------------

async function handleSessionAlarm(alarm) {
    if (!alarm || alarm.name !== FOCUS_ALARM_NAME) {
        return;
    }

    return runSerialized(async () => {
        const session = await getSession();

        if (!session || session.active !== true || session.status !== "active") {
            await chrome.alarms.clear(FOCUS_ALARM_NAME);
            return;
        }

        if (!Number.isFinite(session.expiresAt) || Date.now() >= session.expiresAt) {
            await stopFocusSessionInternal(session);
        } else {
            // Alarm fired early; reschedule for the authoritative expiry timestamp
            await chrome.alarms.create(FOCUS_ALARM_NAME, {
                when: session.expiresAt
            });
        }
    });
}

// ------------------------------------------
// 8. IDEMPOTENT SERVICE WORKER RECOVERY
// ------------------------------------------

async function recoverSessionState() {
    return runSerialized(async () => {
        await ensureTrustedStorageAccess();

        const session = await getSession();

        if (!session) {
            // Ensure no orphaned rules or alarms linger
            await chrome.alarms.clear(FOCUS_ALARM_NAME);
            await deactivateNavigationLock();
            return;
        }

        if (!isStoredSessionValid(session)) {
            await stopFocusSessionInternal(session);
            return;
        }

        if (session.status === "paused") {
            await chrome.alarms.clear(FOCUS_ALARM_NAME);
            await deactivateNavigationLock();
            await notifySessionTab(session, toPublicSession(session));
            return;
        }

        // Active session: either expired or still running
        if (Date.now() >= session.expiresAt) {
            await stopFocusSessionInternal(session);
            return;
        }

        // Still active: idempotently ensure alarm and dynamic DNR rules exist
        await chrome.alarms.create(FOCUS_ALARM_NAME, {
            when: session.expiresAt
        });
        await activateNavigationLock(session);
        await notifySessionTab(session, toPublicSession(session));
    });
}
