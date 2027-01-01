// Void Trader website script.
// 1. Keeps download links current between site builds: asks GitHub for the latest release and
//    points the APK and HTML links at it. If the request fails, the built links stay.
// 2. Draws the galaxy chart in the landing page hero from assets/chart.json (made by
//    tools/make_chart.js): every system in the game coloured by who owns it, the hyperspace lanes,
//    and one real trade route out of Sol with a ship flying it. Hovering a system names it.
(function () {
  "use strict";
  var REPO = "lionblaze55/void-trader";

  // ---------- 1. latest release ----------
  if (document.querySelector("[data-latest-apk], [data-latest-html]")) {
    fetch("https://api.github.com/repos/" + REPO + "/releases/latest", { headers: { Accept: "application/vnd.github+json" } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (rel) {
        if (!rel) return;
        var assets = rel.assets || [];
        var apk = assets.filter(function (a) { return /\.apk$/.test(a.name); })[0];
        var page = assets.filter(function (a) { return /\.html$/.test(a.name); })[0];
        if (apk) document.querySelectorAll("[data-latest-apk]").forEach(function (b) { b.href = apk.browser_download_url; });
        if (page) document.querySelectorAll("[data-latest-html]").forEach(function (b) { b.href = page.browser_download_url; });
        document.querySelectorAll("[data-latest-version]").forEach(function (v) { v.textContent = rel.tag_name.replace(/^v/, ""); });
      })
      .catch(function () {});
  }

  // ---------- 2. galaxy chart ----------
  var cv = document.getElementById("chart");
  if (!cv) return;
  var ctx = cv.getContext("2d");
  var still = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var data = null, pts = [], view = null, routeA = -1, routeB = -1, t0 = performance.now(), hover = -1, tag = null;

  fetch("assets/chart.json").then(function (r) { return r.json(); }).then(function (d) {
    data = d;
    d.sys.forEach(function (s, i) {
      if (d.route && s[0] === d.route.from) routeA = i;
      if (d.route && s[0] === d.route.to) routeB = i;
    });
    var r = d.route, out = document.getElementById("route");
    if (r && out) {
      out.innerHTML = "The amber line is a one-jump run out of Sol. At base prices, " + r.com + " bought in Sol for <b>" +
        r.buy.toLocaleString("en-US") + "</b> credits a ton sells in " + r.to + " for <b>" + r.sell.toLocaleString("en-US") + "</b>.";
      out.hidden = false;
    }
    resize();
    if (still) draw(0); else requestAnimationFrame(loop);
  }).catch(function () {});

  // Fit the galaxy into the canvas. On wide screens it sits right of centre, clear of the title.
  function resize() {
    var dpr = Math.min(window.devicePixelRatio || 1, 2), w = cv.clientWidth, h = cv.clientHeight;
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!data) return;
    var xs = data.sys.map(function (s) { return s[1]; }), ys = data.sys.map(function (s) { return s[2]; });
    var minX = Math.min.apply(null, xs), maxX = Math.max.apply(null, xs), minY = Math.min.apply(null, ys), maxY = Math.max.apply(null, ys);
    var wide = w > 760, areaW = wide ? w * 0.62 : w, left = wide ? w * 0.36 : 0;
    var k = Math.min(areaW / (maxX - minX), h / (maxY - minY)) * (wide ? 0.95 : 1.05);
    view = { k: k, ox: left + (areaW - (maxX - minX) * k) / 2 - minX * k, oy: (h - (maxY - minY) * k) / 2 - minY * k };
    pts = data.sys.map(function (s) { return [s[1] * view.k + view.ox, s[2] * view.k + view.oy]; });
    if (still) draw(0);
  }

  function draw(t) {
    var w = cv.clientWidth, h = cv.clientHeight;
    ctx.clearRect(0, 0, w, h);
    // lanes
    ctx.strokeStyle = "rgba(77,104,150,.38)"; ctx.lineWidth = 1;
    ctx.beginPath();
    data.links.forEach(function (l) { var a = pts[l[0]], b = pts[l[1]]; ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); });
    ctx.stroke();
    // systems, coloured by owner
    data.sys.forEach(function (s, i) {
      var p = pts[i];
      ctx.fillStyle = data.gov[s[3]][1]; ctx.globalAlpha = i === hover ? 1 : 0.8;
      ctx.beginPath(); ctx.arc(p[0], p[1], i === hover ? 3.6 : 2.1, 0, Math.PI * 2); ctx.fill();
    });
    ctx.globalAlpha = 1;
    if (routeA < 0 || routeB < 0) return;
    var a = pts[routeA], b = pts[routeB];
    // the trade route and its two ends
    ctx.strokeStyle = "#ffb84d"; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
    [a, b].forEach(function (p) { ctx.strokeStyle = "#ffb84d"; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(p[0], p[1], 6, 0, Math.PI * 2); ctx.stroke(); });
    ctx.font = "600 13px 'Chakra Petch', sans-serif"; ctx.fillStyle = "#d6e2f5";
    ctx.textAlign = "right"; ctx.fillText(data.sys[routeA][0], a[0] - 10, a[1] + 4);
    ctx.textAlign = "left"; ctx.fillText(data.sys[routeB][0], b[0] + 10, b[1] + 4);
    // your ship: there and back, pausing at each port
    var cyc = (t / 7000) % 2, f = cyc < 1 ? cyc : 2 - cyc;
    f = Math.max(0, Math.min(1, (f - 0.12) / 0.76)); f = f * f * (3 - 2 * f);
    var x = a[0] + (b[0] - a[0]) * f, y = a[1] + (b[1] - a[1]) * f;
    ctx.fillStyle = "#4de3ff"; ctx.shadowColor = "#4de3ff"; ctx.shadowBlur = 12;
    ctx.beginPath(); ctx.arc(x, y, 3.4, 0, Math.PI * 2); ctx.fill(); ctx.shadowBlur = 0;
  }

  function loop(t) {
    if (!document.hidden) draw(t - t0);
    requestAnimationFrame(loop);
  }

  // hover: name the nearest system under the pointer
  cv.parentNode.addEventListener("pointermove", function (e) {
    if (!data || e.pointerType === "touch") return;
    var r = cv.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top, best = -1, bd = 14 * 14;
    pts.forEach(function (p, i) { var d = (p[0] - mx) * (p[0] - mx) + (p[1] - my) * (p[1] - my); if (d < bd) { bd = d; best = i; } });
    if (best === hover) return;
    hover = best;
    if (!tag) { tag = document.createElement("div"); tag.className = "hover-tag"; cv.parentNode.appendChild(tag); }
    if (best < 0) { tag.hidden = true; } else {
      var s = data.sys[best], gov = data.gov[s[3]][0];
      tag.textContent = s[0] + (gov && gov !== "Uninhabited" ? ", " + gov : "");
      tag.style.left = pts[best][0] + "px"; tag.style.top = pts[best][1] + "px"; tag.hidden = false;
    }
    if (still) draw(0);
  });
  window.addEventListener("resize", resize);
})();
