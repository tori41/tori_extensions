// VegaMovies / Rogmovies plugin for Tori API (goja host).
// Ported from KSHITIJ8473/raghav VegaMovies.kt + VegaSites.kt + VegaSources.kt + VegaNet.kt.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Layout (both sites share it): cards at a[itemprop=itemListElement],
// ts-search.php typesense search, detail h1-h5 season/quality scan,
// drive-page hop (nexdrive/vegadrive/fastdl/filepress/gofile/hubcloud/
// pixeldrain/gpdl/r2/buzzserver/10gbps/vcloud) then per-host resolve.
// epId is JSON {groups:[{label,urls}],season,episode} with comma-joined
// legacy fallback. Single file serves both ids via SOURCE_ID.

var VG_FIREBASE = "https://cloudstreampluginhelper-default-rtdb.firebaseio.com/.json";
var VG_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function vgIsRog() {
  try {
    return String(SOURCE_ID || "").toLowerCase().indexOf("rog") >= 0;
  } catch (e) {
    return false;
  }
}

function vgSiteKey() {
  return vgIsRog() ? "rogmovies" : "vegamovies";
}

function vgDefaultBase() {
  return vgIsRog() ? "https://rogmovies.autos" : "https://vegamovies.lease";
}

function vgKnownHosts() {
  if (vgIsRog()) {
    return ["rogmovies.autos", "rogmovies.im", "rogmovies.one", "rogmovies.asia", "vegamovies.latino"];
  }
  return ["vegamovies.lease", "new1.vegamovies.lease", "vegamovies.latino", "vegamovies.nl", "vegamovies.mx"];
}

function vgOrigin(u) {
  var m = String(u || "").match(/^([a-z]+:\/\/[^\/]+)/i);
  return m ? m[1] : "";
}

