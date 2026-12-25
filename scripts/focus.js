// ==========================================
// FOCUS SESSION LIFECYCLE CONTROLLER
// ==========================================

const FOCUS_ALARM_NAME = "focus-session-expiry";
const BREAK_REMINDER_ALARM_NAME = "focus-break-reminder";
const BREAK_REMINDER_DELAY_MS = 5 * 60 * 1000;
const MIN_DURATION_MINUTES = 1;
const MAX_DURATION_MINUTES = 1440;
const FLOATING_TIMER_SCRIPTS = [
    "scripts/platforms.js",
    "content/floating-timer.js"
];

// Redirect loop protection for SPA / History API route enforcement
const REDIRECT_COOLDOWN_MS = 700;
const REDIRECT_WINDOW_MS = 10000;
const MAX_REDIRECTS_PER_WINDOW = 5;
const redirectHistoryByTab = new Map();

function resetRedirectGuard(tabId) {
    if (typeof tabId === "number") {
        redirectHistoryByTab.delete(tabId);
        return;
    }
    redirectHistoryByTab.clear();
}

function shouldAllowRedirect(tabId, now = Date.now()) {
    const previous = redirectHistoryByTab.get(tabId) || [];
    const recent = previous.filter((ts) => now - ts < REDIRECT_WINDOW_MS);

    if (recent.length > 0) {
        const lastTs = recent[recent.length - 1];
        if (now - lastTs < REDIRECT_COOLDOWN_MS) {
            redirectHistoryByTab.set(tabId, recent);
            return false;
        }
    }

    if (recent.length >= MAX_REDIRECTS_PER_WINDOW) {
        redirectHistoryByTab.set(tabId, recent);
        console.warn("Redirect loop guard triggered for tab:", tabId);
        return false;
    }

    recent.push(now);
    redirectHistoryByTab.set(tabId, recent);
    return true;
}

// Serialize session state transitions inside a single SW execution context
let transitionQueue = Promise.resolve();
let lastFinalizedSessionId = null;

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
        Number.isFinite(duration) &&
        duration >= MIN_DURATION_MINUTES &&
        duration <= MAX_DURATION_MINUTES;
}

async function safelyCreateNotification(id, options) {
    if (
        !chrome.notifications ||
        typeof chrome.notifications.create !== "function"
    ) {
        return;
    }
    try {
        await chrome.notifications.create(id, {
            type: "basic",
            iconUrl: "assets/icons/icon128.png",
            ...options
        });
    } catch {
        // Notifications may be disabled by OS/browser policy; ignore gracefully.
    }
}

async function handleSessionCompletedFeedback(session) {
    if (!session) {
        return;
    }
    let prefs;
    try {
        prefs = await getPreferences();
    } catch {
        prefs = DEFAULT_PREFERENCES;
    }

    const platformName = globalThis.CodingFocusPlatforms.getPlatformDisplayName(session.platform);
    const durationMin = Math.max(1, Math.round((session.durationMs || 0) / 60000));

    if (prefs.notificationsEnabled) {
        await safelyCreateNotification(`cf-complete-${session.sessionId || Date.now()}`, {
            title: "Focus session complete!",
            message: `Finished ${durationMin} min on ${platformName}: ${session.problemSlug}. Great work!`
        });
    }

    if (prefs.breakReminderEnabled) {
        try {
            await chrome.alarms.clear(BREAK_REMINDER_ALARM_NAME);
            await chrome.alarms.create(BREAK_REMINDER_ALARM_NAME, {
                when: Date.now() + BREAK_REMINDER_DELAY_MS
            });
        } catch {
            // Best-effort optional break reminder
        }
    }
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
        lockedUrl: getLockedProblemUrl(session),
        startedAt: session.startedAt,
        durationMs: session.durationMs,
        expiresAt: session.expiresAt,
        remainingMs: session.remainingMs,
        pauseReason: session.pauseReason || null
    };
}

function isStoredSessionValid(session) {
    if (!session || session.active !== true) {
        return false;
    }
    if (session.status !== "active" && session.status !== "paused") {
        return false;
    }
    if (
        !globalThis.CodingFocusPlatforms.getPlatformAdapter(session.platform) ||
        !isValidProblemSlug(session.problemSlug, session.platform)
    ) {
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
    return parseSupportedProblemUrl(currentTab.url);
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
            files: FLOATING_TIMER_SCRIPTS
        });
    } catch {
        // Tab may have been closed or navigated away; content_scripts handles future loads.
    }
}

