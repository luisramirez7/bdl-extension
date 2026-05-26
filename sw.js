console.log("[SW] loaded");

const OFFSCREEN_URL = "offscreen.html";

// downloadId -> blob URL, so we can revoke each URL when its download completes
// (URL.createObjectURL isn't available in the SW; the offscreen doc owns those).
const activeBlobUrls = new Map();

// Number of download batches currently in progress. The offscreen doc must
// stay open for the lifetime of a batch — closing between tracks races with
// the next track's tagging and either kills the message channel mid-fetch or
// tears down a doc that's still loading.
let activeBatches = 0;

// Batch progress for the popup. `pendingIds` is the set of chrome.downloads
// ids for *tracks* in this batch (cover.jpg is excluded — we don't count it).
// When the popup is open it receives live BC_PROGRESS messages; when closed,
// it reads the last snapshot from chrome.storage.local on open.
let batch = null;
// Shape: { total, started, completed, failed, active, pendingIds: Set<number> }

function snapshotBatch() {
  if (!batch) return null;
  return {
    total: batch.total,
    started: batch.started,
    completed: batch.completed,
    failed: batch.failed,
    active: batch.active,
    // Source URL the batch was launched from. The popup uses this to decide
    // whether a stored progress snapshot belongs to the album currently on
    // screen — otherwise a finished download from album A would still show
    // "All downloads complete" when you open the popup on album B.
    sourceUrl: batch.sourceUrl || ""
  };
}

function publishProgress() {
  const snap = snapshotBatch();
  if (!snap) return;
  chrome.storage.local.set({ "bch.batch": snap });
  // Popup may be closed; ignore "Receiving end does not exist".
  chrome.runtime.sendMessage({ type: "BC_PROGRESS", progress: snap }).catch(() => {});
}

function maybeCloseOffscreen() {
  if (activeBlobUrls.size === 0 && activeBatches === 0) {
    chrome.offscreen?.closeDocument?.().catch(() => {});
  }
}

chrome.downloads.onChanged.addListener((delta) => {
  if (!delta.state || !["complete", "interrupted"].includes(delta.state.current)) return;

  // Track progress accounting. Cover.jpg is not in pendingIds so it's ignored
  // here — good, because it isn't counted in `total` either.
  if (batch && batch.pendingIds.has(delta.id)) {
    batch.pendingIds.delete(delta.id);
    if (delta.state.current === "complete") batch.completed++;
    else batch.failed++;
    if (batch.pendingIds.size === 0 && batch.started >= batch.total) {
      batch.active = false;
    }
    publishProgress();
  }

  const url = activeBlobUrls.get(delta.id);
  if (!url) return;
  activeBlobUrls.delete(delta.id);
  // Best-effort revoke; if offscreen has already closed, that's fine.
  chrome.runtime
    .sendMessage({ type: "BC_OFFSCREEN_REVOKE", url })
    .catch(() => {});
  maybeCloseOffscreen();
});

async function ensureOffscreen() {
  if (chrome.offscreen?.hasDocument && (await chrome.offscreen.hasDocument())) return;
  try {
    await chrome.offscreen.createDocument({
      url: OFFSCREEN_URL,
      reasons: ["BLOBS"],
      justification: "Build tagged MP3 blob URLs for downloads"
    });
  } catch (e) {
    // createDocument throws if one already exists; that's fine.
    if (!/Only a single offscreen/.test(String(e?.message || e))) throw e;
  }
}

async function tagAndGetBlobUrl(payload) {
  await ensureOffscreen();
  const res = await chrome.runtime.sendMessage({
    type: "BC_OFFSCREEN_TAG_AND_URL",
    ...payload
  });
  if (!res?.ok) throw new Error(res?.error || "Tagging failed (no response)");
  return res.url;
}

// Print each path component of a filename as a list of {char, code} pairs.
// Used only when chrome.downloads rejects a filename — invisible characters
// (NBSP, BOM, combining marks, etc.) often cause "Invalid filename" errors
// that are impossible to spot from the rendered string.
function describeFilenameForDebug(filename) {
  const parts = String(filename).split("/");
  return parts.map((part, i) => ({
    component: i,
    text: part,
    chars: Array.from(part).map(c => ({
      c,
      hex: "U+" + c.codePointAt(0).toString(16).padStart(4, "0").toUpperCase()
    }))
  }));
}

