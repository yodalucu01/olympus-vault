// Olympus Vault /holders: a holder signs one message naming their GitHub username (personal_sign, never a transaction);
// the server (companion/src/holders.mjs) checks the token balance on chain and invites that account.
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); };
  var GH = /^[a-zA-Z0-9](?:[a-zA-Z0-9]|-(?=[a-zA-Z0-9])){0,38}$/;
  var repo = "yodalucu01/olympus-vault and yodalucu01/olympus-holders", open = false;
  var say = function (t, cls) { $("msg").className = "msg " + (cls || ""); $("msg").textContent = t; };
  var state = function (t, cls) { $("state").className = "state " + (cls || ""); $("state").textContent = t; };
  // must match claimMessage() in companion/src/holders.mjs byte for byte
  var message = function (github, wallet, ts) { return "Olympus holders\nGive this GitHub account read access to " + repo + ": " + github + "\nWallet: " + String(wallet).toLowerCase() + "\nTime: " + ts; };
  var preview = function () {
    var g = $("gh").value.trim().replace(/^@/, "");
    $("preview").textContent = message(g || "<your username>", "<your wallet>", "<now>");
  };
  $("gh").addEventListener("input", preview);

  fetch("/api/holders/status").then(function (r) { if (!r.ok) throw new Error(); return r.json(); }).then(function (s) {
    repo = s.repo || repo; $("repo").textContent = repo; preview();
    if (s.holdSeconds != null) $("holdTxt").textContent = s.holdSeconds >= 3600 && s.holdSeconds % 3600 === 0 ? (s.holdSeconds === 3600 ? "an hour" : s.holdSeconds / 3600 + " hours") : Math.round(s.holdSeconds / 60) + " minutes";
    if (s.open) { open = true; state("Open. Access needs at least " + s.min + " " + s.symbol + " in one wallet.", "open"); $("go").disabled = false; }
    else state(s.note || "Holder access opens at launch, when the token address is announced.", "wait");
  }).catch(function () { state("Holder access opens at launch, when the token address is announced.", "wait"); });

  $("go").onclick = function () {
    if (!open) return;
    var github = $("gh").value.trim().replace(/^@/, "");
    if (!GH.test(github)) return say("Enter your GitHub username, like octocat.", "bad");
    var eth = window.ethereum;
    if (!eth) return say("No wallet found in this browser. Open this page in a browser with an EVM wallet such as MetaMask or Rabby.", "bad");
    $("go").disabled = true;
    var wallet, ts;
    eth.request({ method: "eth_requestAccounts" }).then(function (a) {
      wallet = a[0]; ts = Date.now();
      var m = message(github, wallet, ts); $("preview").textContent = m;
      say("Sign the message in your wallet. It's a signature only: no transaction, no fee.");
      var hex = "0x" + Array.from(new TextEncoder().encode(m)).map(function (b) { return b.toString(16).padStart(2, "0"); }).join("");
      return eth.request({ method: "personal_sign", params: [hex, wallet] });
    }).then(function (signature) {
      say("Checking the balance on chain…");
      return fetch("/api/holders/claim", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ github: github, wallet: wallet, ts: ts, signature: signature }) })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) throw new Error(j.error || "the server did not answer"); return j; }); });
    }).then(function (j) {
      $("msg").className = "msg ok";
      var links = (j.invites && j.invites.length ? j.invites : [j.invite]).map(function (u) { return '<a href="' + esc(u) + '" target="_blank" rel="noopener">' + esc(u.replace(/^https:\/\/github\.com\//, "")) + "</a>"; }).join(" · ");
      $("msg").innerHTML = "Invited <b>" + esc(j.github) + "</b>. Accept the invitation on GitHub: " + links + ".";
    }).catch(function (e) {
      say(e && e.code === 4001 ? "You cancelled in your wallet. Nothing was signed." : "No access: " + (e && e.message || e), "bad");
    }).then(function () { $("go").disabled = false; });
  };
})();
