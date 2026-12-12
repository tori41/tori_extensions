// GoTaku plugin for Tori API (goja host).
// Ported from github.com/KSHITIJ8473/raghav GoTaku CloudStream source.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, crypto, utils, log.
//
// Site: https://gotaku.to (domain rotates via Firebase RTDB, cached 5 min).
// API: {site}/api/v1/titles (PLAIN JSON: latest/search/detail) —
//      episodes + embed endpoints are SEALED binary (version byte 10, then
//      12-byte IV + AES-256-GCM keyed by HKDF-SHA256(apiSeed,"api-seal|v1"),
//      zlib body). Unsealed here with the generic crypto.* bridge:
//      getBytes -> crypto.fromBytes -> slice -> hkdf -> aesGcmDecrypt ->
//      inflate("zlib") -> b64ToUtf8. Binary never touches JS strings.
//
// NOTE (verified 2026-12-12): /title pages are SPA shells (~3.2KB, no SSR
// data), so HTML scraping is not an option; the JSON API is the only path.
// watch() resolves embed -> data-manifest-base/stamp -> encrypted manifest ->
// encrypted master playlist (decrypted in JS to verify the chain), then
// returns ONE adaptive stream via the Go decrypting proxy
// (/api/gotaku-proxy, proxy.gotaku): the proxy re-fetches master/variant/
// segments server-side, decrypts playlists (playlistKey = HKDF(keySeed,
// token, "pl|v1")) and unmasks segments (AES-CTR), so playback is plain HLS.

var GT_API_SEED_B64 = "HmPO7LAa5JM3I5h7BhF+syi1xdLCWugj9xSCK0d1e1I=";
var GT_MANIFEST_SEED_B64 = "RY5UA8QKczMnBt9AYZPdawQKLql6a7WbUrKUphAG5u8=";
var GT_ZERO_SALT_B64 = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
var GT_FB_URL = "https://cloudstreampluginhelper-default-rtdb.firebaseio.com/.json";
var GT_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

