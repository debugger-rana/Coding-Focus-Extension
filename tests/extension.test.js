const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..");

function createMockEnv(initialOptions = {}) {
    const storageData = {};
    const dynamicRules = new Map();
    const alarms = new Map();
    const windowsMap = new Map();
    const tabsMap = new Map();
    const sentTabMessages = [];
    const tabUpdates = [];
    const injectedScripts = [];
    const notifications = [];
    const listeners = {
        onInstalled: [],
        onStartup: [],
        onAlarm: [],
        onMessage: [],
        onHistoryStateUpdated: [],
        onCommitted: [],
        onReferenceFragmentUpdated: [],
        onTabRemoved: [],
        onWindowRemoved: []
    };

    const hooks = {
        failWindowUpdate: false,
        failActivateDnr: false,
        accessLevelSet: null,
        lastFocusedWindowId: 1
    };

    windowsMap.set(1, { id: 1, state: "normal" });
    tabsMap.set(10, {
        id: 10,
        windowId: 1,
        active: true,
        url: "https://leetcode.com/problems/two-sum/"
    });

    const chrome = {
        runtime: {
            id: "ext-test-id-1234",
            getURL: (p) => `chrome-extension://ext-test-id-1234/${p}`,
            onInstalled: { addListener: (fn) => listeners.onInstalled.push(fn) },
            onStartup: { addListener: (fn) => listeners.onStartup.push(fn) },
            onMessage: { addListener: (fn) => listeners.onMessage.push(fn) }
        },
        storage: {
            local: {
                setAccessLevel: async (opts) => {
                    hooks.accessLevelSet = opts.accessLevel;
                },
                set: async (obj) => {
                    for (const [k, v] of Object.entries(obj)) {
                        storageData[k] = structuredClone(v);
                    }
                },
                get: async (key) => {
                    if (typeof key === "string") {
                        return key in storageData ? { [key]: structuredClone(storageData[key]) } : {};
                    }
                    return structuredClone(storageData);
                },
                remove: async (key) => {
                    delete storageData[key];
                }
            }
        },
        declarativeNetRequest: {
            getDynamicRules: async () => Array.from(dynamicRules.values()).map((r) => structuredClone(r)),
            updateDynamicRules: async ({ removeRuleIds = [], addRules = [] }) => {
                if (hooks.failActivateDnr && addRules.length > 0) {
                    throw new Error("Simulated DNR failure");
                }
                for (const id of removeRuleIds) {
                    dynamicRules.delete(id);
                }
                for (const rule of addRules) {
                    dynamicRules.set(rule.id, structuredClone(rule));
                }
            }
        },
        alarms: {
            create: async (name, info) => {
                alarms.set(name, { name, ...info });
            },
            clear: async (name) => alarms.delete(name),
            get: async (name) => alarms.get(name) || null,
            onAlarm: { addListener: (fn) => listeners.onAlarm.push(fn) }
        },
        webNavigation: {
            onHistoryStateUpdated: { addListener: (fn) => listeners.onHistoryStateUpdated.push(fn) },
            onCommitted: { addListener: (fn) => listeners.onCommitted.push(fn) },
            onReferenceFragmentUpdated: { addListener: (fn) => listeners.onReferenceFragmentUpdated.push(fn) }
        },
        windows: {
            getLastFocused: async () => {
                const w = windowsMap.get(hooks.lastFocusedWindowId);
                if (!w) throw new Error("No window");
                return structuredClone(w);
            },
            get: async (id) => {
                if (!windowsMap.has(id)) throw new Error("No window with id: " + id);
                return structuredClone(windowsMap.get(id));
            },
            update: async (id, info) => {
                if (hooks.failWindowUpdate) throw new Error("Simulated fullscreen failure");
                const w = windowsMap.get(id);
                if (!w) throw new Error("No window with id: " + id);
                Object.assign(w, info);
                return structuredClone(w);
            },
            onRemoved: { addListener: (fn) => listeners.onWindowRemoved.push(fn) }
        },
        tabs: {
            get: async (tabId) => {
                const t = tabsMap.get(tabId);
                if (!t) throw new Error("No tab: " + tabId);
                return structuredClone(t);
            },
            update: async (tabId, props) => {
                tabUpdates.push({ tabId, props: structuredClone(props) });
                const t = tabsMap.get(tabId);
                if (t && props.url) t.url = props.url;
                return t ? structuredClone(t) : null;
            },
            query: async (q) => {
                const all = Array.from(tabsMap.values());
                return all.filter((t) => {
                    if (q.windowId !== undefined && t.windowId !== q.windowId) return false;
                    if (q.active !== undefined && t.active !== q.active) return false;
                    if (q.url) {
                        const urls = Array.isArray(q.url) ? q.url : [q.url];
                        return urls.some((pat) => t.url && t.url.startsWith(pat.replace(/\*$/, "")));
                    }
                    return true;
                }).map((t) => structuredClone(t));
            },
            sendMessage: async (tabId, msg) => {
                sentTabMessages.push({ tabId, msg: structuredClone(msg) });
            },
            onRemoved: { addListener: (fn) => listeners.onTabRemoved.push(fn) }
        },
        scripting: {
            executeScript: async (details) => {
                injectedScripts.push(details);
            }
        },
        notifications: {
            create: async (id, options) => {
                notifications.push({ id, options: structuredClone(options) });
                return id;
            }
        }
    };

    if (initialOptions.preseed) Object.assign(storageData, structuredClone(initialOptions.preseed));
    if (initialOptions.rules) {
        for (const r of initialOptions.rules) dynamicRules.set(r.id, structuredClone(r));
    }
    if (initialOptions.alarms) {
        for (const [k, v] of Object.entries(initialOptions.alarms)) alarms.set(k, v);
    }

    const context = {
        chrome,
        crypto: globalThis.crypto,
        TextEncoder: globalThis.TextEncoder,
        btoa: globalThis.btoa,
        atob: globalThis.atob,
        URL: globalThis.URL,
        Date: globalThis.Date,
        Set: globalThis.Set,
        Map: globalThis.Map,
        Math: globalThis.Math,
        console: { log: () => {}, warn: () => {}, error: () => {} },
        importScripts: (...paths) => {
            for (const rel of paths) {
                const abs = path.resolve(path.join(ROOT, "background"), rel);
                vm.runInContext(fs.readFileSync(abs, "utf8"), context, { filename: abs });
            }
        }
    };

    vm.createContext(context);
    vm.runInContext(
        fs.readFileSync(path.join(ROOT, "background/service-worker.js"), "utf8"),
        context,
        { filename: "background/service-worker.js" }
    );

    function sendMsg(message, sender) {
        return new Promise((resolve) => {
            let responded = false;
            const isAsync = listeners.onMessage[0](message, sender, (res) => {
                responded = true;
                resolve(res);
            });
            if (!isAsync && !responded) resolve(undefined);
        });
    }

    return {
        context,
        storageData,
        dynamicRules,
        alarms,
        windowsMap,
        tabsMap,
        sentTabMessages,
        tabUpdates,
        injectedScripts,
        notifications,
        listeners,
        hooks,
        sendMsg,
        trustedSender: { id: chrome.runtime.id },
        blockedPageSender: {
            id: chrome.runtime.id,
            url: "chrome-extension://ext-test-id-1234/blocked/blocked.html",
            tab: { id: 12, url: "chrome-extension://ext-test-id-1234/blocked/blocked.html" }
        },
        leetcodeSender: {
            id: chrome.runtime.id,
            url: "https://leetcode.com/problems/two-sum/submissions/",
            tab: { id: 10, url: "https://leetcode.com/problems/two-sum/submissions/" }
        }
    };
}

