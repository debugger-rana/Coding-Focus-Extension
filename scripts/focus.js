
// ==========================================
// 1. GET PROBLEM DETAILS FROM URL
// ==========================================

function getProblemDetails(urlString) {

    let currentUrl;

    try {
        currentUrl = new URL(urlString);
    } catch (error) {
        return null;
    }

    const hostname = currentUrl.hostname;

    // Only support LeetCode for now
    if (
        hostname !== "leetcode.com" &&
        hostname !== "www.leetcode.com"
    ) {
        return null;
    }

    const parts = currentUrl.pathname.split("/").filter(Boolean);

    if (parts[0] !== "problems" || !parts[1]) {
        return null;
    }

    const problemSlug = parts[1];

    return {
        platform: "leetcode",
        problemSlug: problemSlug
    };
}


// ==========================================
// 2. GET CURRENT ACTIVE TAB
// ==========================================

async function getCurrentTab() {

    const currentWindow = await chrome.windows.getLastFocused();

    const tabs = await chrome.tabs.query({
        active: true,
        windowId: currentWindow.id
    });

    if (tabs.length === 0 || !tabs[0].url) {
        return null;
    }

    return tabs[0];
}


// ==========================================
// 3. GET CURRENT CODING PROBLEM
// ==========================================

async function getCurrentProblem() {

    const currentTab = await getCurrentTab();

    if (!currentTab) {
        return null;
    }

    return getProblemDetails(currentTab.url);
}


// ==========================================
// 4. START FOCUS SESSION
// ==========================================

async function startFocusSession(duration) {
    const durationMS=duration*60*1000;
    const expiresAt=Date.now()+durationMS;

    // Step 1: Get the active tab
    const currentTab = await getCurrentTab();

    if (!currentTab) {
        console.log("No active tab found.");
        return false;
    }

    // Step 2: Detect the current coding problem
    const problem = getProblemDetails(currentTab.url);

    if (!problem) {
        console.log("No supported coding problem detected.");
        return false;
    }

    // Step 3: Get the original browser window state
    const currentWindow = await chrome.windows.get(currentTab.windowId);

    const originalWindowState = currentWindow.state;

    // Step 4: Create the focus session
    const session = {
        active: true,
        status: "active",

        platform: problem.platform,
        problemSlug: problem.problemSlug,

        tabId: currentTab.id,
        windowId: currentTab.windowId,

        originalWindowState: originalWindowState,

        startedAt: Date.now(),

        durationMs: durationMs,
        expiresAt: expiresAt,

        remainingMs: null
    };

    try {

        // Step 5: Save the session
        await saveSession(session);

        await chrome.alarms.create("focus-session-expiry", {
            when: expiresAt
        });

        // Step 6: Activate navigation restrictions
        await activateNavigationLock(session);

        // Step 7: Enter fullscreen mode
        await chrome.windows.update(currentTab.windowId, {
            state: "fullscreen"
        });

        console.log("Focus session started:", session);

        return true;

    } catch (error) {

        console.error("Could not start focus session:", error);

        // Remove navigation restrictions if something fails
        try {
            await deactivateNavigationLock();
        } catch (cleanupError) {
            console.error(
                "Could not remove navigation rules:",
                cleanupError
            );
        }

        // Clear the saved session
        await clearSession();

        throw error;
    }
}


// ==========================================
// 5. STOP FOCUS SESSION
// ==========================================

async function stopFocusSession() {

    // Step 1: Retrieve the saved session
    const session = await getSession();

    await chrome.alarms.clear("focus-session-expiry");

    if (!session) {
        return false;
    }

    // Step 2: Remove navigation restrictions
    await deactivateNavigationLock();

    // Step 3: Restore the original browser window state
    await chrome.windows.update(session.windowId, {
        state: session.originalWindowState
    });

    // Step 4: Clear the saved session
    await clearSession();

    console.log("Focus session stopped.");

    return true;
}
