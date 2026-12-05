// PrimeVideo (NetMirror NewTV) plugin for Tori API (goja host).
// Ported from tori_api/controllers/tv/primevideo.go — structurally the
// netflix twin with these deltas: ott "pv" (no CF session use, fixed UAs),
// /pv/341 poster default, word-split season parsing, slug excluded from
// the season loop, movie episodes carry the title, wider genre/rating keys,
// episodes.php takes s+id params, watch falls back to slug only if set.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Module vars mirror the Go package vars (per-VM: API base, bypass
// cookie + timestamp, title cache). Watch runs the NewTV player first,
// then the net27 TMDB backup — same order as Go's sequential sections.

var NF_NEW_URL = "https://net77.cc";
var NF_IMG_CDN = "https://imgcdn.kim";
var NF_OTT = "pv";
var NF_BYPASS_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36";
var NF_MOBILE_UA = "Mozilla/5.0 (Linux; Android 13; Pixel 5 Build/TQ3A.230901.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/144.0.7559.132 Safari/537.36 /OS.Gatu v3.0";
var NF_NEWTv_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:136.0) Gecko/20100101 Firefox/136.0 /OS.GatuNewTV v1.0";
var NF_TMDB_API = "https://api.themoviedb.org/3";
var NF_TMDB_KEY = "6c5531ab27def1ba7c317754e4a08c20";
var NF_NET27 = "https://net27.cc";

var NF_DOMAINS = [
  "aHR0cHM6Ly9tb2JpbGVkZXRlY3RzLmNvbQ==",
  "aHR0cHM6Ly9tb2JpbGVkZXRlY3QuYXBw",
  "aHR0cHM6Ly9tb2JpZGV0ZWN0LmFydA==",
  "aHR0cHM6Ly9tb2JpZGV0ZWN0LmNj",
  "aHR0cHM6Ly9tb2JpZGV0ZWN0LmNsaWNr",
  "aHR0cHM6Ly9tb2JpZGV0ZWN0Lmluaw==",
  "aHR0cHM6Ly9tb2JpZGV0ZWN0LmxpdmU=",
  "aHR0cHM6Ly9tb2JpZGV0ZWN0LnBybw==",
  "aHR0cHM6Ly9tb2JpZGV0ZWN0LnNob3A=",
  "aHR0cHM6Ly9tb2JpZGV0ZWN0LnNpdGU=",
  "aHR0cHM6Ly9tb2JpZGV0ZWN0LnNwYWNl",
  "aHR0cHM6Ly9tb2JpZGV0ZWN0LnN0b3Jl",
  "aHR0cHM6Ly9tb2JpZGV0ZWN0LnppcA==",
  "aHR0cHM6Ly9tb2JpZGV0ZWN0Lndpa2k=",
  "aHR0cHM6Ly9tb2JpZGV0ZWN0Lnh5eg==",
  "aHR0cHM6Ly9tb2JpbGVkZXRlY3RzLmFydA==",
  "aHR0cHM6Ly9tb2JpbGVkZXRlY3RzLmNj",
  "aHR0cHM6Ly9tb2JpbGVkZXRlY3RzLmluZm8=",
  "aHR0cHM6Ly9tb2JpbGVkZXRlY3RzLmluaw==",
  "aHR0cHM6Ly9tb2JpbGVkZXRlY3RzLmxpdmU=",
  "aHR0cHM6Ly9tb2JpbGVkZXRlY3RzLnBybw==",
  "aHR0cHM6Ly9tb2JpbGVkZXRlY3RzLnN0b3Jl",
  "aHR0cHM6Ly9tb2JpbGVkZXRlY3RzLnRvcA==",
  "aHR0cHM6Ly9tb2JpbGVkZXRlY3RzLnh5eg=="
];

var nfCookie = "";
var nfCookieTs = 0;
var nfResolvedApi = "";
var nfTitleCache = {};

function pvUA() {
  return NF_MOBILE_UA;
}

function nfNewTvHeaders(extra) {
  var h = {
    "Cache-Control": "no-cache, no-store, must-revalidate",
    "Pragma": "no-cache",
    "Expires": "0",
    "X-Requested-With": "NetmirrorNewTV v1.0",
    "User-Agent": NF_NEWTv_UA,
    "Accept": "application/json, text/plain, */*",
    "Ott": NF_OTT,
    "Usertoken": ""
  };
  if (extra) {
    for (var k in extra) h[k] = extra[k];
  }
  return h;
}