// b64std -> b64url_nopad (for manifest paths, mirrors b64EncodeUrl).
function gtUrl(b64) {
  return String(b64 || "").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function gtSite() {
  var cached = null;
  try { cached = cache.get("domain"); } catch (e) { cached = null; }
  if (typeof cached === "string" && cached !== "") return cached;
  var site = BASE_URL;
  try {
    var fb = http.getJson(GT_FB_URL);
    if (fb && typeof fb.gotaku === "string" && fb.gotaku !== "") {
      site = fb.gotaku.replace(/\/+$/g, "");
    }
  } catch (e) { /* keep default */ }
  try { cache.set("domain", site, 300); } catch (e) {}
  return site;
}

function gtApi() {
  return gtSite() + "/api/v1";
}

function gtBrowserHeaders(extra) {
  var h = {
    "User-Agent": GT_UA,
    "Accept": "*/*",
    "Accept-Language": "en-US,en;q=0.9",
    "Sec-Fetch-Dest": "empty",
    "Sec-Fetch-Mode": "cors",
    "Sec-Fetch-Site": "cross-site"
  };
  if (extra && typeof extra === "object") {
    for (var k in extra) h[k] = extra[k];
  }
  return h;
}

// Unseal a sealed endpoint body (number[] from http.getBytes) -> UTF-8 JSON
// string, or "". Non-sealed callers must use http.getJson directly.
function gtUnsealBytes(arr) {
  if (!arr) return "";
  var blob = "";
  try { blob = crypto.fromBytes(arr); } catch (e) { return ""; }
  if (!blob) return "";
  var v = -1;
  try { v = crypto.byteAt(blob, 0); } catch (e) { return ""; }
  if (v !== 10) return "";
  var iv = "", ct = "", key = "", plainB64 = "", jsonB64 = "";
  try {
    iv = crypto.slice(blob, 1, 13);
    ct = crypto.slice(blob, 13);
    key = crypto.hkdf("sha256", GT_API_SEED_B64, GT_ZERO_SALT_B64, "api-seal|v1", 32);
    plainB64 = crypto.aesGcmDecrypt(key, iv, ct);
    if (!plainB64) return "";
    jsonB64 = crypto.inflate(plainB64, "zlib");
    if (!jsonB64) return "";
    return crypto.b64ToUtf8(jsonB64);
  } catch (e) {
    return "";
  }
}

function gtItem(e) {
  if (!e || typeof e !== "object") return null;
  var id = e.id || "";
  var name = e.name || "";
  if (id === "" || name === "") return null;
  var poster = e.poster_url || e.backdrop_url || "";
  var slug = "title/" + id;
  return {
    title: name,
    img: poster ? proxy.image(poster, gtSite() + "/") : "",
    slug: slug,
    source: SOURCE_ID,
    url: gtSite() + "/" + slug
  };
}

function gtTitles(params) {
  var qs = [];
  for (var k in params) {
    if (params[k] !== undefined && params[k] !== null && String(params[k]) !== "") {
      qs.push(k + "=" + utils.encode(String(params[k])));
    }
  }
  var resp = null;
  try {
    resp = http.getJson(gtApi() + "/titles" + (qs.length > 0 ? "?" + qs.join("&") : ""), {
      headers: { "Referer": gtSite() + "/", "Accept": "application/json" }
    });
  } catch (e) { resp = null; }
  var out = [];
  if (resp && Array.isArray(resp.data)) {
    resp.data.forEach(function (e) {
      var it = gtItem(e);
      if (it) out.push(it);
    });
  }
  var hasMore = !!(resp && resp.meta && resp.meta.has_more === true);
  return { items: out, hasMore: hasMore };
}

function latest(page) {
  var p = parseInt(page, 10);
  if (isNaN(p) || p < 1) p = 1;
  return gtTitles({ sort: "latest", limit: "28", page: String(p) }).items;
}

function search(query, page) {
  var q = String(query || "").trim();
  if (q === "") return [];
  var p = parseInt(page, 10);
  if (isNaN(p) || p < 1) p = 1;
  return gtTitles({ q: q, limit: "28", page: String(p) }).items;
}

function filterValues() {
  return GT_FILTER_VALUES;
}

function filter(query, page, params) {
  params = params || {};
  var p = parseInt(page, 10);
  if (isNaN(p) || p < 1) p = 1;
  function first(v) {
    if (v === undefined || v === null) return "";
    if (Array.isArray(v)) return v.length > 0 ? String(v[0]) : "";
    return String(v);
  }
  var q = String(query || "").trim();
  if (q === "") q = first(params.s).trim();
  var t = {
    limit: "28",
    page: String(p)
  };
  if (q !== "") {
    t.q = q;
    return gtTitles(t).items;
  }
  var sort = first(params.sort).trim();
  t.sort = sort !== "" ? sort : "latest";
  var track = first(params.track).trim();
  if (track !== "" && track !== "all") t.track = track;
  var type = first(params.type).trim();
  if (type !== "" && type !== "all") t.type = type;
  return gtTitles(t).items;
}

function gtTitleId(slug) {
  var s = String(slug || "").trim();
  if (s.indexOf("/") === 0) s = s.substring(1);
  if (s.indexOf("title/") === 0) s = s.substring(6);
  return s.split("?")[0].split("/")[0];
}

function gtDetail(titleId) {
  if (!titleId) return null;
  var resp = null;
  try {
    resp = http.getJson(gtApi() + "/titles/" + utils.encode(titleId), {
      headers: { "Referer": gtSite() + "/", "Accept": "application/json" }
    });
  } catch (e) { resp = null; }
  if (resp && resp.data && resp.data.title) return resp.data.title;
  return null;
}

function gtEpisodes(titleId) {
  if (!titleId) return [];
  var cacheKey = "episodes:" + titleId;
  try {
    var hit = cache.get(cacheKey);
    if (hit && Array.isArray(hit) && hit.length > 0) return hit;
  } catch (e) {}
  var arr = null;
  try {
    arr = http.getBytes(gtApi() + "/titles/" + utils.encode(titleId) + "/episodes?k=10", {
      headers: gtBrowserHeaders({ "Referer": gtSite() + "/", "Accept": "application/json" })
    });
  } catch (e) { arr = null; }
  if (!arr) return [];
  var text = gtUnsealBytes(arr);
  if (!text) {
    log.error("gotaku episodes unseal failed for " + titleId);
    return [];
  }
  var parsed = null;
  try { parsed = JSON.parse(text); } catch (e) { parsed = null; }
  var list = (parsed && Array.isArray(parsed.data)) ? parsed.data : [];
  try { if (list.length > 0) cache.set(cacheKey, list, 300); } catch (e) {}
  return list;
}

function gtEpisodeName(entry) {
  var num = entry.number;
  var base = (typeof entry.name === "string" && entry.name !== "") ? entry.name : ("Episode " + (num === undefined || num === null ? (entry.label || "") : num));
  var label = entry.label || "";
  if (base !== "" && label !== "" && base !== label && !/^\d+$/.test(label)) {
    return base + " (" + label + ")";
  }
  return base || ("Episode " + (num === undefined || num === null ? "" : num));
}

function info(slug) {
  slug = String(slug || "");
  var titleId = gtTitleId(slug);
  var data = {
    title: "", slug: slug, img: "", url: gtSite() + "/" + slug, year: "", rating: "N/A",
    type: "", creator: "", source: SOURCE_ID, alternativeTitle: "",
    status: "", desc: "", tags: [], episodes: [],
    totalEpisodes: 0, totalPages: 0, currentPage: 0
  };
  if (titleId === "") return data;
  var d = gtDetail(titleId);
  if (!d) return data;
  data.title = d.name || "";
  data.img = (d.poster_url || d.backdrop_url) ? proxy.image(d.poster_url || d.backdrop_url, gtSite() + "/") : "";
  data.desc = (typeof d.synopsis === "string") ? d.synopsis : "";
  if (typeof d.year === "number") data.year = String(d.year);
  else if (d.year) data.year = String(d.year);
  data.rating = d.age_rating || "N/A";
  data.type = d.format || "";
  data.status = d.status || "";
  if (d.season) data.status = data.status ? (data.status + " • " + d.season) : d.season;
  if (Array.isArray(d.genres)) {
    d.genres.forEach(function (g) {
      if (g && g.name) data.tags.push({ name: g.name, slug: String(g.name).toLowerCase() });
    });
  }
  if (Array.isArray(d.studios) && d.studios.length > 0 && d.studios[0]) {
    data.creator = d.studios[0].name || d.studios[0] || "";
    if (typeof data.creator !== "string") data.creator = "";
  }
  var eps = gtEpisodes(titleId);
  var subs = [], dubs = [];
  eps.forEach(function (entry) {
    if (!entry || typeof entry !== "object" || !entry.id) return;
    var num = (typeof entry.number === "number") ? entry.number : 0;
    var base = {
      ep: String(num),
      title: gtEpisodeName(entry),
      by: "",
      createdAt: (typeof entry.aired_at === "string") ? entry.aired_at : "",
      url: gtSite() + "/title/" + titleId
    };
    if (entry.sub === true) {
      var s = {};
      for (var k in base) s[k] = base[k];
      s.epId = entry.id + "|sub";
      subs.push(s);
    }
    if (entry.dub === true) {
      var x = {};
      for (var k2 in base) x[k2] = base[k2];
      x.epId = entry.id + "|dub";
      dubs.push(x);
    }
  });
  function desc(a, b) {
    return (parseFloat(b.ep) || 0) - (parseFloat(a.ep) || 0);
  }
  // Global newest-first across tracks (sub entry sorts before dub on ties).
  var all = subs.concat(dubs);
  all.sort(function (a, b) {
    var d = (parseFloat(b.ep) || 0) - (parseFloat(a.ep) || 0);
    if (d !== 0) return d;
    var as = a.epId.indexOf("|sub") >= 0 ? 0 : 1;
    var bs = b.epId.indexOf("|sub") >= 0 ? 0 : 1;
    return as - bs;
  });
  data.episodes = all;
  data.totalEpisodes = data.episodes.length;
  return data;
}

// Embed -> manifest -> master playlist. Returns {master, manifest} or null.
function gtResolve(episodeId, track) {
  var site = gtSite();
  var embedText = "";
  try {
    var arr = http.getBytes(gtApi() + "/episodes/" + utils.encode(episodeId) + "/embed?type=" + utils.encode(track) + "&k=10", {
      headers: gtBrowserHeaders({ "Referer": site + "/", "Accept": "application/json" })
    });
    embedText = gtUnsealBytes(arr);
  } catch (e) { embedText = ""; }
  if (!embedText) return null;
  var embedUrl = "";
  try {
    var ej = JSON.parse(embedText);
    if (ej && ej.data && typeof ej.data.url === "string") embedUrl = ej.data.url;
  } catch (e) {}
  if (embedUrl === "") return null;
  var pageUrl = embedUrl.indexOf("http") === 0 ? embedUrl : site + embedUrl;
  var html = "";
  try {
    html = http.get(pageUrl, { headers: gtBrowserHeaders({ "Referer": site + "/" }) });
  } catch (e) { html = ""; }
  if (!html) return null;
  var base = "", stamp = "";
  var m1 = /data-manifest-base="([^"]+)"/.exec(html);
  var m2 = /data-manifest-stamp="([^"]+)"/.exec(html);
  if (m1) base = m1[1];
  if (m2) stamp = m2[1];
  if (base === "" || stamp === "") return null;
  var nonceB64 = "";
  try { nonceB64 = crypto.randomBytes(16); } catch (e) { return null; }
  var payloadB64 = "";
  try { payloadB64 = crypto.utf8ToB64(JSON.stringify({ nonce: gtUrl(nonceB64), stamp: stamp })); } catch (e) { return null; }
  var enc = null;
  try { enc = crypto.aesGcmEncrypt({ key: GT_MANIFEST_SEED_B64, plain: payloadB64, plainEnc: "b64" }); } catch (e) { enc = null; }
  if (!enc || !enc.iv || !enc.data) return null;
  var combined = "";
  try { combined = crypto.concat(enc.iv, enc.data); } catch (e) { return null; }
  if (!combined) return null;
  var manifestBody = "";
  try {
    manifestBody = http.get(base + "/" + gtUrl(combined), {
      headers: gtBrowserHeaders({ "Referer": site + "/", "Accept": "text/plain" })
    });
  } catch (e) { manifestBody = ""; }
  if (!manifestBody) return null;
  var manifest = null;
  try {
    var mKey = crypto.hkdf("sha256", GT_MANIFEST_SEED_B64, nonceB64, "manifest-resp|v1", 32);
    // Body is base64 text; slice() operates on decoded bytes, so offsets
    // are byte offsets into the sealed blob (iv 0..12, payload 12..).
    var normB64 = String(manifestBody).trim();
    var ivPart = crypto.slice(normB64, 0, 12);
    var dataPart = crypto.slice(normB64, 12);
    var plainB64 = crypto.aesGcmDecrypt(mKey, ivPart, dataPart);
    if (!plainB64) return null;
    manifest = JSON.parse(crypto.b64ToUtf8(plainB64));
  } catch (e) {
    log.error("gotaku manifest open failed");
    return null;
  }
  if (!manifest || !manifest.source || !manifest.token || !manifest.keySeed) return null;
  var masterText = "";
  try {
    var tokenB64 = crypto.utf8ToB64(manifest.token);
    var plKey = crypto.hkdf("sha256", manifest.keySeed, tokenB64, "pl|v1", 32);
    var mArr = http.getBytes(manifest.source, {
      headers: gtBrowserHeaders({ "Referer": site + "/", "Origin": site })
    });
    if (!mArr) return null;
    var mBlobB64 = crypto.fromBytes(mArr);
    var mTextB64 = crypto.aesGcmDecrypt(plKey, crypto.slice(mBlobB64, 0, 12), crypto.slice(mBlobB64, 12));
    if (!mTextB64) return null;
    masterText = crypto.b64ToUtf8(mTextB64);
  } catch (e) {
    log.error("gotaku master decrypt failed: " + (e && e.message ? e.message : e));
    return null;
  }
  if (!masterText || masterText.indexOf("#EXTM3U") !== 0) return null;
  return { master: masterText, manifest: manifest, embedOrigin: gtOrigin(base), base: base };
}

