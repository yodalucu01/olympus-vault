// Olympus Vault: the page. Plain DOM, no framework, no network. Everything it does goes through window.olympus (IPC).
import QRCode from "qrcode";
import jsQR from "jsqr";

const api = window.olympus;
const VERSION = typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "dev";

// ================================================================== tiny DOM kit
const SVGNS = "http://www.w3.org/2000/svg";
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  if (props) for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "style") Object.assign(el.style, v);
    else if (k.startsWith("on")) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === "value") el.value = v;
    else if (k === "checked" || k === "disabled" || k === "selected") el[k] = !!v;
    else if (k === "ref") v(el);
    else el.setAttribute(k, v === true ? "" : v);
  }
  add(el, kids);
  return el;
}
const put = (el, ...kids) => { el.replaceChildren(); return add(el, kids); };
function add(el, kids) { for (const k of kids.flat(Infinity)) { if (k == null || k === false) continue; el.append(k instanceof Node ? k : document.createTextNode(String(k))); } return el; }
const ICONS = {
  vault: "M4 7h16v12H4zM4 7l2-3h12l2 3M9 13h6M12 10v6", send: "M4 12l16-8-6 16-3-7-7-1z", agents: "M12 12a4 4 0 100-8 4 4 0 000 8zM4 20c1.5-4 4.5-6 8-6s6.5 2 8 6",
  guardian: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3zM9 12l2 2 4-4", keys: "M14 10a4 4 0 11-1.2-2.8L21 15v3h-3v-2h-2v-2h-2l-1.2-1.2", history: "M12 7v5l3 2M3 12a9 9 0 109-9 9 9 0 00-7 3.3M3 4v4h4",
  settings: "M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z",
  lock: "M6 11h12v9H6zM8 11V8a4 4 0 118 0v3", qr: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 14h2v2h-2zM14 18h2v2h-2zM18 18h2v2h-2z", scan: "M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M4 12h16",
  file: "M14 3H6v18h12V7l-4-4zM14 3v4h4", save: "M12 4v11M7 10l5 5 5-5M5 20h14", copy: "M9 9h11v11H9zM5 15H4V4h11v1", check: "M5 12l5 5 9-10", x: "M6 6l12 12M18 6L6 18",
  pause: "M8 5v14M16 5v14", play: "M7 5l12 7-12 7z", shield: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z", sync: "M20 11a8 8 0 00-14.9-3M4 4v4h4M4 13a8 8 0 0014.9 3M20 20v-4h-4",
  print: "M7 9V3h10v6M7 17H4v-7h16v7h-3M7 14h10v7H7z", eye: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 15a3 3 0 100-6 3 3 0 000 6z", bolt: "M13 2L4 14h7l-1 8 9-12h-7z",
  relay: "M4 7h13l-3-3M20 17H7l3 3", spark: "M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M6 18l2.5-2.5M15.5 8.5L18 6",
};
function icon(name) { const s = document.createElementNS(SVGNS, "svg"); s.setAttribute("viewBox", "0 0 24 24"); const p = document.createElementNS(SVGNS, "path"); p.setAttribute("d", ICONS[name] || ""); p.setAttribute("stroke-linecap", "round"); p.setAttribute("stroke-linejoin", "round"); s.append(p); return s; }
const btn = (label, onclick, cls = "ghost", ic) => h("button", { class: "btn " + cls, onclick }, ic ? icon(ic) : null, label);
const field = (label, input, hint) => h("label", { class: "f" }, h("span", null, label, hint ? h("em", null, hint) : null), input);
const short = (a) => (a ? String(a).slice(0, 8) + "…" + String(a).slice(-6) : "—");
const isZero = (a) => !a || /^0x0{40}$/i.test(a);
function fmtUnits(v, dec) { const s = BigInt(v).toString().padStart(dec + 1, "0"); const i = s.slice(0, s.length - dec), f = s.slice(s.length - dec).replace(/0+$/, ""); return (i.replace(/\B(?=(\d{3})+(?!\d))/g, ",")) + (f ? "." + f.slice(0, 8) : ""); }
const ago = (t) => { const s = Math.round((Date.now() - t) / 1000); if (s < 60) return "just now"; if (s < 3600) return Math.floor(s / 60) + " min ago"; if (s < 86400) return Math.floor(s / 3600) + " h ago"; return Math.floor(s / 86400) + " d ago"; };
const when = (t) => new Date(t).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
function copyText(t) { navigator.clipboard.writeText(t).then(() => toast("Copied"), () => toast("Couldn't copy", true)); }
const copyBtn = (t) => h("button", { class: "iconbtn", title: "Copy", onclick: (e) => { e.stopPropagation(); copyText(t); } }, icon("copy"));

function toast(msg, err) { const t = h("div", { class: "toast" + (err ? " err" : "") }, msg); document.getElementById("toast-root").append(t); setTimeout(() => { t.style.opacity = "0"; t.style.transition = "opacity .4s"; setTimeout(() => t.remove(), 400); }, err ? 5200 : 2600); }

// ================================================================== modal + busy overlay
let modalStack = [];
function modal(content, { wide = false, onClose } = {}) {
  const root = document.getElementById("modal-root");
  const box = h("div", { class: "modal" + (wide ? " wide" : "") }, content);
  const scrim = h("div", { class: "scrim", onmousedown: (e) => { if (e.target === scrim && !box.dataset.locked) close(); } }, box);
  const close = () => { scrim.remove(); modalStack = modalStack.filter((m) => m !== close); onClose?.(); };
  modalStack.push(close); root.append(scrim);
  return { close, box };
}
const closeAllModals = () => [...modalStack].forEach((c) => c());
const modalHead = (title, sub, eyebrow) => h("div", { class: "modal-head" }, h("div", { class: "col gap-s" }, eyebrow ? h("div", { class: "eyebrow" }, eyebrow) : null, h("h2", { class: "gold-text" }, title), sub ? h("p", { class: "muted small" }, sub) : null), h("button", { class: "iconbtn", onclick: () => modalStack.at(-1)?.() }, icon("x")));

let busyEl = null;
function busyOpen(title, label, determinate) {
  busyClose();
  const t0 = Date.now(); let lbl, bar, el, timer;
  const card = h("div", { class: "busy-card" },
    h("div", { class: "wreath" }, h("img", { src: "img/mark.png", alt: "" })),
    h("h2", { class: "gold-text" }, title), lbl = h("p", { class: "dim small" }, label || "Working…"),
    h("div", { class: "bar" + (determinate ? "" : " indet") }, bar = h("i", { style: { width: "3%" } })),
    el = h("p", { class: "tiny muted num" }, "0 s · offline"));
  const scrim = h("div", { class: "scrim" }, card);
  document.getElementById("modal-root").append(scrim);
  timer = setInterval(() => { el.textContent = Math.round((Date.now() - t0) / 1000) + " s · offline, nothing leaves this computer"; }, 500);
  const off = api.onProgress((p) => { if (p.label) lbl.textContent = p.label; if (determinate && typeof p.pct === "number") bar.style.width = Math.max(3, Math.round(p.pct * 100)) + "%"; });
  busyEl = { close: () => { clearInterval(timer); off(); scrim.remove(); } };
}
function busyClose() { busyEl?.close(); busyEl = null; }

/// Calls the vault service; long calls show the busy overlay. Errors become toasts unless `quiet`.
async function call(cmd, args, opts = {}) {
  if (opts.busy) busyOpen(opts.busy, opts.label, opts.determinate);
  try { return await api.call(cmd, args); }
  catch (e) { if (!opts.quiet) toast(e.message, true); throw e; }
  finally { if (opts.busy) busyClose(); }
}

// ================================================================== app state
const A = { status: null, ov: null, page: "vault", networks: [], wizard: null };
async function refresh() {
  A.status = await call("status");
  A.ov = A.status.overview;
  if (!A.networks.length) A.networks = await call("networks");
}
async function boot() { await refresh(); render(); }
function render() {
  const app = document.getElementById("app"); app.replaceChildren();
  if (A.wizard) return app.append(renderWizard());
  if (!A.status.exists) return app.append(renderWelcome());
  if (!A.status.unlocked) return app.append(renderLock());
  app.append(renderShell());
}
const go = (page) => { A.page = page; render(); document.querySelector(".content")?.scrollTo(0, 0); };
async function reloadOverview() { A.ov = await call("overview"); render(); }