const flush = () => new Promise((r) => setTimeout(r, 30));
const normalize = (v) => JSON.parse(JSON.stringify(v));

test("Manifest MV3 permissions and referenced files are valid", () => {
    const m = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
    assert.equal(m.manifest_version, 3);
    for (const p of ["storage", "tabs", "webNavigation", "declarativeNetRequest", "alarms", "scripting", "notifications"]) {
        assert.ok(m.permissions.includes(p), `Missing permission: ${p}`);
    }
    for (const sz of ["16", "48", "128"]) {
        assert.ok(m.icons && m.icons[sz] && fs.existsSync(path.join(ROOT, m.icons[sz])), `Missing icon ${sz}`);
    }
    for (const host of [
        "https://leetcode.com/*",
        "https://www.leetcode.com/*",
        "https://www.geeksforgeeks.org/*",
        "https://practice.geeksforgeeks.org/*",
        "https://www.hackerrank.com/*"
    ]) {
        assert.ok(m.host_permissions.includes(host), `Missing host permission: ${host}`);
    }
    assert.ok(fs.existsSync(path.join(ROOT, "scripts/platforms.js")));
    assert.ok(fs.existsSync(path.join(ROOT, m.background.service_worker)));
    assert.ok(fs.existsSync(path.join(ROOT, m.action.default_popup)));
    assert.ok(fs.existsSync(path.join(ROOT, "blocked/blocked.html")));
    assert.ok(fs.existsSync(path.join(ROOT, "content/floating-timer.js")));
});

test("DNR rules allow exact LeetCode slug and redirect other HTTP/HTTPS main_frame", async () => {
    const env = createMockEnv();
    await flush();

    const rules = normalize(env.context.createNavigationRules({
        active: true,
        platform: "leetcode",
        problemSlug: "two-sum"
    }));
    const allow = rules.find((r) => r.id === 1001);
    const block = rules.find((r) => r.id === 1002);

    const allowRe = new RegExp(allow.condition.regexFilter, "i");
    const blockRe = new RegExp(block.condition.regexFilter, "i");

    assert.equal(allow.action.type, "allow");
    assert.equal(block.action.type, "redirect");
    assert.equal(block.action.redirect.extensionPath, "/blocked/blocked.html");
    assert.ok(allowRe.test("https://leetcode.com/problems/two-sum/submissions/"));
    assert.ok(allowRe.test("https://www.leetcode.com/problems/two-sum/?envType=daily"));
    assert.ok(!allowRe.test("https://leetcode.com/problems/two-sum-ii/"));
    assert.ok(!allowRe.test("https://evil.leetcode.com/problems/two-sum/"));
    assert.ok(blockRe.test("https://youtube.com/"));
    assert.ok(!blockRe.test("chrome-extension://ext-test-id-1234/blocked/blocked.html"));
});

