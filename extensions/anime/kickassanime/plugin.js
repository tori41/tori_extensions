// KickAssAnime plugin for Tori API (goja host).
// Ported from tori_api/controllers/anime/kickassanime.go
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// CF sessions are auto-injected by the host (full cookie). Go sent only
// the essential cookies (cf_clearance/__cf_bm/ain); equivalent while no
// session exists, noted in case a future session behaves differently.
// Go's nil-slice search (JSON null on successful-empty) normalizes to []
// via dispatch — the plugin path can never emit a bare null list.

var KAA_SHOW_API = BASE_URL + "/api/show";

function kaaGet(url, referer) {
  return http.get(url, {
    headers: {
      "Accept": "application/json, text/plain, */*",
      "Referer": referer || (BASE_URL + "/")
    }
  });
}

function kaaPost(url, payload) {
  var body = http.post(url, JSON.stringify(payload), {
    headers: {
      "Accept": "application/json, text/plain, */*",
      "Content-Type": "application/json",
      "Referer": BASE_URL + "/search"
    }
  });
  return body;
}

// kaaB64Encode mirrors base64.StdEncoding over UTF-8 bytes.
function kaaB64Encode(s) {
  var bytes = [];
  var str = String(s);
  for (var i = 0; i < str.length; i++) {
    var c = str.charCodeAt(i);
    if (c < 0x80) {
      bytes.push(c);
    } else if (c < 0x800) {
      bytes.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    } else if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
      var lo = str.charCodeAt(i + 1);
      if (lo >= 0xdc00 && lo <= 0xdfff) {
        var cp = 0x10000 + ((c - 0xd800) << 10) + (lo - 0xdc00);
        bytes.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 18) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
        i++;
      } else {
        bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
      }
    } else {
      bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    }
  }
  var alpha = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  var out = "";
  for (var j = 0; j < bytes.length; j += 3) {
    var b0 = bytes[j], b1 = (j + 1 < bytes.length) ? bytes[j + 1] : 0;
    var b2 = (j + 2 < bytes.length) ? bytes[j + 2] : 0;
    out += alpha[b0 >> 2];
    out += alpha[((b0 & 3) << 4) | (b1 >> 4)];
    out += (j + 1 < bytes.length) ? alpha[((b1 & 15) << 2) | (b2 >> 6)] : "=";
    out += (j + 2 < bytes.length) ? alpha[b2 & 63] : "=";
  }
  return out;
}

function kaaParseStatus(s) {
  if (s === "finished_airing") return "Completed";
  if (s === "currently_airing") return "Ongoing";
  return s;
}

function kaaTitleCase(s) {
  return String(s || "").split(" ").map(function (w) {
    return w.length > 0 ? w.charAt(0).toUpperCase() + w.substring(1) : w;
  }).join(" ");
}

function kaaItemToLatest(item) {
  item = item || {};
  var title = item.title || "";
  if (item.title_en) title = item.title_en;
  var hq = ((item.poster || {}).hq) || "";
  var imgUrl = BASE_URL + "/image/poster/" + hq + ".webp";
  var slug = "/" + (item.slug || "");
  return {
    title: title,
    img: proxy.image(imgUrl, BASE_URL + "/"),
    slug: slug,
    source: SOURCE_ID,
    url: BASE_URL + slug
  };
}

function kaaListFrom(body) {
  var out = [];
  if (!body) return out;
  var resp;
  try {
    resp = JSON.parse(body);
  } catch (e) {
    return out;
  }
  ((resp && resp.result) || []).forEach(function (item) {
    out.push(kaaItemToLatest(item));
  });
  return out;
}

function latest(page) {
  var p = (page === undefined || page === null || page === "") ? "1" : String(page);
  return kaaListFrom(kaaGet(KAA_SHOW_API + "/recent?type=all&page=" + p));
}

function search(query, page) {
  var q = String(query || "");
  var p = (page === undefined || page === null || page === "") ? "1" : String(page);
  if (q !== "") {
    var pageNum = parseInt(p, 10);
    if (isNaN(pageNum)) pageNum = 0;
    return kaaListFrom(kaaPost(BASE_URL + "/api/fsearch", { page: pageNum, query: q }));
  }
  return kaaListFrom(kaaGet(KAA_SHOW_API + "/trending?page=" + p));
}