function nfResolveApiUrl() {
  if (nfResolvedApi !== "") return nfResolvedApi;
  var headers = {
    "Cache-Control": "no-cache, no-store, must-revalidate",
    "Pragma": "no-cache",
    "Expires": "0",
    "X-Requested-With": "NetmirrorNewTV v1.0",
    "User-Agent": NF_NEWTv_UA,
    "Accept": "application/json, text/plain, */*"
  };
  for (var i = 0; i < NF_DOMAINS.length; i++) {
    var domain = utils.base64Decode(NF_DOMAINS[i]).replace(/\/+$/, "");
    var res = http.fetch(domain + "/checknewtv.php", { headers: headers });
    if (!res || res.status === 0) continue;
    var tok;
    try {
      tok = JSON.parse(res.body || "");
    } catch (e) {
      continue;
    }
    if (tok && tok.token_hash) {
      var dec = utils.base64Decode(tok.token_hash);
      if (dec !== "") {
        nfResolvedApi = dec.replace(/\/+$/, "");
        return nfResolvedApi;
      }
    }
  }
  return "";
}

function nfParseSeasonEpisode(epStr, info, defaultSeason) {
  var season = defaultSeason, episode = 0;
  (info || []).forEach(function (item) {
    item = String(item || "").trim();
    if (item.charAt(0) === "S" || item.charAt(0) === "s") {
      var n = parseInt(item.substring(1), 10);
      if (!isNaN(n) && n > 0) season = n;
    } else if (item.charAt(0) === "E" || item.charAt(0) === "e") {
      var m = parseInt(item.substring(1), 10);
      if (!isNaN(m) && m > 0) episode = m;
    }
  });
  if (episode === 0) {
    var clean = String(epStr || "").replace(/^E/, "").replace(/^e/, "");
    var k = parseInt(clean, 10);
    if (!isNaN(k) && k > 0) episode = k;
  }
  if (!(season > 0)) season = 1;
  if (!(episode > 0)) episode = 1;
  return [season, episode];
}

// nfSubsFromM3U8 mirrors netmirrorExtractSubtitlesFromM3U8Url.
function nfSubsFromM3U8(m3u8Url, referer, cookie, userAgent) {
  var subs = [];
  var headers = {};
  if (userAgent) headers["User-Agent"] = userAgent;
  if (referer) headers["Referer"] = referer;
  if (cookie) headers["Cookie"] = cookie;
  var res = http.fetch(m3u8Url, { headers: headers });
  if (!res || res.status === 0) return subs;
  var seen = {};
  String(res.body || "").split("\n").forEach(function (line) {
    var t = line.trim();
    if (t.indexOf("#EXT-X-MEDIA:") !== 0 || t.indexOf("TYPE=SUBTITLES") < 0) return;
    var nm = t.match(/NAME="([^"]+)"/);
    var lm = t.match(/LANGUAGE="([^"]+)"/);
    var um = t.match(/URI="([^"]+)"/);
    var uri = um ? um[1] : "";
    if (uri === "" || seen[uri]) return;
    seen[uri] = true;
    var vtt = uri;
    if (vtt.slice(-5) === ".m3u8") vtt = vtt.slice(0, -5) + ".vtt";
    subs.push({ name: nm ? nm[1] : "", lang: lm ? lm[1] : "", url: vtt });
  });
  return subs;
}

function nfBuildPosterUrl(template, id) {
  if (!template) return NF_IMG_CDN + "/pv/341/" + id + ".jpg";
  if (template.indexOf("------------------") >= 0) {
    return template.split("------------------").join(id);
  }
  return template.replace(/\/+$/, "") + "/" + id + ".jpg";
}

function nfUuid() {
  function h() {
    return Math.floor(Math.random() * 65536).toString(16);
  }
  return (h() + h() + "-" + h() + "-4" + h().substring(1) + "-" + h() + "-" + h() + h() + h()).toLowerCase().replace(/[^0-9a-f-]/g, "0");
}

