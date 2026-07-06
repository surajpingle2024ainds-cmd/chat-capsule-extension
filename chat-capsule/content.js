// Chat Capsule - content script
// Injected into every page. Builds a floating launcher + overlay panel that lets
// the user auto-detect chat turns, manually pick any element, track "new this
// session" files, and export/import a compressed capsule.

(() => {
  if (window.__capsuleExtInjected) return;
  window.__capsuleExtInjected = true;

  const HOST_KEY = "capsule_baseline_" + location.hostname;
  const ROOT_CLASS = "capsule-ext-root";

  // ---------- utilities ----------

  function hashText(str) {
    // simple FNV-1a, good enough for fingerprinting, not cryptographic
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = (h * 0x01000193) >>> 0;
    }
    return h.toString(16);
  }

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  async function gzipCompressToBase64(str) {
    const stream = new Blob([str]).stream().pipeThrough(new CompressionStream("gzip"));
    const buf = await new Response(stream).arrayBuffer();
    return arrayBufferToBase64(buf);
  }

  function arrayBufferToBase64(buf) {
    let binary = "";
    const bytes = new Uint8Array(buf);
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  // ---------- detection ----------

  // Ordered so that STRUCTURAL wrappers (which reliably contain every turn,
  // regardless of role) are tried before role-specific guesses. This matters
  // because each entry below is itself a comma-joined OR selector: if the
  // role-specific list matched first and one of its guessed class names
  // (e.g. an assistant-side class) doesn't actually exist on a given site,
  // querySelectorAll still finds >=2 nodes from the *other* role alone, and
  // detectTurns() would return immediately -- silently capturing only one
  // side of the conversation. Trying the structural selectors first avoids
  // that failure mode.
  const TURN_SELECTORS = [
    '[role="article"]',
    "article",
    '[data-test-render-count]',
    '[data-testid="user-message"], .font-claude-message, [data-testid="conversation-turn"]',
    'main [class*="message"]',
  ];

  const FILE_SELECTORS = [
    "pre code",
    "a[download]",
    'a[href$=".pdf"], a[href$=".csv"], a[href$=".zip"], a[href$=".docx"], a[href$=".xlsx"]',
    '[class*="artifact"]',
    '[data-testid*="attachment"]',
    "img",
  ];

  // Regions that are almost never part of the actual conversation content --
  // site navigation, footers, ads, sidebars. Excluding these cuts down on
  // false positives like a nav logo or a footer PDF link being captured as
  // a "file" from the chat.
  const CHROME_SELECTOR =
    'nav, header, footer, aside, [role="navigation"], [role="banner"], [role="contentinfo"], [class*="sidebar" i], [class*="advert" i], [id*="advert" i]';

  function inPageChrome(node) {
    return node.closest(CHROME_SELECTOR) !== null;
  }

  // Elements matching this are visually hidden (screen-reader-only) or are
  // transient/duplicate accessibility announcements. Chrome's .innerText
  // still counts this text as "rendered," so without filtering it out, a
  // turn's captured text ends up prefixed with a duplicate heading (e.g. a
  // sr-only "You said: ..." / "Claude responded: ..." label) and peppered
  // with repeated status-pill text (e.g. a role="status" live region that
  // restates a visible tool-call summary). Neither is part of the actual
  // visible message.
  const HIDDEN_TEXT_SELECTOR = '.sr-only, [aria-hidden="true"], [role="status"]';



  // Walks the DOM converting a small set of formatting-bearing tags into
  // lightweight markdown (bold, italic, inline code, fenced code blocks,
  // links, list items), while skipping sr-only/status noise entirely. This
  // replaces plain innerText-style extraction, which flattened all
  // formatting and lost things like which text was actually code vs prose.
  function nodeToMarkdown(node, root) {
    if (node.nodeType === 3) return node.nodeValue; // TEXT_NODE
    if (node.nodeType !== 1) return ""; // not an ELEMENT_NODE
    if (node.matches && node.matches(HIDDEN_TEXT_SELECTOR)) return "";

    const tag = node.tagName;
    if (tag === "PRE") {
      const codeText = node.textContent.trim();
      return codeText ? `\n\n\`\`\`\n${codeText}\n\`\`\`\n\n` : "";
    }

    const inner = Array.from(node.childNodes)
      .map((c) => nodeToMarkdown(c, root))
      .join("");

    switch (tag) {
      case "STRONG":
      case "B":
        return inner.trim() ? `**${inner.trim()}**` : "";
      case "EM":
      case "I":
        return inner.trim() ? `*${inner.trim()}*` : "";
      case "CODE":
        // code inside <pre> is already handled by the PRE branch above
        return node.closest("pre") ? inner : inner.trim() ? `\`${inner.trim()}\`` : "";
      case "A": {
        const href = node.getAttribute("href");
        const label = inner.trim();
        return href && label ? `[${label}](${href})` : label;
      }
      case "LI":
        return inner.trim() ? `\n- ${inner.trim()}` : "";
      case "BR":
        return "\n";
      case "P":
      case "DIV":
      case "H1":
      case "H2":
      case "H3":
      case "H4":
      case "H5":
      case "H6":
      case "BLOCKQUOTE":
      case "UL":
      case "OL":
      case "TR":
        return inner.trim() ? `\n\n${inner.trim()}\n\n` : "";
      default:
        return inner;
    }
  }

  function extractFormattedText(root) {
    const raw = nodeToMarkdown(root, root);
    // Code fences must keep their exact internal whitespace (indentation
    // matters), so pull them out before the prose whitespace-cleanup pass
    // below, then splice them back in verbatim.
    const codeBlocks = [];
    const withPlaceholders = raw.replace(/```[\s\S]*?```/g, (match) => {
      codeBlocks.push(match);
      return `\u0000CODEBLOCK${codeBlocks.length - 1}\u0000`;
    });
    const paragraphs = withPlaceholders
      .split(/\n{2,}/)
      .map((p) => p.replace(/[ \t]+/g, " ").trim())
      .filter(Boolean);
    return paragraphs
      .join("\n\n")
      .replace(/\u0000CODEBLOCK(\d+)\u0000/g, (_, idx) => codeBlocks[Number(idx)]);
  }

  // A pasted CAPSULE1 string left sitting in the chat's own text (e.g. you
  // paste one into the compose box) is legitimate page text, but it's noise
  // for capture purposes -- it's not a real conversational turn, and if
  // re-captured into a new capsule you get capsules-inside-capsules. Skip it.
  function isCapsuleNoise(text) {
    return /^CAPSULE1:/.test(text.trim());
  }

  function guessRole(node) {
    // Structural selectors (e.g. [role="article"]) usually wrap a turn
    // without carrying any role hint themselves -- the "user" vs "assistant"
    // signal lives on a descendant. So check the node itself first, then
    // fall back to scanning its descendants for the same signal.
    const ownSig = (node.className + " " + (node.getAttribute("data-testid") || "")).toLowerCase();
    const role = classifyBySignature(ownSig);
    if (role !== "unknown") return role;

    const descendants = node.querySelectorAll("[class], [data-testid]");
    for (const d of descendants) {
      const sig = (d.className + " " + (d.getAttribute("data-testid") || "")).toLowerCase();
      const r = classifyBySignature(sig);
      if (r !== "unknown") return r;
    }
    return "unknown";
  }

  function classifyBySignature(sig) {
    if (sig.includes("user")) return "user";
    if (sig.includes("assistant") || sig.includes("claude") || sig.includes("bot") || sig.includes("model")) return "assistant";
    return "unknown";
  }

  function detectTurns() {
    for (const sel of TURN_SELECTORS) {
      const nodes = Array.from(document.querySelectorAll(sel)).filter(
        (n) => n.closest("." + ROOT_CLASS) === null && n.innerText && n.innerText.trim().length > 0
      );
      if (nodes.length >= 2) {
        return nodes
          .map((n, i) => {
            const text = extractFormattedText(n);
            return { node: n, type: "message", role: guessRole(n), text, fingerprint: hashText(text.slice(0, 500) + i) };
          })
          .filter((t) => t.text && !isCapsuleNoise(t.text));
      }
    }
    return [];
  }

  const MAX_EMBED_BYTES = 3 * 1024 * 1024; // 3MB cap per image, keeps capsules a reasonable size

  function blobToDataURL(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error || new Error("FileReader failed"));
      reader.readAsDataURL(blob);
    });
  }

  // embed=true attempts to fetch real image bytes and inline them as a data
  // URL, so the capsule contains the actual file rather than just a src
  // reference (which breaks once the page/session is gone). This is
  // best-effort: cross-origin images without permissive CORS headers will
  // fail to fetch and silently fall back to reference-only. embed=false
  // skips fetching entirely -- used when only fingerprints are needed (e.g.
  // marking a session baseline), so we don't burn bandwidth for no reason.
  async function detectFiles(embed = true, excludeRoots = []) {
    // gather raw candidates first, per selector, keeping the matched node
    const candidates = [];
    for (const sel of FILE_SELECTORS) {
      document.querySelectorAll(sel).forEach((n) => {
        if (n.closest("." + ROOT_CLASS)) return;
        if (inPageChrome(n)) return;
        // If this node lives inside a turn we've already captured as a
        // message, skip it -- e.g. a <pre><code> block inside a chat turn
        // is already embedded as a fenced code block in that turn's text
        // via nodeToMarkdown(), so capturing it again separately would
        // duplicate it.
        if (excludeRoots.some((root) => root.contains(n))) return;
        candidates.push({ node: n, sel });
      });
    }

    // dedupe nested matches: if node A contains node B, drop A and keep only
    // B (the more specific one) — this is what caused triplicated
    // artifact-card captures, since a parent's text is a superset of its child's
    const finalCandidates = candidates.filter(
      (c) => !candidates.some((other) => other.node !== c.node && c.node.contains(other.node))
    );

    const seen = new Set();
    const out = [];
    for (const { node: n } of finalCandidates) {
      let label, content, kind;
      if (n.tagName === "IMG") {
        const w = n.naturalWidth || n.width || 0;
        const h = n.naturalHeight || n.height || 0;
        if (!n.src) continue;
        if (w && h && (w < 32 || h < 32)) continue; // skip tiny icons/avatars, not real content
        kind = "image";
        label = n.alt || n.src.split("/").pop() || "image";
        content = n.src;
      } else if (n.tagName === "A") {
        kind = "link";
        label = n.textContent.trim().slice(0, 80) || n.href;
        content = n.href;
      } else if (n.matches("pre code, code")) {
        kind = "code";
        const text = (n.innerText || n.textContent || "").trim();
        if (text.length < 20) continue; // skip tiny inline code
        label = (n.className.match(/language-(\w+)/) || [, "text"])[1] + " snippet";
        content = text;
      } else {
        // artifact/attachment card or generic block: use clean visible text,
        // never raw HTML (avoids scooping up icon/button markup)
        kind = "attachment";
        const text = (n.innerText || n.textContent || "").replace(/\s+/g, " ").trim();
        if (!text || text.length < 2) continue;
        if (isCapsuleNoise(text)) continue;
        label = text.slice(0, 80);
        content = text;
      }
      const fp = hashText(kind + ":" + content.slice(0, 500));
      if (seen.has(fp)) continue;
      seen.add(fp);

      const item = { node: n, type: "file", kind, label, content, fingerprint: fp };

      if (embed && kind === "image") {
        try {
          const resp = await fetch(content, { mode: "cors" });
          if (!resp.ok) throw new Error("fetch failed: " + resp.status);
          const blob = await resp.blob();
          if (blob.size > MAX_EMBED_BYTES) throw new Error("image too large to embed");
          item.dataUrl = await blobToDataURL(blob);
          item.embedded = true;
        } catch (e) {
          // Most commonly a CORS restriction on the source site. Fall back
          // to reference-only rather than failing the whole scan.
          item.embedded = false;
          item.embedError = String((e && e.message) || e);
        }
      }

      out.push(item);
    }
    return out;
  }


  function getBaseline() {
    try {
      const raw = localStorage.getItem(HOST_KEY);
      return raw ? new Set(JSON.parse(raw)) : new Set();
    } catch {
      return new Set();
    }
  }

  function setBaseline(fingerprints) {
    localStorage.setItem(HOST_KEY, JSON.stringify(Array.from(fingerprints)));
  }

  // ---------- per-site opt-out ----------
  // Popup writes `capsule_disabled_<hostname>: true` when the user disables
  // the extension for the current site. We check it once at injection time
  // (before building any UI) so the floating button never appears there.
  // Toggling from the popup takes effect after the next page load, which
  // keeps this check simple and synchronous-feeling instead of having to
  // tear down/rebuild a live UI mid-session.
  const DISABLED_KEY = "capsule_disabled_" + location.hostname;

  chrome.storage.local.get(DISABLED_KEY, (res) => {
    if (chrome.runtime.lastError) {
      console.error("Chat Capsule: couldn't read site setting:", chrome.runtime.lastError.message);
      initUI();
      return;
    }
    if (res[DISABLED_KEY]) return; // disabled on this site -- inject nothing
    initUI();
  });

  function initUI() {
  // ---------- UI ----------

  let panelOpen = false;
  let pickMode = false;
  const manualItems = []; // {node, type, text}
  const manualHighlighted = new WeakSet();

  const launcher = el("button", "capsule-ext-launcher");
  launcher.title = "Open Chat Capsule";
  launcher.className = ROOT_CLASS + " capsule-ext-launcher";
  launcher.innerHTML = '<span class="capsule-ext-launcher-pill" aria-hidden="true"></span>';
  document.documentElement.appendChild(launcher);

  const panel = el("div", ROOT_CLASS + " capsule-ext-panel");
  panel.style.display = "none";
  document.documentElement.appendChild(panel);

  function renderPanel() {
    panel.innerHTML = "";

    const header = el("div", "capsule-ext-header");
    const titleEl = el("span", "capsule-ext-title");
    titleEl.innerHTML = '<span class="capsule-ext-title-pill" aria-hidden="true"></span>Chat Capsule';
    header.appendChild(titleEl);
    const closeBtn = el("button", "capsule-ext-icon-btn", "\u2715");
    closeBtn.onclick = () => togglePanel(false);
    header.appendChild(closeBtn);
    panel.appendChild(header);

    const tabs = el("div", "capsule-ext-tabbar");
    const buildTabBtn = el("button", "capsule-ext-tab active", "Build");
    const importTabBtn = el("button", "capsule-ext-tab", "Import");
    tabs.appendChild(buildTabBtn);
    tabs.appendChild(importTabBtn);
    panel.appendChild(tabs);

    const buildView = renderBuildView();
    const importView = renderImportView();
    importView.style.display = "none";
    panel.appendChild(buildView);
    panel.appendChild(importView);

    buildTabBtn.onclick = () => {
      buildTabBtn.classList.add("active");
      importTabBtn.classList.remove("active");
      buildView.style.display = "";
      importView.style.display = "none";
    };
    importTabBtn.onclick = () => {
      importTabBtn.classList.add("active");
      buildTabBtn.classList.remove("active");
      importView.style.display = "";
      buildView.style.display = "none";
    };
  }

  let detected = { turns: [], files: [] };
  const checkedFingerprints = new Set();

  function renderBuildView() {
    const wrap = el("div", "capsule-ext-view");

    const row1 = el("div", "capsule-ext-row");

    // "Pick elements" first and styled primary: it works on any site since
    // it just grabs whatever DOM node the user clicks, with no reliance on
    // guessed selectors. "Scan page" is best-effort auto-detect and can
    // silently miss or misclassify turns if a site's DOM doesn't match the
    // guessed patterns -- so it's offered as a secondary shortcut, not the
    // primary flow.
    const pickBtn = el("button", "capsule-ext-btn primary" + (pickMode ? " active" : ""), pickMode ? "Picking\u2026 click to add" : "Pick elements");
    pickBtn.title = "Click any message or file on the page to add it. Works on any site.";
    pickBtn.onclick = () => {
      pickMode = !pickMode;
      togglePickMode(pickMode);
      pickBtn.textContent = pickMode ? "Picking\u2026 click to add" : "Pick elements";
      pickBtn.classList.toggle("active", pickMode);
    };
    row1.appendChild(pickBtn);

    const scanBtn = el("button", "capsule-ext-btn subtle", "Scan page (auto-detect)");
    scanBtn.title = "Best-effort guess at message turns and files. Double-check the results, or use Pick elements if it misses anything.";
    scanBtn.onclick = async () => {
      detected.turns = detectTurns();
      scanBtn.textContent = "Scanning\u2026";
      scanBtn.disabled = true;
      try {
        // embed=false here: fetching+base64-encoding every image on the
        // page up front is slow and wasteful when most of them won't even
        // be selected. Images are embedded lazily, only for items the user
        // actually checks, right before the capsule is built.
        const turnNodes = detected.turns.map((t) => t.node);
        detected.files = await detectFiles(false, turnNodes);
      } finally {
        scanBtn.textContent = "Scan page (auto-detect)";
        scanBtn.disabled = false;
      }
      checkedFingerprints.clear();
      const baseline = getBaseline();
      detected.files.forEach((f) => (f.isNew = !baseline.has(f.fingerprint)));
      renderLists();
    };
    row1.appendChild(scanBtn);
    wrap.appendChild(row1);

    const row2 = el("div", "capsule-ext-row");
    const baselineBtn = el("button", "capsule-ext-btn subtle", "Mark session start (files)");
    baselineBtn.title = "Remembers current files so future scans only flag new ones";
    baselineBtn.onclick = async () => {
      // embed=false: baseline only needs fingerprints, so skip fetching
      // image bytes entirely here -- no point spending bandwidth on data
      // that's discarded immediately.
      const files = await detectFiles(false);
      setBaseline(new Set(files.map((f) => f.fingerprint)));
      baselineBtn.textContent = "\u2713 Baseline saved";
      setTimeout(() => (baselineBtn.textContent = "Mark session start (files)"), 1500);
    };
    row2.appendChild(baselineBtn);
    wrap.appendChild(row2);

    const listsWrap = el("div", "capsule-ext-lists");
    listsWrap.id = "capsule-ext-lists";
    wrap.appendChild(listsWrap);

    const footer = el("div", "capsule-ext-footer");
    const selInfo = el("span", "capsule-ext-selcount", "0 selected");
    selInfo.id = "capsule-ext-selcount";
    footer.appendChild(selInfo);

    const buildBtn = el("button", "capsule-ext-btn primary", "Build capsule");
    buildBtn.onclick = buildCapsule;
    footer.appendChild(buildBtn);
    wrap.appendChild(footer);

    const status = el("div", "capsule-ext-status");
    status.id = "capsule-ext-status";
    wrap.appendChild(status);

    renderLists();
    return wrap;
  }

  function renderLists() {
    const container = panel.querySelector("#capsule-ext-lists");
    if (!container) return;
    container.innerHTML = "";

    if (detected.turns.length === 0 && detected.files.length === 0 && manualItems.length === 0) {
      container.appendChild(el("div", "capsule-ext-empty", "Click \u201cPick elements\u201d or \u201cScan page\u201d to find content."));
    }

    if (detected.turns.length) {
      container.appendChild(sectionHeader("Messages (" + detected.turns.length + ")", detected.turns));
      const list = el("div", "capsule-ext-list");
      detected.turns.forEach((item, i) => list.appendChild(itemRow(item, "turn-" + i)));
      container.appendChild(list);
    }

    if (detected.files.length) {
      container.appendChild(sectionHeader("Files / code (" + detected.files.length + ")", detected.files));
      const list = el("div", "capsule-ext-list");
      detected.files.forEach((item, i) => list.appendChild(itemRow(item, "file-" + i)));
      container.appendChild(list);
    }

    if (manualItems.length) {
      container.appendChild(sectionHeader("Manually picked (" + manualItems.length + ")", manualItems));
      const list = el("div", "capsule-ext-list");
      manualItems.forEach((item, i) => list.appendChild(itemRow(item, "manual-" + i)));
      container.appendChild(list);
    }

    updateSelCount();
  }

  function sectionHeader(label, arr) {
    const h = el("div", "capsule-ext-section-head");
    h.appendChild(el("span", null, label));
    const all = el("button", "capsule-ext-link", "select all");
    all.onclick = () => {
      arr.forEach((it) => checkedFingerprints.add(it.fingerprint || it.text));
      renderLists();
    };
    const none = el("button", "capsule-ext-link", "none");
    none.onclick = () => {
      arr.forEach((it) => checkedFingerprints.delete(it.fingerprint || it.text));
      renderLists();
    };
    h.appendChild(all);
    h.appendChild(none);
    return h;
  }

  // ---- category → color / icon, mirrors the viewer page's visual language ----
  const PILL_ICONS = {
    user: '<svg viewBox="0 0 20 20" fill="currentColor"><path d="M4 16.5c0-2.8 2.7-4.5 6-4.5s6 1.7 6 4.5V17H4v-.5zM10 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z"/></svg>',
    assistant: '<svg viewBox="0 0 20 20" fill="currentColor"><path d="M10 1l1.6 4.9L16.5 7l-4.9 1.6L10 13.5 8.4 8.6 3.5 7l4.9-1.1L10 1zm5.5 11l.8 2.5 2.5.8-2.5.8-.8 2.5-.8-2.5-2.5-.8 2.5-.8.8-2.5z"/></svg>',
    note: '<svg viewBox="0 0 20 20" fill="currentColor"><path d="M10 2a8 8 0 1 0 0 16 8 8 0 0 0 0-16zm.75 12h-1.5v-1.5h1.5V14zm0-3h-1.5V6h1.5v5z"/></svg>',
    code: '<svg viewBox="0 0 20 20" fill="currentColor"><path d="M7.4 5.6 3 10l4.4 4.4 1.1-1.1L5.3 10l3.2-3.3-1.1-1.1zm5.2 0-1.1 1.1L14.7 10l-3.2 3.3 1.1 1.1L17 10l-4.4-4.4z"/></svg>',
    file: '<svg viewBox="0 0 20 20" fill="currentColor"><path d="M12 2a1 1 0 0 1 .7.3l4 4a1 1 0 0 1 .3.7v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h7zm0 2H5v12h10V7h-3V4z"/></svg>',
  };
  const PILL_CATEGORY = {
    user: { color: "#8b5cf6", icon: PILL_ICONS.user },
    assistant: { color: "#2dd4bf", icon: PILL_ICONS.assistant },
    unknownRole: { color: "#a89bc9", icon: PILL_ICONS.note },
    code: { color: "#fbbf24", icon: PILL_ICONS.code },
    attachment: { color: "#a78bfa", icon: PILL_ICONS.file },
  };
  function pillCategorize(item) {
    if (item.type === "message") {
      if (item.role === "user") return PILL_CATEGORY.user;
      if (item.role === "assistant") return PILL_CATEGORY.assistant;
      return PILL_CATEGORY.unknownRole;
    }
    const kind = (item.kind || "").toLowerCase();
    if (kind.includes("code")) return PILL_CATEGORY.code;
    return PILL_CATEGORY.attachment;
  }

  function itemRow(item, key) {
    const fp = item.fingerprint || item.text;
    const cat = pillCategorize(item);
    const row = el("label", "capsule-ext-pill");
    row.style.setProperty("--pill-color", cat.color);

    const cb = el("input", "capsule-ext-pill-check");
    cb.type = "checkbox";
    cb.checked = checkedFingerprints.has(fp);
    cb.onchange = () => {
      if (cb.checked) checkedFingerprints.add(fp);
      else checkedFingerprints.delete(fp);
      updateSelCount();
    };
    row.appendChild(cb);

    const cap = el("span", "capsule-ext-pill-cap");
    cap.innerHTML = cat.icon;
    row.appendChild(cap);

    const body = el("div", "capsule-ext-pill-body");
    const title = item.type === "message" ? item.role || "note" : item.label || item.kind || "item";
    const titleEl = el("div", "capsule-ext-pill-title", title);
    if (item.isNew) {
      const badge = el("span", "capsule-ext-pill-badge", "new");
      titleEl.appendChild(badge);
    }
    body.appendChild(titleEl);
    const preview = (item.text || item.content || "").toString().slice(0, 90);
    body.appendChild(el("div", "capsule-ext-pill-preview", preview));
    row.appendChild(body);
    return row;
  }

  function updateSelCount() {
    const c = panel.querySelector("#capsule-ext-selcount");
    if (c) c.textContent = checkedFingerprints.size + " selected";
  }

  function togglePickMode(on) {
    if (on) {
      document.addEventListener("mouseover", onPickHover, true);
      document.addEventListener("click", onPickClick, true);
    } else {
      document.removeEventListener("mouseover", onPickHover, true);
      document.removeEventListener("click", onPickClick, true);
      document.querySelectorAll(".capsule-ext-hover").forEach((n) => n.classList.remove("capsule-ext-hover"));
    }
  }

  function onPickHover(e) {
    if (e.target.closest("." + ROOT_CLASS)) return;
    document.querySelectorAll(".capsule-ext-hover").forEach((n) => n.classList.remove("capsule-ext-hover"));
    e.target.classList.add("capsule-ext-hover");
  }

  function onPickClick(e) {
    if (e.target.closest("." + ROOT_CLASS)) return;
    e.preventDefault();
    e.stopPropagation();
    const node = e.target;
    const text = node.innerText ? node.innerText.trim() : node.textContent.trim();
    if (!text) return;
    const fp = hashText("manual:" + text.slice(0, 500) + manualItems.length);
    manualItems.push({ node, type: "manual", text, fingerprint: fp });
    checkedFingerprints.add(fp);
    node.classList.add("capsule-ext-picked");
    renderLists();
  }

  // Fetches+embeds an image item that was detected with embed skipped
  // (e.g. from a scan, which defers embedding for speed). Mutates the item
  // in place so re-selecting it later doesn't re-fetch.
  async function embedImageIfNeeded(item) {
    if (item.kind !== "image" || item.dataUrl || item.embedded === false) return;
    try {
      const resp = await fetch(item.content, { mode: "cors" });
      if (!resp.ok) throw new Error("fetch failed: " + resp.status);
      const blob = await resp.blob();
      if (blob.size > MAX_EMBED_BYTES) throw new Error("image too large to embed");
      item.dataUrl = await blobToDataURL(blob);
      item.embedded = true;
    } catch (e) {
      item.embedded = false;
      item.embedError = String((e && e.message) || e);
    }
  }

  async function buildCapsule() {
    const status = panel.querySelector("#capsule-ext-status");
    const allItems = [...detected.turns, ...detected.files, ...manualItems];
    const selected = allItems.filter((it) => checkedFingerprints.has(it.fingerprint || it.text));
    if (selected.length === 0) {
      status.textContent = "Select at least one item first.";
      return;
    }
    status.textContent = "Building\u2026";

    // Only now -- with the final selection known -- do we pay the cost of
    // fetching and embedding image bytes, and only for images actually
    // going into the capsule.
    const imageItems = selected.filter((it) => it.kind === "image");
    if (imageItems.length) {
      status.textContent = "Embedding " + imageItems.length + " image(s)\u2026";
      await Promise.all(imageItems.map(embedImageIfNeeded));
    }

    const capsule = {
      version: 1,
      createdAt: new Date().toISOString(),
      source: location.href,
      title: document.title,
      items: selected.map((it) => ({
        type: it.type,
        role: it.role,
        kind: it.kind,
        label: it.label,
        text: it.text,
        content: it.content,
        isNew: !!it.isNew,
        dataUrl: it.dataUrl,
        embedded: it.embedded,
        embedError: it.embedError,
      })),
    };

    let json;
    try {
      json = JSON.stringify(capsule);
    } catch (err) {
      status.textContent = "Could not serialize capsule (" + err.message + ").";
      return;
    }

    let compressed;
    try {
      compressed = await gzipCompressToBase64(json);
    } catch (err) {
      status.textContent = "Compression failed (" + err.message + "). Try again or use fewer/smaller items.";
      return;
    }

    const payload = "CAPSULE1:" + compressed;
    try {
      await navigator.clipboard.writeText(payload);
      status.textContent = "\u2713 Copied to clipboard (" + selected.length + " items, " + Math.round(payload.length / 1024) + " KB). Paste it anywhere, or download below.";
    } catch (err) {
      status.textContent = "Built (" + Math.round(payload.length / 1024) + " KB), but clipboard copy failed (" + err.message + "). Use download instead.";
    }

    // also offer a raw download for cross-device transfer
    let dlRow = panel.querySelector("#capsule-ext-dlrow");
    if (!dlRow) {
      dlRow = el("div", "capsule-ext-row");
      dlRow.id = "capsule-ext-dlrow";
      status.after(dlRow);
    }
    dlRow.innerHTML = "";
    const dlBtn = el("button", "capsule-ext-btn subtle", "Download capsule file");
    dlBtn.onclick = () => {
      const blob = new Blob([json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = el("a");
      a.href = url;
      a.download = "capsule-" + Date.now() + ".json";
      a.click();
      URL.revokeObjectURL(url);
    };
    dlRow.appendChild(dlBtn);
  }

  function renderImportView() {
    const wrap = el("div", "capsule-ext-view");
    wrap.appendChild(el("div", "capsule-ext-hint", "Paste a capsule string copied from another tab, or choose a downloaded .json capsule file."));

    const textarea = el("textarea", "capsule-ext-textarea");
    textarea.placeholder = "CAPSULE1:...";
    wrap.appendChild(textarea);

    const row = el("div", "capsule-ext-row");
    const pasteBtn = el("button", "capsule-ext-btn", "Paste from clipboard");
    pasteBtn.onclick = async () => {
      try {
        textarea.value = await navigator.clipboard.readText();
      } catch (err) {
        importStatus.textContent = "Clipboard read failed: " + err.message;
      }
    };
    row.appendChild(pasteBtn);

    const fileInput = el("input");
    fileInput.type = "file";
    fileInput.accept = ".json,application/json";
    fileInput.className = "capsule-ext-file-input";
    fileInput.onchange = () => {
      const f = fileInput.files[0];
      if (!f) return;
      const reader = new FileReader();
      reader.onload = () => (textarea.value = reader.result);
      reader.readAsText(f);
    };
    row.appendChild(fileInput);
    wrap.appendChild(row);

    const openBtn = el("button", "capsule-ext-btn primary", "Open capsule viewer");
    openBtn.onclick = async () => {
      const raw = textarea.value.trim();
      if (!raw) {
        importStatus.textContent = "Paste or choose a capsule first.";
        return;
      }
      try {
        let json;
        if (raw.startsWith("CAPSULE1:")) {
          json = await decompressCapsule(raw.slice("CAPSULE1:".length));
        } else {
          json = raw; // assume raw JSON from a downloaded file
        }
        const capsule = JSON.parse(json);
        chrome.runtime.sendMessage({ type: "OPEN_VIEWER", capsule });
        importStatus.textContent = "\u2713 Opening viewer\u2026";
      } catch (err) {
        importStatus.textContent = "Could not parse capsule: " + err.message;
      }
    };
    wrap.appendChild(openBtn);

    const importStatus = el("div", "capsule-ext-status");
    wrap.appendChild(importStatus);
    return wrap;
  }

  async function decompressCapsule(b64) {
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    const buf = await new Response(stream).arrayBuffer();
    return new TextDecoder().decode(buf);
  }

  function togglePanel(force) {
    panelOpen = force !== undefined ? force : !panelOpen;
    panel.style.display = panelOpen ? "flex" : "none";
    if (panelOpen) renderPanel();
    else if (pickMode) {
      pickMode = false;
      togglePickMode(false);
    }
  }

  launcher.onclick = () => togglePanel();

  // respond to popup asking to toggle
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === "TOGGLE_PANEL") togglePanel();
  });
  } // end initUI()
})();