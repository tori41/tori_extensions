// Hanimu plugin for Tori API (goja host).
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Notes: hanimu is a React SPA; the catalog (~3.8k videos) ships as static
// JS chunks (hea-catalog-*.js, plain `raw` entries + dictionary-encoded
// entries expanded by the site's decoder, ported below as hmDecodeChunk).
// Chunk filenames are hashed, so they are discovered from the homepage
// HTML on every (uncached) load, mirroring hanime's shared-catalog cache.
// latest/search/filter filter and paginate client-side. Descriptions live
// only in the /hentai/<slug> SSR <noscript> block (or catalog `de` dict for
// a handful of featured entries), fetched on demand by info().
// watch() runs /stream/<stream>/master.m3u8 through proxy.video m3u8
// (segments are AES-128; the host extractor rewrites the /api/k/ key).

var HM_PER_PAGE = 24;
var HM_HH = [];
var HM_SS = [];
for (var hmI = 0; hmI < 60; hmI++) {
  var hmT = (hmI < 10 ? "0" : "") + hmI;
  HM_HH.push(hmT + ":");
  HM_SS.push(hmT + ".000Z");
}

function hmSlugify(s) {
  var t = String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-");
  var n = (t.charCodeAt(0) === 45) ? 1 : 0;
  var r = t.length - ((t.length > n && t.charCodeAt(t.length - 1) === 45) ? 1 : 0);
  return (r - n < t.length) ? t.slice(n, r) : t;
}

// Site's alphabet permutation: entry n belongs at position
// n<57 ? n+35 : n<91 ? n+36 : n+70. Applied to chunk G (tags) and T (studios).
function hmUnpermute(arr) {
  var t = [], n;
  for (n = 0; n < arr.length; n++) t[n < 57 ? n + 35 : n < 91 ? n + 36 : n + 70] = arr[n];
  return t;
}

