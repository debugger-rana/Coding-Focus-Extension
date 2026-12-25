// ==========================================
// SECURITY, VALIDATION & NAVIGATION LOCK
// ==========================================

// Predictable, extension-owned dynamic DNR rule IDs
const NAVIGATION_ALLOW_RULE_ID = 1001;
const NAVIGATION_BLOCK_RULE_ID = 1002;
const OWNED_RULE_IDS = [NAVIGATION_ALLOW_RULE_ID, NAVIGATION_BLOCK_RULE_ID];

// Master key cryptographic parameters
const MASTER_KEY_ALGORITHM = "PBKDF2-SHA256";
const MASTER_KEY_VERSION = 1;
const MASTER_KEY_ITERATIONS = 600000;
const MASTER_KEY_MIN_LENGTH = 12;
const MASTER_KEY_SALT_BYTES = 16;
const MASTER_KEY_DERIVED_BITS = 256;

// ------------------------------------------
// 1. URL & SLUG VALIDATION (VIA platforms.js)
// ------------------------------------------

function isValidProblemSlug(slug, platform = "leetcode") {
    return globalThis.CodingFocusPlatforms.isValidProblemSlug(platform, slug);
}

/**
 * Parse a URL string and return supported platform problem metadata.
 * Supports LeetCode, GeeksforGeeks Practice, and HackerRank Challenges.
 */
function parseSupportedProblemUrl(urlString) {
    return globalThis.CodingFocusPlatforms.getProblemIdentifier(urlString);
}

// Preserved alias for backwards compatibility with existing callers/tests
function parseLeetCodeProblemUrl(urlString) {
    const parsed = parseSupportedProblemUrl(urlString);
    return parsed && parsed.platform === "leetcode" ? parsed : null;
}

function isAllowedProblemUrl(urlString, session) {
    return globalThis.CodingFocusPlatforms.isAllowedSubpage(urlString, session);
}

function getLockedProblemUrl(session) {
    return globalThis.CodingFocusPlatforms.getLockedProblemUrl(session);
}

function isWebUrl(urlString) {
    if (typeof urlString !== "string") {
        return false;
    }
    try {
        const parsed = new URL(urlString);
        return parsed.protocol === "http:" || parsed.protocol === "https:";
    } catch {
        return false;
    }
}

// ------------------------------------------
// 2. DECLARATIVE NET REQUEST (DYNAMIC RULES)
// ------------------------------------------

/**
 * Build dynamic DNR rules for the active coding problem on any supported platform.
 *
 * Uses an exact RE2 regexFilter from platforms.js instead of loose substring
 * matching so only the exact problem slug (plus legitimate subpaths/query/hash)
 * is allowed. Other HTTP/HTTPS main_frame requests redirect to the friendly
 * extension blocked page. Subresources (scripts, styles, images, API requests)
 * remain untouched.
 */
function createNavigationRules(session) {
    const allowedRegex = globalThis.CodingFocusPlatforms.getAllowRegex(session);
    if (!allowedRegex) {
        return [];
    }

    return [
        {
            id: NAVIGATION_ALLOW_RULE_ID,
            priority: 2,
            action: {
                type: "allow"
            },
            condition: {
                regexFilter: allowedRegex,
                isUrlFilterCaseSensitive: false,
                resourceTypes: ["main_frame"]
            }
        },
        {
            id: NAVIGATION_BLOCK_RULE_ID,
            priority: 1,
            action: {
                type: "redirect",
                redirect: {
                    extensionPath: "/blocked/blocked.html"
                }
            },
            condition: {
                regexFilter: "^https?://",
                isUrlFilterCaseSensitive: false,
                resourceTypes: ["main_frame"]
            }
        }
    ];
}

async function getOwnedDynamicRuleIds() {
    const existingRules = await chrome.declarativeNetRequest.getDynamicRules();
    const ownedSet = new Set(OWNED_RULE_IDS);
    return existingRules
        .filter((rule) => ownedSet.has(rule.id))
        .map((rule) => rule.id);
}

