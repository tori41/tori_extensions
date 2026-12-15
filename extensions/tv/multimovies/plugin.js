// Multimovies plugin for Tori API (goja host).
// Ported from Cloudstream MultimoviesProvider (com.laddu100):
// MultimoviesProvider.kt + MMSources.kt (Vidrift/Vidout/Vidsync/Bingr/Filmu/Vidbolt)
// + MMModiplay.kt (MMCineverse) + MMIqsmart.kt + MMFilemoon.kt.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Coverage (v1): catalog latest/search/filter, series+movie info with
// season/ep_range fan-out, watch via vidout/vidsync/vidrift/bingr/filmu/
// vidbolt/generic-m3u8. modiplay (MMCineverse), iqsmart/filesforever and
// bysetayico/filemoon are skipped with a log line (AES-CBC/GCM + P-256/ECDSA
// PoW flow has no host bridge yet). watch never returns zero streams when an
// extractor yields nothing — it falls back to a direct-link entry.

var MM_FALLBACKS = [
  "https://m1.multimovies.bar",
  "https://multimovies.garden",
  "https://m1.multimovies.courses"
];

var MM_UA = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
// jsDelivr GitHub mirror: raw.githubusercontent.com stalls ~21s via the
// Go host transport (curl/node: 0.4s), jsDelivr serves identical files fast.
var MM_VIDOUT_RAW = "https://cdn.jsdelivr.net/gh/Watchout2025/api@main";
var MM_BINGR_SERVERS = [
  { id: "s40", name: "Aphelion" },
  { id: "s70", name: "Polaris" },
  { id: "s62", name: "Bastion" },
  { id: "s63", name: "Hallyu" },
  { id: "s30", name: "Nova" },
  { id: "s60", name: "Vertex" },
  { id: "s61", name: "Corvus" },
  { id: "s31", name: "Orion" },
  { id: "s3", name: "Edmunds" }
];
var MM_VIDBOLT_SERVERS = ["orion", "callisto", "luna", "quantum", "vega", "dracula", "stray", "titan", "atlas", "lyra"];

function mmBase() {
  return String(BASE_URL || "https://m1.multimovies.bar").replace(/\/+$/, "");
}

function mmFetchText(url, headers) {
  try {
    var opts = {};
    if (headers) opts.headers = headers;
    var body = http.get(url, opts);
    return body || "";
  } catch (e) {
    return "";
  }
}

function mmFetchJson(url, referer) {
  var body = mmFetchText(url, referer ? { Referer: referer } : null);
  if (!body) return null;
  try {
    return JSON.parse(body);
  } catch (e) {
    return null;
  }
}

// Single-attempt fetch (http.fetch never retries): for watch-phase resolver
// calls where http.get's 3-attempt + 2s-sleep retry storm on 429/stalls can
// eat the whole 25s host call budget on its own.
function mmFetchOnce(url, headers) {
  var res = null;
  try {
    var opts = {};
    if (headers) opts.headers = headers;
    res = http.fetch(url, opts);
  } catch (e) {
    return "";
  }
  if (!res || res.status === 0) return "";
  if (res.status < 200 || res.status >= 300) return "";
  return res.body || "";
}

function mmFetchOnceJson(url, referer) {
  var body = mmFetchOnce(url, referer ? { Referer: referer } : null);
  if (!body) return null;
  try {
    return JSON.parse(body);
  } catch (e) {
    return null;
  }
}

// Probe fallbacks (upstream servesCatalog: 200 + "poster-card"), memo 5 min.
function mmEffectiveBase() {
  var base = mmBase();
  var cached = null;
  try {
    cached = cache.get("base");
  } catch (e) {
    cached = null;
  }
  if (typeof cached === "string" && cached !== "") return cached.replace(/\/+$/, "");
  var html = mmFetchText(base + "/");
  if (html !== "" && html.indexOf("poster-card") >= 0) return base;
  for (var i = 0; i < MM_FALLBACKS.length; i++) {
    if (MM_FALLBACKS[i] === base) continue;
    var probe = mmFetchText(MM_FALLBACKS[i] + "/");
    if (probe !== "" && probe.indexOf("poster-card") >= 0) {
      try {
        cache.set("base", MM_FALLBACKS[i], 300);
      } catch (e) {}
      return MM_FALLBACKS[i];
    }
  }
  return base;
}