// Port of the site's chunk decoder (_virtual_hea-catalog): expands one
// chunk's raw[] + dictionary-encoded entries into video objects, in
// chunk-local order. Global interleaving (head.order) is not needed here.
// Encoded-entry state machine over chunk.f codes:
//   'a'(97) new series X, episode 1 | 'c'(99) new series X, episode from e[]
//   'b'(98) next episode, same series | 'd'(100) episode from e[], same series
//   'e'(101) series X = S[x[]], episode from e[] | '0'(48) standalone
function hmDecodeChunk(e) {
  var D = e.raw || [], S = e.S || [], FC = e.f || "", EP = e.e || [], XI = e.x || [];
  var SL = e.sl || {}, TI = e.ti || {}, EN = e.en || [], NA = e.na || [];
  var RE = e.re || [], UP = e.up || [], DU = e.du || {}, VW = e.vw, LK = e.lk, DL = e.dl;
  var CE = e.ce || "", PI = e.pi || [], DE = e.de || {}, ST = e.st || "";
  var TG = String(e.tg || "").split(" "), L = hmUnpermute(e.G || []), R = hmUnpermute(e.T || []);
  var SD = e.sd || [];
  var hasVW = Array.isArray(VW), hasLK = Array.isArray(LK), hasDL = Array.isArray(DL);
  var U = e.n || 0;
  var W = [], G = [], PE = [], ME = [], HE = [], GE = [], XE = [], K = [];
  var q = 0, ve = D.length ? D[q][0] : -1, J = 0, ye = 0, Y = 0, be = 0;
  var X = null, Z = 0, Q = 0, xe = 0, ei, i, a, ent;
  for (ei = 0; ei < U; ei++) {
    if (ei === ve) {
      ent = D[q++];
      ve = q < D.length ? D[q][0] : -1;
      W[ei] = ent[1]; K[ei] = ent[1].slug;
      if (ent[1].stream && ent[1].stream !== ent[1].slug) W[ei].stream = ent[1].stream;
      continue;
    }
    i = FC.charCodeAt(J);
    if (i === 97 || i === 99) {
      X = S[ye++];
      if (X[0] === 0) X[0] = hmSlugify(X[1]);
      if (X[2] === 1) X[2] = X[1];
      Z = i === 97 ? 1 : EP[Y++];
    } else if (i === 98) {
      Z++;
    } else if (i === 100) {
      Z = EP[Y++];
    } else if (i === 101) {
      X = S[XI[be++]]; Z = EP[Y++];
    }
    if (SL[J] !== undefined) {
      a = SL[J];
    } else if (i === 48) {
      a = hmSlugify(TI[J] === undefined ? (X ? X[1] : "episode") + " " + Z : TI[J]) + "-1";
    } else {
      a = X[0] + "-" + Z;
    }
    Q += UP[J]; xe += PI[J];
    G[ei] = J; PE[ei] = i; ME[ei] = X; HE[ei] = Z; GE[ei] = Q; XE[ei] = xe; K[ei] = a;
    J++;
  }
  var out = [], mi, t, n, r, si, ep, o, u, d, en, titles, day, rem, up, b, x, e2, dur, C;
  for (mi = 0; mi < U; mi++) {
    t = W[mi];
    if (t) { out.push(t); continue; }
    n = G[mi]; r = PE[mi]; si = ME[mi]; ep = HE[mi]; o = GE[mi];
    d = (u = TI[n]) === undefined ? si[1] + " " + ep : u;
    en = EN[n];
    titles = {
      english: en === 0 ? si[2] + " " + ep : en,
      native: (u = NA[n]) === undefined ? si[3] + " " + ep : u
    };
    day = Math.floor(o / 86400);
    rem = o - day * 86400;
    up = new Date(day * 864e5).toISOString().slice(0, 11) +
      HM_HH[Math.floor(rem / 3600)] + HM_HH[Math.floor(rem / 60) % 60] + HM_SS[rem % 60];
    b = TG[n] || ""; x = [];
    for (e2 = 0; e2 < b.length; e2++) x[e2] = L[b.charCodeAt(e2)];
    dur = (u = DU[n]) === undefined ? Math.round(SD[n] || 0) : u;
    C = {
      slug: K[mi], title: d, titles: titles,
      studio: R[ST.charCodeAt(n)] || "", released: RE[n] || "", uploaded: up,
      duration: dur,
      views: hasVW ? VW[n] : VW, likes: hasLK ? LK[n] : LK, dislikes: hasDL ? DL[n] : DL,
      censored: CE.charCodeAt(n) === 49, pictures: XE[mi], tags: x
    };
    if (r !== 48) {
      C.series = { slug: si[0], name: si[1], episode: ep };
    }
    if ((u = DE[n]) !== undefined) C.description = u;
    out.push(C);
  }
  return out;
}

function hmStreamId(v) {
  return (v && v.stream) || (v && v.slug) || "";
}

function hmTitleOf(v) {
  if (!v) return "";
  var en = v.titles && v.titles.english;
  if (en && en !== "null") return en;
  return v.title || "";
}

function hmHumanize(slug) {
  var s = String(slug || "").split("?")[0].split("/").pop().replace(/[-_]+/g, " ").trim();
  if (s === "") return "";
  return s.split(" ").map(function (w) {
    return w ? w.charAt(0).toUpperCase() + w.slice(1) : w;
  }).join(" ");
}

function hmCover(v) {
  var st = hmStreamId(v);
  if (!st) return "";
  var url = "/api/pictures/" + st + "/cover.webp?w=320" + (v.pictures ? "&v=" + v.pictures : "");
  return proxy.image(BASE_URL + url, BASE_URL + "/");
}

function hmStill(v) {
  var st = hmStreamId(v);
  if (!st) return "";
  var url = "/api/pictures/" + st + "/still.webp?w=1280" + (v.pictures ? "&v=" + v.pictures : "");
  return proxy.image(BASE_URL + url, BASE_URL + "/");
}

function hmToCard(v) {
  return {
    title: hmTitleOf(v),
    source: SOURCE_ID,
    img: hmCover(v),
    slug: v.slug || "",
    url: BASE_URL + "/hentai/" + (v.slug || "")
  };
}