async function activateNavigationLock(session) {
    const rules = createNavigationRules(session);
    if (rules.length === 0) {
        throw new Error("Invalid focus session for navigation lock.");
    }

    const removeRuleIds = await getOwnedDynamicRuleIds();

    await chrome.declarativeNetRequest.updateDynamicRules({
        removeRuleIds: removeRuleIds,
        addRules: rules
    });

    return true;
}

async function deactivateNavigationLock() {
    const removeRuleIds = await getOwnedDynamicRuleIds();

    if (removeRuleIds.length === 0) {
        return true;
    }

    await chrome.declarativeNetRequest.updateDynamicRules({
        removeRuleIds: removeRuleIds
    });

    return true;
}

// ------------------------------------------
// 3. MASTER KEY (WEB CRYPTO PBKDF2-SHA256)
// ------------------------------------------

function bytesToBase64(bytes) {
    let binary = "";
    for (let i = 0; i < bytes.length; i++) {
        binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
}

function base64ToBytes(base64) {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
}

function constantTimeEqual(a, b) {
    if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array)) {
        return false;
    }
    if (a.length !== b.length) {
        return false;
    }
    let diff = 0;
    for (let i = 0; i < a.length; i++) {
        diff |= a[i] ^ b[i];
    }
    return diff === 0;
}

async function deriveVerifier(passphrase, saltBytes, iterations) {
    const encoder = new TextEncoder();
    const keyMaterial = await crypto.subtle.importKey(
        "raw",
        encoder.encode(passphrase),
        "PBKDF2",
        false,
        ["deriveBits"]
    );

    const derivedBuffer = await crypto.subtle.deriveBits(
        {
            name: "PBKDF2",
            hash: "SHA-256",
            salt: saltBytes,
            iterations: iterations
        },
        keyMaterial,
        MASTER_KEY_DERIVED_BITS
    );

    return new Uint8Array(derivedBuffer);
}

function validateMasterKeyPassphrase(passphrase) {
    if (typeof passphrase !== "string") {
        return "Master key must be text.";
    }
    if (passphrase.length < MASTER_KEY_MIN_LENGTH) {
        return `Master key must be at least ${MASTER_KEY_MIN_LENGTH} characters long.`;
    }
    return null;
}

async function hasMasterKey() {
    const record = await getMasterKeyRecord();
    return Boolean(
        record &&
        record.algorithm === MASTER_KEY_ALGORITHM &&
        record.version === MASTER_KEY_VERSION &&
        typeof record.salt === "string" &&
        typeof record.verifier === "string" &&
        Number.isInteger(record.iterations) &&
        record.iterations > 0
    );
}

async function setupMasterKey(passphrase) {
    const validationError = validateMasterKeyPassphrase(passphrase);
    if (validationError) {
        throw new Error(validationError);
    }

    const existing = await hasMasterKey();
    if (existing) {
        throw new Error("A master key is already configured.");
    }

    const saltBytes = crypto.getRandomValues(new Uint8Array(MASTER_KEY_SALT_BYTES));
    const verifierBytes = await deriveVerifier(
        passphrase,
        saltBytes,
        MASTER_KEY_ITERATIONS
    );

    const record = {
        algorithm: MASTER_KEY_ALGORITHM,
        version: MASTER_KEY_VERSION,
        iterations: MASTER_KEY_ITERATIONS,
        salt: bytesToBase64(saltBytes),
        verifier: bytesToBase64(verifierBytes),
        createdAt: Date.now()
    };

    await saveMasterKeyRecord(record);
    return true;
}

async function verifyMasterKey(passphrase) {
    if (typeof passphrase !== "string" || passphrase.length === 0) {
        return false;
    }

    const record = await getMasterKeyRecord();
    if (
        !record ||
        record.algorithm !== MASTER_KEY_ALGORITHM ||
        record.version !== MASTER_KEY_VERSION ||
        typeof record.salt !== "string" ||
        typeof record.verifier !== "string" ||
        !Number.isInteger(record.iterations) ||
        record.iterations <= 0
    ) {
        return false;
    }

    try {
        const saltBytes = base64ToBytes(record.salt);
        const expectedVerifier = base64ToBytes(record.verifier);
        const candidateVerifier = await deriveVerifier(
            passphrase,
            saltBytes,
            record.iterations
        );
        return constantTimeEqual(candidateVerifier, expectedVerifier);
    } catch {
        return false;
    }
}