// ================================================================== welcome + lock
const gateBrand = (big = true) => [h("div", { class: "wreath", style: big ? null : { width: "150px", height: "150px" } }, h("img", { src: "img/wreath.png", alt: "Olympus laurel" })), h("div", { class: "title-xl gold-text" }, "Olympus"), h("div", { class: "eyebrow", style: { marginTop: "-10px" } }, "Vault · offline · post-quantum")];
function renderWelcome() {
  return h("div", { class: "gate" }, h("div", { class: "gate-inner" }, gateBrand(),
    h("p", { class: "tagline" }, "Your seed and your post-quantum keys are made here, kept here and used here. Signatures leave as an animated QR or a file, never over a network."),
    h("div", { class: "badges" }, ["ML-DSA-65 · FIPS 204", "SLH-DSA-128s · FIPS 205", "ML-KEM-768 · FIPS 203"].map((b) => h("span", { class: "chip gold" }, b))),
    h("div", { class: "col", style: { width: "min(460px,100%)", marginTop: "10px" } },
      btn("Create a new vault", () => startWizard("new"), "gold lg block"),
      h("div", { class: "row" }, btn("Restore from 24 words", () => startWizard("words"), "ghost block"), btn("Restore from 2 shares", () => startWizard("shares"), "ghost block"))),
    h("p", { class: "tiny muted" }, "Olympus Vault " + VERSION + " · this window has no way to reach the internet: Settings → Prove it's offline")));
}
function renderLock() {
  let input, err, b;
  const submit = async () => {
    if (!input.value) return;
    b.classList.add("busy"); err.textContent = "";
    try { A.ov = await call("unlock", { password: input.value }, { quiet: true, busy: "Unlocking", label: "Opening the sealed vault file" }); input.value = ""; await refresh(); A.page = "vault"; render(); }
    catch (e) { err.textContent = e.message; input.select(); b.classList.remove("busy"); }
  };
  const el = h("div", { class: "gate" }, h("div", { class: "gate-inner" }, gateBrand(),
    h("p", { class: "tagline" }, "The vault is locked. Its file on this computer is sealed with your password."),
    h("div", { class: "form" },
      input = h("input", { type: "password", placeholder: "Password", autocomplete: "off", onkeydown: (e) => e.key === "Enter" && submit() }),
      b = btn("Unlock", submit, "gold lg block", "lock"),
      err = h("div", { class: "err" }, A.status.lockoutMs ? `Wait ${Math.ceil(A.status.lockoutMs / 1000)} s before the next try` : "")),
    h("div", { class: "badges" }, h("span", { class: "chip" }, h("span", { class: "dot", style: { width: "6px", height: "6px", borderRadius: "50%", background: "var(--gold)" } }), "Offline"), h("span", { class: "chip" }, "Sealed with XChaCha20-Poly1305"))));
  setTimeout(() => input.focus(), 60);
  return el;
}

// ================================================================== create / restore wizard
function startWizard(kind) {
  A.wizard = { kind, step: 0, words: null, challenge: [], s: { chainId: 4663, mode: "fast", guardian: "", evacuateTo: "", chainLen: 512, wotsHeight: 8, label: "Vault" } };
  render();
}
const WSTEPS = { new: ["Words", "Confirm", "Settings", "Passwords"], words: ["Words", "Settings", "Passwords"], shares: ["Shares", "Settings", "Passwords"] };
function renderWizard() {
  const W = A.wizard, steps = WSTEPS[W.kind], name = steps[W.step];
  const body = name === "Words" ? (W.kind === "new" ? wNewWords() : wRestoreWords()) : name === "Confirm" ? wConfirm() : name === "Shares" ? wShares() : name === "Settings" ? wSettings() : wPasswords();
  return h("div", { class: "gate" }, h("div", { class: "gate-inner wide" },
    h("div", { class: "row between" }, h("div", { class: "row" }, h("img", { src: "img/mark.png", style: { width: "40px", height: "40px", borderRadius: "50%" } }), h("div", null, h("div", { class: "eyebrow" }, W.kind === "new" ? "New vault" : "Restore"), h("h1", { class: "gold-text", style: { marginTop: "6px" } }, name))),
      h("div", { class: "row" }, h("div", { class: "steps" }, steps.map((_, i) => h("i", { class: i <= W.step ? "on" : "" }))), btn("Cancel", () => { A.wizard = null; render(); }, "quiet"))),
    h("div", { class: "wizard" }, body)));
}
const next = () => { A.wizard.step++; render(); };
const back = () => { if (A.wizard.step === 0) A.wizard = null; else A.wizard.step--; render(); };
function wNewWords() {
  const W = A.wizard;
  if (!W.words) { call("newSeed").then((r) => { W.words = r.words; W.challenge = r.challenge; render(); }); return h("div", { class: "card" }, h("p", { class: "muted" }, "Making 256 bits of randomness…")); }
  let grid, shown = false;
  return h("div", { class: "card" }, h("div", { class: "card-head" }, h("div", null, h("h2", null, "Your 24 words"), h("p", { class: "desc" }, "Write them on paper, in order. They are the vault: anyone who has them owns it, and they are shown only now. Never type them into a website or a phone."))),
    grid = h("div", { class: "words blur" }, W.words.map((w, i) => h("div", null, h("em", null, i + 1), h("span", null, w)))),
    h("div", { class: "row between", style: { marginTop: "20px" } },
      btn("Reveal", (e) => { shown = !shown; grid.classList.toggle("blur", !shown); e.currentTarget.lastChild.textContent = shown ? "Hide" : "Reveal"; }, "quiet", "eye"),
      h("div", { class: "row" }, btn("Back", back, "quiet"), btn("I wrote them down", next, "gold"))));
}
function wConfirm() {
  const W = A.wizard, inputs = {}; let err;
  const go2 = async () => { const answers = Object.fromEntries(Object.entries(inputs).map(([i, el]) => [i, el.value])); try { await call("confirmSeed", { answers }, { quiet: true }); next(); } catch (e) { err.textContent = e.message; } };
  return h("div", { class: "card" }, h("div", { class: "card-head" }, h("div", null, h("h2", null, "Check your paper"), h("p", { class: "desc" }, "Type these three words from what you wrote down."))),
    h("div", { class: "grid3" }, W.challenge.map((i) => field("Word #" + (i + 1), inputs[i] = h("input", { class: "mono", autocomplete: "off", spellcheck: "false", onkeydown: (e) => e.key === "Enter" && go2() })))),
    err = h("div", { class: "err", style: { marginTop: "12px" } }),
    h("div", { class: "row end", style: { marginTop: "8px" } }, btn("Back", back, "quiet"), btn("Continue", go2, "gold")));
}
function wRestoreWords() {
  const ins = []; let err;
  const spread = (e) => { const parts = e.target.value.trim().split(/\s+/); if (parts.length > 1) { const start = ins.indexOf(e.target); parts.forEach((p, k) => { if (ins[start + k]) ins[start + k].value = p.toLowerCase(); }); } };
  const go2 = async () => { try { await call("restoreWords", { words: ins.map((i) => i.value).join(" ") }, { quiet: true }); next(); } catch (e) { err.textContent = e.message; } };
  return h("div", { class: "card" }, h("div", { class: "card-head" }, h("div", null, h("h2", null, "Type your 24 words"), h("p", { class: "desc" }, "Paste the whole phrase into the first box, or type word by word. Same words, same keys, on any computer."))),
    h("div", { class: "words" }, Array.from({ length: 24 }, (_, i) => h("div", null, h("em", null, i + 1), ins[i] = h("input", { autocomplete: "off", spellcheck: "false", oninput: spread })))),
    err = h("div", { class: "err", style: { marginTop: "12px" } }),
    h("div", { class: "row end" }, btn("Back", back, "quiet"), btn("Continue", go2, "gold")));
}
function wShares() {
  const mk = (n, x) => { let sel, ta; const el = h("div", { class: "card flat col" }, h("div", { class: "row between" }, h("h3", null, "Share " + n), field("Number", sel = h("select", { style: { width: "110px" } }, [1, 2, 3].map((v) => h("option", { value: v, selected: v === x }, "Share " + v))))), ta = h("textarea", { class: "mono", placeholder: "the 24 words of this share", spellcheck: "false" })); return { el, get: () => ({ x: Number(sel.value), words: ta.value }) }; };
  const a = mk("A", 1), b = mk("B", 2); let err;
  const go2 = async () => { try { await call("restoreShares", { a: a.get(), b: b.get() }, { quiet: true }); next(); } catch (e) { err.textContent = e.message; } };
  return h("div", { class: "card" }, h("div", { class: "card-head" }, h("div", null, h("h2", null, "Two of your three shares"), h("p", { class: "desc" }, "Any two shares rebuild the seed. Each share is 24 words and a number (1, 2 or 3) printed on it."))),
    h("div", { class: "grid2" }, a.el, b.el), err = h("div", { class: "err", style: { marginTop: "12px" } }),
    h("div", { class: "row end" }, btn("Back", back, "quiet"), btn("Continue", go2, "gold")));
}
function wSettings() {
  const W = A.wizard, s = W.s; let err, adv;
  const netCards = h("div", { class: "choices" }, A.networks.map((n) => h("button", { class: "choice" + (s.chainId === n.id ? " on" : ""), onclick: () => { s.chainId = n.id; render(); } }, h("div", { class: "t" }, n.name), h("div", { class: "m" }, "chain " + n.id + " · " + n.assets.map((a) => a.symbol).join(", ") + (n.live ? " · live" : "")))));
  const modeCards = h("div", { class: "choices" },
    h("button", { class: "choice" + (s.mode === "fast" ? " on" : ""), onclick: () => { s.mode = "fast"; render(); } }, h("div", { class: "t" }, "Fast"), h("div", { class: "d" }, "A hash-chain link proves each action: commit, then reveal a block later. Cheapest gas."), h("div", { class: "m" }, "keccak hash chain + ML-DSA-65")),
    h("button", { class: "choice" + (s.mode === "strict" ? " on" : ""), onclick: () => { s.mode = "strict"; render(); } }, h("div", { class: "t" }, "Strict"), h("div", { class: "d" }, "A Winternitz one-time key under a Merkle root proves each action in one transaction."), h("div", { class: "m" }, "WOTS w=16 + Merkle + ML-DSA-65")));
  const g = h("input", { class: "mono", placeholder: "0x… an online key that can only send funds home", value: s.guardian, oninput: (e) => (s.guardian = e.target.value) });
  const c = h("input", { class: "mono", placeholder: "0x… your cold address", value: s.evacuateTo, oninput: (e) => (s.evacuateTo = e.target.value) });
  const label = h("input", { value: s.label, maxlength: "40", oninput: (e) => (s.label = e.target.value) });
  const cl = h("input", { class: "mono", type: "number", min: "8", max: "8192", value: s.chainLen, oninput: (e) => (s.chainLen = Number(e.target.value)) });
  const wh = h("select", { onchange: (e) => (s.wotsHeight = Number(e.target.value)) }, [4, 6, 8, 10].map((v) => h("option", { value: v, selected: s.wotsHeight === v }, `${v} · ${2 ** v} one-time keys`)));
  const go2 = () => { const bad = [[s.guardian, "Guardian"], [s.evacuateTo, "cold address"]].find(([v]) => v && !/^0x[0-9a-fA-F]{40}$/.test(v.replace(/\s+/g, ""))); if (bad) { err.textContent = bad[1] + ": not an address"; return; } if (!!s.guardian !== !!s.evacuateTo) { err.textContent = "Set both the Guardian and the cold address, or neither"; return; } next(); };
  return h("div", { class: "col gap-l" },
    h("div", { class: "card" }, h("div", { class: "card-head" }, h("div", null, h("h2", null, "Network"), h("p", { class: "desc" }, "The vault lives on one network, fixed by its signed genesis. Robinhood Chain is where Olympus is live."))), netCards),
    h("div", { class: "card" }, h("div", { class: "card-head" }, h("div", null, h("h2", null, "Verification mode"), h("p", { class: "desc" }, "You can switch later, also to NIST mode (the contract verifies ML-DSA-65 itself) once the companion has set it up."))), modeCards),
    h("div", { class: "card" }, h("div", { class: "card-head" }, h("div", null, h("h2", null, "Guardian"), h("p", { class: "desc" }, "Optional. If danger shows up while you sleep, the Guardian moves everything to your cold address. It can do nothing else. Both are signed into the genesis."))),
      h("div", { class: "grid2" }, field("Guardian address", g, "optional"), field("Cold (evacuation) address", c, "optional"))),
    h("div", { class: "card" }, h("div", { class: "card-head" }, h("div", null, h("h2", null, "Name and keys"), h("p", { class: "desc" }, "Defaults suit most vaults. A taller tree means more strict-mode actions before a rotation, and a longer build (about 3 s for 256 keys on this computer)."))),
      adv = h("div", { class: "grid3" }, field("Vault name", label), field("Hash-chain length", cl, "fast-mode actions"), field("One-time key tree", wh, "strict-mode actions"))),
    err = h("div", { class: "err" }),
    h("div", { class: "row end" }, btn("Back", back, "quiet"), btn("Continue", go2, "gold")));
}
function wPasswords() {
  const W = A.wizard; let p1, p2, d1, d2, err;
  const create = async () => {
    err.textContent = "";
    if (p1.value.length < 8) return (err.textContent = "The password needs at least 8 characters");
    if (p1.value !== p2.value) return (err.textContent = "The two passwords differ");
    if (d1.value && d1.value !== d2.value) return (err.textContent = "The two duress passwords differ");
    if (d1.value && d1.value === p1.value) return (err.textContent = "The duress password must differ from the password");
    try {
      A.ov = await call("create", { ...W.s, guardian: W.s.guardian.replace(/\s+/g, ""), evacuateTo: W.s.evacuateTo.replace(/\s+/g, ""), password: p1.value, duressPassword: d1.value || undefined }, { quiet: true, busy: "Forging your vault", label: "Deriving keys", determinate: true });
      A.wizard = null; await refresh(); A.page = "vault"; render(); toast("Vault created. Next: show the genesis QR to the companion.");
    } catch (e) { err.textContent = e.message; }
  };
  return h("div", { class: "col gap-l" },
    h("div", { class: "card" }, h("div", { class: "card-head" }, h("div", null, h("h2", null, "Password"), h("p", { class: "desc" }, "Seals the vault file on this computer. Wrong tries make you wait longer each time."))),
      h("div", { class: "grid2" }, field("Password", p1 = h("input", { type: "password", autocomplete: "new-password" }), "8+ characters"), field("Repeat", p2 = h("input", { type: "password", autocomplete: "new-password" })))),
    h("div", { class: "card" }, h("div", { class: "card-head" }, h("div", null, h("h2", null, "Duress password"), h("p", { class: "desc" }, "Optional. If someone forces you to unlock, type this one instead: it opens a decoy vault with small balances. The file looks the same either way."))),
      h("div", { class: "grid2" }, field("Duress password", d1 = h("input", { type: "password", autocomplete: "new-password" }), "optional"), field("Repeat", d2 = h("input", { type: "password", autocomplete: "new-password" })))),
    err = h("div", { class: "err" }),
    h("div", { class: "row end" }, btn("Back", back, "quiet"), btn("Create vault", create, "gold lg", "shield")));
}

