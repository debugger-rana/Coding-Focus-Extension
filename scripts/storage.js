async function saveSession(session) {
    await chrome.storage.local.set({
        session: session
    });
}

async function getSession() {
    const result = await chrome.storage.local.get("session");
    return result.session || null;
}

async function clearSession(){
    await chrome.storage.local.remove("session");
}