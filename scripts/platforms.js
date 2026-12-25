(() => {
    // Guard against duplicate injection when loaded by both content_scripts and scripting.executeScript
    if (globalThis.CodingFocusPlatforms) {
        return;
    }

    const STANDARD_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
    const HACKERRANK_SLUG_PATTERN = /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/;
    const GFG_VERSION_PATTERN = /^[0-9]+$/;

    function parseHttpsUrl(urlString) {
        if (typeof urlString !== "string") {
            return null;
        }
        let parsed;
        try {
            parsed = new URL(urlString);
        } catch {
            return null;
        }
        if (parsed.protocol !== "https:") {
            return null;
        }
        return parsed;
    }

    const PLATFORM_ADAPTERS = {
        leetcode: {
            id: "leetcode",
            displayName: "LeetCode",
            homeUrl: "https://leetcode.com/",
            hosts: new Set(["leetcode.com", "www.leetcode.com"]),
            pathPrefix: "problems",
            slugPattern: STANDARD_SLUG_PATTERN,
            matchPatterns: [
                "https://leetcode.com/problems/*",
                "https://www.leetcode.com/problems/*"
            ],
            buildCanonicalUrl(slug) {
                return `https://leetcode.com/problems/${slug}/`;
            },
            buildAllowRegex(slug) {
                return `^https://(www\\.)?leetcode\\.com/problems/${slug}([/?#]|$)`;
            }
        },
        geeksforgeeks: {
            id: "geeksforgeeks",
            displayName: "GeeksforGeeks",
            homeUrl: "https://www.geeksforgeeks.org/",
            hosts: new Set([
                "geeksforgeeks.org",
                "www.geeksforgeeks.org",
                "practice.geeksforgeeks.org"
            ]),
            pathPrefix: "problems",
            slugPattern: STANDARD_SLUG_PATTERN,
            matchPatterns: [
                "https://geeksforgeeks.org/problems/*",
                "https://www.geeksforgeeks.org/problems/*",
                "https://practice.geeksforgeeks.org/problems/*"
            ],
            buildCanonicalUrl(slug, pathParts) {
                // Preserve GFG numeric version suffix (e.g., /0 or /1) when present
                const version =
                    Array.isArray(pathParts) &&
                    pathParts[2] &&
                    GFG_VERSION_PATTERN.test(pathParts[2])
                        ? pathParts[2]
                        : "1";
                return `https://www.geeksforgeeks.org/problems/${slug}/${version}`;
            },
            buildAllowRegex(slug) {
                return `^https://(www\\.|practice\\.)?geeksforgeeks\\.org/problems/${slug}([/?#]|$)`;
            }
        },
        hackerrank: {
            id: "hackerrank",
            displayName: "HackerRank",
            homeUrl: "https://www.hackerrank.com/",
            hosts: new Set(["hackerrank.com", "www.hackerrank.com"]),
            pathPrefix: "challenges",
            slugPattern: HACKERRANK_SLUG_PATTERN,
            matchPatterns: [
                "https://hackerrank.com/challenges/*",
                "https://www.hackerrank.com/challenges/*"
            ],
            buildCanonicalUrl(slug) {
                return `https://www.hackerrank.com/challenges/${slug}/problem`;
            },
            buildAllowRegex(slug) {
                return `^https://(www\\.)?hackerrank\\.com/challenges/${slug}([/?#]|$)`;
            }
        }
    };

    const ADAPTER_LIST = Object.values(PLATFORM_ADAPTERS);

    function getPlatformAdapter(platform) {
        if (typeof platform !== "string") {
            return null;
        }
        return PLATFORM_ADAPTERS[platform] || null;
    }

    function getPlatformDisplayName(platform) {
        const adapter = getPlatformAdapter(platform);
        return adapter ? adapter.displayName : "Coding Platform";
    }

    function getPlatformHomeUrl(platform) {
        const adapter = getPlatformAdapter(platform);
        return adapter ? adapter.homeUrl : "https://leetcode.com/";
    }

    function isValidProblemSlug(platform, slug) {
        const adapter = getPlatformAdapter(platform);
        if (!adapter || typeof slug !== "string") {
            return false;
        }
        return adapter.slugPattern.test(slug);
    }

    function detectPlatform(urlString) {
        const url = parseHttpsUrl(urlString);
        if (!url) {
            return null;
        }
        const host = url.hostname.toLowerCase();
        for (const adapter of ADAPTER_LIST) {
            if (adapter.hosts.has(host)) {
                return adapter.id;
            }
        }
        return null;
    }

    function getProblemIdentifier(urlString) {
        const url = parseHttpsUrl(urlString);
        if (!url) {
            return null;
        }
        const host = url.hostname.toLowerCase();
        const parts = url.pathname.split("/").filter(Boolean);
        if (parts.length < 2) {
            return null;
        }

        for (const adapter of ADAPTER_LIST) {
            if (!adapter.hosts.has(host)) {
                continue;
            }
            if (parts[0].toLowerCase() !== adapter.pathPrefix) {
                return null;
            }
            const slug = parts[1].toLowerCase();
            if (!adapter.slugPattern.test(slug)) {
                return null;
            }
            return {
                platform: adapter.id,
                displayName: adapter.displayName,
                problemSlug: slug,
                lockedUrl: adapter.buildCanonicalUrl(slug, parts)
            };
        }

        return null;
    }

    function validateCurrentRoute(urlString, session) {
        if (!session || session.active !== true) {
            return false;
        }
        const adapter = getPlatformAdapter(session.platform);
        if (!adapter || !adapter.slugPattern.test(session.problemSlug || "")) {
            return false;
        }
        const parsed = getProblemIdentifier(urlString);
        return Boolean(
            parsed &&
            parsed.platform === session.platform &&
            parsed.problemSlug === session.problemSlug
        );
    }

    function isAllowedSubpage(urlString, session) {
        return validateCurrentRoute(urlString, session);
    }

    function getAllowRegex(session) {
        if (!session || session.active !== true) {
            return null;
        }
        const adapter = getPlatformAdapter(session.platform);
        if (!adapter || !adapter.slugPattern.test(session.problemSlug || "")) {
            return null;
        }
        return adapter.buildAllowRegex(session.problemSlug);
    }

    function getLockedProblemUrl(session) {
        if (!session || session.active !== true) {
            return null;
        }
        const adapter = getPlatformAdapter(session.platform);
        if (!adapter || !adapter.slugPattern.test(session.problemSlug || "")) {
            return null;
        }
        // Prefer stored lockedUrl only if it strictly passes route validation (e.g., GFG /0 vs /1)
        if (
            typeof session.lockedUrl === "string" &&
            validateCurrentRoute(session.lockedUrl, session)
        ) {
            return session.lockedUrl;
        }
        return adapter.buildCanonicalUrl(session.problemSlug);
    }

    function getAllContentMatchPatterns() {
        const patterns = [];
        for (const adapter of ADAPTER_LIST) {
            patterns.push(...adapter.matchPatterns);
        }
        return patterns;
    }

    globalThis.CodingFocusPlatforms = {
        getPlatformAdapter,
        getPlatformDisplayName,
        getPlatformHomeUrl,
        isValidProblemSlug,
        detectPlatform,
        getProblemIdentifier,
        validateCurrentRoute,
        isAllowedSubpage,
        getAllowRegex,
        getLockedProblemUrl,
        getAllContentMatchPatterns
    };
})();