// ================================================================== shell
const NAV = [["vault", "Vault"], ["send", "Send"], ["agents", "Agents"], ["guardian", "Guardian"], ["keys", "Keys"], ["history", "History"], ["settings", "Settings"]];
const TITLES = { vault: ["Vault", "Balances, deployment and status"], send: ["Send", "Stablecoins, the network coin or any token"], agents: ["Agents", "Allowances you sign once; agents never hold the vault's keys"],
  guardian: ["Guardian", "If danger shows up, funds go home to your cold address"], keys: ["Keys", "Post-quantum identity, one-time keys, modes and relayers"], history: ["History", "Every signed action, verification and export"], settings: ["Settings", "Offline proof, password, recovery and about"] };
function renderShell() {
  const o = A.ov, keysWarn = o.warnLinks || o.warnKeys;
  const side = h("aside", { class: "side" },
    h("div", { class: "brand" }, h("img", { src: "img/mark.png", alt: "" }), h("div", null, h("div", { class: "name gold-text" }, "Olympus"), h("div", { class: "sub" }, "Vault"))),
    h("nav", { class: "nav" }, NAV.map(([k, label]) => h("button", { class: A.page === k ? "on" : "", onclick: () => go(k) }, icon(k), label,
      k === "keys" && keysWarn ? h("span", { class: "badge" }, "low") : null, k === "vault" && !o.vault ? h("span", { class: "badge" }, "deploy") : null))),
    h("div", { class: "side-foot" },
      h("div", { class: "offline-pill" }, h("span", { class: "dot" }), h("div", null, h("div", { style: { color: "var(--text)" } }, "Offline"), h("div", { class: "tiny muted" }, "no network path exists"))),
      btn("Lock", lockNow, "ghost block sm", "lock")));
  const [title, crumb] = TITLES[A.page];
  const top = h("header", { class: "top" }, h("div", { class: "grow" }, h("h1", { class: "gold-text" }, title), h("div", { class: "crumb" }, crumb)),
    h("span", { class: "chip" }, o.network), h("span", { class: "chip gold" }, o.mode.toUpperCase()), h("span", { class: "chip mono", title: "Identity fingerprint: keccak256 of the ML-DSA-65 key" }, o.fingerprint));
  const page = { vault: pVault, send: pSend, agents: pAgents, guardian: pGuardian, keys: pKeys, history: pHistory, settings: pSettings }[A.page]();
  return h("div", { class: "shell" }, side, h("main", { class: "main" }, top, h("div", { class: "content" }, page)));
}
async function lockNow() { await call("lock"); closeAllModals(); await refresh(); render(); }

