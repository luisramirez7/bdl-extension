const els = {
  subtitle: document.getElementById("subtitle"),
  scan: document.getElementById("scan"),
  themeToggle: document.getElementById("themeToggle"),
  summaryCard: document.getElementById("summaryCard"),
  cover: document.getElementById("cover"),
  metaTitle: document.getElementById("metaTitle"),
  metaSub: document.getElementById("metaSub"),
  countPill: document.getElementById("countPill"),
  availablePill: document.getElementById("availablePill"),
  controls: document.getElementById("controls"),
  selectAll: document.getElementById("selectAll"),
  selectNone: document.getElementById("selectNone"),
  downloadSelected: document.getElementById("downloadSelected"),
  listCard: document.getElementById("listCard"),
  tracklist: document.getElementById("tracklist"),
  emptyState: document.getElementById("emptyState"),
  toast: document.getElementById("toast"),
  toastMsg: document.getElementById("toastMsg"),
  progress: document.getElementById("progress"),
  progressLabel: document.getElementById("progressLabel"),
  progressCount: document.getElementById("progressCount"),
  progressFill: document.getElementById("progressFill"),
  freeNotice: document.getElementById("freeNotice"),
  freeNoticeTitle: document.getElementById("freeNoticeTitle")
};

let tracks = [];
let selected = new Set();
let meta = {};
let coverUrl = "";
let pricing = null;
let currentTabUrl = "";

// Bump when scripts/extract.js changes anything about track shape or
// filename sanitization. Old cached scans with a different version are
// dropped on restore so a fix actually reaches users.
const SCAN_CACHE_VERSION = 4;

// ---- Theme ----
// The inline script in popup.html already set data-theme from localStorage to
// avoid a flash. Here we sync with chrome.storage (source of truth across
// devices if sync is ever enabled) and wire up the toggle.
function applyTheme(theme) {
  const next = theme === "light" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", next);
  try { localStorage.setItem("bch.theme", next); } catch (_) {}
  chrome.storage?.local?.set?.({ "bch.theme": next });
}

els.themeToggle.onclick = () => {
  const current = document.documentElement.getAttribute("data-theme");
  applyTheme(current === "dark" ? "light" : "dark");
};

// ---- Toast / UI helpers ----

function toast(msg) {
  els.toastMsg.textContent = String(msg || "");
  els.toast.hidden = false;
  setTimeout(() => (els.toast.hidden = true), 1500);
}

function updateDownloadBtn() {
  els.downloadSelected.disabled = selected.size === 0;
  els.downloadSelected.textContent =
    selected.size ? `Download selected (${selected.size})` : "Download selected";
}

function setCover(url) {
  if (url) {
    els.cover.src = url;
  } else {
    els.cover.removeAttribute("src");
  }
}

function showScan() {
  els.emptyState.hidden = true;
  els.summaryCard.hidden = false;
  els.controls.hidden = false;
  els.listCard.hidden = false;

  els.metaTitle.textContent = meta.albumTitle || "Bandcamp";
  els.metaSub.textContent = meta.artist || "";
  els.countPill.textContent = `${tracks.length} tracks`;
  els.availablePill.textContent =
    `${tracks.filter(t => t.available).length} available`;
  setCover(coverUrl);
  renderFreeNotice();
  render();
  updateDownloadBtn();
}

// "This album is free — grab it lossless straight from Bandcamp" nudge.
// Shown whenever the album is name-your-price with a $0 minimum.
function renderFreeNotice() {
  if (!pricing?.canBuyForFree) {
    els.freeNotice.hidden = true;
    return;
  }
  els.freeNoticeTitle.textContent = "This album is pay-what-you-want — $0 minimum";
  els.freeNotice.hidden = false;
}

function render() {
  els.tracklist.innerHTML = "";

  for (const t of tracks) {
    const row = document.createElement("div");
    row.className = "track" + (t.available ? "" : " is-unavailable");

    const check = document.createElement("div");
    check.className = "check" + (selected.has(t.id) ? " on" : "");

    const main = document.createElement("div");

    const title = document.createElement("div");
    title.className = "track-title";
    title.textContent = t.title || "(untitled)";

    const sub = document.createElement("div");
    sub.className = "track-sub";
    sub.textContent = `${t.trackNum ?? "?"} · ${t.artist || ""}`;

    main.append(title, sub);

    row.append(check, main);

    // Only annotate unavailable tracks; available ones are the default and
    // don't need a badge to say so.
    if (!t.available) {
      const status = document.createElement("div");
      status.className = "track-status";
      status.textContent = "unavailable";
      row.append(status);
    }

    row.onclick = () => {
      if (!t.available) return toast("Track unavailable");
      if (selected.has(t.id)) selected.delete(t.id);
      else selected.add(t.id);
      render();
      updateDownloadBtn();
    };

    els.tracklist.appendChild(row);
  }
}

// ---- Progress ----

function hideProgress() {
  els.progress.hidden = true;
  els.progress.classList.remove("is-done", "has-failures");
  els.progressFill.style.width = "0%";
  els.progressCount.textContent = "";
}