function mmAbsUrl(href, base) {
  var u = String(href || "").trim();
  if (u === "") return "";
  if (/^https?:\/\//i.test(u)) return u;
  var b = String(base || mmBase()).replace(/\/+$/, "");
  if (u.charAt(0) === "/") return b + u;
  return b + "/" + u;
}

function mmProxyImage(img, base) {
  if (!img) return "";
  try {
    return proxy.image(img, (base || mmBase()) + "/");
  } catch (e) {
    return img;
  }
}

function mmHumanize(s) {
  var t = String(s || "").split("?")[0].split("#")[0];
  var parts = t.split("/");
  var last = "";
  for (var i = parts.length - 1; i >= 0; i--) {
    if (parts[i] !== "") {
      last = parts[i];
      break;
    }
  }
  last = last.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
  if (last === "") return "Multimovies";
  return last.charAt(0).toUpperCase() + last.slice(1);
}

function mmNormalizeUrl(url) {
  var u = String(url || "");
  if (u === "") return u;
  try {
    var m = u.match(/^([a-z]+:\/\/[^\/]+)/i);
    if (!m) return u;
    var host = m[1].replace(/^([a-z]+:\/\/)/i, "").toLowerCase();
    var live = mmBase().match(/^([a-z]+:\/\/[^\/]+)/i);
    var liveHost = live ? live[1].replace(/^([a-z]+:\/\/)/i, "").toLowerCase() : "";
    if (host === liveHost) return u;
    var legacy = host === "multimovies.garden" || host === "www.multimovies.garden" ||
      host === "multimovies.wtf" || host === "www.multimovies.wtf" ||
      host === "multimovies.courses" || host === "www.multimovies.courses" ||
      host === "m1.multimovies.courses" || host.slice(-20) === ".multimovies.courses";
    if (!legacy) return u;
    var rest = u.substring(m[1].length);
    if (rest === "") rest = "/";
    return mmBase() + rest;
  } catch (e) {
    return u;
  }
}

// article.poster-card + [data-save-title] JSON {url,title,type,year,poster}
function mmParseCards(html, base) {
  var out = [];
  if (!html) return out;
  var seen = {};
  var doc = load(html);
  doc("article.poster-card").each(function (i, card) {
    var raw = "";
    try {
      raw = card.find("[data-save-title]").attr("data-save-title") || "";
    } catch (e) {
      raw = "";
    }
    if (raw === "") return;
    var data = null;
    try {
      data = JSON.parse(raw.split("&quot;").join('"'));
    } catch (e) {
      return;
    }
    data = data || {};
    var url = String(data.url || "");
    var title = String(data.title || "");
    if (url === "" || title === "" || seen[url]) return;
    seen[url] = true;
    var abs = mmAbsUrl(url, base);
    var slug = url;
    if (url.indexOf(base) === 0) slug = url.substring(base.length);
    var poster = "";
    try {
      poster = card.find("img").attr("src") || "";
      if (poster === "") poster = card.find("img").attr("data-src") || "";
    } catch (e) {
      poster = "";
    }
    if (poster === "") poster = String(data.poster || "");
    out.push({ title: title, img: mmProxyImage(poster, base), slug: slug, source: SOURCE_ID, url: abs });
  });
  return out;
}

function mmCatalogUrl(base, type, genre, sort, page) {
  var p = parseInt(page, 10);
  if (isNaN(p) || p < 1) p = 1;
  var url = base + "/catalog?";
  var qs = [];
  if (type === "movie" || type === "tv") qs.push("type=" + type);
  if (genre !== "" && genre !== "all") qs.push("genre=" + utils.encode(genre));
  qs.push("sort=" + (sort === "rating" ? "rating" : "latest"));
  if (p > 1) qs.push("page=" + p);
  return url + qs.join("&");
}

function latest(page) {
  var base = mmEffectiveBase();
  var p = (page === undefined || page === null || page === "") ? "1" : String(page);
  var body = mmFetchText(mmCatalogUrl(base, "movie", "", "latest", p));
  if (!body) return [];
  return mmParseCards(body, base);
}

function search(query, page) {
  var base = mmEffectiveBase();
  var q = String(query || "").trim();
  if (q === "") return [];
  var body = mmFetchText(base + "/search?q=" + utils.encode(q));
  if (!body) return [];
  return mmParseCards(body, base);
}

function filterValues() {
  return [
    {
      name: "Type",
      key: "type",
      placeholder: "Select type",
      type: "select",
      values: [
        { name: "All", slug: "all" },
        { name: "Movies", slug: "movie" },
        { name: "TV Shows", slug: "tv" }
      ]
    },
    {
      name: "Genre",
      key: "genre",
      placeholder: "Select genre",
      type: "select",
      values: [
        { name: "All", slug: "all" },
        { name: "Bollywood", slug: "bollywood-movies" },
        { name: "Hollywood", slug: "hollywood" },
        { name: "South Indian", slug: "south-indian" },
        { name: "Netflix", slug: "netflix" },
        { name: "Jio Hotstar", slug: "disney-hotstar" },
        { name: "Anime Series", slug: "anime-series" },
        { name: "Anime Movies", slug: "anime-movies" }
      ]
    },
    {
      name: "Sort",
      key: "sort",
      placeholder: "Select sort",
      type: "select",
      values: [
        { name: "Latest", slug: "latest" },
        { name: "Rating", slug: "rating" }
      ]
    },
    { name: "Search", key: "s", placeholder: "Search by title...", type: "input" }
  ];
}

function mmStrParam(v) {
  if (v === undefined || v === null) return "";
  if (Object.prototype.toString.call(v) === "[object Array]") {
    return v.length > 0 ? String(v[0]) : "";
  }
  return String(v);
}

function filter(query, page, params) {
  var base = mmEffectiveBase();
  var p = (page === undefined || page === null || page === "") ? "1" : String(page);
  params = params || {};
  var q = String(query || "").trim();
  if (q === "" && params.s !== undefined && params.s !== null) q = String(params.s).trim();
  if (q !== "") {
    var found = search(q, p);
    var t = mmStrParam(params.type);
    if (t === "movie" || t === "tv") {
      var wantTv = t === "tv";
      var kept = [];
      for (var i = 0; i < found.length; i++) {
        var isTv = String(found[i].url || "").indexOf("/series/") >= 0;
        if (isTv === wantTv) kept.push(found[i]);
      }
      return kept;
    }
    return found;
  }
  var type = mmStrParam(params.type);
  if (type !== "movie" && type !== "tv") type = "";
  var genre = mmStrParam(params.genre);
  if (genre === "") genre = "all";
  var sort = mmStrParam(params.sort);
  if (sort !== "rating") sort = "latest";
  var body = mmFetchText(mmCatalogUrl(base, type, genre, sort, p));
  if (!body) return [];
  var items = mmParseCards(body, base);
  if (type === "") {
    var g = mmStrParam(params.genre);
    if (g === "anime-series") {
      items = items.filter(function (it) {
        return String(it.url || "").indexOf("/series/") >= 0;
      });
    } else if (g === "anime-movies") {
      items = items.filter(function (it) {
        return String(it.url || "").indexOf("/series/") < 0;
      });
    }
  }
  return items;
}

// ---- info helpers ----

function mmMeta(html) {
  var title = "", plot = "", image = "";
  if (!html) return { title: title, plot: plot, image: image };
  var doc = load(html);
  try {
    title = (doc("h1").text() || "").trim();
  } catch (e) {
    title = "";
  }
  try {
    plot = (doc("#cinejoyOverview").text() || "").trim();
  } catch (e) {
    plot = "";
  }
  var ld = null;
  try {
    var ldText = doc("script[type='application/ld+json']").text() || "";
    if (ldText !== "") ld = JSON.parse(ldText);
  } catch (e) {
    ld = null;
  }
  if (title === "" && ld && ld.name) title = String(ld.name);
  if (plot === "" && ld && ld.description) plot = String(ld.description);
  if (ld && ld.image) image = String(ld.image);
  if (image === "") {
    try {
      image = doc("meta[property='og:image']").attr("content") || "";
    } catch (e) {
      image = "";
    }
  }
  return { title: title, plot: plot, image: image };
}

function mmGenres(html) {
  var out = [];
  if (!html) return out;
  var doc = load(html);
  var detail = "";
  try {
    detail = (doc(".cinejoy-detail-genres").text() || "").trim();
  } catch (e) {
    detail = "";
  }
  if (detail !== "") {
    var parts = detail.split("•");
    for (var i = 0; i < parts.length; i++) {
      var g = parts[i].trim();
      if (g !== "") out.push(g);
    }
    return out;
  }
  try {
    var ldText = doc("script[type='application/ld+json']").text() || "";
    if (ldText !== "") {
      var ld = JSON.parse(ldText);
      var arr = (ld && ld.genre) || [];
      for (var j = 0; j < arr.length; j++) {
        if (arr[j]) out.push(String(arr[j]));
      }
    }
  } catch (e) {}
  return out;
}

function mmPills(html) {
  var year = "", score = "";
  if (!html) return { year: year, score: score };
  var doc = load(html);
  var text = "";
  try {
    var bits = [];
    doc(".cinejoy-meta-pill").each(function (i, el) {
      bits.push(el.text() || "");
    });
    text = bits.join(" ");
  } catch (e) {
    text = "";
  }
  var ym = text.match(/\b((?:19|20)\d{2})\b/);
  if (ym) year = ym[1];
  var sm = text.match(/★\s*([\d.]+)/);
  if (sm) score = sm[1];
  return { year: year, score: score };
}

function mmSeasons(html) {
  var out = [];
  if (!html) return out;
  var doc = load(html);
  try {
    doc(".cinejoy-season-pill-dropdown select option").each(function (i, el) {
      var v = parseInt(el.attr("value") || "", 10);
      if (!isNaN(v)) out.push(v);
    });
  } catch (e) {}
  out.sort(function (a, b) {
    return a - b;
  });
  return out;
}

function mmRanges(html) {
  var out = [];
  if (!html) return out;
  var doc = load(html);
  try {
    doc("select.episode-range-select option").each(function (i, el) {
      var sel = null;
      try {
        sel = el.attr("selected");
      } catch (e2) {
        sel = null;
      }
      if (sel !== null && sel !== undefined && sel !== false && sel !== "") return;
      var v = parseInt(el.attr("value") || "", 10);
      if (!isNaN(v)) out.push(v);
    });
  } catch (e) {}
  return out;
}

function mmWatchSeason(html) {
  var obj = mmExtractBraced(html, "const watchConfig = ");
  if (obj === "") return 0;
  try {
    var n = parseInt(JSON.parse(obj).season, 10);
    return isNaN(n) ? 0 : n;
  } catch (e) {
    return 0;
  }
}

function mmParseEpisodes(html, base) {
  var out = [];
  if (!html) return out;
  var doc = load(html);
  try {
    doc(".cinejoy-ep-card").each(function (i, card) {
      var idAttr = "";
      try {
        idAttr = card.attr("id") || "";
      } catch (e) {
        idAttr = "";
      }
      var m = idAttr.match(/ep-item-(\d+)-(\d+)/);
      if (!m) return;
      var season = parseInt(m[1], 10), episode = parseInt(m[2], 10);
      var href = "";
      try {
        href = card.find("a.cinejoy-ep-thumb-link").attr("href") || "";
      } catch (e) {
        href = "";
      }
      if (href === "") return;
      var abs = mmAbsUrl(href, base);
      var name = "";
      try {
        name = (card.find(".cinejoy-ep-name").text() || "").trim();
      } catch (e) {
        name = "";
      }
      if (name === "") name = "Episode " + episode;
      out.push({
        ep: "S" + season + ":E" + episode,
        title: name,
        by: "",
        createdAt: "",
        url: abs,
        epId: abs,
        _s: season,
        _e: episode
      });
    });
  } catch (e) {}
  out.sort(function (a, b) {
    if (a._s !== b._s) return a._s - b._s;
    return a._e - b._e;
  });
  for (var i = 0; i < out.length; i++) {
    delete out[i]._s;
    delete out[i]._e;
  }
  return out;
}

function mmGetAll(urls) {
  if (!urls || urls.length === 0) return [];
  try {
    var bodies = http.getAll(urls);
    if (bodies && bodies.length === urls.length) return bodies;
  } catch (e) {}
  var out = [];
  for (var i = 0; i < urls.length; i++) out.push(mmFetchText(urls[i]));
  return out;
}

function info(slug, page, limit) {
  slug = String(slug || "");
  var base = mmEffectiveBase();
  var pageUrl = mmAbsUrl(slug, base);
  var data = {
    title: mmHumanize(slug), slug: slug, img: "", url: pageUrl, year: "", rating: "N/A",
    type: "", creator: "", source: SOURCE_ID, alternativeTitle: "",
    status: "", desc: "", tags: [], episodes: [],
    totalEpisodes: 0, totalPages: 0, currentPage: 0
  };
  var cacheKey = "info:" + slug;
  try {
    var hit = cache.get(cacheKey);
    if (hit && typeof hit === "object" && hit.title && hit.episodes && hit.episodes.length > 0) return hit;
  } catch (e) {}
  var html = mmFetchText(pageUrl);
  if (!html) return data;
  var meta = mmMeta(html);
  if (meta.title !== "") data.title = meta.title;
  data.desc = meta.plot || "";
  data.img = mmProxyImage(meta.image, base);
  var pills = mmPills(html);
  data.year = pills.year || "";
  if (pills.score !== "") data.rating = pills.score;
  var genres = mmGenres(html);
  for (var gi = 0; gi < genres.length; gi++) {
    data.tags.push({ name: genres[gi], slug: genres[gi] });
  }
  if (pageUrl.indexOf("/series/") < 0) {
    data.type = "movie";
    data.episodes = [{ ep: "1", title: "", by: "", createdAt: "", url: pageUrl, epId: pageUrl }];
    data.totalEpisodes = 1;
    try {
      if (data.episodes.length > 0) cache.set(cacheKey, data, 300);
    } catch (e) {}
    return data;
  }
  data.type = "tv";
  var seriesBase = pageUrl.split("?")[0];
  var seasons = mmSeasons(html);
  var current = mmWatchSeason(html) || (seasons.length > 0 ? seasons[0] : 1);
  var eps = mmParseEpisodes(html, base);
  var seenEp = {};
  for (var ei = 0; ei < eps.length; ei++) seenEp[eps[ei].epId] = true;
  function addEps(list) {
    for (var i = 0; i < list.length; i++) {
      if (!seenEp[list[i].epId]) {
        seenEp[list[i].epId] = true;
        eps.push(list[i]);
      }
    }
  }
  var rangeUrls = [];
  var curRanges = mmRanges(html);
  for (var ri = 0; ri < curRanges.length; ri++) {
    rangeUrls.push(seriesBase + "?season=" + current + "&ep_range=" + curRanges[ri]);
  }
  var seasonUrls = [];
  for (var si = 0; si < seasons.length; si++) {
    if (seasons[si] !== current) seasonUrls.push(seriesBase + "?season=" + seasons[si]);
  }
  var rangeBodies = mmGetAll(rangeUrls);
  for (var rb = 0; rb < rangeBodies.length; rb++) addEps(mmParseEpisodes(rangeBodies[rb], base));
  var seasonBodies = mmGetAll(seasonUrls);
  var seasonRangeUrls = [];
  var seasonOfBody = [];
  for (var sb = 0; sb < seasonBodies.length; sb++) {
    addEps(mmParseEpisodes(seasonBodies[sb], base));
    var rr = mmRanges(seasonBodies[sb]);
    for (var rj = 0; rj < rr.length; rj++) {
      seasonRangeUrls.push(seriesBase + "?season=" + seasons.filter(function (s) {
        return s !== current;
      })[sb] + "&ep_range=" + rr[rj]);
      seasonOfBody.push(1);
    }
  }
  var srBodies = mmGetAll(seasonRangeUrls);
  for (var sr = 0; sr < srBodies.length; sr++) addEps(mmParseEpisodes(srBodies[sr], base));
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
  data.totalEpisodes = eps.length;
  if (eps.length > 0) {
    try {
      cache.set(cacheKey, data, 300);
    } catch (e) {}
  }
  return data;
}

// ---- watch helpers ----

function mmExtractBraced(html, marker) {
  var src = String(html || "");
  var start = src.indexOf(marker);
  if (start < 0) return "";
  var brace = src.indexOf("{", start);
  if (brace < 0) return "";
  var depth = 0, inStr = false, esc = false;
  for (var i = brace; i < src.length; i++) {
    var ch = src.charAt(i);
    if (esc) {
      esc = false;
      continue;
    }
    if (ch === "\\" && inStr) {
      esc = true;
      continue;
    }
    if (ch === '"') {
      inStr = !inStr;
      continue;
    }
    if (ch === "{" && !inStr) depth++;
    if (ch === "}" && !inStr) {
      depth--;
      if (depth === 0) return src.substring(brace, i + 1);
    }
  }
  return "";
}

function mmParseWatchConfig(html) {
  var obj = mmExtractBraced(html, "const watchConfig = ");
  if (obj === "") return [];
  try {
    var root = JSON.parse(obj);
    var servers = root.initialServers || [];
    var out = [];
    for (var i = 0; i < servers.length; i++) {
      var s = servers[i] || {};
      if (s.url) out.push({ id: String(s.id || ""), name: String(s.name || "Server"), url: String(s.url) });
    }
    return out;
  } catch (e) {
    return [];
  }
}

function mmExtractIds(servers) {
  var tmdb = "", imdb = "";
  for (var i = 0; i < servers.length; i++) {
    var u = String(servers[i].url || "");
    if (tmdb === "") {
      var m = u.match(/(?:movie\?id=|watch\/movie\/|watch\/tv\/|embed\/tmdb\/tv\?id=|\/tv\/)(\d+)/);
      if (m) tmdb = m[1];
    }
    if (imdb === "") {
      var t = u.match(/(tt\d{6,})/);
      if (t) imdb = t[1];
    }
  }
  return { tmdb: tmdb, imdb: imdb };
}

function mmDeEsc(s) {
  return String(s || "").split("\\/").join("/").split('\\"').join('"').split("&amp;").join("&");
}

function mmQualityOf(label, fallback) {
  var m = String(label || "").match(/(\d{3,4})[pP]/);
  if (m) return m[1] + "p";
  if (/8k/i.test(String(label || ""))) return "4320p";
  if (/4k/i.test(String(label || ""))) return "2160p";
  return fallback || "HD";
}

function mmProxyOrigin(referer) {
  var r = String(referer || "");
  if (r.indexOf("vidbolt.xyz") >= 0 || r.indexOf("bingr.one") >= 0 || r.indexOf("bingr.st") >= 0 || r.indexOf("filmu.in") >= 0 || r.indexOf("vidly.pro") >= 0) {
    var m = r.match(/^[a-z]+:\/\/[^\/]+/i);
    return m ? m[0] : "";
  }
  return "";
}

function mmWrapM3U8(url, referer) {
  try {
    var opts = { referer: referer };
    var org = mmProxyOrigin(referer);
    if (org !== "") opts.origin = org;
    var p = proxy.m3u8(url, opts);
    if (p) return p;
  } catch (e) {}
  return url;
}

function mmWrapMedia(url, referer) {
  try {
    var opts = { referer: referer };
    var org = mmProxyOrigin(referer);
    if (org !== "") opts.origin = org;
    var p = proxy.media(url, opts);
    if (p) return p;
  } catch (e) {}
  return url;
}

function mmAddStream(ctx, url, name, quality, type, referer) {
  if (!url || url.indexOf("http") !== 0) return;
  if (ctx.seen[url]) return;
  ctx.seen[url] = true;
  // Correct type by URL extension: e.g. Vidrift Orion "mp4" links are often
  // master.m3u8 — wrapping those via media-proxy as progressive mp4 breaks
  // playback in clients that key off the type field.
  if (/\.m3u8(\?|$)/i.test(url)) type = "m3u8";
  else if (/\.mp4(\?|$)/i.test(url)) type = "mp4";
  var finalUrl = url;
  if (type === "m3u8" && referer) finalUrl = mmWrapM3U8(url, referer);
  if (type === "mp4" && referer) finalUrl = mmWrapMedia(url, referer);
  ctx.streams.push({ url: finalUrl, name: name, quality: quality || "HD", type: type || "direct" });
}

function mmAddSub(ctx, url, lang, name) {
  if (!url || url.indexOf("http") !== 0) return;
  if (ctx.seenSubs[url]) return;
  ctx.seenSubs[url] = true;
  ctx.subs.push({ name: name || lang || "Subtitle", url: url, lang: lang || "en" });
}

function mmStreamName(label, suffix) {
  var l = String(label || "Server"), s = String(suffix || "");
  if (s === "") return l;
  var first = s.split(" ")[0].toLowerCase();
  if (l.toLowerCase().indexOf(first) < 0) return l + " " + s;
  var rest = s.split(" ").slice(1).join(" ");
  if (rest === "") return l;
  return l + " " + rest;
}

function mmBudget(ctx) {
  try {
    return (Date.now() - ctx.t0) < 12000;
  } catch (e) {
    return true;
  }
}

// ---- pure-JS AES-128-CBC decrypt (ApiV1 mirror hosts) ----
// S-boxes generated via GF(2^8) log/exp tables (generator 3) to avoid
// hand-typed tables. Key/IV are raw ASCII strings (16 bytes each).
function mmGfMul(a, b) {
  var r = 0;
  while (b) {
    if (b & 1) r ^= a;
    var hi = a & 0x80;
    a = (a << 1) & 255;
    if (hi) a ^= 0x1b;
    b >>= 1;
  }
  return r;
}

function mmAesInitTables() {
  if (mmAesInitTables.done) return;
  mmAesInitTables.done = true;
  var exp = new Array(512), log = new Array(256);
  var x = 1;
  for (var i = 0; i < 255; i++) {
    exp[i] = x;
    log[x] = i;
    x = mmGfMul(x, 3);
  }
  for (var j = 255; j < 512; j++) exp[j] = exp[j - 255];
  var sbox = new Array(256), invSbox = new Array(256);
  function rotl8(v, n) {
    return ((v << n) | (v >> (8 - n))) & 255;
  }
  for (var k = 0; k < 256; k++) {
    var inv = k === 0 ? 0 : exp[255 - log[k]];
    var s = (inv ^ rotl8(inv, 1) ^ rotl8(inv, 2) ^ rotl8(inv, 3) ^ rotl8(inv, 4) ^ 0x63) & 255;
    sbox[k] = s;
    invSbox[s] = k;
  }
  mmAesInitTables.sbox = sbox;
  mmAesInitTables.invSbox = invSbox;
}

function mmAesExpandKey(keyBytes) {
  // AES-128: 44 words (176 bytes) of round key material.
  var w = keyBytes.slice(0, 16);
  var rcon = [0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36];
  var sb = mmAesInitTables.sbox;
  for (var i = 16; i < 176; i += 4) {
    var t0 = w[i - 4], t1 = w[i - 3], t2 = w[i - 2], t3 = w[i - 1];
    if (i % 16 === 0) {
      var u0 = sb[t1] ^ rcon[(i / 16) - 1];
      var u1 = sb[t2];
      var u2 = sb[t3];
      var u3 = sb[t0];
      t0 = u0; t1 = u1; t2 = u2; t3 = u3;
    }
    w.push((w[i - 16] ^ t0) & 255, (w[i - 15] ^ t1) & 255, (w[i - 14] ^ t2) & 255, (w[i - 13] ^ t3) & 255);
  }
  return w;
}

function mmAesDecryptBlock(block, w) {
  var sb = mmAesInitTables.sbox, isb = mmAesInitTables.invSbox;
  var s = block.slice(0, 16);
  function addKey(round) {
    for (var i = 0; i < 16; i++) s[i] ^= w[round * 16 + i];
  }
  function invShiftRows() {
    var t = s.slice(0);
    for (var r = 0; r < 4; r++) {
      for (var c = 0; c < 4; c++) {
        // byte at (row r, col c) moves to col (c - r) mod 4 under InvShiftRows
        s[r + 4 * c] = t[r + 4 * ((c - r + 4) % 4)];
      }
    }
  }
  function invSub() {
    for (var i = 0; i < 16; i++) s[i] = isb[s[i]];
  }
  function invMix() {
    for (var c = 0; c < 4; c++) {
      var i0 = 4 * c;
      var a0 = s[i0], a1 = s[i0 + 1], a2 = s[i0 + 2], a3 = s[i0 + 3];
      s[i0] = mmGfMul(a0, 14) ^ mmGfMul(a1, 11) ^ mmGfMul(a2, 13) ^ mmGfMul(a3, 9);
      s[i0 + 1] = mmGfMul(a0, 9) ^ mmGfMul(a1, 14) ^ mmGfMul(a2, 11) ^ mmGfMul(a3, 13);
      s[i0 + 2] = mmGfMul(a0, 13) ^ mmGfMul(a1, 9) ^ mmGfMul(a2, 14) ^ mmGfMul(a3, 11);
      s[i0 + 3] = mmGfMul(a0, 11) ^ mmGfMul(a1, 13) ^ mmGfMul(a2, 9) ^ mmGfMul(a3, 14);
    }
  }
  addKey(10);
  for (var round = 9; round >= 1; round--) {
    invShiftRows();
    invSub();
    addKey(round);
    invMix();
  }
  invShiftRows();
  invSub();
  addKey(0);
  return s;
}

function mmAesCbcDecrypt(hex, keyStr, ivStr) {
  try {
    mmAesInitTables();
    var clean = String(hex || "").replace(/\s+/g, "");
    if (clean.length === 0 || clean.length % 32 !== 0) return "";
    var data = [];
    for (var i = 0; i < clean.length; i += 2) {
      var b = parseInt(clean.substr(i, 2), 16);
      if (isNaN(b)) return "";
      data.push(b);
    }
    var key = String(keyStr || "").split("").map(function (c) { return c.charCodeAt(0) & 255; });
    var iv = String(ivStr || "").split("").map(function (c) { return c.charCodeAt(0) & 255; });
    if (key.length !== 16 || iv.length !== 16) return "";
    var w = mmAesExpandKey(key);
    var out = [];
    var prev = iv.slice(0);
    for (var off = 0; off < data.length; off += 16) {
      var blk = data.slice(off, off + 16);
      var dec = mmAesDecryptBlock(blk, w);
      for (var j = 0; j < 16; j++) out.push(dec[j] ^ prev[j]);
      prev = blk;
    }
    // PKCS7 unpad
    var pad = out[out.length - 1];
    if (pad < 1 || pad > 16 || pad > out.length) return "";
    for (var p = out.length - pad; p < out.length; p++) {
      if (out[p] !== pad) return "";
    }
    out = out.slice(0, out.length - pad);
    var str = "";
    for (var q = 0; q < out.length; q++) str += String.fromCharCode(out[q]);
    return str;
  } catch (e) {
    return "";
  }
}

var MM_APIV1_HOSTS = {
  "multimovies.rpmhub.site": "RPM Share",
  "multimovies.embedseek.xyz": "Seek Streaming",
  "multimovies.p2pplay.pro": "Stream P2P",
  "server1.uns.bio": "Upn Share"
};
var MM_APIV1_KEY = "kiemtienmua911ca";
var MM_APIV1_IV = "1234567890oiuytr";
var MM_XVID_HOSTS = ["hanerix.com", "morencius.com", "vibuxer.com", "n1mwq.org", "minochinos.com", "multimoviesshg.com"];

function mmHostOf(url) {
  var m = String(url || "").match(/^([a-z]+:\/\/[^\/]+)/i);
  return m ? m[1].replace(/^([a-z]+:\/\/)/i, "").toLowerCase() : "";
}

function mmJoinUrl(base, rel) {
  var b = String(base || "").replace(/\/+$/, "");
  var r = String(rel || "");
  if (r.indexOf("http") === 0) return r;
  if (r.charAt(0) === "/") r = r.substring(1);
  return b + "/" + r;
}

function mmB64UrlDecode(s) {
  var t = String(s || "").replace(/-/g, "+").replace(/_/g, "/");
  while (t.length % 4 !== 0) t += "=";
  try {
    return utils.base64Decode(t);
  } catch (e) {
    return "";
  }
}

function mmPostFormOnce(url, formStr, referer) {
  var res = null;
  try {
    var headers = { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": MM_UA };
    if (referer) headers.Referer = referer;
    res = http.fetch(url, { method: "POST", body: formStr, headers: headers });
  } catch (e) {
    return "";
  }
  if (!res || res.status === 0 || res.status < 200 || res.status >= 300) return "";
  return res.body || "";
}

function mmResolveApiV1(ctx, host, code, label) {
  var videoHex = mmFetchOnce("https://" + host + "/api/v1/video?id=" + utils.encode(code) + "&w=1920&h=1080&r=https://rozgarlelo.modiplay.xyz", { Referer: "https://" + host + "/" });
  if (!videoHex) return false;
  var plain = mmAesCbcDecrypt(videoHex.trim(), MM_APIV1_KEY, MM_APIV1_IV);
  if (!plain) return false;
  var video = null;
  try {
    video = JSON.parse(plain);
  } catch (e) {
    return false;
  }
  if (!video) return false;
  var added = false;
  var cfNative = String(video.cfNative || "");
  if (cfNative.indexOf("http") === 0) {
    var qm = String(video.title || "").match(/(\d{3,4})p/);
    mmAddStream(ctx, cfNative, mmStreamName(label, qm ? qm[1] + "p" : ""), qm ? qm[1] + "p" : "HD", "m3u8", "https://" + host + "/");
    added = true;
  }
  var tiktok = String(video.hlsVideoTiktok || "");
  if (tiktok !== "") {
    var ttDomain = "", ttVersion = "";
    try {
      var cfg = JSON.parse(String(video.streamingConfig || "{}"));
      var adj = ((cfg.adjust || {}).Tiktok) || {};
      ttDomain = String(adj.domain || "");
      ttVersion = String(((adj.params || {}).v) || "");
    } catch (e) {}
    var url = ttDomain !== ""
      ? "https://" + host + "/hlsmod/" + ttDomain + tiktok + (ttVersion !== "" ? "?v=" + ttVersion : "")
      : "https://" + host + tiktok;
    mmAddStream(ctx, url, label + " Relay", "HD", "m3u8", "https://" + host + "/");
    added = true;
  }
  return added;
}

function mmResolveVidara(ctx, pageUrl, label) {
  var code = String(pageUrl || "").split("/").pop().split("?")[0];
  if (code === "") return false;
  var root = mmPostJson("https://vidara.to/api/stream", { filecode: code, device: "desktop", codecs: ["h264", "h265", "av1"] }, pageUrl, null);
  if (!root) return false;
  var url = String(root.streaming_url || "");
  if (url.indexOf("http") !== 0) return false;
  mmAddStream(ctx, url, label, "HD", "m3u8", pageUrl);
  return true;
}

// Packed-JS (xvid-style) page: utils.unpack runs the Dean Edwards unpacker
// host-side, then the same link extraction as upstream MMXvidStyle.
function mmResolveXvidPage(ctx, pageUrl, label, refererPage) {
  var host = mmHostOf(pageUrl);
  var base = "https://" + host;
  var html = mmFetchOnce(pageUrl, refererPage ? { Referer: refererPage, "User-Agent": MM_UA } : { "User-Agent": MM_UA });
  if (!html) return false;
  var text = html;
  try {
    if (typeof utils.unpack === "function") {
      // utils.unpack executes the given script in a scratch VM capturing
      // eval() — feeding it the whole HTML page fails immediately. Extract
      // the packed eval(...) block first (mirrors Kotlin JsPacker).
      var pIdx = text.indexOf("eval(function(p,a,c,k,e,d)");
      if (pIdx >= 0) {
        var seg = text.substring(pIdx);
        var endIdx = seg.indexOf("</script>");
        if (endIdx >= 0) seg = seg.substring(0, endIdx);
        var unpacked = utils.unpack(seg);
        if (unpacked) text = unpacked;
      }
    }
  } catch (e) {}
  var links = [];
  var seenL = {};
  function pushLink(u) {
    u = mmDeEsc(String(u || ""));
    if (u === "") return;
    if (u.indexOf("http") !== 0) u = mmJoinUrl(base, u);
    if (u.indexOf("http") !== 0 || seenL[u]) return;
    seenL[u] = true;
    links.push(u);
  }
  var re1 = /"(?:hls\d|file|mp4)"\s*:\s*"([^"]+)"/g;
  var m1;
  while ((m1 = re1.exec(text)) !== null) pushLink(m1[1]);
  var found = mmScrapeM3U8(text);
  for (var i = 0; i < found.length; i++) pushLink(found[i]);
  for (var j = 0; j < links.length; j++) {
    mmAddStream(ctx, links[j], label, "HD", "m3u8", base + "/");
  }
  return links.length > 0;
}