test("Master key, sender isolation, and full session lifecycle work end-to-end", async () => {
    const env = createMockEnv();
    await flush();
    const pass = "Strong-Coding-Focus-Key!";

    assert.equal(env.hooks.accessLevelSet, "TRUSTED_CONTEXTS");
    assert.equal((await env.sendMsg({ action: "SETUP_MASTER_KEY", passphrase: "short" }, env.trustedSender)).success, false);
    assert.equal((await env.sendMsg({ action: "SETUP_MASTER_KEY", passphrase: pass }, env.trustedSender)).success, true);
    assert.ok(!JSON.stringify(env.storageData).includes(pass));

    const startRes = await env.sendMsg({ action: "START_FOCUS", duration: 25 }, env.trustedSender);
    assert.equal(startRes.success, true);
    assert.equal(startRes.session.schemaVersion, 2);
    assert.equal(typeof startRes.session.sessionId, "string");
    assert.equal(env.windowsMap.get(1).state, "fullscreen");

    // blocked.html only gets sanitized public session
    const pubRes = await env.sendMsg({ action: "GET_PUBLIC_SESSION" }, env.blockedPageSender);
    assert.equal(pubRes.success, true);
    assert.equal(pubRes.session.tabId, undefined);
    assert.equal((await env.sendMsg({ action: "STOP_FOCUS", passphrase: pass }, env.blockedPageSender)).success, false);

    // Pause, Resume, Stop require valid key
    assert.equal((await env.sendMsg({ action: "PAUSE_FOCUS", passphrase: "wrong" }, env.trustedSender)).success, false);
    const pauseRes = await env.sendMsg({ action: "PAUSE_FOCUS", passphrase: pass }, env.trustedSender);
    assert.equal(pauseRes.session.status, "paused");
    assert.equal(pauseRes.session.pauseReason, "manual");
    assert.ok(!env.dynamicRules.has(1001) && !env.alarms.has("focus-session-expiry"));

    const resumeRes = await env.sendMsg({ action: "RESUME_FOCUS", passphrase: pass }, env.trustedSender);
    assert.equal(resumeRes.session.status, "active");
    assert.equal(resumeRes.session.pauseReason, null);
    assert.ok(env.dynamicRules.has(1001) && env.alarms.has("focus-session-expiry"));

    const stopRes = await env.sendMsg({ action: "STOP_FOCUS", passphrase: pass }, env.trustedSender);
    assert.equal(stopRes.success, true);
    assert.equal(env.storageData.session, undefined);
    assert.equal(env.windowsMap.get(1).state, "normal");
});

test("Stage 1 SPA locking redirects disallowed routes and enforces loop guard", async () => {
    const env = createMockEnv();
    await flush();
    await env.sendMsg({ action: "SETUP_MASTER_KEY", passphrase: "SPA-Lock-Strong-Key-123" }, env.trustedSender);
    await env.sendMsg({ action: "START_FOCUS", duration: 25 }, env.trustedSender);

    // Allowed subpage passes
    assert.equal((await env.context.handleActiveNavigation({ tabId: 10, frameId: 0, url: "https://leetcode.com/problems/two-sum/submissions/", source: "webNavigation" })).redirected, false);

    // Disallowed SPA navigation redirects back
    const r1 = await env.context.handleActiveNavigation({ tabId: 10, frameId: 0, url: "https://leetcode.com/problems/add-two-numbers/", source: "webNavigation" });
    assert.equal(r1.redirected, true);
    assert.equal(r1.targetUrl, "https://leetcode.com/problems/two-sum/");

    // Immediate second call hits cooldown guard
    const r2 = await env.context.handleActiveNavigation({ tabId: 10, frameId: 0, url: "https://leetcode.com/contest/", source: "webNavigation" });
    assert.equal(r2.redirected, false);
    assert.equal(r2.cooldown, true);

    // Anti-spoof: content script cannot redirect while real tab is on allowed problem
    const spoof = await env.sendMsg({ action: "REPORT_DISALLOWED_ROUTE", url: "https://evil.com/" }, env.leetcodeSender);
    assert.equal(spoof.redirected, false);
});

test("Stage 2 tab closure rebinds when another matching tab exists, else auto-pauses", async () => {
    const env = createMockEnv();
    await flush();
    const pass = "Tab-Close-Strong-Key-123";
    await env.sendMsg({ action: "SETUP_MASTER_KEY", passphrase: pass }, env.trustedSender);
    await env.sendMsg({ action: "START_FOCUS", duration: 25 }, env.trustedSender);

    // Closing an unrelated tab is ignored
    const unrelated = await env.context.handleTabRemoved(999, { isWindowClosing: false });
    assert.equal(unrelated.action, "ignored");
    assert.equal(env.storageData.session.status, "active");

    // Add a second matching tab, then close the original tab → rebinds cleanly!
    env.tabsMap.set(20, {
        id: 20,
        windowId: 1,
        active: false,
        url: "https://www.leetcode.com/problems/two-sum/submissions/"
    });
    env.tabsMap.delete(10);
    const rebound = await env.context.handleTabRemoved(10, { isWindowClosing: false });
    assert.equal(rebound.action, "rebound");
    assert.equal(rebound.tabId, 20);
    assert.equal(env.storageData.session.tabId, 20);
    assert.equal(env.storageData.session.status, "active");
    assert.ok(env.dynamicRules.has(1001) && env.alarms.has("focus-session-expiry"));

    // Now close the LAST matching tab → auto-pauses and lifts DNR/alarm!
    env.tabsMap.delete(20);
    const paused = await env.context.handleTabRemoved(20, { isWindowClosing: false });
    assert.equal(paused.action, "paused");
    assert.equal(paused.reason, "tab_closed");
    assert.equal(env.storageData.session.status, "paused");
    assert.equal(env.storageData.session.pauseReason, "tab_closed");
    assert.ok(env.storageData.session.remainingMs > 24 * 60 * 1000);
    assert.ok(!env.dynamicRules.has(1001) && !env.dynamicRules.has(1002));
    assert.ok(!env.alarms.has("focus-session-expiry"));

    // Resuming still requires the Master Key
    assert.equal((await env.sendMsg({ action: "RESUME_FOCUS", passphrase: "wrong" }, env.trustedSender)).success, false);
    assert.equal((await env.sendMsg({ action: "RESUME_FOCUS", passphrase: pass }, env.trustedSender)).success, true);
    assert.equal(env.storageData.session.status, "active");
    assert.equal(env.storageData.session.pauseReason, null);
});

