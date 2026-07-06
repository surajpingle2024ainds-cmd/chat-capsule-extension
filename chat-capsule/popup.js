document.getElementById("openPanel").addEventListener("click", async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id) return;
  try {
    await chrome.tabs.sendMessage(tab.id, { type: "TOGGLE_PANEL" });
  } catch {
    // content script may not be injected yet (e.g. chrome:// pages) — inject then retry
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
      await chrome.scripting.insertCSS({ target: { tabId: tab.id }, files: ["overlay.css"] });
      await chrome.tabs.sendMessage(tab.id, { type: "TOGGLE_PANEL" });
    } catch (err) {
      alert("Couldn't open the panel on this page: " + err.message);
    }
  }
  window.close();
});

document.getElementById("openViewer").addEventListener("click", () => {
  chrome.tabs.create({ url: chrome.runtime.getURL("viewer.html") });
  window.close();
});

// ---------- per-site enable/disable toggle ----------
// Keep this in sync with DEFAULT_ALLOWED_HOSTS in content.js.
const DEFAULT_ALLOWED_HOSTS = [
  "chatgpt.com", "chat.openai.com", "claude.ai", "gemini.google.com",
  "perplexity.ai", "poe.com", "you.com", "copilot.microsoft.com",
];

async function getCurrentTabHostname() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.url) return null;
  try {
    return new URL(tab.url).hostname.replace(/^www\./, "");
  } catch {
    return null; // e.g. chrome:// or other non-standard URLs
  }
}

(async () => {
  const hostname = await getCurrentTabHostname();
  const toggle = document.getElementById("siteToggle");
  const label = document.getElementById("siteToggleLabel");
  const hint = document.getElementById("siteToggleHint");

  if (!hostname) {
    // Nothing meaningful to toggle on chrome:// pages, the Web Store, etc.
    toggle.disabled = true;
    hint.textContent = "Not available on this page.";
    return;
  }

  const isDefaultAllowed = DEFAULT_ALLOWED_HOSTS.some((h) => hostname === h || hostname.endsWith("." + h));
  const key = isDefaultAllowed ? "capsule_disabled_" + hostname : "capsule_enabled_" + hostname;
  const stored = await chrome.storage.local.get(key);

  if (isDefaultAllowed) {
    label.textContent = "Disable on this site";
    toggle.checked = !!stored[key]; // checked = disabled
  } else {
    label.textContent = "Enable on this site";
    toggle.checked = !!stored[key]; // checked = enabled
  }

  toggle.addEventListener("change", async () => {
    await chrome.storage.local.set({ [key]: toggle.checked });
    hint.textContent = "Reload " + hostname + " for this to take effect.";
  });
})();