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

## Building a capsule from more than one chat/tab (the Cart)

Instead of finalizing a capsule the moment you select some items, you can
add selections to a shared **cart** and keep adding to it from other chats
or tabs before saving:

1. Scan/pick items on a page, check the ones you want.
2. Click **"Add selection to cart"** instead of (or in addition to) "Build
   capsule".
3. Switch to another tab -- ChatGPT, Claude, wherever -- select more items,
   add those to the cart too. The cart is shared across every tab in this
   browser via extension storage, so it follows you around.
4. When you're done, click **"Save cart as capsule\u2026"** and give it a
   name. This clears the cart and adds a new entry to **My Capsules**.

## My Capsules (the shelf)

Saved capsules show up as chips under the **My Capsules** tab, in every
tab's panel (same shared storage as the cart). Each chip lets you:

- **Rename** it.
- **Lock** it -- asks for confirmation, then the capsule can't be deleted
  and survives being dragged into a chat (handy for a "starter context"
  capsule you reuse repeatedly).
- **Delete** it (blocked while locked).
- **Export** it -- copies a portable `CAPSULE1:...` string to your
  clipboard, for pasting into the Import tab on a *different* browser
  profile or device.
- **Drag it** straight onto any chat box on the page. Dropping onto a
  textarea or contenteditable field inserts the capsule's text there using
  the browser's native drag-and-drop -- no button click needed. Unless the
  capsule is locked, it's automatically deleted from the shelf once you
  release it, so you don't end up with a pile of already-used capsules.

### Two honest limitations

- **Drag-and-drop can't cross tabs in one motion** -- that's a browser
  limit, not this extension's. Since the shelf is shared storage, though,
  the same capsules appear in the panel on whatever tab you switch to; you
  just re-open the panel there and drag from that tab instead of the
  original one.
- **The shelf doesn't sync to a different browser or device.**
  `chrome.storage.local` is scoped to one browser installation/profile --
  there's no server here to sync it elsewhere. For a different machine, use
  a shelf capsule's **Export** button (or the original copy/download flow)
  and import it on the other side.

## Files keep their real identity

Captured code blocks are saved with an actual filename and extension based
on the detected language (`snippet-1.py`, `snippet-2.js`, etc.), download
links keep their real `download` filename when the source page provides
one, and embedded images get renamed to match their real file type once
fetched (`.png`/`.jpg`/`.webp`/etc.) rather than being generic blobs.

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

## Where it runs by default

The floating button only activates by default on known chat sites (ChatGPT,
Claude, Gemini, Perplexity, Poe, You.com, Copilot). Everywhere else, the
content script loads but does nothing — no DOM scanning, no UI — until you
explicitly turn it on for that site.

Open the extension popup:
- On a default-allowed site, you'll see **"Disable on this site"**.
- Anywhere else, you'll see **"Enable on this site"**.

Either way, reload the page after toggling for it to take effect.

## Detection accuracy

Generic detection (`TURN_SELECTORS` in `content.js`) is a best-effort
heuristic and can miss things or need "Pick elements" as a fallback. ChatGPT
gets a dedicated extractor (`data-message-author-role`) since that attribute
has been stable for a long time, so detection there should be noticeably
more reliable. Other sites change their markup often enough that guessing
selectors risked confidently mis-capturing content — if you want one added,
inspect the site's DOM for a stable per-message marker and it's a small
addition to the `SITE_EXTRACTORS` table.

## Install (unpacked, for now — this isn't on the Chrome Web Store)

1. Unzip this folder somewhere permanent (don't delete it after installing —
   Chrome loads the extension from these files).
2. Go to `chrome://extensions`.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and select the unzipped `capsule-extension`
   folder.
5. Pin the extension (puzzle-piece icon → pin) for easy access.

## Permissions, and why each one is needed

- `storage` — remembers the "new files this session" baseline, your
  per-site on/off setting, and the cart/shelf capsules themselves.
- `unlimitedStorage` — the shelf can hold several image-bearing capsules at
  once, which can exceed the default 10MB cap on extension storage without
  this. It only raises that cap; it doesn't grant access to anything new.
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