function nfBypass() {
  var now = Math.floor(Date.now() / 1000);
  if (nfCookie !== "" && (now - nfCookieTs) < 15 * 3600) return nfCookie;
  // Shared cache: one 15h cookie process-wide like Go's package var.
  // Per-VM module state alone would re-bypass on VM rotation and rotate
  // the personalized home feed on every call.
  try {
    var cached = cache.get("nfcookie");
    if (cached && cached.v && (now - cached.ts) < 15 * 3600) {
      nfCookie = cached.v;
      nfCookieTs = cached.ts;
      return nfCookie;
    }
  } catch (e) { /* host without cache bridge; fall through */ }
  var headers = {
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7",
    "Accept-Language": "en-US,en;q=0.9",
    "Cache-Control": "max-age=0",
    "Content-Type": "application/x-www-form-urlencoded",
    "Origin": NF_NEW_URL,
    "Referer": NF_NEW_URL + "/verify2",
    "sec-ch-ua": '"Google Chrome";v="147", "Not.A/Brand";v="8", "Chromium";v="147"',
    "sec-ch-ua-mobile": "?0",
    "sec-ch-ua-platform": '"Windows"',
    "Sec-Fetch-Dest": "document",
    "Sec-Fetch-Mode": "navigate",
    "Sec-Fetch-Site": "same-origin",
    "Sec-Fetch-User": "?1",
    "Upgrade-Insecure-Requests": "1",
    "User-Agent": NF_BYPASS_UA
  };
  var res = http.fetch(BASE_URL + "/verify.php", {
    method: "POST",
    redirect: "manual",
    body: "g-recaptcha-response=" + nfUuid(),
    headers: headers
  });
  if (!res || res.status === 0) {
    nfCookie = "";
    return "";
  }
  var found = "";
  String((res.headers && res.headers["set-cookie"]) || "").split("\n").forEach(function (line) {
    if (found !== "") return;
    var t = line.trim();
    if (t.indexOf("t_hash_t=") === 0) {
      var val = t.substring(9).split(";")[0];
      if (val !== "") found = val;
    }
  });
  nfCookie = found;
  if (found !== "") {
    nfCookieTs = now;
    try {
      cache.set("nfcookie", { v: found, ts: now }, 15 * 3600);
    } catch (e) { /* host without cache bridge */ }
  }
  return nfCookie;
}

function nfCookieHeader(cookie) {
  if (!cookie) return "ott=" + NF_OTT + "; hd=on";
  return "t_hash_t=" + cookie + "; ott=" + NF_OTT + "; hd=on";
}

function nfFetchTmdb(title, year, isSeries) {
  var result = { tmdbId: 0, imdbId: "" };
  var mediaType = isSeries ? "tv" : "movie";
  var url = NF_TMDB_API + "/search/" + mediaType + "?api_key=" + NF_TMDB_KEY + "&query=" + utils.encode(title);
  if (year) url += isSeries ? "&first_air_date_year=" + year : "&year=" + year;
  var body = http.get(url);
  if (!body) return result;
  var parsed;
  try {
    parsed = JSON.parse(body);
  } catch (e) {
    return result;
  }
  var results = (parsed && parsed.results) || [];
  if (results.length === 0) return result;
  result.tmdbId = results[0].id || 0;
  if (!result.tmdbId) return result;
  var extBody = http.get(NF_TMDB_API + "/" + mediaType + "/" + result.tmdbId + "/external_ids?api_key=" + NF_TMDB_KEY);
  if (!extBody) return result;
  try {
    result.imdbId = (JSON.parse(extBody).imdb_id) || "";
  } catch (e) { /* keep */ }
  return result;
}

function nfImageProxy(imgPath) {
  return proxy.image(imgPath, BASE_URL + "/");
}

function nfFetchTitle(id) {
  var apiBase = nfResolveApiUrl();
  if (apiBase !== "") {
    var body = http.get(apiBase + "/newtv/post.php?id=" + id, { headers: nfNewTvHeaders({ "Lastep": "", "Usertoken": "" }) });
    if (body) {
      try {
        var post = JSON.parse(body);
        if (post && post.title) return post.title;
      } catch (e) { /* fall through */ }
    }
  }
  var cookie = nfBypass();
  if (cookie !== "") {
    var lb = http.get(BASE_URL + "/mobile/post.php?id=" + id + "&t=" + Date.now(), {
      headers: { "Cookie": nfCookieHeader(cookie), "Referer": BASE_URL + "/home", "User-Agent": pvUA() }
    });
    if (lb) {
      try {
        return JSON.parse(lb).title || "";
      } catch (e) {
        return "";
      }
    }
  }
  return "";
}

function nfCachedTitle(id) {
  if (nfTitleCache[id] !== undefined) return nfTitleCache[id];
  var title = nfFetchTitle(id);
  if (title !== "") nfTitleCache[id] = title;
  return title;
}

function nfLatestItems(ids, imgFor) {
  var out = [];
  ids.forEach(function (id) {
    out.push({
      title: nfCachedTitle(id),
      img: nfImageProxy(imgFor(id)),
      slug: id,
      source: SOURCE_ID,
      url: BASE_URL + "/home"
    });
  });
  return out;
}