// ================================================================== QR: show (animated) and scan (camera)
function drawQR(canvas, text) {
  const q = QRCode.create(text, { errorCorrectionLevel: "M" }), n = q.modules.size, m = 2, scale = Math.max(2, Math.floor(680 / (n + m * 2)));
  canvas.width = canvas.height = (n + m * 2) * scale;
  const c = canvas.getContext("2d"); c.fillStyle = "#fff"; c.fillRect(0, 0, canvas.width, canvas.height); c.fillStyle = "#000";
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.modules.data[y * n + x]) c.fillRect((x + m) * scale, (y + m) * scale, scale, scale);
}
/// Animated frames at ~8 fps with "frame i / n · size", plus save as a file.
function showFrames({ title, sub, frames, bytes, json, fileBase, what }) {
  let i = 0, playing = true, canvas, meta, pbtn;
  const tick = () => { drawQR(canvas, frames[i]); put(meta, "frame ", h("b", null, i + 1), " / " + frames.length + " · " + (bytes / 1024).toFixed(1) + " KB" + (what ? " · " + what : "")); };
  const timer = setInterval(() => { if (playing && frames.length > 1) { i = (i + 1) % frames.length; tick(); } }, 125);
  const m = modal([modalHead(title, sub, "Animated QR · offline"),
    h("div", { class: "qr-wrap" },
      h("div", null, h("div", { class: "qr-frame" }, canvas = h("canvas")), meta = h("div", { class: "qr-meta" })),
      h("div", { class: "col" },
        h("p", { class: "dim small" }, "Point the companion's camera at this code until every frame is read; any order works. Or save the file and carry it over."),
        h("div", { class: "note small" }, "The QR holds only public data and signatures. Nothing secret leaves this screen."),
        h("div", { class: "row wrap", style: { marginTop: "6px" } },
          pbtn = btn("Pause", () => { playing = !playing; pbtn.lastChild.textContent = playing ? "Pause" : "Play"; }, "ghost sm", "pause"),
          btn("Prev", () => { playing = false; i = (i - 1 + frames.length) % frames.length; tick(); }, "quiet sm"), btn("Next", () => { playing = false; i = (i + 1) % frames.length; tick(); }, "quiet sm")),
        h("div", { class: "row wrap" }, btn("Save file", () => saveText(fileBase + ".json", JSON.stringify(json, null, 1)), "ghost sm", "save"), btn("Save frames", () => saveText(fileBase + ".frames.txt", frames.join("\n") + "\n"), "ghost sm", "file")))),
    h("div", { class: "modal-foot" }, btn("Done", () => m.close(), "gold"))], { wide: true, onClose: () => clearInterval(timer) });
  tick();
  return m;
}
async function saveText(name, text) { try { const p = await api.saveFile(name, text); if (p) toast("Saved: " + p); } catch (e) { toast(e.message, true); } }

/// Read a QR (camera), a pasted block or a file; calls onText(text) once complete.
function openScanner({ title, sub, onText, allowSingle = true }) {
  let video, stream, raf, status, prog, ta, lines = new Set(), done = false;
  const finish = async (text) => { if (done) return; done = true; stop(); try { await onText(text); m.close(); } catch (e) { done = false; status.textContent = e.message; } };
  const stop = () => { cancelAnimationFrame(raf); stream?.getTracks().forEach((t) => t.stop()); stream = null; };
  const canvas = document.createElement("canvas"), ctx = canvas.getContext("2d", { willReadFrequently: true });
  let last = 0;
  const loop = async (ts) => {
    raf = requestAnimationFrame(loop);
    if (!video?.videoWidth || ts - last < 80) return; last = ts;
    const w = Math.min(720, video.videoWidth), hh = Math.round(video.videoHeight * (w / video.videoWidth));
    canvas.width = w; canvas.height = hh; ctx.drawImage(video, 0, 0, w, hh);
    const r = jsQR(ctx.getImageData(0, 0, w, hh).data, w, hh, { inversionAttempts: "attemptBoth" });
    if (!r?.data) return;
    if (r.data.startsWith("OLY1/")) {
      if (lines.has(r.data)) return; lines.add(r.data);
      try { const d = await api.call("decodeFrames", { lines: [...lines] }); if (d.done) return finish(d.text); prog.style.width = Math.round((d.have / d.total) * 100) + "%"; status.textContent = `frame ${d.have} / ${d.total} read`; }
      catch (e) { lines.clear(); status.textContent = e.message; }
    } else if (allowSingle) finish(r.data);
  };
  const startCam = async () => {
    try { stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false }); video.srcObject = stream; await video.play(); status.textContent = "Show the QR to the camera"; raf = requestAnimationFrame(loop); }
    catch (e) { status.textContent = "No camera available (" + (e.name || "error") + "). Paste the frames or load the file instead."; }
  };
  const m = modal([modalHead(title, sub, "Scan · camera stays on this computer"),
    h("div", { class: "scan col" },
      h("div", { class: "reticle" }, video = h("video", { muted: true, playsinline: true })),
      h("div", { class: "bar" }, prog = h("i", { style: { width: "0%" } })),
      status = h("div", { class: "small dim" }, "Starting the camera…"),
      h("hr", { class: "hair" }),
      field("Or paste the frames / JSON", ta = h("textarea", { class: "mono", placeholder: "OLY1/1/3/…", spellcheck: "false" })),
      h("div", { class: "row end" }, btn("Load file", async () => { const f = await api.openFile().catch((e) => toast(e.message, true)); if (f) finish(f.text); }, "ghost sm", "file"), btn("Use pasted text", () => ta.value.trim() && finish(ta.value), "gold sm")))],
  { wide: true, onClose: stop });
  startCam();
  return m;
}

// ================================================================== review -> sign -> QR (one flow for every action)
const WHAT = { Transfer: "a transfer", SetAllowance: "an agent allowance", Revoke: "an agent revocation", SetGuardian: "a Guardian change", SetMode: "a mode switch", SetRelayer: "a relayer change", Rotate: "a key rotation" };
async function reviewAndSign(action, after) {
  let p;
  try { p = await call("prepare", action, action.type === "rotate" ? { busy: "Preparing the rotation", label: "Building the next generation's keys" } : {}); } catch { return; }
  const isAmt = (k) => ["Amount", "Per day", "In total"].includes(k);
  const m = modal([modalHead("Decoded before you sign", "Read every line. This is exactly what the vault contract will do.", "Offline review"),
    h("div", { class: "review" },
      h("div", { class: "rh" }, h("div", { class: "serif" }, p.review.title), h("span", { class: "tag gold" }, `nonce ${p.nonce} · ${p.mode}`)),
      p.review.lines.map(([k, v]) => h("div", { class: "rl" }, h("div", { class: "k" }, k), h("div", { class: "v" + (isAmt(k) ? " amt" : "") }, v))),
      h("div", { class: "rl" }, h("div", { class: "k" }, "Network"), h("div", { class: "v", style: { fontFamily: "var(--sans)" } }, p.network)),
      h("div", { class: "rl" }, h("div", { class: "k" }, "Vault"), h("div", { class: "v small" }, p.vault)),
      h("div", { class: "rl" }, h("div", { class: "k" }, "Proof"), h("div", { class: "v small", style: { fontFamily: "var(--sans)" } }, p.proof + (p.mode !== "nist" ? " + ML-DSA-65 signature" : "")))),
    p.warnings.length ? h("div", { class: "col gap-s", style: { marginTop: "14px" } }, p.warnings.map((w) => h("div", { class: "note warn" }, w))) : null,
    h("div", { class: "modal-foot" }, btn("Cancel", () => m.close(), "quiet"), btn("Sign", async () => {
      m.close();
      try {
        const r = await call("sign", { draftId: p.draftId }, { busy: p.kindName === "Rotate" ? "Signing the rotation" : "Signing", label: p.kindName === "Rotate" ? "ML-DSA-65 + SLH-DSA-128s (about a minute)" : "ML-DSA-65" + (p.mode === "strict" ? " + one-time key" : p.mode === "fast" ? " + hash-chain link" : "") });
        A.ov = r.overview; render();
        showFrames({ title: "Signed: " + r.review.title, sub: "Relay it with the companion: scan these frames or load the file there.", frames: r.frames, bytes: r.bytes, json: r.bundle, fileBase: `olympus-${p.kindName.toLowerCase()}-n${r.bundle.nonce}`, what: "one " + r.bundle.mode + "-mode approval" });
        after?.(r);
      } catch {}
    }, "gold lg", "check"))], {});
}

// ================================================================== pages
const card = (title, desc, ...kids) => h("section", { class: "card" }, title ? h("div", { class: "card-head" }, h("div", null, h("h2", null, title), desc ? h("p", { class: "desc" }, desc) : null)) : null, ...kids);
const coin = (sym, alt) => h("div", { class: "coin" + (alt ? " alt" : "") }, String(sym).slice(0, 3));

