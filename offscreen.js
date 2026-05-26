// Offscreen document: lives long enough to fetch bytes, write ID3 tags, and
// mint blob URLs that the service worker can hand to chrome.downloads.download.
// Service workers in MV3 can't use URL.createObjectURL, so this layer exists
// purely to host blob URLs and the DOM/window APIs they need.

console.log("[OFFSCREEN] loaded");

// Cache cover bytes per URL so we only fetch album art once even for big albums.
const coverCache = new Map(); // url -> { bytes: Uint8Array, mime: string }

// Track minted blob URLs so we can revoke them on demand (SW tells us when a
// download has finished and the URL is safe to release).
const mintedUrls = new Set();

async function fetchBytes(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Fetch failed (${r.status}) for ${url}`);
  return new Uint8Array(await r.arrayBuffer());
}

async function getCover(url) {
  if (!url) return null;
  if (coverCache.has(url)) return coverCache.get(url);
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Cover fetch failed: ${r.status}`);
  const bytes = new Uint8Array(await r.arrayBuffer());
  const mime = r.headers.get("content-type") || "image/jpeg";
  const v = { bytes, mime };
  coverCache.set(url, v);
  return v;
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === "BC_OFFSCREEN_TAG_AND_URL") {
    (async () => {
      try {
        const mp3 = await fetchBytes(msg.mp3Url);
        const cover = await getCover(msg.coverUrl);
        const tags = msg.tags || {};
        const tagged = self.ID3.writeTaggedMp3(mp3, {
          title: tags.title,
          artist: tags.artist,
          album: tags.album,
          trackNum: tags.trackNum,
          picture: cover ? { data: cover.bytes, mime: cover.mime } : null
        });
        const blob = new Blob([tagged], { type: "audio/mpeg" });
        const url = URL.createObjectURL(blob);
        mintedUrls.add(url);
        sendResponse({ ok: true, url });
      } catch (e) {
        console.error("[OFFSCREEN] tag error:", e);
        sendResponse({ ok: false, error: String(e?.message || e) });
      }
    })();
    return true; // async response
  }

  if (msg?.type === "BC_OFFSCREEN_REVOKE") {
    try {
      if (msg.url && mintedUrls.has(msg.url)) {
        URL.revokeObjectURL(msg.url);
        mintedUrls.delete(msg.url);
      }
      sendResponse({ ok: true });
    } catch (e) {
      sendResponse({ ok: false, error: String(e?.message || e) });
    }
    return false;
  }

  // Anything else isn't ours — let other listeners (the SW) handle it.
  return false;
});
