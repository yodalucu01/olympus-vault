/* Gold motes, like the sparks around the laurel in the logo: slow, warm, rising, twinkling. */
(function () {
  var cv = document.getElementById("aurum"); if (!cv) return;
  var reduce = matchMedia("(prefers-reduced-motion: reduce)").matches, phone = matchMedia("(max-width: 820px)").matches;
  var g = cv.getContext("2d"), dpr = Math.min(devicePixelRatio || 1, 2), W, H, P = [], N = phone ? 55 : 120;
  function size() { W = innerWidth; H = innerHeight; cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + "px"; cv.style.height = H + "px"; g.setTransform(dpr, 0, 0, dpr, 0, 0); }
  function mote(fresh) { return { x: Math.random() * W, y: fresh ? H + 10 : Math.random() * H, r: 0.4 + Math.pow(Math.random(), 3) * 2.4, vy: 0.06 + Math.random() * 0.28, vx: (Math.random() - 0.5) * 0.12, ph: Math.random() * 6.28, sp: 0.6 + Math.random() * 1.6, big: Math.random() < 0.06 }; }
  // one soft sprite, drawn once
  var sp = document.createElement("canvas"); sp.width = sp.height = 64; var s = sp.getContext("2d"), gr = s.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, "rgba(255,246,214,1)"); gr.addColorStop(0.18, "rgba(250,214,140,.85)"); gr.addColorStop(0.45, "rgba(226,170,80,.22)"); gr.addColorStop(1, "rgba(200,140,60,0)");
  s.fillStyle = gr; s.fillRect(0, 0, 64, 64);
  size(); for (var i = 0; i < N; i++) P.push(mote(false));
  addEventListener("resize", size);
  var t0 = performance.now();
  function frame(now) {
    var t = (now - t0) / 1000; g.clearRect(0, 0, W, H);
    for (var i = 0; i < P.length; i++) {
      var p = P[i]; p.y -= p.vy; p.x += p.vx + Math.sin(t * 0.3 + p.ph) * 0.08;
      if (p.y < -20 || p.x < -20 || p.x > W + 20) P[i] = p = mote(true);
      var tw = 0.35 + 0.65 * Math.pow(0.5 + 0.5 * Math.sin(t * p.sp + p.ph), 2), d = p.r * (p.big ? 9 : 6);
      g.globalAlpha = tw * (p.big ? 0.75 : 0.6); g.drawImage(sp, p.x - d, p.y - d, d * 2, d * 2);
      if (p.big && tw > 0.85) { g.globalAlpha = (tw - 0.85) * 3; g.fillStyle = "#fff4d6"; g.fillRect(p.x - d * 1.4, p.y - 0.4, d * 2.8, 0.8); g.fillRect(p.x - 0.4, p.y - d * 1.4, 0.8, d * 2.8); }
    }
    if (!reduce) requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