async function findMatchingProblemTabs(session, options = {}) {
    if (!session || !session.active) {
        return [];
    }

    const { excludeTabId = null, excludeWindowId = null } = options;

    try {
        const tabs = await chrome.tabs.query({
            url: globalThis.CodingFocusPlatforms.getAllContentMatchPatterns()
        });

        return tabs.filter((tab) => {
            if (!tab || typeof tab.id !== "number" || !tab.url) {
                return false;
            }
            if (excludeTabId !== null && tab.id === excludeTabId) {
                return false;
            }
            if (excludeWindowId !== null && tab.windowId === excludeWindowId) {
                return false;
            }
            return isAllowedProblemUrl(tab.url, session);
        });
    } catch {
        return [];
    }
}

async function rebindSessionToTab(session, tab) {
    if (!tab || typeof tab.id !== "number") {
        return session;
    }

    const rebound = {
        ...session,
        tabId: tab.id,
        windowId: typeof tab.windowId === "number" ? tab.windowId : session.windowId
    };

    await saveSession(rebound);
    await ensureFloatingTimerInjected(rebound.tabId);
    return rebound;
}

async function notifySessionTab(session, publicSession, action = "SESSION_UPDATED") {
    const message = {
        action: action,
        session: publicSession
    };

    const targetTabIds = new Set();
    if (session && typeof session.tabId === "number") {
        targetTabIds.add(session.tabId);
    }

    try {
        const platformTabs = await chrome.tabs.query({
            url: globalThis.CodingFocusPlatforms.getAllContentMatchPatterns()
        });
        for (const tab of platformTabs) {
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
            throw new Error(
                `Please enter a valid duration between ${MIN_DURATION_MINUTES} and ${MAX_DURATION_MINUTES} minutes.`
            );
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

        const problem = parseSupportedProblemUrl(currentTab.url);
        if (!problem) {
            throw new Error("Open a supported LeetCode, GeeksforGeeks, or HackerRank problem before starting.");
        }

        const currentWindow = await chrome.windows.get(currentTab.windowId);
        const originalWindowState = currentWindow.state || "normal";

        const now = Date.now();
        const durationMs = Math.round(duration * 60 * 1000);
        const expiresAt = now + durationMs;

        const session = {
            schemaVersion: CURRENT_SESSION_SCHEMA_VERSION,
            sessionId: createSessionId(now),
            active: true,
            status: "active",
            platform: problem.platform,
            problemSlug: problem.problemSlug,
            lockedUrl: problem.lockedUrl,
            tabId: currentTab.id,
            windowId: currentTab.windowId,
            originalWindowState: originalWindowState,
            startedAt: now,
            durationMs: durationMs,
            expiresAt: expiresAt,
            remainingMs: null,
            accumulatedFocusMs: 0,
            activeSegmentStartedAt: now,
            pauseReason: null,
            completed: false
        };

        let windowStateChanged = false;

        try {
            // Save authoritative session BEFORE enabling dependent features
            await saveSession(session);

            // Clear any leftover break reminder when starting fresh focus
            await chrome.alarms.clear(BREAK_REMINDER_ALARM_NAME);

            // Create expiry alarm (replace any stale alarm with the same name)
            await chrome.alarms.clear(FOCUS_ALARM_NAME);
            await chrome.alarms.create(FOCUS_ALARM_NAME, {
                when: expiresAt
            });

            // Activate dynamic DNR navigation lock
            resetRedirectGuard();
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

async function pauseFocusSessionInternal(session, options = {}) {
    const reason = options.reason || "manual";

    if (!session || !isStoredSessionValid(session)) {
        throw new Error("No active focus session found.");
    }

    if (session.status === "paused") {
        return session;
    }

    const now = Date.now();
    const remainingMs = Math.max(0, session.expiresAt - now);
    if (remainingMs <= 0) {
        await stopFocusSessionInternal(session, { outcome: "completed" });
        throw new Error("Focus session has already expired and was stopped.");
    }

    const pausedSession = {
        ...session,
        status: "paused",
        expiresAt: null,
        remainingMs: remainingMs,
        accumulatedFocusMs: calculateFocusedMs(session, now),
        activeSegmentStartedAt: null,
        pauseReason: reason
    };

    await saveSession(pausedSession);
    resetRedirectGuard();
    await chrome.alarms.clear(FOCUS_ALARM_NAME);
    await deactivateNavigationLock();
    await notifySessionTab(pausedSession, toPublicSession(pausedSession));

    return pausedSession;
}

async function pauseFocusSession() {
    return runSerialized(async () => {
        const session = await getSession();
        return pauseFocusSessionInternal(session, { reason: "manual" });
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

        const resumeNow = Date.now();
        const expiresAt = resumeNow + remainingMs;
        const resumedSession = {
            ...session,
            status: "active",
            expiresAt: expiresAt,
            remainingMs: null,
            activeSegmentStartedAt: resumeNow,
            pauseReason: null
        };

        try {
            await saveSession(resumedSession);
            resetRedirectGuard();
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

async function stopFocusSessionInternal(existingSession, options = {}) {
    const outcome = options.outcome || "interrupted";
    const session = existingSession !== undefined ? existingSession : await getSession();

    // Prevent duplicate completion/cleanup runs for the same session ID
    if (
        session &&
        typeof session.sessionId === "string" &&
        lastFinalizedSessionId === session.sessionId &&
        existingSession === undefined
    ) {
        return false;
    }

    resetRedirectGuard();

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

    if (session && (outcome === "completed" || outcome === "interrupted")) {
        try {
            await recordSessionOutcome(session, outcome, Date.now());
        } catch (error) {
            console.error("Could not record session analytics:", error);
        }
    }

    try {
        await clearSession();
    } catch (error) {
        cleanupErrors.push(error);
        console.error("Could not clear saved session:", error);
    }

    if (session && typeof session.sessionId === "string") {
        lastFinalizedSessionId = session.sessionId;
    }

    if (session && outcome === "completed") {
        await handleSessionCompletedFeedback(session);
        await notifySessionTab(session, toPublicSession(session), "SESSION_COMPLETED");
    } else {
        await notifySessionTab(session, null);
    }

    if (cleanupErrors.length > 0) {
        throw cleanupErrors[0];
    }

    return Boolean(session) ? { stopped: true, outcome } : false;
}

async function stopFocusSession() {
    return runSerialized(async () => stopFocusSessionInternal(undefined, { outcome: "interrupted" }));
}

// ------------------------------------------
// 7. ALARM EXPIRY HANDLER
// ------------------------------------------

async function handleSessionAlarm(alarm) {
    if (!alarm) {
        return;
    }

    if (alarm.name === BREAK_REMINDER_ALARM_NAME) {
        let prefs;
        try {
            prefs = await getPreferences();
        } catch {
            prefs = DEFAULT_PREFERENCES;
        }
        if (prefs.breakReminderEnabled) {
            await safelyCreateNotification(`cf-break-${Date.now()}`, {
                title: "Break is over",
                message: "Ready to jump into your next coding problem?"
            });
        }
        return;
    }

    if (alarm.name !== FOCUS_ALARM_NAME) {
        return;
    }

    return runSerialized(async () => {
        const session = await getSession();

        if (!session || session.active !== true || session.status !== "active") {
            await chrome.alarms.clear(FOCUS_ALARM_NAME);
            return;
        }

        if (!Number.isFinite(session.expiresAt) || Date.now() >= session.expiresAt) {
            await stopFocusSessionInternal(session, { outcome: "completed" });
        } else {
            // Replace alarm cleanly for the authoritative expiry timestamp
            await chrome.alarms.clear(FOCUS_ALARM_NAME);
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

        const rawSession = await getSession();

        if (!rawSession) {
            // Ensure no orphaned rules or alarms linger
            resetRedirectGuard();
            await chrome.alarms.clear(FOCUS_ALARM_NAME);
            await deactivateNavigationLock();
            return;
        }

        // Upgrade older V1 sessions transparently without dropping valid data
        const { session: migratedSession, migrated } = migrateSessionSchema(rawSession);
        let session = migratedSession;

        if (!isStoredSessionValid(session)) {
            await stopFocusSessionInternal(session, { outcome: "corrupted" });
            return;
        }

        if (migrated) {
            await saveSession(session);
        }

        if (session.status === "paused") {
            resetRedirectGuard();
            await chrome.alarms.clear(FOCUS_ALARM_NAME);
            await deactivateNavigationLock();
            await notifySessionTab(session, toPublicSession(session));
            return;
        }

        // Active session: either expired or still running
        if (Date.now() >= session.expiresAt) {
            await stopFocusSessionInternal(session, { outcome: "completed" });
            return;
        }

        // Check if saved tabId still exists and matches (handles Chrome restarts)
        let savedTabValid = false;
        if (typeof session.tabId === "number") {
            try {
                const savedTab = await chrome.tabs.get(session.tabId);
                savedTabValid = Boolean(savedTab && isAllowedProblemUrl(savedTab.url, session));
            } catch {
                savedTabValid = false;
            }
        }

        if (!savedTabValid) {
            const matchingTabs = await findMatchingProblemTabs(session);
            if (matchingTabs.length > 0) {
                session = await rebindSessionToTab(session, matchingTabs[0]);
            }
        } else {
            await ensureFloatingTimerInjected(session.tabId);
        }

        // Still active: idempotently ensure single alarm and dynamic DNR rules exist
        resetRedirectGuard();
        await chrome.alarms.clear(FOCUS_ALARM_NAME);
        await chrome.alarms.create(FOCUS_ALARM_NAME, {
            when: session.expiresAt
        });
        await activateNavigationLock(session);
        await notifySessionTab(session, toPublicSession(session));
    });
}

// ------------------------------------------
// 8B. TAB & WINDOW CLOSURE HANDLERS
// ------------------------------------------

/**
 * When the locked problem tab closes during an active session:
 * - If another open tab still shows the same locked problem, rebind cleanly.
 * - Otherwise, auto-pause the session so the user is never stuck with
 *   active DNR rules and does not lose their remaining time.
 */
async function handleTabRemoved(tabId, removeInfo = {}) {
    if (typeof tabId !== "number") {
        return { action: "ignored" };
    }

    return runSerialized(async () => {
        const session = await getSession();
        if (!session || session.active !== true || session.status !== "active") {
            return { action: "ignored" };
        }

        if (session.tabId !== tabId) {
            return { action: "ignored" };
        }

        const remainingMatching = await findMatchingProblemTabs(session, {
            excludeTabId: tabId
        });

        if (remainingMatching.length > 0) {
            await rebindSessionToTab(session, remainingMatching[0]);
            return { action: "rebound", tabId: remainingMatching[0].id };
        }

        const reason = removeInfo && removeInfo.isWindowClosing ? "window_closed" : "tab_closed";
        await pauseFocusSessionInternal(session, { reason });
        return { action: "paused", reason };
    });
}

/**
 * When the browser window hosting the active session closes:
 * - Rebind if another window still has a tab on the locked problem.
 * - Otherwise, auto-pause cleanly with reason "window_closed".
 */
async function handleWindowRemoved(windowId) {
    if (typeof windowId !== "number") {
        return { action: "ignored" };
    }

    return runSerialized(async () => {
        const session = await getSession();
        if (!session || session.active !== true || session.status !== "active") {
            return { action: "ignored" };
        }

        if (session.windowId !== windowId) {
            return { action: "ignored" };
        }

        const remainingMatching = await findMatchingProblemTabs(session, {
            excludeWindowId: windowId
        });

        if (remainingMatching.length > 0) {
            await rebindSessionToTab(session, remainingMatching[0]);
            return { action: "rebound", tabId: remainingMatching[0].id };
        }

        await pauseFocusSessionInternal(session, { reason: "window_closed" });
        return { action: "paused", reason: "window_closed" };
    });
}

// ------------------------------------------
// 9. SPA / HISTORY API / BACK-FORWARD LOCK
// ------------------------------------------

/**
 * Enforce problem-level locking for client-side SPA transitions,
 * History API pushState/replaceState, hash changes, and back/forward navigation.
 *
 * Only main-frame (frameId === 0) web URLs are inspected. Allowed subpages
 * of the active problem pass through untouched. Unauthorized transitions are
 * reverted safely to the locked problem URL with loop protection.
 */
async function handleActiveNavigation(details) {
    if (!details || typeof details.tabId !== "number" || details.tabId < 0) {
        return { redirected: false };
    }
    if (details.frameId !== undefined && details.frameId !== 0) {
        return { redirected: false };
    }

    return runSerialized(async () => {
        let currentUrl = details.url;

        // Never trust a content-script reported URL blindly; read real tab URL
        if (details.source === "content_script") {
            try {
                const tab = await chrome.tabs.get(details.tabId);
                currentUrl = tab && tab.url ? tab.url : "";
            } catch {
                return { redirected: false };
            }
        }

        if (!isWebUrl(currentUrl)) {
            return { redirected: false };
        }

        const session = await getSession();
        if (!session || session.active !== true || session.status !== "active") {
            return { redirected: false };
        }

        if (!Number.isFinite(session.expiresAt) || Date.now() >= session.expiresAt) {
            await stopFocusSessionInternal(session);
            return { redirected: false };
        }

        if (isAllowedProblemUrl(currentUrl, session)) {
            return { redirected: false };
        }

        const targetUrl = getLockedProblemUrl(session);
        if (!targetUrl || !isAllowedProblemUrl(targetUrl, session)) {
            return { redirected: false };
        }

        if (!shouldAllowRedirect(details.tabId)) {
            try {
                await chrome.tabs.sendMessage(details.tabId, {
                    action: "NAVIGATION_BLOCKED",
                    problemSlug: session.problemSlug,
                    cooldown: true
                });
            } catch {
                // Ignore if tab cannot receive messages
            }
            return { redirected: false, cooldown: true };
        }

        try {
            await chrome.tabs.sendMessage(details.tabId, {
                action: "NAVIGATION_BLOCKED",
                problemSlug: session.problemSlug,
                cooldown: false
            });
        } catch {
            // Content script may not be ready on this page
        }

        try {
            await chrome.tabs.update(details.tabId, { url: targetUrl });
            return { redirected: true, targetUrl: targetUrl };
        } catch {
            // Tab may have closed mid-transition
            return { redirected: false };
        }
    });
}
