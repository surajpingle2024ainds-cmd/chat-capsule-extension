let capsule = null;
const checked = new Set();

/* ---------- category → color / icon / label ---------- */
const ICONS = {
  user: '<svg viewBox="0 0 20 20" fill="currentColor"><path d="M4 16.5c0-2.8 2.7-4.5 6-4.5s6 1.7 6 4.5V17H4v-.5zM10 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z"/></svg>',
  assistant: '<svg viewBox="0 0 20 20" fill="currentColor"><path d="M10 1l1.6 4.9L16.5 7l-4.9 1.6L10 13.5 8.4 8.6 3.5 7l4.9-1.1L10 1zm5.5 11l.8 2.5 2.5.8-2.5.8-.8 2.5-.8-2.5-2.5-.8 2.5-.8.8-2.5z"/></svg>',
  note: '<svg viewBox="0 0 20 20" fill="currentColor"><path d="M10 2a8 8 0 1 0 0 16 8 8 0 0 0 0-16zm.75 12h-1.5v-1.5h1.5V14zm0-3h-1.5V6h1.5v5z"/></svg>',
  code: '<svg viewBox="0 0 20 20" fill="currentColor"><path d="M7.4 5.6 3 10l4.4 4.4 1.1-1.1L5.3 10l3.2-3.3-1.1-1.1zm5.2 0-1.1 1.1L14.7 10l-3.2 3.3 1.1 1.1L17 10l-4.4-4.4z"/></svg>',
  image: '<svg viewBox="0 0 20 20" fill="currentColor"><path d="M4 4h12a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zm0 9 3.5-4 2.5 3 2-2.5L16 14H4z"/></svg>',
  link: '<svg viewBox="0 0 20 20" fill="currentColor"><path d="M8.5 11.5a1 1 0 0 0 1.4 0l3-3a1 1 0 1 0-1.4-1.4l-.5.5-1-1 .5-.5a3 3 0 1 1 4.2 4.2l-3 3a3 3 0 0 1-4.2 0 1 1 0 0 1 1.4-1.4l-.4-.4zm3-3a1 1 0 0 0-1.4 0l-3 3a1 1 0 1 0 1.4 1.4l.5-.5 1 1-.5.5a3 3 0 1 1-4.2-4.2l3-3a3 3 0 0 1 4.2 0 1 1 0 1 1-1.4 1.4l.4.4z"/></svg>',
  file: '<svg viewBox="0 0 20 20" fill="currentColor"><path d="M12 2a1 1 0 0 1 .7.3l4 4a1 1 0 0 1 .3.7v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h7zm0 2H5v12h10V7h-3V4z"/></svg>',
};

const CATEGORY = {
  user: { color: "var(--violet)", icon: ICONS.user, label: "you" },
  assistant: { color: "var(--mint)", icon: ICONS.assistant, label: "claude" },
  unknownRole: { color: "var(--muted)", icon: ICONS.note, label: "note" },
  code: { color: "var(--amber)", icon: ICONS.code, label: "code" },
  image: { color: "var(--rose)", icon: ICONS.image, label: "image" },
  link: { color: "var(--sky)", icon: ICONS.link, label: "link" },
  attachment: { color: "var(--violet-soft)", icon: ICONS.file, label: "file" },
};

const CHIP_TEXT = {
  you: (n) => `${n} from you`,
  claude: (n) => `${n} from claude`,
  note: (n) => `${n} note${n === 1 ? "" : "s"}`,
  code: (n) => `${n} code block${n === 1 ? "" : "s"}`,
  image: (n) => `${n} image${n === 1 ? "" : "s"}`,
  link: (n) => `${n} link${n === 1 ? "" : "s"}`,
  file: (n) => `${n} file${n === 1 ? "" : "s"}`,
};

function categorize(item) {
  if (item.type === "message") {
    if (item.role === "user") return CATEGORY.user;
    if (item.role === "assistant") return CATEGORY.assistant;
    return CATEGORY.unknownRole;
  }
  const kind = (item.kind || "").toLowerCase();
  if (kind.includes("image")) return CATEGORY.image;
  if (kind.includes("code")) return CATEGORY.code;
  if (kind.includes("link")) return CATEGORY.link;
  return CATEGORY.attachment;
}

