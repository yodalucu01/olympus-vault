// Home page helpers (kept out of the HTML: the site's CSP allows only same-origin scripts).
(function () {
  var a = document.querySelector("[data-hero-dl]");
  if (a) {
    var u = navigator.userAgent, os = /Mac OS X|Macintosh/.test(u) && !/iPhone|iPad/.test(u) ? ["mac", "macOS"] : /Windows/.test(u) ? ["win", "Windows"] : /Linux/.test(u) && !/Android/.test(u) ? ["linux", "Linux"] : null;
    if (os) { a.href = "/download/#" + os[0]; a.querySelector("span").textContent = "Download for " + os[1]; }
  }
  var ms = document.getElementById("menuSound"), sb = document.getElementById("soundBtn");
  if (ms && sb) {
    var show = function () { ms.querySelector("small").textContent = sb.classList.contains("on") ? "on" : "off"; };
    ms.addEventListener("click", function (e) { e.preventDefault(); sb.click(); show(); });
    new MutationObserver(show).observe(sb, { attributes: true, attributeFilter: ["class"] });
  }
})();
