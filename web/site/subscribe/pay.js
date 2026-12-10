// Olympus Vault /subscribe: USDG checkout for OlympusPlans (contracts/contracts/OlympusPlans.sol). Plain EIP-1193, no
// libraries. The plans address comes from the hosted companion (GET /api/hosted → { guardian, plans }); until it is
// deployed, paying stays off. Nothing is ever sent on its own: every transaction starts from a click and the wallet asks.
(function () {
  "use strict";
  var USDG = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168";   // USDG on Robinhood Chain, 6 decimals
  var RPC = "https://rpc.mainnet.chain.robinhood.com", EXPLORER = "https://explorer.mainnet.chain.robinhood.com", CHAIN = 4663;
  var PRICE = { 1: [19, 190], 2: [79, 790] }, NAME = { 0: "no plan", 1: "Guardian Pro", 2: "Team" };
  // selectors: active(address) subscribe(address,uint8,bool,uint256) treasury() approve balanceOf allowance
  var SEL = { active: "4ea71327", subscribe: "dcee5050", treasury: "61d027b3", approve: "095ea7b3", balanceOf: "70a08231", allowance: "dd62ed3e" };
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); };
  var pad = function (h) { return h.replace(/^0x/, "").toLowerCase().padStart(64, "0"); };
  var num = function (n) { return BigInt(n).toString(16).padStart(64, "0"); };
  var isAddr = function (a) { return /^0x[0-9a-fA-F]{40}$/.test(a); };
  var say = function (t, cls) { $("msg").className = "msg " + (cls || ""); $("msg").textContent = t; };
  var rsay = function (t, cls) { $("rMsg").className = "msg " + (cls || ""); $("rMsg").textContent = t; };
  var PLANS = null, hosted = false;

  // ---- form + query (?plan=pro|team&yearly=1&vault=0x…)
  var q = new URLSearchParams(location.search);
  if (q.get("plan") === "team") $("plan").value = "2";
  if (q.get("yearly") === "1" || q.get("billing") === "yearly") $("yearly").value = "1";
  if (isAddr(q.get("vault") || "")) $("vault").value = q.get("vault");
  var amount = function () { return BigInt(PRICE[$("plan").value][$("yearly").value]) * BigInt($("periods").value) * 1000000n; };
  var showTotal = function () { $("total").innerHTML = (amount() / 1000000n).toLocaleString() + " <small>USDG</small>"; };
  ["plan", "yearly", "periods"].forEach(function (id) { $(id).addEventListener("change", showTotal); });
  showTotal();

  // Reads go through the site first (/api/chain): some ISPs block the Robinhood RPC domain. Direct RPC is the fallback.
  function rpcAt(url, method, params) {
    return fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: method, params: params }) })
      .then(function (r) { return r.json(); }).then(function (j) { if (j.error) throw new Error(j.error.message); if (!("result" in j)) throw new Error("no result"); return j.result; });
  }
  function rpc(method, params) {
    return rpcAt("/api/chain", method, params).catch(function () { return rpcAt(RPC, method, params); });
  }
  var call = function (to, data) { return rpc("eth_call", [{ to: to, data: data }, "latest"]); };

  // ---- is the plans contract live?
  function gate(t, cls) { $("gate").className = "state " + cls; $("gate").textContent = t; }
  fetch("/api/hosted").then(function (r) { if (!r.ok) throw new Error(); return r.json(); }).then(function (h) {
    hosted = true;
    $("hg").textContent = h.guardian || "announced with the deployment";
    $("rSave").disabled = !h.guardian;
    if (h.guardian === null) rsay("The hosted Guardian starts once the contracts are deployed.");
    if (!h.plans || !isAddr(h.plans)) { closed(); return; }
    PLANS = h.plans;
    gate("Payments are open. Plans contract " + PLANS.slice(0, 6) + "…" + PLANS.slice(-4) + " on Robinhood Chain.", "open");
    $("pay").disabled = false; $("check").disabled = false;
    $("planLink").className = ""; $("planLink").innerHTML = '<a href="' + EXPLORER + "/address/" + PLANS + '" target="_blank" rel="noopener">' + PLANS + "</a> · no owner, no admin";
    call(PLANS, "0x" + SEL.treasury).then(function (r) { var t = "0x" + r.slice(26, 66); $("treasury").className = ""; $("treasury").innerHTML = '<a href="' + EXPLORER + "/address/" + t + '" target="_blank" rel="noopener">' + t + "</a> · fixed in the contract"; }).catch(function () {});
    if ($("vault").value) current();
  }).catch(function () { $("hg").textContent = "announced with the deployment"; rsay("Rules can be saved once the hosted service is live."); closed(); });
  function closed() { gate("Payments open once the plans contract is deployed on Robinhood Chain. Nothing can be paid from this page until then.", "wait"); $("pay").textContent = "Payments not open yet"; }

  // ---- the vault's current plan
  function current() {
    var v = $("vault").value.trim();
    if (!PLANS || !isAddr(v)) { $("current").textContent = ""; return; }
    call(PLANS, "0x" + SEL.active + pad(v)).then(function (r) {
      var plan = Number(BigInt("0x" + r.slice(2, 66))), until = Number(BigInt("0x" + r.slice(66, 130)));
      $("current").className = "msg" + (plan ? " ok" : "");
      $("current").textContent = plan ? "This vault has " + NAME[plan] + " until " + new Date(until * 1000).toUTCString().slice(5, 22) + " UTC." : "This vault has no paid plan yet.";
    }).catch(function (e) { $("current").textContent = "Could not read the plan: " + e.message; });
  }
  $("vault").addEventListener("change", current);
  $("check").onclick = current;

  function wait(hash) {
    var i = 0;
    return new Promise(function (res, rej) {
      (function poll() {
        rpc("eth_getTransactionReceipt", [hash]).then(function (r) {
          if (r) return r.status === "0x1" ? res(r) : rej(new Error("transaction failed: " + hash));
          if (++i > 120) return rej(new Error("still waiting for the transaction; check your wallet"));
          setTimeout(poll, 1500);
        }).catch(function () { setTimeout(poll, 3000); });
      })();
    });
  }
  function onChain(eth) {
    var hex = "0x" + CHAIN.toString(16);
    return eth.request({ method: "eth_chainId" }).then(function (c) {
      if (c === hex) return;
      return eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hex }] }).catch(function (e) {
        if (e.code !== 4902) throw e;
        return eth.request({ method: "wallet_addEthereumChain", params: [{ chainId: hex, chainName: "Robinhood Chain", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: [RPC], blockExplorerUrls: [EXPLORER] }] });
      });
    });
  }

  // ---- pay: approve exactly the amount (if needed), then subscribe; each step is confirmed in the wallet
  $("pay").onclick = function () {
    if (!PLANS) return;
    var v = $("vault").value.trim();
    if (!isAddr(v)) return say("Enter your vault contract address (0x and 40 hex characters).", "bad");
    var eth = window.ethereum;
    if (!eth) return say("No wallet found in this browser. Install MetaMask, Rabby or another EVM wallet, then reload.", "bad");
    var need = amount(), from;
    $("pay").disabled = true; say("Connecting your wallet…");
    eth.request({ method: "eth_requestAccounts" }).then(function (a) { from = a[0]; return onChain(eth); })
      .then(function () { return call(USDG, "0x" + SEL.balanceOf + pad(from)); })
      .then(function (bal) {
        if (BigInt(bal) < need) throw new Error("this wallet has " + Number(BigInt(bal)) / 1e6 + " USDG; the plan costs " + Number(need) / 1e6 + " USDG");
        return call(USDG, "0x" + SEL.allowance + pad(from) + pad(PLANS));
      })
      .then(function (allowed) {
        if (BigInt(allowed) >= need) return;
        say("Step 1 of 2: let the plans contract take exactly " + Number(need) / 1e6 + " USDG. Confirm in your wallet.");
        return eth.request({ method: "eth_sendTransaction", params: [{ from: from, to: USDG, data: "0x" + SEL.approve + pad(PLANS) + num(need) }] })
          .then(function (h) { say("Waiting for step 1 to confirm…"); return wait(h); });
      })
      .then(function () {
        say("Step 2 of 2: pay. Confirm in your wallet.");
        var data = "0x" + SEL.subscribe + pad(v) + num($("plan").value) + num($("yearly").value) + num($("periods").value);
        return eth.request({ method: "eth_sendTransaction", params: [{ from: from, to: PLANS, data: data }] });
      })
      .then(function (h) { say("Waiting for the payment to confirm…"); return wait(h).then(function () { return h; }); })
      .then(function (h) {
        $("msg").className = "msg ok";
        $("msg").innerHTML = 'Paid. <a href="' + EXPLORER + "/tx/" + esc(h) + '" target="_blank" rel="noopener">See the transaction</a>.';
        current();
      })
      .catch(function (e) { say(e && e.code === 4001 ? "You cancelled in your wallet. Nothing was paid." : "Not paid: " + (e && e.message || e), "bad"); })
      .then(function () { $("pay").disabled = false; });
  };

  // ---- hosted Guardian rules, signed by the vault's cold address (companion/src/hosted.mjs rulesMessage)
  var units = function (x) { var m = String(x).trim().match(/^(\d+)(?:\.(\d{0,6}))?$/); if (!m) throw new Error("amounts like 1000 or 12.50"); return (BigInt(m[1]) * 1000000n + BigInt((m[2] || "").padEnd(6, "0"))).toString(); };
  $("rSave").onclick = function () {
    if (!hosted) return;
    var v = $("vault").value.trim();
    if (!isAddr(v)) return rsay("Enter your vault contract address first (step I).", "bad");
    var eth = window.ethereum;
    if (!eth) return rsay("No wallet found in this browser.", "bad");
    var maxSingle, maxDaily;
    try { maxSingle = $("rSingle").value ? units($("rSingle").value) : null; maxDaily = $("rDaily").value ? units($("rDaily").value) : null; }
    catch (e) { return rsay("Use " + e.message + ".", "bad"); }
    if (!maxSingle && !maxDaily) return rsay("Set at least one limit.", "bad");
    var ts = Math.floor(Date.now() / 1000);
    var message = "Olympus hosted Guardian rules\nvault: " + v.toLowerCase() + "\nmax single: " + (maxSingle || "none") + "\nmax daily: " + (maxDaily || "none") + "\ntime: " + ts;
    $("rSave").disabled = true;
    eth.request({ method: "eth_requestAccounts" }).then(function (a) {
      rsay("Sign the rules with your vault's cold wallet (a signature only, no transaction).");
      var hex = "0x" + Array.from(new TextEncoder().encode(message)).map(function (b) { return b.toString(16).padStart(2, "0"); }).join("");
      return eth.request({ method: "personal_sign", params: [hex, a[0]] });
    }).then(function (signature) {
      return fetch("/api/hosted/rules", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ vault: v, maxSingle: maxSingle, maxDaily: maxDaily, ts: ts, signature: signature }) })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) throw new Error(j.error || "the server did not answer"); return j; }); });
    }).then(function (j) {
      rsay(j.guardianIsHosted ? "Saved. The hosted Guardian is watching this vault." : "Saved. Now set the vault's guardian to the address above in the app; watching starts once that is on chain.", "ok");
    }).catch(function (e) { rsay(e && e.code === 4001 ? "You cancelled in your wallet." : "Not saved: " + (e && e.message || e), "bad"); })
      .then(function () { $("rSave").disabled = false; });
  };
})();