function hmUploadedMs(v) {
  var t = v.uploaded ? Date.parse(v.uploaded) : 0;
  return isNaN(t) ? 0 : t;
}

function hmSortNewest(list) {
  return list.slice().sort(function (a, b) { return hmUploadedMs(b) - hmUploadedMs(a); });
}

function hmSeriesKey(v) {
  return (v.series && v.series.slug) || v.slug || "";
}

function hmDedup(list) {
  var seen = {}, out = [];
  list.forEach(function (v) {
    var key = hmSeriesKey(v);
    if (seen[key]) return;
    seen[key] = true;
    out.push(v);
  });
  return out;
}

function hmPaginate(list, page) {
  var p = parseInt(page, 10);
  if (isNaN(p) || p < 1) p = 1;
  var from = (p - 1) * HM_PER_PAGE;
  if (from >= list.length) return [];
  return list.slice(from, Math.min(from + HM_PER_PAGE, list.length)).map(hmToCard);
}

// Load + decode the full catalog. Returns {videos, tags, studios} or null.
function hmCatalog() {
  try {
    var cached = cache.get("catalog");
    if (cached && cached.videos && cached.videos.length > 0) return cached;
  } catch (e) { /* best-effort cache */ }
  var home = "";
  try { home = http.get(BASE_URL + "/"); } catch (e) { home = ""; }
  if (!home) return null;
  var re = /\/assets\/(hea-catalog-(?:head|\d+)-[A-Za-z0-9_-]+\.js)/g;
  var seen = {}, urls = [], m;
  while ((m = re.exec(home)) !== null) {
    if (!seen[m[1]]) { seen[m[1]] = true; urls.push(BASE_URL + "/assets/" + m[1]); }
  }
  if (urls.length === 0) return null;
  var texts = [];
  try { texts = http.getAll(urls); } catch (e) { texts = []; }
  var fake = { __heaCatalog: [] };
  var anyOk = false;
  for (var ti = 0; ti < texts.length; ti++) {
    var text = texts[ti];
    if (!text) continue;
    try {
      var fn = new Function("self", text);
      fn(fake);
      anyOk = true;
    } catch (e) { /* skip broken chunk */ }
  }
  if (!anyOk) return null;
  var cat = fake.__heaCatalog;
  var videos = [];
  for (var ci = 0; ci < cat.length; ci++) {
    if (!cat[ci]) continue;
    try { videos = videos.concat(hmDecodeChunk(cat[ci])); } catch (e) { /* skip chunk */ }
  }
  if (videos.length === 0) return null;
  var head = cat.head || {};
  var tags = [];
  ((head.tags || [])).forEach(function (t) { tags.push(Array.isArray(t) ? t[0] : String(t)); });
  if (tags.length === 0) {
    var tseen = {};
    videos.forEach(function (v) {
      (v.tags || []).forEach(function (t) {
        if (!tseen[t]) { tseen[t] = true; tags.push(t); }
      });
    });
  }
  var sseen = {}, studios = [];
  videos.forEach(function (v) {
    if (v.studio && !sseen[v.studio]) { sseen[v.studio] = true; studios.push(v.studio); }
  });
  studios.sort(function (a, b) { return a.toLowerCase() < b.toLowerCase() ? -1 : 1; });
  var out = { videos: videos, tags: tags, studios: studios };
  try { cache.set("catalog", out, 600); } catch (e) { /* best-effort cache */ }
  return out;
}

function hmFind(list, slug) {
  var hit = null;
  (list || []).forEach(function (v) { if (!hit && v.slug === slug) hit = v; });
  return hit;
}

function hmNormSlug(slug) {
  var s = String(slug || "");
  if (s.indexOf(BASE_URL) === 0) s = s.slice(BASE_URL.length);
  s = s.replace(/^\/+/, "");
  if (s.indexOf("hentai/") === 0) s = s.slice("hentai/".length);
  return s.split("?")[0].replace(/\/+$/, "");
}

