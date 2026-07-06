// Chat Capsule - background service worker
// Handles opening the viewer tab with an imported capsule, and passes
// popup toggle requests to the active tab's content script.

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === "OPEN_VIEWER" && msg.capsule) {
    chrome.storage.local.set({ capsule_pending: msg.capsule }, () => {
      if (chrome.runtime.lastError) {
        console.error("Chat Capsule: failed to stash capsule:", chrome.runtime.lastError.message);
        return;
      }
      chrome.tabs.create({ url: chrome.runtime.getURL("viewer.html") });
    });
    // No async sendResponse is used here, so we don't return true — the
    // message channel doesn't need to be kept open.
  }
});