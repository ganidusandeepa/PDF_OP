(function () {
  "use strict";

  var htmlEl = document.documentElement;
  var themeToggle = document.getElementById("theme-toggle");
  var themeColorMeta = document.getElementById("theme-color-meta");
  var brandName = document.getElementById("brand-name");
  var taglineEl = document.getElementById("tagline");
  var statusText = document.getElementById("status-text");
  var latestMeta = document.getElementById("latest-meta");
  var statsRow = document.getElementById("stats");
  var heroDownload = document.getElementById("hero-download");
  var heroDownloadLabel = document.getElementById("hero-download-label");
  var heroDownloadSub = document.getElementById("hero-download-sub");
  var repoLink = document.getElementById("repo-link");
  var searchInput = document.getElementById("search-input");
  var searchClear = document.getElementById("search-clear");
  var filterBar = document.getElementById("filter-bar");
  var resultCount = document.getElementById("result-count");
  var toggleAllBtn = document.getElementById("toggle-all-notes");
  var toggleAllLabel = document.getElementById("toggle-all-label");
  var root = document.getElementById("releases");
  var emptyState = document.getElementById("empty-state");
  var emptyTitle = document.getElementById("empty-title");
  var emptyText = document.getElementById("empty-text");
  var clearFiltersBtn = document.getElementById("clear-filters");
  var footer = document.getElementById("site-footer");
  var footerNote = document.getElementById("footer-note");
  var footerLinks = document.getElementById("footer-links");
  var toastEl = document.getElementById("toast");

  var PLATFORM_ORDER = ["Windows", "Linux", "Android", "macOS", "Other"];
  var THEME_COLORS = { light: "#f8f8f5", dark: "#111814" };
  var toastTimer = null;

  // ---------- Small helpers ----------
  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  function svgEl(tag, attrs) {
    var node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    Object.keys(attrs || {}).forEach(function (k) { node.setAttribute(k, attrs[k]); });
    return node;
  }

  function makeSvg(cls, viewBox, children) {
    var s = svgEl("svg", { class: cls, viewBox: viewBox, "aria-hidden": "true" });
    (children || []).forEach(function (c) { s.appendChild(svgEl(c.tag || "path", c.attrs || {})); });
    return s;
  }

  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove("show"); }, 1900);
  }

  function copyText(value, button, message) {
    function done() {
      showToast(message || "Copied");
      if (!button) return;
      var icon = button.querySelector("svg");
      if (icon) {
        var check = makeCheckIcon();
        icon.replaceWith(check);
        setTimeout(function () { check.replaceWith(icon); }, 1400);
      }
      button.classList.add("is-copied");
      setTimeout(function () { button.classList.remove("is-copied"); }, 1400);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(value).then(done, function () { fallbackCopy(value, done); });
    } else {
      fallbackCopy(value, done);
    }
  }

  function fallbackCopy(value, done) {
    var ta = document.createElement("textarea");
    ta.value = value;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); } catch (e) {}
    document.body.removeChild(ta);
    done();
  }

  function safeUrl(url) {
    if (!url) return null;
    try {
      var u = new URL(url, window.location.href);
      if (u.protocol === "http:" || u.protocol === "https:" || u.protocol === "mailto:") return u.href;
    } catch (e) {}
    return null;
  }

  function escapeRegExp(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function fmtDate(s) {
    return s ? new Date(s).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "";
  }

  function fmtFullDate(s) {
    return s ? new Date(s).toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
  }

  function fmtRelative(s) {
    if (!s) return "";
    var then = new Date(s).getTime();
    if (isNaN(then)) return "";
    var diff = Math.max(0, Date.now() - then);
    var mins = Math.floor(diff / 60000);
    if (mins < 1) return "just now";
    if (mins < 60) return mins + "m ago";
    var hrs = Math.floor(mins / 60);
    if (hrs < 24) return hrs + "h ago";
    var days = Math.floor(hrs / 24);
    if (days < 7) return days + "d ago";
    if (days < 30) return Math.floor(days / 7) + "w ago";
    return fmtDate(s);
  }

  function fmtSize(b) {
    if (b == null) return "";
    var u = ["B", "KB", "MB", "GB"], i = 0;
    while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
    return (i ? b.toFixed(1) : b) + " " + u[i];
  }

  function detectPlatform(name) {
    var n = (name || "").toLowerCase();
    if (n.endsWith(".exe") || n.endsWith(".msi") || n.endsWith(".msix")) return "Windows";
    if (n.endsWith(".deb") || n.endsWith(".tar.gz") || n.endsWith(".appimage") || n.endsWith(".rpm") || n.endsWith(".tar.xz")) return "Linux";
    if (n.endsWith(".apk") || n.endsWith(".aab")) return "Android";
    if (n.endsWith(".dmg") || n.endsWith(".pkg")) return "macOS";
    return "Other";
  }

  function detectOS() {
    var uaData = navigator.userAgentData;
    var p = ((uaData && uaData.platform) || navigator.platform || navigator.userAgent || "").toLowerCase();
    if (p.indexOf("win") !== -1) return "Windows";
    if (p.indexOf("android") !== -1) return "Android";
    if (p.indexOf("mac") !== -1 || p.indexOf("iphone") !== -1 || p.indexOf("ipad") !== -1) return "macOS";
    if (p.indexOf("linux") !== -1 || p.indexOf("x11") !== -1 || p.indexOf("cros") !== -1) return "Linux";
    return "Other";
  }

  function assetScore(asset) {
    var n = (asset.name || "").toLowerCase();
    var score = 0;
    if (/setup|installer|install/.test(n)) score += 6;
    if (n.endsWith(".msi") || n.endsWith(".msix")) score += 5;
    if (n.endsWith(".deb") || n.endsWith(".rpm")) score += 5;
    if (n.endsWith(".dmg") || n.endsWith(".pkg")) score += 5;
    if (n.endsWith(".apk")) score += 4;
    if (/portable/.test(n)) score += 1;
    if (n.endsWith(".tar.gz") || n.endsWith(".appimage")) score += 2;
    if (n.endsWith(".exe")) score += 2;
    return score;
  }

  function bestAssetForPlatform(release, platform) {
    var candidates = (release.assets || []).filter(function (a) { return detectPlatform(a.name) === platform; });
    if (!candidates.length) return null;
    candidates.sort(function (a, b) { return assetScore(b) - assetScore(a); });
    return candidates[0];
  }

  function findChecksum(body, assetName) {
    if (!body || !assetName) return null;
    var lines = String(body).replace(/\r\n/g, "\n").split("\n");
    var nameRe = new RegExp("(^|[^a-z0-9._-])" + escapeRegExp(assetName.toLowerCase()) + "($|[^a-z0-9._-])");
    for (var i = 0; i < lines.length; i++) {
      if (!nameRe.test(lines[i].toLowerCase())) continue;
      var m = /[a-f0-9]{64}/i.exec(lines[i]);
      if (m) return m[0].toLowerCase();
    }
    return null;
  }

  // ---------- Icons ----------
  function makeDownloadIcon() {
    return makeSvg("", "0 0 24 24", [{
      attrs: { d: "M12 3v12m0 0-4.5-4.5M12 15l4.5-4.5M4.5 20h15", fill: "none", stroke: "currentColor", "stroke-width": "1.9", "stroke-linecap": "round", "stroke-linejoin": "round" }
    }]);
  }

  function makeCopyIcon() {
    return makeSvg("", "0 0 24 24", [
      { attrs: { x: "9", y: "9", width: "11", height: "11", rx: "2.5", fill: "none", stroke: "currentColor", "stroke-width": "1.8" } },
      { attrs: { d: "M5 15H4.5A2.5 2.5 0 0 1 2 12.5v-8A2.5 2.5 0 0 1 4.5 2h8A2.5 2.5 0 0 1 15 4.5V5", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round" } }
    ]);
  }

  function makeCheckIcon() {
    return makeSvg("", "0 0 24 24", [{
      attrs: { d: "M20 6 9 17l-5-5", fill: "none", stroke: "currentColor", "stroke-width": "2.2", "stroke-linecap": "round", "stroke-linejoin": "round" }
    }]);
  }

  function makeChevron() {
    return makeSvg("", "0 0 24 24", [{
      attrs: { d: "m6 9 6 6 6-6", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round" }
    }]);
  }

  function makeExternalIcon() {
    return makeSvg("", "0 0 24 24", [{
      attrs: { d: "M7 17 17 7M8 7h9v9", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round" }
    }]);
  }

  function makePlatformIcon(platform, cls) {
    var className = (cls || "platform-icon") + (platform === "Other" ? " platform-other" : "");
    var s = makeSvg(className, "0 0 24 24", []);
    if (platform === "Windows") {
      s.appendChild(svgEl("path", { fill: "currentColor", d: "M3 5.6l7.4-1v6.9H3V5.6zm8.4-1.1L21 3.2v8.3h-9.6V4.5zM3 12.5h7.4v6.9L3 18.4v-5.9zm8.4 0H21v8.3l-9.6-1.3v-7z" }));
    } else if (platform === "Linux") {
      s.appendChild(svgEl("path", { fill: "currentColor", "fill-rule": "evenodd", "clip-rule": "evenodd", d: "M12 2.2c-2.3 0-4 1.8-4 4.1 0 1.2-.4 2-1.2 3.1C5.6 11 4.2 13 4 15.4c-.1 1.6.3 3 1.1 4.1.5.7 1.2 1.2 2 1.5h9.8c.8-.3 1.5-.8 2-1.5.8-1.1 1.2-2.5 1.1-4.1-.2-2.4-1.6-4.4-2.8-6-.8-1.1-1.2-1.9-1.2-3.1 0-2.3-1.7-4.1-4-4.1Zm0 9c-1.9 0-3.4 1.6-3.4 3.9 0 1.9.9 3.6 2.2 4.5h2.4c1.3-.9 2.2-2.6 2.2-4.5 0-2.3-1.5-3.9-3.4-3.9Zm-1.8-5.9a.85.85 0 1 0 0 1.7.85.85 0 0 0 0-1.7Zm3.6 0a.85.85 0 1 0 0 1.7.85.85 0 0 0 0-1.7Z" }));
      s.appendChild(svgEl("ellipse", { cx: "5.3", cy: "15.2", rx: "1.5", ry: "3.4", transform: "rotate(18 5.3 15.2)", fill: "currentColor" }));
      s.appendChild(svgEl("ellipse", { cx: "18.7", cy: "15.2", rx: "1.5", ry: "3.4", transform: "rotate(-18 18.7 15.2)", fill: "currentColor" }));
      s.appendChild(svgEl("ellipse", { cx: "8.2", cy: "20.7", rx: "2.9", ry: "1.5", fill: "currentColor" }));
      s.appendChild(svgEl("ellipse", { cx: "15.8", cy: "20.7", rx: "2.9", ry: "1.5", fill: "currentColor" }));
    } else if (platform === "Android") {
      s.appendChild(svgEl("path", { fill: "currentColor", d: "M18.4395 5.5586c-.675 1.1664-1.352 2.3318-2.0274 3.498-.0366-.0155-.0742-.0286-.1113-.043-1.8249-.6957-3.484-.8-4.42-.787-1.8551.0185-3.3544.4643-4.2597.8203-.084-.1494-1.7526-3.021-2.0215-3.4864a1.1451 1.1451 0 0 0-.1406-.1914c-.3312-.364-.9054-.4859-1.379-.203-.475.282-.7136.9361-.3886 1.5019 1.9466 3.3696-.0966-.2158 1.9473 3.3593.0172.031-.4946.2642-1.3926 1.0177C2.8987 12.176.452 14.772 0 18.9902h24c-.119-1.1108-.3686-2.099-.7461-3.0683-.7438-1.9118-1.8435-3.2928-2.7402-4.1836a12.1048 12.1048 0 0 0-2.1309-1.6875c.6594-1.122 1.312-2.2559 1.9649-3.3848.2077-.3615.1886-.7956-.0079-1.1191a1.1001 1.1001 0 0 0-.8515-.5332c-.5225-.0536-.9392.3128-1.0488.5449zm-.0391 8.461c.3944.5926.324 1.3306-.1563 1.6503-.4799.3197-1.188.0985-1.582-.4941-.3944-.5927-.324-1.3307.1563-1.6504.4727-.315 1.1812-.1086 1.582.4941zM7.207 13.5273c.4803.3197.5506 1.0577.1563 1.6504-.394.5926-1.1038.8138-1.584.4941-.48-.3197-.5503-1.0577-.1563-1.6504.4008-.6021 1.1087-.8106 1.584-.4941z" }));
    } else if (platform === "macOS") {
      s.appendChild(svgEl("path", { fill: "currentColor", d: "M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701" }));
    } else if (platform === "All") {
      s.appendChild(svgEl("rect", { x: "3.5", y: "3.5", width: "7", height: "7", rx: "2", fill: "currentColor" }));
      s.appendChild(svgEl("rect", { x: "13.5", y: "3.5", width: "7", height: "7", rx: "2", fill: "currentColor" }));
      s.appendChild(svgEl("rect", { x: "3.5", y: "13.5", width: "7", height: "7", rx: "2", fill: "currentColor" }));
      s.appendChild(svgEl("rect", { x: "13.5", y: "13.5", width: "7", height: "7", rx: "2", fill: "currentColor" }));
    } else {
      s.appendChild(svgEl("path", { fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linejoin": "round", d: "M12 2.8l8 4.4v9.6l-8 4.4-8-4.4V7.2l8-4.4zm0 0v18.4m8-14L12 11.6 4 7.2" }));
    }
    return s;
  }

  // ---------- Markdown notes ----------
  function appendInline(parent, text) {
    var re = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*\s][^*]*\*|\[[^\]]+\]\([^)\s]+\)|https?:\/\/[^\s<>()]+)/g;
    var last = 0, m;
    while ((m = re.exec(text)) !== null) {
      if (m.index > last) parent.appendChild(document.createTextNode(text.slice(last, m.index)));
      var tok = m[0];
      if (tok.charAt(0) === "`") {
        var codeVal = tok.slice(1, -1);
        if (/^[a-fA-F0-9]{64}$/.test(codeVal)) {
          var wrap = el("span", "hash-wrap");
          wrap.appendChild(el("code", null, codeVal));
          var cBtn = el("button", "copy-btn");
          cBtn.type = "button";
          cBtn.title = "Copy SHA-256 checksum";
          cBtn.setAttribute("aria-label", "Copy SHA-256 checksum");
          cBtn.appendChild(makeCopyIcon());
          cBtn.addEventListener("click", (function (v, b) {
            return function () { copyText(v, b, "Copied SHA-256"); };
          })(codeVal, cBtn));
          wrap.appendChild(cBtn);
          parent.appendChild(wrap);
        } else {
          parent.appendChild(el("code", null, codeVal));
        }
      } else if (tok.slice(0, 2) === "**") {
        parent.appendChild(el("strong", null, tok.slice(2, -2)));
      } else if (tok.charAt(0) === "*") {
        parent.appendChild(el("em", null, tok.slice(1, -1)));
      } else if (tok.charAt(0) === "[") {
        var mm = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(tok);
        var href = mm && safeUrl(mm[2]);
        if (href) {
          var a = el("a", "note-link", mm[1]);
          a.href = href;
          a.target = "_blank";
          a.rel = "noopener noreferrer";
          parent.appendChild(a);
        } else {
          parent.appendChild(document.createTextNode(tok));
        }
      } else {
        var url = tok.replace(/[.,;:!?]+$/, "");
        var trail = tok.slice(url.length);
        var link = el("a", "note-link", url);
        link.href = url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        parent.appendChild(link);
        if (trail) parent.appendChild(document.createTextNode(trail));
      }
      last = re.lastIndex;
    }
    if (last < text.length) parent.appendChild(document.createTextNode(text.slice(last)));
  }

  function isBlockStart(trimmed) {
    return !trimmed ||
      /^```/.test(trimmed) ||
      /^#{1,4}\s+/.test(trimmed) ||
      /^>\s?/.test(trimmed) ||
      /^[-*+]\s+/.test(trimmed) ||
      /^\d+[.)]\s+/.test(trimmed) ||
      /^(-{3,}|\*{3,}|_{3,})$/.test(trimmed);
  }

  function renderNotes(body, skipTitle, skipTag) {
    var box = el("div", "notes");
    var lines = String(body || "").replace(/\r\n/g, "\n").split("\n");
    var listStack = [];
    var i = 0;
    var skippedFirstHeading = false;

    function addListItem(ordered, indent, text) {
      while (listStack.length && indent < listStack[listStack.length - 1].indent) listStack.pop();
      var top = listStack[listStack.length - 1];
      if (top && indent === top.indent && top.ordered !== ordered) {
        listStack.pop();
        top = listStack[listStack.length - 1];
      }
      if (!top || indent > top.indent) {
        var listNode = el(ordered ? "ol" : "ul");
        if (top && top.lastLi) top.lastLi.appendChild(listNode);
        else box.appendChild(listNode);
        top = { node: listNode, indent: indent, ordered: ordered, lastLi: null };
        listStack.push(top);
      }
      var li = el("li");
      appendInline(li, text);
      top.node.appendChild(li);
      top.lastLi = li;
    }

    while (i < lines.length) {
      var raw = lines[i];
      var trimmed = raw.trim();

      if (!trimmed) {
        listStack.length = 0;
        i++;
        continue;
      }

      if (/^```/.test(trimmed)) {
        listStack.length = 0;
        var codeLines = [];
        i++;
        while (i < lines.length && !/^```/.test(lines[i].trim())) {
          codeLines.push(lines[i]);
          i++;
        }
        i++;
        var pre = el("pre");
        pre.appendChild(el("code", null, codeLines.join("\n")));
        box.appendChild(pre);
        continue;
      }

      if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
        listStack.length = 0;
        box.appendChild(el("hr"));
        i++;
        continue;
      }

      var hm = /^(#{1,4})\s+(.*)$/.exec(trimmed);
      if (hm) {
        listStack.length = 0;
        var headingText = hm[2].replace(/\s+#+\s*$/, "").trim();
        var plain = headingText.replace(/[*`]/g, "").toLowerCase();
        var isDup = !skippedFirstHeading && (
          (skipTitle && plain === String(skipTitle).toLowerCase()) ||
          (skipTag && plain === String(skipTag).toLowerCase())
        );
        skippedFirstHeading = true;
        i++;
        if (isDup) continue;
        var level = Math.min(4, hm[1].length + 1);
        var h = el("h" + level);
        appendInline(h, headingText);
        box.appendChild(h);
        continue;
      }

      if (/^>\s?/.test(trimmed)) {
        listStack.length = 0;
        var qLines = [];
        while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
          qLines.push(lines[i].trim().replace(/^>\s?/, ""));
          i++;
        }
        var quote = el("blockquote");
        var qp = el("p");
        appendInline(qp, qLines.join(" "));
        quote.appendChild(qp);
        box.appendChild(quote);
        continue;
      }

      var ulm = /^(\s*)[-*+]\s+(.*)$/.exec(raw);
      var olm = /^(\s*)\d+[.)]\s+(.*)$/.exec(raw);
      if (ulm || olm) {
        var indent = (ulm ? ulm[1] : olm[1]).replace(/\t/g, "  ").length;
        addListItem(!!olm, indent, ulm ? ulm[2] : olm[2]);
        i++;
        continue;
      }

      listStack.length = 0;
      var paraLines = [trimmed];
      i++;
      while (i < lines.length && !isBlockStart(lines[i].trim())) {
        paraLines.push(lines[i].trim());
        i++;
      }
      var p = el("p");
      appendInline(p, paraLines.join(" "));
      box.appendChild(p);
    }
    return box;
  }

  // ---------- Theme ----------
  function applyTheme(theme) {
    htmlEl.setAttribute("data-theme", theme);
    if (themeColorMeta) themeColorMeta.setAttribute("content", THEME_COLORS[theme] || THEME_COLORS.light);
    if (themeToggle) {
      var dark = theme === "dark";
      themeToggle.setAttribute("aria-pressed", dark ? "true" : "false");
      themeToggle.setAttribute("aria-label", dark ? "Switch to light theme" : "Switch to dark theme");
      themeToggle.title = dark ? "Switch to light theme" : "Switch to dark theme";
    }
  }

  var currentTheme = htmlEl.getAttribute("data-theme") === "dark" ? "dark" : "light";
  applyTheme(currentTheme);
  if (themeToggle) {
    themeToggle.addEventListener("click", function () {
      currentTheme = currentTheme === "dark" ? "light" : "dark";
      applyTheme(currentTheme);
      try { localStorage.setItem("pdf-op-releases-theme", currentTheme); } catch (e) {}
    });
  }

  // ---------- Data ----------
  var siteTitle = window.SITE_TITLE || "PDF OP";
  document.title = siteTitle + " Releases";
  if (brandName) brandName.textContent = siteTitle;
  if (taglineEl && window.SITE_TAGLINE) taglineEl.textContent = window.SITE_TAGLINE;

  var data = window.RELEASES_DATA || {};
  var repos = Array.isArray(data.repos) ? data.repos : [];
  var allReleases = [];
  repos.forEach(function (repo) {
    (repo.releases || []).forEach(function (rel) {
      allReleases.push({
        name: rel.name || rel.tag || "Release",
        tag: rel.tag || "",
        published: rel.published || "",
        url: rel.url || "",
        prerelease: !!rel.prerelease,
        body: rel.body || "",
        assets: Array.isArray(rel.assets) ? rel.assets.filter(function (a) { return a && a.name && a.url; }) : [],
        repo: repo
      });
    });
  });
  allReleases.sort(function (a, b) {
    return new Date(b.published || 0).getTime() - new Date(a.published || 0).getTime();
  });

  var firstRepo = repos[0] || null;
  if (firstRepo && repoLink) {
    var repoUrl = "https://github.com/" + firstRepo.owner + "/" + firstRepo.repo;
    repoLink.href = repoUrl;
    repoLink.hidden = false;
  }

  if (!allReleases.length) {
    if (statusText) statusText.textContent = "No releases found";
    if (emptyState) {
      emptyState.hidden = false;
      if (emptyTitle) emptyTitle.textContent = "No releases available yet";
      if (emptyText) emptyText.textContent = "Check back soon for new PDF OP builds.";
      if (clearFiltersBtn) clearFiltersBtn.hidden = true;
    }
    return;
  }

  // ---------- Summary stats ----------
  var latestRelease = allReleases[0];
  var totalAssets = 0;
  var totalDownloads = 0;
  var platformCounts = {};
  allReleases.forEach(function (rel) {
    rel.assets.forEach(function (a) {
      totalAssets++;
      totalDownloads += Number(a.downloads) || 0;
      var p = detectPlatform(a.name);
      platformCounts[p] = (platformCounts[p] || 0) + 1;
    });
  });
  var platformTotal = PLATFORM_ORDER.filter(function (k) { return platformCounts[k]; }).length;

  if (statsRow) {
    statsRow.hidden = false;
    var stats = [
      { label: "Releases", value: allReleases.length },
      { label: "Downloads", value: totalAssets },
      { label: "Platforms", value: platformTotal }
    ];
    if (totalDownloads > 0) {
      stats.push({ label: "Total downloads", value: totalDownloads });
    } else {
      stats.push({ label: "Latest release", value: latestRelease.tag || latestRelease.name });
    }
    stats.forEach(function (item) {
      var card = el("div", "stat-card");
      var value = typeof item.value === "number" ? item.value.toLocaleString() : String(item.value);
      card.appendChild(el("div", "stat-value", value));
      card.appendChild(el("div", "stat-label", item.label));
      statsRow.appendChild(card);
    });
  }

  // ---------- Hero download ----------
  if (statusText) statusText.textContent = "Updated " + fmtRelative(data.generatedAt || latestRelease.published);
  if (latestMeta) {
    latestMeta.textContent = "Latest " + (latestRelease.tag || latestRelease.name) + (latestRelease.published ? " · " + fmtDate(latestRelease.published) : "");
  }

  (function setupHeroDownload() {
    if (!heroDownload) return;
    var os = detectOS();
    var rel = null;
    var asset = null;
    for (var i = 0; i < allReleases.length && !asset; i++) {
      var cand = bestAssetForPlatform(allReleases[i], os);
      if (cand) { rel = allReleases[i]; asset = cand; }
    }
    if (!asset) {
      for (var j = 0; j < allReleases.length && !asset; j++) {
        if (allReleases[j].assets.length) { rel = allReleases[j]; asset = allReleases[j].assets[0]; }
      }
    }
    if (!asset) return;
    var platform = detectPlatform(asset.name);
    heroDownload.href = asset.url;
    heroDownload.setAttribute("download", "");
    heroDownloadLabel.textContent = "Download for " + (platform === "Other" ? "your device" : platform);
    heroDownloadSub.textContent = [rel.tag, asset.name, fmtSize(asset.size)].filter(Boolean).join(" · ");
    heroDownload.hidden = false;
    heroDownload.addEventListener("click", function () {
      showToast("Starting download: " + asset.name);
    });
  })();

  // ---------- Filter bar ----------
  var activePlatform = "All";
  var query = "";
  var platformKeys = ["All"].concat(PLATFORM_ORDER.filter(function (k) { return platformCounts[k]; }));
  var filterButtons = [];

  function setActivePlatform(platform) {
    activePlatform = platform;
    filterButtons.forEach(function (b) {
      b.setAttribute("aria-pressed", b.getAttribute("data-platform") === platform ? "true" : "false");
    });
    applyFilters();
  }

  if (filterBar && platformKeys.length > 2) {
    filterBar.hidden = false;
    platformKeys.forEach(function (plat) {
      var btn = el("button", "filter-btn");
      btn.type = "button";
      btn.setAttribute("data-platform", plat);
      btn.setAttribute("aria-pressed", plat === "All" ? "true" : "false");
      btn.setAttribute("aria-label", plat === "All" ? "All platforms" : plat);
      btn.appendChild(makePlatformIcon(plat, "filter-icon"));
      btn.appendChild(el("span", null, plat === "All" ? "All" : plat));
      btn.appendChild(el("span", "filter-count", String(plat === "All" ? totalAssets : platformCounts[plat])));
      btn.addEventListener("click", function () { setActivePlatform(plat); });
      filterBar.appendChild(btn);
      filterButtons.push(btn);
    });
  }

  // ---------- Render releases ----------
  var entries = [];
  var allNotesExpanded = false;

  function releaseMatchesText(rel, q) {
    if (!q) return true;
    var hay = [rel.name, rel.tag, rel.body].concat(rel.assets.map(function (a) { return a.name; })).join(" ").toLowerCase();
    return q.split(/\s+/).every(function (term) { return hay.indexOf(term) !== -1; });
  }

  function renderAsset(rel, asset) {
    var platform = detectPlatform(asset.name);
    var card = el("div", "asset-card");

    var main = el("div", "asset-main");
    main.appendChild(makePlatformIcon(platform));
    var info = el("div", "asset-info");
    info.appendChild(el("span", "asset-name", asset.name));
    info.appendChild(el("span", "asset-sub", platform + (asset.size != null ? " · " + fmtSize(asset.size) : "")));
    main.appendChild(info);
    card.appendChild(main);

    var dl = el("a", "asset-download");
    dl.href = asset.url;
    dl.setAttribute("download", "");
    dl.appendChild(makeDownloadIcon());
    dl.appendChild(el("span", null, "Download"));
    dl.addEventListener("click", function () { showToast("Starting download: " + asset.name); });
    card.appendChild(dl);

    var hash = findChecksum(rel.body, asset.name);
    if (hash) {
      var tools = el("div", "asset-tools");
      var hashBtn = el("button", "checksum-btn");
      hashBtn.type = "button";
      hashBtn.title = "Copy SHA-256 checksum · " + hash;
      hashBtn.setAttribute("aria-label", "Copy SHA-256 checksum for " + asset.name);
      hashBtn.appendChild(makeCopyIcon());
      var toolLabel = el("span", "tool-label");
      toolLabel.appendChild(el("span", "tool-key", "SHA-256"));
      toolLabel.appendChild(el("code", "tool-hash", hash.slice(0, 8) + "…"));
      hashBtn.appendChild(toolLabel);
      hashBtn.addEventListener("click", (function (h, b) {
        return function () { copyText(h, b, "Copied SHA-256"); };
      })(hash, hashBtn));
      tools.appendChild(hashBtn);
      card.appendChild(tools);
    }
    return card;
  }

  function renderRelease(rel, idx) {
    var card = el("article", "release-card");
    card.setAttribute("data-release", rel.tag || rel.name);

    var head = el("div", "release-head");
    var titleGroup = el("div", "release-title-group");
    var badges = el("div", "release-badges");
    if (rel.tag) badges.appendChild(el("span", "release-tag", rel.tag));
    if (idx === 0) badges.appendChild(el("span", "latest-badge", "Latest"));
    if (rel.prerelease) badges.appendChild(el("span", "release-tag", "Pre-release"));
    titleGroup.appendChild(badges);
    titleGroup.appendChild(el("h2", null, rel.name));

    var meta = el("div", "release-meta");
    if (rel.published) meta.appendChild(el("span", null, fmtDate(rel.published)));
    meta.appendChild(el("span", null, rel.assets.length + (rel.assets.length === 1 ? " file" : " files")));
    if (rel.url) {
      var gh = el("a", null, "View on GitHub");
      gh.href = rel.url;
      gh.target = "_blank";
      gh.rel = "noopener noreferrer";
      gh.appendChild(makeExternalIcon());
      meta.appendChild(gh);
    }
    titleGroup.appendChild(meta);
    head.appendChild(titleGroup);

    var actions = el("div", "release-actions");
    var notesBtn = el("button", "notes-toggle");
    notesBtn.type = "button";
    notesBtn.setAttribute("aria-expanded", "false");
    notesBtn.appendChild(el("span", "notes-toggle-label", "Release notes"));
    notesBtn.appendChild(makeChevron());
    actions.appendChild(notesBtn);
    head.appendChild(actions);
    card.appendChild(head);

    var notes = renderNotes(rel.body, rel.name, rel.tag);
    notes.hidden = true;
    card.appendChild(notes);

    var entry;
    notesBtn.addEventListener("click", function () {
      var open = notes.hidden;
      notes.hidden = !open;
      entry.autoExpanded = false;
      notesBtn.setAttribute("aria-expanded", open ? "true" : "false");
      notesBtn.querySelector(".notes-toggle-label").textContent = open ? "Hide notes" : "Release notes";
      updateToggleAllLabel();
    });

    var assetsTitle = el("div", "assets-title", "Downloads");
    card.appendChild(assetsTitle);

    var grid = el("div", "assets-grid");
    rel.assets.forEach(function (asset) {
      var assetNode = renderAsset(rel, asset);
      assetNode.setAttribute("data-platform", detectPlatform(asset.name));
      assetNode.setAttribute("data-name", (asset.name || "").toLowerCase());
      grid.appendChild(assetNode);
    });
    card.appendChild(grid);

    entry = { rel: rel, card: card, notes: notes, notesBtn: notesBtn, grid: grid, assetsTitle: assetsTitle, autoExpanded: false };
    entries.push(entry);
    return card;
  }

  allReleases.forEach(function (rel, idx) {
    root.appendChild(renderRelease(rel, idx));
  });

  // ---------- Filtering ----------
  function applyFilters() {
    var q = query.trim().toLowerCase();
    var visibleReleases = 0;
    var visibleAssets = 0;

    entries.forEach(function (entry) {
      var rel = entry.rel;
      var textOk = releaseMatchesText(rel, q);
      var platformActive = activePlatform !== "All";
      var shownAssets = 0;

      Array.prototype.forEach.call(entry.grid.children, function (assetNode) {
        var platformOk = !platformActive || assetNode.getAttribute("data-platform") === activePlatform;
        var nameOk = !q || textOk || assetNode.getAttribute("data-name").indexOf(q) !== -1;
        var show = platformOk && nameOk;
        assetNode.hidden = !show;
        if (show) shownAssets++;
      });

      var visible = textOk && (!platformActive || shownAssets > 0);
      entry.card.hidden = !visible;
      if (visible) {
        visibleReleases++;
        visibleAssets += shownAssets;
        entry.assetsTitle.textContent = platformActive ? "Downloads · " + activePlatform : "Downloads";
        entry.grid.hidden = shownAssets === 0;
      }
      if (q && visible && entry.notes.hidden) {
        entry.notes.hidden = false;
        entry.autoExpanded = true;
        entry.notesBtn.setAttribute("aria-expanded", "true");
        entry.notesBtn.querySelector(".notes-toggle-label").textContent = "Hide notes";
      } else if (!q && entry.autoExpanded) {
        entry.notes.hidden = true;
        entry.autoExpanded = false;
        entry.notesBtn.setAttribute("aria-expanded", "false");
        entry.notesBtn.querySelector(".notes-toggle-label").textContent = "Release notes";
      }
    });

    if (resultCount) {
      var parts = ["Showing " + visibleReleases + " of " + allReleases.length + " releases"];
      if (visibleAssets !== totalAssets) parts.push(visibleAssets + " downloads");
      resultCount.textContent = parts.join(" · ");
    }

    var hasFilter = !!q || activePlatform !== "All";
    if (emptyState) {
      emptyState.hidden = visibleReleases > 0;
      if (visibleReleases === 0) {
        if (q && activePlatform !== "All") {
          emptyTitle.textContent = "No " + activePlatform + " downloads match your search";
          emptyText.textContent = "Try a different search term or switch platform.";
        } else if (q) {
          emptyTitle.textContent = "No releases match your search";
          emptyText.textContent = "Try a different search term.";
        } else {
          emptyTitle.textContent = "No " + activePlatform + " downloads in these releases";
          emptyText.textContent = "Try another platform or view all downloads.";
        }
      }
    }
    if (toggleAllBtn) toggleAllBtn.hidden = visibleReleases === 0;
    updateToggleAllLabel();
  }

  function updateToggleAllLabel() {
    if (!toggleAllBtn) return;
    var visible = entries.filter(function (e) { return !e.card.hidden; });
    var anyClosed = visible.some(function (e) { return e.notes.hidden; });
    allNotesExpanded = visible.length > 0 && !anyClosed;
    toggleAllLabel.textContent = allNotesExpanded ? "Collapse all notes" : "Expand all notes";
  }

  if (toggleAllBtn) {
    toggleAllBtn.addEventListener("click", function () {
      var visible = entries.filter(function (e) { return !e.card.hidden; });
      var expand = visible.some(function (e) { return e.notes.hidden; });
      visible.forEach(function (e) {
        e.notes.hidden = !expand;
        e.autoExpanded = false;
        e.notesBtn.setAttribute("aria-expanded", expand ? "true" : "false");
        e.notesBtn.querySelector(".notes-toggle-label").textContent = expand ? "Hide notes" : "Release notes";
      });
      updateToggleAllLabel();
    });
  }

  if (searchInput) {
    searchInput.addEventListener("input", function () {
      query = searchInput.value || "";
      if (searchClear) searchClear.hidden = !query;
      applyFilters();
    });
  }
  if (searchClear) {
    searchClear.addEventListener("click", function () {
      searchInput.value = "";
      query = "";
      searchClear.hidden = true;
      searchInput.focus();
      applyFilters();
    });
  }
  if (clearFiltersBtn) {
    clearFiltersBtn.addEventListener("click", function () {
      query = "";
      if (searchInput) searchInput.value = "";
      if (searchClear) searchClear.hidden = true;
      setActivePlatform("All");
    });
  }

  // ---------- Footer ----------
  if (footer && firstRepo) {
    footer.hidden = false;
    footerNote.textContent = "Release data updated " + fmtFullDate(data.generatedAt) + " · Compiled from tagged releases and release notes.";
    var base = "https://github.com/" + firstRepo.owner + "/" + firstRepo.repo;
    [
      { label: "GitHub repository", href: base },
      { label: "All releases", href: base + "/releases" },
      { label: "PDF OP website", href: "https://pdf-op.pages.dev" },
      { label: "Back to top", href: "#top" }
    ].forEach(function (l) {
      var a = el("a", "footer-link", l.label);
      a.href = l.href;
      if (l.href.charAt(0) !== "#") {
        a.target = "_blank";
        a.rel = "noopener noreferrer";
      }
      footerLinks.appendChild(a);
    });
  }

  applyFilters();
})();
