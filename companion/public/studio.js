// Owner panel for /studio. Kept in its own file: the site's CSP allows scripts from 'self' only.
(function () {
  const $ = (i) => document.getElementById(i);
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  let KEY = sessionStorage.olyStudioKey || "", S = null, postTouched = false;
  let PROV = null, ACCT = "";
  // a session that ended (server restart, 12 h) sends the owner back to Connect wallet; no more calls are made without a key
  function sessionEnded(msg) {
    if (!KEY) return; KEY = ""; sessionStorage.removeItem("olyStudioKey");
    $("app").hidden = true; $("gate").hidden = false;
    const m = $("cm"); m.className = "msg bad"; m.textContent = msg || "Your session ended. Connect the wallet again.";
  }
  const api = async (p, o = {}) => {
    if (!KEY) throw Object.assign(new Error("Connect the wallet again."), { status: 401 });
    const r = await fetch("/api/studio" + p, { ...o, headers: { "x-studio-key": KEY, "content-type": "application/json" } });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401 && KEY) { sessionEnded(j.error); }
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
    return `Olympus Vault is live on Robinhood Chain.\n\nOffline post-quantum vault. Keys born on your own machine, AI agents spend only what the contract allows. 199 tests, open source.\n\nCA: ${c.ca}\n\nolympus-vault.xyz`;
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
    if (document.activeElement !== $("ca")) $("ca").value = c.ca || "";
    if (document.activeElement !== $("sym")) $("sym").value = c.symbol || "";
    renderPost();
    if (S.error && !$("bm").textContent) say("bm", /slow/.test(S.error) ? S.error : "Chain read failed: " + S.error, false);
    $("ht").innerHTML = "<tr><th>When</th><th>Type</th><th>Status</th><th>Dollars</th><th>Burned</th><th>Buy</th><th>Burn</th></tr>" +
      (S.history.map((h) => `<tr><td>${esc(h.t.slice(0, 16).replace("T", " "))}</td><td>${esc(h.kind === "supply" ? "dev burn" : h.kind || "buyback")}</td><td><span class="st ${esc(h.status)}">${esc(h.status)}</span></td><td>${h.usd != null ? usd(h.usd) : "—"}</td><td>${h.burned ? num(h.burned, 0) : "—"}</td><td>${tx(h.buyTx)}</td><td>${tx(h.burnTx)}</td></tr>`).join("") ||
        '<tr><td colspan="7" style="color:var(--dim)">No burns yet.</td></tr>');
    $("lt").innerHTML = S.logs.map((l) => `<tr><td style="white-space:nowrap">${esc(l.t.slice(5, 19).replace("T", " "))}</td><td style="color:${l.level === "error" ? "var(--bad)" : l.level === "ok" ? "var(--gold)" : "var(--dim)"}">${esc(l.level)}</td><td>${esc(l.text)}</td></tr>`).join("") ||
      '<tr><td style="color:var(--dim)">Nothing yet.</td></tr>';
  }
  const short = (x) => (x ? x.slice(0, 6) + "…" + x.slice(-4) : "—");
  const link = (href, text) => `<a href="${esc(href)}" target="_blank" rel="noopener">${esc(text)}</a>`;
  let L = null, DEPLOYING = false;
  function renderLaunch(d) {
    L = d; const X = d.explorer, row = (b, s) => `<div><b>${b}</b><span>${esc(s)}</span></div>`, ok = (x) => (x ? "✓ done" : "to do");
    $("dkv").innerHTML = [
      row(d.verifierLive ? link(X + "/address/" + d.verifierAddress, short(d.verifierAddress)) : "—", "verifier · " + ok(d.verifierLive)),
      row(d.plans ? link(X + "/address/" + d.plans, short(d.plans)) : "—", "OlympusPlans · " + ok(d.plans)),
      row(d.treasury ? link(X + "/address/" + d.treasury, short(d.treasury)) : "—", "treasury (fixed in Plans)"),
      row(d.plansTx ? link(X + "/tx/" + d.plansTx, short(d.plansTx)) : "—", "deploy transaction"),
    ].join("");
    const tag = $("dtag"), st = { todo: "Not deployed", ready: "Ready", running: "Deploying…", done: "Deployed", failed: "Stopped" }[d.stage] || d.stage;
    tag.classList.toggle("on", d.stage === "done"); tag.lastElementChild.textContent = st;
    $("dgo").disabled = DEPLOYING || d.stage === "running" || d.stage === "done";
    $("dgo").textContent = d.stage === "failed" ? "Deploy (continue)" : d.stage === "done" ? "Deployed" : "Deploy";
    if (d.error && !DEPLOYING) say("dm", "Chain read failed: " + d.error, false);
    else if (d.stage === "running") say("dm", "The server is verifying the contracts and filling /proof. You can close this page; it keeps going.", true);
    else if (d.stage === "done") say("dm", "Done. Both contracts are on chain from your wallet, and /proof shows them.", true);
    else if (d.stage === "failed" && !DEPLOYING) say("dm", "The launch stopped: " + (d.run.error || "see the log") + ". Press Deploy to continue from where it stopped.", false);
    const lg = $("dlog"); lg.hidden = !d.log.length; if (d.log.length) { const atEnd = lg.scrollTop + lg.clientHeight >= lg.scrollHeight - 8; lg.textContent = d.log.join("\n"); if (atEnd) lg.scrollTop = lg.scrollHeight; }
  }
  $("dgo").onclick = async () => {
    if (DEPLOYING) return; DEPLOYING = true; $("dgo").disabled = true;
    try {
      const from = await signer();
      say("dm", "Preparing the transactions…", true);
      const { txs } = await api("/launch/txs", { method: "POST", body: JSON.stringify({ wallet: from }) });
      for (let i = 0; i < txs.length; i++) {
        const x = txs[i];
        say("dm", `Step ${i + 1} of ${txs.length}: ${x.what}. Confirm it in your wallet.`, true);
        const hash = await sendTx(x.tx, from);
        say("dm", `Step ${i + 1} of ${txs.length}: waiting for the chain (${hash.slice(0, 10)}…).`, true);
        await api("/launch/record", { method: "POST", body: JSON.stringify({ id: x.id, hash }) });
      }
      say("dm", "Your part is done. Starting the server's part…", true);
      await api("/launch/start", { method: "POST", body: "{}" });
      say("dm", "Your part is done. The server is verifying on Sourcify and filling /proof (2 to 5 minutes).", true);
    } catch (x) { say("dm", walletErr(x), false); }
    finally { DEPLOYING = false; loadLaunch(); }
  };
  async function loadLaunch() { try { renderLaunch(await api("/launch")); } catch {} }
  setInterval(() => { if (L && (L.stage === "running" || DEPLOYING)) loadLaunch(); }, 6000);
  async function load() { S = await api("/status"); render(); loadLaunch(); }
  async function enter() {
    try { await load(); $("gate").hidden = true; $("app").hidden = false; setInterval(() => load().catch(() => {}), 20000); }
    catch (e) {
      sessionStorage.removeItem("olyStudioKey"); KEY = "";
      const m = $("cm"); m.className = "msg bad"; m.textContent = "Your sign-in ended. Connect the wallet again.";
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
      PROV = provider; ACCT = account; KEY = j.token; sessionStorage.olyStudioKey = KEY; $("who").textContent = j.wallet.slice(0, 6) + "…" + j.wallet.slice(-4);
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
  // ---- the owner's own wallet signs every burn; nothing is held on the server
  const CHAIN = "0x1237"; // Robinhood Chain, 4663
  async function signer() {
    if (!PROV) { const list = await wallets(); if (!list.length) throw new Error("No wallet found in this browser. Install MetaMask or Rabby."); PROV = list[0].provider; }
    const [a] = await PROV.request({ method: "eth_requestAccounts" }); ACCT = a;
    const cur = await PROV.request({ method: "eth_chainId" }).catch(() => "");
    if (String(cur).toLowerCase() !== CHAIN) {
      try { await PROV.request({ method: "wallet_switchEthereumChain", params: [{ chainId: CHAIN }] }); }
      catch (e) {
        if (e && (e.code === 4902 || /unrecognized|not added|unknown chain/i.test(e.message || ""))) await PROV.request({ method: "wallet_addEthereumChain", params: [{ chainId: CHAIN, chainName: "Robinhood Chain", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: ["https://rpc.mainnet.chain.robinhood.com"], blockExplorerUrls: [S.explorer] }] });
        else throw e;
      }
    }
    return ACCT;
  }
  async function sendTx(t, from) {
    return PROV.request({ method: "eth_sendTransaction", params: [{ from, to: t.to, value: t.value || "0x0", data: t.data, ...(t.gas ? { gas: t.gas } : {}) }] });
  }
  async function recordTx(hash, id) {
    say(id, "Sent. Waiting for the chain to confirm " + hash.slice(0, 10) + "…", true);
    for (let i = 0; i < 4; i++) {
      try { const r = await api("/owner-record", { method: "POST", body: JSON.stringify({ hash }) }); say(id, `Burned ${num(r.burned, 0)} $${S.config.symbol}. Tx ${hash.slice(0, 10)}… is on the site now.`, true); return; }
      catch (x) { if (!/not found yet/i.test(x.message) || i === 3) { say(id, x.message + " Tx " + hash, false); return; } }
    }
  }
  const walletErr = (x) => (x && x.code === 4001 ? "You cancelled in the wallet." : (x && (x.shortMessage || x.message)) || "Failed.");

  // 02 · buy and burn: quote first (simulated on the chain), then the wallet signs one transaction
  let Q = null;
  $("usd").oninput = () => { Q = null; $("bgo").disabled = true; $("bq").textContent = ""; };
  $("bquote").onclick = async () => {
    const u = $("usd").value.trim(); if (!u) return say("bm", "Enter dollars first.", false);
    const b = $("bquote"); b.disabled = true; say("bm", "Simulating the buy on the chain…", true);
    try { const from = await signer(); Q = await api("/owner-quote", { method: "POST", body: JSON.stringify({ usd: u, wallet: from }) });
      $("bq").textContent = `$${Q.usd} = ${Number(Q.eth).toFixed(6)} ETH · about ${num(Q.tokens, 0)} $${Q.symbol} to 0x…dEaD · via ${Q.path}`;
      $("bgo").disabled = false; say("bm", "Quote ready. Press Buy and burn and confirm in your wallet.", true); }
    catch (x) { Q = null; $("bgo").disabled = true; say("bm", walletErr(x), false); } finally { b.disabled = false; }
  };
  $("bf").onsubmit = async (e) => {
    e.preventDefault(); if (!Q) return;
    const b = $("bgo"); b.disabled = true; say("bm", "Confirm the transaction in your wallet.", true);
    try { const from = await signer(); const hash = await sendTx(Q.tx, from); Q = null; $("usd").value = ""; $("bq").textContent = ""; await recordTx(hash, "bm"); }
    catch (x) { say("bm", walletErr(x), false); b.disabled = false; } finally { load().catch(() => {}); }
  };

  // 03 · dev burn: every token the connected wallet holds, one transfer
  let D = null;
  $("scheck").onclick = async () => {
    const b = $("scheck"); b.disabled = true; $("sgo").disabled = true; say("sm", "Reading the wallet…", true);
    try { const from = await signer(); D = await api("/owner-devburn", { method: "POST", body: JSON.stringify({ wallet: from }) });
      $("sq").innerHTML = `This wallet holds <b>${esc(num(D.amount, 0))} $${esc(D.symbol)}</b>. All of it goes to 0x…dEaD.`; $("sgo").disabled = false; say("sm", "", true); }
    catch (x) { D = null; $("sq").textContent = ""; say("sm", walletErr(x), false); } finally { b.disabled = false; }
  };
  $("sgo").onclick = async () => {
    if (!D) return; const b = $("sgo"); b.disabled = true; say("sm", "Confirm the transfer in your wallet. It cannot be undone.", true);
    try { const from = await signer(); const hash = await sendTx(D.tx, from); D = null; $("sq").textContent = ""; await recordTx(hash, "sm"); }
    catch (x) { say("sm", walletErr(x), false); b.disabled = false; } finally { load().catch(() => {}); }
  };
})();