function vgLiveBase() {
  var fallback = vgDefaultBase();
  try {
    if (typeof BASE_URL === "string" && String(BASE_URL).indexOf("http") === 0) fallback = String(BASE_URL);
  } catch (e) {}
  try {
    var cached = cache.get("liveBase");
    if (typeof cached === "string" && cached.indexOf("http") === 0) return cached;
  } catch (e) {}
  try {
    var body = http.get(VG_FIREBASE);
    if (body) {
      var all = JSON.parse(body);
      if (all && typeof all === "object") {
        var key = vgSiteKey();
        var cand = all[key] || all[key + "_url"] || all[key + "_domain"] || "";
        cand = String(cand || "").trim().replace(/^["']+|["']+$/g, "").replace(/\/+$/, "");
        if (cand.indexOf("http") === 0) {
          try { cache.set("liveBase", cand, 300); } catch (e) {}
          return cand;
        }
      }
    }
  } catch (e) {}
  return fallback;
}

function vgToLive(urlStr) {
  var u = String(urlStr || "");
  if (u === "") return u;
  var liveBase = vgLiveBase();
  var liveOrigin = vgOrigin(liveBase);
  var liveHost = String(liveOrigin).replace(/^https?:\/\//i, "");
  var hosts = vgKnownHosts();
  for (var i = 0; i < hosts.length; i++) {
    var h = String(hosts[i] || "").replace(/^https?:\/\//i, "").split("/")[0];
    if (h !== "" && u.toLowerCase().indexOf(h.toLowerCase()) >= 0 && liveHost !== "") {
      u = u.split(h).join(liveHost);
      // fix scheme split artefacts: host replace keeps scheme, but ensure origin matches live
      var om = u.match(/^([a-z]+:\/\/[^\/]+)/i);
      if (om && liveOrigin !== "" && om[1] !== liveOrigin) {
        u = liveOrigin + u.substring(om[1].length);
      }
    }
  }
  if (/^https?:\/\//i.test(u) && liveOrigin !== "") {
    var m2 = u.match(/^([a-z]+:\/\/[^\/]+)/i);
    if (m2 && m2[1] !== liveOrigin) {
      var known = false;
      for (var j = 0; j < hosts.length; j++) {
        if (m2[1].toLowerCase().indexOf(String(hosts[j]).toLowerCase()) >= 0) { known = true; break; }
      }
      if (known) u = liveOrigin + u.substring(m2[1].length);
    }
  }
  return u;
}

function vgAbs(base, href) {
  var h = String(href || "").trim();
  if (h === "") return "";
  if (/^https?:\/\//i.test(h)) return vgToLive(h);
  var b = String(base || vgLiveBase()).replace(/\/+$/, "");
  if (h.charAt(0) !== "/") h = "/" + h;
  return b + h;
}

function vgRel(urlStr) {
  var u = String(urlStr || "").trim();
  if (u === "") return "";
  if (!/^https?:\/\//i.test(u)) {
    return u.charAt(0) === "/" ? u : "/" + u;
  }
  var live = vgToLive(u);
  var m = live.match(/^[a-z]+:\/\/[^\/]+(\/.*)$/i);
  if (m) return m[1];
  var m2 = u.match(/^[a-z]+:\/\/[^\/]+(\/.*)$/i);
  return m2 ? m2[1] : u;
}

function vgHumanize(slug) {
  var s = String(slug || "").split("/download-").join(" ").split("/").join(" ").split("-").join(" ").trim();
  s = s.replace(/\s+/g, " ").trim();
  if (s === "") return "Unknown Title";
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function vgCleanTitle(raw) {
  var t = String(raw || "");
  t = t.split("&#8211;").join("-").split("&#8217;").join("'").split("&#038;").join("&").split("&amp;").join("&");
  t = t.split(" ~ ")[0].split("~ VeGaMovies")[0].split("~ RogMovies")[0];
  t = t.replace(/^\s*download\s+/i, "");
  t = t.replace(/\s+all episodes.*$/i, "");
  t = t.replace(/\s*\|\s*(480p|720p|1080p|2160p|4K).*$/i, "");
  t = t.replace(/\s*[-–]\s*(480p|720p|1080p|2160p|4K).*$/i, "");
  t = t.trim();
  var m = t.match(/^(.*?)\s*\((\d{4})\)\s*(.*)$/);
  if (m) {
    var tail = m[3] || "";
    t = tail === "" ? m[1] : m[1] + " (" + m[2] + ")";
  }
  return t.replace(/\s+/g, " ").trim();
}

function vgLooksLikeSeries(raw) {
  var s = String(raw || "");
  if (/season\s*\d/i.test(s)) return true;
  if (/\bS\d{1,2}\s*[-+Ee]/i.test(s)) return true;
  if (/\bS\d{1,2}\b.*\bS\d{1,2}\b/i.test(s)) return true;
  if (/complete series/i.test(s)) return true;
  if (/\(S\d/i.test(s)) return true;
  if (/series/i.test(s) && !/web series/i.test(s)) return true;
  if (/tv show/i.test(s)) return true;
  return false;
}

function vgQualityOf(label) {
  var s = String(label || "");
  if (s === "") return 0;
  var m = s.match(/(\d{3,4})[pP]/);
  if (m) {
    var q = parseInt(m[1], 10);
    if (!isNaN(q)) return q;
  }
  var low = s.toLowerCase();
  if (low.indexOf("8k") >= 0) return 4320;
  if (low.indexOf("4k") >= 0 || low.indexOf("uhd") >= 0) return 2160;
  if (low.indexOf("2k") >= 0) return 1440;
  return 0;
}

function vgLangTagOf(label) {
  return /english with subtitles/i.test(String(label || "")) ? "English" : "";
}

function vgDvEncode(label) {
  return /\bDV\b|dolby|hybrid/i.test(String(label || ""));
}

function vgHtmlUnescape(s) {
  return String(s || "").split("&#038;").join("&").split("&amp;").join("&")
    .split("&#8211;").join("-").split("&#8217;").join("'")
    .split("&quot;").join('"').split("&lt;").join("<").split("&gt;").join(">");
}

function vgB64Once(enc) {
  try {
    var s = String(enc || "").trim().replace(/-/g, "+").replace(/_/g, "/");
    while (s.length % 4 !== 0) s += "=";
    var out = utils.base64Decode(s);
    return out || "";
  } catch (e) {
    return "";
  }
}

function vgDecodeParam(enc) {
  var once = vgB64Once(enc);
  if (once === "") return "";
  if (once.indexOf("http") === 0) return once;
  var twice = vgB64Once(once);
  if (twice.indexOf("http") === 0) return twice;
  return "";
}

function vgDoubleAtob(html) {
  var m = String(html || "").match(/var\s+url\s*=\s*atob\s*\(\s*atob\s*\(\s*['"]([^'"]+)['"]\s*\)\s*\)/);
  if (!m) return "";
  var first = vgB64Once(m[1]);
  if (first === "") return "";
  return vgB64Once(first);
}

function vgPosterFromUrl(raw) {
  var u = vgHtmlUnescape(raw);
  if (u.indexOf("http") !== 0) return "";
  var m = u.match(/[?&]u=([A-Za-z0-9+/=_-]+)/);
  if (m) {
    var dec = vgDecodeParam(m[1]);
    if (dec !== "") return dec;
  }
  if (/^https?:\/\/img\./i.test(u)) return "";
  return u;
}

function vgDeadHost(href) {
  return /megaup|viking|vik1ng|telegram|t\.me/i.test(String(href || ""));
}

var VG_BUTTON_JUNK = /vglist|t\.me|telegram|imdb\.com|google\.com\/search|whatsapp|share|facebook|twitter|pinterest|report|hubcloud\.(foo|cx)|\/admin|login|signup|\bidm\b|\bida\b|category|\/tag\/|\/author\/|\/page\//i;

function vgIsServerLink(href) {
  if (!href || String(href).indexOf("http") !== 0) return false;
  if (vgDeadHost(href)) return false;
  var h = String(href).toLowerCase();
  return h.indexOf("nexdrive") >= 0 || h.indexOf("vcloud") >= 0 || h.indexOf("vegadrive") >= 0 ||
    h.indexOf("fastdl") >= 0 || h.indexOf("filebee") >= 0 || h.indexOf("filepress") >= 0 ||
    h.indexOf("fpgo") >= 0 || h.indexOf("gofile") >= 0 || h.indexOf("hubcloud") >= 0 ||
    h.indexOf("pixeldrain") >= 0 || h.indexOf("gpdl") >= 0 || h.indexOf(".r2.dev") >= 0 ||
    h.indexOf(".r2.cloudflarestorage.com") >= 0 || h.indexOf("buzzserver") >= 0 || h.indexOf("10gbps") >= 0;
}

function vgServerNameOf(label, href) {
  var low = String(label || "").toLowerCase();
  var h = String(href || "").toLowerCase();
  if (low.indexOf("fslv2") >= 0 || low.indexOf("fsl v2") >= 0 || low.indexOf("fsl2") >= 0) return "FSLv2";
  if (low.indexOf("fsl") >= 0) return "FSL";
  if (low.indexOf("pixelserver") >= 0 || low.indexOf("pixel server") >= 0 || low.indexOf("pixeldrain") >= 0) return "PixelDrain";
  if (low.indexOf("gofile") >= 0) return "GoFile";
  if (low.indexOf("10gbps") >= 0) return "10Gbps";
  if (low.indexOf("buzzserver") >= 0) return "BuzzServer";
  if (low.indexOf("instant download") >= 0 || low.indexOf("instant dl") >= 0) return "Instant Download";
  if (low.indexOf("vegadrive") >= 0 || low.indexOf("v-drive") >= 0 || low.indexOf("skydrop") >= 0) return "V-Drive";
  if (low.indexOf("vcloud") >= 0 || low.indexOf("v-cloud") >= 0) return "V-Cloud";
  if (low.indexOf("g-direct") >= 0 || low.indexOf("gdirect") >= 0 || low.indexOf("fastdl") >= 0) return "G-Direct";
  if (low.indexOf("filepress") >= 0 || low.indexOf("filebee") >= 0) return "Filepress";
  if (h.indexOf(".r2.cloudflarestorage.com") >= 0) return "FSLv2";
  if (h.indexOf(".r2.dev") >= 0) return "FSL";
  if (h.indexOf("pixeldrain") >= 0) return "PixelDrain";
  if (h.indexOf("gpdl") >= 0) return "10Gbps";
  return "";
}

function vgCard(base, href, title, poster, qualityText) {
  var clean = vgCleanTitle(title);
  if (clean === "" || href === "") return null;
  var abs = vgAbs(base, href);
  var rel = vgRel(abs);
  var img = "";
  if (poster && poster.indexOf("http") === 0) {
    try { img = proxy.image(poster, base + "/"); } catch (e) { img = poster; }
  }
  return { title: clean, img: img, slug: rel, source: SOURCE_ID, url: abs };
}

function latest(page) {
  var p = (page === undefined || page === null || page === "") ? "1" : String(page);
  var base = vgLiveBase();
  var url = p !== "1" ? base + "/page/" + p + "/" : base + "/";
  var body = http.get(url);
  var out = [];
  if (!body) return out;
  var doc = load(body);
  var cards = doc("a[itemprop=itemListElement]");
  if (cards.length() === 0) cards = doc("div.movies-grid a");
  cards.each(function (i, el) {
    var href = el.attr("href") || "";
    var imgEl = el.find("img");
    var title = el.find(".poster-title").text() || "";
    if (title === "") title = imgEl.attr("alt") || "";
    var poster = imgEl.attr("src") || "";
    if (poster === "" || poster.indexOf("http") !== 0) poster = imgEl.attr("data-src") || "";
    var qualityText = el.find(".poster-quality").text() || "";
    void qualityText;
    var card = vgCard(base, href, title, vgPosterFromUrl(poster), "");
    if (card) out.push(card);
  });
  var seen = {}, uniq = [];
  out.forEach(function (c) {
    if (!seen[c.url]) { seen[c.url] = true; uniq.push(c); }
  });
  return uniq;
}

function search(query, page) {
  var q = String(query || "");
  if (q === "") return [];
  var p = (page === undefined || page === null || page === "") ? "1" : String(page);
  var base = vgLiveBase();
  var body = http.get(base + "/ts-search.php?q=" + utils.encode(q) + "&page=" + utils.encode(p));
  var out = [];
  if (!body) return out;
  var resp = null;
  try { resp = JSON.parse(body); } catch (e) { return out; }
  var hits = (resp && resp.hits) || [];
  for (var i = 0; i < hits.length; i++) {
    var d = ((hits[i] || {}).document) || {};
    var title = d.post_title || "";
    var permalink = d.permalink || "";
    var poster = d.post_thumbnail || "";
    if (typeof poster === "string" && poster.indexOf("http") !== 0) poster = "";
    var card = vgCard(base, permalink, title, vgPosterFromUrl(poster), "");
    if (card) out.push(card);
  }
  var seen = {}, uniq = [];
  out.forEach(function (c) {
    if (!seen[c.url]) { seen[c.url] = true; uniq.push(c); }
  });
  return uniq;
}

function vgCollectButtons(scopeSel, group) {
  if (!scopeSel) return;
  function push(href, label) {
    href = String(href || "").trim();
    label = String(label || "").replace(/\s+/g, " ").trim();
    if (href === "" || label === "") return;
    if (!/^https?:\/\//i.test(href)) return;
    if (VG_BUTTON_JUNK.test(href) || VG_BUTTON_JUNK.test(label)) return;
    if (/batch|zip\b|\.rar|\.7z/i.test(label)) return;
    if (!vgIsServerLink(href)) return;
    group.links.push([label, href]);
  }
  try {
    var selfHref = scopeSel.attr("href") || "";
    if (selfHref !== "") push(selfHref, scopeSel.text() || "");
  } catch (e) {}
  try {
    scopeSel.find("a[href]").each(function (j, a) {
      var href = a.attr("href") || "";
      var btn = a.find("button").text() || "";
      push(href, btn !== "" ? btn : (a.text() || ""));
    });
  } catch (e) {}
}

function vgParseDetail(html) {
  var doc = load(html);
  // Download-button scope is resolved per-candidate below (entry-content,
  // post-content, main, article) — the live theme nests them differently.

  var rawTitle = "";
  try {
    doc("h3").each(function (i, s) {
      if (rawTitle !== "") return;
      var t = String(s.text() || "").replace(/\s+/g, " ").trim();
      if (/download/i.test(t)) rawTitle = t;
    });
  } catch (e) {}
  if (rawTitle === "") {
    try { rawTitle = doc("title").text() || ""; } catch (e) {}
    rawTitle = String(rawTitle).split("~")[0].split("–")[0].trim();
  }
  var title = vgCleanTitle(rawTitle);
  if (title === "") return null;

  var poster = "";
  try {
    var og = doc("meta[property=og:image]").attr("content") || "";
    if (og !== "") poster = vgPosterFromUrl(og);
  } catch (e) {}
  if (poster === "") {
    var mOg = String(html || "").match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i);
    if (mOg) poster = vgPosterFromUrl(mOg[1]);
  }

  var year = "";
  var ym = String(rawTitle).match(/\((19\d{2}|20\d{2})\)/);
  if (ym) year = ym[1];

  var imdbId = "";
  var im = String(html || "").match(/imdb\.com\/title\/(tt\d+)/i);
  if (im) imdbId = im[1];

  var rating = "N/A";
  var rm = String(html || "").match(/IMDb\s*(?:Rating)?\s*[:\-]?\s*(\d(?:\.\d)?)/i);
  if (rm) rating = rm[1];

  var plot = "";
  try {
    doc("h3,h4").each(function (i, s) {
      if (plot !== "") return;
      if (/synopsis|plot/i.test(s.text() || "")) {
        var nx = null;
        try { nx = s.next(); } catch (e) { nx = null; }
        if (nx && nx.length() > 0) plot = (nx.text() || "").trim();
      }
    });
  } catch (e) {}

  var tags = [];
  try {
    doc("h3,h4").each(function (i, s) {
      if (tags.length > 0) return;
      if (/movie info|series info/i.test(s.text() || "")) {
        var sib = null;
        try { sib = s.next(); } catch (e) { sib = null; }
        var steps = 0;
        while (sib && sib.length() > 0 && steps < 8) {
          var text = String(sib.text() || "").replace(/\s+/g, " ").trim();
          if (/synopsis/i.test(text)) break;
          var fields = ["Language", "Quality", "Format", "Subtitle", "Genre"];
          for (var f = 0; f < fields.length; f++) {
            var fm = text.match(new RegExp(fields[f] + "\\s*:?\\s*([^|]{1,40})", "i"));
            if (fm) {
              var v = String(fm[1] || "").trim();
              if (v !== "" && v.length < 40) tags.push(v);
            }
          }
          if (tags.length > 6) break;
          try { sib = sib.next(); } catch (e) { sib = null; }
          steps++;
        }
      }
    });
  } catch (e) {}
  var seenT = {}, uniqT = [];
  tags.forEach(function (t) { if (!seenT[t]) { seenT[t] = true; uniqT.push(t); } });
  tags = uniqT.slice(0, 5);

  var seasons = [];
  var movieGroups = [];
  var skipHead = /info|synopsis|screenshot|comment|winding/i;
  function seasonNumOf(text) {
    var m = String(text || "").match(/season\s*(\d{1,2})/i) || String(text || "").match(/part\s*(\d{1,2})/i) || String(text || "").match(/\bS(\d{1,2})\b/);
    if (!m) return null;
    var n = parseInt(m[1], 10);
    return isNaN(n) ? 1 : n;
  }
  function blockForIn(arr, num, label) {
    for (var i = 0; i < arr.length; i++) if (arr[i].number === num) return arr[i];
    var b = { title: label, number: num, groups: [] };
    arr.push(b);
    return b;
  }
  function isQuality(text) { return /(480p|720p|1080p|2160p|4K|60FPS)/i.test(String(text || "")); }

  function walkScopeInto(cEl, out) {
    var headerPos = {};
    try {
      cEl.children("h1,h2,h3,h4,h5").each(function (hi, hel) {
        var idx = -1;
        try { idx = hel.prevAll().length(); } catch (e) { idx = -1; }
        if (idx >= 0) headerPos[idx] = hel.text() || "";
      });
    } catch (e) {}
    var openSeason = null;
    var currentGroup = null;
    try {
      cEl.children().each(function (idx, child) {
        if (headerPos[idx] !== undefined) {
          currentGroup = null;
          var label = String(headerPos[idx] || "").replace(/\s+/g, " ").trim();
          if (label === "" || skipHead.test(label)) return;
          if (/download/i.test(label)) return;
          var num = seasonNumOf(label);
          var hasQ = isQuality(label);
          if (num !== null && hasQ) {
            var block = blockForIn(out.seasons, num, label);
            var g = { label: label, links: [] };
            block.groups.push(g);
            currentGroup = g;
            openSeason = null;
          } else if (num !== null) {
            openSeason = blockForIn(out.seasons, num, label);
          } else if (hasQ) {
            var g2 = { label: label, links: [] };
            if (openSeason) openSeason.groups.push(g2);
            else out.movieGroups.push(g2);
            currentGroup = g2;
          }
          return;
        }
        if (currentGroup) vgCollectButtons(child, currentGroup);
      });
    } catch (e) {}
  }

  function vgCountLinks(box) {
    var n = 0;
    (box.movieGroups || []).forEach(function (g) { n += ((g.links || []).length); });
    (box.seasons || []).forEach(function (s) { ((s.groups || [])).forEach(function (g) { n += ((g.links || []).length); }); });
    return n;
  }

  // The download buttons live in whichever subtree the theme uses
  // (.entry-content, .post-content, main, or article — main on the live
  // vegamoviez.cv theme). Walk every candidate and keep the richest one.
  var scopeSels = [".entry-content", ".post-content", "main", "article"];
  var bestBox = null, bestN = -1;
  for (var sci = 0; sci < scopeSels.length; sci++) {
    var box = { seasons: [], movieGroups: [] };
    var cnt = 0;
    try {
      var scope = doc(scopeSels[sci]);
      try { cnt = scope.length(); } catch (e) { cnt = 0; }
      if (cnt > 0) {
        scope.each(function (ci, cEl) { walkScopeInto(cEl, box); });
      }
    } catch (e) {}
    var bn = vgCountLinks(box);
    if (bn > bestN) { bestN = bn; bestBox = box; }
  }
  if (bestBox && bestN > 0) {
    seasons = bestBox.seasons;
    movieGroups = bestBox.movieGroups;
  } else {
    // Nothing anywhere — rescan all headings globally, collecting only
    // within each heading's parent up to the next heading (hard stop, no
    // bleed into the following quality section).
    seasons = [];
    movieGroups = [];
    try {
      doc("h1,h2,h3,h4,h5").each(function (i, head) {
        var label = String(head.text() || "").replace(/\s+/g, " ").trim();
        if (label === "" || skipHead.test(label)) return;
        if (/download/i.test(label)) return;
        var num = seasonNumOf(label);
        var hasQ = isQuality(label);
        var g = null;
        if (num !== null && hasQ) {
          var b = blockForIn(seasons, num, label);
          g = { label: label, links: [] };
          b.groups.push(g);
        } else if (num !== null) {
          blockForIn(seasons, num, label);
          return;
        } else if (hasQ) {
          g = { label: label, links: [] };
          movieGroups.push(g);
        } else {
          return;
        }
        var par = null;
        try { par = head.parent(); } catch (e) { par = null; }
        if (!par) return;
        var hpos = {};
        try {
          par.children("h1,h2,h3,h4,h5").each(function (hi, hel) {
            var ix = -1;
            try { ix = hel.prevAll().length(); } catch (e) { ix = -1; }
            if (ix >= 0) hpos[ix] = true;
          });
        } catch (e) {}
        var myIx = -1;
        try { myIx = head.prevAll().length(); } catch (e) { myIx = -1; }
        var stopped = false;
        try {
          par.children().each(function (idx, child) {
            if (stopped) return;
            if (idx <= myIx) return;
            if (hpos[idx] !== undefined) { stopped = true; return; }
            vgCollectButtons(child, g);
          });
        } catch (e) {}
      });
    } catch (e) {}
  }

  function cleanGroups(list) {
    var out = [];
    (list || []).forEach(function (g) {
      var seen = {}, urls = [];
      (g.links || []).forEach(function (pair) {
        var href = pair[1];
        if (!seen[href]) { seen[href] = true; urls.push(pair); }
      });
      if (urls.length > 0) out.push({ label: g.label, links: urls });
    });
    return out;
  }
  movieGroups = cleanGroups(movieGroups);
  var keptSeasons = [];
  seasons.forEach(function (s) {
    var gs = cleanGroups(s.groups);
    if (gs.length > 0) keptSeasons.push({ title: s.title, number: s.number, groups: gs });
  });
  keptSeasons.sort(function (a, b) { return a.number - b.number; });

  var isSeries = keptSeasons.length > 0 ||
    (movieGroups.length === 0 && vgLooksLikeSeries(title)) ||
    vgLooksLikeSeries(rawTitle);

  var infoTags = [];
  tags.forEach(function (t) { infoTags.push({ name: t, slug: t }); });

  return {
    title: title, rawTitle: rawTitle, poster: poster, year: year, plot: plot,
    imdbId: imdbId, rating: rating, infoTags: infoTags,
    isSeries: isSeries, movieGroups: movieGroups, seasons: keptSeasons
  };
}

function info(slug, page, limit) {
  slug = String(slug || "");
  var base = vgLiveBase();
  var pageUrl = /^https?:\/\//i.test(slug) ? vgToLive(slug) : base + (slug.charAt(0) === "/" ? slug : "/" + slug);
  var rel = vgRel(/^https?:\/\//i.test(slug) ? slug : pageUrl);
  var data = {
    title: "", slug: rel, img: "", url: pageUrl, year: "", rating: "N/A",
    type: "", creator: "", source: SOURCE_ID, alternativeTitle: "",
    status: "", desc: "", tags: [], episodes: [],
    totalEpisodes: 0, totalPages: 0, currentPage: 0
  };
  var body = http.get(pageUrl);
  if (!body) {
    data.title = vgHumanize(rel);
    return data;
  }
  var detail = vgParseDetail(body);
  if (!detail) {
    data.title = vgHumanize(rel);
    return data;
  }
  data.title = detail.title;
  data.img = detail.poster ? (function () { try { return proxy.image(detail.poster, base + "/"); } catch (e) { return detail.poster; } })() : "";
  data.desc = detail.plot || "";
  data.year = detail.year || "";
  data.rating = detail.rating || "N/A";
  data.tags = detail.infoTags || [];

  function seasonOfUrl(u) {
    var m = String(u || "").match(/season\s*-?\s*0*(\d{1,2})/i);
    return m ? parseInt(m[1], 10) : null;
  }

  if (detail.isSeries) {
    data.type = "series";
    var seasons = detail.seasons;
    if (seasons.length === 0) {
      var fb = seasonOfUrl(pageUrl) || 1;
      seasons = [{ title: detail.title, number: fb, groups: detail.movieGroups }];
    }
    var eps = [];
    for (var si = 0; si < seasons.length; si++) {
      var season = seasons[si];
      var groups = (season.groups || []).map(function (g) {
        return { label: g.label, urls: g.links.map(function (p) { return p[1]; }) };
      }).filter(function (g) { return g.urls.length > 0; });
      if (groups.length === 0) continue;
      var probeUrl = null;
      for (var gi = 0; gi < groups.length && !probeUrl; gi++) {
        if (groups[gi].urls.length > 0) probeUrl = groups[gi].urls[0];
      }
      var numbers = [];
      if (probeUrl) {
        try {
          var dp = vgFetchDrivePage(probeUrl);
          if (dp && dp.episodes) {
            for (var k in dp.episodes) {
              var n = parseInt(k, 10);
              if (!isNaN(n)) numbers.push(n);
            }
            numbers.sort(function (a, b) { return a - b; });
          }
        } catch (e) {}
      }
      if (numbers.length === 0) {
        eps.push({
          ep: "S" + season.number + ":E1", title: "Season " + season.number + " Pack",
          by: "", createdAt: "", url: pageUrl,
          epId: JSON.stringify({ groups: groups, season: season.number, episode: null })
        });
      } else {
        numbers.forEach(function (n) {
          eps.push({
            ep: "S" + season.number + ":E" + n, title: "Episode " + n,
            by: "", createdAt: "", url: pageUrl,
            epId: JSON.stringify({ groups: groups, season: season.number, episode: n })
          });
        });
      }
    }
    eps.sort(function (a, b) {
      function k(ep) {
        var m = String(ep || "").match(/^S(\d+):E(\d+)$/);
        return m ? [parseInt(m[1], 10), parseInt(m[2], 10)] : [0, 0];
      }
      var ka = k(a.ep), kb = k(b.ep);
      if (ka[0] !== kb[0]) return kb[0] - ka[0];
      return kb[1] - ka[1];
    });
    data.episodes = eps;
  } else {
    data.type = "movie";
    var mgroups = (detail.movieGroups || []).map(function (g) {
      return { label: g.label, urls: g.links.map(function (p) { return p[1]; }) };
    }).filter(function (g) { return g.urls.length > 0; });
    if (mgroups.length > 0) {
      data.episodes = [{
        ep: "1", title: "", by: "", createdAt: "", url: pageUrl,
        epId: JSON.stringify({ groups: mgroups, season: null, episode: null })
      }];
    }
  }
  return data;
}

function vgFetchDrivePage(url) {
  var u = vgToLive(String(url || ""));
  if (u === "") return null;
  var ckey = "drive:" + u;
  try {
    var hit = cache.get(ckey);
    if (hit && typeof hit === "object" && (hit.servers || hit.episodes)) return hit;
  } catch (e) {}
  var body = http.get(u, { headers: { Referer: "https://nexdrive.beer/" } });
  if (!body) {
    try { body = http.get(u); } catch (e) { body = ""; }
  }
  if (!body) return null;
  if (/file (is )?deleted|not found/i.test(body)) return null;
  var page = vgParseDrivePage(body);
  if (!page) return null;
  try { cache.set(ckey, page, 300); } catch (e) {}
  return page;
}

function vgParseDrivePage(html) {
  var doc = load(html);
  var scope = doc(".entry");
  try { if (scope.length() === 0) scope = doc("article"); } catch (e) {}
  try { if (scope.length() === 0) scope = doc(".post-inner"); } catch (e) {}
  var useRoot = false;
  try { if (scope.length() === 0) useRoot = true; } catch (e) { useRoot = true; }
  var scopeFind = useRoot ? doc : scope;

  var servers = [];
  var seenS = {};
  function pushServer(label, href) {
    href = String(href || "").trim();
    label = String(label || "").replace(/\s+/g, " ").trim();
    if (href === "" || label === "") return;
    if (!/^https?:\/\//i.test(href)) return;
    if (VG_BUTTON_JUNK.test(href) || VG_BUTTON_JUNK.test(label)) return;
    if (/batch|zip\b/i.test(label)) return;
    if (!vgIsServerLink(href)) return;
    if (!seenS[href]) { seenS[href] = true; servers.push([label, href]); }
  }
  try {
    scopeFind.find("a[href]").each(function (i, a) {
      var href = a.attr("href") || "";
      var btn = "";
      try { btn = a.find("button").text() || ""; } catch (e) {}
      pushServer(btn !== "" ? btn : (a.text() || ""), href);
    });
  } catch (e) {}

  var episodes = {};
  try {
    scopeFind.find("h3,h4,h5").each(function (i, head) {
      var text = head.text() || "";
      var m = String(text).match(/episodes?\s*:?\s*0*(\d{1,3})/i);
      if (!m) return;
      var num = parseInt(m[1], 10);
      if (isNaN(num) || episodes[num]) return;
      var tmp = { links: [] };
      var sib = null;
      try { sib = head.next(); } catch (e) { sib = null; }
      var steps = 0;
      while (sib && sib.length() > 0 && steps < 8) {
        var before = tmp.links.length;
        vgCollectButtons(sib, tmp);
        // stop if next header likely: if sibling contains h3 text and no links collected, continue a bit
        try { sib = sib.next(); } catch (e) { sib = null; }
        steps++;
        if (tmp.links.length > before) {
          // keep collecting episode buttons, but cap steps
        }
      }
      if (tmp.links.length > 0) episodes[num] = tmp.links;
    });
  } catch (e) {}
  return { servers: servers, episodes: episodes };
}

function vgPixelApi(href) {
  var id = String(href || "").split("?")[0].split("#")[0].split("/").pop() || "";
  var o = vgOrigin(href);
  return (o !== "" ? o : vgLiveBase()) + "/api/file/" + id;
}

function vgVcloudTarget(url) {
  var u = vgToLive(url);
  var first = "";
  try {
    var r = http.fetch(u, { headers: { "User-Agent": VG_UA, Cookie: "xla=s4t" } });
    if (r && r.body) first = r.body;
  } catch (e) { first = ""; }
  if (!first) {
    first = http.get(u, { headers: { "User-Agent": VG_UA, Cookie: "xla=s4t" } });
  }
  if (!first) return "";
  var m = first.match(/var\s+url\s*=\s*atob\s*\(\s*atob\s*\(\s*['"]([^'"]+)['"]/);
  var target = "";
  if (m) target = vgDoubleAtob(first);
  if (target === "") {
    var pm = first.match(/var\s+url\s*=\s*['"]([^'"]+)['"]/);
    if (pm && pm[1].indexOf("http") === 0) target = pm[1];
  }
  if (target === "") {
    var hopM = first.match(/<div[^>]*class=["'][^"']*main[^"']*["'][\s\S]*?<h4[^>]*>[\s\S]*?<a[^>]+href=["']([^"']+)["']/i);
    if (hopM) {
      var hop = hopM[1];
      var hopUrl = /^https?:\/\//i.test(hop) ? hop : vgOrigin(u) + hop;
      var second = http.get(hopUrl, { headers: { "User-Agent": VG_UA, Cookie: "xla=s4t", Referer: vgOrigin(u) } });
      if (second) target = vgDoubleAtob(second);
    }
  }
  if (target.indexOf("http") !== 0) return "";
  return target;
}

function vgFastdlDirect(url) {
  var body = http.get(String(url || ""));
  if (!body) return "";
  var m = body.match(/var\s+reurl\s*=\s*"([^"]+)"/);
  var reurl = m ? m[1] : "";
  if (reurl === "") {
    var m2 = body.match(/'(https:\/\/fastdl[^']*dl\.php\?link=[^']+)'/);
    if (m2) reurl = m2[1];
  }
  if (reurl === "") return "";
  var carrier = reurl;
  var rm = reurl.match(/[?&]r=([A-Za-z0-9+/=_-]+)/);
  if (rm) {
    var wrapped = rm[1];
    while (wrapped.length % 4 !== 0) wrapped += "=";
    var dec = vgB64Once(wrapped);
    if (dec !== "") carrier = dec;
  }
  var em = carrier.match(/link=(https?:\/\/[^&"']+)/);
  if (!em) return "";
  var direct = em[1];
  try { direct = decodeURIComponent(direct); } catch (e) {}
  return direct.indexOf("http") === 0 ? direct : "";
}

function vgGpdlDirect(url) {
  var cur = String(url || "");
  for (var i = 0; i < 5; i++) {
    var res = null;
    try {
      res = http.fetch(cur, { redirect: "manual", headers: { "User-Agent": VG_UA } });
    } catch (e) { res = null; }
    if (!res || res.status === 0) break;
    var loc = (res.headers && (res.headers.location || res.headers.Location)) || "";
    if (loc === "" || res.status < 300 || res.status > 308) break;
    cur = /^https?:\/\//i.test(loc) ? loc : vgOrigin(cur) + loc;
  }
  var parts = String(cur).split("?").length > 1 ? String(cur).split("?")[1].split("&") : [];
  for (var j = 0; j < parts.length; j++) {
    var kv = parts[j].split("=");
    if (kv[0] === "link" && kv[1]) {
      var v = kv.slice(1).join("=");
      try { v = decodeURIComponent(v); } catch (e) {}
      if (v.indexOf("http") === 0) return v;
    }
  }
  return "";
}

function vgFilepressTask(id, method, base) {
  try {
    var body = http.post(base + "/api/file/downlaod/",
      JSON.stringify({ captchaValue: "", id: id, method: method }),
      { headers: { "Content-Type": "application/json", Accept: "application/json", Origin: base, "User-Agent": VG_UA } });
    if (!body) return "";
    var p = JSON.parse(body);
    if (!p || !p.status) return "";
    return typeof p.data === "string" ? p.data : "";
  } catch (e) {
    return "";
  }
}

function vgFilepressFinal(taskId, base) {
  try {
    var body = http.post(base + "/api/file/downlaod2/",
      JSON.stringify({ captchaValue: null, id: taskId, method: "indexDownlaod" }),
      { headers: { "Content-Type": "application/json", Accept: "application/json", Origin: base, "User-Agent": VG_UA } });
    if (!body) return "";
    var p = JSON.parse(body);
    if (!p || !p.status) return "";
    var d = p.data;
    if (typeof d === "string" && d.indexOf("http") === 0) return d;
    if (d && typeof d.length === "number") {
      for (var i = 0; i < d.length; i++) {
        if (typeof d[i] === "string" && d[i].indexOf("http") === 0) return d[i];
      }
    }
    return "";
  } catch (e) {
    return "";
  }
}

function vgFilepressDirect(url) {
  var m = String(url || "").match(/\/file\/([a-f0-9]{16,40})/i);
  if (!m) return "";
  var id = m[1];
  var bases = ["https://new4.filepress.lat", "https://filebee.xyz"];
  for (var i = 0; i < bases.length; i++) {
    var task = vgFilepressTask(id, "indexDownlaod", bases[i]);
    if (task !== "" && /^[a-f0-9]{16,40}$/i.test(task)) {
      var fin = vgFilepressFinal(task, bases[i]);
      if (fin !== "") return fin;
    }
  }
  return "";
}

function vgGofileDirect(url) {
  try {
    var code = String(url || "").split("/").pop().split("#")[0].split("?")[0];
    if (!code) return "";
    var api = "https://api.gofile.io";
    var tb = http.post(api + "/accounts", "{}", { headers: { "Content-Type": "application/json", "User-Agent": VG_UA } });
    if (!tb) return "";
    var token = ((JSON.parse(tb) || {}).data || {}).token || "";
    if (!token) return "";
    var wt = "";
    var gj = http.get(api + "/dist/js/global.js");
    if (gj) {
      var wm = gj.match(/appdata\.wt\s*=\s*["']([^"']+)["']/);
      if (wm) wt = wm[1];
    }
    var contentUrl = wt === "" ? api + "/contents/" + code + "?wt=" + token : api + "/contents/" + code + "?wt=" + wt;
    var cb = http.get(contentUrl, { headers: { Authorization: "Bearer " + token, "User-Agent": VG_UA } });
    if (!cb) return "";
    var children = (((JSON.parse(cb) || {}).data) || {}).children || null;
    if (!children) return "";
    var best = "", bestSize = -1;
    for (var k in children) {
      var ch = children[k] || {};
      var nm = ch.name || "";
      if (/\.(zip|rar|7z)\s*$/i.test(nm)) continue;
      var link = ch.link || "";
      if (link.indexOf("http") !== 0) continue;
      var sz = ch.size || 0;
      if (sz >= bestSize) { bestSize = sz; best = link; }
    }
    return best;
  } catch (e) {
    return "";
  }
}

function vgVegadriveSkydrop(url) {
  try {
    var u = String(url || "");
    var pageBody = http.get(u, { headers: { "User-Agent": VG_UA, Referer: "https://nexdrive.beer/" } });
    if (!pageBody) return "";
    var base = vgOrigin(u);
    var token = u.split("/s/").length > 1 ? u.split("/s/")[1].split("?")[0].split("#")[0].split("/d/")[0].split("/")[0] : "";
    if (token === "" || token === u) return "";
    var gate = null;
    try {
      gate = http.fetch(base + "/d/" + token + "/skydrop", { headers: { "User-Agent": VG_UA, Referer: base + "/s/" + token } });
    } catch (e) { gate = null; }
    var gbody = (gate && gate.body) || "";
    if (!gbody) gbody = http.get(base + "/d/" + token + "/skydrop", { headers: { "User-Agent": VG_UA, Referer: base + "/s/" + token } });
    if (!gbody) return "";
    var cookies = "";
    try {
      var sc = (gate && gate.headers && gate.headers["set-cookie"]) || "";
      String(sc).split("\n").forEach(function (line) {
        var pair = String(line || "").split(";")[0].trim();
        if (pair.indexOf("=") > 0) cookies += (cookies ? "; " : "") + pair;
      });
    } catch (e) {}
    var pm = String(gbody).match(/["']([^"']*__vega_bridge\/prepare\/[^"']+)["']/);
    if (!pm) return "";
    var prepareUrl = pm[1].split("\\/").join("/");
    var cheaders = { "User-Agent": VG_UA, Accept: "application/json", Referer: base + "/d/" + token + "/skydrop" };
    if (cookies !== "") cheaders.Cookie = cookies;
    for (var i = 0; i < 2; i++) {
      var res = null;
      try { res = http.fetch(prepareUrl, { headers: cheaders }); } catch (e) { res = null; }
      if (!res || res.status !== 200) break;
      break;
    }
    var dl = null;
    try {
      dl = http.fetch(base + "/download-link/" + token + "/skydrop", { headers: cheaders });
    } catch (e) { dl = null; }
    var dbody = (dl && dl.body) || "";
    if (!dbody) return "";
    try {
      var p = JSON.parse(dbody);
      var link = p.download_url || "";
      return link.indexOf("http") === 0 ? link : "";
    } catch (e) {
      return "";
    }
  } catch (e) {
    return "";
  }
}

function vgAddServer(out, seen, name, href) {
  if (!href || href.indexOf("http") !== 0) return;
  if (seen[href]) return;
  seen[href] = true;
  if (name === "10Gbps") {
    var d = vgGpdlDirect(href);
    out.push({ name: name, url: d !== "" ? d : href });
  } else if (name === "GoFile") {
    var g = vgGofileDirect(href);
    if (g !== "") out.push({ name: name, url: g });
  } else if (name === "PixelDrain") {
    out.push({ name: name, url: vgPixelApi(href) });
  } else {
    out.push({ name: name, url: href });
  }
}

function vgVcloudServers(url) {
  var out = [];
  var seen = {};
  var target = vgVcloudTarget(url);
  if (target === "") return out;
  var page = http.get(target, { headers: { "User-Agent": VG_UA, Cookie: "xla=s4t", Referer: vgOrigin(target) } });
  if (!page) return out;
  var doc = load(page);
  doc("a[href]").each(function (i, a) {
    var href = (a.attr("href") || "").trim();
    if (href === "" || href.indexOf("http") !== 0) return;
    if (VG_BUTTON_JUNK.test(href)) return;
    var label = String(a.text() || "").replace(/\s+/g, " ").trim();
    if (label === "") return;
    var name = vgServerNameOf(label, href);
    if (!name) return;
    vgAddServer(out, seen, name, href);
  });
  var pm = String(page).match(/var\s+pxl\s*=\s*["']([^"']+)["']/);
  if (pm && pm[1].indexOf("http") === 0 && pm[1].indexOf("pixeldrain") >= 0) {
    vgAddServer(out, seen, "PixelDrain", pm[1]);
  }
  return out;
}

function vgHubcloudServers(url) {
  var out = [];
  var seen = {};
  var body = http.get(String(url || ""));
  if (!body) return out;
  var doc = load(body);
  var header = "";
  try { header = (doc("div.card-header").text() || "").trim(); } catch (e) {}
  if (/\.(zip|rar|7z)\s*$/i.test(header)) return out;
  var gen = "";
  try {
    doc("a.btn,a[download]").each(function (i, a) {
      if (gen !== "") return;
      if (/generate/i.test(a.text() || "")) gen = a.attr("href") || "";
    });
  } catch (e) {}
  if (gen === "") return out;
  var genUrl = /^https?:\/\//i.test(gen) ? gen : vgOrigin(url) + gen;
  var gbody = http.get(genUrl, { headers: { "User-Agent": VG_UA, Referer: String(url || "") } });
  if (!gbody) return out;
  var gdoc = load(gbody);
  gdoc("a[href]").each(function (i, a) {
    var href = (a.attr("href") || "").trim();
    if (href === "" || href.indexOf("http") !== 0) return;
    if (VG_BUTTON_JUNK.test(href)) return;
    var label = String(a.text() || "").replace(/\s+/g, " ").trim();
    if (label === "") return;
    var name = vgServerNameOf(label, href);
    if (!name) return;
    vgAddServer(out, seen, name, href);
  });
  return out;
}

function vgDirectServer(href) {
  var h = String(href || "").toLowerCase();
  if (h.indexOf(".r2.cloudflarestorage.com") >= 0) return [{ name: "FSLv2", url: href }];
  if (h.indexOf(".r2.dev") >= 0) return [{ name: "FSL", url: href }];
  if (h.indexOf("pixeldrain") >= 0) return [{ name: "PixelDrain", url: vgPixelApi(href) }];
  if (h.indexOf("buzzserver") >= 0) return [{ name: "BuzzServer", url: href }];
  if (h.indexOf("10gbps") >= 0) {
    var d = vgGpdlDirect(href);
    if (d !== "") return [{ name: "10Gbps", url: d }];
  }
  return [];
}

function vgResolve(href) {
  var u = String(href || "").trim();
  if (u === "" || u.indexOf("http") !== 0 || vgDeadHost(u)) return [];
  var host = "";
  try { host = (vgOrigin(u).split("://")[1] || "").toLowerCase(); } catch (e) { host = u.toLowerCase(); }
  try {
    if (host.indexOf("vcloud") >= 0) return vgVcloudServers(u);
    if (host.indexOf("vegadrive") >= 0) {
      var v = vgVegadriveSkydrop(u);
      if (v !== "") return [{ name: "V-Drive", url: v }];
      return [];
    }
    if (host.indexOf("fastdl") >= 0) {
      var f = vgFastdlDirect(u);
      if (f !== "") return [{ name: "G-Direct", url: f }];
      return [];
    }
    if (host.indexOf("filebee") >= 0 || host.indexOf("filepress") >= 0 || host.indexOf("fpgo") >= 0) {
      var fp = vgFilepressDirect(u);
      if (fp !== "") return [{ name: "Filepress", url: fp }];
      return [];
    }
    if (host.indexOf("gofile") >= 0) {
      var gf = vgGofileDirect(u);
      if (gf !== "") return [{ name: "GoFile", url: gf }];
      return [];
    }
    if (host.indexOf("gpdl") >= 0) {
      var gd = vgGpdlDirect(u);
      if (gd !== "") return [{ name: "10Gbps", url: gd }];
      return [];
    }
    if (host.indexOf("hubcloud") >= 0) {
      var ex = null;
      try { ex = proxy.video("hubcloud", u); } catch (e) { ex = null; }
      if (ex && ex.source && ex.source.length > 0) {
        var mapped = [];
        ex.source.forEach(function (s) {
          var nm = vgServerNameOf(s.name || "", s.url || "") || "HubCloud";
          mapped.push({ name: nm, url: s.url });
        });
        return mapped;
      }
      return vgHubcloudServers(u);
    }
    var direct = vgDirectServer(u);
    if (direct.length > 0) return direct;
    return [];
  } catch (e) {
    return [];
  }
}

function vgTargetsOf(page, episode) {
  if (!page) return [];
  if (episode !== null && episode !== undefined) {
    if (page.episodes && page.episodes[episode]) return page.episodes[episode];
    if (page.episodes && Object.keys(page.episodes).length === 0) return page.servers || [];
    return [];
  }
  return page.servers || [];
}

function watch(epId, slugParam) {
  epId = String(epId === undefined || epId === null ? "" : epId);
  var slug = String(slugParam || "");
  var data = {
    title: vgHumanize(slug), slug: slug, url: epId, thumbnail: "",
    source: SOURCE_ID, streams: [], subtitles: []
  };
  var groups = null;
  var season = null, episode = null;
  var legacyUrls = [];
  if (epId !== "") {
    try {
      var parsed = JSON.parse(epId);
      if (parsed && typeof parsed === "object" && Array.isArray(parsed.groups)) {
        groups = parsed.groups;
        season = (parsed.season === undefined ? null : parsed.season);
        episode = (parsed.episode === undefined ? null : parsed.episode);
      }
    } catch (e) {
      groups = null;
    }
    if (!groups) {
      epId.split(",").forEach(function (part) {
        var t = String(part || "").trim();
        if (t !== "") legacyUrls.push(t);
      });
    }
  }

  function pushStream(url, name, quality, type) {
    if (!url || url.indexOf("http") !== 0) return;
    for (var i = 0; i < data.streams.length; i++) {
      if (data.streams[i].url === url) return;
    }
    data.streams.push({ url: url, name: name, quality: quality, type: type });
  }

  function pushResolved(server, tier, lang, dv) {
    var extras = "";
    if (lang) extras += " [" + lang + "]";
    if (dv) extras += " [DV]";
    var name = tier > 0 ? server.name + " " + tier + "p" + extras : server.name + extras;
    var q = tier > 0 ? tier + "p" : "HD";
    pushStream(server.url, name, q, "mp4");
  }

  if (groups) {
    var driveCache = {};
    function driveOf(u) {
      if (driveCache[u]) return driveCache[u];
      var p = null;
      try { p = vgFetchDrivePage(u); } catch (e) { p = null; }
      driveCache[u] = p;
      return p;
    }
    for (var gi = 0; gi < groups.length; gi++) {
      var g = groups[gi] || {};
      var tier = vgQualityOf(g.label || "");
      var lang = vgLangTagOf(g.label || "");
      var dv = vgDvEncode(g.label || "");
      var urls = (g.urls || []).filter(function (x, idx, arr) { return arr.indexOf(x) === idx; });
      for (var ui = 0; ui < urls.length; ui++) {
        var page = driveOf(urls[ui]);
        if (!page) continue;
        var targets = vgTargetsOf(page, episode);
        for (var ti = 0; ti < targets.length; ti++) {
          var href = targets[ti][1];
          if (/nexdrive/i.test(String(href || ""))) {
            var nested = driveOf(href);
            if (!nested) continue;
            var inner = vgTargetsOf(nested, episode);
            for (var ni = 0; ni < inner.length; ni++) {
              var servers = [];
              try { servers = vgResolve(inner[ni][1]); } catch (e) { servers = []; }
              for (var si = 0; si < servers.length; si++) pushResolved(servers[si], tier, lang, dv);
            }
          } else {
            var servers2 = [];
            try { servers2 = vgResolve(href); } catch (e) { servers2 = []; }
            if (servers2.length === 0) {
              var m = String(href).match(/(1080p|720p|480p|2160p|4K)/i);
              pushStream(href, "Direct Link", m ? m[1].toUpperCase() : (tier > 0 ? tier + "p" : "HD"), "direct");
            } else {
              for (var sj = 0; sj < servers2.length; sj++) pushResolved(servers2[sj], tier, lang, dv);
            }
          }
        }
      }
      if (data.streams.length >= 30) break;
    }
  } else {
    legacyUrls.forEach(function (rawUrl) {
      var lower = String(rawUrl).toLowerCase();
      if (lower.indexOf("vcloud") >= 0 || lower.indexOf("hubcloud") >= 0 || vgIsServerLink(rawUrl)) {
        var servers = [];
        try { servers = vgResolve(rawUrl); } catch (e) { servers = []; }
        if (servers.length === 0) {
          try {
            var ex = proxy.video("hubcloud", rawUrl);
            if (ex && ex.source && ex.source.length > 0) {
              ex.source.forEach(function (s) { pushStream(s.url, s.name || "HubCloud", s.quality || s.name || "HD", s.type || "mp4"); });
              return;
            }
          } catch (e) {}
          var m = String(rawUrl).match(/(1080p|720p|480p|2160p|4K)/i);
          pushStream(rawUrl, "Direct Link", m ? m[1].toUpperCase() : "HD", "direct");
        } else {
          servers.forEach(function (sv) { pushStream(sv.url, sv.name, "HD", "mp4"); });
        }
      } else {
        try {
          var ex2 = proxy.video("hubcloud", rawUrl);
          if (ex2 && ex2.source && ex2.source.length > 0) {
            ex2.source.forEach(function (s) { pushStream(s.url, s.name || "HubCloud", s.quality || s.name || "HD", s.type || "mp4"); });
            return;
          }
        } catch (e) {}
        var m2 = String(rawUrl).match(/(1080p|720p|480p|2160p|4K)/i);
        pushStream(rawUrl, "Direct Link", m2 ? m2[1].toUpperCase() : "HD", "direct");
      }
    });
  }
  return data;
}
