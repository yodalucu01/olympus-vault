// Olympus Vault /download: the checksum and offline-check tabs, opened on the visitor's own system (or the platform in the URL hash).
// Links, names and hashes come from /assets/release.js (download/latest.json).
(function () {
  "use strict";
  var h = location.hash.slice(1), ua = navigator.userAgent;
  var mine = /^(mac|win|linux)$/.test(h) ? h : /Windows/.test(ua) ? "win" : /Mac OS X|Macintosh/.test(ua) ? "mac" : /Linux|X11/.test(ua) ? "linux" : "mac";
  function tabs(id, attr, prefix) {
    var el = document.getElementById(id); if (!el) return;
    var show = function (t) {
      [].forEach.call(el.querySelectorAll("button"), function (b) { b.classList.toggle("on", b.dataset.t === t); });
      [].forEach.call(document.querySelectorAll("[" + attr + "]"), function (p) { p.hidden = p.getAttribute(attr) !== t; });
    };
    el.addEventListener("click", function (e) { var b = e.target.closest("button"); if (b) show(b.dataset.t); });
    show(prefix + mine);
  }
  tabs("tabs", "data-pane", "");
  tabs("otabs", "data-opane", "o");
})();