function info(slug, page, limit) {
  slug = String(slug || "");
  var apiSlug = slug;
  if (apiSlug.indexOf("/") === 0) apiSlug = apiSlug.substring(1);
  var data = {
    title: "", slug: slug, img: "", url: BASE_URL + "/" + apiSlug, year: "",
    rating: "N/A", type: "", creator: "", source: SOURCE_ID,
    alternativeTitle: "", status: "", desc: "", tags: [], episodes: [],
    totalEpisodes: 0, totalPages: 0, currentPage: 0
  };
  var body = kaaGet(KAA_SHOW_API + "/" + apiSlug);
  if (!body) return data;
  var infoResp;
  try {
    infoResp = JSON.parse(body);
  } catch (e) {
    return data;
  }
  infoResp = infoResp || {};
  var title = infoResp.title || "";
  if (infoResp.title_en) title = infoResp.title_en;
  data.title = title;
  var hq = ((infoResp.poster || {}).hq) || "";
  data.img = proxy.image(BASE_URL + "/image/poster/" + hq + ".webp", BASE_URL + "/");
  data.desc = infoResp.synopsis || "";
  data.status = kaaParseStatus(infoResp.status || "");
  if (infoResp.year) data.year = String(infoResp.year);
  if (infoResp.season) {
    var seasonStr = kaaTitleCase(infoResp.season);
    if (data.desc !== "") data.desc += "\n\nSeason: " + seasonStr;
    else data.desc = "Season: " + seasonStr;
  }
  ((infoResp.genres || [])).forEach(function (g) {
    data.tags.push({ name: g, slug: String(g).toLowerCase() });
  });
  var epBody = kaaGet(KAA_SHOW_API + "/" + apiSlug + "/episodes?page=1&lang=ja-JP");
  if (epBody) {
    var pushEps = function (list) {
      (list || []).forEach(function (ep) {
        ep = ep || {};
        var epNum = ep.episode_string || "";
        var epTitle = (ep.title !== undefined && ep.title !== null && ep.title !== "") ? ep.title : "";
        var epId = apiSlug + "/ep-" + (ep.episode_string || "") + "-" + (ep.slug || "");
        data.episodes.push({
          ep: epNum, title: epTitle, by: "", createdAt: "",
          epId: epId, url: BASE_URL + "/" + epId
        });
      });
    };
    var epResp = null;
    try {
      epResp = JSON.parse(epBody);
    } catch (e) {
      epResp = null;
    }
    if (epResp) {
      pushEps(epResp.result);
      var pages = epResp.pages || [];
      if (pages.length > 1) {
        for (var pg = 2; pg <= pages.length; pg++) {
          var nb = kaaGet(KAA_SHOW_API + "/" + apiSlug + "/episodes?page=" + pg + "&lang=ja-JP");
          if (!nb) continue;
          var nr = null;
          try {
            nr = JSON.parse(nb);
          } catch (e) {
            continue;
          }
          if (!nr) continue;
          pushEps(nr.result);
        }
      }
    }
  }
  data.episodes.reverse();
  return data;
}

// kaaSlugToTitle mirrors kickassanimeSlugToTitle (hash strip + capitalize).
function kaaSlugToTitle(slug) {
  var s = String(slug || "");
  if (s.indexOf("/") === 0) s = s.substring(1);
  s = s.replace(/-[a-z0-9]{4,6}$/, "");
  return s.split("-").map(function (p) {
    return p.length > 0 ? p.charAt(0).toUpperCase() + p.substring(1) : p;
  }).join(" ");
}

function kaaFixServerSrc(src) {
  src = String(src || "");
  if (src.indexOf("/vast") >= 0) {
    var frag = "", work = src;
    var fi = work.indexOf("#");
    if (fi >= 0) {
      frag = work.substring(fi);
      work = work.substring(0, fi);
    }
    var q = work.indexOf("?");
    var pathEnd = work.indexOf("/", work.indexOf("//") + 2);
    var base = pathEnd >= 0 ? work.substring(0, pathEnd) : work;
    var qs = q >= 0 ? work.substring(q) : "";
    return base + "/cat-player/player" + qs + frag;
  }
  if (src.indexOf("//") === 0) return "https:" + src;
  return src;
}

