/* Olympus Vault · luxury edition */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  var body = document.body;

  // veil: wait for the hero statue (max 4 s), then lift
  var veil = $("veil"), line = veil && veil.querySelector(".veil-line"), p = 0, done = false;
  function lift() { if (done) return; done = true; if (line) line.style.setProperty("--p", 1); setTimeout(function () { body.classList.add("ready"); }, reduce ? 0 : 350); }
  var tick = setInterval(function () { p = Math.min(.9, p + .08); if (line) line.style.setProperty("--p", p); }, 120);
  var heroImg = document.querySelector(".hero-god img");
  var ready = function () { clearInterval(tick); setTimeout(lift, reduce ? 0 : 700); };
  if (!heroImg || heroImg.complete) ready(); else { heroImg.addEventListener("load", ready); heroImg.addEventListener("error", ready); }
  setTimeout(lift, 4000);

  // nav
  var nav = $("nav"), burger = $("burger"), drawer = $("drawer");
  burger.onclick = function () { drawer.classList.toggle("open"); };
  drawer.addEventListener("click", function (e) { if (e.target.tagName === "A") drawer.classList.remove("open"); });

  // scroll engine
  var hero = $("top"), finale = $("finale"), chapters = [].slice.call(document.querySelectorAll(".chapter"));
  var gods = [].slice.call(document.querySelectorAll(".sg")), rail = [].slice.call(document.querySelectorAll(".rail li")), names = [].slice.call(document.querySelectorAll(".stage-name span"));
  var cur = 0, raf = false, story = document.getElementById("story");
  function setGod(i) {
    if (i === cur) return; cur = i;
    gods.forEach(function (g, k) { g.classList.toggle("on", k === i); });
    rail.forEach(function (g, k) { g.classList.toggle("on", k === i); });
    names.forEach(function (g, k) { g.classList.toggle("on", k === i); });
  }
  function upd() {
    raf = false; var vh = innerHeight, y = scrollY;
    nav.classList.toggle("solid", y > 40);
    if (hero) hero.style.setProperty("--hp", Math.min(1, y / vh).toFixed(3));
    var best = 0, bd = 1e9;
    chapters.forEach(function (c, i) {
      var r = c.getBoundingClientRect(), mid = r.top + r.height / 2 - vh / 2, d = Math.abs(mid);
      if (d < bd) { bd = d; best = i; }
      c.classList.toggle("on", r.top < vh * .7 && r.bottom > vh * .3);
    });
    setGod(best);
    if (story) { var sr = story.getBoundingClientRect(); story.classList.toggle("live", sr.top < vh * .35 && sr.bottom > vh * .6); }
    if (finale) { var f = finale.getBoundingClientRect(); finale.style.setProperty("--fp", Math.min(1, Math.max(0, 1 - f.top / vh)).toFixed(3)); }
  }
  addEventListener("scroll", function () { if (!raf) { raf = true; requestAnimationFrame(upd); } }, { passive: true });
  addEventListener("resize", upd); upd();

  // reveals
  var io = new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } }); }, { threshold: .15 });
  document.querySelectorAll(".rv").forEach(function (el) { io.observe(el); });

  // gold dust drifting through the hero light
  var cv = $("dust");
  if (cv && !reduce) {
    var cx = cv.getContext("2d"), W, H, dpr = Math.min(1.25, devicePixelRatio || 1), P = [], vis = true;
    var spr = document.createElement("canvas"); spr.width = spr.height = 32; (function (g) { var r = g.createRadialGradient(16, 16, 0, 16, 16, 16); r.addColorStop(0, "rgba(240,215,160,1)"); r.addColorStop(1, "rgba(240,215,160,0)"); g.fillStyle = r; g.fillRect(0, 0, 32, 32); })(spr.getContext("2d"));
    var size = function () { W = cv.width = cv.offsetWidth * dpr; H = cv.height = cv.offsetHeight * dpr; };
    size(); addEventListener("resize", size);
    for (var i = 0; i < 70; i++) P.push({ x: Math.random(), y: Math.random(), r: .4 + Math.random() * 1.6, s: .00008 + Math.random() * .00025, w: Math.random() * 6.28, a: .15 + Math.random() * .5 });
    new IntersectionObserver(function (es) { vis = es[0].isIntersecting; }).observe(cv);
    (function loop(t) {
      requestAnimationFrame(loop); if (!vis) return;
      cx.clearRect(0, 0, W, H);
      P.forEach(function (q) {
        q.y -= q.s; q.w += .004; if (q.y < -.02) { q.y = 1.02; q.x = Math.random(); }
        var x = (q.x + Math.sin(q.w) * .01) * W, y = q.y * H, tw = .6 + .4 * Math.sin(t * .001 + q.w * 3);
        var rr = q.r * 8 * dpr; cx.globalAlpha = q.a * tw; cx.drawImage(spr, x - rr / 2, y - rr / 2, rr, rr);
      });
    })(0);
  }

  // QR demo
  var qr = $("qrCv");
  if (qr && window.qrcode) {
    var A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567", frames = [], N = 24;
    for (var f = 0; f < N; f++) { var s = "OLY1/" + (f + 1) + "/" + N + "/9F3A61C2/"; for (var k = 0; k < 300; k++) s += A[(f * 131 + k * 17 + (k * k) % 29) % 32]; frames.push(s); }
    var fi = 0, qx = qr.getContext("2d"), vq = true;
    new IntersectionObserver(function (es) { vq = es[0].isIntersecting; }).observe(qr);
    var draw = function () {
      if (!vq) return;
      var q = qrcode(0, "L"); q.addData(frames[fi], "Alphanumeric"); q.make();
      var n = q.getModuleCount(), cell = Math.floor(qr.width / (n + 6)), off = Math.floor((qr.width - cell * n) / 2);
      qx.fillStyle = "#ece6da"; qx.fillRect(0, 0, qr.width, qr.height); qx.fillStyle = "#0a0a0a";
      for (var r = 0; r < n; r++) for (var c = 0; c < n; c++) if (q.isDark(r, c)) qx.fillRect(off + c * cell, off + r * cell, cell, cell);
      $("qrFrame").textContent = "frame " + (fi + 1) + " / " + N + " · one approval";
      fi = (fi + 1) % N;
    };
    draw(); if (!reduce) setInterval(draw, 170);
  }

  // pricing
  var bill = $("bill"), yearly = false;
  if (bill) bill.addEventListener("click", function (e) {
    var b = e.target.closest("button"); if (!b) return;
    bill.querySelectorAll("button").forEach(function (x) { x.classList.toggle("on", x === b); }); yearly = b.dataset.b === "y";
    document.querySelectorAll(".price[data-m]").forEach(function (pr) {
      var sp = pr.querySelector("span"); pr.firstChild.nodeValue = pr.getAttribute(yearly ? "data-y" : "data-m");
      if (sp) sp.textContent = sp.getAttribute(yearly ? "data-y" : "data-m");
    });
    document.querySelectorAll('a[href^="/subscribe/"]').forEach(function (a) { a.href = a.href.replace(/&yearly=1/, "") + (yearly ? "&yearly=1" : ""); });
  });

  // ---- shared with lux.js / sub.js: keep both copies identical ----
  // the token's CA (and where to buy it), from the server only, once it is live
  fetch("/api/token", { cache: "no-cache" }).then(function (r) { return r.ok ? r.json() : null; }).then(function (t) {
    if (!t || !t.live || !/^0x[0-9a-fA-F]{40}$/.test(t.ca || "")) return;
    var short = t.ca.slice(0, 6) + "…" + t.ca.slice(-4);
    document.querySelectorAll("[data-ca-text]").forEach(function (el) { el.textContent = "CA " + (el.closest(".ca") ? short : t.ca); });
    document.querySelectorAll("[data-ca]").forEach(function (el) {
      el.classList.add("live"); el.title = (t.symbol ? "$" + t.symbol + " " : "") + t.ca + " · click to copy";
      el.onclick = function () { if (navigator.clipboard) navigator.clipboard.writeText(t.ca); var sp = el.querySelector("[data-ca-text]"); sp.textContent = "Copied"; setTimeout(function () { sp.textContent = "CA " + short; }, 1300); };
    });
    if (/^https:\/\/[^\s"<>]+$/.test(t.buy || "")) {
      var mk = function (cls, text) { var a = document.createElement("a"); a.className = cls; a.href = t.buy; a.target = "_blank"; a.rel = "noopener"; a.textContent = text; return a; };
      document.querySelectorAll(".nav [data-ca]").forEach(function (el) { el.insertAdjacentElement("afterend", mk("ca-buy", "Buy")); });
      var dr = document.getElementById("drawer"); if (dr) dr.appendChild(mk("", "Buy" + (t.symbol ? " $" + t.symbol : "")));
    }
    var b = document.querySelector('[data-proof="token"]'); if (b) { b.textContent = "Live"; b.className = "live"; }
  }).catch(function () {});

  // Oracle support chat (companion API: start, send, human, poll). The conversation is kept in this browser
  // (localStorage 'olympus-oracle') and is the same on every page.
  var hb = $("helpBtn"), hp = $("help"), msgs = $("helpMsgs"), form = $("helpForm"), input = $("helpIn"), human = $("helpHuman");
  if (!hb || !hp || !msgs || !form || !input) return;
  var KEY = "olympus-oracle", conv = null, polling = null, busy = false, opened = false, resting = "The Oracle is resting. Try again in a minute.";
  var greeting = msgs.innerHTML;
  try { conv = JSON.parse(localStorage.getItem(KEY) || "null"); } catch (e) {}
  var keep = function () { try { localStorage.setItem(KEY, JSON.stringify(conv)); } catch (e) {} };
  // status line under the title, the optional email step and the "new chat" button are added here, so every page gets them
  var head = hp.querySelector("header b"), st = document.createElement("small");
  st.className = "help-st"; st.id = "helpSt";
  if (head) { var hw = document.createElement("div"); head.parentNode.insertBefore(hw, head); hw.appendChild(head); hw.appendChild(st); }
  var mail = document.createElement("div"); mail.className = "help-mail"; mail.id = "helpMail"; mail.hidden = true;
  mail.innerHTML = '<input id="helpEmail" type="email" maxlength="254" placeholder="Email for the reply (optional)" autocomplete="email"><button type="button" id="helpGo">Connect</button>';
  var fresh = document.createElement("button"); fresh.type = "button"; fresh.className = "help-human"; fresh.id = "helpNew"; fresh.textContent = "Start a new chat"; fresh.hidden = true;
  if (human) { human.insertAdjacentElement("afterend", mail); mail.insertAdjacentElement("afterend", fresh); } else { form.insertAdjacentElement("beforebegin", mail); form.insertAdjacentElement("beforebegin", fresh); }
  var STATUS = { ai: "The Oracle · a person can join", human: "With the team", closed: "Closed · start a new chat" };
  var setStatus = function (s) {
    st.textContent = STATUS[s] || STATUS.ai;
    if (human) human.hidden = !!s && s !== "ai";
    fresh.hidden = s !== "closed";
    if (s !== "ai") mail.hidden = true;
  };
  setStatus(conv && conv.status);

  var api = function (path, b) {
    return fetch("/api/support/" + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b || {}) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) throw new Error(j.error || "offline"); return j; }); });
  };
  var say = function (cls, t) { var d = document.createElement("div"); d.className = "m " + cls; d.textContent = t; msgs.appendChild(d); msgs.scrollTop = 1e9; return d; };
  var forget = function () { conv = null; clearInterval(polling); try { localStorage.removeItem(KEY); } catch (e) {} setStatus(null); };
  var render = function (v) {
    if (!v || !v.messages) return;
    msgs.innerHTML = "";
    v.messages.forEach(function (m) {
      var d = say(m.from === "user" ? "me" : m.from === "system" ? "sys" : m.from === "team" ? "bot team" : "bot", m.text);
      if (m.from === "team") { var s = document.createElement("small"); s.textContent = "Olympus team"; d.insertBefore(s, d.firstChild); }
    });
    if (conv) { conv.status = v.status; keep(); }
    setStatus(v.status);
    clearInterval(polling);
    if (v.status === "human") polling = setInterval(function () { if (hp.classList.contains("open") && conv) api("poll", conv).then(render).catch(function () {}); }, 8000);
  };
  // a closed conversation can't be continued: the next message starts a new one
  var ensure = function () {
    if (conv && conv.id && conv.status !== "closed") return Promise.resolve(conv);
    return api("start").then(function (j) { conv = { id: j.id, token: j.token, status: j.status || "ai" }; keep(); return conv; });
  };
  var startOver = function () { forget(); opened = true; msgs.innerHTML = greeting; input.focus(); };
  hb.onclick = function () {
    hp.classList.toggle("open");
    if (!hp.classList.contains("open")) return;
    input.focus();
    if (!opened && conv) { opened = true; api("poll", { id: conv.id, token: conv.token }).then(render).catch(forget); }
  };
  if ($("helpX")) $("helpX").onclick = function () { hp.classList.remove("open"); };
  form.onsubmit = function (e) {
    e.preventDefault(); var v = input.value.trim(); if (!v || busy) return; input.value = "";
    if (conv && conv.status === "closed") { forget(); msgs.innerHTML = greeting; }
    say("me", v);
    var w = say("bot typing", ""); busy = true;
    ensure().then(function (c) { return api("send", { id: c.id, token: c.token, text: v }); })
      .then(render)
      .catch(function (err) { if (/not found/.test(err.message)) forget(); w.className = "m bot"; w.textContent = /offline|fetch|JSON/i.test(err.message) ? resting : err.message; })
      .then(function () { busy = false; });
  };
  if (human) human.onclick = function () { mail.hidden = false; $("helpEmail").focus(); };
  $("helpGo").onclick = function () {
    var em = $("helpEmail").value.trim(), go = $("helpGo");
    if (em && !/^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i.test(em)) { $("helpEmail").setCustomValidity("That doesn't look like an email address"); $("helpEmail").reportValidity(); return; }
    $("helpEmail").setCustomValidity(""); go.disabled = true;
    ensure().then(function (c) { var b = { id: c.id, token: c.token }; if (em) b.email = em; return api("human", b); })
      .then(render).catch(function () { say("sys", resting); })
      .then(function () { go.disabled = false; });
  };
  $("helpEmail").addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); $("helpGo").click(); } });
  fresh.onclick = startOver;
  // other scripts on the page can open the Oracle (e.g. "ask the Oracle" links)
  document.addEventListener("click", function (e) { var a = e.target.closest("[data-oracle]"); if (!a) return; e.preventDefault(); if (!hp.classList.contains("open")) hb.click(); });
  // ---- end of the shared part ----
})();
