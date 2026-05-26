(() => {
  function sanitize(s) {
    return String(s || "")
      .replace(/[\/\\?%*:|"<>]/g, "-")
      .replace(/\s+/g, " ")
      .trim();
  }

  function parseJSON(text) {
    try { return JSON.parse(text); } catch { return null; }
  }

  // ✅ Option A: cover matches the current page
  // Robust cover URL extraction with fallbacks:
  // 1) #tralbumArt a[href] (bandcamp-dl style)
  // 2) og:image
  // 3) LD+JSON image
  function getCoverUrl() {
    const a = document.querySelector("#tralbumArt a[href]");
    const href = a?.getAttribute("href");
    if (href) return href;

    const og = document.querySelector('meta[property="og:image"]')?.getAttribute("content");
    if (og) return og;

    const ldText = document.querySelector('script[type="application/ld+json"]')?.textContent;
    if (ldText) {
      const ld = parseJSON(ldText);
      const img = Array.isArray(ld?.image) ? ld.image[0] : ld?.image;
      if (typeof img === "string" && img) return img;
    }

    return "";
  }

  const trEl = document.querySelector("script[data-tralbum]");
  if (!trEl) {
    return { tracks: [], meta: {}, coverUrl: getCoverUrl() };
  }

  const tralbum = parseJSON(trEl.getAttribute("data-tralbum"));
  if (!tralbum?.trackinfo) {
    return { tracks: [], meta: {}, coverUrl: getCoverUrl() };
  }

  const ld = parseJSON(
    document.querySelector('script[type="application/ld+json"]')?.textContent || ""
  );

  const artist = sanitize(ld?.byArtist?.name || tralbum.artist || "");
  const albumTitle = sanitize(ld?.name || tralbum.current?.title || "");

  const coverUrl = getCoverUrl();

  const tracks = tralbum.trackinfo.map((t, i) => {
    const mp3 = t?.file?.["mp3-128"];
    const url = mp3 ? (mp3.startsWith("http") ? mp3 : `https:${mp3}`) : "";

    const trackNum = t.track_num || i + 1;
    const title = t.title || `Track ${trackNum}`;

    const filename = url
      ? `${artist}/${albumTitle}/${String(trackNum).padStart(2, "0")} - ${sanitize(title)}.mp3`
      : undefined;

    return {
      id: String(t.track_id || i),
      title,
      artist: t.artist || artist,
      trackNum,
      url,
      available: Boolean(url),
      filename
    };
  });

  return {
    tracks,
    meta: { artist, albumTitle },
    coverUrl
  };
})();
