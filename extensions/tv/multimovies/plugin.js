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
var MM_VIDOUT_RAW = "https://raw.githubusercontent.com/Watchout2025/api/refs/heads/main";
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

function mmWrapM3U8(url, referer) {
  try {
    var p = proxy.m3u8(url, { referer: referer });
    if (p) return p;
  } catch (e) {}
  return url;
}

function mmWrapMedia(url, referer) {
  try {
    var p = proxy.media(url, { referer: referer });
    if (p) return p;
  } catch (e) {}
  return url;
}

function mmAddStream(ctx, url, name, quality, type, referer) {
  if (!url || url.indexOf("http") !== 0) return;
  if (ctx.seen[url]) return;
  ctx.seen[url] = true;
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
    var subs = mmFetchOnceJson(MM_VIDOUT_RAW + "/sub/movie/" + tmdb + "/subtitles.json", "https://vidout.pages.dev/");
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
  var html = mmFetchOnce(embedUrl, { Referer: mmBase() + "/" });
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
      mmAddStream(ctx, u, label + " " + srvName + " " + (sources[i].quality || "HD"), String(sources[i].quality || "HD"), "m3u8", "https://bingr.one/");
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
    var srv = MM_BINGR_SERVERS[k];
    var root = null;
    if (srv.id === "s40" && isTv && season && episode) {
      root = mmFetchOnceJson("https://api.bingr.one/stream/aphelion-tv/" + tmdb + "/" + season + "/" + episode, "https://bingr.one/");
    } else {
      var q = { title: title };
      if (year) q.year = year;
      if (isTv && season) q.season = season;
      if (isTv && episode) q.episode = episode;
      root = mmPostJson("https://api.bingr.one/stream", { srv: srv.id, t: isTv ? "tv" : "movie", id: tmdb, query: q }, "https://bingr.one/", { Origin: "https://bingr.one" });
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
      headers: { Accept: "application/json, text/plain, */*", Referer: "https://vidbolt.xyz/" }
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
      var kind = String(sources[i].kind || "") === "mp4" ? "mp4" : "m3u8";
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
  var ctx = { seen: {}, streams: [], subs: [], seenSubs: {}, mid: [], slow: [], unknown: [], t0: wStart };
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
      if (host.indexOf("iqsmartgames.com") >= 0 || host.indexOf("filesforever.link") >= 0) {
        try {
          log.info("multimovies: iqsmart/filesforever skipped (no host bridge): " + srv.url);
        } catch (e) {}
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
  // Phase 2 (only when nothing found yet): vidout/vidsync/filmu first,
  // then unknown-server generic scrape, then bingr/vidbolt. Stop at the
  // first resolver that yields a stream.
  if (ctx.streams.length === 0 && mmBudget(ctx)) {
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
      if (ctx.streams.length > 0) break;
    }
  }
  if (ctx.streams.length === 0 && mmBudget(ctx)) {
    for (var g = 0; g < ctx.unknown.length; g++) {
      if (!mmBudget(ctx)) break;
      var gsrv = ctx.unknown[g];
      try {
        var found = mmScrapeM3U8(mmFetchOnce(String(gsrv.url || "")));
        for (var f = 0; f < found.length; f++) {
          mmAddStream(ctx, found[f], gsrv.name || "Server", "HD", "m3u8", String(gsrv.url || ""));
        }
      } catch (e) {}
      if (ctx.streams.length > 0) break;
    }
  }
  if (ctx.streams.length === 0 && mmBudget(ctx)) {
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
      if (ctx.streams.length > 0) break;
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