function gtOrigin(u) {
  var m = /^https?:\/\/[^\/]+/.exec(String(u || ""));
  return m ? m[0] : gtSite();
}

function watch(epId, slugParam) {
  var raw = String(epId || "");
  var slug = String(slugParam || "");
  var titleId = gtTitleId(slug);
  var data = {
    title: "", slug: slug, url: gtSite() + "/" + slug, thumbnail: "",
    source: SOURCE_ID, streams: [], subtitles: []
  };
  if (titleId !== "") {
    try {
      var d = gtDetail(titleId);
      if (d) {
        data.title = d.name || "";
        data.thumbnail = (d.poster_url || d.backdrop_url) ? proxy.image(d.poster_url || d.backdrop_url, gtSite() + "/") : "";
      }
    } catch (e) {}
  }
  if (data.title === "") {
    data.title = titleId !== "" ? titleId.replace(/-/g, " ") : "GoTaku";
  }
  if (raw === "") return data;
  var parts = raw.split("|");
  var episodeId = parts[0] || "";
  var track = parts[1] || "sub";
  if (episodeId === "") return data;
  var trackLabel = track === "dub" ? "Dub" : "Hardsub";
  var resolved = null;
  try {
    resolved = gtResolve(episodeId, track === "dub" ? "dub" : "hard_sub");
  } catch (e) {
    log.error("gotaku resolve failed: " + (e && e.message ? e.message : e));
    resolved = null;
  }
  if (!resolved) return data;
  var masterUrl = (resolved.manifest && resolved.manifest.source) || "";
  if (masterUrl === "") return data;
  // Playable path: the generic decrypting HLS proxy (/api/hls-proxy,
  // proxy.hls, driver "gotaku") re-fetches master/variant/segments
  // server-side, decrypts them, and rewrites nested URLs — the player sees
  // plain HLS (adaptive master). Future encrypted-HLS sources reuse this:
  // new HLSDriver server-side + same proxy.hls call with their own params.
  var segBytes = 0;
  try {
    if (resolved.manifest && resolved.manifest.obf && resolved.manifest.obf.segmentBytes) {
      segBytes = parseInt(resolved.manifest.obf.segmentBytes, 10) || 0;
    }
  } catch (e) {}
  var proxyUrl = "";
  try {
    proxyUrl = proxy.hls({
      driver: "gotaku",
      mode: "master",
      url: masterUrl,
      site: gtSite(),
      base: resolved.base,
      stamp: resolved.manifest.stamp || "",
      tok: resolved.manifest.token || "",
      exp: String(resolved.manifest.expiresAt || ""),
      seed: resolved.manifest.keySeed || "",
      seg: String(segBytes)
    });
  } catch (e) {
    proxyUrl = "";
  }
  if (proxyUrl !== "") {
    data.streams.push({
      url: proxyUrl,
      name: "GoTaku " + trackLabel,
      quality: "Auto",
      type: "m3u8"
    });
  }
  // Never return zero streams when the upstream chain worked.
  return data;
}

var GT_FILTER_VALUES = [
  { name: "Search", key: "s", placeholder: "Search anime...", type: "input" },
  {
    name: "Sort", key: "sort", placeholder: "Select sort order", type: "select",
    values: [
      { name: "Recently Updated", slug: "latest" },
      { name: "Trending Today", slug: "trending_day" },
      { name: "Trending This Week", slug: "trending_week" }
    ]
  },
  {
    name: "Track", key: "track", placeholder: "Sub / Dub", type: "select",
    values: [
      { name: "All", slug: "all" },
      { name: "Sub", slug: "sub" },
      { name: "Dub", slug: "dub" }
    ]
  },
  {
    name: "Type", key: "type", placeholder: "Select type", type: "select",
    values: [
      { name: "All", slug: "all" },
      { name: "TV", slug: "TV" },
      { name: "Movie", slug: "MOVIE" },
      { name: "ONA", slug: "ONA" },
      { name: "OVA", slug: "OVA" },
      { name: "Special", slug: "SPECIAL" }
    ]
  }
];
