/* Olympus Vault · download links from /download/latest.json (home page and /download/).
   The release upload rewrites that file. A file is offered only when it says ready:true; until then the page keeps
   its "Release soon" state, so nothing points at a file that isn't there. */
(function () {
  "use strict";
  var each = function (sel, fn) { [].forEach.call(document.querySelectorAll(sel), fn); };
  var esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); };

  fetch("/download/latest.json", { cache: "no-cache" }).then(function (r) { return r.ok ? r.json() : null; }).then(function (L) {
    if (!L || !L.files || typeof L.files !== "object") return;
    var files = L.files, ver = String(L.version || "");
    var ready = function (k) { var f = files[k]; return !!(f && f.ready === true && typeof f.url === "string" && f.url); };
    var readyOs = function (os) { return Object.keys(files).filter(function (k) { return files[k].os === os && ready(k); }); };

    each("[data-ver]", function (e) { if (ver) e.textContent = "v" + ver; });
    each("[data-ver-plain]", function (e) { if (ver) e.textContent = ver; });
    each("[data-dl-name]", function (e) { var f = files[e.getAttribute("data-dl-name")]; if (f && f.name) e.textContent = f.name; });

    // a link straight to the file once it is ready (home page buttons)
    each("a[data-dl]", function (a) {
      var k = a.getAttribute("data-dl");
      if (k === "sums") { if (L.sumsReady && L.sums) a.href = L.sums; return; }
      if (ready(k)) { a.href = files[k].url; a.setAttribute("download", ""); }
    });
    // per-OS buttons on the home page: the first ready file of that OS
    each("[data-dl-os]", function (a) {
      var os = a.getAttribute("data-dl-os"), ks = readyOs(os), label = a.querySelector("[data-dl-state]");
      if (!ks.length) { if (label) label.textContent = "Release soon"; return; }
      a.href = files[ks[0]].url; a.setAttribute("download", "");
      if (label) label.textContent = "Download v" + ver + " →";
    });
    // the file lists on /download/: names, links and hashes from the release
    each("[data-dl-list]", function (ul) {
      var os = ul.getAttribute("data-dl-list");
      ul.innerHTML = Object.keys(files).filter(function (k) { return files[k].os === os; }).map(function (k) {
        var f = files[k], name = esc(f.name || k);
        var head = ready(k) ? '<a href="' + esc(f.url) + '" download>' + name + "</a>" : "<span>" + name + "</span>";
        var sha = ready(k) && /^[0-9a-f]{64}$/i.test(f.sha256 || "") ? '<small class="sha" title="SHA-256">sha256 ' + esc(f.sha256) + "</small>" : "";
        return "<li>" + head + sha + "</li>";
      }).join("");
    });
    each("[data-dl-status]", function (s) {
      var os = s.getAttribute("data-dl-status"), n = readyOs(os).length;
      s.textContent = n ? "Ready · v" + ver : "Release soon";
      s.classList.toggle("ready", !!n);
    });
    var any = Object.keys(files).some(ready);
    each("[data-rel-note]", function (e) {
      if (any) e.textContent = "Version " + ver + (L.released ? ", released " + L.released : "") + ". Check every file against SHA256SUMS before you open it.";
    });
    each("[data-sums-note]", function (e) { e.textContent = L.sumsReady ? "· one line per file" : "· published with the release"; });
    each("[data-shasum]", function (e) { var f = files.dmg; if (f && f.name) e.textContent = 'shasum -a 256 "' + f.name + '"'; });
    // signed builds don't need the first-launch steps; say so instead of hiding them
    each("[data-unsigned-note]", function (e) {
      var s = L.signed || {};
      if (s.mac && s.win) e.textContent = "This release is signed by Apple and Microsoft, so it should open without the steps below. They are kept here for older builds.";
      else if (s.mac || s.win) e.textContent = (s.mac ? "The macOS build is signed by Apple; Windows" : "The Windows build is signed by Microsoft; macOS") + " still asks once before the first launch. Check the SHA-256 above first.";
    });
    document.documentElement.setAttribute("data-release", any ? "ready" : "soon");
  }).catch(function () {});
})();