function hmMatches(v, q) {
  if (String(v.title || "").toLowerCase().indexOf(q) >= 0) return true;
  if (v.titles && String(v.titles.english || "").toLowerCase().indexOf(q) >= 0) return true;
  if (v.titles && String(v.titles.native || "").toLowerCase().indexOf(q) >= 0) return true;
  if (v.series && String(v.series.name || "").toLowerCase().indexOf(q) >= 0) return true;
  if (String(v.studio || "").toLowerCase().indexOf(q) >= 0) return true;
  var tags = v.tags || [];
  for (var i = 0; i < tags.length; i++) {
    if (String(tags[i] || "").toLowerCase().indexOf(q) >= 0) return true;
  }
  return false;
}

// Compact relative-date (hanime parity) for episode createdAt.
function hmRelative(dateStr) {
  if (!dateStr) return "";
  var t = Date.parse(dateStr);
  if (isNaN(t)) return String(dateStr);
  var diff = Date.now() - t, future = diff < 0;
  if (future) diff = -diff;
  var mins = Math.floor(diff / 60000), hours = diff / 3600000;
  if (hours < 1) {
    if (mins < 1) return future ? "in a few seconds" : "just now";
    return future ? (mins === 1 ? "in 1 minute" : "in " + mins + " minutes")
                  : (mins === 1 ? "1 minute ago" : mins + " minutes ago");
  }
  if (hours < 24) {
    var h = Math.floor(hours);
    return future ? (h === 1 ? "in 1 hour" : "in " + h + " hours")
                  : (h === 1 ? "1 hour ago" : h + " hours ago");
  }
  if (hours < 48) return future ? "tomorrow" : "yesterday";
  if (hours < 720) {
    var d = Math.floor(hours / 24);
    return future ? (d === 1 ? "in 1 day" : "in " + d + " days")
                  : (d === 1 ? "1 day ago" : d + " days ago");
  }
  if (hours < 8760) {
    var mo = Math.floor(hours / 720);
    return future ? (mo === 1 ? "in 1 month" : "in " + mo + " months")
                  : (mo === 1 ? "1 month ago" : mo + " months ago");
  }
  var y = Math.floor(hours / 8760);
  return future ? (y === 1 ? "in 1 year" : "in " + y + " years")
                : (y === 1 ? "1 year ago" : y + " years ago");
}

function hmCleanText(s) {
  var out = String(s || "");
  try { out = utils.cleanTextAdvanced(out); } catch (e) { /* keep raw */ }
  out = out.replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
           .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
           .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");
  return out.trim();
}

// Description from the SSR <noscript> block of /hentai/<slug>:
// paragraphs are [Also known as…], DESC, studio-meta, tags — take the
// first paragraph that is none of the other three.
function hmFetchDesc(slug) {
  var body = "";
  try { body = http.get(BASE_URL + "/hentai/" + slug); } catch (e) { body = ""; }
  if (!body) return "";
  var ns = body.match(/<noscript>([\s\S]*?)<\/noscript>/);
  var html = ns ? ns[1] : body;
  var re = /<p>([\s\S]*?)<\/p>/g, m;
  while ((m = re.exec(html)) !== null) {
    var raw = m[1];
    if (raw.indexOf('href="/studio/') >= 0 || raw.indexOf('href="/tag/') >= 0) continue;
    var text = hmCleanText(raw.replace(/<[^>]*>/g, " "));
    if (text === "" || text.indexOf("Also known as") === 0) continue;
    return text;
  }
  return "";
}

function latest(page) {
  var cat = hmCatalog();
  if (!cat) return [];
  return hmPaginate(hmDedup(hmSortNewest(cat.videos)), page);
}

function search(query, page) {
  var cat = hmCatalog();
  if (!cat) return [];
  var q = String(query || "").toLowerCase().trim();
  var list = cat.videos;
  if (q !== "") list = list.filter(function (v) { return hmMatches(v, q); });
  return hmPaginate(hmDedup(hmSortNewest(list)), page);
}