function latest(page) {
  var apiBase = nfResolveApiUrl();
  if (apiBase !== "") {
    var body = http.get(apiBase + "/newtv/main.php", {
      headers: nfNewTvHeaders({ "Page": "all", "Recentplay": "", "Watchlist": "", "Usertoken": "" })
    });
    if (body) {
      try {
        var main = JSON.parse(body);
        if (main && main.post && main.post.length > 0) {
          var seen = {}, uniqueIds = [];
          main.post.forEach(function (cat) {
            String((cat && cat.ids) || "").split(",").forEach(function (raw) {
              var id = raw.trim();
              if (id !== "" && !seen[id]) {
                seen[id] = true;
                uniqueIds.push(id);
              }
            });
          });
          if (uniqueIds.length > 30) uniqueIds = uniqueIds.slice(0, 30);
          var template = main.imgcdn_v || main.imgcdn_h || "";
          return nfLatestItems(uniqueIds, function (id) {
            return nfBuildPosterUrl(template, id);
          });
        }
      } catch (e) { /* fall through */ }
    }
  }
  var cookie = nfBypass();
  if (cookie === "") return [];
  var html = http.get(BASE_URL + "/mobile/home?app=1", {
    headers: { "Cookie": nfCookieHeader(cookie), "Referer": BASE_URL + "/home", "User-Agent": pvUA() }
  });
  if (!html) return [];
  var doc = load(html);
  var ids = [];
  doc(".tray-container article, #top10 .top10-post").each(function (i, s) {
    var id = s.find("a").attr("data-post") || "";
    if (id === "") id = s.attr("data-post") || "";
    if (id !== "") ids.push(id);
  });
  var seen2 = {}, unique2 = [];
  ids.forEach(function (id) {
    if (!seen2[id]) {
      seen2[id] = true;
      unique2.push(id);
    }
  });
  if (unique2.length > 30) unique2 = unique2.slice(0, 30);
  return nfLatestItems(unique2, function (id) {
    return NF_IMG_CDN + "/pv/341/" + id + ".jpg";
  });
}

function search(query, page) {
  var q = String(query || "");
  if (q === "") return [];
  var apiBase = nfResolveApiUrl();
  if (apiBase !== "") {
    var body = http.get(apiBase + "/newtv/search.php?s=" + utils.encode(q), { headers: nfNewTvHeaders() });
    if (body) {
      try {
        var sd = JSON.parse(body);
        if (sd && sd.searchResult && sd.searchResult.length > 0) {
          var template = sd.detailsimgcdn || sd.imgcdn || "";
          var out = [];
          sd.searchResult.forEach(function (item) {
            item = item || {};
            if (!item.id) return;
            out.push({
              title: item.t || "",
              img: nfImageProxy(nfBuildPosterUrl(template, item.id)),
              slug: item.id,
              source: SOURCE_ID,
              url: BASE_URL + "/home"
            });
          });
          return out;
        }
      } catch (e) { /* fall through */ }
    }
  }
  var cookie = nfBypass();
  if (cookie === "") return [];
  var sbody = http.get(BASE_URL + "/mobile/search.php?s=" + utils.encode(q) + "&t=" + Date.now(), {
    headers: { "Cookie": nfCookieHeader(cookie), "Referer": BASE_URL + "/home", "User-Agent": pvUA() }
  });
  if (!sbody) return [];
  var out2 = [];
  try {
    var mdata = JSON.parse(sbody);
    ((mdata && mdata.searchResult) || []).forEach(function (item) {
      item = item || {};
      if (!item.id) return;
      out2.push({
        title: item.t || "",
        img: nfImageProxy(NF_IMG_CDN + "/poster/v/" + item.id + ".jpg"),
        slug: item.id,
        source: SOURCE_ID,
        url: BASE_URL + "/home"
      });
    });
  } catch (e) {
    return [];
  }
  return out2;
}

function nfNewTvEpisodes(apiBase, showID, seasonID, showTitle, tmdbID, startPage, seasonNumber) {
  var episodes = [];
  var page = startPage;
  for (;;) {
    var body = http.get(apiBase + "/newtv/episodes.php?s=" + utils.encode(seasonID) + "&id=" + utils.encode(showID) + "&page=" + page, { headers: nfNewTvHeaders() });
    if (!body) break;
    var epData;
    try {
      epData = JSON.parse(body);
    } catch (e) {
      break;
    }
    ((epData && epData.episodes) || []).forEach(function (ep) {
      ep = ep || {};
      if (!ep.id) return;
      var se = nfParseSeasonEpisode(ep.ep, ep.info, seasonNumber);
      episodes.push({
        ep: "S" + se[0] + ":E" + se[1],
        title: ep.t || "",
        by: "", createdAt: "",
        epId: JSON.stringify({ title: showTitle, id: ep.id, season: se[0], episode: se[1], tmdb_id: tmdbID }),
        url: BASE_URL + "/home"
      });
    });
    if (!epData || epData.nextPageShow !== 1) break;
    page++;
  }
  return episodes;
}

