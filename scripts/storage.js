// ==========================================
// STORAGE HELPERS (TRUSTED CONTEXTS ONLY)
// ==========================================

const STORAGE_KEYS = {
    SESSION: "session",
    MASTER_KEY: "masterKey",
    TIMER_POSITION: "timerPosition",
    PREFERENCES: "preferences",
    ANALYTICS_HISTORY: "analyticsHistory"
};

const DEFAULT_PREFERENCES = {
    notificationsEnabled: true,
    breakReminderEnabled: false,
    timerExpanded: false
};

/**
 * Restrict chrome.storage.local to trusted extension contexts
 * (service worker and extension pages such as the popup).
 * Content scripts cannot read or modify stored session or key data.
 */
async function ensureTrustedStorageAccess() {
    if (
        chrome.storage &&
        chrome.storage.local &&
        typeof chrome.storage.local.setAccessLevel === "function"
    ) {
        await chrome.storage.local.setAccessLevel({
            accessLevel: "TRUSTED_CONTEXTS"
        });
    }
}

// ------------------------------------------
// FOCUS SESSION STORAGE
// ------------------------------------------

const CURRENT_SESSION_SCHEMA_VERSION = 2;

function createSessionId(timestamp = Date.now()) {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
        return crypto.randomUUID();
    }
    const randomPart = Math.random().toString(36).slice(2, 10);
    return `session-${timestamp}-${randomPart}`;
}

/**
 * Upgrade older V1 session objects in-memory without losing any saved fields.
 * Returns { session, migrated }.
 */
function migrateSessionSchema(rawSession) {
    if (!rawSession || typeof rawSession !== "object") {
        return { session: null, migrated: false };
    }

    let migrated = false;
    const upgraded = { ...rawSession };

    if (upgraded.schemaVersion !== CURRENT_SESSION_SCHEMA_VERSION) {
        upgraded.schemaVersion = CURRENT_SESSION_SCHEMA_VERSION;
        migrated = true;
    }

    if (typeof upgraded.sessionId !== "string" || upgraded.sessionId.length === 0) {
        upgraded.sessionId = createSessionId(
            Number.isFinite(upgraded.startedAt) ? upgraded.startedAt : Date.now()
        );
        migrated = true;
    }

    if (upgraded.pauseReason === undefined) {
        upgraded.pauseReason = upgraded.status === "paused" ? "manual" : null;
        migrated = true;
    }

    if (upgraded.completed === undefined) {
        upgraded.completed = false;
        migrated = true;
    }

    if (!Number.isFinite(upgraded.accumulatedFocusMs)) {
        upgraded.accumulatedFocusMs = 0;
        migrated = true;
    }

    if (upgraded.activeSegmentStartedAt === undefined) {
        upgraded.activeSegmentStartedAt =
            upgraded.status === "active" && Number.isFinite(upgraded.startedAt)
                ? upgraded.startedAt
                : null;
        migrated = true;
    }

    return { session: upgraded, migrated };
}

async function saveSession(session) {
    await chrome.storage.local.set({
        [STORAGE_KEYS.SESSION]: session
    });
}

async function getSession() {
    const result = await chrome.storage.local.get(STORAGE_KEYS.SESSION);
    return result[STORAGE_KEYS.SESSION] || null;
}

async function clearSession() {
    await chrome.storage.local.remove(STORAGE_KEYS.SESSION);
}

// ------------------------------------------
// MASTER KEY VERIFIER STORAGE
// (Never stores plaintext passphrase)
// ------------------------------------------

async function saveMasterKeyRecord(record) {
    await chrome.storage.local.set({
        [STORAGE_KEYS.MASTER_KEY]: record
    });
}

async function getMasterKeyRecord() {
    const result = await chrome.storage.local.get(STORAGE_KEYS.MASTER_KEY);
    return result[STORAGE_KEYS.MASTER_KEY] || null;
}

// ------------------------------------------
// FLOATING TIMER POSITION STORAGE
// ------------------------------------------

async function saveTimerPosition(position) {
    await chrome.storage.local.set({
        [STORAGE_KEYS.TIMER_POSITION]: position
    });
}

async function getTimerPosition() {
    const result = await chrome.storage.local.get(STORAGE_KEYS.TIMER_POSITION);
    return result[STORAGE_KEYS.TIMER_POSITION] || null;
}

// ------------------------------------------
// USER PREFERENCES STORAGE
// ------------------------------------------

function sanitizePreferences(raw) {
    const source = raw && typeof raw === "object" ? raw : {};
    return {
        notificationsEnabled:
            typeof source.notificationsEnabled === "boolean"
                ? source.notificationsEnabled
                : DEFAULT_PREFERENCES.notificationsEnabled,
        breakReminderEnabled:
            typeof source.breakReminderEnabled === "boolean"
                ? source.breakReminderEnabled
                : DEFAULT_PREFERENCES.breakReminderEnabled,
        timerExpanded:
            typeof source.timerExpanded === "boolean"
                ? source.timerExpanded
                : DEFAULT_PREFERENCES.timerExpanded
    };
}

async function getPreferences() {
    const result = await chrome.storage.local.get(STORAGE_KEYS.PREFERENCES);
    return sanitizePreferences(result[STORAGE_KEYS.PREFERENCES]);
}

async function savePreferences(patch) {
    const current = await getPreferences();
    const updated = { ...current };
    if (patch && typeof patch === "object") {
        if (typeof patch.notificationsEnabled === "boolean") {
            updated.notificationsEnabled = patch.notificationsEnabled;
        }
        if (typeof patch.breakReminderEnabled === "boolean") {
            updated.breakReminderEnabled = patch.breakReminderEnabled;
        }
        if (typeof patch.timerExpanded === "boolean") {
            updated.timerExpanded = patch.timerExpanded;
        }
    }
    await chrome.storage.local.set({
        [STORAGE_KEYS.PREFERENCES]: updated
    });
    return updated;
}

// ------------------------------------------
// LOCAL ANALYTICS HISTORY STORAGE
// ------------------------------------------

async function getAnalyticsHistory() {
    const result = await chrome.storage.local.get(STORAGE_KEYS.ANALYTICS_HISTORY);
    return Array.isArray(result[STORAGE_KEYS.ANALYTICS_HISTORY])
        ? result[STORAGE_KEYS.ANALYTICS_HISTORY]
        : [];
}

async function saveAnalyticsHistory(records) {
    await chrome.storage.local.set({
        [STORAGE_KEYS.ANALYTICS_HISTORY]: Array.isArray(records) ? records : []
    });
}

async function clearAnalyticsHistory() {
    await chrome.storage.local.remove(STORAGE_KEYS.ANALYTICS_HISTORY);
}