function info(slug) {
  slug = hmNormSlug(slug);
  var cat = hmCatalog();
  if (!cat) return null;
  var hit = hmFind(cat.videos, slug);
  if (!hit) return null;
  var seriesName = (hit.series && hit.series.name) || hmTitleOf(hit);
  var year = String(hit.released || "").split("-")[0] || "";
  var data = {
    title: seriesName, slug: hit.slug, img: hmCover(hit),
    url: BASE_URL + "/hentai/" + hit.slug, year: year,
    rating: "N/A", type: "", creator: hit.studio || "", source: SOURCE_ID,
    alternativeTitle: hit.title || "", status: "N/A", desc: "", tags: [],
    episodes: [], totalEpisodes: 0, totalPages: 0, currentPage: 0
  };
  var votes = (Number(hit.likes) || 0) + (Number(hit.dislikes) || 0);
  if (votes > 0) data.rating = String(Math.round((Number(hit.likes) || 0) / votes * 100));
  if (hit.description) {
    data.desc = hmCleanText(hit.description);
  } else {
    data.desc = hmFetchDesc(hit.slug);
  }
  (hit.tags || []).forEach(function (t) { data.tags.push({ name: t, slug: t }); });
  var sibs;
  if (hit.series && hit.series.slug) {
    sibs = cat.videos.filter(function (v) { return v.series && v.series.slug === hit.series.slug; });
  } else {
    sibs = [hit];
  }
  if (sibs.length === 0) sibs = [hit];
  sibs = sibs.slice().sort(function (a, b) {
    var ea = a.series ? a.series.episode : 1, eb = b.series ? b.series.episode : 1;
    if (eb !== ea) return eb - ea;
    return hmUploadedMs(b) - hmUploadedMs(a);
  });
  sibs.forEach(function (v) {
    data.episodes.push({
      ep: String(v.series ? v.series.episode : 1),
      title: hmTitleOf(v) === seriesName ? "" : hmTitleOf(v),
      by: v.studio || "",
      createdAt: hmRelative(v.uploaded || ""),
      url: BASE_URL + "/hentai/" + v.slug, epId: v.slug
    });
  });
  data.totalEpisodes = data.episodes.length;
  data.totalPages = 1;
  data.currentPage = 1;
  return data;
}

function watch(epId, slugParam) {
  epId = hmNormSlug(epId || slugParam || "");
  var data = {
    title: hmHumanize(epId) || ("Episode " + epId), slug: epId,
    url: BASE_URL + "/hentai/" + epId, thumbnail: "",
    source: SOURCE_ID, streams: [], subtitles: []
  };
  var v = null;
  try {
    var cat = hmCatalog();
    if (cat) v = hmFind(cat.videos, epId);
  } catch (e) { v = null; }
  var streamId = epId;
  if (v) {
    var t = hmTitleOf(v);
    if (t) data.title = t;
    data.thumbnail = hmCover(v);
    streamId = hmStreamId(v) || epId;
  }
  var master = BASE_URL + "/stream/" + streamId + "/master.m3u8";
  var ex = null;
  try { ex = proxy.video("m3u8", master, { referer: BASE_URL + "/" }); } catch (e) { ex = null; }
  if (ex && ex.source && ex.source.length > 0) {
    ex.source.forEach(function (s) {
      data.streams.push({ url: s.url, name: s.name || s.quality || "HLS", quality: s.quality || s.name, type: s.type });
    });
  } else {
    data.streams.push({ url: proxy.media(master, { referer: BASE_URL + "/" }), name: "Direct Link", quality: "HD", type: "direct" });
  }
  return data;
}

function hmStrList(v) {
  if (v === undefined || v === null) return [];
  if (Array.isArray(v)) {
    return v.map(function (x) { return String(x); }).filter(function (x) { return x !== ""; });
  }
  var s = String(v);
  return s === "" ? [] : [s];
}

function hmOptValues(list) {
  return (list || []).map(function (s) { return { name: s, slug: s }; });
}

