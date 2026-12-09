// Per-client rate limits and lockouts, kept in memory.
import { CONFIG } from "./config.mjs";

/// The client's address. Olympus fix: x-real-ip / x-forwarded-for are trusted only when OLYMPUS_TRUST_PROXY=1 (your own
/// reverse proxy overwrites them); otherwise anyone could send a new header on every request and dodge every limit.
export function clientIp(req) {
  if (CONFIG.trustProxy) {
    const real = req.headers["x-real-ip"];
    if (real) return String(real).trim();
    const xff = String(req.headers["x-forwarded-for"] || "").split(",").map((s) => s.trim()).filter(Boolean);
    if (xff.length) return xff[xff.length - 1]; // the hop your proxy added
  }
  return String(req.socket?.remoteAddress || "?");
}

/// Sliding-window limiter. Olympus fix: the map is size-capped and evicts the least recently used keys one by one
/// instead of being wiped (a wipe would hand every locked-out client a fresh start).
export class Limiter {
  constructor({ max, perMs, cap = 10_000, message = "too many requests; wait a little and try again" }) {
    Object.assign(this, { max, perMs, cap, message });
    this.map = new Map();
  }
  recent(key, now = Date.now()) { return (this.map.get(key) || []).filter((t) => now - t < this.perMs); }
  blocked(key) { return this.recent(key).length >= this.max; }
  /// Counts one try; throws 429 when over the limit.
  hit(key) {
    const now = Date.now(), a = this.recent(key, now);
    if (a.length >= this.max) throw Object.assign(new Error(this.message), { status: 429 });
    a.push(now); this.set(key, a);
  }
  /// Records a miss without checking (for lockouts: check blocked() first, then miss() on failure).
  miss(key) { const a = this.recent(key); a.push(Date.now()); this.set(key, a); }
  set(key, a) {
    this.map.delete(key); this.map.set(key, a);
    while (this.map.size > this.cap) this.map.delete(this.map.keys().next().value);
  }
  get size() { return this.map.size; }
}