function pVault() {
  const o = A.ov;
  const balances = o.balances.length ? h("div", { class: "list" }, o.balances.map((b, i) => h("div", { class: "bal" }, coin(b.symbol, i > 0), h("div", null, h("div", { style: { fontWeight: 500 } }, b.symbol), h("div", { class: "tiny muted mono" }, short(b.address))), h("div", { class: "num", style: { fontSize: "18px" } }, fmtUnits(b.amount, b.decimals)))))
    : h("div", { class: "empty" }, h("span", { class: "serif" }, "No status yet"), "Scan the companion's status QR to see balances here.");
  const hero = h("section", { class: "card hero" },
    h("div", { class: "eyebrow" }, o.label + " · " + o.network),
    o.vault ? h("div", { class: "row", style: { marginTop: "12px" } }, h("div", { class: "addr lg" }, o.vault), copyBtn(o.vault)) : h("div", { style: { marginTop: "12px" } }, h("div", { class: "serif", style: { fontSize: "20px" } }, "Not deployed yet"), h("p", { class: "dim small", style: { marginTop: "6px" } }, "Show the genesis QR to the companion. It deploys the vault contract and shows you its address.")),
    h("div", { class: "row", style: { marginTop: "16px", gap: "8px" } }, h("span", { class: "chip gold" }, o.mode.toUpperCase() + " mode"), o.guardianArmed ? h("span", { class: "chip ok" }, "Guardian armed") : h("span", { class: "chip" }, "No Guardian"), o.lastSync ? h("span", { class: "chip" }, "Synced " + ago(o.lastSync.t) + (o.lastSync.sealed ? " · ML-KEM sealed" : "")) : h("span", { class: "chip warn" }, "Never synced")),
    h("hr", { class: "hair" }), balances);
  const stats = h("div", { class: "stats" },
    h("div", { class: "stat" }, h("span", { class: "k" }, "Nonce"), h("span", { class: "v" }, o.nonce)),
    h("div", { class: "stat" }, h("span", { class: "k" }, "Generation"), h("span", { class: "v" }, o.epoch)),
    h("div", { class: "stat" }, h("span", { class: "k" }, "Hash-chain links"), h("span", { class: "v", style: { color: o.warnLinks ? "var(--warn)" : null } }, o.links.left, h("small", null, "/ " + o.links.total))),
    h("div", { class: "stat" }, h("span", { class: "k" }, "One-time keys"), h("span", { class: "v", style: { color: o.warnKeys ? "var(--warn)" : null } }, o.keys.left, h("small", null, "/ " + o.keys.total))));
  const genesis = card("Genesis", "The vault's birth certificate: every key and setting, signed by ML-DSA-65 and SLH-DSA-128s. The companion deploys the contract from it.",
    h("div", { class: "row wrap" },
      btn(o.genesisReady ? "Show deploy QR" : "Make deploy QR", async () => { try { const g = await call("genesis", {}, o.genesisReady ? {} : { busy: "Signing the genesis", label: "SLH-DSA-128s takes about a minute in this app" }); A.ov.genesisReady = true; showFrames({ title: "Genesis", sub: "Show this to the companion to deploy the vault on " + o.network + ".", frames: g.frames, bytes: g.bytes, json: g.genesis, fileBase: `olympus-genesis-${g.chainId}`, what: "deploy" }); } catch {} }, "gold", "qr"),
      btn(o.vault ? "Change address" : "Enter vault address", () => enterAddress(), "ghost", "scan")),
    o.vault ? h("p", { class: "tiny muted", style: { marginTop: "12px" } }, "Deployed at ", h("span", { class: "mono" }, short(o.vault))) : null);
  const sync = card("Sync", "The companion reads the chain and shows a status QR sealed to this vault's ML-KEM-768 key. Scanning it updates nonce, counters, mode and balances.",
    h("div", { class: "row wrap" }, btn("Scan status QR", () => doSync(), "gold", "sync"), btn("Load status file", async () => { const f = await api.openFile().catch(() => null); if (f) doSync(f.text); }, "ghost", "file")),
    o.lastSync ? h("p", { class: "tiny muted", style: { marginTop: "12px" } }, "Last status: nonce " + o.lastSync.nonce + ", generation " + o.lastSync.epoch + ", " + when(o.lastSync.t)) : null);
  return h("div", { class: "page" }, hero, stats, h("div", { class: "grid2" }, genesis, sync), pendingCard());
}
function pendingCard() {
  const o = A.ov, items = [];
  if (o.pendingMode) items.push(["mode", "Switch to " + o.pendingMode + " mode", "Signed. Relay it, then sync (or confirm by hand once the companion shows it mined)."]);
  if (o.pendingRotation) items.push(["rotation", "Key rotation to generation " + o.pendingRotation.epoch, "Signed. Relay it, then sync to move to the new keys."]);
  if (!items.length) return null;
  return card("Waiting for the chain", "Signed here, not yet confirmed by a status scan.", h("div", { class: "list" }, items.map(([what, t, s]) => h("div", { class: "li" }, h("div", { class: "ic" }, icon("sync")), h("div", null, h("div", { class: "t" }, t), h("div", { class: "s" }, s)),
    btn("Mark confirmed", async () => { try { A.ov = await call("confirmPending", { what }, what === "rotation" ? { busy: "Applying the rotation", label: "Rebuilding the next generation's keys" } : {}); render(); toast("Confirmed"); } catch {} }, "ghost sm")))));
}
function enterAddress() {
  openScanner({ title: "Vault address", sub: "Scan the companion's confirmation QR, or paste the address it shows.", onText: async (text) => { A.ov = await call("setVaultAddress", { input: text }, { quiet: true }); render(); toast("Vault address saved"); } });
}
function doSync(text) {
  const apply = async (t) => { const r = await call("sync", { input: t }, { quiet: true }); A.ov = r.overview; render(); toast(`Synced${r.sealed ? " (ML-KEM sealed)" : ""}: nonce ${r.before.nonce} → ${r.after.nonce}` + (r.notes.length ? " · " + r.notes.join(" · ") : "")); };
  if (text) return apply(text).catch((e) => toast(e.message, true));
  openScanner({ title: "Scan the status QR", sub: "From the companion: olympus status, or its dashboard's Sync view.", onText: apply, allowSingle: true });
}
const needVault = () => (A.ov.vault ? null : h("div", { class: "note warn" }, h("b", null, "Deploy first. "), "Signing needs the vault's address: Vault → Genesis → Enter vault address."));

