# Bandcamp Download Button

A Chrome extension that adds a download button to Bandcamp pages.

## Installation (Load Unpacked)

Since this extension isn't published to the Chrome Web Store, you'll need to load it manually in developer mode.

1. Open Chrome and go to `chrome://extensions`.
2. Toggle **Developer mode** on (top-right corner).
3. Click **Load unpacked**.
4. Select the `BDL` folder (the one containing `manifest.json`).
5. The extension should now appear in your extensions list and toolbar.

To use it, visit a Bandcamp page and click the extension icon.

## Updating

After editing any files, return to `chrome://extensions` and click the refresh icon on the extension card to reload the changes.

## Files

- `manifest.json` — extension manifest (MV3)
- `sw.js` — background service worker
- `popup/` — popup UI shown when clicking the toolbar icon
- `scripts/` — content scripts injected into Bandcamp pages