test("Stage 2 window closure rebinds across windows or auto-pauses idempotently", async () => {
    const env = createMockEnv();
    await flush();
    await env.sendMsg({ action: "SETUP_MASTER_KEY", passphrase: "Win-Close-Strong-Key-123" }, env.trustedSender);
    await env.sendMsg({ action: "START_FOCUS", duration: 25 }, env.trustedSender);

    // Add second window with matching problem
    env.windowsMap.set(2, { id: 2, state: "normal" });
    env.tabsMap.set(30, { id: 30, windowId: 2, active: true, url: "https://leetcode.com/problems/two-sum/" });
    env.tabsMap.delete(10);
    env.windowsMap.delete(1);

    const rebound = await env.context.handleWindowRemoved(1);
    assert.equal(rebound.action, "rebound");
    assert.equal(env.storageData.session.windowId, 2);
    assert.equal(env.storageData.session.tabId, 30);

    // Close window 2 firing BOTH tab removal and window removal (realistic Chrome order)
    env.tabsMap.delete(30);
    env.windowsMap.delete(2);
    const first = await env.context.handleTabRemoved(30, { isWindowClosing: true });
    const second = await env.context.handleWindowRemoved(2);
    assert.equal(first.action, "paused");
    assert.equal(first.reason, "window_closed");
    assert.equal(second.action, "ignored");
    assert.equal(env.storageData.session.status, "paused");
    assert.equal(env.storageData.session.pauseReason, "window_closed");
});

test("Stage 2 recovery migrates V1 session, rebinds stale tabId, and keeps active session on restart", async () => {
    const expiresAt = Date.now() + 15 * 60 * 1000;

    // V1 session missing schemaVersion, sessionId, pauseReason, completed; stale tabId 999
    const env = createMockEnv({
        preseed: {
            session: {
                active: true,
                status: "active",
                platform: "leetcode",
                problemSlug: "two-sum",
                tabId: 999,
                windowId: 888,
                originalWindowState: "normal",
                startedAt: Date.now() - 10 * 60 * 1000,
                durationMs: 25 * 60 * 1000,
                expiresAt: expiresAt,
                remainingMs: null
            }
        }
    });
    await flush();

    // Schema upgraded cleanly and stale tabId 999 rebound to live tab 10
    assert.equal(env.storageData.session.schemaVersion, 2);
    assert.equal(typeof env.storageData.session.sessionId, "string");
    assert.equal(env.storageData.session.tabId, 10);
    assert.equal(env.storageData.session.windowId, 1);
    assert.equal(env.alarms.get("focus-session-expiry").when, expiresAt);
    assert.ok(env.dynamicRules.has(1001) && env.dynamicRules.has(1002));
    assert.ok(env.injectedScripts.length >= 1);

    // Recovery when no matching tab exists yet (e.g., Chrome still restoring tabs) keeps session active
    const envNoTab = createMockEnv({
        preseed: {
            session: {
                active: true,
                status: "active",
                platform: "leetcode",
                problemSlug: "binary-search",
                tabId: 500,
                windowId: 500,
                originalWindowState: "normal",
                startedAt: Date.now() - 5 * 60 * 1000,
                durationMs: 25 * 60 * 1000,
                expiresAt: expiresAt,
                remainingMs: null
            }
        }
    });
    await flush();
    assert.equal(envNoTab.storageData.session.status, "active");
    assert.equal(envNoTab.alarms.get("focus-session-expiry").when, expiresAt);
    assert.ok(envNoTab.dynamicRules.has(1001) && envNoTab.dynamicRules.has(1002));
});

test("Stage 2 duplicate/expired alarm and corrupted session cleanup are safe", async () => {
    const env = createMockEnv({
        preseed: {
            session: {
                schemaVersion: 2,
                sessionId: "expired-test-id",
                active: true,
                status: "active",
                platform: "leetcode",
                problemSlug: "two-sum",
                tabId: 10,
                windowId: 1,
                originalWindowState: "normal",
                startedAt: Date.now() - 30 * 60 * 1000,
                durationMs: 25 * 60 * 1000,
                expiresAt: Date.now() - 5000,
                remainingMs: null,
                pauseReason: null,
                completed: false
            }
        }
    });
    env.windowsMap.get(1).state = "fullscreen";
    await flush();
    assert.equal(env.storageData.session, undefined);
    assert.equal(env.windowsMap.get(1).state, "normal");
    assert.ok(!env.dynamicRules.has(1001) && !env.alarms.has("focus-session-expiry"));

    // Calling stop again after already finalized is a safe no-op
    assert.equal(await env.context.stopFocusSession(), false);

    // Corrupted session cleaned safely
    const corrupt = createMockEnv({
        preseed: { session: { active: true, status: "active", problemSlug: "../evil" } },
        rules: [{ id: 1002, priority: 1, action: { type: "block" }, condition: { resourceTypes: ["main_frame"] } }]
    });
    await flush();
    assert.equal(corrupt.storageData.session, undefined);
    assert.ok(!corrupt.dynamicRules.has(1002));
});