function mmShortFileLabel(filename) {
  var cleaned = String(filename || "")
    .replace(/\b(multi|ddp[\d.]*|atmos|h[ .]?265|hevc|x265|x264|avc|esub|hindi|web[ .-]?dl|webrip|hdrip|hdtc|hc)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.length > 26 ? cleaned.slice(0, 26).trim() + "..." : cleaned;
}

function mmFetchMirrors(ctx, slug, playerBase, apiBase) {
  var apiHost = mmHostOf(apiBase);
  var playerHost = mmHostOf(playerBase);
  var form = "sid=" + utils.encode(slug) + "&UserFavSite=&currentDomain=" + utils.encode(JSON.stringify([apiHost, playerHost]));
  var body = mmPostFormOnce(mmJoinUrl(playerBase, "embedhelper2.php"), form, playerBase + "/");
  if (!body) return [];
  var root = null;
  try {
    root = JSON.parse(body);
  } catch (e) {
    return [];
  }
  var sources = (root && root.sources) || {};
  var codes = null;
  try {
    codes = JSON.parse(mmB64UrlDecode(String((root && root.mresult) || "")));
  } catch (e) {
    return [];
  }
  if (!codes) return [];
  var out = [];
  for (var k in codes) {
    var src = sources[k] || {};
    var siteUrl = mmDeEsc(String(src.siteUrl || ""));
    var code = String(codes[k] || "");
    if (siteUrl === "" || code === "") continue;
    out.push({ siteUrl: siteUrl, friendlyName: String(src.friendlyName || k), code: code });
  }
  return out;
}

function mmDispatchMirror(ctx, mirror, label, playerBase) {
  var pageUrl = mmJoinUrl(mirror.siteUrl, mirror.code);
  if (pageUrl.indexOf("http") !== 0) pageUrl = String(mirror.siteUrl || "") + mirror.code;
  var host = mmHostOf(pageUrl);
  var codeOnly = String(mirror.code || "");
  if (MM_APIV1_HOSTS[host]) {
    return mmResolveApiV1(ctx, host, codeOnly, label + " " + MM_APIV1_HOSTS[host]);
  }
  if (host === "bysetayico.com") {
    try {
      log.info("multimovies: filemoon/byse skipped (ECDSA/PoW flow): " + pageUrl);
    } catch (e) {}
    return false;
  }
  if (host === "vidara.to") {
    return mmResolveVidara(ctx, pageUrl, label + " " + mirror.friendlyName);
  }
  var isXvid = false;
  for (var i = 0; i < MM_XVID_HOSTS.length; i++) {
    if (MM_XVID_HOSTS[i] === host) { isXvid = true; break; }
  }
  // Packed/unpacked extraction covers xvid hosts and most generic mirrors.
  return mmResolveXvidPage(ctx, pageUrl, label + " " + mirror.friendlyName, playerBase + "/");
}

// IQSmart-clone players (theneozen / iqsmartgames / filesforever): embed page
// exposes FinalID/idType/myKey (+ api_url/player_base), file list API then
// embedhelper2.php mirrors (see mmDispatchMirror terminals).
function mmResolveIqClone(ctx, server) {
  var label = server.name || "GD mirror";
  var page = mmFetchOnce(String(server.url || ""), { Referer: mmBase() + "/", "User-Agent": MM_UA, Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" });
  if (!page) return false;
  function varVal(name) {
    var m = page.match(new RegExp("let\\s+" + name + "\\s*=\\s*\"([^\"]*)\""));
    return m ? m[1] : "";
  }
  var finalId = varVal("FinalID");
  var idType = varVal("idType");
  var key = varVal("myKey");
  var apiBase = varVal("api_url").replace(/\/+$/, "");
  var playerBase = varVal("player_base").replace(/\/+$/, "");
  var srvHost = mmHostOf(String(server.url || ""));
  if (apiBase === "") apiBase = "https://streams." + srvHost.replace(/^streams\./, "").replace(/^pro\./, "");
  if (playerBase === "") playerBase = "https://pro." + srvHost.replace(/^streams\./, "").replace(/^pro\./, "");
  var added = false;
  function runMirrors(slug, fileLabel) {
    if (!mmBudget(ctx)) return;
    var mirrors = mmFetchMirrors(ctx, slug, playerBase, apiBase);
    for (var i = 0; i < mirrors.length; i++) {
      if (!mmBudget(ctx)) break;
      try {
        if (mmDispatchMirror(ctx, mirrors[i], label + " " + fileLabel, playerBase)) added = true;
      } catch (e) {
        try {
          log.info("multimovies: mirror failed " + mirrors[i].friendlyName + ": " + (e && e.message ? e.message : e));
        } catch (e2) {}
      }
    }
  }
  if (finalId !== "" && key !== "") {
    var season = varVal("season");
    var epname = varVal("epname");
    var apiPath;
    if (season !== "" && epname !== "") {
      apiPath = apiBase + "/myseriesapi?" + idType + "=" + utils.encode(finalId) + "&season=" + season + "&epname=" + utils.encode(epname) + "&key=" + key;
    } else {
      apiPath = apiBase + "/mymovieapi?" + idType + "=" + utils.encode(finalId) + "&key=" + key;
    }
    var filesBody = mmFetchOnce(apiPath, { Referer: apiBase + "/", "User-Agent": MM_UA });
    var data = [];
    try {
      data = (JSON.parse(filesBody).data) || [];
    } catch (e) {
      data = [];
    }
    for (var fi = 0; fi < data.length; fi++) {
      if (!mmBudget(ctx)) break;
      var f = data[fi] || {};
      var slug2 = String(f.fileslug || "");
      if (slug2 === "") continue;
      var fl = mmShortFileLabel(String(f.filename || ""));
      if (fl === "") fl = "File " + (fi + 1);
      runMirrors(slug2, fl);
    }
    return added;
  }
  // filesforever-style: sid directly from page (gdmrfid / FinalID / URL code)
  var sid = "";
  var gm = page.match(/id="gdmrfid"\s+value="([^"]+)"/);
  if (gm) sid = gm[1];
  if (sid === "" && finalId !== "") sid = finalId;
  if (sid === "") sid = String(server.url || "").replace(/\/+$/, "").split("/").pop();
  if (sid !== "") runMirrors(sid, sid);
  return added;
}

function mmScrapeM3U8(html) {
  var out = [];
  var seen = {};
  var re = /https?:\/\/[^"'\\\s]+\.m3u8[^"'\\\s]*/g;
  var m;
  while ((m = re.exec(String(html || ""))) !== null) {
    var u = mmDeEsc(m[0]);
    if (!seen[u]) {
      seen[u] = true;
      out.push(u);
    }
  }
  return out;
}

function mmPostJson(url, obj, referer, extra) {
  var headers = { "Content-Type": "application/json" };
  if (referer) headers.Referer = referer;
  if (extra) {
    for (var k in extra) headers[k] = extra[k];
  }
  var res = null;
  try {
    res = http.fetch(url, { method: "POST", body: JSON.stringify(obj), headers: headers });
  } catch (e) {
    return null;
  }
  if (!res || res.status === 0 || res.status >= 400) return null;
  try {
    return JSON.parse(res.body || "");
  } catch (e) {
    return null;
  }
}

// vidout.pages.dev -> raw github hls + subs
function mmResolveVidout(ctx, server, tmdb, isTv, season, episode) {
  if (tmdb === "") return false;
  var label = server.name || "Vidout";
  var added = false;
  if (!isTv) {
    var u = mmFetchOnce(MM_VIDOUT_RAW + "/hls/movie/" + tmdb, { Referer: "https://vidout.pages.dev/" }).trim();
    if (u.indexOf("http") === 0) {
      mmAddStream(ctx, u, mmStreamName(label, "Vidout"), "HD", "m3u8", "https://vidout.pages.dev/");
      added = true;
    }
    var subs = null;
    try {
      // Second GitHub fetch is a bonus (subtitles only): skip it when the
      // first fetch already ate most of the budget — raw.githubusercontent
      // is occasionally very slow from the Go transport.
      subs = (Date.now() - ctx.t0 < 9000)
        ? mmFetchOnceJson(MM_VIDOUT_RAW + "/sub/movie/" + tmdb + "/subtitles.json", "https://vidout.pages.dev/")
        : null;
    } catch (e) {
      subs = null;
    }
    if (subs && subs.subtitles) {
      for (var lang in subs.subtitles) {
        mmAddSub(ctx, String(subs.subtitles[lang] || ""), lang, lang);
      }
    }
  } else if (season) {
    var map = mmFetchOnceJson(MM_VIDOUT_RAW + "/hls/tv/" + tmdb + "/S" + season + ".json", "https://vidout.pages.dev/");
    if (map) {
      var u2 = String(map[String(episode)] || "");
      if (u2.indexOf("http") === 0) {
        mmAddStream(ctx, u2, mmStreamName(label, "Vidout"), "HD", "m3u8", "https://vidout.pages.dev/");
        added = true;
      }
    }
  }
  return added;
}

function mmResolveVidsync(ctx, server, tmdb) {
  var url = String(server.url || "");
  if (tmdb !== "") url = url.split("{tmdbId}").join(tmdb);
  var html = mmFetchOnce(url);
  if (!html) return false;
  var urls = mmScrapeM3U8(html);
  for (var i = 0; i < urls.length; i++) {
    mmAddStream(ctx, urls[i], server.name || "Vidsync", "HD", "m3u8", url);
  }
  return urls.length > 0;
}

// vidrift.net embedMeta
function mmResolveVidrift(ctx, server) {
  var embedUrl = String(server.url || "");
  var label = server.name || "Vidrift";
  var html = mmFetchOnce(embedUrl, {
    Referer: mmBase() + "/",
    "User-Agent": MM_UA,
    Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
    "Sec-Fetch-Dest": "iframe",
    "Sec-Fetch-Mode": "navigate",
    "Sec-Fetch-Site": "cross-site"
  });
  if (!html) return false;
  var raw = mmExtractBraced(html, "embedMeta");
  if (raw === "") return false;
  var meta = null;
  try {
    meta = JSON.parse(raw);
  } catch (e) {
    return false;
  }
  if (!meta) return false;
  var added = false;
  var origin = "https://embed.vidrift.net/";
  var streams = meta.orionStreams || [];
  for (var i = 0; i < streams.length; i++) {
    var s = streams[i] || {};
    var u = String(s.url || s.proxyUrl || "");
    if (u === "") continue;
    if (u.charAt(0) === "/") u = origin.replace(/\/$/, "") + u;
    if (u.indexOf("http") !== 0) continue;
    mmAddStream(ctx, u, mmStreamName(label, "Vidrift " + (s.name || "Orion")), String(s.quality || "HD"), "mp4", origin);
    added = true;
    // NOTE: per-stream subtitleListUrl fetches deliberately skipped — those
    // hosts rate-limit aggressively and their retries blow the 25s host call
    // budget. BigBang inline subtitles below cover the main languages.
  }
  var big = [["bigbangUrl", "BigBang 1"], ["bigbangFallback", "BigBang 2"]];
  for (var b = 0; b < big.length; b++) {
    var bu = String(meta[big[b][0]] || "");
    if (bu.indexOf("http") === 0) {
      mmAddStream(ctx, bu, mmStreamName(label, "Vidrift " + big[b][1]), "HD", "m3u8", origin);
      added = true;
    }
  }
  var bsubs = meta.bigbangSubtitles || [];
  for (var s2 = 0; s2 < bsubs.length; s2++) {
    mmAddSub(ctx, String(bsubs[s2].url || ""), String(bsubs[s2].lang || "en"), "BigBang");
  }
  var others = ["evionUrl", "vexonUrl", "selfhostUrl"];
  for (var o = 0; o < others.length; o++) {
    var ou = String(meta[others[o]] || "");
    if (ou.indexOf("http") === 0) {
      mmAddStream(ctx, ou, mmStreamName(label, "Vidrift " + others[o].replace("Url", "")), "HD", "m3u8", origin);
      added = true;
    }
  }
  return added;
}

// bingr.one api
function mmResolveBingr(ctx, server, tmdb, isTv, season, episode, title, year) {
  if (tmdb === "") return false;
  var label = server.name || "Bingr";
  var added = false;
  function emit(root, srvName) {
    var sources = (root && root.sources) || [];
    for (var i = 0; i < sources.length; i++) {
      var u = String(sources[i].url || "");
      if (u.indexOf("http") !== 0) continue;
      mmAddStream(ctx, u, label + " " + srvName + " " + (sources[i].quality || "HD"), String(sources[i].quality || "HD"), "m3u8", "https://bingr.st/");
      added = true;
    }
    var subs = (root && root.subtitles) || [];
    for (var j = 0; j < subs.length; j++) {
      var su = String(subs[j].url || "");
      if (su === "") continue;
      mmAddSub(ctx, su, String(subs[j].lang || subs[j].label || "en"), String(subs[j].label || "Subtitle"));
    }
  }
  for (var k = 0; k < MM_BINGR_SERVERS.length; k++) {
    if (!mmBudget(ctx)) break;
    var srv = MM_BINGR_SERVERS[k];
    var root = null;
    if (srv.id === "s40" && isTv && season && episode) {
      root = mmFetchOnceJson("https://api.bingr.one/api/stream/aphelion-tv/" + tmdb + "/" + season + "/" + episode, "https://bingr.st/");
    } else {
      var q = { title: title };
      if (year) q.year = year;
      if (isTv && season) q.season = season;
      if (isTv && episode) q.episode = episode;
      root = mmPostJson("https://api.bingr.one/api/stream", { srv: srv.id, t: isTv ? "tv" : "movie", id: tmdb, query: q }, "https://bingr.st/", { Origin: "https://bingr.st" });
    }
    if (root) emit(root, srv.name);
  }
  return added;
}

// filmu.in singularity
function mmResolveFilmu(ctx, server, tmdb, isTv, season, episode) {
  if (tmdb === "") return false;
  if (isTv && (!season || !episode)) return false;
  var label = server.name || "Filmu";
  var path, referer;
  if (isTv) {
    path = "https://embed.filmu.in/api/singularity-tv?tmdb=" + tmdb + "&s=" + season + "&e=" + episode;
    referer = "https://embed.filmu.in/tv/" + tmdb + "/" + season + "/" + episode;
  } else {
    path = "https://embed.filmu.in/api/singularity-movie?id=" + tmdb;
    referer = "https://embed.filmu.in/movie/" + tmdb;
  }
  var root = mmFetchOnceJson(path, referer);
  if (!root) return false;
  var added = false;
  function abs(base, u) {
    u = String(u || "");
    if (u.indexOf("http") === 0) return u;
    if (u === "" || base === "") return u;
    if (u.charAt(0) === "/") return base.replace(/\/+$/, "") + u;
    return base.replace(/\/+$/, "") + "/" + u;
  }
  var base = String(root._base || "");
  var sources = root.sources || [];
  for (var i = 0; i < sources.length; i++) {
    var u = abs(base, sources[i].url);
    if (u.indexOf("http") !== 0) continue;
    mmAddStream(ctx, u, mmStreamName(label, "Filmu"), String(sources[i].quality || "1080p"), "m3u8", referer);
    added = true;
  }
  var subs = root.subtitles || [];
  for (var j = 0; j < subs.length; j++) {
    mmAddSub(ctx, abs(base, subs[j].url), String(subs[j].lang || "en"), "Filmu");
  }
  if (!added) {
    var single = String(root.url || "");
    if (single === "" && root.multilingual) single = String(root.multilingual_url || "");
    if (single.indexOf("http") !== 0 && base !== "") single = abs(base, single);
    if (single.indexOf("http") === 0) {
      mmAddStream(ctx, single, mmStreamName(label, "Filmu"), String(root.quality || "1080p"), "m3u8", referer);
      added = true;
    } else if (root.m3u8_path && base !== "") {
      mmAddStream(ctx, abs(base, root.m3u8_path), mmStreamName(label, "Filmu"), String(root.quality || "1080p"), "m3u8", referer);
      added = root.m3u8_path ? true : added;
    }
  }
  return added;
}

// vidbolt.xyz resolver
function mmVidboltFetch(path) {
  var res = null;
  try {
    res = http.fetch("https://vidbolt.xyz/api/resolve?" + path, {
      headers: {
        Accept: "application/json, text/plain, */*",
        Referer: "https://vidbolt.xyz/",
        "User-Agent": MM_UA,
        "Sec-Fetch-Dest": "empty",
        "Sec-Fetch-Mode": "cors",
        "Sec-Fetch-Site": "same-origin"
      }
    });
  } catch (e) {
    return null;
  }
  if (!res || res.status === 0 || res.status >= 400) return null;
  try {
    var root = JSON.parse(res.body || "");
    return root.stream || null;
  } catch (e) {
    return null;
  }
}

function mmResolveVidbolt(ctx, server, tmdb, isTv, season, episode) {
  if (tmdb === "") return false;
  if (isTv && (!season || !episode)) return false;
  var label = server.name || "Vidbolt";
  var idPath = isTv
    ? "type=tv&id=" + tmdb + "&season=" + season + "&episode=" + episode
    : "type=movie&id=" + tmdb;
  var added = false;
  function emit(stream, srvName) {
    if (!stream) return false;
    var any = false;
    var sources = stream.sources || [];
    for (var i = 0; i < sources.length; i++) {
      var u = String(sources[i].url || "");
      if (u.indexOf("http") !== 0) continue;
      var lang = String(sources[i].language || "");
      var tag = (lang !== "" && lang.toLowerCase() !== "original") ? " " + lang : "";
      var kind = /\.m3u8(\?|$)/i.test(u) ? "m3u8" : (String(sources[i].kind || "") === "mp4" || /\.mp4(\?|$)/i.test(u) ? "mp4" : "m3u8");
      mmAddStream(ctx, u, mmStreamName(label, "Vidbolt " + srvName + " " + (sources[i].quality || "HD") + tag), String(sources[i].quality || "HD"), kind, "https://vidbolt.xyz/");
      any = true;
    }
    var subs = stream.subtitles || [];
    for (var j = 0; j < subs.length; j++) {
      mmAddSub(ctx, String(subs[j].url || ""), String(subs[j].lang || subs[j].label || "en"), String(subs[j].label || "Subtitle"));
    }
    return any;
  }
  var first = mmVidboltFetch(idPath);
  var covered = {};
  if (first && first.server) covered[String(first.server)] = true;
  if (emit(first, first && first.server ? String(first.server) : "Default")) added = true;
  var misses = 0;
  for (var k = 0; k < MM_VIDBOLT_SERVERS.length; k++) {
    if (!mmBudget(ctx)) break;
    var srv = MM_VIDBOLT_SERVERS[k];
    if (covered[srv]) continue;
    if (misses >= 2) break;
    var st = mmVidboltFetch(idPath + "&only=" + srv);
    if (emit(st, srv.charAt(0).toUpperCase() + srv.slice(1))) {
      misses = 0;
      added = true;
    } else {
      misses++;
    }
  }
  return added;
}

function watch(epId, slugParam) {
  var wStart = Date.now();
  var slug = String(slugParam || "");
  var rawEp = String(epId || "");
  var fallbackTitle = mmHumanize(slug !== "" ? slug : rawEp);
  var data = {
    title: fallbackTitle, slug: slug, url: rawEp, thumbnail: "",
    source: SOURCE_ID, streams: [], subtitles: []
  };
  var target = rawEp !== "" ? rawEp : (slug !== "" ? mmAbsUrl(slug, mmEffectiveBase()) : "");
  if (target.indexOf("http") !== 0 && target !== "") target = mmAbsUrl(target, mmEffectiveBase());
  data.url = target;
  if (target === "") return data;
  target = mmNormalizeUrl(target);
  var html = mmFetchText(target);
  if (!html) return data;
  var doc = load(html);
  var h1 = "";
  try {
    h1 = (doc("h1").text() || "").trim();
  } catch (e) {
    h1 = "";
  }
  if (h1 !== "") data.title = h1;
  try {
    var og = doc("meta[property='og:image']").attr("content") || "";
    if (og !== "") data.thumbnail = mmProxyImage(og, mmEffectiveBase());
  } catch (e) {}
  var servers = mmParseWatchConfig(html);
  if (servers.length === 0) {
    mmAddStream({ seen: {}, streams: data.streams, subs: data.subtitles, seenSubs: {} }, target, "Direct Link", "HD", "direct", null);
    return data;
  }
  var ids = mmExtractIds(servers);
  var isTv = target.indexOf("/series/") >= 0;
  var season = 0, episode = 0;
  var se = target.match(/\/season\/(\d+)\/episode\/(\d+)/);
  if (se) {
    season = parseInt(se[1], 10);
    episode = parseInt(se[2], 10);
  } else {
    var qm = target.match(/[?&]season=(\d+)/);
    if (qm) season = parseInt(qm[1], 10);
  }
  var pills = mmPills(html);
  var ctx = { seen: {}, streams: [], subs: [], seenSubs: {}, mid: [], iq: [], slow: [], unknown: [], t0: wStart };
  for (var i = 0; i < servers.length; i++) {
    var srv = servers[i];
    var host = "";
    try {
      var hm = String(srv.url || "").match(/^([a-z]+:\/\/[^\/]+)/i);
      host = hm ? hm[1].replace(/^([a-z]+:\/\/)/i, "").toLowerCase() : "";
    } catch (e) {
      host = "";
    }
    try {
      if (host.indexOf("hdplay4u.tv") >= 0) continue;
      if (host.indexOf("modiplay.xyz") >= 0) {
        try {
          log.info("multimovies: modiplay/cineverse skipped (no host bridge): " + srv.url);
        } catch (e) {}
        continue;
      }
      if (host.indexOf("iqsmartgames.com") >= 0 || host.indexOf("filesforever.link") >= 0 || host.indexOf("theneozen.com") >= 0) {
        ctx.iq.push(srv);
        continue;
      }
      if (host.indexOf("bysetayico.com") >= 0 || host.indexOf("byse") >= 0) {
        try {
          log.info("multimovies: filemoon/byse skipped (ECDSA/PoW flow): " + srv.url);
        } catch (e) {}
        continue;
      }
      // Budget guard: stop launching new network fetches after ~12s so a
      // single hanging upstream can never trip the 25s host call timeout.
      // Vidrift runs immediately (fastest, highest-yield); everything else
      // is queued for phase 2 and only runs when nothing was found yet.
      if (!mmBudget(ctx)) break;
      if (host.indexOf("vidrift.net") >= 0) mmResolveVidrift(ctx, srv);
      else if (host.indexOf("vidout.pages.dev") >= 0) ctx.mid.push(srv);
      else if (host.indexOf("vidsync.pro") >= 0) ctx.mid.push(srv);
      else if (host.indexOf("filmu.in") >= 0) ctx.mid.push(srv);
      else if (host.indexOf("bingr.one") >= 0) ctx.slow.push(srv);
      else if (host.indexOf("vidbolt.xyz") >= 0) ctx.slow.push(srv);
      else ctx.unknown.push(srv);
    } catch (e) {
      try {
        log.info("multimovies: server failed " + srv.name + ": " + (e && e.message ? e.message : e));
      } catch (e2) {}
    }
  }
  // Aggregate ALL resolvers (upstream Kotlin runs every server too): phases
  // run unconditionally, each gated by the 12s budget, stopping only when
  // time runs out — never at first success.
  if (mmBudget(ctx)) {
    for (var m = 0; m < ctx.mid.length; m++) {
      if (!mmBudget(ctx)) break;
      var msrv = ctx.mid[m];
      var mhost = "";
      try {
        var mhm = String(msrv.url || "").match(/^([a-z]+:\/\/[^\/]+)/i);
        mhost = mhm ? mhm[1].replace(/^([a-z]+:\/\/)/i, "").toLowerCase() : "";
      } catch (e) {
        mhost = "";
      }
      try {
        if (mhost.indexOf("vidout.pages.dev") >= 0) mmResolveVidout(ctx, msrv, ids.tmdb, isTv, season, episode);
        else if (mhost.indexOf("vidsync.pro") >= 0) mmResolveVidsync(ctx, msrv, ids.tmdb);
        else if (mhost.indexOf("filmu.in") >= 0) mmResolveFilmu(ctx, msrv, ids.tmdb, isTv, season, episode);
      } catch (e) {
        try {
          log.info("multimovies: server failed " + msrv.name + ": " + (e && e.message ? e.message : e));
        } catch (e2) {}
      }
    }
  }
  if (mmBudget(ctx)) {
    for (var q = 0; q < ctx.iq.length; q++) {
      if (!mmBudget(ctx)) break;
      try {
        mmResolveIqClone(ctx, ctx.iq[q]);
      } catch (e) {
        try {
          log.info("multimovies: iq-clone server failed " + ctx.iq[q].name + ": " + (e && e.message ? e.message : e));
        } catch (e2) {}
      }
    }
  }
  if (mmBudget(ctx)) {
    for (var g = 0; g < ctx.unknown.length; g++) {
      if (!mmBudget(ctx)) break;
      var gsrv = ctx.unknown[g];
      try {
        var found = mmScrapeM3U8(mmFetchOnce(String(gsrv.url || "")));
        for (var f = 0; f < found.length; f++) {
          mmAddStream(ctx, found[f], gsrv.name || "Server", "HD", "m3u8", String(gsrv.url || ""));
        }
      } catch (e) {}
    }
  }
  if (mmBudget(ctx)) {
    for (var d = 0; d < ctx.slow.length; d++) {
      if (!mmBudget(ctx)) break;
      var dsrv = ctx.slow[d];
      var dhost = "";
      try {
        var dhm = String(dsrv.url || "").match(/^([a-z]+:\/\/[^\/]+)/i);
        dhost = dhm ? dhm[1].replace(/^([a-z]+:\/\/)/i, "").toLowerCase() : "";
      } catch (e) {
        dhost = "";
      }
      try {
        if (dhost.indexOf("bingr.one") >= 0) mmResolveBingr(ctx, dsrv, ids.tmdb, isTv, season, episode, data.title, pills.year);
        else if (dhost.indexOf("vidbolt.xyz") >= 0) mmResolveVidbolt(ctx, dsrv, ids.tmdb, isTv, season, episode);
      } catch (e) {
        try {
          log.info("multimovies: slow server failed " + dsrv.name + ": " + (e && e.message ? e.message : e));
        } catch (e2) {}
      }
    }
  }
  data.streams = ctx.streams;
  data.subtitles = ctx.subs;
  if (data.streams.length === 0) {
    for (var s = 0; s < servers.length; s++) {
      if (String(servers[s].url || "").indexOf("http") === 0) {
        data.streams.push({ url: servers[s].url, name: servers[s].name || "Direct Link", quality: "HD", type: "direct" });
        break;
      }
    }
  }
  return data;
}