function tokenPicker(state) {
  const o = A.ov, net = A.networks.find((n) => n.id === o.chainId);
  const wrap = h("div", { class: "col" });
  const draw = () => {
    put(wrap, 
      h("div", { class: "seg" }, [["stable", "Stablecoin"], ["native", o.native], ["custom", "Custom token"]].map(([k, l]) => h("button", { class: state.tokenKind === k ? "on" : "", onclick: () => { state.tokenKind = k; draw(); } }, l))),
      state.tokenKind === "stable" && net.assets.length > 1 ? field("Stablecoin", h("select", { onchange: (e) => (state.token = e.target.value) }, net.assets.map((a) => h("option", { value: a.address, selected: state.token === a.address }, a.symbol + " · " + short(a.address))))) : null,
      state.tokenKind === "custom" ? h("div", { class: "grid3" }, h("div", { class: "span2" }, field("Token address", h("input", { class: "mono", placeholder: "0x…", value: state.custom || "", oninput: (e) => (state.custom = e.target.value) }))),
        field("Decimals", h("input", { type: "number", min: "0", max: "36", value: state.decimals ?? 18, oninput: (e) => (state.decimals = e.target.value) })), field("Symbol", h("input", { maxlength: "12", value: state.symbol || "", placeholder: "optional", oninput: (e) => (state.symbol = e.target.value) }))) : null);
  };
  if (!state.token) state.token = net.assets[0].address;
  draw();
  const value = () => ({ tokenKind: state.tokenKind, token: state.tokenKind === "custom" ? state.custom : state.token, decimals: state.decimals ?? 18, symbol: state.symbol });
  return { el: wrap, value };
}
function pSend() {
  const S = { tokenKind: "stable" }, tp = tokenPicker(S); let amount, to;
  const form = card("New transfer", "Decoded in plain words on this screen before you sign, then carried out by the companion.",
    h("div", { class: "col gap-l" }, tp.el,
      h("div", { class: "grid2" }, field("Amount", amount = h("input", { class: "mono", placeholder: "0.00", inputmode: "decimal" })), field("Recipient", to = h("input", { class: "mono", placeholder: "0x…", spellcheck: "false" }))),
      h("div", { class: "row end" }, btn("Review", () => reviewAndSign({ type: "send", ...tp.value(), amount: amount.value.trim(), to: to.value }, () => { amount.value = ""; }), "gold lg", "eye"))));
  const o = A.ov;
  const side = card("Balances", "Last known from a status scan.", o.balances.length ? h("div", { class: "list" }, o.balances.map((b, i) => h("div", { class: "bal" }, coin(b.symbol, i > 0), h("div", null, b.symbol), h("div", { class: "num" }, fmtUnits(b.amount, b.decimals))))) : h("div", { class: "empty" }, "Sync to see balances"));
  return h("div", { class: "page" }, needVault(), h("div", { class: "grid2", style: { gridTemplateColumns: "1.6fr 1fr" } }, form, side),
    h("div", { class: "note" }, h("b", null, "Phishing can't change this screen. "), "There is no browser, extension or clipboard watcher on the key side: what you read in the review is what the ML-DSA-65 signature covers."));
}
function pAgents() {
  const o = A.ov, S = { tokenKind: "stable" }, tp = tokenPicker(S); let name, agent, daily, total, days, rmode = "any", rec, recWrap;
  const recSeg = h("div", { class: "seg" }, [["any", "Anyone"], ["fixed", "One fixed address"]].map(([k, l]) => h("button", { class: k === rmode ? "on" : "", onclick: (e) => { rmode = k; [...recSeg.children].forEach((c) => c.classList.toggle("on", c === e.currentTarget)); recWrap.style.display = k === "fixed" ? "" : "none"; } }, l)));
  const form = card("New allowance", "The agent spends from a capped allowance you sign once, enforced by the contract. It never holds the vault's keys.",
    h("div", { class: "col gap-l" },
      h("div", { class: "grid2" }, field("Agent name", name = h("input", { placeholder: "Scout · pays for data", maxlength: "40" }), "local label"), field("Agent address", agent = h("input", { class: "mono", placeholder: "0x… the agent's hot key" }))),
      tp.el,
      h("div", { class: "grid3" }, field("Daily cap", daily = h("input", { class: "mono", placeholder: "5" })), field("Total cap", total = h("input", { class: "mono", placeholder: "50" })), field("Expires in (days)", days = h("input", { class: "mono", type: "number", value: "30", min: "1" }))),
      field("Recipients", recSeg), recWrap = h("div", { style: { display: "none" } }, field("Fixed recipient", rec = h("input", { class: "mono", placeholder: "0x…" }))),
      h("div", { class: "row end" }, btn("Review", () => reviewAndSign({ type: "allowance", name: name.value, agent: agent.value, ...tp.value(), daily: daily.value.trim(), total: total.value.trim(), days: Number(days.value), recipientMode: rmode, recipient: rec.value }), "gold lg", "eye"))));
  let rv;
  const list = card("Agents with access", "Signed here; the chain is the truth once relayed.",
    o.agents.length ? h("div", { class: "list" }, o.agents.map((a) => h("div", { class: "li" }, h("div", { class: "ic" }, icon("agents")),
      h("div", null, h("div", { class: "t" }, a.name || short(a.agent), " ", h("span", { class: "tag " + (a.status === "revoked" ? "bad" : "ok") }, a.status === "revoked" ? "revoked" : "active")),
        h("div", { class: "s mono" }, short(a.agent) + (a.daily && a.token ? ` · ${fmtUnits(a.daily, a.token.decimals)} ${a.token.symbol}/day · ${fmtUnits(a.total, a.token.decimals)} total` : "") + (a.expiry ? " · until " + new Date(a.expiry * 1000).toLocaleDateString() : ""))),
      a.status !== "revoked" ? btn("Revoke", () => reviewAndSign({ type: "revoke", agent: a.agent }), "danger sm") : null))) : h("div", { class: "empty" }, h("span", { class: "serif" }, "No agents"), "Create an allowance to put one on duty."),
    h("hr", { class: "hair" }),
    h("div", { class: "row" }, rv = h("input", { class: "mono grow", placeholder: "Revoke any agent by address: 0x…" }), btn("Revoke", () => reviewAndSign({ type: "revoke", agent: rv.value }), "danger sm")));
  return h("div", { class: "page" }, needVault(), h("div", { class: "grid2", style: { gridTemplateColumns: "1.25fr 1fr", alignItems: "start" } }, form, list));
}
function pGuardian() {
  const o = A.ov; let g, c;
  const state = card("Guardian 24/7", "A Guardian key watches online. It can do one thing: call evacuate(), which sends every balance to your fixed cold address and cancels all agents. It can't send anywhere else.",
    h("div", { class: "kv" }, h("div", { class: "k" }, "Status"), h("div", { class: "v" }, o.guardianArmed ? h("span", { class: "tag ok" }, "armed") : h("span", { class: "tag" }, "not set")),
      h("div", { class: "k" }, "Guardian"), h("div", { class: "v addr" }, isZero(o.guardian) ? "—" : o.guardian), h("div", { class: "k" }, "Cold address"), h("div", { class: "v addr" }, isZero(o.evacuateTo) ? "—" : o.evacuateTo)));
  const form = card("Set the Guardian", "Signed here, relayed by the companion. The cold address should be a key that never goes online.",
    h("div", { class: "col gap-l" }, field("Guardian address", g = h("input", { class: "mono", placeholder: "0x…", value: isZero(o.guardian) ? "" : o.guardian })), field("Cold (evacuation) address", c = h("input", { class: "mono", placeholder: "0x…", value: isZero(o.evacuateTo) ? "" : o.evacuateTo })),
      h("div", { class: "row end" }, btn("Review", () => reviewAndSign({ type: "guardian", guardian: g.value, evacuateTo: c.value }, () => setTimeout(() => toast("After it's relayed, sync to see the new Guardian"), 300)), "gold lg", "eye"))));
  return h("div", { class: "page" }, needVault(), h("div", { class: "grid2", style: { alignItems: "start" } }, state, form));
}
function pKeys() {
  const o = A.ov; let cl, nistOk;
  const pct = (x) => Math.max(2, Math.round((x.left / x.total) * 100)) + "%";
  const identity = card("Post-quantum identity", "Three keys from your 24 words. None of them ever leaves this computer.",
    h("div", { class: "kv" }, h("div", { class: "k" }, "Fingerprint"), h("div", { class: "v mono gold-text", style: { fontSize: "16px" } }, o.fingerprint), h("div", { class: "k" }, "Identity"), h("div", { class: "v addr tiny" }, o.identity)),
    h("hr", { class: "hair" }),
    h("div", { class: "list" }, [["ML-DSA-65", "FIPS 204", "Signs every action and the genesis"], ["SLH-DSA-SHAKE-128s", "FIPS 205", "Signs the genesis and every key rotation"], ["ML-KEM-768", "FIPS 203", "Opens the status the companion seals to you"]].map(([n, f, d]) => h("div", { class: "li" }, h("div", { class: "ic" }, icon("keys")), h("div", null, h("div", { class: "t" }, n), h("div", { class: "s" }, d)), h("span", { class: "tag gold" }, f)))));
  const counters = card("One-time keys", "Fast mode spends one hash-chain link per action, strict mode one Winternitz key. Rotate before either runs out; you're warned at 10%.",
    h("div", { class: "col gap-l" },
      h("div", { class: "col gap-s" }, h("div", { class: "row between small" }, h("span", null, "Hash-chain links (fast)"), h("span", { class: "num" }, o.links.left + " / " + o.links.total)), h("div", { class: "bar" + (o.warnLinks ? " warn" : "") }, h("i", { style: { width: pct(o.links) } }))),
      h("div", { class: "col gap-s" }, h("div", { class: "row between small" }, h("span", null, "One-time keys (strict)"), h("span", { class: "num" }, o.keys.left + " / " + o.keys.total)), h("div", { class: "bar" + (o.warnKeys ? " warn" : "") }, h("i", { style: { width: pct(o.keys) } }))),
      o.warnLinks || o.warnKeys ? h("div", { class: "note warn" }, h("b", null, "Running low. "), "Rotate keys now: the last link is kept for the rotation itself.") : null,
      h("div", { class: "row" }, h("span", { class: "small dim" }, "Generation " + o.epoch), h("div", { class: "grow" }), field("New chain length", cl = h("input", { class: "mono", type: "number", value: o.links.total, style: { width: "120px" } })), h("div", { style: { alignSelf: "flex-end" } }, btn("Rotate keys", () => reviewAndSign({ type: "rotate", chainLen: Number(cl.value) }), "gold", "sync"))),
      o.pendingRotation ? h("div", { class: "note" }, "Rotation to generation " + o.pendingRotation.epoch + " is signed and waiting for a status scan.") : null));
  const modes = [["fast", "Fast", "Hash-chain link, commit then reveal. Cheapest."], ["strict", "Strict", "Winternitz one-time key + Merkle path, one transaction."], ["nist", "NIST", "The contract verifies ML-DSA-65 itself. ~5.4M gas per action."]];
  const mode = card("Verification mode", "What the contract checks for each action. The switch is itself a signed action.",
    h("div", { class: "choices" }, modes.map(([k, t, d]) => h("button", { class: "choice" + (o.mode === k ? " on" : "") + (o.pendingMode === k ? " on" : ""), onclick: () => { if (o.mode === k) return toast("Already in " + t + " mode"); reviewAndSign({ type: "mode", mode: k, nistSetupDone: k === "nist" ? nistOk.checked : undefined }); } },
      h("div", { class: "row between" }, h("div", { class: "t" }, t), o.mode === k ? h("span", { class: "tag gold" }, "current") : o.pendingMode === k ? h("span", { class: "tag warn" }, "pending") : null), h("div", { class: "d" }, d)))),
    h("div", { class: "note", style: { marginTop: "14px" } }, h("b", null, "NIST mode needs the companion first. "), "Run ", h("span", { class: "mono" }, "olympus nist <vault>"), " on the companion: it binds this vault's ML-DSA-65 key data on chain (about 10 transactions). Then scan a fresh status, or tick below.",
      h("label", { class: "check", style: { marginTop: "10px" } }, nistOk = h("input", { type: "checkbox", checked: o.nistReady }), o.nistReady ? "The companion reports the NIST setup is done" : "The NIST setup is done (I ran it on the companion)")));
  let rel;
  const relayers = card("Relayers", "Relayers pay gas to carry your signed actions on chain. Fast mode's commit step needs an approved relayer.",
    h("div", { class: "row" }, rel = h("input", { class: "mono grow", placeholder: "Relayer address 0x…" }), btn("Approve", () => reviewAndSign({ type: "relayer", relayer: rel.value, allowed: true }), "ghost sm"), btn("Remove", () => reviewAndSign({ type: "relayer", relayer: rel.value, allowed: false }), "danger sm")),
    o.relayers.length ? h("div", { class: "list", style: { marginTop: "10px" } }, o.relayers.map((r) => h("div", { class: "li" }, h("div", { class: "ic" }, icon("relay")), h("div", { class: "mono small" }, r.relayer), h("span", { class: "tag " + (r.allowed ? "ok" : "bad") }, r.allowed ? "approved" : "removed")))) : null);
  return h("div", { class: "page" }, needVault(), h("div", { class: "grid2", style: { alignItems: "start" } }, identity, counters), mode, relayers);
}
function pHistory() {
  const listWrap = h("div", { class: "list" }, h("div", { class: "empty" }, "Loading…"));
  call("history").then((items) => {
    put(listWrap, ...(items.length ? items.map((x) => h("div", { class: "li" + (x.hasBundle ? " click" : ""), onclick: x.hasBundle ? async () => { const b = await call("bundle", { ref: x.ref }); showFrames({ title: b.review.title + " · nonce " + x.nonce, sub: "Signed " + when(x.t), frames: b.frames, bytes: b.bytes, json: b.bundle, fileBase: `olympus-${x.kindName.toLowerCase()}-n${x.nonce}`, what: x.mode + " mode" }); } : null },
      h("div", { class: "ic" }, icon(x.kind === 1 ? "send" : x.kind === 2 || x.kind === 3 ? "agents" : x.kind === 4 ? "guardian" : x.kind === 6 ? "relay" : "keys")),
      h("div", null, h("div", { class: "t" }, x.title, " ", h("span", { class: "tag" }, x.mode)), h("div", { class: "s" }, (x.lines || []).slice(0, 2).map(([k, v]) => k + " " + v).join(" · ") || x.kindName)),
      h("div", { style: { textAlign: "right" } }, h("div", { class: "num small" }, "#" + x.nonce), h("div", { class: "tiny muted" }, when(x.t))))) : [h("div", { class: "empty" }, h("span", { class: "serif" }, "Nothing signed yet"), "Every action you sign shows here, with its QR kept for re-showing.")]));
  }).catch(() => {});
  let res;
  const verify = card("Verify a file", "Re-check a genesis or a signed bundle on this computer: action hash, ML-DSA-65, the hash-chain or one-time-key proof, SLH-DSA on rotations.",
    h("div", { class: "row wrap" },
      btn("Scan", () => openScanner({ title: "Verify", sub: "Scan a genesis or bundle QR.", onText: async (t) => runVerify(t) }), "ghost sm", "scan"),
      btn("Load file", async () => { const f = await api.openFile().catch(() => null); if (f) runVerify(f.text); }, "ghost sm", "file"),
      btn("Load file + its genesis", async () => { const f = await api.openFile().catch(() => null); if (!f) return; toast("Now pick the vault's genesis file"); const g = await api.openFile().catch(() => null); runVerify(f.text, g?.text); }, "quiet sm")),
    res = h("div", { style: { marginTop: "12px" } }));
  async function runVerify(text, genesisInput) {
    try {
      const r = await call("verify", { input: text, genesisInput }, { quiet: true, busy: "Verifying", label: "Checking every signature locally" });
      put(res, h("div", { class: "note " + (r.ok ? "" : "danger") }, h("b", null, r.ok ? (r.type === "genesis" ? "Genesis verified. " : "Bundle verified. ") : "Doesn't verify. "), r.type === "genesis" ? `${r.summary.network} · ${r.summary.mode} · fingerprint ${r.summary.fingerprint}` : `${r.review.title} · nonce ${r.summary.nonce} · ${r.summary.mode}`),
        h("div", { class: "list" }, r.checks.map((c) => h("div", { class: "probe" + (c.ok ? "" : " bad") }, h("div", { class: "ico" }, icon(c.ok ? "check" : "x")), h("div", null, h("div", { class: "small" }, c.name), c.detail ? h("div", { class: "tiny muted" }, c.detail) : null), h("span", { class: "tag " + (c.ok ? "ok" : "bad") }, c.ok ? "ok" : "fail")))),
        r.review ? h("div", { class: "review", style: { marginTop: "10px" } }, h("div", { class: "rh" }, h("div", { class: "serif" }, r.review.title)), r.review.lines.map(([k, v]) => h("div", { class: "rl" }, h("div", { class: "k" }, k), h("div", { class: "v" }, v)))) : null);
    } catch (e) { put(res, h("div", { class: "note danger" }, e.message)); }
  }
  let p1, p2;
  const exp = card("Export state", "The vault's public state, counters and history, encrypted with a password you choose. Holds no seed and no secret keys.",
    h("div", { class: "grid2" }, field("Export password", p1 = h("input", { type: "password" })), field("Repeat", p2 = h("input", { type: "password" }))),
    h("div", { class: "row end", style: { marginTop: "12px" } }, btn("Export (encrypted)", async () => { if (p1.value !== p2.value) return toast("The passwords differ", true); try { const r = await call("exportState", { password: p1.value }, { busy: "Encrypting", label: "Sealing the export" }); saveText(r.name, JSON.stringify(r.file)); p1.value = p2.value = ""; } catch {} }, "ghost", "save")));
  return h("div", { class: "page" }, card("Signed actions", "Newest first. Click one to show its QR again.", listWrap), h("div", { class: "grid2", style: { alignItems: "start" } }, verify, exp));
}

