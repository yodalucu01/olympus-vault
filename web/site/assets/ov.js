/* Olympus Vault · site (v3, golden): nav, reveals, QR demo, pricing, token chip and the Oracle chat */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  var body = document.body;
  body.classList.add("ready");

  // nav: solid after the hero, mobile drawer
  var nav = $("nav"), burger = $("burger"), drawer = $("drawer");
  burger.onclick = function () { drawer.classList.toggle("open"); burger.classList.toggle("x"); };
  drawer.addEventListener("click", function (e) { if (e.target.tagName === "A") { drawer.classList.remove("open"); burger.classList.remove("x"); } });

  // headings rise word by word: each word is wrapped in a clipping span; words inside .g keep the gold
  document.querySelectorAll(".split").forEach(function (h) {
    var out = [], i = 0;
    var words = function (text, gold) { text.split(/(\s+)/).forEach(function (w) {
      if (!w) return; if (/^\s+$/.test(w)) { out.push(" "); return; }
      out.push('<span class="w"><span' + (gold ? ' class="g"' : "") + ' style="--i:' + (i++) + '">' + w.replace(/&/g, "&amp;").replace(/</g, "&lt;") + "</span></span>");
    }); };
    h.childNodes.forEach(function (n) {
      if (n.nodeType === 3) words(n.textContent, false);
      else if (n.nodeType === 1 && n.classList.contains("g")) words(n.textContent, true);
      else if (n.nodeType === 1 && n.tagName === "BR") out.push("<br>");
      else if (n.nodeType === 1) words(n.textContent, false);
    });
    h.setAttribute("aria-label", h.textContent.replace(/\s+/g, " ").trim());
    h.innerHTML = out.join("");
  });

  // reveals (sections, words, niches, the closing photo)
  var io = new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } }); }, { threshold: .14, rootMargin: "0px 0px -6% 0px" });
  document.querySelectorAll(".rv,.split,.final").forEach(function (el) { io.observe(el); });

  // numbers count up once
  var cio = new IntersectionObserver(function (es) { es.forEach(function (e) {
    if (!e.isIntersecting) return; cio.unobserve(e.target);
    var el = e.target, to = +el.getAttribute("data-count"), t0 = performance.now();
    if (reduce) return;
    var step = function (t) { var k = Math.min(1, (t - t0) / 1600); el.textContent = Math.round(to * (1 - Math.pow(1 - k, 3))); if (k < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  }); }, { threshold: .6 });
  document.querySelectorAll("[data-count]").forEach(function (el) { cio.observe(el); });

  // scroll: solid nav, sky + gods parallax, statues drifting inside their niches
  var sky = document.querySelector(".hero-sky .sky"), gods = document.querySelectorAll(".god img"), statues = document.querySelectorAll(".statue");
  var px = 0, py = 0, tick = false;
  var frameFn = function () {
    tick = false;
    nav.classList.toggle("solid", scrollY > 24);
    if (reduce) return;
    var y = scrollY, vh = innerHeight;
    if (y < vh * 1.4) {
      if (sky) sky.style.setProperty("--py", (y * .3).toFixed(1) + "px");
      gods.forEach(function (g, k) { g.style.setProperty("--gy", (y * (k ? .16 : .12) + py * 10).toFixed(1) + "px"); g.style.setProperty("--gx", (px * (k ? -18 : 18)).toFixed(1) + "px"); });
    }
    statues.forEach(function (st) {
      var r = st.parentNode.getBoundingClientRect(); if (r.bottom < -100 || r.top > vh + 100) return;
      var c = (r.top + r.height / 2 - vh / 2) / vh; st.style.setProperty("--sy", (c * 46).toFixed(1) + "px");
    });
  };
  var req = function () { if (!tick) { tick = true; requestAnimationFrame(frameFn); } };
  addEventListener("scroll", req, { passive: true }); addEventListener("resize", req); frameFn();

  // pointer: gods lean a little, the product frame tilts
  var win = $("frame");
  if (!reduce && matchMedia("(pointer:fine)").matches) addEventListener("pointermove", function (e) {
    px = e.clientX / innerWidth - .5; py = e.clientY / innerHeight - .5; req();
    if (win) { var r = win.getBoundingClientRect(); if (r.top < innerHeight && r.bottom > 0) win.style.transform = "perspective(2000px) rotateY(" + (px * -4) + "deg) rotateX(" + (py * 3) + "deg)"; }
  }, { passive: true });

  // gold dust drifting up through the sunlight (paused when the hero is off screen)
  var cv = $("dust");
  if (cv && !reduce) {
    var cx = cv.getContext("2d"), P = [], W = 0, H = 0, dpr = Math.min(2, devicePixelRatio || 1), on = true;
    var size = function () { W = cv.clientWidth; H = cv.clientHeight; cv.width = W * dpr; cv.height = H * dpr; cx.setTransform(dpr, 0, 0, dpr, 0, 0); };
    size(); addEventListener("resize", size);
    var n = Math.round(Math.min(70, W / 22));
    for (var q = 0; q < n; q++) P.push({ x: Math.random() * W, y: Math.random() * H, r: .6 + Math.random() * 1.8, v: .12 + Math.random() * .35, a: Math.random() * 6.28, s: .2 + Math.random() * .6 });
    new IntersectionObserver(function (es) { on = es[0].isIntersecting; if (on) requestAnimationFrame(loop); }).observe(cv);
    var loop = function () {
      if (!on) return;
      cx.clearRect(0, 0, W, H);
      P.forEach(function (p) {
        p.y -= p.v; p.a += .012; p.x += Math.sin(p.a) * p.s * .4;
        if (p.y < -10) { p.y = H + 10; p.x = Math.random() * W; }
        var dx = p.x / W - .5, dy = p.y / H - .5, glow = Math.max(.15, 1 - Math.sqrt(dx * dx + dy * dy) * 1.6);
        cx.globalAlpha = (.35 + .45 * Math.sin(p.a * 2) * .5 + .3) * glow;
        cx.fillStyle = "#fff3c9"; cx.beginPath(); cx.arc(p.x, p.y, p.r, 0, 6.283); cx.fill();
      });
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  // FAQ: one open at a time
  document.querySelectorAll(".faq details").forEach(function (d) { d.addEventListener("toggle", function () { if (d.open) document.querySelectorAll(".faq details").forEach(function (o) { if (o !== d) o.open = false; }); }); });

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
      qx.fillStyle = "#fffaf0"; qx.fillRect(0, 0, qr.width, qr.height); qx.fillStyle = "#23190c";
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
