// Olympus Vault /try: drives worker.js (the vault core and a contract stand-in). Nothing is sent anywhere.
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); };
  var ok = function (b) { return b ? '<span class="pass">pass</span>' : '<span class="fail">refused</span>'; };
  var kv = function (el, rows) { el.innerHTML = rows.map(function (r) { return "<dt>" + r[0] + "</dt><dd" + (r[2] ? ' class="plain"' : "") + ">" + r[1] + "</dd>"; }).join(""); el.hidden = false; };
  var short = function (h) { return h.slice(0, 18) + "…" + h.slice(-8); };
  var on = function (id) { $(id).classList.remove("off"); };
  var busy = function (b, t) { b.disabled = !!t; if (t) { b.dataset.t = b.dataset.t || b.textContent; b.innerHTML = '<span class="spin"></span>' + t; } else if (b.dataset.t) { b.textContent = b.dataset.t; delete b.dataset.t; } };

  // ---- the two workers: the vault (fast keys, proofs, contract stand-in) and one for the slow SLH-DSA key
  function makeWorker() {
    var w, seq = 1, pending = {}, ready;
    try { w = new Worker("/try/worker.js?v=64245d39cf"); } catch (e) { return null; }
    ready = new Promise(function (res, rej) {
      w.onmessage = function (e) {
        var d = e.data;
        if (d.id === 0) return res();
        var p = pending[d.id]; if (!p) return;
        if (d.stage) { if (p.stage) p.stage(d.stage); return; }
        delete pending[d.id]; d.ok ? p.res(d.value) : p.rej(new Error(d.error));
      };
      w.onerror = function (e) { rej(new Error(e.message || "the vault code could not start")); };
    });
    return { ready: ready, call: function (fn, args, stage) { return ready.then(function () { return new Promise(function (res, rej) { var id = seq++; pending[id] = { res: res, rej: rej, stage: stage }; w.postMessage({ id: id, fn: fn, args: args }); }); }); } };
  }
  var vx = makeWorker(), slow = makeWorker();
  if (!vx) { $("mkInfo").innerHTML = '<span class="bad">This browser blocked Web Workers, so the demo can\'t run here.</span>'; return; }
  vx.ready.then(function () { $("mk").disabled = false; $("mk").textContent = "Make a vault"; })
    .catch(function (e) { $("mk").textContent = "Make a vault"; $("mkInfo").innerHTML = '<span class="bad">The vault code could not load: ' + esc(e.message) + "</span>"; });

  // ---- count every request the page makes after "Make a vault"
  var t0 = null, seen = 0;
  try {
    new PerformanceObserver(function (l) { if (t0 == null) return; l.getEntries().forEach(function (e) { if (e.startTime > t0) seen++; }); $("netCount").textContent = seen ? seen + (seen === 1 ? " request" : " requests") : "0"; }).observe({ type: "resource", buffered: false });
  } catch (e) {}

  var gen = null, last = null, slhRow = "";

  // ---- I · make
  $("mk").onclick = function () {
    var b = $("mk"), start = performance.now();
    if (t0 == null) { t0 = performance.now(); $("netCount").textContent = "0"; }
    busy(b, "Working…"); $("mkInfo").textContent = "";
    vx.call("make", {}, function (s) { $("mkInfo").textContent = { keys: "Deriving ML-DSA-65 and ML-KEM-768 keys…", chain: "Building the hash chain…", tree: "Making 16 one-time Winternitz keys and their Merkle tree…" }[s] || ""; })
      .then(function (g) {
        gen = g; last = null;
        $("words").innerHTML = g.words.map(function (w) { return "<li>" + esc(w) + "</li>"; }).join(""); $("words").hidden = false;
        slhRow = '<span class="spin"></span>deriving in a second worker (about 10 to 30 s in a browser)…';
        drawGen();
        $("mkInfo").innerHTML = '<span class="ok">Done in ' + Math.round(performance.now() - start) + " ms, inside this tab.</span>";
        busy(b); b.textContent = "Make another";
        on("s2"); ["s3", "s4", "s5"].forEach(function (id) { $(id).classList.add("off"); });
        $("sig").hidden = true; $("qrw").hidden = true; $("checks").hidden = true; $("subInfo").textContent = ""; $("shares").hidden = true; $("shInfo").textContent = "";
        resetAgent();
        if (slow) {
          var mine = g.identity, st = performance.now();
          slow.call("slh", { words: g.words, identity: g.identity }).then(function (r) {
            if (!gen || gen.identity !== mine) return;
            slhRow = r.slh_pk + " bytes public, " + r.slh_sk + " bytes secret (FIPS 205) · made in " + Math.round((performance.now() - st) / 1000) + " s · the core's deriveKeys gives the same identity: " + ok(r.same_identity);
            drawGen();
          }).catch(function (e) { slhRow = '<span class="bad">' + esc(e.message) + "</span>"; drawGen(); });
        } else slhRow = "not available in this browser";
      })
      .catch(function (e) { busy(b); $("mkInfo").innerHTML = '<span class="bad">' + esc(e.message) + "</span>"; });
  };
  function drawGen() {
    var g = gen; if (!g) return;
    kv($("gen"), [
      ["Seed", g.words.length + " words · " + g.entropy + " bits of entropy", 1],
      ["Identity fingerprint", g.fingerprint],
      ["Identity (keccak of the ML-DSA key)", g.identity],
      ["ML-DSA-65", g.dsa_pk + " bytes public key (FIPS 204)", 1],
      ["ML-KEM-768", g.kem_pk + " bytes public key (FIPS 203)", 1],
      ["SLH-DSA-SHAKE-128s", slhRow, 1],
      ["Hash-chain head (fast)", g.chain_head],
      ["Winternitz root (strict)", g.wots_root + " · " + g.wots_keys + " one-time keys"],
    ]);
  }

  // ---- II · sign
  var labels = { transfer: ["Recipient (an example address)", "Amount (USDG)"], allowance: ["Agent's hot key (an example address)", "Per day (USDG); total is 4×"], guardian: ["Guardian address (an example)", "Not used for this action"] };
  $("kind").onchange = function () { var l = labels[$("kind").value]; $("addrL").textContent = l[0]; $("amtL").textContent = l[1]; $("amt").disabled = $("kind").value === "guardian"; };

  var qrT = null;
  function play(frames) {
    clearInterval(qrT); var i = 0, cv = $("qr"), c = cv.getContext("2d");
    var draw = function () {
      if (!window.qrcode) return;
      var q = qrcode(0, "L"); q.addData(frames[i]); q.make();
      var n = q.getModuleCount(), cell = Math.floor(cv.width / (n + 6)), off = Math.floor((cv.width - cell * n) / 2);
      c.fillStyle = "#ece6da"; c.fillRect(0, 0, cv.width, cv.height); c.fillStyle = "#0a0a0a";
      for (var r = 0; r < n; r++) for (var k = 0; k < n; k++) if (q.isDark(r, k)) c.fillRect(off + k * cell, off + r * cell, cell, cell);
      $("qrInfo").textContent = "frame " + (i + 1) + " / " + frames.length + " · " + frames[i].slice(0, 22) + "…";
      i = (i + 1) % frames.length;
    };
    draw(); qrT = setInterval(draw, frames.length > 1 ? 180 : 100000);
    $("qrw").hidden = false;
  }

  function sign(args) { return vx.call("sign", args); }
  $("sg").onclick = function () {
    var b = $("sg"); busy(b, "Signing…"); $("sgInfo").textContent = "";
    var mode = Number($("mode").value);
    sign({ mode: mode, kind: $("kind").value, addr: $("addr").value.trim(), amount: $("kind").value === "guardian" ? "0" : $("amt").value.trim() })
      .then(function (s) {
        last = s;
        var rows = [["You approve", "<b>" + esc(s.describe.title) + "</b> · " + s.describe.lines.map(function (l) { return esc(l[0]) + ": " + esc(l[1]); }).join(" · "), 1],
          ["Vault nonce", String(s.bundle.nonce)], ["Action hash", s.bundle.action_hash], ["ML-DSA-65 signature", s.sig_bytes + " bytes, context olympus/v1"]];
        if (mode === 0) rows.push(["Hash-chain link used", short(s.proof.link)], ["Commitment", s.proof.commitment]);
        if (mode === 1) rows.push(["One-time key", "#" + s.proof.leaf + " of 16 · 67 × 32-byte chains + a Merkle path of " + s.proof.path]);
        if (mode === 2) rows.push(["Proof", "the ML-DSA-65 signature itself; the contract verifies it in full (about 5.4M gas)", 1]);
        s.checks.forEach(function (c) { rows.push(["Checked offline", esc(c[0]) + " · " + ok(c[1]), 1]); });
        rows.push(["Bundle", s.bytes.toLocaleString() + " bytes → " + s.frames.length + " QR frames · signed in " + s.ms + " ms", 1]);
        kv($("sig"), rows); play(s.frames);
        on("s3"); $("checks").hidden = true; $("subInfo").textContent = ""; submitted = false;
      })
      .catch(function (e) { $("sgInfo").innerHTML = '<span class="bad">' + esc(e.message) + "</span>"; })
      .then(function () { busy(b); });
  };

  // ---- III · submit to the contract stand-in
  var submitted = false;
  function submit(tamper, btn) {
    if (!last) return;
    busy(btn, "Checking…");
    return vx.call("submit", { frames: last.frames, tamper: tamper }).then(function (r) {
      $("checks").innerHTML = r.rows.map(function (x) { return "<li><span>" + esc(x[0]) + "</span>" + ok(x[1]) + "</li>"; }).join("");
      $("checks").hidden = false;
      var what = { transfer: "The transfer would run.", allowance: "The allowance is stored: step IV can use it.", guardian: "The Guardian and the cold address are stored.", revoked: "The agent is revoked." }[r.effect] || "";
      $("subInfo").innerHTML = r.ok ? '<span class="ok">Accepted. The proof is spent; the vault\'s nonce is now ' + r.nonce + ". " + what + "</span>" : '<span class="bad">' + esc(r.error) + ". Nothing moved.</span>";
      if (r.ok) { submitted = true; on("s4"); on("s5"); if (r.effect === "allowance" || r.effect === "revoked") refresh(); }
      return r;
    }).catch(function (e) { $("subInfo").innerHTML = '<span class="bad">' + esc(e.message) + "</span>"; }).then(function (r) { busy(btn); return r; });
  }
  $("sub").onclick = function () { if (submitted) { $("subInfo").innerHTML = '<span class="bad">These frames were already accepted. Use "Submit the same frames again" to try a replay, or sign a new action.</span>'; return; } submit(false, $("sub")); };
  $("tamper").onclick = function () { if (submitted) { $("subInfo").textContent = "Sign a new action first: these frames are already spent."; return; } submit(true, $("tamper")); };
  $("replay").onclick = function () { if (!submitted) { $("subInfo").textContent = "Submit the frames once first, then replay them."; return; } submit(false, $("replay")); };

  // ---- IV · agent
  var AGENT = "0x5e48a6000000000000000000000000000000a9e7", day = 0;
  function resetAgent() { $("alog").innerHTML = ""; $("meter").hidden = true; $("aGo").disabled = $("aDay").disabled = $("aRevoke").disabled = true; $("aInfo").textContent = ""; day = 0; }
  function logA(what, res, cls) { var li = document.createElement("li"); li.innerHTML = "<small>day " + (day + 1) + "</small><span>" + what + "</span><span class=\"" + (cls || "") + "\">" + res + "</span>"; $("alog").insertBefore(li, $("alog").firstChild); }
  function draw(l) {
    var pct = function (a, b) { return b > 0 ? Math.max(0, Math.min(100, a / b * 100)) : 0; };
    $("mToday").textContent = l.today + " / " + l.daily + " USDG"; $("mTotal").textContent = l.total + " / " + l.cap + " USDG";
    $("bToday").style.width = pct(+l.today, +l.daily) + "%"; $("bTotal").style.width = pct(+l.total, +l.cap) + "%"; $("meter").hidden = false;
  }
  function refresh() { return vx.call("left", {}).then(draw); }
  // signing and submitting in one go, in the mode chosen in step II
  function signed(args, label) {
    return sign(Object.assign({ mode: Number($("mode").value) }, args)).then(function (s) {
      return vx.call("submit", { frames: s.frames }).then(function (r) {
        if (!r.ok) throw new Error(r.error);
        logA(label + " · signed offline (" + s.bundle.mode + " mode), " + s.frames.length + " QR frames", "accepted", "ok"); return r;
      });
    });
  }
  $("aSet").onclick = function () {
    var b = $("aSet"); busy(b, "Signing…"); $("aInfo").textContent = "";
    signed({ kind: "allowance", addr: AGENT, amount: $("aDaily").value.trim(), total: $("aTotal").value.trim() }, "Allowance: " + esc($("aDaily").value) + " a day, " + esc($("aTotal").value) + " in total, 30 days")
      .then(function () { $("aGo").disabled = $("aDay").disabled = $("aRevoke").disabled = false; return refresh(); })
      .catch(function (e) { $("aInfo").innerHTML = '<span class="bad">' + esc(e.message) + "</span>"; })
      .then(function () { busy(b); });
  };
  $("aGo").onclick = function () {
    var amt = $("aPay").value.trim();
    vx.call("pay", { amount: amt }).then(function (r) {
      if (r.ok) { logA("Agent pays " + esc(amt) + " USDG · x402 invoice " + r.invoice + " as memo", "paid", "ok"); draw(r); }
      else { logA("Agent tries " + esc(amt) + " USDG", "refused · " + r.error + " " + r.sel, "bad"); if (r.today) draw(r); }
    }).catch(function (e) { $("aInfo").innerHTML = '<span class="bad">' + esc(e.message) + "</span>"; });
  };
  $("aDay").onclick = function () { vx.call("nextDay", {}).then(function (l) { day = l.day; logA("A new day starts (UTC)", "daily cap resets", ""); draw(l); }); };
  $("aRevoke").onclick = function () {
    var b = $("aRevoke"); b.disabled = true;
    signed({ kind: "revoke", addr: AGENT, amount: "0" }, "Revoke the agent").then(refresh)
      .catch(function (e) { $("aInfo").innerHTML = '<span class="bad">' + esc(e.message) + "</span>"; });
  };

  // ---- V · Shamir
  var shares = [], picked = [];
  $("split").onclick = function () {
    var b = $("split"); busy(b, "Splitting…"); picked = []; $("shInfo").textContent = "";
    vx.call("split", {}).then(function (s) {
      shares = s;
      $("shares").innerHTML = s.map(function (x, i) { var w = x.words.split(" "); return '<button class="share" data-i="' + i + '"><b>Share ' + ["I", "II", "III"][i] + "<em>" + w.length + " words</em></b><code>" + esc(w.slice(0, 6).join(" ")) + " …</code></button>"; }).join("");
      $("shares").hidden = false; $("shInfo").textContent = "Pick any two shares.";
    }).catch(function (e) { $("shInfo").innerHTML = '<span class="bad">' + esc(e.message) + "</span>"; }).then(function () { busy(b); b.textContent = "Split again"; });
  };
  $("shares").addEventListener("click", function (e) {
    var el = e.target.closest(".share"); if (!el) return;
    var i = +el.dataset.i, k = picked.indexOf(i);
    if (k >= 0) picked.splice(k, 1); else { picked.push(i); if (picked.length > 2) picked.shift(); }
    [].forEach.call($("shares").children, function (c, j) { c.classList.toggle("on", picked.indexOf(j) >= 0); });
    if (picked.length === 1) {
      vx.call("alone", { s: shares[picked[0]] }).then(function (r) { $("shInfo").innerHTML = "One share alone opens a different vault (fingerprint <span class=\"mono\">" + r.fingerprint + "</span>): " + (r.same ? '<span class="bad">same, this should not happen</span>' : '<span class="ok">it reveals nothing about yours</span>') + ". Pick a second one."; });
    } else if (picked.length === 2) {
      vx.call("join", { a: shares[picked[0]], b: shares[picked[1]] }).then(function (r) {
        $("shInfo").innerHTML = "Shares " + ["I", "II", "III"][picked[0]] + " + " + ["I", "II", "III"][picked[1]] + " rebuild fingerprint <span class=\"mono\">" + r.fingerprint + "</span>: " + (r.same ? '<span class="ok">the same 24 words and the same vault</span>' : '<span class="bad">different</span>') + ".";
      });
    } else $("shInfo").textContent = "Pick any two shares.";
  });

  // for try/live.js (the deployed demo vault and verifier): the same worker, the last signed action, the form
  window.OlympusTry = {
    call: function (fn, args) { return vx.call(fn, args || {}); },
    made: function () { return !!gen; },
    signed: function () { return last; },
    form: function () { return { kind: $("kind").value, addr: $("addr").value.trim(), amount: $("kind").value === "guardian" ? "0" : $("amt").value.trim() }; },
  };
})();
