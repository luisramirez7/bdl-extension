(() => {
  // chrome.downloads.download runs each path component through
  // net::IsSafePortablePathComponent, which rejects:
  //   - reserved chars (\/?%*:|"<>) — replaced with "-"
  //   - control and format chars (NUL, BOM, zero-width spaces, ZWJ, etc.)
  //   - components ending in "." or whitespace (Windows would strip them)
  //   - components that are exactly "." or ".."
  //   - empty components
  // Plus we normalize to NFC so combining marks (e.g. "é" as e + combining
  // acute) don't sneak past as multi-codepoint sequences.
  function sanitize(s) {
    let out = String(s || "").normalize("NFC");
    // Strip all Unicode control + format characters in one shot. \p{Cc} is the
    // C0/C1 control range (incl. tabs, nulls); \p{Cf} is the format category,
    // which catches zero-width spaces, ZWJ/ZWNJ, LTR/RTL marks, word joiners,
    // BOM, etc. — exactly the invisibles that get pasted into Bandcamp album
    // titles from PDF promo sheets and break chrome.downloads.
    out = out.replace(/[\p{Cc}\p{Cf}]/gu, "");
    // Replace reserved filesystem chars.
    out = out.replace(/[\/\\?%*:|"<>]/g, "-");
    // Collapse any whitespace (incl. NBSP / narrow NBSP) into a single space.
    out = out.replace(/\s+/g, " ");
    // Strip leading/trailing dots and spaces — Chrome rejects components that
    // change after trim, so we trim ourselves and stay byte-for-byte stable.
    out = out.replace(/^[. ]+|[. ]+$/g, "");
    // Avoid producing exactly "." or ".." (Chrome rejects them as segments).
    if (out === "." || out === "..") out = "_";
    return out;
  }

  function parseJSON(text) {
    try { return JSON.parse(text); } catch { return null; }
  }

  // Cover URL extraction with fallbacks:
  //   1) #tralbumArt a[href]  (bandcamp-dl style — highest-res link)
  //   2) og:image             (always present, lower-res)
  //   3) JSON-LD image        (last-resort)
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

  // Detect whether Bandcamp's own buy modal will accept $0 — i.e. the album is
  // name-your-price (`is_set_price` falsy) AND the minimum price is 0. When
  // true, the popup nudges the user to "buy" for 0 and get FLAC / 24-bit from
  // source instead of our 128 kbps MP3s.
  //
  // We deliberately do NOT trigger on `tralbum.freeDownloadPage`: many paid
  // albums also expose a freeDownloadPage (mailing-list promo, redeem-a-code
  // flows) that's unrelated to the buy modal, and using it caused false
  // positives on €6 NYP releases.
  const cur = tralbum.current || {};
  const minPrice = Number(cur.minimum_price ?? 0);
  const isNameYourPrice = !cur.is_set_price;
  const pricing = {
    canBuyForFree: isNameYourPrice && minPrice === 0,
    isNameYourPrice,
    minPrice,
    currency: tralbum.currency || cur.currency || ""
  };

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
    coverUrl,
    pricing
  };
})();
