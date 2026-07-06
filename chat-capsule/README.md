# Chat Capsule

A free, local-only Chrome extension. No API keys, no server, no external
dependencies — everything runs in your browser, including the viewer's
fonts (no Google Fonts or other remote requests).

## What it does

- Injects a floating ● button on any page.
- Click it (or use the extension popup) to open the Capsule panel.
- **Scan page** — tries to auto-detect chat message turns and files/code
  blocks on the page.
- **Pick elements** — manual mode: hover highlights any element, click to add
  it to your capsule. Use this if auto-detect doesn't fit a site's layout.
- **Mark session start (files)** — saves a fingerprint of every file/code
  block currently on the page. Later scans mark anything not in that
  baseline as **new**, so you can capture only what changed this session.
- Checkboxes let you select exactly what goes into the capsule — select all,
  select none, or item-by-item.
- **Build capsule** compresses your selection (gzip via the browser's native
  `CompressionStream`) and copies a `CAPSULE1:...` string to your clipboard.
  A "Download capsule file" button also appears for cross-device transfer.

## Opening a capsule elsewhere

- **Same browser, any tab**: open the panel's **Import** tab, paste the
  `CAPSULE1:...` string, click "Open capsule viewer".
- **Different machine/browser**: use the downloaded `.json` file instead —
  clipboard can't cross machines, but a file can (email, USB, cloud drive,
  etc.). The Import tab and the standalone viewer both accept `.json` files
  too.
- The **viewer** page (also reachable from the popup: "Open viewer / import")
  lists every item with checkboxes, lets you copy or download a subset, and
  needs no clipboard permission tricks — just paste or pick a file.
- Use the **search box** in the viewer to filter items by content — "Select
  all" / "Select none" then only apply to what's currently visible.
- Use **"Merge another capsule"** to combine a second capsule (pasted string
  or file) into the one you're currently viewing. Items that look identical
  to ones already loaded are skipped automatically.

## Turning it off on a specific site

Open the extension popup and check **"Disable on this site"**, then reload
the page. The floating button won't be injected there until you uncheck it
(and reload again). Useful for sites where you don't want it showing up at
all, like your banking portal or webmail.

## Install (unpacked, for now — this isn't on the Chrome Web Store)

1. Unzip this folder somewhere permanent (don't delete it after installing —
   Chrome loads the extension from these files).
2. Go to `chrome://extensions`.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and select the unzipped `capsule-extension`
   folder.
5. Pin the extension (puzzle-piece icon → pin) for easy access.

## Permissions, and why each one is needed

- `storage` — remembers the "new files this session" baseline and your
  per-site on/off setting.
- `scripting` + `activeTab` — lets the popup inject the panel into the
  current tab on the rare page where the content script didn't already load
  (e.g. a tab open before you installed/reloaded the extension).

Nothing else is requested. Earlier drafts also asked for `downloads`,
`clipboardRead`/`clipboardWrite`, and broad `host_permissions`, but none of
those are actually needed — clipboard access happens through the page's
own `navigator.clipboard` API (no manifest permission required), file
saving happens through a plain `<a download>` link, and the content
script's own `matches` entry already covers where it needs to run.

## Notes / limitations

- Auto-detect uses generic heuristics (common chat-app DOM patterns). If a
  site's layout doesn't match, use **Pick elements** — it works everywhere
  since it just grabs whatever DOM node you click.
- Clipboard capsules work best for text/code-sized content. For big files or
  many images, use the download/import-file flow instead of clipboard.
- The "new files this session" baseline is stored per-hostname in
  `localStorage`, so it persists across reloads until you mark a new
  baseline.
- Nothing leaves your machine — no network calls, no accounts, no API key.
