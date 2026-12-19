
// Unique IDs for Coding Focus navigation rules
const NAVIGATION_ALLOW_RULE_ID = 1001;
const NAVIGATION_BLOCK_RULE_ID = 1002;


// Check whether a URL belongs to the current focus problem
function isAllowedProblemUrl(urlString, session) {

    let url;

    try {
        url = new URL(urlString);
    } catch (error) {
        return false;
    }

    if (!session || session.active !== true) {
        return false;
    }

    const hostname = url.hostname;

    if (
        hostname !== "leetcode.com" &&
        hostname !== "www.leetcode.com"
    ) {
        return false;
    }

    const parts = url.pathname.split("/").filter(Boolean);

    if (parts[0] !== "problems") {
        return false;
    }

    if (parts[1] !== session.problemSlug) {
        return false;
    }

    return true;
}


// Create navigation rules for the current focus session
function createNavigationRules(session) {

    if (
        !session ||
        session.active !== true ||
        session.platform !== "leetcode" ||
        typeof session.problemSlug !== "string" ||
        !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(session.problemSlug)
    ) {
        return [];
    }

    const problemUrl = `||leetcode.com/problems/${session.problemSlug}^`;

    const rules = [
        {
            id: NAVIGATION_ALLOW_RULE_ID,
            priority: 2,
            action: {
                type: "allow"
            },
            condition: {
                urlFilter: problemUrl,
                resourceTypes: ["main_frame"]
            }
        },
        {
            id: NAVIGATION_BLOCK_RULE_ID,
            priority: 1,
            action: {
                type: "block"
            },
            condition: {
                resourceTypes: ["main_frame"]
            }
        }
    ];

    return rules;
}


// Activate navigation restrictions
async function activateNavigationLock(session) {

    // 1. Generate navigation rules
    const rules = createNavigationRules(session);

    // 2. Stop if the session is invalid
    if (rules.length === 0) {
        throw new Error("Invalid focus session.");
    }

    // 3. Get currently installed session rules
    const existingRules =
        await chrome.declarativeNetRequest.getSessionRules();

    // 4. Find our existing rule IDs
    const removeRuleIds = existingRules
        .filter(rule =>
            rule.id === NAVIGATION_ALLOW_RULE_ID ||
            rule.id === NAVIGATION_BLOCK_RULE_ID
        )
        .map(rule => rule.id);

    // 5. Install the new rules
    await chrome.declarativeNetRequest.updateSessionRules({
        removeRuleIds: removeRuleIds,
        addRules: rules
    });

    console.log("Navigation lock activated.");

    return true;
}


// Deactivate navigation restrictions
async function deactivateNavigationLock() {

    // 1. Get currently installed session rules
    const existingRules =
        await chrome.declarativeNetRequest.getSessionRules();

    // 2. Find our navigation rule IDs
    const removeRuleIds = existingRules
        .filter(rule =>
            rule.id === NAVIGATION_ALLOW_RULE_ID ||
            rule.id === NAVIGATION_BLOCK_RULE_ID
        )
        .map(rule => rule.id);

    // 3. Remove our navigation rules
    await chrome.declarativeNetRequest.updateSessionRules({
        removeRuleIds: removeRuleIds
    });

    console.log("Navigation lock deactivated.");

    return true;
}