var KAA_MANIFEST_FULL = /manifest":\[0,"(https?:\/\/[^"]+)"/;
var KAA_MANIFEST_REL = /manifest":\[0,"(\/\/[^"]+)"/;
var KAA_TRACK = /"language":\[\d+,"([^"]+)"\][^}]*?"name":\[\d+,"([^"]+)"\][^}]*?"src":\[\d+,"([^"]+)"/g;
var KAA_M3U8 = /https?:\/\/[^'"\s\\]+\.m3u8[^'"\s\\]*/;

function watch(epId, slugParam) {
  epId = String(epId || "");
  // Dispatch 400s on missing id (mirrors Go's 400).
  var slug = String(slugParam || "");
  var data = {
    title: kaaSlugToTitle(slug), slug: slug, url: BASE_URL + "/" + epId,
    thumbnail: "", source: SOURCE_ID, streams: [], subtitles: []
  };
  var apiEpId = epId.replace("/ep-", "/episode/ep-");
  if (apiEpId.indexOf("/") === 0) apiEpId = apiEpId.substring(1);
  var serversBody = kaaGet(KAA_SHOW_API + "/" + apiEpId);
  if (!serversBody) return data;
  var serversResp;
  try {
    serversResp = JSON.parse(serversBody);
  } catch (e) {
    return data;
  }
  var seen = {};
  ((serversResp && serversResp.servers) || []).forEach(function (server) {
    server = server || {};
    var serverName = server.name || "";
    var serverSrc = server.src || "";
    if (serverSrc === "") return;
    serverSrc = kaaFixServerSrc(serverSrc);
    var playerBody = kaaGet(serverSrc);
    if (!playerBody) return;
    var cleanHtml = playerBody.split("&quot;").join("\"");
    var manifestUrl = "";
    var fm = cleanHtml.match(KAA_MANIFEST_FULL);
    if (fm) {
      manifestUrl = fm[1];
    } else {
      var rm = cleanHtml.match(KAA_MANIFEST_REL);
      if (rm) {
        manifestUrl = rm[1];
        if (manifestUrl.indexOf("//") === 0) {
          manifestUrl = "https:" + manifestUrl;
        } else if (manifestUrl.indexOf("/") === 0) {
          var m2 = serverSrc.match(/^(https?:)\/\/([^\/]+)/);
          if (m2) manifestUrl = m2[1] + "//" + m2[2] + manifestUrl;
        }
      }
    }
    if (manifestUrl !== "") {
      var re = new RegExp(KAA_TRACK.source, "g");
      var tm;
      while ((tm = re.exec(cleanHtml)) !== null) {
        var lang = tm[1], name = tm[2];
        if (lang.toLowerCase().indexOf("en") !== 0) continue;
        var subUrl = tm[3].split("\\/").join("/");
        if (subUrl.indexOf("//") === 0) subUrl = "https:" + subUrl;
        var key = lang + "|" + name;
        if (!seen[key]) {
          seen[key] = true;
          data.subtitles.push({ name: name + " (" + lang + ")", url: subUrl, lang: lang });
        }
      }
      if (manifestUrl.indexOf(".m3u8") >= 0) {
        data.streams.push({
          url: proxy.m3u8(manifestUrl, { referer: serverSrc }),
          name: serverName, quality: "Auto", type: "m3u8"
        });
      } else {
        data.streams.push({ url: manifestUrl, name: serverName, quality: "Auto", type: "dash" });
      }
      return;
    }
    var mm = cleanHtml.match(KAA_M3U8);
    if (mm) {
      data.streams.push({
        url: proxy.m3u8(mm[0], { referer: serverSrc }),
        name: serverName, quality: "Auto", type: "m3u8"
      });
    }
  });
  return data;
}

function filterValues() {
  return FILTER_VALUES;
}

function filter(query, page, params) {
  params = params || {};
  var q = String(query || "").trim();
  var p = (page === undefined || page === null || page === "") ? "1" : String(page);
  function first(v) {
    if (v === undefined || v === null) return "";
    if (Array.isArray(v)) return v.length > 0 ? String(v[0]) : "";
    return String(v);
  }
  var subPage = first(params.sub_page).trim();
  if (subPage !== "" && subPage !== "0") {
    return kaaListFrom(kaaGet(BASE_URL + "/api/" + subPage + "?page=" + p));
  }
  // Go map marshal sorts keys: genres, status, type, year.
  var filterMap = {};
  var genres = [];
  (Array.isArray(params.genre) ? params.genre : (params.genre === undefined || params.genre === null ? [] : [params.genre])).forEach(function (g) {
    genres.push(String(g));
  });
  if (genres.length > 0) filterMap.genres = genres;
  var status = first(params.status).trim();
  if (status !== "" && status !== "0") filterMap.status = status;
  var typeVal = first(params.type).trim();
  if (typeVal !== "" && typeVal !== "0") filterMap.type = typeVal;
  var year = first(params.year).trim();
  if (year !== "" && year !== "0") filterMap.year = year;
  var encodedFilters = "";
  if (Object.keys(filterMap).length > 0) {
    encodedFilters = kaaB64Encode(JSON.stringify(filterMap));
  }
  if (q !== "") {
    var pageNum = parseInt(p, 10);
    if (isNaN(pageNum)) pageNum = 0;
    var payload = { page: pageNum, query: q };
    if (encodedFilters !== "") payload.filters = encodedFilters;
    return kaaListFrom(kaaPost(BASE_URL + "/api/fsearch", payload));
  }
  var apiUrl = BASE_URL + "/api/anime?page=" + p;
  if (encodedFilters !== "") apiUrl += "&filters=" + encodedFilters;
  return kaaListFrom(kaaGet(apiUrl));
}

var FILTER_VALUES = [
  { name: "Search", key: "s", placeholder: "Search anime...", type: "input" },
  {
    name: "Genres", key: "genre", type: "multi-select-checkbox",
    values: [
      { name: "Action", slug: "Action" },
      { name: "Adventure", slug: "Adventure" },
      { name: "Comedy", slug: "Comedy" },
      { name: "Drama", slug: "Drama" },
      { name: "Ecchi", slug: "Ecchi" },
      { name: "Fantasy", slug: "Fantasy" },
      { name: "Gore", slug: "Gore" },
      { name: "Harem", slug: "Harem" },
      { name: "Horror", slug: "Horror" },
      { name: "Isekai", slug: "Isekai" },
      { name: "Mecha", slug: "Mecha" },
      { name: "Mystery", slug: "Mystery" },
      { name: "Psychological", slug: "Psychological" },
      { name: "Romance", slug: "Romance" },
      { name: "Sci-Fi", slug: "Sci-Fi" },
      { name: "Slice of Life", slug: "Slice of Life" },
      { name: "Sports", slug: "Sports" },
      { name: "Supernatural", slug: "Supernatural" },
      { name: "Thriller", slug: "Thriller" }
    ]
  },
  {
    name: "Year", key: "year", placeholder: "Select year", type: "select",
    values: [
      { name: "All", slug: "0" },
      { name: "2026", slug: "2026" },
      { name: "2025", slug: "2025" },
      { name: "2024", slug: "2024" },
      { name: "2023", slug: "2023" },
      { name: "2022", slug: "2022" },
      { name: "2021", slug: "2021" },
      { name: "2020", slug: "2020" },
      { name: "2019", slug: "2019" },
      { name: "2018", slug: "2018" },
      { name: "2017", slug: "2017" },
      { name: "2016", slug: "2016" },
      { name: "2015", slug: "2015" }
    ]
  },
  {
    name: "Status", key: "status", placeholder: "Select status", type: "select",
    values: [
      { name: "All", slug: "0" },
      { name: "Finished Airing", slug: "finished_airing" },
      { name: "Currently Airing", slug: "currently_airing" }
    ]
  },
  {
    name: "Type", key: "type", placeholder: "Select type", type: "select",
    values: [
      { name: "All", slug: "0" },
      { name: "TV", slug: "tv" },
      { name: "Movie", slug: "movie" },
      { name: "ONA", slug: "ona" },
      { name: "OVA", slug: "ova" },
      { name: "Special", slug: "special" }
    ]
  },
  {
    name: "Sub Page", key: "sub_page", placeholder: "Select sub-page", type: "select",
    values: [
      { name: "None", slug: "0" },
      { name: "Trending", slug: "show/trending" },
      { name: "Recently Added", slug: "show/recent" },
      { name: "Popular", slug: "show/popular" }
    ]
  }
];