function downloadOnce(url, filename) {
  return new Promise((resolve, reject) => {
    chrome.downloads.download(
      { url, filename, conflictAction: "uniquify" },
      (downloadId) => {
        const err = chrome.runtime.lastError?.message;
        if (err) {
          console.warn("[SW] downloads.download error:", err, "for filename:", filename);
          // Dump per-character breakdown so we can spot invisible chars.
          if (/invalid filename/i.test(err)) {
            console.warn("[SW] filename char breakdown:", describeFilenameForDebug(filename));
          }
          return reject(new Error(err));
        }
        console.log("[SW] downloads.download started:", { downloadId, filename });
        resolve(downloadId);
      }
    );
  });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  console.log("[SW] onMessage:", msg?.type, "from", sender?.tab?.url || "(no tab)");

  // ---- SCAN ----
  if (msg?.type === "BC_SCAN_TAB") {
    (async () => {
      try {
        const tabId = msg.tabId;
        if (typeof tabId !== "number") {
          sendResponse({ ok: false, error: "Missing/invalid tabId" });
          return;
        }
        const injected = await chrome.scripting.executeScript({
          target: { tabId },
          files: ["scripts/extract.js"]
        });
        const result = injected?.[0]?.result;
        if (!result) {
          sendResponse({
            ok: false,
            error: "No result from extractor. (Is extract.js present and injectable on this page?)"
          });
          return;
        }
        sendResponse({
          ok: true,
          tracks: result.tracks || [],
          meta: result.meta || {},
          coverUrl: result.coverUrl || "",
          pricing: result.pricing || null
        });
      } catch (e) {
        console.error("[SW] BC_SCAN_TAB error:", e);
        sendResponse({ ok: false, error: String(e?.message || e) });
      }
    })();
    return true;
  }

  // ---- DOWNLOAD (tracks are tagged with ID3 + cover before saving) ----
  if (msg?.type === "BC_DOWNLOAD_TRACKS") {
    (async () => {
      activeBatches++;
      try {
        const tracks = Array.isArray(msg.tracks) ? msg.tracks : [];
        const meta = msg.meta || {};
        const coverUrl = msg.coverUrl || "";

        console.log("[SW] Download request:", {
          tracks: tracks.length,
          hasCover: Boolean(coverUrl),
          meta
        });

        if (!tracks.length) {
          sendResponse({ ok: false, error: "No tracks provided" });
          return;
        }

        const artist = meta.artist || "Bandcamp";
        const album = meta.albumTitle || "Album";

        // Reset batch progress for this run. sourceUrl lets the popup gate
        // progress display by which album it's currently looking at.
        batch = {
          total: tracks.filter(t => t?.url).length,
          started: 0,
          completed: 0,
          failed: 0,
          active: true,
          pendingIds: new Set(),
          sourceUrl: msg.sourceUrl || ""
        };
        publishProgress();

        // Sibling cover.jpg (folder art for file browsers). Kept alongside the
        // embedded version because both are useful in different contexts.
        // Not counted toward batch progress — the popup tracks tracks only.
        if (coverUrl) {
          try {
            await downloadOnce(coverUrl, `${artist}/${album}/cover.jpg`);
          } catch (e) {
            console.warn("[SW] cover sibling download failed:", e);
          }
        }

        // Tag and download each track. We do this sequentially so the
        // offscreen cover cache hits on every iteration after the first, and
        // so the SW doesn't open a stampede of fetches.
        for (const t of tracks) {
          if (!t?.url) continue;
          try {
            const blobUrl = await tagAndGetBlobUrl({
              mp3Url: t.url,
              coverUrl,
              tags: {
                title: t.title,
                artist: t.artist || artist,
                album: album,
                trackNum: t.trackNum
              }
            });
            const downloadId = await downloadOnce(blobUrl, t.filename);
            if (downloadId != null) {
              activeBlobUrls.set(downloadId, blobUrl);
              batch.pendingIds.add(downloadId);
            }
            batch.started++;
            publishProgress();
          } catch (e) {
            console.error("[SW] track failed:", t.filename, e);
            batch.started++;
            batch.failed++;
            publishProgress();
          }
        }

        // If everything failed before reaching chrome.downloads, nothing will
        // ever fire onChanged — flip active off here so the popup unblocks.
        if (batch.pendingIds.size === 0) {
          batch.active = false;
          publishProgress();
        }

        sendResponse({ ok: true });
      } catch (e) {
        console.error("[SW] BC_DOWNLOAD_TRACKS error:", e);
        sendResponse({ ok: false, error: String(e?.message || e) });
      } finally {
        activeBatches--;
        maybeCloseOffscreen();
      }
    })();
    return true;
  }

  // Other message types (e.g., BC_OFFSCREEN_*) are handled by the offscreen
  // document; we deliberately don't sendResponse so the offscreen reply wins.
  return false;
});