function filterValues() {
  var out = [
    { name: "Search", key: "s", placeholder: "Search hanimu...", type: "input" }
  ];
  var cat = null;
  try { cat = hmCatalog(); } catch (e) { cat = null; }
  if (cat) {
    out.push({ name: "Tags", key: "tags", type: "multi-select-checkbox", values: hmOptValues(cat.tags) });
    out.push({ name: "Studios", key: "studios", type: "multi-select-checkbox", values: hmOptValues(cat.studios) });
  }
  out.push({ name: "─────────────────", key: "", type: "separator" });
  out.push({ name: "Censored Filter", key: "censored", type: "select", placeholder: "Select censored filter",
    values: [{ name: "All", slug: "all" }, { name: "Uncensored Only", slug: "uncensored" }, { name: "Censored Only", slug: "censored" }] });
  out.push({ name: "Tags Mode", key: "tags_mode", type: "select", placeholder: "Select tags mode",
    values: [{ name: "AND", slug: "AND" }, { name: "OR", slug: "OR" }] });
  out.push({ name: "Sort By", key: "order_by", type: "select", placeholder: "Select sort",
    values: [{ name: "Uploads", slug: "uploaded" }, { name: "Views", slug: "views" }, { name: "Likes", slug: "likes" },
             { name: "Release", slug: "released" }, { name: "Alphabetical", slug: "title" }] });
  out.push({ name: "Ordering", key: "ordering", type: "select", placeholder: "Select ordering",
    values: [{ name: "Descending", slug: "desc" }, { name: "Ascending", slug: "asc" }] });
  return out;
}

function filter(query, page, params) {
  var cat = hmCatalog();
  if (!cat) return [];
  params = params || {};
  var q = String(query || params.s || "").toLowerCase().trim();
  var censored = String(params.censored || "");
  var tagsMode = String(params.tags_mode || "OR").toUpperCase();
  var orderBy = String(params.order_by || "uploaded");
  var ordering = String(params.ordering || "desc");
  var incTags = hmStrList(params.tags).map(function (s) { return s.toLowerCase(); });
  var blkTags = hmStrList(params.blacklist).map(function (s) { return s.toLowerCase(); });
  var studios = hmStrList(params.studios).map(function (s) { return s.toLowerCase(); });
  var filtered = cat.videos.filter(function (v) {
    if (q !== "" && !hmMatches(v, q)) return false;
    if (censored === "uncensored" && v.censored) return false;
    if (censored === "censored" && !v.censored) return false;
    if (studios.length > 0 && studios.indexOf(String(v.studio || "").toLowerCase()) < 0) return false;
    var vtags = (v.tags || []).map(function (t) { return String(t).toLowerCase(); });
    if (blkTags.length > 0) {
      for (var bi = 0; bi < blkTags.length; bi++) {
        if (vtags.indexOf(blkTags[bi]) >= 0) return false;
      }
    }
    if (incTags.length > 0) {
      var isAnd = tagsMode === "AND", tm = false;
      for (var ti = 0; ti < incTags.length; ti++) {
        var found = vtags.indexOf(incTags[ti]) >= 0;
        if (isAnd && !found) { tm = false; break; }
        if (found) tm = true;
      }
      if (!tm) return false;
    }
    return true;
  });
  filtered = filtered.slice().sort(function (a, b) {
    var less;
    if (orderBy === "views") less = (Number(b.views) || 0) - (Number(a.views) || 0);
    else if (orderBy === "likes") less = (Number(b.likes) || 0) - (Number(a.likes) || 0);
    else if (orderBy === "released") {
      less = String(b.released || "") < String(a.released || "") ? -1 :
             (String(b.released || "") > String(a.released || "") ? 1 : 0);
    } else if (orderBy === "title") {
      var ba = hmTitleOf(b).toLowerCase(), aa = hmTitleOf(a).toLowerCase();
      less = ba < aa ? -1 : (ba > aa ? 1 : 0);
    } else {
      less = hmUploadedMs(b) - hmUploadedMs(a);
    }
    return ordering === "asc" ? -less : less;
  });
  return hmPaginate(hmDedup(filtered), page);
}
