// NetNaija plugin for Tori API (goja host).
// Ported from CloudStream NetNaija provider (NetNaija.kt / NetNaijaSources.kt).
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Scope (v1): Original + English Dub + English Hardsub only, MP4 + HLS + DASH,
// latest = trending mixed (no filter/rank rows yet).

var NN_API = "https://h5-api.aoneroom.com";
var NN_BFF = NN_API + "/wefeed-h5api-bff";
var NN_UA = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
var NN_FIREBASE = "https://cloudstreampluginhelper-default-rtdb.firebaseio.com/.json";

function nnBaseUrl() {
  try {
    var cached = cache.get("domain");
    if (cached && typeof cached === "string" && cached !== "") return cached;
  } catch (e) { /* best effort */ }
  try {
    var body = http.get(NN_FIREBASE);
    if (body) {
      var parsed = JSON.parse(body);
      var d = (parsed && (parsed.netnaija || parsed.netnaija_url || parsed.netnaija_domain)) || "";
      if (typeof d === "number") d = String(d);
      if (typeof d === "string" && d.trim() !== "") {
        d = d.replace(/\/+$/, "");
        try { cache.set("domain", d, 300); } catch (e2) {}
        return d;
      }
    }
  } catch (e) { /* fallback below */ }
  return BASE_URL;
}

function nnClientToken() {
  try {
    var ts = Math.floor(Date.now() / 1000);
    var rev = String(ts).split("").reverse().join("");
    var md5 = utils.md5(rev);
    if (!md5) return "";
    return ts + "," + md5;
  } catch (e) {
    return "";
  }
}

function nnEnsureToken() {
  try {
    var cached = cache.get("jwt");
    if (cached && typeof cached === "string" && cached !== "") return cached;
  } catch (e) { /* keep resolving */ }
  try {
    var headers = {
      "User-Agent": NN_UA,
      "Accept": "application/json",
      "Origin": BASE_URL,
      "Referer": BASE_URL + "/",
      "X-Request-Lang": "en",
      "X-Client-Info": '{"timezone":"Asia/Kolkata"}',
      "X-Client-Token": nnClientToken()
    };
    var res = http.fetch(NN_BFF + "/subject/trending?page=1&perPage=1", { headers: headers });
    if (!res || !res.headers) return "";
    var xu = res.headers["x-user"] || res.headers["X-User"] || "";
    if (!xu) return "";
    var tok = "";
    try {
      var parsed = JSON.parse(xu);
      tok = (parsed && parsed.token) || "";
    } catch (e) {
      tok = "";
    }
    if (tok) {
      try { cache.set("jwt", tok, 3600); } catch (e2) {}
      return tok;
    }
  } catch (e) { /* fall through */ }
  return "";
}

function nnAuthHeaders(extra) {
  var token = "";
  try {
    token = nnEnsureToken();
  } catch (e) {
    token = "";
  }
  var h = {
    "User-Agent": NN_UA,
    "Accept": "application/json",
    "Origin": BASE_URL,
    "Referer": BASE_URL + "/",
    "X-Request-Lang": "en",
    "X-Client-Info": '{"timezone":"Asia/Kolkata"}'
  };
  if (token && token !== "") {
    h["Cookie"] = "token=" + token;
    h["Authorization"] = "Bearer " + token;
  } else {
    var ct = nnClientToken();
    if (ct !== "") h["X-Client-Token"] = ct;
  }
  if (extra) {
    for (var k in extra) h[k] = extra[k];
  }
  return h;
}