function nfLegacyEpisodes(showID, seasonID, showTitle, tmdbID, startPage) {
  var cookie = nfBypass();
  if (cookie === "") return null;
  var episodes = [];
  var page = startPage;
  for (;;) {
    var body = http.get(BASE_URL + "/mobile/episodes.php?s=" + seasonID + "&series=" + showID + "&t=" + Date.now() + "&page=" + page, {
      headers: { "Cookie": nfCookieHeader(cookie), "Referer": BASE_URL + "/home", "User-Agent": pvUA() }
    });
    if (!body) break;
    var epData;
    try {
      epData = JSON.parse(body);
    } catch (e) {
      break;
    }
    ((epData && epData.episodes) || []).forEach(function (ep) {
      ep = ep || {};
      var sNum = parseInt(String(ep.s || "").replace(/^S/, ""), 10) || 0;
      var eNum = parseInt(String(ep.ep || "").replace(/^E/, ""), 10) || 0;
      episodes.push({
        ep: "S" + sNum + ":E" + eNum,
        title: ep.t || "",
        by: "", createdAt: "",
        epId: JSON.stringify({ title: showTitle, id: ep.id, season: sNum, episode: eNum, tmdb_id: tmdbID }),
        url: BASE_URL + "/home"
      });
    });
    if (!epData || epData.nextPageShow === 0) break;
    page++;
  }
  return episodes;
}

// pvParseSeasonNumber mirrors primevideoParseSeasonNumber.
function pvParseSeasonNumber(sStr, fallback) {
  var parts = String(sStr || "").trim().split(/\s+/);
  for (var i = 0; i < parts.length; i++) {
    var n = parseInt(parts[i].replace(/^S/, "").replace(/^s/, ""), 10);
    if (!isNaN(n) && n > 0) return n;
  }
  return fallback;
}

// nfLoadData JSON shape mirrors netflixLoadData (omitempty honored).
function nfLoadJSON(d) {
  var o = { title: d.title || "", id: d.id || "" };
  if (d.season) o.season = d.season;
  if (d.episode) o.episode = d.episode;
  if (d.tmdbId) o.tmdb_id = d.tmdbId;
  return JSON.stringify(o);
}