/* ---------- capsule decode ---------- */
async function decompressCapsule(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  const buf = await new Response(stream).arrayBuffer();
  return new TextDecoder().decode(buf);
}

function el(tag, cls, html) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html !== undefined) e.innerHTML = html;
  return e;
}

function textEl(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

// Capsules can come from a downloaded file or a pasted string that anyone
// could hand-edit, so treat the shape as untrusted input rather than
// assuming it matches what content.js would have produced.
function validateCapsule(obj) {
  if (!obj || typeof obj !== "object") return "Not a valid capsule (not an object).";
  if (!Array.isArray(obj.items)) return "Not a valid capsule (missing an \"items\" list).";
  return null;
}

function loadCapsule(obj) {
  const error = validateCapsule(obj);
  if (error) {
    document.getElementById("importStatus").textContent = error;
    return;
  }
  capsule = obj;
  checked.clear();
  capsule.items.forEach((_, i) => checked.add(i));
  document.getElementById("importZone").style.display = "none";
  document.getElementById("contentZone").style.display = "block";
  const when = capsule.createdAt && !isNaN(new Date(capsule.createdAt)) ? new Date(capsule.createdAt).toLocaleString() : "unknown time";
  document.getElementById("meta").textContent =
    (capsule.title || capsule.source || "untitled") + "  \u00b7  " + when + "  \u00b7  " + capsule.items.length + " items";
  renderHero();
  renderItems();
}

function renderHero() {
  const hero = document.getElementById("hero");
  hero.innerHTML = "";

  const counts = {};
  (capsule.items || []).forEach((it) => {
    const cat = categorize(it);
    counts[cat.label] = (counts[cat.label] || 0) + 1;
  });

  const jarWrap = el("div", "hero-jar");
  const pillEls = Object.entries(counts)
    .slice(0, 6)
    .map(([label, count], i) => {
      const cat = Object.values(CATEGORY).find((c) => c.label === label) || CATEGORY.unknownRole;
      const cx = 45 + (i % 3) * 30;
      const cy = 55 + Math.floor(i / 3) * 40;
      return `<ellipse cx="${cx}" cy="${cy}" rx="9" ry="15" style="fill:${cat.color}" class="mini-pill" opacity="0.9"/>`;
    })
    .join("");
  jarWrap.innerHTML = `<svg viewBox="0 0 160 200" class="jar-svg">
      <rect x="20" y="30" width="120" height="150" rx="28" fill="#241a3d" stroke="#4a3a70" stroke-width="2"/>
      <rect x="34" y="14" width="92" height="28" rx="10" fill="#4a3a70"/>
      ${pillEls}
    </svg>`;

  const copy = el("div", "hero-copy");
  copy.appendChild(textEl("div", "hero-title", "What\u2019s in this capsule"));
  const tally = el("div", "hero-tally");
  Object.entries(counts).forEach(([label, count]) => {
    const cat = Object.values(CATEGORY).find((c) => c.label === label) || CATEGORY.unknownRole;
    const chip = el("span", "tally-chip");
    const dot = el("span", "tally-dot");
    dot.style.background = cat.color;
    chip.appendChild(dot);
    const textFn = CHIP_TEXT[label] || ((n) => `${n} ${label}`);
    chip.appendChild(document.createTextNode(textFn(count)));
    tally.appendChild(chip);
  });
  copy.appendChild(tally);

  hero.appendChild(jarWrap);
  hero.appendChild(copy);
}

function escapeHtml(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// Renders the lightweight markdown produced by content.js's extractFormattedText
// back into safe HTML (escape-first, then a small fixed set of replacements --
// no innerHTML from unescaped source ever reaches the page).
function markdownToHtml(md) {
  const blocks = [];
  let text = md.replace(/```([\s\S]*?)```/g, (_, code) => {
    blocks.push(`<pre class="pill-code">${escapeHtml(code.trim())}</pre>`);
    return `\u0000BLOCK${blocks.length - 1}\u0000`;
  });
  text = escapeHtml(text);
  text = text.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  text = text.replace(/\*([^*]+)\*/g, "<em>$1</em>");
  text = text.replace(/`([^`]+)`/g, "<code>$1</code>");
  text = text.replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  text = text.replace(/(^|\n)- (.+)/g, "$1\u2022 $2");
  text = text.replace(/\n/g, "<br>");
  text = text.replace(/\u0000BLOCK(\d+)\u0000/g, (_, i) => blocks[Number(i)]);
  return text;
}

let searchTerm = "";

function itemMatchesSearch(item, term) {
  if (!term) return true;
  const haystack = ((item.label || "") + " " + (item.text || item.content || "") + " " + (item.role || item.kind || "")).toLowerCase();
  return haystack.includes(term);
}

function renderItems() {
  const container = document.getElementById("items");
  container.innerHTML = "";
  const term = searchTerm.trim().toLowerCase();
  let visibleCount = 0;
  capsule.items.forEach((item, i) => {
    const matches = itemMatchesSearch(item, term);
    if (matches) visibleCount++;
    const cat = categorize(item);
    const card = el("div", "capsule-pill" + (matches ? "" : " item-hidden"));
    card.style.setProperty("--pill-color", cat.color);

    const cb = el("input", "pill-check");
    cb.type = "checkbox";
    cb.checked = checked.has(i);
    cb.onchange = () => {
      if (cb.checked) checked.add(i);
      else checked.delete(i);
      updateSelCount();
    };
    card.appendChild(cb);

    const cap = el("div", "pill-cap", cat.icon);
    card.appendChild(cap);

    const main = el("div", "pill-main");
    const title = el("div", "pill-title");
    const label = item.type === "message" ? cat.label + " message" : item.label || item.kind || item.type;
    title.appendChild(textEl("span", null, label));
    if (item.isNew) title.appendChild(textEl("span", "pill-badge new", "new"));
    main.appendChild(title);

    const body = el("div", "pill-body");
    if (item.kind === "image" && item.dataUrl) {
      const img = document.createElement("img");
      img.src = item.dataUrl;
      img.alt = item.label || "embedded image";
      img.className = "pill-thumb";
      body.appendChild(img);
      const dl = textEl("a", "pill-download-link", "Download image");
      dl.href = item.dataUrl;
      dl.download = item.label || "image";
      body.appendChild(dl);
    } else if (item.kind === "image" && item.embedded === false) {
      body.innerHTML = `<span class="pill-embed-note">Couldn't embed this image (likely blocked by the source site's CORS policy) \u2014 keeping the reference only.</span><br>${escapeHtml(item.content || "")}`;
    } else if (item.type === "message") {
      body.innerHTML = markdownToHtml(item.text || item.content || "");
    } else {
      body.textContent = item.text || item.content || "";
    }
    main.appendChild(body);

    const actions = el("div", "pill-actions");
    const copyBtn = textEl("button", "btn subtle", "Copy");
    copyBtn.onclick = () => navigator.clipboard.writeText(item.text || item.content || "");
    actions.appendChild(copyBtn);
    main.appendChild(actions);

    card.appendChild(main);
    container.appendChild(card);
  });
  if (visibleCount === 0 && term) {
    container.appendChild(textEl("div", "capsule-pill", 'No items match "' + searchTerm.trim() + '".'));
  }
  updateSelCount();
}

function updateSelCount() {
  document.getElementById("selCount").textContent = checked.size + " / " + capsule.items.length + " selected";
}

document.getElementById("selectAll").onclick = () => {
  const term = searchTerm.trim().toLowerCase();
  capsule.items.forEach((item, i) => {
    if (itemMatchesSearch(item, term)) checked.add(i);
  });
  renderItems();
};
document.getElementById("selectNone").onclick = () => {
  const term = searchTerm.trim().toLowerCase();
  if (!term) {
    checked.clear();
  } else {
    // With an active search, "select none" should only clear what's
    // currently visible, not silently deselect items hidden by the filter.
    capsule.items.forEach((item, i) => {
      if (itemMatchesSearch(item, term)) checked.delete(i);
    });
  }
  renderItems();
};

document.getElementById("searchBox").addEventListener("input", (e) => {
  searchTerm = e.target.value;
  renderItems();
});

document.getElementById("copySelected").onclick = () => {
  const text = capsule.items
    .filter((_, i) => checked.has(i))
    .map((it) => {
      const head = it.type === "message" ? "[" + it.role + "]" : "[" + (it.label || it.kind) + "]";
      return head + "\n" + (it.text || it.content || "");
    })
    .join("\n\n---\n\n");
  navigator.clipboard.writeText(text);
};

document.getElementById("downloadSelected").onclick = () => {
  const selected = capsule.items.filter((_, i) => checked.has(i));
  const blob = new Blob([JSON.stringify({ ...capsule, items: selected }, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "capsule-selected-" + Date.now() + ".json";
  a.click();
  URL.revokeObjectURL(url);
};

document.getElementById("pasteBtn").onclick = async () => {
  try {
    document.getElementById("pasteBox").value = await navigator.clipboard.readText();
  } catch (err) {
    document.getElementById("importStatus").textContent = "Clipboard read failed: " + err.message;
  }
};

document.getElementById("fileInput").addEventListener("change", (e) => {
  const f = e.target.files[0];
  if (!f) return;
  const reader = new FileReader();
  reader.onload = () => (document.getElementById("pasteBox").value = reader.result);
  reader.readAsText(f);
});

document.getElementById("loadBtn").onclick = async () => {
  const status = document.getElementById("importStatus");
  const raw = document.getElementById("pasteBox").value.trim();
  if (!raw) {
    status.textContent = "Paste or choose a capsule first.";
    return;
  }
  try {
    let json;
    if (raw.startsWith("CAPSULE1:")) {
      json = await decompressCapsule(raw.slice("CAPSULE1:".length));
    } else {
      json = raw;
    }
    loadCapsule(JSON.parse(json));
  } catch (err) {
    status.textContent = "Could not parse capsule: " + err.message;
  }
};

// ---------- merge another capsule in ----------
document.getElementById("mergeToggle").onclick = () => {
  const zone = document.getElementById("mergeZone");
  zone.style.display = zone.style.display === "none" ? "block" : "none";
};

document.getElementById("mergePasteBtn").onclick = async () => {
  try {
    document.getElementById("mergePasteBox").value = await navigator.clipboard.readText();
  } catch (err) {
    document.getElementById("mergeStatus").textContent = "Clipboard read failed: " + err.message;
  }
};

document.getElementById("mergeFileInput").addEventListener("change", (e) => {
  const f = e.target.files[0];
  if (!f) return;
  const reader = new FileReader();
  reader.onload = () => (document.getElementById("mergePasteBox").value = reader.result);
  reader.readAsText(f);
});

// Cheap dedupe key so merging the same capsule twice (or merging a capsule
// that overlaps with the current one) doesn't duplicate every item.
function itemDedupeKey(item) {
  return (item.type || "") + "|" + (item.role || item.kind || "") + "|" + (item.text || item.content || "").slice(0, 300);
}

document.getElementById("mergeLoadBtn").onclick = async () => {
  const status = document.getElementById("mergeStatus");
  const raw = document.getElementById("mergePasteBox").value.trim();
  if (!raw) {
    status.textContent = "Paste or choose a capsule to merge first.";
    return;
  }
  try {
    let json;
    if (raw.startsWith("CAPSULE1:")) {
      json = await decompressCapsule(raw.slice("CAPSULE1:".length));
    } else {
      json = raw;
    }
    const incoming = JSON.parse(json);
    const error = validateCapsule(incoming);
    if (error) {
      status.textContent = error;
      return;
    }

    const existingKeys = new Set(capsule.items.map(itemDedupeKey));
    let added = 0;
    incoming.items.forEach((item) => {
      const key = itemDedupeKey(item);
      if (existingKeys.has(key)) return;
      existingKeys.add(key);
      capsule.items.push(item);
      checked.add(capsule.items.length - 1);
      added++;
    });

    document.getElementById("meta").textContent =
      (capsule.title || capsule.source || "untitled") + "  \u00b7  " + capsule.items.length + " items";
    renderHero();
    renderItems();
    status.textContent = "\u2713 Merged " + added + " new item(s)" + (incoming.items.length - added > 0 ? " (" + (incoming.items.length - added) + " duplicate(s) skipped)" : "") + ".";
    document.getElementById("mergePasteBox").value = "";
  } catch (err) {
    status.textContent = "Could not parse capsule: " + err.message;
  }
};

// on load, check if background stashed a pending capsule (from "Open capsule viewer" in content script)
chrome.storage.local.get("capsule_pending", (res) => {
  if (res.capsule_pending) {
    loadCapsule(res.capsule_pending);
    chrome.storage.local.remove("capsule_pending");
  }
});