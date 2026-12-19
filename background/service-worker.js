importScripts("../scripts/storage.js");
importScripts("../scripts/security.js");
importScripts("../scripts/focus.js");

// ==========================================
// 1. STARTUP & LIFECYCLE RECOVERY
// ==========================================

function triggerRecovery() {
    recoverSessionState().catch((error) => {
        console.error("Session recovery failed:", error);
    });
}

// Enforce trusted storage access and reconcile state whenever the worker wakes up
ensureTrustedStorageAccess().catch((error) => {
    console.error("Could not set storage access level:", error);
});
triggerRecovery();

chrome.runtime.onInstalled.addListener(() => {
    triggerRecovery();
});

chrome.runtime.onStartup.addListener(() => {
    triggerRecovery();
});

// ==========================================
// 2. ALARM EXPIRY LISTENER
// ==========================================

chrome.alarms.onAlarm.addListener((alarm) => {
    handleSessionAlarm(alarm).catch((error) => {
        console.error("Focus expiry handling failed:", error);
    });
});

// ==========================================
// 3. HELPER: READ FRESH SESSION
// ==========================================

async function getFreshSession() {
    let session = await getSession();
    if (
        session &&
        session.active === true &&
        session.status === "active" &&
        (!Number.isFinite(session.expiresAt) || Date.now() >= session.expiresAt)
    ) {
        await recoverSessionState();
        session = await getSession();
    }
    return session;
}

// ==========================================
// 4. MESSAGE ROUTER WITH SENDER VALIDATION
// ==========================================

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || typeof message.action !== "string") {
        sendResponse({ success: false, error: "Invalid message format." });
        return false;
    }

    const action = message.action;

    // --------------------------------------
    // CONTENT-SCRIPT SAFE MESSAGES
    // --------------------------------------

    if (action === "GET_PUBLIC_SESSION") {
        if (!isLeetCodeProblemSender(sender) && !isTrustedExtensionSender(sender)) {
            sendResponse({ success: false, error: "Unauthorized sender." });
            return false;
        }

        getFreshSession()
            .then((session) => {
                sendResponse({
                    success: true,
                    session: toPublicSession(session)
                });
            })
            .catch((error) => {
                sendResponse({ success: false, error: error.message });
            });
        return true;
    }

    if (action === "GET_TIMER_POSITION") {
        if (!isLeetCodeProblemSender(sender) && !isTrustedExtensionSender(sender)) {
            sendResponse({ success: false, error: "Unauthorized sender." });
            return false;
        }

        getTimerPosition()
            .then((position) => {
                sendResponse({
                    success: true,
                    position: sanitizeTimerPosition(position)
                });
            })
            .catch((error) => {
                sendResponse({ success: false, error: error.message });
            });
        return true;
    }

    if (action === "SAVE_TIMER_POSITION") {
        if (!isLeetCodeProblemSender(sender)) {
            sendResponse({ success: false, error: "Unauthorized sender." });
            return false;
        }

        const sanitized = sanitizeTimerPosition(message.position);
        if (!sanitized) {
            sendResponse({ success: false, error: "Invalid timer position." });
            return false;
        }

        saveTimerPosition(sanitized)
            .then(() => {
                sendResponse({ success: true, position: sanitized });
            })
            .catch((error) => {
                sendResponse({ success: false, error: error.message });
            });
        return true;
    }

    // --------------------------------------
    // TRUSTED EXTENSION-ONLY MESSAGES
    // --------------------------------------

    if (!isTrustedExtensionSender(sender)) {
        sendResponse({ success: false, error: "Unauthorized sender." });
        return false;
    }

    if (action === "GET_MASTER_KEY_STATUS") {
        hasMasterKey()
            .then((configured) => {
                sendResponse({ success: true, configured: configured });
            })
            .catch((error) => {
                sendResponse({ success: false, error: error.message });
            });
        return true;
    }

    if (action === "SETUP_MASTER_KEY") {
        setupMasterKey(message.passphrase)
            .then(() => {
                sendResponse({ success: true, configured: true });
            })
            .catch((error) => {
                sendResponse({ success: false, error: error.message });
            });
        return true;
    }

    if (action === "GET_CURRENT_PROBLEM") {
        getCurrentProblem()
            .then((problem) => {
                sendResponse({ success: true, problem: problem });
            })
            .catch((error) => {
                sendResponse({ success: false, error: error.message });
            });
        return true;
    }

    if (action === "GET_SESSION") {
        Promise.all([getFreshSession(), hasMasterKey(), getCurrentProblem()])
            .then(([session, masterKeyConfigured, currentProblem]) => {
                sendResponse({
                    success: true,
                    session: session,
                    masterKeyConfigured: masterKeyConfigured,
                    currentProblem: currentProblem
                });
            })
            .catch((error) => {
                sendResponse({ success: false, error: error.message });
            });
        return true;
    }

    if (action === "START_FOCUS") {
        startFocusSession(message.duration)
            .then((session) => {
                sendResponse({ success: true, session: session });
            })
            .catch((error) => {
                sendResponse({ success: false, error: error.message });
            });
        return true;
    }

    // --------------------------------------
    // MASTER-KEY PROTECTED ACTIONS
    // Each call verifies the passphrase and authorizes
    // ONLY the single requested action.
    // --------------------------------------

    if (action === "PAUSE_FOCUS") {
        verifyMasterKey(message.passphrase)
            .then(async (isValid) => {
                if (!isValid) {
                    sendResponse({
                        success: false,
                        error: "Incorrect master key. Session remains active."
                    });
                    return;
                }
                const session = await pauseFocusSession();
                sendResponse({ success: true, session: session });
            })
            .catch((error) => {
                sendResponse({ success: false, error: error.message });
            });
        return true;
    }

    if (action === "RESUME_FOCUS") {
        verifyMasterKey(message.passphrase)
            .then(async (isValid) => {
                if (!isValid) {
                    sendResponse({
                        success: false,
                        error: "Incorrect master key. Session remains paused."
                    });
                    return;
                }
                const session = await resumeFocusSession();
                sendResponse({ success: true, session: session });
            })
            .catch((error) => {
                sendResponse({ success: false, error: error.message });
            });
        return true;
    }

    if (action === "STOP_FOCUS") {
        verifyMasterKey(message.passphrase)
            .then(async (isValid) => {
                if (!isValid) {
                    sendResponse({
                        success: false,
                        error: "Incorrect master key. Session was not stopped."
                    });
                    return;
                }
                await stopFocusSession();
                sendResponse({ success: true });
            })
            .catch((error) => {
                sendResponse({ success: false, error: error.message });
            });
        return true;
    }

    sendResponse({ success: false, error: "Unknown action." });
    return false;
});