function info(slug, page, limit) {
  slug = String(slug || "");
  // Go 400s on empty slug (dispatch covers).
  var apiBase = nfResolveApiUrl();
  if (apiBase !== "") {
    var pbody = http.get(apiBase + "/newtv/post.php?id=" + slug, {
      headers: nfNewTvHeaders({ "Lastep": "", "Usertoken": "" })
    });
    if (pbody) {
      var postData = null;
      try {
        postData = JSON.parse(pbody);
      } catch (e) {
        postData = null;
      }
      if (postData && (postData.title || postData.status === "ok")) {
        var isSeries = postData.type === "t" ||
          ((postData.episodes || []).length > 0 && postData.episodes[0] && postData.episodes[0].id);
        var tmdb = nfFetchTmdb(postData.title, postData.year, !!isSeries);
        var tmdbIdStr = tmdb.tmdbId > 0 ? String(tmdb.tmdbId) : "";
        var episodes = [];
        var contentType = "movie";
        if (!isSeries) {
          var playbackId = postData.main_id || slug;
          episodes.push({
            ep: "1", title: postData.title || "", by: "", createdAt: "",
            epId: nfLoadJSON({ title: postData.title, id: playbackId, tmdbId: tmdbIdStr }),
            url: BASE_URL + "/home"
          });
        } else {
          contentType = "tv";
          var selectedSeasonId = postData.nextPageSeason || "";
          var selectedSeasonNumber = 1;
          ((postData.season || [])).forEach(function (s, idx) {
            if (s && s.selected) {
              selectedSeasonId = s.id;
              selectedSeasonNumber = pvParseSeasonNumber(s.s, idx + 1);
            }
          });
          ((postData.episodes || [])).forEach(function (ep) {
            ep = ep || {};
            if (!ep.id) return;
            var se = nfParseSeasonEpisode(ep.ep, ep.info, selectedSeasonNumber);
            episodes.push({
              ep: "S" + se[0] + ":E" + se[1], title: ep.t || "", by: "", createdAt: "",
              epId: nfLoadJSON({ title: postData.title, id: ep.id, season: se[0], episode: se[1], tmdbId: tmdbIdStr }),
              url: BASE_URL + "/home"
            });
          });
          if (postData.nextPageShow === 1 && selectedSeasonId !== "") {
            try {
              nfNewTvEpisodes(apiBase, slug, selectedSeasonId, postData.title, tmdbIdStr, 2, selectedSeasonNumber).forEach(function (e) {
                episodes.push(e);
              });
            } catch (e) { /* keep */ }
          }
          ((postData.season || [])).forEach(function (s, idx) {
            if (!s || s.id === selectedSeasonId || !s.id || s.id === slug) return;
            try {
              nfNewTvEpisodes(apiBase, slug, s.id, postData.title, tmdbIdStr, 1, pvParseSeasonNumber(s.s, idx + 1)).forEach(function (e) {
                episodes.push(e);
              });
            } catch (e) { /* keep */ }
          });
        }
        var creator = "", director = "", genreStr = "", ratingStr = "";
        ((postData.moredetails || [])).forEach(function (d) {
          d = d || {};
          var k = String(d.k || "").toLowerCase();
          if (k === "creator") creator = d.v;
          else if (k === "director") director = d.v;
          else if (k === "imdb genres" || k === "genres" || k === "genre") genreStr = d.v;
          else if (k === "imdb rating" || k === "rating") ratingStr = d.v;
        });
        if (!creator && director) creator = director;
        var data = {
          title: postData.title, slug: slug,
          img: nfImageProxy(nfBuildPosterUrl(postData.main_poster, slug)),
          url: BASE_URL + "/home", year: postData.year || "",
          rating: ratingStr,
          type: contentType, creator: creator, source: SOURCE_ID,
          alternativeTitle: "", status: "", desc: postData.desc || "",
          tags: [], episodes: episodes,
          totalEpisodes: 0, totalPages: 0, currentPage: 0
        };
        String(genreStr || "").split(",").forEach(function (g) {
          g = g.trim();
          if (g !== "") data.tags.push({ name: g, slug: g });
        });
        data.episodes.sort(function (a, b) {
          function k(ep) {
            var m = String(ep || "").match(/^S(\d+):E(\d+)$/);
            return m ? [parseInt(m[1], 10), parseInt(m[2], 10)] : [0, 0];
          }
          var ka = k(a.ep), kb = k(b.ep);
          if (ka[0] !== kb[0]) return kb[0] - ka[0];
          return kb[1] - ka[1];
        });
        return data;
      }
    }
  }
  // Legacy fallback (mobile/post.php).
  function skeleton() {
    return {
      title: "", slug: slug, img: "", url: "", year: "", rating: "N/A",
      type: "", creator: "", source: SOURCE_ID, alternativeTitle: "",
      status: "", desc: "", tags: [], episodes: [],
      totalEpisodes: 0, totalPages: 0, currentPage: 0
    };
  }
  var cookie = nfBypass();
  if (cookie === "") return skeleton();
  var lbody = http.get(BASE_URL + "/mobile/post.php?id=" + slug + "&t=" + Date.now(), {
    headers: {
      "Cookie": nfCookieHeader(cookie),
      "Referer": BASE_URL + "/home",
      "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7",
      "Accept-Language": "en-IN,en-US;q=0.9,en;q=0.8",
      "User-Agent": pvUA(),
      "X-Requested-With": "XMLHttpRequest"
    }
  });
  if (!lbody) return skeleton();
  var lpost;
  try {
    lpost = JSON.parse(lbody);
  } catch (e) {
    return skeleton();
  }
  lpost = lpost || {};
  var limg = NF_IMG_CDN + "/pv/v/" + slug + ".jpg";
  var leps = [];
  var lisSeries = !(((lpost.episodes || []).length === 0) ||
    ((lpost.episodes || []).length === 1 && !(lpost.episodes[0] || {}).id));
  var ltmdb = nfFetchTmdb(lpost.title, lpost.year, lisSeries);
  var ltmdbStr = ltmdb.tmdbId > 0 ? String(ltmdb.tmdbId) : "";
  var ltype = "tv";
  if (!lisSeries) {
    ltype = "movie";
    leps.push({
      ep: "1", title: "", by: "", createdAt: "",
      epId: nfLoadJSON({ title: lpost.title, id: slug, tmdbId: ltmdbStr }),
      url: BASE_URL + "/home"
    });
  } else {
    ((lpost.episodes || [])).forEach(function (ep) {
      ep = ep || {};
      if (!ep.id) return;
      var sNum = parseInt(String(ep.s || "").replace(/^S/, ""), 10) || 0;
      var eNum = parseInt(String(ep.ep || "").replace(/^E/, ""), 10) || 0;
      leps.push({
        ep: "S" + sNum + ":E" + eNum, title: ep.t || "", by: "", createdAt: "",
        epId: nfLoadJSON({ title: lpost.title, id: ep.id, season: sNum, episode: eNum, tmdbId: ltmdbStr }),
        url: BASE_URL + "/home"
      });
    });
    if (lpost.nextPageShow === 1 && lpost.nextPageSeason) {
      var more = nfLegacyEpisodes(slug, lpost.nextPageSeason, lpost.title, ltmdbStr, 2);
      if (more) more.forEach(function (e) { leps.push(e); });
    }
    for (var si = 0; si < (lpost.season || []).length - 1; si++) {
      var ssn = (lpost.season || [])[si] || {};
      var seps = nfLegacyEpisodes(slug, ssn.id, lpost.title, ltmdbStr, 1);
      if (seps) seps.forEach(function (e) { leps.push(e); });
    }
  }
  var ldata = {
    title: lpost.title || "", slug: slug, img: nfImageProxy(limg),
    url: BASE_URL + "/home", year: lpost.year || "",
    rating: String(lpost.match || "").replace(/^IMDb /, ""),
    type: ltype, creator: lpost.director || "", source: SOURCE_ID,
    alternativeTitle: "", status: "", desc: lpost.desc || "",
    tags: [], episodes: leps,
    totalEpisodes: 0, totalPages: 0, currentPage: 0
  };
  String(lpost.genre || "").split(",").forEach(function (g) {
    g = g.trim();
    if (g !== "") ldata.tags.push({ name: g, slug: g });
  });
  ldata.episodes.sort(function (a, b) {
    function k(ep) {
      var m = String(ep || "").match(/^S(\d+):E(\d+)$/);
      return m ? [parseInt(m[1], 10), parseInt(m[2], 10)] : [0, 0];
    }
    var ka = k(a.ep), kb = k(b.ep);
    if (ka[0] !== kb[0]) return kb[0] - ka[0];
    return kb[1] - ka[1];
  });
  return ldata;
}

