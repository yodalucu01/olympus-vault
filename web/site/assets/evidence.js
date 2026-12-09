/* Olympus Vault · on-chain evidence from /proof/evidence.json (home page and /proof/).
   Empty lists keep the "At launch" rows that are already in the page. Nothing here is hard-coded: every address,
   link and transaction comes from that file, which is filled only once the contracts are really deployed. */
(function () {
  "use strict";
  var each = function (sel, fn) { [].forEach.call(document.querySelectorAll(sel), fn); };
  var esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); };
  var isAddr = function (a) { return /^0x[0-9a-fA-F]{40}$/.test(a || ""); };
  var isTx = function (h) { return /^0x[0-9a-fA-F]{64}$/.test(h || ""); };
  var isUrl = function (u) { return /^https:\/\/[^\s"<>]+$/.test(u || ""); };
  var link = function (href, text) { return '<a href="' + esc(href) + '" target="_blank" rel="noopener">' + esc(text) + "</a>"; };
  var sourcify = function (chainId, a) { return "https://repo.sourcify.dev/" + Number(chainId) + "/" + a; };
  var short = function (h) { return h.slice(0, 10) + "…" + h.slice(-6); };
  var row = function (label, html, live, n) {
    return "<div><b>" + esc(label) + "</b><span>" + html + "</span><em class=\"" + (live ? "live" : "dim") + "\">" + (live ? "Live" + (n > 1 ? " · " + n : "") : "At launch") + "</em></div>";
  };

  fetch("/proof/evidence.json", { cache: "no-cache" }).then(function (r) { return r.ok ? r.json() : null; }).then(function (E) {
    if (!E || typeof E !== "object") return;
    var chains = Array.isArray(E.chains) ? E.chains.filter(function (c) { return c && c.name && Number(c.chainId) > 0; }) : [];
    var withAddr = function (key) { return chains.filter(function (c) { return isAddr(c[key]); }); };
    var vaults = withAddr("vault"), verifiers = withAddr("verifier"), plans = withAddr("plans");
    var nist = (Array.isArray(E.nist) ? E.nist : []).filter(function (t) { return t && isTx(t.tx); });
    var ag = E.agents && typeof E.agents === "object" ? E.agents : {};
    var runs = (Array.isArray(ag.runs) ? ag.runs : []).filter(function (t) { return t && isTx(t.tx); });
    var agEx = isUrl(ag.explorer) ? ag.explorer.replace(/\/+$/, "") : "https://explorer.mainnet.chain.robinhood.com";
    var exOf = function (c) { return isUrl(c.explorer) ? c.explorer.replace(/\/+$/, "") : null; };
    var MARK = { 4663: "robinhood", 1: "ethereum", 10: "optimism", 56: "bnbchain", 137: "polygon" }, TXT = { 42161: "ARB", 8453: "B" };
    var mark = function (c) { var m = MARK[Number(c.chainId)], t = TXT[Number(c.chainId)]; return m ? '<img class="bi" src="/assets/img/brand/' + m + '.svg" alt="" width="16" height="16">' : t ? '<i class="bi-t">' + t + "</i>" : ""; };
    var perChain = function (list, key, what) {
      return list.map(function (c) { var m = c.sourcify && c.sourcify[key], ok = m === "exact_match" || m === "match" || m === "perfect"; return mark(c) + link(sourcify(c.chainId, c[key]), c.name) + (exOf(c) ? " " + link(exOf(c) + "/address/" + c[key], "↗") : "") + (ok ? " <span class=\"pass\">Sourcify: " + (m === "match" ? "partial match" : "exact match") + "</span>" : " <span class=\"fail\">Sourcify: not verified yet</span>"); }).join(" · ") + " · " + what;
    };

    var rows = [];
    rows.push(isUrl(E.github)
      ? row("Contracts on GitHub", link(E.github, E.github.replace(/^https:\/\/github\.com\//, "")) + " · the contracts and their tests", true, 1)
      : row("Contracts on GitHub", "OlympusVault, OlympusMLDSA65 and OlympusPlans with their tests, in a public repository", false));
    rows.push(vaults.length
      ? row("Vault source, verified", perChain(vaults, "vault", "OlympusVault source"), true, vaults.length)
      : row("Vault source, verified", "A demo OlympusVault on each network, source verified on Sourcify (exact match)", false));
    rows.push(verifiers.length
      ? row("ML-DSA-65 verifier", '<code>' + esc(verifiers[0].verifier) + "</code> · " + perChain(verifiers, "verifier", "OlympusMLDSA65"), true, verifiers.length)
      : row("ML-DSA-65 verifier", "OlympusMLDSA65, one CREATE2 address on every network, source verified", false));
    rows.push(plans.length
      ? row("Plans contract", perChain(plans, "plans", "OlympusPlans: no owner, fixed USDG prices"), true, plans.length)
      : row("Plans contract", "OlympusPlans on Robinhood Chain: no owner, fixed USDG prices, fixed treasury", false));
    rows.push(nist.length
      ? row("NIST-mode transfer", nist.map(function (t) { return esc(t.what || "transaction") + " " + link(agEx + "/tx/" + t.tx, short(t.tx)); }).join("<br>"), true, nist.length)
      : row("NIST-mode transfer", "A demo vault binds its key in 7 checked parts, then sends a transfer whose ML-DSA-65 signature the contract verifies", false));
    if (runs.length) {
      var list = runs.map(function (t) {
        var s = esc(t.what || "transaction") + " " + link(agEx + "/tx/" + t.tx, short(t.tx));
        if (t.refusal) s += ' <span class="fail">refused · ' + esc(t.refusal) + "</span>";
        if (t.cast) s += "<pre>" + esc(t.cast) + "</pre>";
        return s;
      }).join("<br>");
      rows.push(row("An agent on an allowance", list + '<br><a href="/proof/agents.txt">All of it as plain text</a>', true, runs.length));
    } else rows.push(row("An agent on an allowance", "x402 invoices paid from a vault, then the contract's refusals (OverLimit, NotAgent), each with a <code>cast</code> command to replay it · <a href=\"/proof/agents.txt\">agents.txt</a>", false));
    each("[data-evidence]", function (el) { el.innerHTML = rows.join(""); });

    // claims that only become true on chain: "at launch" wording until the file lists them
    var counts = { chains: vaults.length, verifier: verifiers.length, plans: plans.length, nist: nist.length, agents: runs.length, github: isUrl(E.github) ? 1 : 0 };
    each("[data-ev-when]", function (el) {
      var n = counts[el.getAttribute("data-ev-when")] || 0, live = el.getAttribute("data-ev-live");
      if (n > 0 && live != null) { el.innerHTML = esc(live.replace(/\{n\}/g, String(n))); if (el.tagName === "EM") el.className = "live"; }
    });
  }).catch(function () {});
})();