test("Stage 3 multi-platform adapters: LeetCode, GeeksforGeeks, HackerRank", async () => {
    const env = createMockEnv();
    await flush();

    // Duplicate load of scripts/platforms.js must be safe (no SyntaxError / redeclaration)
    const platformsCode = fs.readFileSync(path.join(ROOT, "scripts/platforms.js"), "utf8");
    vm.runInContext(platformsCode, env.context, { filename: "scripts/platforms.js" });

    const P = env.context.CodingFocusPlatforms;

    // GeeksforGeeks detection & version preservation
    const gfgModern = normalize(P.getProblemIdentifier("https://www.geeksforgeeks.org/problems/kadanes-algorithm-1587115620/1"));
    assert.equal(gfgModern.platform, "geeksforgeeks");
    assert.equal(gfgModern.displayName, "GeeksforGeeks");
    assert.equal(gfgModern.problemSlug, "kadanes-algorithm-1587115620");
    assert.equal(gfgModern.lockedUrl, "https://www.geeksforgeeks.org/problems/kadanes-algorithm-1587115620/1");

    const gfgZero = normalize(P.getProblemIdentifier("https://practice.geeksforgeeks.org/problems/two-sum-01/0"));
    assert.equal(gfgZero.platform, "geeksforgeeks");
    assert.equal(gfgZero.lockedUrl, "https://www.geeksforgeeks.org/problems/two-sum-01/0");

    // Regular GFG articles and evil subdomains must be rejected
    assert.equal(P.getProblemIdentifier("https://www.geeksforgeeks.org/binary-search/"), null);
    assert.equal(P.getProblemIdentifier("https://evil.geeksforgeeks.org/problems/two-sum/1"), null);
    assert.equal(P.getProblemIdentifier("http://www.geeksforgeeks.org/problems/two-sum/1"), null);

    // HackerRank detection (standard + legacy underscore slugs)
    const hr = normalize(P.getProblemIdentifier("https://www.hackerrank.com/challenges/climbing-the-leaderboard/problem"));
    assert.equal(hr.platform, "hackerrank");
    assert.equal(hr.displayName, "HackerRank");
    assert.equal(hr.problemSlug, "climbing-the-leaderboard");
    assert.equal(hr.lockedUrl, "https://www.hackerrank.com/challenges/climbing-the-leaderboard/problem");

    const hrUnderscore = normalize(P.getProblemIdentifier("https://hackerrank.com/challenges/py_hello_world/submissions"));
    assert.equal(hrUnderscore.platform, "hackerrank");
    assert.equal(hrUnderscore.problemSlug, "py_hello_world");

    assert.equal(P.getProblemIdentifier("https://www.hackerrank.com/domains/algorithms"), null);
    assert.equal(P.getProblemIdentifier("https://evil.hackerrank.com/challenges/solve-me-first/problem"), null);

    // DNR regex checks prevent prefix collisions & isolate platforms
    const gfgRules = normalize(env.context.createNavigationRules({
        active: true,
        platform: "geeksforgeeks",
        problemSlug: "kadanes-algorithm"
    }));
    const gfgAllow = new RegExp(gfgRules.find((r) => r.id === 1001).condition.regexFilter, "i");
    assert.ok(gfgAllow.test("https://www.geeksforgeeks.org/problems/kadanes-algorithm/1"));
    assert.ok(gfgAllow.test("https://practice.geeksforgeeks.org/problems/kadanes-algorithm/0"));
    assert.ok(!gfgAllow.test("https://www.geeksforgeeks.org/problems/kadanes-algorithm-1587115620/1"));
    assert.ok(!gfgAllow.test("https://leetcode.com/problems/two-sum/"));

    const hrRules = normalize(env.context.createNavigationRules({
        active: true,
        platform: "hackerrank",
        problemSlug: "solve-me-first"
    }));
    const hrAllow = new RegExp(hrRules.find((r) => r.id === 1001).condition.regexFilter, "i");
    assert.ok(hrAllow.test("https://www.hackerrank.com/challenges/solve-me-first/problem"));
    assert.ok(hrAllow.test("https://www.hackerrank.com/challenges/solve-me-first/submissions"));
    assert.ok(hrAllow.test("https://hackerrank.com/challenges/solve-me-first/leaderboard"));
    assert.ok(!hrAllow.test("https://www.hackerrank.com/challenges/solve-me-first-2/problem"));
    assert.ok(!hrAllow.test("https://www.geeksforgeeks.org/problems/kadanes-algorithm/1"));
});

