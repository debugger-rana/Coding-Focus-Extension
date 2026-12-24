const headingEl = document.getElementById("heading");
const messageEl = document.getElementById("message");
const problemBoxEl = document.getElementById("problem-box");
const problemSlugEl = document.getElementById("problem-slug");
const timerBoxEl = document.getElementById("timer-box");
const countdownEl = document.getElementById("countdown");
const returnLinkEl = document.getElementById("return-link");

const PROBLEM_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
let tickInterval = null;

function formatTime(remainingMs) {
    const totalSeconds = Math.max(0, Math.ceil(remainingMs / 1000));
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function stopTicker() {
    if (tickInterval !== null) {
        clearInterval(tickInterval);
        tickInterval = null;
    }
}

function getSafeProblemUrl(slug) {
    if (typeof slug !== "string" || !PROBLEM_SLUG_PATTERN.test(slug)) {
        return "https://leetcode.com/";
    }
    return `https://leetcode.com/problems/${slug}/`;
}

function renderSession(session) {
    stopTicker();

    if (!session || session.active !== true) {
        headingEl.textContent = "Focus session has ended";
        messageEl.textContent = "Navigation restrictions are now turned off. Great work!";
        problemBoxEl.classList.add("hidden");
        timerBoxEl.classList.add("hidden");
        returnLinkEl.href = "https://leetcode.com/";
        returnLinkEl.textContent = "Back to LeetCode";
        return;
    }

    const safeUrl = getSafeProblemUrl(session.problemSlug);
    problemSlugEl.textContent = session.problemSlug;
    problemBoxEl.classList.remove("hidden");
    returnLinkEl.href = safeUrl;
    returnLinkEl.textContent = "Return to Problem";

    if (session.status === "paused") {
        headingEl.textContent = "Focus session is paused";
        messageEl.textContent = "Navigation restrictions are paused. You can continue browsing or resume your session.";
        timerBoxEl.classList.remove("hidden");
        countdownEl.textContent = formatTime(session.remainingMs || 0);
        return;
    }

    headingEl.textContent = "Stay focused on your problem";
    messageEl.textContent = "This page is blocked while your focus session is active. Head back and keep solving!";
    timerBoxEl.classList.remove("hidden");

    const tick = () => {
        const remainingMs = session.expiresAt - Date.now();
        countdownEl.textContent = formatTime(remainingMs);
        if (remainingMs <= 0) {
            stopTicker();
            loadSession();
        }
    };

    tick();
    tickInterval = setInterval(tick, 1000);
}

function loadSession() {
    chrome.runtime.sendMessage({ action: "GET_PUBLIC_SESSION" }, (response) => {
        if (chrome.runtime.lastError || !response || !response.success) {
            renderSession(null);
            return;
        }
        renderSession(response.session);
    });
}

loadSession();