/**
 * Rotate the master key safely:
 * - Only allowed when no active or paused focus session exists.
 * - Requires verifying the current master key first.
 * - Always generates a fresh random salt and PBKDF2-SHA256 verifier.
 * - Never stores or logs either passphrase.
 */
async function changeMasterKey(currentPassphrase, newPassphrase) {
    const existingSession = await getSession();
    if (existingSession && existingSession.active === true) {
        throw new Error("Stop your current focus session before changing the master key.");
    }

    const configured = await hasMasterKey();
    if (!configured) {
        throw new Error("No master key is configured yet.");
    }

    const validationError = validateMasterKeyPassphrase(newPassphrase);
    if (validationError) {
        throw new Error(validationError);
    }

    const isCurrentValid = await verifyMasterKey(currentPassphrase);
    if (!isCurrentValid) {
        throw new Error("Current master key is incorrect.");
    }

    if (currentPassphrase === newPassphrase) {
        throw new Error("New master key must be different from the current key.");
    }

    const saltBytes = crypto.getRandomValues(new Uint8Array(MASTER_KEY_SALT_BYTES));
    const verifierBytes = await deriveVerifier(
        newPassphrase,
        saltBytes,
        MASTER_KEY_ITERATIONS
    );

    const record = {
        algorithm: MASTER_KEY_ALGORITHM,
        version: MASTER_KEY_VERSION,
        iterations: MASTER_KEY_ITERATIONS,
        salt: bytesToBase64(saltBytes),
        verifier: bytesToBase64(verifierBytes),
        createdAt: Date.now()
    };

    await saveMasterKeyRecord(record);
    return true;
}

// ------------------------------------------
// 4. MESSAGE SENDER & INPUT VALIDATION
// ------------------------------------------

/**
 * Trusted extension pages (popup, options, etc.) belong to this extension
 * and are not injected inside a web tab (sender.tab is undefined).
 */
function isTrustedExtensionSender(sender) {
    if (!sender || sender.id !== chrome.runtime.id) {
        return false;
    }
    return !sender.tab;
}

/**
 * Extension pages (including tab-opened blocked/blocked.html) belong to
 * this extension's own chrome-extension://<id>/ origin.
 * Only used for read-only public session display.
 */
function isExtensionPageSender(sender) {
    if (!sender || sender.id !== chrome.runtime.id) {
        return false;
    }
    if (typeof sender.url !== "string") {
        return false;
    }
    const baseUrl =
        chrome.runtime && typeof chrome.runtime.getURL === "function"
            ? chrome.runtime.getURL("")
            : `chrome-extension://${chrome.runtime.id}/`;
    return sender.url.startsWith(baseUrl);
}

/**
 * Content-script senders must belong to this extension and originate from
 * a supported coding platform problem URL.
 */
function isSupportedProblemSender(sender) {
    if (!sender || sender.id !== chrome.runtime.id || !sender.tab) {
        return false;
    }
    const tabUrl = sender.url || sender.tab.url || "";
    return parseSupportedProblemUrl(tabUrl) !== null;
}

// Preserved alias
const isLeetCodeProblemSender = isSupportedProblemSender;

/**
 * Used only for non-privileged route-change notifications where the
 * content script may have already transitioned via History API to another
 * route on the same tab. The service worker always re-reads the real tab URL.
 */
function isActiveTabSender(sender) {
    return Boolean(
        sender &&
        sender.id === chrome.runtime.id &&
        sender.tab &&
        typeof sender.tab.id === "number" &&
        sender.tab.id >= 0
    );
}

function sanitizeTimerPosition(position) {
    if (!position || typeof position !== "object") {
        return null;
    }
    const x = Number(position.x);
    const y = Number(position.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
        return null;
    }
    return {
        x: Math.round(x),
        y: Math.round(y)
    };
}
