// ==========================================
// LOCAL PRODUCTIVITY ANALYTICS
// (100% local, TRUSTED_CONTEXTS only, capped)
// ==========================================

const ANALYTICS_MAX_RECORDS = 200;
const ANALYTICS_RECENT_LIMIT = 5;

function pad2(num) {
    return String(num).padStart(2, "0");
}

/**
 * Format a timestamp as a local calendar date key ("YYYY-MM-DD").
 */
function getLocalDateKey(timestamp = Date.now()) {
    const d = new Date(timestamp);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/**
 * Step a "YYYY-MM-DD" key by deltaDays using local noon (12:00) so
 * daylight-saving-time transitions (23h or 25h days) never skip or repeat a day.
 */
function addLocalDays(dateKey, deltaDays) {
    const parts = String(dateKey).split("-").map(Number);
    const d = new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0, 0);
    d.setDate(d.getDate() + deltaDays);
    return getLocalDateKey(d.getTime());
}

/**
 * Calculate real focused milliseconds excluding any paused intervals.
 * Caps the final active segment at session.expiresAt so a late browser
 * wake-up never overcounts focused time.
 */
function calculateFocusedMs(session, endedAt = Date.now()) {
    if (!session || typeof session !== "object") {
        return 0;
    }

    let focusedMs = Math.max(
        0,
        Number.isFinite(session.accumulatedFocusMs) ? session.accumulatedFocusMs : 0
    );

    if (
        session.status === "active" &&
        Number.isFinite(session.activeSegmentStartedAt)
    ) {
        const effectiveEnd = Number.isFinite(session.expiresAt)
            ? Math.min(endedAt, session.expiresAt)
            : endedAt;
        focusedMs += Math.max(0, effectiveEnd - session.activeSegmentStartedAt);
    }

    if (Number.isFinite(session.durationMs) && session.durationMs > 0) {
        focusedMs = Math.min(focusedMs, session.durationMs);
    }

    return Math.round(focusedMs);
}

/**
 * Persist a completed or interrupted session into the capped local history.
 * Deduplicates strictly by sessionId so duplicate alarms never double-count.
 */
async function recordSessionOutcome(session, outcome, endedAt = Date.now()) {
    if (!session || typeof session.sessionId !== "string" || !session.sessionId) {
        return null;
    }
    if (outcome !== "completed" && outcome !== "interrupted") {
        return null;
    }

    const history = await getAnalyticsHistory();
    if (history.some((item) => item && item.sessionId === session.sessionId)) {
        return null;
    }

    const focusedMs = calculateFocusedMs(session, endedAt);
    const entry = {
        sessionId: session.sessionId,
        platform: session.platform || "leetcode",
        problemSlug: session.problemSlug || "unknown",
        outcome: outcome,
        plannedDurationMs: Number.isFinite(session.durationMs) ? session.durationMs : 0,
        focusedMs: focusedMs,
        startedAt: Number.isFinite(session.startedAt) ? session.startedAt : endedAt,
        endedAt: endedAt,
        localDateKey: getLocalDateKey(endedAt)
    };

    const nextHistory = [entry, ...history].slice(0, ANALYTICS_MAX_RECORDS);
    await saveAnalyticsHistory(nextHistory);
    return entry;
}

/**
 * Compute aggregate analytics and streaks purely from saved local history.
 */
function computeAnalyticsSummary(history, now = Date.now()) {
    const records = Array.isArray(history) ? history : [];
    const todayKey = getLocalDateKey(now);

    // Inclusive 7-day local window: [today - 6 days ... today]
    const weekKeys = new Set();
    for (let offset = 0; offset < 7; offset++) {
        weekKeys.add(addLocalDays(todayKey, -offset));
    }

    let totalFocusMs = 0;
    let todayFocusMs = 0;
    let weekFocusMs = 0;
    let completedCount = 0;
    let interruptedCount = 0;
    const completedDays = new Set();

    for (const item of records) {
        if (!item || typeof item !== "object") {
            continue;
        }
        const focusedMs = Math.max(0, Number.isFinite(item.focusedMs) ? item.focusedMs : 0);
        const dateKey =
            typeof item.localDateKey === "string" && /^\d{4}-\d{2}-\d{2}$/.test(item.localDateKey)
                ? item.localDateKey
                : getLocalDateKey(item.endedAt || now);

        totalFocusMs += focusedMs;
        if (dateKey === todayKey) {
            todayFocusMs += focusedMs;
        }
        if (weekKeys.has(dateKey)) {
            weekFocusMs += focusedMs;
        }

        if (item.outcome === "completed") {
            completedCount++;
            completedDays.add(dateKey);
        } else if (item.outcome === "interrupted") {
            interruptedCount++;
        }
    }

    // Current streak: start at today if completed today, otherwise yesterday
    // so an active streak isn't lost before the user finishes today's session.
    let currentStreakDays = 0;
    let cursor = completedDays.has(todayKey)
        ? todayKey
        : completedDays.has(addLocalDays(todayKey, -1))
            ? addLocalDays(todayKey, -1)
            : null;

    while (cursor && completedDays.has(cursor)) {
        currentStreakDays++;
        cursor = addLocalDays(cursor, -1);
    }

    // Best streak across stored completed days
    const sortedDays = Array.from(completedDays).sort();
    let bestStreakDays = 0;
    let run = 0;
    let prevDay = null;

    for (const day of sortedDays) {
        if (prevDay && addLocalDays(prevDay, 1) === day) {
            run++;
        } else {
            run = 1;
        }
        if (run > bestStreakDays) {
            bestStreakDays = run;
        }
        prevDay = day;
    }

    const recentSessions = records
        .slice(0, ANALYTICS_RECENT_LIMIT)
        .map((item) => ({
            sessionId: item.sessionId,
            platform: item.platform,
            problemSlug: item.problemSlug,
            outcome: item.outcome,
            focusedMs: Math.max(0, Number.isFinite(item.focusedMs) ? item.focusedMs : 0),
            localDateKey: item.localDateKey
        }));

    return {
        totalFocusMs,
        todayFocusMs,
        weekFocusMs,
        completedCount,
        interruptedCount,
        totalSessions: completedCount + interruptedCount,
        currentStreakDays,
        bestStreakDays,
        recentSessions
    };
}