function watch(epId, slugParam) {
  epId = String(epId || "");
  // Go 400s on missing id (dispatch covers); bad JSON falls back to raw id.
  var slug = String(slugParam || "").split('\\"').join('"');
  var linkData;
  try {
    linkData = JSON.parse(epId.split('\\"').join('"'));
  } catch (e) {
    linkData = { id: epId, title: "" };
  }
  if (!linkData || typeof linkData !== "object") linkData = { id: epId, title: "" };
  if (!linkData.id && slug) linkData.id = slug;
  var data = {
    title: linkData.title || "",
    slug: slug, url: "", thumbnail: "",
    source: SOURCE_ID, streams: [], subtitles: []
  };
  if (!data.title) {
    data.title = slug;
  }
  var apiBase = nfResolveApiUrl();
  if (apiBase !== "") {
    var pbody = http.get(apiBase + "/newtv/player.php?id=" + linkData.id, { headers: nfNewTvHeaders() });
    if (pbody) {
      var player = null;
      try {
        player = JSON.parse(pbody);
      } catch (e) {
        player = null;
      }
      if (player && player.video_link) {
        var videoUrl = player.video_link;
        var referer = "https://net52.cc";
        if (player.referer) referer = player.referer;
        var cookie = "hd=on";
        var uaVal = NF_NEWTv_UA;
        nfSubsFromM3U8(videoUrl, referer, cookie, uaVal).forEach(function (s) {
          data.subtitles.push(s);
        });
        if (player.title && (!linkData.title || linkData.title === slug)) {
          linkData.title = player.title;
          data.title = player.title;
        }
        if (!linkData.season && !linkData.episode && player.ep) {
          var m1 = String(player.ep).match(/E(\d+) • S(\d+)/);
          var m2 = String(player.ep).match(/S(\d+) • E(\d+)/);
          if (m1) {
            linkData.episode = parseInt(m1[1], 10);
            linkData.season = parseInt(m1[2], 10);
          } else if (m2) {
            linkData.season = parseInt(m2[1], 10);
            linkData.episode = parseInt(m2[2], 10);
          }
        }
        if (player.status === "ok" && videoUrl.indexOf("220884") < 0) {
          if (videoUrl.indexOf(".m3u8") >= 0) {
            data.streams.push({
              url: proxy.m3u8(videoUrl, { referer: referer, cookie: cookie, user_agent: uaVal }),
              name: "Prime Video Auto", quality: "Auto", type: "m3u8"
            });
          } else {
            data.streams.push({ url: videoUrl, name: "Prime Video Auto", quality: "Auto", type: "m3u8" });
          }
        }
      }
    }
  }
  // TMDB backup resolution.
  if (!linkData.tmdb_id && data.title) {
    var isSeries = (linkData.season || 0) > 0;
    var t1 = nfFetchTmdb(data.title, "", isSeries);
    if (t1.tmdbId > 0) linkData.tmdb_id = String(t1.tmdbId);
  }
  if (!linkData.tmdb_id && apiBase !== "") {
    var postBody = http.get(apiBase + "/newtv/post.php?id=" + linkData.id, { headers: nfNewTvHeaders() });
    if (postBody) {
      try {
        var pData = JSON.parse(postBody);
        if (pData && pData.title) {
          if (!data.title || data.title === slug) data.title = pData.title;
          var pisSeries = pData.type === "t" || ((pData.episodes || []).length > 0) || (linkData.season || 0) > 0;
          var t2 = nfFetchTmdb(pData.title, pData.year, pisSeries);
          if (t2.tmdbId > 0) linkData.tmdb_id = String(t2.tmdbId);
        }
      } catch (e) { /* keep */ }
    }
  }
  if (linkData.tmdb_id) {
    var variantsUrl = linkData.season ?
      NF_NET27 + "/api/variants-tmdb/tv/" + linkData.tmdb_id + "?se=" + linkData.season + "&ep=" + (linkData.episode || 0) :
      NF_NET27 + "/api/variants-tmdb/movie/" + linkData.tmdb_id;
    var vbody = http.get(variantsUrl, {
      headers: {
        "Accept": "application/json",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/116.0.0.0 Safari/537.36"
      }
    });
    var variants = null;
    if (vbody) {
      try {
        variants = JSON.parse(vbody);
      } catch (e) {
        variants = null;
      }
    }
    var hasSid = !!(variants && variants.ok && variants.defaultSubjectId);
    var embedUrl;
    if (!linkData.season) {
      embedUrl = hasSid ?
        NF_NET27 + "/api/embed-tmdb/" + linkData.tmdb_id + "?type=movie&sid=" + variants.defaultSubjectId + "&dp=" + utils.encode(variants.defaultDetailPath) :
        NF_NET27 + "/api/embed-tmdb/" + linkData.tmdb_id + "?type=movie";
    } else {
      var se = linkData.season || 1, ep = linkData.episode || 1;
      embedUrl = hasSid ?
        NF_NET27 + "/api/embed-tmdb/" + linkData.tmdb_id + "?type=tv&se=" + se + "&ep=" + ep + "&sid=" + variants.defaultSubjectId + "&dp=" + utils.encode(variants.defaultDetailPath) :
        NF_NET27 + "/api/embed-tmdb/" + linkData.tmdb_id + "?type=tv&se=" + se + "&ep=" + ep;
    }
    var ebody = http.get(embedUrl, {
      headers: {
        "Accept": "application/json",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/116.0.0.0 Safari/537.36"
      }
    });
    if (ebody) {
      try {
        var embed = JSON.parse(ebody);
        if (embed && embed.ok) {
          var referer2 = "https://videodownloader.site/";
          var backup = ((embed.streams || []).slice()).sort(function (a, b) {
            return (b.resolution || 0) - (a.resolution || 0);
          });
          backup.forEach(function (stream) {
            stream = stream || {};
            var streamName = "Prime Video " + (stream.resolution || 0) + "p";
            if (data.streams.length > 0) streamName += " (Backup)";
            data.streams.push({
              url: proxy.media(stream.url, { referer: referer2 }),
              name: streamName,
              quality: (stream.resolution || 0) + "p",
              type: "mp4"
            });
          });
          if ((embed.streams || []).length === 0 && embed.mp4) {
            var streamName = "Prime Video";
            if (data.streams.length > 0) streamName += " (Backup)";
            data.streams.push({
              url: proxy.media(embed.mp4, { referer: referer2 }),
              name: streamName,
              quality: "Auto",
              type: "mp4"
            });
          }
          ((embed.captions || [])).forEach(function (cap) {
            cap = cap || {};
            var subUrl = cap.url || "";
            if (subUrl.charAt(0) === "/") subUrl = NF_NET27 + subUrl;
            data.subtitles.push({ name: cap.name || "", lang: cap.lang || "", url: subUrl });
          });
        }
      } catch (e) { /* keep */ }
    }
  }
  return data;
}
