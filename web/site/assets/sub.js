/* Olympus Vault · shared script for the sub-pages (try, holders, download, proof, subscribe, privacy, terms).
   The home page runs lux.js; these pages have no hero statue, story or pricing, so they run this smaller, null-safe
   version of its shared parts: veil, nav, drawer, reveals, the CA from /api/token and the Oracle chat. */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  var body = document.body;

  // veil: lifts once the page's statue (if any) is in, at most 2.5 s
  var veil = $("veil"), line = veil && veil.querySelector(".veil-line"), p = 0, done = false;
  function lift() { if (done) return; done = true; if (line) line.style.setProperty("--p", 1); setTimeout(function () { body.classList.add("ready"); }, reduce ? 0 : 250); }
  var tick = setInterval(function () { p = Math.min(.9, p + .12); if (line) line.style.setProperty("--p", p); }, 90);
  var img = document.querySelector(".subhero-god img");
  var ready = function () { clearInterval(tick); setTimeout(lift, reduce ? 0 : 350); };
  if (!img || img.complete) ready(); else { img.addEventListener("load", ready); img.addEventListener("error", ready); }
  setTimeout(lift, 2500);

  // nav + drawer
  var nav = $("nav"), burger = $("burger"), drawer = $("drawer");
  if (burger && drawer) {
    burger.onclick = function () { drawer.classList.toggle("open"); };
    drawer.addEventListener("click", function (e) { if (e.target.tagName === "A") drawer.classList.remove("open"); });
  }
  var hero = $("top"), raf = false;
  function upd() {
    raf = false; var y = scrollY;
    if (nav) nav.classList.toggle("solid", y > 40);
    if (hero) hero.style.setProperty("--hp", Math.min(1, y / innerHeight).toFixed(3));
  }
  addEventListener("scroll", function () { if (!raf) { raf = true; requestAnimationFrame(upd); } }, { passive: true });
  addEventListener("resize", upd); upd();

  // reveals
  if ("IntersectionObserver" in window) {
    var io = new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } }); }, { threshold: .12 });
    document.querySelectorAll(".rv").forEach(function (el) { io.observe(el); });
  } else document.querySelectorAll(".rv").forEach(function (el) { el.classList.add("in"); });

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
