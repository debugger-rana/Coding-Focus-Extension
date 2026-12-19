
importScripts("../scripts/security.js");
importScripts("../scripts/storage.js");
importScripts("../scripts/focus.js");

console.log("Coding Focus service worker started");


// ==========================================
// 1. HANDLE FOCUS SESSION EXPIRY ALARM
// ==========================================

chrome.alarms.onAlarm.addListener(async (alarm) => {

    if (alarm.name === "focus-session-expiry") {

        console.log("Focus session alarm triggered.");

        try {

            // Retrieve the saved session
            const session = await getSession();

            // Check whether an active session exists
            if (!session || session.status !== "active") {
                return;
            }

            // Check whether the session has actually expired
            if (Date.now() >= session.expiresAt) {

                console.log("Focus session expired.");

                await stopFocusSession();

            } else {

                console.log("Session has not expired yet.");

                // Schedule another alarm for the remaining time
                await chrome.alarms.create("focus-session-expiry", {
                    when: session.expiresAt
                });

            }

        } catch (error) {

            console.error("Focus expiry handling failed:", error);

        }
    }

});


// ==========================================
// 2. HANDLE MESSAGES FROM POPUP
// ==========================================

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {


    // --------------------------------------
    // START FOCUS SESSION
    // --------------------------------------

    if (message.action === "START_FOCUS") {

        startFocusSession(message.duration)

            .then(async success => {

                const session = success ? await getSession() : null;

                sendResponse({
                    success: success,
                    session: session
                });

            })

            .catch(error => {

                sendResponse({
                    success: false,
                    error: error.message
                });

            });

        return true;
    }


    // --------------------------------------
    // STOP FOCUS SESSION
    // --------------------------------------

    if (message.action === "STOP_FOCUS") {

        stopFocusSession()

            .then(success => {

                sendResponse({
                    success: success
                });

            })

            .catch(error => {

                sendResponse({
                    success: false,
                    error: error.message
                });

            });

        return true;
    }


    // --------------------------------------
    // GET CURRENT SESSION
    // --------------------------------------

    if (message.action === "GET_SESSION") {

        getSession()

            .then(session => {

                sendResponse({
                    success: true,
                    session: session
                });

            })

            .catch(error => {

                sendResponse({
                    success: false,
                    error: error.message
                });

            });

        return true;
    }

});
