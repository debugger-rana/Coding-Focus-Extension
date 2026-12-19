// ==========================================
// STORAGE HELPERS (TRUSTED CONTEXTS ONLY)
// ==========================================

const STORAGE_KEYS = {
    SESSION: "session",
    MASTER_KEY: "masterKey",
    TIMER_POSITION: "timerPosition"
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