test("Stage 3 full session lifecycle on GeeksforGeeks and HackerRank (cross-platform lock)", async () => {
    const env = createMockEnv();
    await flush();
    const pass = "Multi-Platform-Strong-Key";
    await env.sendMsg({ action: "SETUP_MASTER_KEY", passphrase: pass }, env.trustedSender);

    // Start on GeeksforGeeks /0 problem
    env.tabsMap.get(10).url = "https://www.geeksforgeeks.org/problems/missing-number-in-array1416/0";
    const gfgStart = await env.sendMsg({ action: "START_FOCUS", duration: 25 }, env.trustedSender);
    assert.equal(gfgStart.success, true);
    assert.equal(gfgStart.session.platform, "geeksforgeeks");
    assert.equal(gfgStart.session.lockedUrl, "https://www.geeksforgeeks.org/problems/missing-number-in-array1416/0");

    // Cross-platform SPA navigation to LeetCode redirects back to exact GFG /0 URL
    const navToLc = await env.context.handleActiveNavigation({
        tabId: 10,
        frameId: 0,
        url: "https://leetcode.com/problems/two-sum/",
        source: "webNavigation"
    });
    assert.equal(navToLc.redirected, true);
    assert.equal(navToLc.targetUrl, "https://www.geeksforgeeks.org/problems/missing-number-in-array1416/0");

    await env.sendMsg({ action: "STOP_FOCUS", passphrase: pass }, env.trustedSender);

    // Start on HackerRank challenge & verify allowed subpages + disallowed challenge redirect
    env.tabsMap.get(10).url = "https://www.hackerrank.com/challenges/simple-array-sum/problem";
    const hrStart = await env.sendMsg({ action: "START_FOCUS", duration: 45 }, env.trustedSender);
    assert.equal(hrStart.success, true);
    assert.equal(hrStart.session.platform, "hackerrank");

    // Subpages allowed
    assert.equal((await env.context.handleActiveNavigation({
        tabId: 10,
        frameId: 0,
        url: "https://www.hackerrank.com/challenges/simple-array-sum/submissions",
        source: "webNavigation"
    })).redirected, false);

    // Switching challenge redirects back
    const navOtherHr = await env.context.handleActiveNavigation({
        tabId: 10,
        frameId: 0,
        url: "https://www.hackerrank.com/challenges/compare-the-triplets/problem",
        source: "webNavigation"
    });
    assert.equal(navOtherHr.redirected, true);
    assert.equal(navOtherHr.targetUrl, "https://www.hackerrank.com/challenges/simple-array-sum/problem");

    // Closing last HackerRank tab auto-pauses cleanly
    env.tabsMap.delete(10);
    const paused = await env.context.handleTabRemoved(10, { isWindowClosing: false });
    assert.equal(paused.action, "paused");
    assert.equal(paused.reason, "tab_closed");
    assert.ok(!env.dynamicRules.has(1001) && !env.alarms.has("focus-session-expiry"));
});

test("Stage 4 custom durations, preferences, notifications, break reminder, and completed event", async () => {
    const env = createMockEnv();
    await flush();
    const pass = "Stage-Four-Strong-Key-99";
    await env.sendMsg({ action: "SETUP_MASTER_KEY", passphrase: pass }, env.trustedSender);

    // Invalid custom durations rejected (0, negative, >24h, NaN, Infinity, non-number)
    for (const bad of [0, -10, 1441, Infinity, NaN, "30", null]) {
        const res = await env.sendMsg({ action: "START_FOCUS", duration: bad }, env.trustedSender);
        assert.equal(res.success, false, `Should reject duration: ${bad}`);
    }

    // Valid decimal & long custom durations accepted (e.g. 1.5 min and 300 min)
    const decStart = await env.sendMsg({ action: "START_FOCUS", duration: 1.5 }, env.trustedSender);
    assert.equal(decStart.success, true);
    assert.equal(decStart.session.durationMs, 90000);
    await env.sendMsg({ action: "STOP_FOCUS", passphrase: pass }, env.trustedSender);

    const longStart = await env.sendMsg({ action: "START_FOCUS", duration: 300 }, env.trustedSender);
    assert.equal(longStart.success, true);
    assert.equal(longStart.session.durationMs, 300 * 60 * 1000);
    await env.sendMsg({ action: "STOP_FOCUS", passphrase: pass }, env.trustedSender);

    // Enable break reminder & notifications
    const prefRes = await env.sendMsg({
        action: "SAVE_PREFERENCES",
        preferences: { notificationsEnabled: true, breakReminderEnabled: true }
    }, env.trustedSender);
    assert.equal(prefRes.success, true);
    assert.equal(prefRes.preferences.notificationsEnabled, true);
    assert.equal(prefRes.preferences.breakReminderEnabled, true);

    // Content script can toggle timer expanded mode (boolean only)
    assert.equal((await env.sendMsg({ action: "SAVE_TIMER_EXPANDED", expanded: "yes" }, env.leetcodeSender)).success, false);
    const expRes = await env.sendMsg({ action: "SAVE_TIMER_EXPANDED", expanded: true }, env.leetcodeSender);
    assert.equal(expRes.success, true);
    assert.equal(expRes.timerExpanded, true);
    const posRes = await env.sendMsg({ action: "GET_TIMER_POSITION" }, env.leetcodeSender);
    assert.equal(posRes.timerExpanded, true);

    // Start valid custom 1-minute session
    const s1 = await env.sendMsg({ action: "START_FOCUS", duration: 1 }, env.trustedSender);
    assert.equal(s1.success, true);
    assert.equal(s1.session.durationMs, 60000);

    // Manual stop must NOT send completion notification or break reminder
    await env.sendMsg({ action: "STOP_FOCUS", passphrase: pass }, env.trustedSender);
    assert.equal(env.notifications.length, 0);
    assert.ok(!env.alarms.has("focus-break-reminder"));

    // Start valid custom 35-minute session and let alarm expire naturally
    const s2 = await env.sendMsg({ action: "START_FOCUS", duration: 35 }, env.trustedSender);
    assert.equal(s2.success, true);
    env.storageData.session.expiresAt = Date.now() - 500;
    await env.context.handleSessionAlarm({ name: "focus-session-expiry" });

    assert.equal(env.storageData.session, undefined);
    assert.equal(env.notifications.length, 1);
    assert.equal(env.notifications[0].options.title, "Focus session complete!");
    assert.ok(env.sentTabMessages.some((m) => m.msg.action === "SESSION_COMPLETED"));
    assert.ok(env.alarms.has("focus-break-reminder"));

    // Break reminder alarm fires notification
    await env.context.handleSessionAlarm({ name: "focus-break-reminder" });
    assert.equal(env.notifications.length, 2);
    assert.equal(env.notifications[1].options.title, "Break is over");

    // Starting a fresh session clears leftover break reminder
    await env.sendMsg({ action: "START_FOCUS", duration: 25 }, env.trustedSender);
    assert.ok(!env.alarms.has("focus-break-reminder"));
});