// ---------------------------------------------------------------- settings
/// Tries to reach the internet three ways; each must be blocked by the page's policy (and the layers behind it).
async function proveOffline() {
  const violations = [];
  const onV = (e) => violations.push({ uri: e.blockedURI, directive: e.effectiveDirective || e.violatedDirective });
  document.addEventListener("securitypolicyviolation", onV);
  const target = "https://example.com/olympus-offline-probe";
  const out = [];
  const t = (name, how, fn) => fn().then((r) => out.push({ name, how, blocked: !r.reached, detail: r.detail }));
  await t("fetch()", "HTTP request from the page", async () => { try { await fetch(target + "?t=" + Date.now(), { cache: "no-store", mode: "no-cors" }); return { reached: true, detail: "a response came back" }; } catch (e) { return { reached: false, detail: e.message }; } });
  await t("Image load", "the classic tracking-pixel trick", () => new Promise((res) => { const img = new Image(); const to = setTimeout(() => res({ reached: false, detail: "never loaded" }), 4000); img.onload = () => { clearTimeout(to); res({ reached: true, detail: "the image loaded" }); }; img.onerror = () => { clearTimeout(to); res({ reached: false, detail: "load refused" }); }; img.src = "https://example.com/favicon.ico?t=" + Date.now(); }));
  await t("WebSocket", "a live two-way socket", () => new Promise((res) => { let ws; const to = setTimeout(() => res({ reached: false, detail: "never opened" }), 4000); try { ws = new WebSocket("wss://example.com/olympus-probe"); ws.onopen = () => { clearTimeout(to); ws.close(); res({ reached: true, detail: "the socket opened" }); }; ws.onerror = () => { clearTimeout(to); res({ reached: false, detail: "connection refused" }); }; } catch (e) { clearTimeout(to); res({ reached: false, detail: e.message }); } }));
  await new Promise((r) => setTimeout(r, 80));
  document.removeEventListener("securitypolicyviolation", onV);
  const needle = { "fetch()": "olympus-offline-probe", "Image load": "favicon.ico", WebSocket: "/olympus-probe" };
  for (const r of out) { const v = violations.find((x) => String(x.uri).includes(needle[r.name])); r.policy = v ? `${v.directive} refused ${String(v.uri).split("?")[0]}` : null; }
  const netl = await api.netStatus();
  return { ok: out.every((r) => r.blocked), results: out, network: netl, violations };
}
function pSettings() {
  const o = A.ov; let proveBox, cur, n1, n2, about;
  const prove = card("Prove it's offline", "“Offline” is easy to write on a screen. This tries to reach the internet three ways, right now, even if your Wi-Fi is on, and shows each try blocked by the app's own security policy.",
    h("div", { class: "row" }, btn("Prove it", async (e) => {
      const b = e.currentTarget; b.classList.add("busy");
      const r = await proveOffline(); b.classList.remove("busy");
      put(proveBox, 
        h("div", { class: "list" }, r.results.map((x) => h("div", { class: "probe" + (x.blocked ? "" : " bad") }, h("div", { class: "ico" }, icon(x.blocked ? "check" : "x")),
          h("div", null, h("div", null, x.name, h("span", { class: "muted small" }, " · " + x.how)), h("div", { class: "tiny muted mono" }, x.policy ? "Content-Security-Policy: " + x.policy : x.detail)), h("span", { class: "tag " + (x.blocked ? "ok" : "bad") }, x.blocked ? "blocked" : "REACHED")))),
        h("div", { class: "note", style: { marginTop: "12px" } }, h("b", null, r.ok ? "All three blocked. " : "Something got through. "), `Behind the page policy (connect-src 'none'), the app's network layer cancels any non-local request (${r.network.cancelled} cancelled since start), no host name resolves (${r.network.resolver}), and the window runs sandboxed with context isolation and no Node.`));
    }, "gold", "shield")), proveBox = h("div", { style: { marginTop: "14px" } }),
    h("div", { class: "grid2 small dim", style: { marginTop: "6px", gap: "6px 18px" } }, ["Page policy: connect-src 'none'", "No remote fonts, scripts or images", "Requests to anything but local files cancelled", "Navigation and new windows refused", "Camera only for QR, only this page", "No auto-updater, no telemetry"].map((x) => h("div", { class: "row gap-s" }, h("span", { style: { color: "var(--gold)" } }, "◆"), x))));
  const security = card("Password and lock", "The vault file is sealed with XChaCha20-Poly1305 under a slow SHAKE-256 key (65,536 rounds).",
    h("div", { class: "row wrap" }, btn("Lock now", lockNow, "gold", "lock"), h("label", { class: "f", style: { width: "220px" } }, h("span", null, "Auto-lock when idle"), h("select", { onchange: (e) => { localStorage.setItem("autolock", e.target.value); toast("Auto-lock: " + e.target.selectedOptions[0].textContent); } }, [["5", "after 5 minutes"], ["10", "after 10 minutes"], ["30", "after 30 minutes"], ["0", "never"]].map(([v, l]) => h("option", { value: v, selected: (localStorage.getItem("autolock") || "10") === v }, l))))),
    h("hr", { class: "hair" }), h("h3", null, "Change password"),
    h("div", { class: "grid3", style: { marginTop: "12px" } }, field("Current", cur = h("input", { type: "password" })), field("New", n1 = h("input", { type: "password" })), field("Repeat new", n2 = h("input", { type: "password" }))),
    h("div", { class: "row end", style: { marginTop: "12px" } }, btn("Change password", async () => { if (n1.value !== n2.value) return toast("The new passwords differ", true); try { await call("changePassword", { current: cur.value, next: n1.value }, { busy: "Re-sealing", label: "Sealing the vault with the new password" }); cur.value = n1.value = n2.value = ""; toast("Password changed"); } catch {} }, "ghost")));
  const recovery = card("Recovery", "Your words, or three Shamir shares (any two rebuild the seed). Both need the password again.",
    h("div", { class: "row wrap" }, btn("Show 24 words", () => askPassword("Show the 24 words", async (pw) => { const r = await call("backupWords", { password: pw }, { quiet: true }); showWords(r.words); }), "ghost", "eye"),
      btn("Shamir 2-of-3 shares", () => askPassword("Make three shares", async (pw) => { const r = await call("backupShares", { password: pw }, { quiet: true }); showShares(r.shares, r.fingerprint); }), "ghost", "print")));
  const aboutCard = card("About", "Versions and the SHA-256 of this app's own files, computed now from disk.", about = h("div", null, btn("Show versions and hashes", async () => {
    const a = await api.about();
    put(about, h("div", { class: "kv small" }, ...[["Olympus Vault", a.app + (a.packaged ? " (installed)" : " (dev)")], ["Electron", a.electron], ["Chromium", a.chrome], ["Node", a.node], ["Post-quantum core", a.build?.core ? "core/index.mjs · " + a.build.core.sha256.slice(0, 16) + "…" : "—"], ["Crypto libraries", a.build?.crypto ? Object.entries(a.build.crypto).map(([k, v]) => k + " " + v).join(", ") : "—"], ["Built", a.build?.built || "—"]].flatMap(([k, v]) => [h("div", { class: "k" }, k), h("div", { class: "v mono" }, v)])),
      a.asar ? h("div", { class: "note small", style: { marginTop: "12px" } }, h("b", null, "app.asar "), h("span", { class: "mono" }, a.asar.sha256)) : null,
      h("div", { class: "hashes", style: { marginTop: "12px" } }, a.files.map((f) => h("div", null, h("span", null, f.file), h("span", null, f.sha256)))));
  }, "ghost sm")));
  let epw, econf;
  const danger = card("Erase this vault", "Removes the sealed vault file (both slots) from this computer. Only your words or shares can bring it back.",
    h("div", { class: "grid3" }, field("Password", epw = h("input", { type: "password" })), field("Type ERASE", econf = h("input", {})), h("div", { style: { alignSelf: "flex-end" } }, btn("Erase", async () => { try { await call("erase", { password: epw.value, confirm: econf.value }); await refresh(); render(); toast("Erased"); } catch {} }, "danger block"))));
  return h("div", { class: "page" }, prove, h("div", { class: "grid2", style: { alignItems: "start" } }, security, h("div", { class: "col gap-l" }, recovery, aboutCard)), danger);
}
function askPassword(title, then) {
  let pw, err;
  const go2 = async () => { try { await then(pw.value); m.close(); } catch (e) { err.textContent = e.message; } };
  const m = modal([modalHead(title, "Type the password again."), pw = h("input", { type: "password", onkeydown: (e) => e.key === "Enter" && go2() }), err = h("div", { class: "err", style: { marginTop: "8px" } }), h("div", { class: "modal-foot" }, btn("Cancel", () => m.close(), "quiet"), btn("Continue", go2, "gold"))]);
  setTimeout(() => pw.focus(), 50);
}
function showWords(words) {
  const m = modal([modalHead("Your 24 words", "Anyone with these owns the vault. Make sure no camera or person can see the screen.", "Recovery"),
    h("div", { class: "words" }, words.map((w, i) => h("div", null, h("em", null, i + 1), h("span", null, w)))), h("div", { class: "modal-foot" }, btn("Done", () => m.close(), "gold"))], { wide: true });
}
function showShares(shares, fp) {
  const pr = document.getElementById("print-root");
  const page = (s) => h("div", { class: "share-page" }, h("div", { class: "row between" }, h("h1", null, "Olympus Vault · Share " + s.x + " of 3"), h("div", { class: "big-x" }, s.x)),
    h("p", null, "Any two of the three shares rebuild the vault's seed. Keep each share in a different place. One share alone reveals nothing. Vault fingerprint " + fp + "."),
    h("div", { class: "words", style: { marginTop: "18px" } }, s.words.map((w, i) => h("div", null, h("em", null, i + 1), h("span", null, w)))),
    h("p", null, "To restore: Olympus Vault → Restore from 2 shares → share number " + s.x + " + these 24 words."));
  const m = modal([modalHead("Shamir 2-of-3 shares", "Print them, or copy each one onto paper. Any two rebuild the seed; one alone reveals nothing.", "Recovery"),
    h("div", { class: "col gap-l" }, shares.map((s) => h("div", { class: "card flat" }, h("div", { class: "row between", style: { marginBottom: "12px" } }, h("h3", null, "Share " + s.x), h("span", { class: "tag gold" }, s.x + " of 3")), h("div", { class: "words" }, s.words.map((w, i) => h("div", null, h("em", null, i + 1), h("span", null, w))))))),
    h("div", { class: "modal-foot" }, btn("Print", () => { put(pr, ...shares.map(page)); window.print(); setTimeout(() => pr.replaceChildren(), 500); }, "ghost", "print"), btn("Done", () => m.close(), "gold"))], { wide: true, onClose: () => pr.replaceChildren() });
}

