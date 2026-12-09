// Outbound requests made for agents (x402 fetch). Olympus fix: no private, loopback, link-local or otherwise internal
// address may be reached (SSRF), checked on the address actually connected to (so DNS can't swap it after the check),
// redirects are not followed, and the body read is capped.
import dns from "node:dns";
import net from "node:net";
import { Agent, fetch as ufetch } from "undici";

const blocked = new net.BlockList();
for (const [a, p] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4]]) blocked.addSubnet(a, p, "ipv4");
for (const [a, p] of [["::", 128], ["::1", 128], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8], ["64:ff9b::", 96], ["2001:db8::", 32], ["100::", 64]]) blocked.addSubnet(a, p, "ipv6");

export function isPrivateIp(ip) {
  ip = String(ip).replace(/^\[|\]$/g, "");
  const m = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (m) ip = m[1];
  // IPv4 tucked into IPv6 in hex (::7f00:1, ::ffff:7f00:1): judge the embedded IPv4
  const h = /^::(?:ffff:)?([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(ip);
  if (h) { const x = parseInt(h[1], 16), y = parseInt(h[2], 16); ip = [x >> 8, x & 255, y >> 8, y & 255].join("."); }
  const type = net.isIP(ip);
  if (!type) return true; // not an address: treat as unsafe
  return blocked.check(ip, type === 4 ? "ipv4" : "ipv6");
}

/// host or host:port entries that may be reached even though they are private (OLYMPUS_AGENT_ALLOW_HOSTS, comma-separated).
const extra = new Set(), prefixes = new Set();
export const allowHost = (h) => extra.add(String(h).toLowerCase());
/// One URL prefix that may be reached (the companion's own demo API: its host, port and /demo/ path only).
export const allowPrefix = (p) => prefixes.add(new URL(p).href);
const allowed = (u) => {
  for (const p of prefixes) if (u.href.startsWith(p)) return true;
  const list = new Set([...extra, ...String(process.env.OLYMPUS_AGENT_ALLOW_HOSTS || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean)]);
  return list.has(u.host.toLowerCase()) || list.has(u.hostname.toLowerCase());
};

const guarded = new Agent({
  connect: {
    lookup(host, opts, cb) {
      dns.lookup(host, { ...opts, all: true }, (err, addrs) => {
        if (err) return cb(err);
        const bad = addrs.find((a) => isPrivateIp(a.address));
        if (bad) return cb(Object.assign(new Error(`${host} resolves to a private address (${bad.address}): refused`), { code: "EBLOCKED" }));
        if (opts?.all) cb(null, addrs); else cb(null, addrs[0].address, addrs[0].family);
      });
    },
  },
});

/// fetch for agents: http(s) only, public hosts only (or allowlisted), no redirects, body capped at `maxBytes`.
export async function safeFetch(url, init = {}, { maxBytes = 65536, timeoutMs = 20000 } = {}) {
  const u = new URL(url);
  if (!["http:", "https:"].includes(u.protocol)) throw new Error("only http and https URLs");
  if (u.username || u.password) throw new Error("no credentials in URLs");
  const ok = allowed(u);
  if (!ok && net.isIP(u.hostname.replace(/^\[|\]$/g, "")) && isPrivateIp(u.hostname)) throw new Error(`${u.hostname} is a private address: refused`);
  if (!ok && /^localhost$|\.localhost$|\.local$|\.internal$/i.test(u.hostname)) throw new Error(`${u.hostname} is a local name: refused`);
  const res = await ufetch(u, { ...init, redirect: "manual", signal: AbortSignal.timeout(timeoutMs), ...(ok ? {} : { dispatcher: guarded }) });
  // read at most maxBytes
  const chunks = []; let size = 0;
  if (res.body) for await (const c of res.body) { size += c.length; if (size > maxBytes) { chunks.push(c.subarray(0, c.length - (size - maxBytes))); break; } chunks.push(c); }
  const buf = Buffer.concat(chunks);
  return { status: res.status, headers: res.headers, text: () => buf.toString("utf8"), json: () => JSON.parse(buf.toString("utf8")) };
}