test("Stage 5 analytics excludes paused time, caps late wake-up, deduplicates, and computes streaks", async () => {
    const env = createMockEnv();
    await flush();
    const pass = "Stage-Five-Strong-Key-99";
    await env.sendMsg({ action: "SETUP_MASTER_KEY", passphrase: pass }, env.trustedSender);

    // Content script & blocked.html strictly blocked from analytics
    assert.equal((await env.sendMsg({ action: "GET_ANALYTICS" }, env.leetcodeSender)).success, false);
    assert.equal((await env.sendMsg({ action: "CLEAR_ANALYTICS" }, env.leetcodeSender)).success, false);
    assert.equal((await env.sendMsg({ action: "GET_ANALYTICS" }, env.blockedPageSender)).success, false);

    // Active 10m -> paused 30m -> resumed 15m -> late wake-up 2h after expiry => MUST record 25m only!
    const t0 = new Date(2026, 11, 25, 10, 0, 0, 0).getTime();
    const session = {
        schemaVersion: 2,
        sessionId: "analytics-pause-test",
        active: true,
        status: "active",
        platform: "leetcode",
        problemSlug: "two-sum",
        durationMs: 25 * 60 * 1000,
        startedAt: t0,
        expiresAt: t0 + 25 * 60 * 1000,
        accumulatedFocusMs: 0,
        activeSegmentStartedAt: t0
    };
    // Simulate pause after 10 min
    const pauseAt = t0 + 10 * 60 * 1000;
    const paused = {
        ...session,
        status: "paused",
        expiresAt: null,
        remainingMs: 15 * 60 * 1000,
        accumulatedFocusMs: env.context.calculateFocusedMs(session, pauseAt),
        activeSegmentStartedAt: null
    };
    assert.equal(paused.accumulatedFocusMs, 10 * 60 * 1000);

    // Simulate resume 30 min later, then expiry wake-up 2 hours past expiresAt
    const resumeAt = pauseAt + 30 * 60 * 1000;
    const resumed = {
        ...paused,
        status: "active",
        activeSegmentStartedAt: resumeAt,
        expiresAt: resumeAt + 15 * 60 * 1000
    };
    const lateWakeAt = resumed.expiresAt + 2 * 60 * 60 * 1000;
    assert.equal(env.context.calculateFocusedMs(resumed, lateWakeAt), 25 * 60 * 1000);

    // Record once, then verify duplicate sessionId is ignored
    await env.context.recordSessionOutcome(resumed, "completed", lateWakeAt);
    await env.context.recordSessionOutcome(resumed, "completed", lateWakeAt);
    assert.equal(env.storageData.analyticsHistory.length, 1);

    // Corrupted outcome must NOT be recorded
    await env.context.recordSessionOutcome({ sessionId: "bad-1", platform: "leetcode", problemSlug: "x" }, "corrupted", lateWakeAt);
    assert.equal(env.storageData.analyticsHistory.length, 1);

    // Record yesterday completed, 2 days ago completed, 4 days ago completed, today interrupted
    const dToday = env.context.getLocalDateKey(t0);
    const dYesterday = env.context.addLocalDays(dToday, -1);
    const dTwoAgo = env.context.addLocalDays(dToday, -2);
    const dFourAgo = env.context.addLocalDays(dToday, -4);
    const dTenAgo = env.context.addLocalDays(dToday, -10);

    const history = [
        { sessionId: "s-today-done", platform: "leetcode", problemSlug: "two-sum", outcome: "completed", focusedMs: 25 * 60000, endedAt: t0, localDateKey: dToday },
        { sessionId: "s-today-stop", platform: "hackerrank", problemSlug: "simple-array-sum", outcome: "interrupted", focusedMs: 10 * 60000, endedAt: t0, localDateKey: dToday },
        { sessionId: "s-yest", platform: "geeksforgeeks", problemSlug: "kadanes", outcome: "completed", focusedMs: 20 * 60000, endedAt: t0, localDateKey: dYesterday },
        { sessionId: "s-two", platform: "leetcode", problemSlug: "3sum", outcome: "completed", focusedMs: 30 * 60000, endedAt: t0, localDateKey: dTwoAgo },
        { sessionId: "s-four", platform: "leetcode", problemSlug: "lru-cache", outcome: "completed", focusedMs: 40 * 60000, endedAt: t0, localDateKey: dFourAgo },
        { sessionId: "s-ten", platform: "leetcode", problemSlug: "old-prob", outcome: "completed", focusedMs: 50 * 60000, endedAt: t0, localDateKey: dTenAgo }
    ];

    const summary = normalize(env.context.computeAnalyticsSummary(history, t0));
    assert.equal(summary.todayFocusMs, 35 * 60000);
    assert.equal(summary.weekFocusMs, 125 * 60000);
    assert.equal(summary.totalFocusMs, 175 * 60000);
    assert.equal(summary.completedCount, 5);
    assert.equal(summary.interruptedCount, 1);
    assert.equal(summary.currentStreakDays, 3); // today + yesterday + 2 days ago
    assert.equal(summary.bestStreakDays, 3);
    assert.equal(summary.recentSessions.length, 5);

    // Rolling cap of 200 entries enforced
    const many = Array.from({ length: 205 }, (_, i) => ({
        sessionId: `cap-${i}`,
        platform: "leetcode",
        problemSlug: "two-sum",
        outcome: "completed",
        focusedMs: 60000,
        endedAt: t0,
        localDateKey: dToday
    }));
    await env.context.saveAnalyticsHistory(many);
    await env.context.recordSessionOutcome(
        { sessionId: "cap-new", platform: "leetcode", problemSlug: "two-sum", status: "paused", durationMs: 60000, accumulatedFocusMs: 60000 },
        "completed",
        t0
    );
    assert.equal(env.storageData.analyticsHistory.length, 200);
    assert.equal(env.storageData.analyticsHistory[0].sessionId, "cap-new");

    // Clear Stats via trusted message clears storage completely
    const clearRes = await env.sendMsg({ action: "CLEAR_ANALYTICS" }, env.trustedSender);
    assert.equal(clearRes.success, true);
    assert.equal(clearRes.summary.totalFocusMs, 0);
    assert.equal(env.storageData.analyticsHistory, undefined);
});