// ================================================================== idle lock, external lock, self-test
let lastActive = Date.now();
["mousemove", "keydown", "mousedown", "wheel"].forEach((ev) => window.addEventListener(ev, () => (lastActive = Date.now()), { passive: true }));
setInterval(async () => { const mins = Number(localStorage.getItem("autolock") || "10"); if (mins && A.status?.unlocked && Date.now() - lastActive > mins * 60e3) { await lockNow(); toast("Locked after " + mins + " idle minutes"); } }, 15e3);
api.onLock(async () => { closeAllModals(); busyClose(); await refresh(); render(); });
document.addEventListener("dragover", (e) => e.preventDefault()); document.addEventListener("drop", (e) => e.preventDefault());

// Hooks used by the screenshot script (main --shots, dev builds only): the same functions the buttons call.
window.__olympusDev = {
  go: async (page) => { closeAllModals(); A.wizard = null; await refresh(); A.page = page; render(); },
  wizard: (k, step = 0) => { startWizard(k); A.wizard.step = step; render(); },
  genesis: () => document.querySelector(".card .btn.gold")?.click(),
  review: (a) => reviewAndSign(a),
  lastBundle: async () => { const items = await call("history"); const x = items.find((i) => i.hasBundle); const b = await call("bundle", { ref: x.ref }); showFrames({ title: "Signed: " + b.review.title, sub: "Relay it with the companion: scan these frames or load the file there.", frames: b.frames, bytes: b.bytes, json: b.bundle, fileBase: "x", what: "one " + b.bundle.mode + "-mode approval" }); },
  prove: () => document.querySelector(".btn.gold")?.click(),
  lock: () => lockNow(),
};
window.__olympusSelfTest = async () => {
  const r = await proveOffline();
  const fontList = ["600 12px Cinzel", "400 12px Inter", "400 12px 'DM Mono'"];
  await Promise.all(fontList.map((f) => document.fonts.load(f).catch(() => null)));
  const fonts = fontList.map((f) => document.fonts.check(f));
  const sample = "OLY1/1/1/0badf00d/" + "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".repeat(15);
  const c = document.createElement("canvas"); drawQR(c, sample);
  const img = c.getContext("2d").getImageData(0, 0, c.width, c.height), back = jsQR(img.data, c.width, c.height);
  const status = await api.call("status");
  return { ok: r.ok && fonts.every(Boolean) && back?.data === sample && status.exists === false, offline: r.results.map((x) => ({ name: x.name, blocked: x.blocked, policy: x.policy })), violations: r.violations.length, fonts, qrRoundTrip: back?.data === sample, ipcStatus: status.exists === false, csp: document.querySelector("meta[http-equiv='Content-Security-Policy']")?.content };
};

boot().catch((e) => { document.getElementById("app").replaceChildren(h("div", { class: "gate" }, h("div", { class: "gate-inner" }, h("h2", null, "Something went wrong"), h("p", { class: "muted" }, e.message)))); });
