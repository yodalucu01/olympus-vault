// Olympus Vault · a guided ascent, built the way Getty's "Persepolis Reimagined" works:
// one beat per scroll step, the camera eases between beats, scenes cross-fade,
// chapters get a medallion, a dot index and a map.
(() => {
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const beats = $$(".beat"), scenes = Object.fromEntries($$(".scene").map((s) => [s.id.slice(2), s]));
  const coinEl = document.querySelector(".god.coin");
  if (coinEl && ((/Safari\//.test(navigator.userAgent) && !/Chrome|Chromium|Edg\//.test(navigator.userAgent)) || matchMedia("(prefers-reduced-motion: reduce)").matches)) coinEl.classList.add("still");
  const gods = $$(".god"), tablet = $("#tablet"), mist = $(".mist"), cue = $("#cue"), cueText = $("#cueText");
  const ENTER = beats.findIndex((b) => b.classList.contains("title"));
  const chapters = beats.map((b, i) => [b, i]).filter(([b]) => b.dataset.chapter).map(([b, i]) => ({ i, name: $("h2", b).textContent, num: $(".medal span", b).textContent }));
  let cur = -1, locked = false, entered = false, qrSpot = false;
  const order = {}; beats.forEach((b, i) => { if (!(b.dataset.scene in order)) order[b.dataset.scene] = i; });

  // ---- sound: wind and a low drone, made in the browser (no audio files), off until asked for
  const sound = (() => {
    let ctx, master, wind, windF, drone, on = false;
    const MOOD = { night: [.5, .25], gold: [.35, .35], summit: [.55, .3], temple: [.12, .5], hall: [.15, .55], storm: [.8, .25], proof: [.3, .4], sunset: [.25, .45] };
    const noise = (secs) => { const b = ctx.createBuffer(1, ctx.sampleRate * secs, ctx.sampleRate), d = b.getChannelData(0); let last = 0; for (let i = 0; i < d.length; i++) { last = (last + .02 * (Math.random() * 2 - 1)) / 1.02; d[i] = last * 3.5; } return b; };
    function build() {
      ctx = new (window.AudioContext || window.webkitAudioContext)(); master = ctx.createGain(); master.gain.value = 0; master.connect(ctx.destination);
      const src = ctx.createBufferSource(); src.buffer = noise(6); src.loop = true; windF = ctx.createBiquadFilter(); windF.type = "bandpass"; windF.frequency.value = 500; windF.Q.value = .7;
      wind = ctx.createGain(); wind.gain.value = .4; src.connect(windF).connect(wind).connect(master); src.start();
      const lfo = ctx.createOscillator(), lg = ctx.createGain(); lfo.frequency.value = .07; lg.gain.value = 260; lfo.connect(lg).connect(windF.frequency); lfo.start();
      drone = ctx.createGain(); drone.gain.value = .3; const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 700; drone.connect(lp).connect(master);
      [110, 164.81, 220.5].forEach((f, k) => { const o = ctx.createOscillator(), g = ctx.createGain(); o.type = k ? "sine" : "triangle"; o.frequency.value = f; g.gain.value = [.05, .035, .018][k]; const t = ctx.createOscillator(), tg = ctx.createGain(); t.frequency.value = .11 + k * .05; tg.gain.value = g.gain.value * .6; t.connect(tg).connect(g.gain); o.connect(g).connect(drone); o.start(); t.start(); });
    }
    return {
      toggle() { if (!ctx) build(); on = !on; ctx.resume(); master.gain.cancelScheduledValues(ctx.currentTime); master.gain.setTargetAtTime(on ? .55 : 0, ctx.currentTime, on ? .8 : .3); return on; },
      mood(sc) { if (!ctx) return; const [w, d] = MOOD[sc] || [.3, .3]; wind.gain.setTargetAtTime(w, ctx.currentTime, 1.2); drone.gain.setTargetAtTime(d, ctx.currentTime, 1.5); },
      thunder() { if (!ctx || !on) return; const s = ctx.createBufferSource(); s.buffer = noise(3); const f = ctx.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = 160; const g = ctx.createGain(); const t = ctx.currentTime + .25; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.9, t + .08); g.gain.exponentialRampToValueAtTime(.001, t + 2.6); s.connect(f).connect(g).connect(master); s.start(t); },
    };
  })();
  const sb = $("#soundBtn"); sb.onclick = () => { const on = sound.toggle(); sb.classList.toggle("on", on); sb.setAttribute("aria-pressed", on); sb.setAttribute("aria-label", on ? "Turn sound off" : "Turn sound on"); if (cur >= 0) sound.mood(beats[cur].dataset.scene); };

  // ---- chapter index: right-hand dots, menu list, map pins
  const dots = $("#dots");
  chapters.forEach((c) => {
    const b = document.createElement("button"); b.innerHTML = `<span>${c.num} · ${c.name}</span>`; b.setAttribute("aria-label", c.name); b.onclick = () => go(c.i); dots.append(b);
    const a = document.createElement("a"); a.href = "#"; a.innerHTML = `${c.name}<small>${c.num}</small>`; a.onclick = (e) => { e.preventDefault(); close(); go(c.i); }; $("#menuChapters").append(a);
  });
  const pinsAt = [[110, 338], [270, 276], [420, 212], [610, 214], [700, 150], [540, 52]];
  const svg = $("#mapSvg"), NS = "http://www.w3.org/2000/svg";
  chapters.forEach((c, k) => {
    const [x, y] = pinsAt[k] || [100 + k * 150, 300]; const g = document.createElementNS(NS, "g"); g.setAttribute("class", "pin");
    g.innerHTML = `<line x1="${x}" y1="${y + 18}" x2="${x}" y2="${y + 44}" stroke="rgba(226,195,138,.5)"/><circle cx="${x}" cy="${y}" r="17"/><text class="n" x="${x}" y="${y + 5}">${c.num}</text><text class="lab" x="${x}" y="${y + 62}">${c.name}</text>`;
    g.onclick = () => { close(); go(c.i); }; svg.append(g);
  });
  chapters.forEach((c) => { const li = document.createElement("li"), bt = document.createElement("button"); bt.innerHTML = `<b>${c.num}</b>${c.name}`; bt.onclick = () => { close(); go(c.i); }; li.append(bt); $("#mapList").append(li); });
  { const r = document.createElementNS(NS, "path"); r.setAttribute("class", "route"); r.setAttribute("d", "M" + chapters.map((c, k) => (pinsAt[k] || [0, 0]).join(" ")).join(" L")); svg.insertBefore(r, svg.querySelector(".pin")); }

  // ---- one beat
  function show(i) {
    const b = beats[i]; if (!b) return;
    beats.forEach((x, k) => x.classList.toggle("on", k === i));
    const sc = b.dataset.scene; Object.entries(scenes).forEach(([k, el]) => { el.classList.toggle("on", k === sc); el.classList.toggle("past", k !== sc && order[k] < order[sc]); });
    sound.mood(sc);
    const [s, x, y] = (b.dataset.cam || "1,0,0").split(",").map(Number);
    const cam = $(".cam", scenes[sc]); cam.style.setProperty("--s", s); cam.style.setProperty("--x", x + "%"); cam.style.setProperty("--y", y + "%");
    mist.style.setProperty("--mist", b.dataset.mist || 0);
    gods.forEach((g) => {
      const on = g.dataset.god === b.dataset.god; g.classList.toggle("on", on);
      const v = g.tagName === "DIV" && g.querySelector("video"); if (!v) return;
      if (on && !g.classList.contains("still")) { if (v.preload === "none") v.preload = "auto"; const p = v.play(); if (p) p.catch(() => g.classList.add("still")); } else v.pause();
    });
    tablet.classList.toggle("on", !!b.dataset.tablet);
    document.body.classList.toggle("qr-on", !!b.dataset.tablet && qrSpot);
    // the chapter a beat belongs to is the last chapter card at or before it
    let ch = -1; chapters.forEach((c, k) => { if (c.i <= i) ch = k; });
    $$("button", dots).forEach((d, k) => d.classList.toggle("on", k === ch));
    const last = i === beats.length - 1;
    cue.classList.toggle("hide", i === ENTER || last);
    cueText.textContent = i > ENTER ? "Scroll to explore" : "Scroll to continue";
    if (b.dataset.chapter) history.replaceState(null, "", "#" + chapters.find((c) => c.i === i).name.toLowerCase().replace(/\s+/g, "-"));
    cur = i;
  }
  let go = function (i) {
    i = Math.max(0, Math.min(beats.length - 1, i));
    if (i > ENTER && !entered) { entered = true; document.body.classList.add("entered"); }
    if (i === cur) return; show(i);
    locked = true; setTimeout(() => (locked = false), reduce ? 200 : 1300);
  };
  const step = (d) => {
    if (locked || document.querySelector(".overlay.open")) return;
    if (d > 0 && cur === ENTER && !entered) return go(cur + 1); // scrolling past the title also enters
    go(cur + d);
  };

  const flow = matchMedia("(max-width:820px)");
  if (flow.matches) {
    entered = true; document.body.classList.add("entered", "flow");
    const io = new IntersectionObserver((es) => { es.forEach((e) => { if (e.isIntersecting) { const i = beats.indexOf(e.target); if (i !== cur) show(i); } }); }, { rootMargin: "-45% 0px -45% 0px" });
    beats.forEach((b) => io.observe(b));
    go = (i) => { const b = beats[Math.max(0, Math.min(beats.length - 1, i))]; if (b) b.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" }); };
  }
  // ---- input: wheel, keys, touch
  const busy = (t) => !!(t && t.closest && t.closest(".help, input, textarea"));
  let acc = 0, accT = 0;
  addEventListener("wheel", (e) => {
    if (flow.matches || document.querySelector(".overlay.open") || busy(e.target)) return;
    e.preventDefault(); const now = performance.now(); if (now - accT > 220) acc = 0; accT = now; acc += e.deltaY;
    if (Math.abs(acc) > 40) { step(Math.sign(acc)); acc = 0; }
  }, { passive: false });
  addEventListener("keydown", (e) => {
    if (e.key === "Escape") return close();
    if (flow.matches || document.querySelector(".overlay.open") || busy(e.target) || busy(document.activeElement)) return;
    if (["ArrowDown", "PageDown", " ", "ArrowRight"].includes(e.key)) { e.preventDefault(); step(1); }
    if (["ArrowUp", "PageUp", "ArrowLeft"].includes(e.key)) { e.preventDefault(); step(-1); }
    if (e.key === "Enter" && cur === ENTER) go(cur + 1);
  });
  let ty = null;
  addEventListener("touchstart", (e) => { ty = busy(e.target) || document.querySelector(".overlay.open") ? null : e.touches[0].clientY; }, { passive: true });
  addEventListener("touchend", (e) => { if (ty === null || flow.matches) return; const d = ty - e.changedTouches[0].clientY; if (Math.abs(d) > 40) step(Math.sign(d)); ty = null; }, { passive: true });
  $("#enterBtn").onclick = () => go(ENTER + 1);
  $("#logo").onclick = (e) => { e.preventDefault(); go(0); };

  // ---- depth: the photograph leans a little away from the pointer
  if (!reduce && matchMedia("(pointer:fine)").matches) addEventListener("pointermove", (e) => {
    const x = e.clientX / innerWidth - .5, y = e.clientY / innerHeight - .5;
    $$(".par").forEach((p) => { p.style.setProperty("--mx", (-x * 1.6).toFixed(3) + "%"); p.style.setProperty("--my", (-y * 1.2).toFixed(3) + "%"); });
    $("#stage").style.transform = `translate3d(${x * 6}px,${y * 5}px,0)`;
  });

  // ---- the temple tablet: four numbered spots switch the app screen
  const shots = $$("#tablet .win img"), spots = $$(".spot"), spotText = $("#spotText");
  const words = ["Create the vault on the offline computer: seed, keys and genesis certificate.", "Every transfer is decoded into plain words, then leaves as an animated QR.", "Each AI agent gets a daily cap, a total cap and an expiry, enforced by the contract.", "The contract on Robinhood Chain verifies every proof and refuses any replay."];
  spots.forEach((sp) => sp.onclick = () => { const k = +sp.dataset.i; spots.forEach((x) => x.classList.toggle("on", x === sp)); shots.forEach((im, j) => im.classList.toggle("on", j === k)); spotText.textContent = words[k]; qrSpot = k === 1; document.body.classList.toggle("qr-on", qrSpot); });

  // ---- the animated QR an approval leaves as (same frames as the app: OLY1/n/24/...)
  const qr = $("#qrCv");
  if (qr && window.qrcode) {
    const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567", N = 24, frames = [];
    for (let f = 0; f < N; f++) { let t = "OLY1/" + (f + 1) + "/" + N + "/9F3A61C2/"; for (let k = 0; k < 300; k++) t += A[(f * 131 + k * 17 + (k * k) % 29) % 32]; frames.push(t); }
    const qx = qr.getContext("2d"); let fi = 0;
    const draw = () => {
      if (!document.body.classList.contains("qr-on")) return;
      const q = qrcode(0, "L"); q.addData(frames[fi], "Alphanumeric"); q.make();
      const n = q.getModuleCount(), cell = Math.floor(qr.width / (n + 6)), off = Math.floor((qr.width - cell * n) / 2);
      qx.fillStyle = "#fbf4e6"; qx.fillRect(0, 0, qr.width, qr.height); qx.fillStyle = "#2b2219";
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) qx.fillRect(off + c * cell, off + r * cell, cell, cell);
      $("#qrFrame").textContent = "frame " + (fi + 1) + " / " + N + " · one approval";
      fi = (fi + 1) % N;
    };
    setInterval(draw, reduce ? 1200 : 170);
  }

  // ---- plans: monthly or yearly (prices fixed in OlympusPlans); the subscribe links follow
  const bill = $("#bill");
  if (bill) bill.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return; const y = b.dataset.b === "y";
    bill.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
    $$(".price[data-m]").forEach((p) => { const sm = p.querySelector("small"); p.firstChild.nodeValue = p.getAttribute(y ? "data-y" : "data-m"); if (sm) sm.textContent = sm.getAttribute(y ? "data-y" : "data-m"); });
    $$('#info a[href^="/subscribe/?plan="]').forEach((a) => { a.href = a.getAttribute("href").replace(/&yearly=1/, "") + (y ? "&yearly=1" : ""); });
  });

  // ---- overlays
  const open = (id) => { if (id === "map") { let ch = -1; chapters.forEach((c, k) => { if (c.i <= cur) ch = k; }); $$("#mapSvg .pin").forEach((p, k) => p.classList.toggle("here", k === ch)); document.querySelectorAll("#mapList li").forEach((p, k) => p.classList.toggle("here", k === ch)); } $$(".overlay").forEach((o) => o.classList.toggle("open", o.id === id)); };
  function close() { $$(".overlay").forEach((o) => o.classList.remove("open")); }
  $$("[data-open]").forEach((b) => b.addEventListener("click", (e) => { e.preventDefault(); open(b.dataset.open); const to = b.dataset.to && document.getElementById(b.dataset.to); if (to) setTimeout(() => to.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" }), 450); }));
  $$("[data-go-dl]").forEach((a) => (a.onclick = (e) => { e.preventDefault(); close(); go(beats.length - 1); }));
  document.addEventListener("click", (e) => { if (e.target.closest("[data-oracle]") && document.querySelector(".overlay.open")) close(); }, true);
  { const hb = $("#helpBtn"), hp = $("#help"); if (hb && hp) new MutationObserver(() => hb.classList.toggle("on", hp.classList.contains("open"))).observe(hp, { attributes: true, attributeFilter: ["class"] }); }
  $$("[data-close]").forEach((b) => (b.onclick = close));
  $$(".overlay").forEach((o) => o.addEventListener("click", (e) => { if (e.target === o) close(); }));

  // ---- lightning while chapter IV is on screen
  const flash = $("#flash");
  (function strike() { if (scenes.storm.classList.contains("on") && !reduce) { flash.classList.remove("go"); void flash.offsetWidth; flash.classList.add("go"); sound.thunder(); } setTimeout(strike, 3500 + Math.random() * 4500); })();

  // ---- loader: the laurel counts up while every scene photo loads
  // phones get the 1600 px copies; only the opening photo loads before the page shows, the rest follow quietly
  const small = matchMedia("(max-width:820px)").matches;
  const pick = (u) => (small && /\/olympus\/(temple-in|peaks-gold|temple-out|mytikas|peaks-night)-au\.webp$/.test(u) ? u.replace("-au.webp", "-au-m.webp") : u);
  const setBg = (p) => { if (p.dataset.bg) { p.style.backgroundImage = "url(" + pick(p.dataset.bg) + ")"; p.removeAttribute("data-bg"); } };
  $$("#s-gold .ph").forEach(setBg);
  const later = () => { document.querySelectorAll("img[data-src]").forEach((im) => { im.src = im.dataset.src; im.removeAttribute("data-src"); }); $$(".ph[data-bg]").forEach(setBg); };
  const srcs = [...new Set($$("#s-gold .ph").map((p) => p.style.backgroundImage.slice(5, -2)).concat(["/assets/olympus/laurel-gold.png", "/assets/img/laurel.jpg"]))];
  const first = new Set(srcs);
  let done = 0, need = 0; const pct = $("#pct");
  const arc = $("#progArc"); const tick = () => { done++; const f = need ? done / need : 1; pct.textContent = Math.round(f * 100); arc.style.strokeDashoffset = 295.3 * (1 - f); if (done >= need) start(); };
  srcs.forEach((u) => { const crit = first.has(u); if (crit) need++; const im = new Image(); if (crit) im.onload = im.onerror = tick; im.src = u; });
  if (!need) setTimeout(start, 0);
  let started = false;
  function start() {
    if (started) return; started = true; document.body.classList.add("loaded");
    (window.requestIdleCallback || ((f) => setTimeout(f, 400)))(later, { timeout: 1500 });
    const hash = location.hash.slice(1), c = chapters.find((c) => c.name.toLowerCase().replace(/\s+/g, "-") === hash);
    setTimeout(() => { if (c) { entered = true; document.body.classList.add("entered"); show(c.i); } else show(0); }, reduce ? 0 : 1100);
    // /#plans, /#about and /#evidence (links from the other pages) open the About sheet over the title
    if (!c && ["plans", "about", "evidence"].includes(hash)) {
      setTimeout(() => { show(ENTER); open("info"); const to = document.getElementById(hash === "evidence" ? "evidence" : ""); if (to) setTimeout(() => to.scrollIntoView({ block: "start" }), 500); }, reduce ? 0 : 1300);
      return;
    }
  }
  setTimeout(start, 2500);
})();
