// Olympus Vault /try: the deployed demo vault and the ML-DSA-65 verifier, read live over JSON-RPC (read-only calls).
// Addresses come from /try/live.json only. While it has no vault (before launch) this file changes nothing and the
// page keeps its "at launch" state. Nothing is ever sent: every call is an eth_call, which can't change the chain.
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); };
  var isAddr = function (a) { return /^0x[0-9a-fA-F]{40}$/.test(a || ""); };
  var isHttps = function (u) { return /^https:\/\/[^\s"<>]+$/.test(u || ""); };
  var ok = function (b) { return b ? '<span class="pass">pass</span>' : '<span class="fail">fail</span>'; };
  var kv = function (el, rows) { el.innerHTML = rows.map(function (r) { return "<dt>" + r[0] + "</dt><dd" + (r[2] ? ' class="plain"' : "") + ">" + r[1] + "</dd>"; }).join(""); el.hidden = false; };
  var fp = function (h) { return h.slice(2, 18).toUpperCase().match(/.{4}/g).join("-"); };

  // selectors of OlympusVault, OlympusMLDSA65 and ERC-20 (keccak256 of the signature, first 4 bytes)
  var SEL = {
    mode: "0x295a5212", nonce: "0xaffed0e0", chainUsed: "0x7a38880a", nextLeaf: "0x66c7cb11", guardian: "0x452a9320",
    evacuateTo: "0xe49ef856", identity: "0x2c159a1a", MLDSA: "0x820a25a7",
    actionHash: "9731644d",   // actionHash(uint8,bytes)
    verify: "73b8ccc5",       // verify(bytes,bytes,bytes,address,address)
    balanceOf: "0x70a08231",
  };
  var KIND = { 1: "Transfer", 2: "SetAllowance", 3: "Revoke", 4: "SetGuardian" };
  var CTX = "olympus/v1"; // the ML-DSA-65 context string OlympusVault uses (DSA_CTX)
  // two addresses with no code on any chain: the key data is put there for this one call only (state override)
  var SLOT_A = "0x00000000000000000000000000000000000a0001", SLOT_B = "0x00000000000000000000000000000000000b0001";

  var L = null, T = window.OlympusTry || null;
  var word = function (h) { return BigInt(String(h).slice(0, 66)); };
  var w32 = function (n) { return BigInt(n).toString(16).padStart(64, "0"); };
  var hx = function (h) { return String(h).replace(/^0x/, ""); };
  var encBytes = function (h) { var b = hx(h); return w32(b.length / 2) + b.padEnd(Math.ceil(b.length / 64) * 64, "0"); };
  var toHex = function (s) { return "0x" + Array.from(new TextEncoder().encode(s), function (b) { return b.toString(16).padStart(2, "0"); }).join(""); };

  function rpc(method, params) {
    return fetch(L.rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: method, params: params }) })
      .then(function (r) { return r.json(); }).then(function (j) { if (j.error) throw new Error(j.error.message || "RPC error"); return j.result; });
  }
  var call = function (to, data) { return rpc("eth_call", [{ to: to, data: data }, "latest"]); };
  var addrOf = function (h) { return "0x" + String(h).slice(26, 66); };
  var link = function (path, text) { return '<a href="' + esc(L.explorer + path) + '" target="_blank" rel="noopener">' + esc(text) + "</a>"; };
  var sourcify = function (a) { return '<a href="https://repo.sourcify.dev/' + Number(L.chainId) + "/" + a + '" target="_blank" rel="noopener">source on Sourcify</a>'; };

  fetch("/try/live.json", { cache: "no-cache" }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
    if (!j || !isAddr(j.vault) || !isHttps(j.rpc) || !(Number(j.chainId) > 0)) return; // before launch: keep the page as it is
    L = j; L.explorer = isHttps(j.explorer) ? j.explorer.replace(/\/+$/, "") : "";
    if (!isAddr(L.usdg)) L.usdg = null;
    start();
  }).catch(function () {});

  function start() {
    $("chainH").innerHTML = "The live demo vault, <em>read from the chain.</em>";
    $("chainSub").textContent = "This is the demo OlympusVault on chain " + L.chainId + ", read just now by your browser. Compare the action hash it computes with yours, and let the deployed ML-DSA-65 verifier check the signature this tab made. Read-only calls: nothing is sent.";
    $("liveTools").hidden = false;
    read();
    var txs = (Array.isArray(L.txs) ? L.txs : []).filter(function (t) { return t && /^0x[0-9a-fA-F]{64}$/.test(t.hash || ""); });
    if (txs.length && L.explorer) {
      $("txs").querySelector("tbody").innerHTML = txs.map(function (t) { return "<tr><td>" + esc(t.what || "") + "</td><td>" + link("/tx/" + t.hash, t.hash.slice(0, 10) + "…" + t.hash.slice(-6)) + "</td></tr>"; }).join("");
      $("txs").hidden = false;
    }
  }

  function read() {
    var v = L.vault;
    kv($("live"), [["Demo vault", esc(v)], ["Status", "Reading the chain…", 1]]);
    Promise.all([call(v, SEL.mode), call(v, SEL.nonce), call(v, SEL.chainUsed), call(v, SEL.nextLeaf), call(v, SEL.guardian), call(v, SEL.evacuateTo), call(v, SEL.identity),
      L.usdg ? call(L.usdg, SEL.balanceOf + w32(v)) : Promise.resolve(null), call(v, SEL.MLDSA).catch(function () { return null; })])
      .then(function (r) {
        var usdg = r[7] == null ? null : word(r[7]), pinned = r[8] ? addrOf(r[8]) : null;
        var rows = [
          ["Network", "chain id " + Number(L.chainId), 1],
          ["Demo vault", (L.explorer ? link("/address/" + v, v) : esc(v)) + " · " + sourcify(v)],
          ["Identity fingerprint", fp(r[6])],
          ["Mode now", ["Fast", "Strict", "NIST"][Number(word(r[0]))] || String(word(r[0])), 1],
          ["Owner actions run (nonce)", String(Number(word(r[1])))],
          ["Hash-chain links used", String(Number(word(r[2])))],
          ["One-time keys used", String(Number(word(r[3])))],
        ];
        if (usdg != null) rows.push(["USDG in the vault", (usdg / 1000000n) + "." + (usdg % 1000000n).toString().padStart(6, "0")]);
        rows.push(["Guardian", esc(addrOf(r[4]))], ["Evacuates to", esc(addrOf(r[5]))]);
        if (isAddr(L.verifier)) rows.push(["ML-DSA-65 verifier", (L.explorer ? link("/address/" + L.verifier, L.verifier) : esc(L.verifier)) + " · " + sourcify(L.verifier) + (pinned ? " · the vault pins " + esc(pinned) + ": " + ok(pinned.toLowerCase() === L.verifier.toLowerCase()) : "")]);
        kv($("live"), rows);
      })
      .catch(function (e) { kv($("live"), [["Demo vault", esc(v)], ["Status", "Could not reach the chain: " + esc(e.message), 1]]); });
  }

  var info = function (h) { $("liveInfo").innerHTML = h; };
  var need = function (what) {
    if (!T) { info('<span class="bad">The vault code did not start in this browser, so there is nothing to compare.</span>'); return false; }
    if (!T.made()) { info("Make a vault in step I first."); return false; }
    if (what === "signed" && !T.signed()) { info("Sign an action in step II first."); return false; }
    return true;
  };

  // the contract's actionHash(kind, data) for its next nonce, next to the hash this tab computes for the same action
  $("cmp").onclick = function () {
    if (!need("made")) return;
    var b = $("cmp"); b.disabled = true; info("Reading the contract…");
    var nonce;
    call(L.vault, SEL.nonce).then(function (n) {
      nonce = Number(word(n));
      var f = T.form();
      return T.call("liveAction", { chainId: L.chainId, vault: L.vault, nonce: nonce, kind: f.kind, addr: f.addr, amount: f.amount });
    }).then(function (mine) {
      var data = hx(mine.data);
      var cd = "0x" + SEL.actionHash + w32(mine.kind) + w32(64) + w32(data.length / 2) + data.padEnd(Math.ceil(data.length / 64) * 64, "0");
      return call(L.vault, cd).then(function (theirs) {
        theirs = String(theirs).slice(0, 66);
        kv($("cmpOut"), [
          ["Contract", L.explorer ? link("/address/" + L.vault, L.vault) : esc(L.vault)],
          ["Its next nonce", String(nonce)],
          ["Action", (KIND[mine.kind] || "kind " + mine.kind) + " · the one in step II's form", 1],
          ["Your browser", esc(mine.action_hash)],
          ["The contract", esc(theirs)],
          ["Same hash", ok(mine.action_hash.toLowerCase() === theirs.toLowerCase())],
        ]);
        info("");
      });
    }).catch(function (e) { info('<span class="bad">' + esc(e.message || e) + "</span>"); })
      .then(function () { b.disabled = false; });
  };

  // OlympusMLDSA65.verify(m, ctx, sig, dataA, dataB) as an eth_call; the key data rides along as a state override
  var keyData = null;
  function verifyData(m, sig) {
    var parts = [m, toHex(CTX), sig].map(encBytes), off = 5 * 32, head = "";
    parts.forEach(function (p) { head += w32(off); off += p.length / 2; });
    return "0x" + SEL.verify + head + w32(SLOT_A) + w32(SLOT_B) + parts.join("");
  }
  function ask(m, sig) {
    var o = {}; o[SLOT_A] = { code: "0x00" + hx(keyData.a) }; o[SLOT_B] = { code: "0x00" + hx(keyData.b) };
    return rpc("eth_call", [{ to: L.verifier, data: verifyData(m, sig), gas: "0x2faf080" }, "latest", o]).then(function (r) { return BigInt(r) === 1n; });
  }
  $("nist").onclick = function () {
    if (!need("signed")) return;
    if (!isAddr(L.verifier)) { info("The verifier's address is not published yet."); return; }
    var s = T.signed(), b = $("nist"); b.disabled = true; info("Computing your key's data and asking the contract…");
    var t0;
    T.call("keyData").then(function (k) { keyData = k; t0 = performance.now(); return ask(s.bundle.action_hash, s.bundle.identity_sig); })
      .then(function (good) {
        kv($("nistOut"), [
          ["Verifier", (L.explorer ? link("/address/" + L.verifier, L.verifier) : esc(L.verifier)) + " · " + sourcify(L.verifier)],
          ["Your ML-DSA-65 public key", hx(keyData.pk).length / 2 + " bytes, made in this tab (FIPS 204)", 1],
          ["Message signed", esc(s.bundle.action_hash) + ' (the action hash), context "' + CTX + '"'],
          ["Signature", hx(s.bundle.identity_sig).length / 2 + " bytes", 1],
          ["The contract says", good ? '<span class="pass">valid</span>' : '<span class="fail">invalid</span>', 1],
          ["Answered in", Math.round(performance.now() - t0) + " ms, by the deployed code on chain " + Number(L.chainId), 1],
        ]);
        $("nistBad").hidden = false; info("");
      })
      .catch(function (e) { info('<span class="bad">' + esc(e.message || e) + "</span>"); })
      .then(function () { b.disabled = false; });
  };
  $("nistBad").onclick = function () {
    var s = T && T.signed(); if (!s || !keyData) return;
    var b = $("nistBad"); b.disabled = true;
    var sig = hx(s.bundle.identity_sig), i = 2 * 1000;
    var flipped = "0x" + sig.slice(0, i) + (parseInt(sig.slice(i, i + 2), 16) ^ 1).toString(16).padStart(2, "0") + sig.slice(i + 2);
    ask(s.bundle.action_hash, flipped).then(function (still) {
      $("nistOut").insertAdjacentHTML("beforeend", "<dt>One byte of the signature changed</dt><dd class=\"plain\">The contract says " + (still ? '<span class="fail">valid (this should not happen)</span>' : '<span class="pass">invalid</span>: a changed signature never passes') + "</dd>");
    }).catch(function (e) { info('<span class="bad">' + esc(e.message || e) + "</span>"); })
      .then(function () { b.disabled = false; });
  };
})();
