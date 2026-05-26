// Minimal ID3v2.3 writer for the Bandcamp download extension.
// Public API:
//   self.ID3.writeTaggedMp3(mp3Uint8Array, tags) -> Uint8Array
//     tags = {
//       title, artist, album, trackNum,          // strings (or numbers for trackNum)
//       picture: { data: Uint8Array, mime: "image/jpeg" }   // optional
//     }
//
// Only the five frames we need are emitted: TIT2, TPE1, TALB, TRCK, APIC.
// Text frames use UTF-16 (BOM + LE) for broad player compat; APIC description
// uses Latin-1 with a single null terminator (description is empty).
//
// ID3v2.3 tag size uses synchsafe (7-bits-per-byte) ints; frame sizes use
// regular big-endian uint32 — those are not the same in v2.3 and easy to mix up.
(function (global) {
  // 4-byte synchsafe (7 bits per byte) — for the v2.3 tag-size field only.
  function syncsafe(n) {
    return [(n >>> 21) & 0x7f, (n >>> 14) & 0x7f, (n >>> 7) & 0x7f, n & 0x7f];
  }

  // 4-byte big-endian uint32 — for frame sizes in v2.3.
  function uint32BE(n) {
    return [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
  }

  function latin1Bytes(str) {
    const s = String(str || "");
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
    return out;
  }

  // UTF-16LE bytes prefixed with the 0xFF 0xFE BOM.
  function utf16Bytes(str) {
    const s = String(str || "");
    const out = new Uint8Array(2 + s.length * 2);
    out[0] = 0xff;
    out[1] = 0xfe;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      out[2 + i * 2] = c & 0xff;
      out[2 + i * 2 + 1] = (c >>> 8) & 0xff;
    }
    return out;
  }

  function concat(arrays) {
    let total = 0;
    for (const a of arrays) total += a.length;
    const out = new Uint8Array(total);
    let off = 0;
    for (const a of arrays) {
      out.set(a, off);
      off += a.length;
    }
    return out;
  }

  // 10-byte frame header: 4-char ID + 4-byte BE size + 2-byte flags.
  function frameHeader(id, payloadLen) {
    if (id.length !== 4) throw new Error("Frame id must be 4 chars: " + id);
    return new Uint8Array([
      id.charCodeAt(0), id.charCodeAt(1), id.charCodeAt(2), id.charCodeAt(3),
      ...uint32BE(payloadLen),
      0x00, 0x00
    ]);
  }

  // Text-information frame: <enc=0x01><BOM+UTF-16LE text>
  function textFrame(id, value) {
    if (value == null || value === "") return new Uint8Array(0);
    const body = concat([new Uint8Array([0x01]), utf16Bytes(value)]);
    return concat([frameHeader(id, body.length), body]);
  }

  // APIC (attached picture) frame body:
  //   <enc=0x00>                       (encoding for the description field)
  //   <MIME as Latin-1, 0x00-terminated>
  //   <picture type=0x03>              (Front cover)
  //   <description="" + 0x00>          (one-byte terminator since enc=Latin-1)
  //   <picture data>
  function apicFrame(mime, pictureBytes) {
    if (!pictureBytes || !pictureBytes.length) return new Uint8Array(0);
    const body = concat([
      new Uint8Array([0x00]),
      latin1Bytes(mime || "image/jpeg"),
      new Uint8Array([0x00]),
      new Uint8Array([0x03]),
      new Uint8Array([0x00]),
      pictureBytes
    ]);
    return concat([frameHeader("APIC", body.length), body]);
  }

  // If the audio already starts with an ID3v2 tag, skip past it so we don't
  // emit two stacked tag headers. (Bandcamp's mp3-128 stream doesn't ship one
  // in practice, but cheap insurance.)
  function stripExistingTag(bytes) {
    if (bytes.length < 10) return bytes;
    if (bytes[0] !== 0x49 || bytes[1] !== 0x44 || bytes[2] !== 0x33) return bytes;
    const sz =
      ((bytes[6] & 0x7f) << 21) |
      ((bytes[7] & 0x7f) << 14) |
      ((bytes[8] & 0x7f) << 7) |
      (bytes[9] & 0x7f);
    return bytes.subarray(10 + sz);
  }

  function writeTaggedMp3(mp3Bytes, tags) {
    tags = tags || {};
    const frames = concat([
      textFrame("TIT2", tags.title),
      textFrame("TPE1", tags.artist),
      textFrame("TALB", tags.album),
      textFrame("TRCK", tags.trackNum != null ? String(tags.trackNum) : ""),
      tags.picture && tags.picture.data && tags.picture.data.length
        ? apicFrame(tags.picture.mime || "image/jpeg", tags.picture.data)
        : new Uint8Array(0)
    ]);

    const header = new Uint8Array([
      0x49, 0x44, 0x33,   // "ID3"
      0x03, 0x00,         // v2.3.0
      0x00,               // flags
      ...syncsafe(frames.length)
    ]);

    const audio = stripExistingTag(mp3Bytes);
    return concat([header, frames, audio]);
  }

  global.ID3 = { writeTaggedMp3 };
})(typeof self !== "undefined" ? self : globalThis);
