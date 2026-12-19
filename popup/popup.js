
// ==========================================
// 1. GET HTML ELEMENTS
// ==========================================

const startButton = document.getElementById("start-btn");
const stopButton = document.getElementById("stop-btn");

const statusText = document.getElementById("status");
const problemInfo = document.querySelector("#problem-info p");

const durationSelect = document.getElementById("duration");

const countdownSection = document.getElementById("countdown-section");
const countdownText = document.getElementById("countdown");
const timerProgress = document.getElementById("timer-progress");


// ==========================================
// 2. TIMER VARIABLES
// ==========================================

let countdownInterval = null;


// ==========================================
// 3. UPDATE POPUP UI
// ==========================================

function updatePopup(session) {

    if (session && session.active) {

        statusText.textContent =
            session.status === "paused"
                ? "Focus session is paused."
                : "Focus session is active!";

        problemInfo.textContent =
            `Current problem: ${session.problemSlug}`;

        countdownSection.style.display = "block";

        if (session.status === "active") {

            startCountdown(session);

        } else {

            stopCountdown();

            displayTime(session.remainingMs || 0);

        }

    } else {

        statusText.textContent = "No active focus session";

        problemInfo.textContent = "Current problem: Not detected";

        countdownSection.style.display = "none";

        stopCountdown();
    }
}


// ==========================================
// 4. HANDLE COMMUNICATION ERRORS
// ==========================================

function handleError() {

    if (chrome.runtime.lastError) {

        statusText.textContent = "Something went wrong!";

        console.error(chrome.runtime.lastError.message);

        return true;
    }

    return false;
}


// ==========================================
// 5. DISPLAY REMAINING TIME
// ==========================================

function displayTime(remainingMs) {

    const totalSeconds = Math.max(
        0,
        Math.ceil(remainingMs / 1000)
    );

    const minutes = Math.floor(totalSeconds / 60);

    const seconds = totalSeconds % 60;

    countdownText.textContent =
        `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}


// ==========================================
// 6. STOP COUNTDOWN
// ==========================================

function stopCountdown() {

    if (countdownInterval !== null) {

        clearInterval(countdownInterval);

        countdownInterval = null;
    }
}


// ==========================================
// 7. START COUNTDOWN
// ==========================================

function startCountdown(session) {

    // Remove any previous countdown interval
    stopCountdown();

    // Calculate and display remaining time
    function updateCountdown() {

        const remainingMs = session.expiresAt - Date.now();

        displayTime(remainingMs);

        // Calculate progress percentage
        const elapsedMs = session.durationMs - remainingMs;

        const progress = Math.min(
            100,
            Math.max(0, (elapsedMs / session.durationMs) * 100)
        );

        timerProgress.style.width = `${progress}%`;

        // Stop local countdown when time reaches zero
        if (remainingMs <= 0) {

            stopCountdown();

            countdownText.textContent = "00:00";

            statusText.textContent = "Focus session ending...";

        }
    }

    // Display immediately
    updateCountdown();

    // Update every second
    countdownInterval = setInterval(updateCountdown, 1000);
}


// ==========================================
// 8. START FOCUS SESSION
// ==========================================

startButton.addEventListener("click", () => {

    startButton.disabled = true;

    // Read selected duration
    const duration = Number(durationSelect.value);

    chrome.runtime.sendMessage(

        {
            action: "START_FOCUS",
            duration: duration
        },

        (response) => {

            startButton.disabled = false;

            if (handleError()) return;

            if (response && response.success && response.session) {

                updatePopup(response.session);

            } else {

                statusText.textContent =
                    "No supported coding problem detected.";

                problemInfo.textContent =
                    "Current problem: Not detected";
            }
        }
    );
});


// ==========================================
// 9. STOP FOCUS SESSION
// ==========================================

stopButton.addEventListener("click", () => {

    stopButton.disabled = true;

    chrome.runtime.sendMessage(

        { action: "STOP_FOCUS" },

        (response) => {

            stopButton.disabled = false;

            if (handleError()) return;

            if (response && response.success) {

                updatePopup(null);

            } else {

                statusText.textContent =
                    "Unable to stop focus session.";
            }
        }
    );
});


// ==========================================
// 10. RESTORE EXISTING SESSION
// ==========================================

chrome.runtime.sendMessage(

    { action: "GET_SESSION" },

    (response) => {

        if (handleError()) return;

        if (response && response.success) {

            updatePopup(response.session);

        } else {

            statusText.textContent =
                "Unable to retrieve session.";

            console.error("Could not retrieve saved session.");
        }
    }
);
