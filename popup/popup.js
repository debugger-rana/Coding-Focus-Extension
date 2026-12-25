// ==========================================
// 1. HTML ELEMENTS
// ==========================================

const feedbackBanner = document.getElementById("feedback-banner");
const statsToggleBtn = document.getElementById("stats-toggle-btn");
const statsSection = document.getElementById("stats-section");
const statsStreakBadge = document.getElementById("stats-streak-badge");
const statToday = document.getElementById("stat-today");
const statWeek = document.getElementById("stat-week");
const statTotal = document.getElementById("stat-total");
const statCompleted = document.getElementById("stat-completed");
const statInterrupted = document.getElementById("stat-interrupted");
const statBestStreak = document.getElementById("stat-best-streak");
const recentList = document.getElementById("recent-list");
const clearStatsBtn = document.getElementById("clear-stats-btn");
const clearStatsConfirmBtn = document.getElementById("clear-stats-confirm-btn");
const clearStatsCancelBtn = document.getElementById("clear-stats-cancel-btn");
const toggleChangeKeyBtn = document.getElementById("toggle-change-key-btn");
const changeKeyForm = document.getElementById("change-key-form");
const currentKeyInput = document.getElementById("current-key-input");
const newKeyInput = document.getElementById("new-key-input");
const newKeyConfirmInput = document.getElementById("new-key-confirm-input");
const changeKeySubmitBtn = document.getElementById("change-key-submit-btn");
const changeKeyCancelBtn = document.getElementById("change-key-cancel-btn");

const setupSection = document.getElementById("setup-section");
const setupForm = document.getElementById("setup-form");
const setupKeyInput = document.getElementById("setup-key");
const setupKeyConfirmInput = document.getElementById("setup-key-confirm");
const setupSubmitBtn = document.getElementById("setup-submit-btn");

const mainSection = document.getElementById("main-section");
const statusIndicator = document.getElementById("status-indicator");
const statusText = document.getElementById("status");
const problemText = document.getElementById("problem-text");

const countdownSection = document.getElementById("countdown-section");
const timerLabel = document.getElementById("timer-label");
const countdownText = document.getElementById("countdown");
const timerProgress = document.getElementById("timer-progress");
const timerCaption = document.getElementById("timer-caption");

const timerSelection = document.getElementById("timer-selection");
const durationSelect = document.getElementById("duration");
const customDurationGroup = document.getElementById("custom-duration-group");
const customDurationInput = document.getElementById("custom-duration-input");
const prefNotificationsInput = document.getElementById("pref-notifications");
const prefBreakReminderInput = document.getElementById("pref-break-reminder");

const authSection = document.getElementById("auth-section");
const authPrompt = document.getElementById("auth-prompt");
const authForm = document.getElementById("auth-form");
const authKeyInput = document.getElementById("auth-key");
const authConfirmBtn = document.getElementById("auth-confirm-btn");
const authCancelBtn = document.getElementById("auth-cancel-btn");

const startButton = document.getElementById("start-btn");
const pauseButton = document.getElementById("pause-btn");
const resumeButton = document.getElementById("resume-btn");
const stopButton = document.getElementById("stop-btn");

// ==========================================
// 2. STATE
// ==========================================

let countdownInterval = null;
let expiryPollTimeout = null;
let pendingProtectedAction = null; // "PAUSE_FOCUS" | "RESUME_FOCUS" | "STOP_FOCUS"
let currentDetectedProblem = null;
let masterKeyConfigured = false;
let showingStats = false;

// ==========================================
// 3. HELPERS
// ==========================================

function showFeedback(message, type = "error") {
    if (!message) {
        feedbackBanner.textContent = "";
        feedbackBanner.classList.add("hidden");
        feedbackBanner.classList.remove("success");
        return;
    }
    feedbackBanner.textContent = message;
    feedbackBanner.classList.remove("hidden");
    feedbackBanner.classList.toggle("success", type === "success");
}