function nnHumanize(slug) {
  var s = String(slug || "").split("?")[0].split("/").pop() || String(slug || "");
  s = s.split("-").join(" ").split("_").join(" ").trim();
  if (s === "") return "NetNaija";
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function nnDetailPath(slug) {
  var s = String(slug || "").split("?")[0];
  if (s.indexOf("/movieDetail/") >= 0) s = s.substring(s.lastIndexOf("/movieDetail/") + 13);
  else if (s.indexOf("/") >= 0) s = s.substring(s.lastIndexOf("/") + 1);
  return s;
}

// "English dub" -> "English Dub", type 1 -> "X Hardsub", original -> "Original".
function nnSourceLabel(dub) {
  if (!dub) return null;
  var lanName = dub.lanName || dub.lan_name || "";
  if (dub.original === true) return "Original";
  if (!lanName) return null;
  var base = String(lanName).split(" dub")[0].split(" sub")[0].trim();
  if (base === "") return null;
  var pretty;
  var lower = base.toLowerCase();
  if (lower === "ptbr") pretty = "PT-BR";
  else if (lower === "esla") pretty = "ES-LA";
  else pretty = base.charAt(0).toUpperCase() + base.slice(1);
  if (dub.type === 1) return pretty + " Hardsub";
  return pretty + " Dub";
}

// v1 scope: keep Original + English Dub + English Hardsub only.
function nnKeepDub(dub) {
  var label = nnSourceLabel(dub);
  if (!label) return null;
  if (label === "Original") return label;
  if (/^english(\s|$)/i.test(label)) return label;
  return null;
}

function nnSubjectToItem(s, base) {
  if (!s) return null;
  var title = s.title || "";
  var path = s.detailPath || s.detail_path || "";
  if (title === "" || path === "") return null;
  var cover = "";
  if (s.cover && s.cover.url) cover = s.cover.url;
  return {
    title: title,
    img: cover ? proxy.image(cover, base + "/") : "",
    slug: path,
    source: SOURCE_ID,
    url: base + "/movieDetail/" + path
  };
}

function nnQualityLabel(resolutions) {
  var n = parseInt(String(resolutions || ""), 10);
  if (n === 360) return "360p";
  if (n === 480) return "480p";
  if (n === 720) return "720p";
  if (n === 1080) return "1080p";
  if (!isNaN(n) && n > 0) return n + "p";
  return "HD";
}

function nnDetail(detailPath) {
  var key = "detail:" + detailPath;
  try {
    var hit = cache.get(key);
    if (hit && typeof hit === "object" && hit.subject) return hit;
  } catch (e) { /* keep fetching */ }
  var body = http.get(NN_BFF + "/detail?detailPath=" + utils.encode(detailPath), {
    headers: nnAuthHeaders()
  });
  if (!body) return null;
  var parsed = null;
  try {
    parsed = JSON.parse(body);
  } catch (e) {
    return null;
  }
  var data = (parsed && parsed.data) || null;
  if (!data || !data.subject) return null;
  try { cache.set(key, data, 300); } catch (e) {}
  return data;
}

function latest(page) {
  var p = parseInt(String(page === undefined || page === null ? "1" : page), 10);
  if (isNaN(p) || p < 1) p = 1;
  var base = nnBaseUrl();
  var out = [];
  var body = http.get(NN_BFF + "/subject/trending?page=" + p + "&perPage=24", {
    headers: nnAuthHeaders()
  });
  if (!body) return out;
  var parsed = null;
  try {
    parsed = JSON.parse(body);
  } catch (e) {
    return out;
  }
  var list = ((parsed && parsed.data && parsed.data.subjectList) || []);
  for (var i = 0; i < list.length; i++) {
    var item = nnSubjectToItem(list[i], base);
    if (item) out.push(item);
  }
  return out;
}

function search(query, page) {
  var q = String(query || "");
  if (q === "") return [];
  var p = parseInt(String(page === undefined || page === null ? "1" : page), 10);
  if (isNaN(p) || p < 1) p = 1;
  var base = nnBaseUrl();
  var out = [];
  var payload = JSON.stringify({ keyword: q, page: p, perPage: 20 });
  var body = http.post(NN_BFF + "/subject/search", payload, {
    headers: nnAuthHeaders({ "Content-Type": "application/json" })
  });
  if (!body) return out;
  var parsed = null;
  try {
    parsed = JSON.parse(body);
  } catch (e) {
    return out;
  }
  var items = ((parsed && parsed.data && parsed.data.items) || []);
  for (var i = 0; i < items.length; i++) {
    var item = nnSubjectToItem(items[i], base);
    if (item) out.push(item);
  }
  return out;
}

function info(slug, page, limit) {
  slug = String(slug || "");
  var detailPath = nnDetailPath(slug);
  var base = nnBaseUrl();
  var data = {
    title: nnHumanize(detailPath), slug: detailPath, img: "", url: base + "/movieDetail/" + detailPath,
    year: "", rating: "N/A", type: "", creator: "", source: SOURCE_ID, alternativeTitle: "",
    status: "", desc: "", tags: [], episodes: [],
    totalEpisodes: 0, totalPages: 0, currentPage: 0
  };
  if (detailPath === "") return data;
  var detail = nnDetail(detailPath);
  if (!detail) return data;
  var subject = detail.subject || {};
  var title = subject.title || nnHumanize(detailPath);
  data.title = title;
  data.url = base + "/movieDetail/" + detailPath;
  if (subject.cover && subject.cover.url) data.img = proxy.image(subject.cover.url, base + "/");
  if (subject.description) data.desc = subject.description;
  if (subject.genre) {
    String(subject.genre).split(",").forEach(function (g) {
      var t = g.trim();
      if (t !== "") data.tags.push({ name: t, slug: t });
    });
  }
  if (subject.releaseDate) data.year = String(subject.releaseDate).substring(0, 4);
  if (subject.imdbRatingValue) data.rating = String(subject.imdbRatingValue);
  if (detail.stars) {
    var names = [];
    for (var si = 0; si < detail.stars.length && si < 15; si++) {
      if (detail.stars[si] && detail.stars[si].name) names.push(detail.stars[si].name);
    }
    if (names.length > 0) data.creator = names.join(", ");
  }
  var tvType = (subject.subjectType === 2) ? "series" : "movie";
  data.type = tvType;
  var seasons = (detail.resource && detail.resource.seasons) || [];
  if (tvType === "movie" || seasons.length === 0) {
    data.type = "movie";
    data.episodes.push({
      ep: "1", title: "", by: "", createdAt: "",
      epId: "1", url: base + "/videoPlayPage/" + detailPath
    });
  } else {
    for (var sxi = 0; sxi < seasons.length; sxi++) {
      var se = parseInt(seasons[sxi] && seasons[sxi].se, 10);
      var maxEp = parseInt(seasons[sxi] && seasons[sxi].maxEp, 10);
      if (isNaN(se) || isNaN(maxEp) || maxEp < 1) continue;
      for (var ep = 1; ep <= maxEp; ep++) {
        var key = "S" + se + ":E" + ep;
        data.episodes.push({
          ep: key, title: "Episode " + ep, by: "", createdAt: "",
          epId: key, url: base + "/videoPlayPage/" + detailPath
        });
      }
    }
    // Newest first.
    data.episodes.sort(function (a, b) {
      function k(epStr) {
        var m = String(epStr || "").match(/^S(\d+):E(\d+)$/);
        return m ? [parseInt(m[1], 10), parseInt(m[2], 10)] : [0, 0];
      }
      var ka = k(a.ep), kb = k(b.ep);
      if (ka[0] !== kb[0]) return kb[0] - ka[0];
      return kb[1] - ka[1];
    });
  }
  data.totalEpisodes = data.episodes.length;
  return data;
}

function nnPushM3u8(data, hlsUrl, label, quality, base) {
  var ex = null;
  try {
    ex = proxy.video("m3u8", hlsUrl, { referer: base + "/" });
  } catch (e) {
    ex = null;
  }
  if (ex && ex.source && ex.source.length > 0) {
    ex.source.forEach(function (s) {
      data.streams.push({ url: s.url, name: s.name || (label + " HLS"), quality: s.quality || quality, type: s.type || "m3u8" });
    });
    ((ex && ex.subtitle) || []).forEach(function (s) { data.subtitles.push(s); });
    return true;
  }
  data.streams.push({
    url: proxy.m3u8(hlsUrl, { referer: base + "/", userAgent: NN_UA }),
    name: label + " HLS", quality: quality, type: "m3u8"
  });
  return true;
}

function watch(epId, slugParam) {
  epId = String(epId || "");
  var slug = String(slugParam || "");
  var detailPath = nnDetailPath(slug !== "" ? slug : epId);
  var base = nnBaseUrl();
  var data = {
    title: nnHumanize(detailPath), slug: detailPath, url: base + "/videoPlayPage/" + detailPath,
    thumbnail: "", source: SOURCE_ID, streams: [], subtitles: []
  };
  var se = 0, ep = 0;
  var m = String(epId).match(/^S(\d+):E(\d+)$/);
  if (m) {
    se = parseInt(m[1], 10);
    ep = parseInt(m[2], 10);
  } else if (epId === "1" || epId === "") {
    se = 0;
    ep = 0;
  } else {
    se = 0;
    ep = 0;
  }
  if (detailPath === "") return data;
  var detail = nnDetail(detailPath);
  if (!detail) return data;
  var subject = detail.subject || {};
  if (subject.title) data.title = subject.title;
  if (subject.cover && subject.cover.url) {
    data.thumbnail = proxy.image(subject.cover.url, base + "/");
  }
  var dubs = subject.dubs || [];
  if (dubs.length === 0) {
    dubs = [{ subjectId: subject.subjectId, detailPath: detailPath, lanName: "Original Audio", lanCode: "en", type: 0, original: true }];
  }
  var kept = [];
  for (var di = 0; di < dubs.length; di++) {
    var label = nnKeepDub(dubs[di]);
    if (label) kept.push({ dub: dubs[di], label: label });
  }
  if (kept.length === 0) return data;
  var captionRef = null;
  for (var ki = 0; ki < kept.length; ki++) {
    var dub = kept[ki].dub;
    var trackLabel = kept[ki].label;
    var dubSubjectId = dub.subjectId || "";
    var dubDetailPath = dub.detailPath || detailPath;
    if (dubSubjectId === "" || dubDetailPath === "") continue;
    var playReferer = base + "/videoPlayPage/" + dubDetailPath;
    var playUrl = NN_BFF + "/subject/play?subjectId=" + utils.encode(dubSubjectId) +
      "&se=" + se + "&ep=" + ep + "&detailPath=" + utils.encode(dubDetailPath);
    var playBody = http.get(playUrl, {
      headers: nnAuthHeaders({ "X-Source": "webNetnaijaSite", "Referer": playReferer })
    });
    if (!playBody) continue;
    var playData = null;
    try {
      playData = (JSON.parse(playBody) || {}).data || null;
    } catch (e) {
      playData = null;
    }
    if (!playData) continue;
    var mp4s = playData.streams || [];
    for (var mi = 0; mi < mp4s.length; mi++) {
      var st = mp4s[mi] || {};
      if (st.vipLocked === true) continue;
      var url = st.url || "";
      var res = st.resolutions || "";
      if (url === "" || res === "") continue;
      var qLabel = nnQualityLabel(res);
      var sizeBytes = parseInt(st.size || "0", 10);
      var sizeLabel = (!isNaN(sizeBytes) && sizeBytes > 0) ? " (" + Math.floor(sizeBytes / (1024 * 1024)) + "MB)" : "";
      data.streams.push({
        url: proxy.media(url, { referer: base + "/", userAgent: NN_UA }),
        name: "NetNaija " + trackLabel + " " + res + "p" + sizeLabel,
        quality: qLabel,
        type: "mp4"
      });
      if (!captionRef && st.id) captionRef = { streamId: st.id, subjectId: dubSubjectId, detailPath: dubDetailPath };
    }
    var dashList = playData.dash || [];
    for (var dxi = 0; dxi < dashList.length; dxi++) {
      var ds = dashList[dxi] || {};
      if (!ds.url) continue;
      data.streams.push({
        url: proxy.media(ds.url, { referer: base + "/", userAgent: NN_UA }),
        name: "NetNaija " + trackLabel + " DASH",
        quality: "Auto",
        type: "dash"
      });
    }
    var hlsList = playData.hls || [];
    for (var hi = 0; hi < hlsList.length; hi++) {
      var hs = hlsList[hi] || {};
      if (!hs.url) continue;
      nnPushM3u8(data, hs.url, "NetNaija " + trackLabel, nnQualityLabel(hs.resolutions), base);
    }
  }
  if (captionRef) {
    try {
      var capUrl = NN_BFF + "/subject/caption?format=MP4&id=" + utils.encode(captionRef.streamId) +
        "&subjectId=" + utils.encode(captionRef.subjectId) +
        "&detailPath=" + utils.encode(captionRef.detailPath);
      var capBody = http.get(capUrl, { headers: nnAuthHeaders({ "X-Source": "webNetnaijaSite" }) });
      if (capBody) {
        var capData = (JSON.parse(capBody) || {}).data || null;
        var caps = (capData && capData.captions) || [];
        for (var ci = 0; ci < caps.length; ci++) {
          var cap = caps[ci] || {};
          if (!cap.url) continue;
          var lang = cap.lanName || cap.lan || "Unknown";
          data.subtitles.push({ name: lang, url: cap.url, lang: lang });
        }
      }
    } catch (e) { /* subtitles best-effort */ }
  }
  return data;
}
