// Animated-QR frames "OLY1/<i>/<n>/<crc32 hex>/<base32>" (the same format as olympus core), for the browser.
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return ((c ^ 0xffffffff) >>> 0).toString(16).padStart(8, "0"); };
export function unbase32(s) { let bits = 0, v = 0; const o = []; for (const c of s) { const i = B32.indexOf(c); if (i < 0) throw new Error("bad base32"); v = (v << 5) | i; bits += 5; if (bits >= 8) { o.push((v >>> (bits - 8)) & 255); bits -= 8; } } return new Uint8Array(o); }
/// Collects frames in any order; add() returns { done, value } once all are in and the CRC matches.
export function frameCollector() {
  const got = new Map(); let total = 0, crc = "";
  return {
    add(f) {
      const m = /^OLY1\/(\d+)\/(\d+)\/([0-9a-f]{8})\/([A-Z2-7]*)$/.exec(String(f).trim());
      if (!m) throw new Error("not an Olympus frame");
      if (crc && m[3] !== crc) got.clear();
      crc = m[3]; total = +m[2]; got.set(+m[1], m[4]);
      if (got.size < total) return { done: false, have: got.size, total };
      const data = unbase32(Array.from({ length: total }, (_, i) => got.get(i + 1)).join(""));
      if (crc32(data) !== crc) throw new Error("the frames don't add up (CRC): show the QR again");
      return { done: true, value: JSON.parse(new TextDecoder().decode(data)) };
    },
    progress: () => ({ have: got.size, total }),
  };
}
