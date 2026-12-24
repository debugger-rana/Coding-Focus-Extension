(() => {
    // Prevent duplicate injection, intervals, and event listeners
    if (window.__CODING_FOCUS_TIMER_INITIALIZED__) {
        return;
    }
    window.__CODING_FOCUS_TIMER_INITIALIZED__ = true;

    const HOST_ID = "coding-focus-floating-timer-host";
    const VIEWPORT_MARGIN = 8;
    const DEFAULT_RIGHT_OFFSET = 20;
    const DEFAULT_TOP_OFFSET = 76;

    let currentSession = null;
    let savedPosition = null;
    let tickInterval = null;
    let expiryCheckInFlight = false;
    let lastReportedDisallowedUrl = null;
    let noticeTimeout = null;

    let hostEl = null;
    let widgetEl = null;
    let timeEl = null;
    let statusDotEl = null;
    let noticeEl = null;

    let dragState = null;

    // ------------------------------------------
    // 1. HELPERS
    // ------------------------------------------

    function getCurrentSlugFromLocation() {
        const host = window.location.hostname.toLowerCase();
        if (host !== "leetcode.com" && host !== "www.leetcode.com") {
            return null;
        }
        const parts = window.location.pathname.split("/").filter(Boolean);
        if (parts.length < 2 || parts[0].toLowerCase() !== "problems") {
            return null;
        }
        return parts[1].toLowerCase();
    }

    function isMatchingProblemPage(session) {
        if (!session || session.active !== true || session.platform !== "leetcode") {
            return false;
        }
        const currentSlug = getCurrentSlugFromLocation();
        return currentSlug !== null && currentSlug === session.problemSlug;
    }

    function formatTime(remainingMs) {
        const totalSeconds = Math.max(0, Math.ceil(remainingMs / 1000));
        const minutes = Math.floor(totalSeconds / 60);
        const seconds = totalSeconds % 60;
        return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
    }

    function clampPosition(x, y) {
        const width = widgetEl ? widgetEl.offsetWidth || 112 : 112;
        const height = widgetEl ? widgetEl.offsetHeight || 50 : 50;

        const maxX = Math.max(VIEWPORT_MARGIN, window.innerWidth - width - VIEWPORT_MARGIN);
        const maxY = Math.max(VIEWPORT_MARGIN, window.innerHeight - height - VIEWPORT_MARGIN);

        return {
            x: Math.min(maxX, Math.max(VIEWPORT_MARGIN, Math.round(x))),
            y: Math.min(maxY, Math.max(VIEWPORT_MARGIN, Math.round(y)))
        };
    }

    function applyPosition(position) {
        if (!widgetEl) {
            return;
        }

        const width = widgetEl.offsetWidth || 112;
        const target = position && Number.isFinite(position.x) && Number.isFinite(position.y)
            ? position
            : {
                x: window.innerWidth - width - DEFAULT_RIGHT_OFFSET,
                y: DEFAULT_TOP_OFFSET
            };

        const clamped = clampPosition(target.x, target.y);
        widgetEl.style.left = `${clamped.x}px`;
        widgetEl.style.top = `${clamped.y}px`;
    }

    function sendRuntimeMessage(payload) {
        return new Promise((resolve) => {
            try {
                chrome.runtime.sendMessage(payload, (response) => {
                    if (chrome.runtime.lastError) {
                        resolve(null);
                        return;
                    }
                    resolve(response || null);
                });
            } catch {
                // Extension context may be invalidated after reload
                resolve(null);
            }
        });
    }

    // ------------------------------------------
    // 2. WIDGET CREATION (CLOSED SHADOW DOM)
    // ------------------------------------------

    function ensureWidgetMounted() {
        if (hostEl && document.documentElement.contains(hostEl)) {
            return;
        }

        // Remove any stray host if somehow present
        const staleHost = document.getElementById(HOST_ID);
        if (staleHost) {
            staleHost.remove();
        }

        hostEl = document.createElement("div");
        hostEl.id = HOST_ID;
        hostEl.style.all = "initial";
        hostEl.style.position = "fixed";
        hostEl.style.zIndex = "2147483647";
        hostEl.style.pointerEvents = "none";

        const shadow = hostEl.attachShadow({ mode: "closed" });

        const style = document.createElement("style");
        style.textContent = `
            .cf-widget {
                position: fixed;
                width: 112px;
                padding: 7px 10px 8px;
                background: rgba(15, 23, 42, 0.94);
                border: 1px solid #334155;
                border-radius: 10px;
                box-shadow: 0 8px 20px rgba(0, 0, 0, 0.45);
                font-family: "Segoe UI", system-ui, -apple-system, sans-serif;
                color: #f8fafc;
                cursor: grab;
                user-select: none;
                -webkit-user-select: none;
                touch-action: none;
                pointer-events: auto;
                box-sizing: border-box;
                backdrop-filter: blur(6px);
                transition: border-color 0.15s ease;
            }
            .cf-widget.dragging {
                cursor: grabbing;
                border-color: #3b82f6;
            }
            .cf-header {
                display: flex;
                align-items: center;
                justify-content: space-between;
                margin-bottom: 2px;
                line-height: 1;
            }
            .cf-label-group {
                display: flex;
                align-items: center;
                gap: 4px;
            }
            .cf-dot {
                width: 5px;
                height: 5px;
                border-radius: 50%;
                background: #22c55e;
                flex-shrink: 0;
            }
            .cf-dot.paused {
                background: #f59e0b;
            }
            .cf-label {
                font-size: 7.5px;
                font-weight: 700;
                letter-spacing: 0.7px;
                color: #94a3b8;
                text-transform: uppercase;
                white-space: nowrap;
            }
            .cf-grip {
                width: 8px;
                height: 10px;
                display: grid;
                grid-template-columns: repeat(2, 2px);
                grid-auto-rows: 2px;
                gap: 2px;
                opacity: 0.55;
                flex-shrink: 0;
            }
            .cf-grip span {
                width: 2px;
                height: 2px;
                border-radius: 50%;
                background: #94a3b8;
            }
            .cf-time {
                font-size: 20px;
                font-weight: 700;
                letter-spacing: 1px;
                line-height: 1.15;
                text-align: center;
                font-variant-numeric: tabular-nums;
                color: #f8fafc;
            }
            .cf-time.paused {
                color: #fcd34d;
            }
            .cf-notice {
                margin-top: 5px;
                padding: 3px 6px;
                border-radius: 6px;
                background: rgba(127, 29, 29, 0.92);
                border: 1px solid #ef4444;
                color: #fecaca;
                font-size: 9px;
                font-weight: 600;
                line-height: 1.25;
                text-align: center;
                display: none;
            }
            .cf-notice.visible {
                display: block;
            }
        `;

        widgetEl = document.createElement("div");
        widgetEl.className = "cf-widget";
        widgetEl.setAttribute("role", "timer");
        widgetEl.setAttribute("aria-label", "Coding Focus timer");

        const header = document.createElement("div");
        header.className = "cf-header";

        const labelGroup = document.createElement("div");
        labelGroup.className = "cf-label-group";

        statusDotEl = document.createElement("span");
        statusDotEl.className = "cf-dot";

        const label = document.createElement("span");
        label.className = "cf-label";
        label.textContent = "Coding Focus";

        labelGroup.appendChild(statusDotEl);
        labelGroup.appendChild(label);

        const grip = document.createElement("div");
        grip.className = "cf-grip";
        grip.setAttribute("aria-hidden", "true");
        for (let i = 0; i < 6; i++) {
            grip.appendChild(document.createElement("span"));
        }

        header.appendChild(labelGroup);
        header.appendChild(grip);

        timeEl = document.createElement("div");
        timeEl.className = "cf-time";
        timeEl.textContent = "--:--";

        noticeEl = document.createElement("div");
        noticeEl.className = "cf-notice";
        noticeEl.setAttribute("role", "status");

        widgetEl.appendChild(header);
        widgetEl.appendChild(timeEl);
        widgetEl.appendChild(noticeEl);

        shadow.appendChild(style);
        shadow.appendChild(widgetEl);
        document.documentElement.appendChild(hostEl);

        attachDragListeners(widgetEl);
        applyPosition(savedPosition);
    }

    function removeWidget() {
        stopTickInterval();
        if (noticeTimeout !== null) {
            clearTimeout(noticeTimeout);
            noticeTimeout = null;
        }
        dragState = null;
        if (hostEl) {
            hostEl.remove();
            hostEl = null;
        }
        widgetEl = null;
        timeEl = null;
        statusDotEl = null;
        noticeEl = null;
    }

    function showLockNotice(text) {
        if (!currentSession || currentSession.status !== "active") {
            return;
        }
        ensureWidgetMounted();
        hostEl.style.display = "";
        if (!noticeEl) {
            return;
        }
        noticeEl.textContent = text;
        noticeEl.classList.add("visible");
        if (noticeTimeout !== null) {
            clearTimeout(noticeTimeout);
        }
        noticeTimeout = setTimeout(() => {
            if (noticeEl) {
                noticeEl.classList.remove("visible");
            }
            noticeTimeout = null;
        }, 2500);
    }

    function checkRouteAndReport() {
        if (!currentSession || currentSession.status !== "active") {
            lastReportedDisallowedUrl = null;
            return;
        }

        if (isMatchingProblemPage(currentSession)) {
            lastReportedDisallowedUrl = null;
            return;
        }

        const currentHref = window.location.href;
        if (lastReportedDisallowedUrl === currentHref) {
            return;
        }
        lastReportedDisallowedUrl = currentHref;

        sendRuntimeMessage({
            action: "REPORT_DISALLOWED_ROUTE"
        });
    }

    // ------------------------------------------
    // 3. POINTER EVENTS DRAGGING
    // ------------------------------------------

    function attachDragListeners(target) {
        target.addEventListener("pointerdown", (event) => {
            if (event.button !== 0 && event.pointerType === "mouse") {
                return;
            }

            const rect = target.getBoundingClientRect();
            dragState = {
                pointerId: event.pointerId,
                offsetX: event.clientX - rect.left,
                offsetY: event.clientY - rect.top,
                moved: false
            };

            target.classList.add("dragging");
            try {
                target.setPointerCapture(event.pointerId);
            } catch {
                // Ignore if capture unavailable
            }
            event.preventDefault();
        });

        target.addEventListener("pointermove", (event) => {
            if (!dragState || event.pointerId !== dragState.pointerId) {
                return;
            }

            const nextX = event.clientX - dragState.offsetX;
            const nextY = event.clientY - dragState.offsetY;
            const clamped = clampPosition(nextX, nextY);

            target.style.left = `${clamped.x}px`;
            target.style.top = `${clamped.y}px`;
            savedPosition = clamped;
            dragState.moved = true;
            event.preventDefault();
        });

        function finishDrag(event) {
            if (!dragState || event.pointerId !== dragState.pointerId) {
                return;
            }

            const moved = dragState.moved;
            dragState = null;
            target.classList.remove("dragging");

            try {
                if (target.hasPointerCapture(event.pointerId)) {
                    target.releasePointerCapture(event.pointerId);
                }
            } catch {
                // Ignore
            }

            if (moved && savedPosition) {
                sendRuntimeMessage({
                    action: "SAVE_TIMER_POSITION",
                    position: savedPosition
                });
            }
        }

        target.addEventListener("pointerup", finishDrag);
        target.addEventListener("pointercancel", finishDrag);
    }

    // ------------------------------------------
    // 4. TIMER DISPLAY & SYNCHRONIZATION
    // ------------------------------------------

    function stopTickInterval() {
        if (tickInterval !== null) {
            clearInterval(tickInterval);
            tickInterval = null;
        }
    }

    function ensureTickInterval() {
        if (tickInterval !== null) {
            return;
        }
        tickInterval = setInterval(renderTick, 1000);
    }

    async function refreshSessionFromBackground() {
        if (expiryCheckInFlight) {
            return;
        }
        expiryCheckInFlight = true;
        try {
            const response = await sendRuntimeMessage({ action: "GET_PUBLIC_SESSION" });
            if (response && response.success) {
                applySessionState(response.session);
            }
        } finally {
            expiryCheckInFlight = false;
        }
    }

    function renderTick() {
        if (!currentSession || !isMatchingProblemPage(currentSession)) {
            checkRouteAndReport();
            if (hostEl && noticeTimeout === null) {
                hostEl.style.display = "none";
            }
            if (!currentSession) {
                removeWidget();
            }
            return;
        }

        lastReportedDisallowedUrl = null;
        ensureWidgetMounted();
        hostEl.style.display = "";

        if (currentSession.status === "paused") {
            statusDotEl.classList.add("paused");
            timeEl.classList.add("paused");
            timeEl.textContent = formatTime(currentSession.remainingMs || 0);
            widgetEl.title = "Coding Focus — Paused";
            return;
        }

        // Active state: derive from authoritative expiresAt timestamp
        statusDotEl.classList.remove("paused");
        timeEl.classList.remove("paused");
        widgetEl.title = "Coding Focus — Drag to move";

        const remainingMs = currentSession.expiresAt - Date.now();
        timeEl.textContent = formatTime(remainingMs);

        if (remainingMs <= 0) {
            timeEl.textContent = "00:00";
            refreshSessionFromBackground();
        }
    }

    function applySessionState(session) {
        if (!session || session.active !== true) {
            currentSession = null;
            removeWidget();
            return;
        }

        currentSession = session;
        renderTick();
        ensureTickInterval();
    }

    // ------------------------------------------
    // 5. EVENT LISTENERS & INITIAL LOAD
    // ------------------------------------------

    chrome.runtime.onMessage.addListener((message) => {
        if (!message) {
            return;
        }
        if (message.action === "SESSION_UPDATED") {
            applySessionState(message.session);
            return;
        }
        if (message.action === "NAVIGATION_BLOCKED") {
            const label = message.cooldown
                ? `Stay on ${message.problemSlug}`
                : `Locked to ${message.problemSlug}`;
            showLockNotice(label);
        }
    });

    window.addEventListener("popstate", () => {
        checkRouteAndReport();
        renderTick();
    });

    window.addEventListener("hashchange", () => {
        checkRouteAndReport();
        renderTick();
    });

    window.addEventListener("resize", () => {
        if (widgetEl) {
            applyPosition(savedPosition);
        }
    });

    document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible" && currentSession) {
            refreshSessionFromBackground();
        }
    });

    // Hydrate saved position and current public session state on load
    async function initialize() {
        const [sessionResp, posResp] = await Promise.all([
            sendRuntimeMessage({ action: "GET_PUBLIC_SESSION" }),
            sendRuntimeMessage({ action: "GET_TIMER_POSITION" })
        ]);

        if (posResp && posResp.success && posResp.position) {
            savedPosition = posResp.position;
            if (widgetEl) {
                applyPosition(savedPosition);
            }
        }

        if (sessionResp && sessionResp.success) {
            applySessionState(sessionResp.session);
        }
    }

    initialize();
})();