test("Stage 6 changeMasterKey enforces idle session, rotates salt, and blocks untrusted senders", async () => {
    const env = createMockEnv();
    await flush();

    const m = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
    assert.equal(m.version, "2.0.0");

    const oldKey = "Initial-Master-Key-2026!";
    const newKey = "Updated-Master-Key-2027!";
    await env.sendMsg({ action: "SETUP_MASTER_KEY", passphrase: oldKey }, env.trustedSender);
    const oldSalt = env.storageData.masterKey.salt;
    const oldVerifier = env.storageData.masterKey.verifier;

    // Content script & blocked.html strictly rejected
    assert.equal((await env.sendMsg({ action: "CHANGE_MASTER_KEY", currentPassphrase: oldKey, newPassphrase: newKey }, env.leetcodeSender)).success, false);
    assert.equal((await env.sendMsg({ action: "CHANGE_MASTER_KEY", currentPassphrase: oldKey, newPassphrase: newKey }, env.blockedPageSender)).success, false);

    // Rejected during active session
    await env.sendMsg({ action: "START_FOCUS", duration: 25 }, env.trustedSender);
    assert.equal((await env.sendMsg({ action: "CHANGE_MASTER_KEY", currentPassphrase: oldKey, newPassphrase: newKey }, env.trustedSender)).success, false);

    // Rejected during paused session
    await env.sendMsg({ action: "PAUSE_FOCUS", passphrase: oldKey }, env.trustedSender);
    assert.equal((await env.sendMsg({ action: "CHANGE_MASTER_KEY", currentPassphrase: oldKey, newPassphrase: newKey }, env.trustedSender)).success, false);

    // Stop session cleanly -> now idle
    await env.sendMsg({ action: "STOP_FOCUS", passphrase: oldKey }, env.trustedSender);

    // Reject wrong current key, short new key, and same key
    assert.equal((await env.sendMsg({ action: "CHANGE_MASTER_KEY", currentPassphrase: "wrong-old-key", newPassphrase: newKey }, env.trustedSender)).success, false);
    assert.equal((await env.sendMsg({ action: "CHANGE_MASTER_KEY", currentPassphrase: oldKey, newPassphrase: "short" }, env.trustedSender)).success, false);
    assert.equal((await env.sendMsg({ action: "CHANGE_MASTER_KEY", currentPassphrase: oldKey, newPassphrase: oldKey }, env.trustedSender)).success, false);

    // Succeeds when idle with valid current + new keys, rotates salt & verifier, never stores plaintext
    const changeRes = await env.sendMsg({ action: "CHANGE_MASTER_KEY", currentPassphrase: oldKey, newPassphrase: newKey }, env.trustedSender);
    assert.equal(changeRes.success, true);
    assert.notEqual(env.storageData.masterKey.salt, oldSalt);
    assert.notEqual(env.storageData.masterKey.verifier, oldVerifier);
    assert.ok(!JSON.stringify(env.storageData).includes(oldKey));
    assert.ok(!JSON.stringify(env.storageData).includes(newKey));

    // Old key fails, new key works on protected action
    await env.sendMsg({ action: "START_FOCUS", duration: 25 }, env.trustedSender);
    assert.equal((await env.sendMsg({ action: "STOP_FOCUS", passphrase: oldKey }, env.trustedSender)).success, false);
    assert.equal((await env.sendMsg({ action: "STOP_FOCUS", passphrase: newKey }, env.trustedSender)).success, true);
});

test("Static security check across all extension JS files", () => {
    const files = [
        "background/service-worker.js",
        "scripts/platforms.js",
        "scripts/storage.js",
        "scripts/analytics.js",
        "scripts/security.js",
        "scripts/focus.js",
        "content/floating-timer.js",
        "popup/popup.js",
        "blocked/blocked.js"
    ];
    for (const rel of files) {
        const content = fs.readFileSync(path.join(ROOT, rel), "utf8");
        assert.ok(!/\beval\s*\(/.test(content), `Found eval in ${rel}`);
        assert.ok(!/\bnew\s+Function\b/.test(content), `Found new Function in ${rel}`);
        assert.ok(!/\.innerHTML\s*=/.test(content), `Found innerHTML in ${rel}`);
        assert.ok(
            !/https?:\/\/(?!(?:www\.)?(?:leetcode\.com|geeksforgeeks\.org|hackerrank\.com)|practice\.geeksforgeeks\.org|\(www\\\\\.\)\?(?:leetcode|hackerrank)|\(www\\\\\.\|practice\\\\\.\)\?geeksforgeeks)/.test(content),
            `Unexpected URL in ${rel}`
        );
    }
});
