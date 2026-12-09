/* Olympus Vault · motion pass */
(function () {
  "use strict";
  var reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  var fine = matchMedia("(pointer: fine)").matches;
  var body = document.body, root = document.documentElement;
  var lerp = function (a, b, t) { return a + (b - a) * t; };
  var qa = function (s, r) { return [].slice.call((r || document).querySelectorAll(s)); };

  /* 1 · split headings into words that rise out of a slit */
  var wi = 0;
  function splitNode(node) {
    [].slice.call(node.childNodes).forEach(function (n) {
      if (n.nodeType === 3) {
        var frag = document.createDocumentFragment();
        n.nodeValue.split(/(\s+)/).forEach(function (part) {
          if (!part) return;
          if (/^\s+$/.test(part)) { frag.appendChild(document.createTextNode(" ")); return; }
          var w = document.createElement("span"); w.className = "w";
          var s = document.createElement("span"); s.textContent = part; s.style.setProperty("--i", wi++);
          w.appendChild(s); frag.appendChild(w);
        });
        n.parentNode.replaceChild(frag, n);
      } else if (n.nodeType === 1 && n.tagName !== "BR") splitNode(n);
    });
  }
  var heads = qa(".hero h1, .manifesto .big, .chapter h2, .head h2, .split h2, .qrrow h3, .finale h2");
  heads.forEach(function (h) { wi = 0; h.classList.add("ws"); h.setAttribute("aria-label", h.textContent.replace(/\s+/g, " ").trim()); splitNode(h); });
  var fin = document.querySelector(".finale h2");
  if (fin) { // the closing word goes letter by letter
    var t = fin.textContent; fin.innerHTML = "";
    t.split("").forEach(function (ch, i) { var w = document.createElement("span"); w.className = "w"; var s = document.createElement("span"); s.textContent = ch; s.style.setProperty("--i", i * 2); w.appendChild(s); fin.appendChild(w); });
  }

  /* 2 · stagger + line-draw groups */
  qa(".facts, .grid4, .threats, .ledger, .plans, .steps").forEach(function (g) {
    g.classList.add("stg", "draw"); [].slice.call(g.children).forEach(function (c, i) { c.style.setProperty("--i", i); });
  });

  var once = new IntersectionObserver(function (es) {
    es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add(e.target.classList.contains("ws") ? "go" : "in"); once.unobserve(e.target); } });
  }, { threshold: .2, rootMargin: "0px 0px -8% 0px" });
  heads.forEach(function (h) { if (!h.closest(".hero") && !h.closest(".chapter")) once.observe(h); });
  qa(".stg, .eyebrow").forEach(function (g) { if (!g.closest(".hero") && !g.closest(".chapter")) once.observe(g); });
  // chapter headings re-rise every time their chapter comes into view
  // (tied to the chapter .on state that lux.js sets, so the heading shows whenever its chapter does)
  qa(".chapter h2").forEach(function (h) { var c = h.closest(".chapter"); var sync = function () { h.classList.toggle("go", c.classList.contains("on")); }; new MutationObserver(sync).observe(c, { attributes: true, attributeFilter: ["class"] }); sync(); });
  // hero heading waits for the veil
  var heroH = document.querySelector(".hero h1");
  var whenReady = function (fn) { if (body.classList.contains("ready")) return fn(); var mo = new MutationObserver(function () { if (body.classList.contains("ready")) { mo.disconnect(); fn(); } }); mo.observe(body, { attributes: true, attributeFilter: ["class"] }); };
  whenReady(function () { if (heroH) heroH.classList.add("go"); });

  /* 3 · facts count up */
  qa(".facts b").forEach(function (b) {
    var to = +b.textContent; if (isNaN(to)) return; b.textContent = "0";
    var io = new IntersectionObserver(function (es) {
      if (!es[0].isIntersecting) return; io.disconnect(); var t0 = performance.now();
      (function step(t) { var k = Math.min(1, (t - t0) / 1600), e = 1 - Math.pow(1 - k, 3); b.textContent = Math.round(to * e); if (k < 1) requestAnimationFrame(step); })(t0);
    }, { threshold: .6 }); io.observe(b);
  });

  /* 4 · progress line, cursor, scroll smoothing */
  var prog = document.createElement("i"); prog.className = "prog"; body.appendChild(prog);
  var cur, dot;
  if (fine && !reduce) {
    cur = document.createElement("i"); cur.className = "cur"; dot = document.createElement("i"); dot.className = "cur-dot";
    body.appendChild(cur); body.appendChild(dot);
  }
  var mx = innerWidth / 2, my = innerHeight / 2, cx = mx, cy = my, pmx = 0, pmy = 0, hasMouse = false;
  addEventListener("pointermove", function (e) {
    if (e.pointerType !== "mouse") return; mx = e.clientX; my = e.clientY;
    if (!hasMouse && cur) { hasMouse = true; cur.classList.add("on"); dot.classList.add("on"); }
  }, { passive: true });
  document.addEventListener("pointerleave", function () { if (cur) { cur.classList.remove("on"); dot.classList.remove("on"); hasMouse = false; } });
  document.addEventListener("pointerover", function (e) { if (cur) cur.classList.toggle("big", !!e.target.closest("a, button, .cell, input")); });

  // magnetic buttons + light that follows the hover in cards
  if (fine && !reduce) {
    qa(".btn").forEach(function (b) {
      b.addEventListener("pointermove", function (e) { var r = b.getBoundingClientRect(); b.style.setProperty("--bx", ((e.clientX - r.left) / r.width - .5) * 14 + "px"); b.style.setProperty("--by", ((e.clientY - r.top) / r.height - .5) * 10 + "px"); });
      b.addEventListener("pointerleave", function () { b.style.setProperty("--bx", "0px"); b.style.setProperty("--by", "0px"); });
    });
    qa(".cell, .plan").forEach(function (c) {
      c.addEventListener("pointermove", function (e) { var r = c.getBoundingClientRect(); c.style.setProperty("--hx", e.clientX - r.left + "px"); c.style.setProperty("--hy", e.clientY - r.top + "px"); });
    });
  }

  // inertial wheel scrolling (mouse wheel only; touch and keys stay native)
  var target = scrollY, sy = scrollY, smoothing = false;
  var maxY = function () { return root.scrollHeight - innerHeight; };
  if (fine && !reduce) {
    root.style.scrollBehavior = "auto";
    addEventListener("wheel", function (e) {
      if (e.ctrlKey || e.target.closest(".help, .drawer")) return;
      e.preventDefault();
      if (!smoothing) { target = sy = scrollY; }
      target = Math.max(0, Math.min(maxY(), target + e.deltaY * (e.deltaMode === 1 ? 36 : e.deltaMode === 2 ? innerHeight : 1)));
      smoothing = true;
    }, { passive: false });
    document.addEventListener("click", function (e) {
      var a = e.target.closest('a[href^="#"]'); if (!a) return; var id = a.getAttribute("href");
      var el = id === "#top" ? body : document.querySelector(id); if (!el) return;
      e.preventDefault(); if (!smoothing) sy = scrollY; target = Math.min(maxY(), el === body ? 0 : el.getBoundingClientRect().top + scrollY); smoothing = true;
      history.replaceState(null, "", id);
    });
  }

  /* 5 · the stage: god changes with a line of light, lightning, numeral and embers */
  var stage = document.querySelector(".stage"), gods = qa(".sg"), hero = document.getElementById("top");
  var heroGod = document.querySelector(".hero-god"), chapters = qa(".chapter");
  var reveal, zap, numeral, nums = [], burst = function () {};
  if (stage) {
    reveal = document.createElement("i"); reveal.className = "reveal"; stage.appendChild(reveal);
    zap = document.createElement("i"); zap.className = "zap"; stage.appendChild(zap);
    numeral = document.createElement("div"); numeral.className = "numeral"; numeral.setAttribute("aria-hidden", "true");
    ["I", "II", "III", "IV", "V", "VI"].forEach(function (n, i) { var s = document.createElement("span"); s.textContent = n; if (!i) s.className = "on"; numeral.appendChild(s); nums.push(s); });
    stage.insertBefore(numeral, stage.firstChild);
    var torch = document.createElement("div"); torch.className = "hero-torch"; if (hero) hero.appendChild(torch);
    if (!reduce) burst = embers(stage);
  }
  var restart = function (el) { el.classList.remove("go"); void el.offsetWidth; el.classList.add("go"); };
  var last = 0;
  // lux.js toggles .on; watch it and add the leaving state + effects
  gods.forEach(function (g, i) {
    new MutationObserver(function () {
      if (g.classList.contains("on") && i !== last) {
        var prev = gods[last], pn = nums[last]; last = i;
        prev.classList.add("was"); setTimeout(function () { prev.classList.remove("was"); }, 1500);
        if (pn) { pn.classList.remove("on"); pn.classList.add("was"); setTimeout(function () { pn.classList.remove("was"); }, 1600); }
        if (nums[i]) nums[i].classList.add("on");
        if (!reduce) { restart(reveal); restart(zap); burst(); }
      }
    }).observe(g, { attributes: true, attributeFilter: ["class"] });
  });

  function sprite() {
    var s = document.createElement("canvas"); s.width = s.height = 64; var g = s.getContext("2d"), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, "rgba(255,224,170,.9)"); r.addColorStop(.35, "rgba(227,170,90,.3)"); r.addColorStop(1, "rgba(227,170,90,0)"); g.fillStyle = r; g.fillRect(0, 0, 64, 64); return s;
  }
  function embers(host) {
    var cv = document.createElement("canvas"); cv.className = "embers"; host.appendChild(cv);
    var c = cv.getContext("2d"), W, H, dpr = Math.min(1.25, devicePixelRatio || 1), spr = sprite(), P = [], vis = false;
    var size = function () { W = cv.width = cv.offsetWidth * dpr; H = cv.height = cv.offsetHeight * dpr; }; size(); addEventListener("resize", size);
    var spawn = function (fast) {
      var x = innerWidth > 900 ? .44 + Math.random() * .5 : Math.random();
      return { x: x, y: fast ? .95 - Math.random() * .2 : 1.02, vy: fast ? .003 + Math.random() * .006 : .0006 + Math.random() * .0012, vx: (Math.random() - .5) * .0012, r: .6 + Math.random() * 1.8, life: 1, fade: fast ? .006 + Math.random() * .01 : .0015, w: Math.random() * 6.28 };
    };
    for (var i = 0; i < 40; i++) { var p = spawn(); p.y = Math.random(); P.push(p); }
    new IntersectionObserver(function (es) { vis = es[0].isIntersecting; }).observe(host.parentNode);
    (function loop() {
      requestAnimationFrame(loop); if (!vis) return; c.clearRect(0, 0, W, H); c.globalCompositeOperation = "lighter";
      for (var k = P.length - 1; k >= 0; k--) {
        var q = P[k]; q.y -= q.vy; q.x += q.vx + Math.sin(q.w += .03) * .0006; q.life -= q.fade;
        if (q.life <= 0 || q.y < -.05) { if (P.length > 40) { P.splice(k, 1); continue; } P[k] = spawn(); continue; }
        var rr = q.r * 10 * dpr; c.globalAlpha = q.life; c.drawImage(spr, q.x * W - rr / 2, q.y * H - rr / 2, rr, rr);
      }
    })();
    return function () { for (var i = 0; i < 70; i++) P.push(spawn(true)); };
  }

  /* 6 · one frame loop for everything that follows the cursor or the scroll */
  var hmx = 0, hmy = 0, VC = new WeakMap();
  var setv = function (el, k, v) { var m = VC.get(el); if (!m) VC.set(el, m = {}); if (m[k] !== v) { m[k] = v; el.style.setProperty(k, v); } };
  (function frame() {
    requestAnimationFrame(frame);
    if (smoothing) {
      sy = lerp(sy, target, .09);
      if (Math.abs(target - sy) < .5) { sy = target; smoothing = false; }
      scrollTo(0, sy);
    }
    var vh = innerHeight, y = scrollY;
    setv(prog, "--sp", (y / Math.max(1, maxY())).toFixed(3));
    cx = lerp(cx, mx, .18); cy = lerp(cy, my, .18);
    if (cur && hasMouse) { cur.style.transform = "translate(" + cx + "px," + cy + "px)"; dot.style.transform = "translate(" + mx + "px," + my + "px)"; }
    // depth parallax, normalised -1..1
    hmx = lerp(hmx, hasMouse ? mx / innerWidth * 2 - 1 : 0, .06); hmy = lerp(hmy, hasMouse ? my / vh * 2 - 1 : 0, .06);
    if (hero && y < vh) {
      setv(hero, "--mx", hmx.toFixed(3)); setv(hero, "--my", hmy.toFixed(3));
      setv(hero, "--tx", Math.round(cx) + "px"); setv(hero, "--ty", Math.round(cy) + "px");
      if (heroGod) torchOn(heroGod, hasMouse);
    }
    if (stage) {
      var sr0 = stage.parentNode.getBoundingClientRect(), stOn = sr0.top < vh && sr0.bottom > 0;
      if (stOn) { setv(stage, "--mx", hmx.toFixed(3)); setv(stage, "--my", hmy.toFixed(3)); }
      var ch = chapters[last];
      if (ch && stOn) { var r = ch.getBoundingClientRect(); setv(stage, "--cp", Math.max(-1, Math.min(1, (r.top + r.height / 2 - vh / 2) / vh)).toFixed(3)); }
      if (gods[last] && stOn) torchOn(gods[last], hasMouse);
    }
  })();
  function torchOn(fig, on) {
    var r = fig.getBoundingClientRect(), x = Math.round(cx - r.left), y = Math.round(cy - r.top);
    var near = on && cx > r.left - 150 && cx < r.right + 150 && cy > r.top - 150 && cy < r.bottom + 150;
    if (fig._near !== near) { fig._near = near; fig.classList.toggle("torch", near); }
    if (near && (fig._x !== x || fig._y !== y)) { fig._x = x; fig._y = y; fig.style.setProperty("--lx", x + "px"); fig.style.setProperty("--ly", y + "px"); }
  }

  // pre-decode every god once the hero is up, so a change of god never waits on a decode
  whenReady(function () { setTimeout(function () { gods.forEach(function (g, i) { var im = g.querySelector("img"); if (!im) return; im.loading = "eager"; setTimeout(function () { if (im.decode) im.decode().catch(function () {}); }, i * 250); }); }, 1200); }); // pre-decode

  /* ---------- pass 2 ---------- */

  // lightning at random moments, from a random spot, thunder-light on the sky
  if (hero && !reduce) {
    var strike = function () {
      if (scrollY < innerHeight && !document.hidden) {
        hero.style.setProperty("--bx2", (Math.random() * 40 - 20).toFixed(1) + "vw");
        hero.style.setProperty("--bf", Math.random() < .5 ? -1 : 1);
        hero.classList.remove("strike"); void hero.offsetWidth; hero.classList.add("strike");
        setTimeout(function () { hero.classList.remove("strike"); }, 1300);
      }
      setTimeout(strike, 5000 + Math.random() * 8000);
    };
    whenReady(function () { setTimeout(strike, 2600); });
  }

  // manifesto lights up word by word with the scroll
  var big = document.querySelector(".manifesto .big"), bigW = big ? qa(".w > span", big) : [];
  if (big && !reduce) big.classList.add("scrub");

  // band of gods: drifts on its own, scroll speed pushes it and leans it
  var band = document.querySelector(".band-row"), bandX = 0, vel = 0, lastY = scrollY;

  (function loop2() {
    requestAnimationFrame(loop2);
    var vh = innerHeight, y = scrollY, dv = y - lastY; lastY = y;
    vel = lerp(vel, Math.max(-60, Math.min(60, dv)), .12);
    if (bigW.length && !reduce) {
      var r = big.getBoundingClientRect(), p = (vh * .85 - r.top) / (r.height + vh * .45);
      bigW.forEach(function (s, i) { var k = Math.max(0, Math.min(1, p * bigW.length - i * .85)); s.style.setProperty("--lit", k.toFixed(3)); });
    }
    if (band && !reduce) {
      var br = band.getBoundingClientRect();
      if (br.bottom > -50 && br.top < vh + 50) {
        bandX -= .35 + Math.abs(vel) * .22; var half = band.scrollWidth / 2; if (-bandX > half) bandX += half;
        band.style.setProperty("--bx3", bandX.toFixed(1) + "px"); band.style.setProperty("--bsk", (-vel * .12).toFixed(2) + "deg");
      }
    }
  })();

  // leaving for another page: the curtain falls first
  var exit = document.createElement("div"); exit.className = "exit"; body.appendChild(exit);
  document.addEventListener("click", function (e) {
    var a = e.target.closest("a[href]"); if (!a || e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0 || a.target) return;
    var u = new URL(a.href, location.href);
    if (u.origin !== location.origin || (u.pathname === location.pathname && u.hash) || reduce) return;
    e.preventDefault(); exit.classList.add("go"); setTimeout(function () { location.href = u.href; }, 750);
  });
  addEventListener("pageshow", function () { exit.classList.remove("go"); });
})();