function sendMessage(payload) {
    return new Promise((resolve) => {
        chrome.runtime.sendMessage(payload, (response) => {
            if (chrome.runtime.lastError) {
                resolve({
                    success: false,
                    error: chrome.runtime.lastError.message
                });
                return;
            }
            resolve(response || { success: false, error: "No response from extension." });
        });
    });
}

function displayTime(remainingMs) {
    const totalSeconds = Math.max(0, Math.ceil(remainingMs / 1000));
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    countdownText.textContent =
        `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function updateProgress(remainingMs, durationMs) {
    if (!Number.isFinite(durationMs) || durationMs <= 0) {
        timerProgress.style.width = "0%";
        return;
    }
    const elapsedMs = durationMs - remainingMs;
    const progress = Math.min(100, Math.max(0, (elapsedMs / durationMs) * 100));
    timerProgress.style.width = `${progress}%`;
}

function stopCountdown() {
    if (countdownInterval !== null) {
        clearInterval(countdownInterval);
        countdownInterval = null;
    }
    if (expiryPollTimeout !== null) {
        clearTimeout(expiryPollTimeout);
        expiryPollTimeout = null;
    }
}

function closeAuthPanel() {
    pendingProtectedAction = null;
    authKeyInput.value = "";
    authSection.classList.add("hidden");
}

function openAuthPanel(action) {
    showFeedback("");
    pendingProtectedAction = action;
    authKeyInput.value = "";

    const labels = {
        PAUSE_FOCUS: "Enter your master key to pause this session.",
        RESUME_FOCUS: "Enter your master key to resume this session.",
        STOP_FOCUS: "Enter your master key to stop this session."
    };

    authPrompt.textContent = labels[action] || "Enter your master key to continue.";
    authSection.classList.remove("hidden");
    authKeyInput.focus();
}

// ==========================================
// 4. UI RENDERING
// ==========================================

function renderCountdown(session) {
    stopCountdown();

    function tick() {
        const remainingMs = session.expiresAt - Date.now();
        displayTime(remainingMs);
        updateProgress(remainingMs, session.durationMs);

        if (remainingMs <= 0) {
            stopCountdown();
            countdownText.textContent = "00:00";
            statusText.textContent = "Focus session ending...";
            // Re-sync with the service worker once expiry alarm finishes
            expiryPollTimeout = setTimeout(() => {
                refreshState();
            }, 600);
        }
    }

    tick();
    countdownInterval = setInterval(tick, 1000);
}

function formatProblemLabel(problemOrSession) {
    if (!problemOrSession || !problemOrSession.problemSlug) {
        return "";
    }
    const platforms = globalThis.CodingFocusPlatforms;
    const platformName = platforms && typeof platforms.getPlatformDisplayName === "function"
        ? platforms.getPlatformDisplayName(problemOrSession.platform)
        : "";
    return platformName
        ? `${platformName}: ${problemOrSession.problemSlug}`
        : problemOrSession.problemSlug;
}

function updatePopup(session) {
    closeAuthPanel();

    if (showingStats) {
        setupSection.classList.add("hidden");
        mainSection.classList.add("hidden");
        statsSection.classList.remove("hidden");
        statsToggleBtn.textContent = "Back";
        statsToggleBtn.classList.add("active");
        stopCountdown();
        return;
    }

    statsSection.classList.add("hidden");
    statsToggleBtn.textContent = "Stats";
    statsToggleBtn.classList.remove("active");

    if (!masterKeyConfigured) {
        setupSection.classList.remove("hidden");
        mainSection.classList.add("hidden");
        stopCountdown();
        return;
    }

    setupSection.classList.add("hidden");
    mainSection.classList.remove("hidden");

    if (session && session.active) {
        timerSelection.classList.add("hidden");
        startButton.classList.add("hidden");
        countdownSection.classList.remove("hidden");
        stopButton.classList.remove("hidden");

        problemText.textContent = `Current problem: ${formatProblemLabel(session)}`;

        if (session.status === "paused") {
            statusIndicator.className = "status-indicator paused";
            statusText.textContent = "Focus session is paused";
            countdownSection.classList.add("paused");
            timerLabel.textContent = "PAUSED — TIME LEFT";

            if (session.pauseReason === "tab_closed") {
                timerCaption.textContent = "Auto-paused: problem tab was closed.";
            } else if (session.pauseReason === "window_closed") {
                timerCaption.textContent = "Auto-paused: browser window was closed.";
            } else {
                timerCaption.textContent = "Navigation restrictions are paused.";
            }

            pauseButton.classList.add("hidden");
            resumeButton.classList.remove("hidden");

            stopCountdown();
            const remainingMs = session.remainingMs || 0;
            displayTime(remainingMs);
            updateProgress(remainingMs, session.durationMs);
        } else {
            statusIndicator.className = "status-indicator active";
            statusText.textContent = "Focus session is active";
            countdownSection.classList.remove("paused");
            timerLabel.textContent = "TIME REMAINING";
            timerCaption.textContent = "Stay focused. Keep solving.";

            pauseButton.classList.remove("hidden");
            resumeButton.classList.add("hidden");

            renderCountdown(session);
        }
        return;
    }

    // Idle state (no active session)
    stopCountdown();
    statusIndicator.className = "status-indicator";
    statusText.textContent = "No active focus session";

    countdownSection.classList.add("hidden");
    countdownSection.classList.remove("paused");
    timerProgress.style.width = "0%";

    timerSelection.classList.remove("hidden");
    startButton.classList.remove("hidden");
    pauseButton.classList.add("hidden");
    resumeButton.classList.add("hidden");
    stopButton.classList.add("hidden");

    if (currentDetectedProblem && currentDetectedProblem.problemSlug) {
        problemText.textContent = `Detected problem: ${formatProblemLabel(currentDetectedProblem)}`;
        startButton.disabled = false;
    } else {
        problemText.textContent = "Open a LeetCode, GeeksforGeeks, or HackerRank problem to start.";
        startButton.disabled = true;
    }
}

async function refreshState() {
    const response = await sendMessage({ action: "GET_SESSION" });

    if (!response.success) {
        showFeedback(response.error || "Unable to retrieve session state.");
        return;
    }

    masterKeyConfigured = Boolean(response.masterKeyConfigured);
    currentDetectedProblem = response.currentProblem || null;

    if (response.preferences) {
        prefNotificationsInput.checked = Boolean(response.preferences.notificationsEnabled);
        prefBreakReminderInput.checked = Boolean(response.preferences.breakReminderEnabled);
    }

    updatePopup(response.session);
}

// ==========================================
// 5. EVENT HANDLERS
// ==========================================

setupForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    showFeedback("");

    const passphrase = setupKeyInput.value;
    const confirmPassphrase = setupKeyConfirmInput.value;

    // Clear inputs immediately regardless of outcome
    setupKeyInput.value = "";
    setupKeyConfirmInput.value = "";

    if (passphrase.length < 12) {
        showFeedback("Master key must be at least 12 characters long.");
        return;
    }

    if (passphrase !== confirmPassphrase) {
        showFeedback("Master keys do not match. Please try again.");
        return;
    }

    setupSubmitBtn.disabled = true;
    const response = await sendMessage({
        action: "SETUP_MASTER_KEY",
        passphrase: passphrase
    });
    setupSubmitBtn.disabled = false;

    if (!response.success) {
        showFeedback(response.error || "Could not save master key.");
        return;
    }

    showFeedback("Master key saved. You are ready to focus.", "success");
    await refreshState();
});

durationSelect.addEventListener("change", () => {
    const isCustom = durationSelect.value === "custom";
    customDurationGroup.classList.toggle("hidden", !isCustom);
    if (isCustom) {
        customDurationInput.focus();
    }
});

async function saveNotificationPreferences() {
    const response = await sendMessage({
        action: "SAVE_PREFERENCES",
        preferences: {
            notificationsEnabled: prefNotificationsInput.checked,
            breakReminderEnabled: prefBreakReminderInput.checked
        }
    });
    if (!response.success) {
        showFeedback(response.error || "Could not save preferences.");
    }
}

prefNotificationsInput.addEventListener("change", saveNotificationPreferences);
prefBreakReminderInput.addEventListener("change", saveNotificationPreferences);

startButton.addEventListener("click", async () => {
    showFeedback("");

    let duration;
    if (durationSelect.value === "custom") {
        duration = Number(customDurationInput.value);
        if (!Number.isFinite(duration) || duration < 1 || duration > 1440) {
            showFeedback("Custom duration must be between 1 and 1440 minutes (24 hours).");
            customDurationInput.focus();
            return;
        }
    } else {
        duration = Number(durationSelect.value);
    }

    startButton.disabled = true;
    const response = await sendMessage({
        action: "START_FOCUS",
        duration: duration
    });

    if (!response.success) {
        startButton.disabled = !(currentDetectedProblem && currentDetectedProblem.problemSlug);
        showFeedback(response.error || "Could not start focus session.");
        return;
    }

    updatePopup(response.session);
});

pauseButton.addEventListener("click", () => openAuthPanel("PAUSE_FOCUS"));
resumeButton.addEventListener("click", () => openAuthPanel("RESUME_FOCUS"));
stopButton.addEventListener("click", () => openAuthPanel("STOP_FOCUS"));

authCancelBtn.addEventListener("click", () => {
    showFeedback("");
    closeAuthPanel();
});

authForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!pendingProtectedAction) {
        return;
    }

    showFeedback("");
    const action = pendingProtectedAction;
    const passphrase = authKeyInput.value;

    // Always clear the entered key immediately before awaiting response
    authKeyInput.value = "";

    authConfirmBtn.disabled = true;
    const response = await sendMessage({
        action: action,
        passphrase: passphrase
    });
    authConfirmBtn.disabled = false;

    if (!response.success) {
        showFeedback(response.error || "Incorrect master key.");
        authKeyInput.focus();
        return;
    }

    if (action === "STOP_FOCUS") {
        updatePopup(null);
        await refreshState();
        showFeedback("Focus session stopped.", "success");
        return;
    }

    updatePopup(response.session);
});

function formatFocusDuration(ms) {
    const totalMinutes = Math.floor(Math.max(0, Number(ms) || 0) / 60000);
    if (totalMinutes < 60) {
        return `${totalMinutes}m`;
    }
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    return minutes === 0 ? `${hours}h` : `${hours}h ${minutes}m`;
}

function resetChangeKeyForm() {
    currentKeyInput.value = "";
    newKeyInput.value = "";
    newKeyConfirmInput.value = "";
    changeKeyForm.classList.add("hidden");
    toggleChangeKeyBtn.classList.toggle("hidden", !masterKeyConfigured);
}

function resetClearStatsConfirm() {
    clearStatsBtn.classList.remove("hidden");
    clearStatsConfirmBtn.classList.add("hidden");
    clearStatsCancelBtn.classList.add("hidden");
}

function renderAnalytics(summary) {
    const data = summary || {};
    const streak = Number(data.currentStreakDays) || 0;
    statsStreakBadge.textContent = `${streak} day streak`;
    statToday.textContent = formatFocusDuration(data.todayFocusMs);
    statWeek.textContent = formatFocusDuration(data.weekFocusMs);
    statTotal.textContent = formatFocusDuration(data.totalFocusMs);
    statCompleted.textContent = String(Number(data.completedCount) || 0);
    statInterrupted.textContent = String(Number(data.interruptedCount) || 0);
    statBestStreak.textContent = `${Number(data.bestStreakDays) || 0}d`;

    recentList.replaceChildren();
    const recent = Array.isArray(data.recentSessions) ? data.recentSessions : [];
    if (recent.length === 0) {
        const empty = document.createElement("p");
        empty.className = "empty-stats";
        empty.textContent = "No recorded sessions yet.";
        recentList.appendChild(empty);
        clearStatsBtn.disabled = true;
        return;
    }

    clearStatsBtn.disabled = false;
    for (const item of recent) {
        const row = document.createElement("div");
        row.className = "recent-item";

        const main = document.createElement("div");
        main.className = "recent-main";

        const slug = document.createElement("span");
        slug.className = "recent-slug";
        slug.textContent = formatProblemLabel(item) || item.problemSlug || "Problem";

        const meta = document.createElement("span");
        meta.className = "recent-meta";
        const mins = Math.max(0, Math.round((Number(item.focusedMs) || 0) / 60000));
        meta.textContent = `${mins} min • ${item.localDateKey || ""}`;

        main.appendChild(slug);
        main.appendChild(meta);

        const badge = document.createElement("span");
        const isDone = item.outcome === "completed";
        badge.className = `recent-outcome ${isDone ? "completed" : "interrupted"}`;
        badge.textContent = isDone ? "Done" : "Stopped";

        row.appendChild(main);
        row.appendChild(badge);
        recentList.appendChild(row);
    }
}

async function loadAnalytics() {
    const response = await sendMessage({ action: "GET_ANALYTICS" });
    if (!response.success) {
        showFeedback(response.error || "Could not load focus stats.");
        return;
    }
    renderAnalytics(response.summary);
}

statsToggleBtn.addEventListener("click", async () => {
    showFeedback("");
    resetClearStatsConfirm();
    resetChangeKeyForm();
    showingStats = !showingStats;
    if (showingStats) {
        updatePopup(null);
        await loadAnalytics();
    } else {
        await refreshState();
    }
});

toggleChangeKeyBtn.addEventListener("click", () => {
    showFeedback("");
    toggleChangeKeyBtn.classList.add("hidden");
    changeKeyForm.classList.remove("hidden");
    currentKeyInput.focus();
});

changeKeyCancelBtn.addEventListener("click", () => {
    showFeedback("");
    resetChangeKeyForm();
});

changeKeyForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    showFeedback("");

    const currentPassphrase = currentKeyInput.value;
    const newPassphrase = newKeyInput.value;
    const confirmNewPassphrase = newKeyConfirmInput.value;

    // Clear all password fields immediately regardless of outcome
    currentKeyInput.value = "";
    newKeyInput.value = "";
    newKeyConfirmInput.value = "";

    if (newPassphrase.length < 12) {
        showFeedback("New master key must be at least 12 characters long.");
        return;
    }

    if (newPassphrase !== confirmNewPassphrase) {
        showFeedback("New master keys do not match. Please try again.");
        return;
    }

    changeKeySubmitBtn.disabled = true;
    const response = await sendMessage({
        action: "CHANGE_MASTER_KEY",
        currentPassphrase,
        newPassphrase
    });
    changeKeySubmitBtn.disabled = false;

    if (!response.success) {
        showFeedback(response.error || "Could not update master key.");
        return;
    }

    resetChangeKeyForm();
    showFeedback("Master key updated successfully.", "success");
});

clearStatsBtn.addEventListener("click", () => {
    clearStatsBtn.classList.add("hidden");
    clearStatsConfirmBtn.classList.remove("hidden");
    clearStatsCancelBtn.classList.remove("hidden");
});

clearStatsCancelBtn.addEventListener("click", () => {
    resetClearStatsConfirm();
});

clearStatsConfirmBtn.addEventListener("click", async () => {
    showFeedback("");
    clearStatsConfirmBtn.disabled = true;
    const response = await sendMessage({ action: "CLEAR_ANALYTICS" });
    clearStatsConfirmBtn.disabled = false;
    resetClearStatsConfirm();

    if (!response.success) {
        showFeedback(response.error || "Could not clear focus stats.");
        return;
    }
    renderAnalytics(response.summary);
    showFeedback("Local focus stats cleared.", "success");
});

// Keep popup in sync if session changes or expires while popup is open
if (chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName === "local" && changes.session) {
            refreshState();
        }
    });
}

// ==========================================
// 6. INITIAL LOAD
// ==========================================

refreshState();