function renderProgress(p) {
  if (!p || !p.total) {
    hideProgress();
    return;
  }
  // Progress belongs to a specific album (sourceUrl, stamped by the SW when
  // the batch starts). Require an exact match — that way legacy snapshots
  // from before sourceUrl existed are treated as stale and hidden, instead
  // of bleeding through onto whatever album is now on screen.
  if ((p.sourceUrl || "") !== (currentTabUrl || "")) {
    hideProgress();
    return;
  }
  const done = (p.completed || 0) + (p.failed || 0);
  const pct = Math.min(100, Math.round((done / p.total) * 100));
  els.progress.hidden = false;
  els.progress.classList.toggle("is-done", !p.active);
  els.progress.classList.toggle("has-failures", (p.failed || 0) > 0);
  els.progressFill.style.width = pct + "%";
  els.progressCount.textContent = `${done} / ${p.total}`;
  if (p.active) {
    els.progressLabel.textContent = "Downloading…";
  } else if ((p.failed || 0) > 0) {
    els.progressLabel.textContent = `Done — ${p.failed} failed`;
  } else {
    els.progressLabel.textContent = "All downloads complete";
  }
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === "BC_PROGRESS") renderProgress(msg.progress);
});

// ---- Tab / scan ----

async function getActiveTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return (tabs && tabs[0]) || null;
}

function isBandcampUrl(url) {
  if (!url) return false;
  try {
    const u = new URL(url);
    return /(^|\.)bandcamp\.com$/.test(u.hostname);
  } catch (_) {
    return false;
  }
}

async function runScan({ silent } = {}) {
  try {
    els.scan.disabled = true;
    els.scan.classList.add("is-spinning");
    els.subtitle.textContent = "Scanning…";

    const tab = await getActiveTab();
    if (!tab) throw new Error("No active tab");
    const res = await chrome.runtime.sendMessage({ type: "BC_SCAN_TAB", tabId: tab.id });

    const lastErr = chrome.runtime.lastError && chrome.runtime.lastError.message;
    if (!res) throw new Error(lastErr || "No response from service worker (check SW console).");
    if (!res.ok) throw new Error(res.error || "Scan failed");

    tracks = res.tracks || [];
    meta = res.meta || {};
    coverUrl = res.coverUrl || "";
    pricing = res.pricing || null;
    selected = new Set(tracks.filter(t => t.available).map(t => t.id));

    showScan();
    els.subtitle.textContent = "Ready";
    if (!silent) toast("Scan complete");

    // Cache the scan keyed by tab URL so reopening the popup doesn't force a
    // rescan. We don't persist `selected` — defaulting to "all available" on
    // each open is more predictable than restoring a stale selection.
    //
    // `v` is a cache schema version. Bump whenever extract.js changes anything
    // about how tracks/filenames are produced — old cached entries with a
    // different `v` are ignored on restore, forcing a fresh scan. Without
    // this, a sanitizer fix can't actually reach the user if they have a
    // stale cache for that page.
    if (tab.url) {
      chrome.storage.local.set({
        "bch.lastScan": { v: SCAN_CACHE_VERSION, url: tab.url, tracks, meta, coverUrl, pricing, ts: Date.now() }
      });
    }
  } catch (e) {
    if (!silent) toast((e && e.message) ? e.message : String(e));
    els.subtitle.textContent = "Ready";
  } finally {
    els.scan.disabled = false;
    els.scan.classList.remove("is-spinning");
  }
}

els.scan.onclick = () => runScan({});

// ---- Bootstrap ----

(async () => {
  // 1. Theme: sync from chrome.storage in case it differs from localStorage.
  try {
    const stored = await chrome.storage.local.get(["bch.theme", "bch.lastScan", "bch.batch"]);
    if (stored["bch.theme"] === "light" || stored["bch.theme"] === "dark") {
      applyTheme(stored["bch.theme"]);
    }

    // 2. Restore last scan if it matches the current tab's URL.
    const tab = await getActiveTab();
    currentTabUrl = tab?.url || "";
    const last = stored["bch.lastScan"];
    let restored = false;
    if (last && last.v === SCAN_CACHE_VERSION && last.url === currentTabUrl && Array.isArray(last.tracks) && last.tracks.length) {
      tracks = last.tracks;
      meta = last.meta || {};
      coverUrl = last.coverUrl || "";
      pricing = last.pricing || null;
      selected = new Set(tracks.filter(t => t.available).map(t => t.id));
      showScan();
      restored = true;
    }

    // 3. Restore the most recent batch progress (best-effort; may be from a
    //    previous album, but the user can dismiss by starting a new download).
    if (stored["bch.batch"]) renderProgress(stored["bch.batch"]);

    // 4. Auto-scan if we're on a Bandcamp page and didn't restore anything.
    if (!restored && isBandcampUrl(currentTabUrl)) {
      runScan({ silent: true });
    }
  } catch (e) {
    console.warn("[popup] bootstrap error:", e);
  }
})();

els.selectAll.onclick = () => {
  tracks.forEach(t => t.available && selected.add(t.id));
  render();
  updateDownloadBtn();
};

els.selectNone.onclick = () => {
  selected.clear();
  render();
  updateDownloadBtn();
};

els.downloadSelected.onclick = async () => {
  try {
    const chosen = tracks.filter(t => selected.has(t.id) && t.available);
    if (!chosen.length) return toast("No tracks selected");

    // Optimistic progress: show the bar at 0/N immediately so there's no gap
    // between the click and the first BC_PROGRESS message from the SW. Tag it
    // with the current URL so renderProgress' gate passes for this album.
    renderProgress({
      total: chosen.length,
      completed: 0,
      failed: 0,
      active: true,
      sourceUrl: currentTabUrl
    });

    const res = await chrome.runtime.sendMessage({
      type: "BC_DOWNLOAD_TRACKS",
      tracks: chosen,
      meta,
      coverUrl,
      sourceUrl: currentTabUrl
    });

    const lastErr = chrome.runtime.lastError && chrome.runtime.lastError.message;
    if (!res) throw new Error(lastErr || "No response from service worker");
    if (!res.ok) throw new Error(res.error || "Download failed");
  } catch (e) {
    toast((e && e.message) ? e.message : String(e));
  }
};
