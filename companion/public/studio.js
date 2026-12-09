// Owner panel for /studio. Kept in its own file: the site's CSP allows scripts from 'self' only.
(function () {
  const $ = (i) => document.getElementById(i);
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  let KEY = sessionStorage.olyStudioKey || "", S = null, postTouched = false;
  const pp = () => $("pp").value;
  const withPp = (o) => JSON.stringify({ ...o, passphrase: pp() || undefined });
  const api = async (p, o = {}) => {
    const r = await fetch("/api/studio" + p, { ...o, headers: { "x-studio-key": KEY, "content-type": "application/json" } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || "Request failed"), { status: r.status });
    return j;
  };
  const say = (id, t, ok) => { const m = $(id); m.textContent = t; m.className = "msg " + (ok ? "ok" : "bad"); };
  const usd = (v) => (v == null ? "—" : "$" + Number(v).toLocaleString("en-US", { maximumFractionDigits: 2 }));
  const num = (v, d = 4) => (v == null ? "—" : Number(v).toLocaleString("en-US", { maximumFractionDigits: d }));
  const tx = (h) => (h ? `<a href="${S.explorer}/tx/${esc(h)}" target="_blank" rel="noopener">${esc(h.slice(0, 10))}…</a>` : "—");
  const kv = (rows) => rows.map(([b, s]) => `<div><b>${esc(b)}</b><span>${esc(s)}</span></div>`).join("");

  // ---- 01 · the launch post (X counts every link as 23 characters)
  const xLen = (t) => t.replace(/https?:\/\/\S+|\b[a-z0-9-]+\.(xyz|com|fun|io)\b\S*/gi, "x".repeat(23)).length;
  function defaultPost(c) {
    return `Olympus Vault is live on Robinhood Chain.\n\nOffline post-quantum vault. Keys born on your own machine, AI agents spend only what the contract allows. 198 tests, open source.\n\nCA: ${c.ca}\n\nolympus-vault.xyz`;
  }
  function renderPost() {
    const c = S.config, has = /^0x[0-9a-fA-F]{40}$/.test(c.ca || "");
    $("postBox").hidden = !has;
    const lt = $("liveTag"); lt.classList.toggle("on", has); lt.lastElementChild.textContent = has ? "Live on the site" : "Not live yet";
    if (!has) return;
    if (!postTouched) $("postTx").value = defaultPost(c);
    $("buyLink").href = "https://ponsfamily.com/launchpad/" + c.ca;
    $("caLink").href = S.explorer + "/token/" + c.ca;
    count();
  }
  function count() { const n = xLen($("postTx").value), el = $("postCount"); el.textContent = n + " / 280 characters on X"; el.className = "count" + (n > 280 ? " over" : ""); }
  $("postTx").oninput = () => { postTouched = true; count(); };
  const copy = async (text, btn, label) => { try { await navigator.clipboard.writeText(text); btn.textContent = "Copied"; } catch { btn.textContent = "Select and copy"; } setTimeout(() => (btn.textContent = label), 1600); };
  $("copyPost").onclick = () => copy($("postTx").value, $("copyPost"), "Copy post");
  $("copyCa").onclick = () => copy(S.config.ca, $("copyCa"), "Copy CA");

  function render() {
    const c = S.config;
    $("ppCard").hidden = !S.needsPassphrase;
    if (document.activeElement !== $("ca")) $("ca").value = c.ca || "";
    if (document.activeElement !== $("sym")) $("sym").value = c.symbol || "";
    renderPost();
    const sym = " $" + (c.symbol || "");
    $("wkv").innerHTML = S.wallet
      ? kv([[S.wallet, "burn wallet"], [num(S.walletEth, 5) + " ETH", "balance"], [num(S.spendableEth, 5) + " ETH", "spendable (gas kept back)"], [S.tokenBal != null ? num(S.tokenBal, 0) + sym : "—", "token held"]])
      : kv([["none", "no wallet saved yet"]]);
    $("bkv").innerHTML = kv([
      [usd(S.spendableUsd), "the wallet can spend"],
      [num(S.totals.bought, 0) + sym, "burned by buybacks"],
      [`${num(S.totals.boughtEth, 4)} ETH` + (S.ethUsd ? ` (≈ ${usd(Number(S.totals.boughtEth) * S.ethUsd)})` : ""), "spent on buybacks"],
      [`${usd(S.todayUsd)} of ${usd(S.dayUsd)}`, "used in the last 24 h"],
      [usd(S.maxUsd), "max per buyback"],
      [S.onPons === false ? "not on Pons" : S.phase == null ? "—" : S.phase === 0 ? "Pons curve" : "Uniswap v4", "where it buys"],
    ]);
    $("skv").innerHTML = kv([
      [S.tokenBal != null ? num(S.tokenBal, 0) + sym : "—", "in the burn wallet"],
      [usd(S.tokenBalUsd), "worth now"],
      [S.tokenPriceUsd ? "$" + Number(S.tokenPriceUsd).toPrecision(3) : "—", "price per token"],
      [num(S.totals.supply, 0) + sym, "burned from supply"],
    ]);
    quote();
    if (S.error) say("bm", /slow/.test(S.error) ? S.error : "Chain read failed: " + S.error, false);
    $("ht").innerHTML = "<tr><th>When</th><th>Type</th><th>Status</th><th>Dollars</th><th>Burned</th><th>Buy</th><th>Burn</th></tr>" +
      (S.history.map((h) => `<tr><td>${esc(h.t.slice(0, 16).replace("T", " "))}</td><td>${esc(h.kind === "supply" ? "dev burn" : h.kind || "buyback")}</td><td><span class="st ${esc(h.status)}">${esc(h.status)}</span></td><td>${h.usd != null ? usd(h.usd) : "—"}</td><td>${h.burned ? num(h.burned, 0) : "—"}</td><td>${tx(h.buyTx)}</td><td>${tx(h.burnTx)}</td></tr>`).join("") ||
        '<tr><td colspan="7" style="color:var(--dim)">No burns yet.</td></tr>');
    $("lt").innerHTML = S.logs.map((l) => `<tr><td style="white-space:nowrap">${esc(l.t.slice(5, 19).replace("T", " "))}</td><td style="color:${l.level === "error" ? "var(--bad)" : l.level === "ok" ? "var(--gold)" : "var(--dim)"}">${esc(l.level)}</td><td>${esc(l.text)}</td></tr>`).join("") ||
      '<tr><td style="color:var(--dim)">Nothing yet.</td></tr>';
  }
  async function load() { S = await api("/status"); render(); }
  async function enter() {
    try { await load(); $("gate").hidden = true; $("app").hidden = false; setInterval(() => load().catch(() => {}), 20000); }
    catch (e) {
      const viaWallet = String(KEY).startsWith("s.") || !KEY; sessionStorage.removeItem("olyStudioKey"); KEY = "";
      const m = $(viaWallet ? "cm" : "gm"); m.className = "msg bad"; m.textContent = viaWallet ? "Your sign-in ended. Connect the wallet again." : e.message;
    }
  }

  // ---- connect wallet: every wallet extension announces itself (EIP-6963), the plain injected one is the fallback
  const found = new Map();
  addEventListener("eip6963:announceProvider", (e) => { const d = e.detail; if (d && d.info && d.provider) found.set(d.info.uuid || d.info.rdns || d.info.name, d); });
  dispatchEvent(new Event("eip6963:requestProvider"));
  async function wallets() {
    dispatchEvent(new Event("eip6963:requestProvider")); await new Promise((r) => setTimeout(r, 250));
    const list = [...found.values()].map((d) => ({ name: d.info.name, icon: d.info.icon, provider: d.provider }));
    if (!list.length && window.ethereum) list.push({ name: "Browser wallet", icon: null, provider: window.ethereum });
    return list;
  }
  async function signIn(provider) {
    const cm = $("cm"); cm.className = "msg"; cm.textContent = "Waiting for the wallet…";
    try {
      const [account] = await provider.request({ method: "eth_requestAccounts" });
      const { nonce, message } = await fetch("/api/studio/nonce", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet: account }) }).then(async (r) => { const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || "Request failed"); return j; });
      cm.textContent = "Sign the message in your wallet. It is free.";
      const hex = "0x" + Array.from(new TextEncoder().encode(message), (b) => b.toString(16).padStart(2, "0")).join("");
      const signature = await provider.request({ method: "personal_sign", params: [hex, account] });
      const r = await fetch("/api/studio/verify", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet: account, nonce, signature }) });
      const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || "Sign-in failed");
      KEY = j.token; sessionStorage.olyStudioKey = KEY; $("who").textContent = j.wallet.slice(0, 6) + "…" + j.wallet.slice(-4);
      cm.textContent = ""; enter();
    } catch (e) { cm.className = "msg bad"; cm.textContent = e && e.code === 4001 ? "You cancelled in the wallet." : (e && e.message) || "Could not sign in."; }
  }
  $("connect").onclick = async () => {
    const list = await wallets();
    if (!list.length) { $("cm").className = "msg bad"; $("cm").textContent = "No wallet found in this browser. Install MetaMask or Rabby, or open this page in your wallet's browser."; return; }
    if (list.length === 1) return signIn(list[0].provider);
    const box = $("wlist"); box.innerHTML = "";
    list.forEach((w) => { const b = document.createElement("button"); b.type = "button"; b.className = "wopt"; b.innerHTML = (w.icon ? `<img src="${esc(w.icon)}" alt="">` : "") + `<span>${esc(w.name)}</span>`; b.onclick = () => { box.innerHTML = ""; signIn(w.provider); }; box.append(b); });
  };
  $("gf").onsubmit = (e) => { e.preventDefault(); KEY = $("key").value.trim(); if (!KEY) { $("gm").textContent = "Enter the panel key."; return; } sessionStorage.olyStudioKey = KEY; enter(); };
  if (KEY) enter();

  $("tf").onsubmit = async (e) => {
    e.preventDefault();
    const b = $("tf").querySelector(".btn"); b.disabled = true; b.textContent = "Saving…"; say("tm", "Saving and checking the CA on Pons…", true);
    try {
      const r = await api("/token", { method: "POST", body: JSON.stringify({ ca: $("ca").value.trim(), symbol: $("sym").value.trim() }) });
      postTouched = false;
      say("tm", r.warn || (r.config.ca ? "Saved. The CA is on the site now. Copy the post below for X." : "Saved. The CA is hidden on the site."), !r.warn);
      load();
    } catch (x) { say("tm", x.message, false); }
    finally { b.disabled = false; b.textContent = "Save and post on the site"; }
  };
  $("wf").onsubmit = async (e) => {
    e.preventDefault(); const pk = $("pk").value.trim(); $("pk").value = "";
    try { const r = await api("/wallet", { method: "POST", body: withPp({ privateKey: pk }) }); say("wm", "Saved: " + r.address, true); load(); } catch (x) { say("wm", x.message, false); }
  };
  $("wrm").onclick = async () => {
    if (!confirm("Remove the burn wallet key from the server?")) return;
    try { await api("/wallet", { method: "DELETE" }); say("wm", "Removed.", true); load(); } catch (x) { say("wm", x.message, false); }
  };

  // live previews: dollars to ETH for the buyback, dollars to tokens for the dev burn
  let MAXED = false;
  function quote() {
    if (!S) return; const b = +$("usd").value, s = $("susd").value.trim(), sym = S.config.symbol;
    $("bq").textContent = b > 0 && S.ethUsd ? `≈ ${(b / S.ethUsd).toFixed(6)} ETH at $${Math.round(S.ethUsd).toLocaleString("en-US")} per ETH` : "";
    $("sq").textContent = MAXED && S.tokenBal ? `All ${num(S.tokenBal, 0)} $${sym} in the wallet (≈ ${usd(S.tokenBalUsd)})` : +s > 0 && S.tokenPriceUsd ? `≈ ${num(+s / S.tokenPriceUsd, 0)} $${sym}` : "";
  }
  $("usd").oninput = quote; $("susd").oninput = () => { MAXED = false; quote(); };
  $("smax").onclick = () => { MAXED = true; $("susd").value = S && S.tokenBalUsd != null ? String(S.tokenBalUsd) : ""; quote(); };
  $("bf").onsubmit = async (e) => {
    e.preventDefault(); const u = $("usd").value.trim(); if (!u) return;
    if (!confirm(`Spend $${u} of ETH on $${S.config.symbol} and burn everything it buys? This sends two real transactions.`)) return;
    const b = $("bgo"); b.disabled = true; b.textContent = "Working…"; say("bm", "Buying, then burning. Keep this tab open.", true);
    try { const r = await api("/buyback", { method: "POST", body: withPp({ usd: u }) }); say("bm", `Burned ${num(r.burned, 0)} $${S.config.symbol} for $${r.usd}. Buy ${r.buyTx.slice(0, 10)}…, burn ${r.burnTx.slice(0, 10)}…`, true); $("usd").value = ""; }
    catch (x) { say("bm", x.message, false); }
    finally { b.disabled = false; b.textContent = "Buy back and burn"; load(); }
  };
  $("sf").onsubmit = async (e) => {
    e.preventDefault(); const u = MAXED ? "max" : $("susd").value.trim(); if (!u) return;
    const what = MAXED ? `ALL ${num(S.tokenBal, 0)} $${S.config.symbol} in the burn wallet` : `$${u} of $${S.config.symbol}`;
    if (!confirm(`Burn ${what} from supply? Tokens sent to the dead address can never come back.`)) return;
    if (MAXED && !confirm("Last check: burn everything the burn wallet holds?")) return;
    const b = $("sgo"); b.disabled = true; b.textContent = "Burning…"; say("sm", "Burning. Keep this tab open.", true);
    try { const r = await api("/supply", { method: "POST", body: withPp({ usd: u }) }); say("sm", `Burned ${num(r.burned, 0)} $${S.config.symbol} (≈ $${r.usd}). Tx ${r.burnTx.slice(0, 10)}…`, true); $("susd").value = ""; MAXED = false; }
    catch (x) { say("sm", x.message, false); }
    finally { b.disabled = false; b.textContent = "Burn supply"; load(); }
  };
  $("held").onclick = async () => {
    if (!confirm("Burn every token the burn wallet holds?")) return;
    try { const r = await api("/burn-held", { method: "POST", body: withPp({}) }); say("sm", `Burned ${num(r.burned, 0)} held tokens.`, true); } catch (x) { say("sm", x.message, false); }
    load();
  };
})();
