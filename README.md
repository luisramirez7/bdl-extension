# Bandcamp Download Button
<img width="359" height="569" alt="Screenshot 2026-05-25 at 7 53 16 PM" src="https://github.com/user-attachments/assets/30bec67c-d91b-4a07-b6db-31b413634009" />
<img width="355" height="598" alt="Screenshot 2026-05-26 at 12 15 30 AM" src="https://github.com/user-attachments/assets/1ac8ae97-6799-4c2c-ba11-18bca3ccb268" />

A Chrome extension (Manifest V3) that adds an easy way to grab streamable MP3s from Bandcamp album and track pages, with proper ID3 tags and embedded cover art.

## Features

- **Track picker** — lists every track on the current album or track page with a clickable selection UI (select all / select none / per-track toggle).
- **Tagged MP3s** — fetched audio is re-muxed with ID3v2 tags (title, artist, album, track number) and the album cover embedded as the picture frame.
- **Tidy filenames** — files are saved as `Artist/Album/## - Track Title.mp3`, with characters sanitized for cross-platform filesystems.
- **Progress feedback** — popup shows a progress bar and live count while a batch is downloading.
- **Light & dark theme** — built-in theme toggle that persists across sessions; first paint avoids a flash.
- **Only what's streamable** — tracks without a public `mp3-128` stream are surfaced as unavailable rather than silently skipped.
- **Free album nudge** — if the page is pay-what-you-want with a $0 minimum, the popup suggests buying the album for $0 on Bandcamp instead, so you get the full-quality FLAC/WAV download from source rather than BDL's 128 kbps MP3s.

## Installation (Load Unpacked)

This extension isn't published to the Chrome Web Store, so it needs to be loaded manually in developer mode.

1. Open Chrome and go to `chrome://extensions`.
2. Toggle **Developer mode** on (top-right corner).
3. Click **Load unpacked**.
4. Select the `BDL` folder (the one containing `manifest.json`).
5. The extension should now appear in your extensions list and toolbar. Pin it for easier access.

To use it, open a Bandcamp album or track page and click the extension icon. The popup will scan the page, list the tracks, and let you download the ones you select.

## Updating

After editing any files, return to `chrome://extensions` and click the refresh icon on the extension card to reload the changes. If a Bandcamp tab is already open, refresh it too so the latest content script runs.

## How It Works

1. The popup injects `scripts/extract.js` into the active tab, which reads Bandcamp's embedded `data-tralbum` payload (plus LD+JSON and `og:image` fallbacks) to enumerate tracks and find the cover art URL.
2. The service worker (`sw.js`) coordinates downloads and spins up an offscreen document when ID3 work is needed.
3. The offscreen document (`offscreen.js` + `vendor/id3.js`) fetches the MP3 bytes and cover image, writes ID3v2 tags, and mints a blob URL that the service worker hands to `chrome.downloads.download`. Blob URLs are revoked once the download lands.

## Files

- `manifest.json` — extension manifest (MV3)
- `sw.js` — background service worker (download orchestration)
- `offscreen.html` / `offscreen.js` — offscreen document used for ID3 tagging and blob URLs (MV3 service workers can't mint blob URLs themselves)
- `popup/` — popup UI (HTML, CSS, JS, theme bootstrap)
- `scripts/extract.js` — content script that scrapes the current Bandcamp page
- `vendor/id3.js` — minimal ID3v2 writer used by the offscreen document

## Permissions

- `downloads`, `activeTab`, `scripting`, `offscreen`, `storage`, `tabs`
- Host access to `*.bandcamp.com` and `*.bcbits.com` (the CDN that serves audio and artwork)

## Caveats

- Only tracks Bandcamp itself streams publicly (the 128 kbps MP3 preview) are downloadable. Tracks gated behind a purchase won't appear as available.
- Please respect artists. If you like what you hear, buy the album on Bandcamp.
