// Miruro plugin for Tori API (goja host).
// Ported from tori_api/controllers/anime/miruro.go
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Pipe transport: GET /api/secure/pipe?e=<base64url(JSON)> with the body
// decrypted via the utils.xorGunzip bridge (base64 -> XOR with the pipe
// key -> gzip) when the x-obfuscated:2 response header is present.
// Single-attempt fetch (Go uses a plain client, no retries).
//
// NOTES (verified 2026-12-05):
// - The pipe endpoint 403s at this IP, so every verb currently returns
//   Go-identical empty/skeleton payloads. The full pipe machinery is
//   ported verbatim and covered by node unit tests with canned fixtures
//   (crypto round-trip itself is Go-tested in plugins/tmp_xor_test.go).
// - Go map iteration is random in three spots; JS uses insertion order:
//   provider fallback when "kiwi" is absent, defaultSub fallback when
//   "sub" is absent, and extra watch categories order. Task SETS agree.
// - Mirrored Go quirks: filter "season" reads ?status first (so ?status=X
//   sets both season and status); watch URL always ends in "/watch/"
//   (Go reads a ?anilistId param the legacy route never sends).

var MR_PIPE_KEY = "71951034f8fbcf53d89db52ceb3dc22c";

// mrB64Url byte-encodes a string as UTF-8 then base64url (no padding),
// mirroring Go's base64.URLEncoding.WithPadding(NoPadding) over the
// json.Marshal bytes.
function mrB64Url(s) {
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
        bytes.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
        i++;
      } else {
        bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
      }
    } else {
      bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    }
  }
  var alpha = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  var out = "";
  for (var j = 0; j < bytes.length; j += 3) {
    var b0 = bytes[j], b1 = (j + 1 < bytes.length) ? bytes[j + 1] : 0;
    var b2 = (j + 2 < bytes.length) ? bytes[j + 2] : 0;
    out += alpha[b0 >> 2];
    out += alpha[((b0 & 3) << 4) | (b1 >> 4)];
    out += (j + 1 < bytes.length) ? alpha[((b1 & 15) << 2) | (b2 >> 6)] : "";
    out += (j + 2 < bytes.length) ? alpha[b2 & 63] : "";
  }
  return out;
}

// mrPipeRequest mirrors miruroPipeRequest + miruroBuildPipeURL.
// Returns the response text (decrypted when obfuscated) or "".
function mrPipeRequest(path, query) {
  var payload = { path: path, method: "GET", query: (query === undefined ? null : query), body: null, version: "0.2.0" };
  var url = BASE_URL + "/api/secure/pipe?e=" + mrB64Url(JSON.stringify(payload));
  var res = http.fetch(url, { headers: { "Referer": BASE_URL + "/", "Accept": "*/*" } });
  if (!res || res.status === 0) return "";
  var body = res.body || "";
  if (res.headers && res.headers["x-obfuscated"] === "2") {
    body = utils.xorGunzip(body, MR_PIPE_KEY);
  }
  return body || "";
}

function mrResolveTitle(t) {
  if (!t || typeof t !== "object") return "";
  if (typeof t.userPreferred === "string" && t.userPreferred !== "") return t.userPreferred;
  if (typeof t.romaji === "string" && t.romaji !== "") return t.romaji;
  return "";
}

function mrExtractCover(c) {
  if (typeof c === "string") return c;
  if (c && typeof c === "object") {
    if (typeof c.extraLarge === "string" && c.extraLarge !== "") return c.extraLarge;
    if (typeof c.large === "string" && c.large !== "") return c.large;
    if (typeof c.medium === "string" && c.medium !== "") return c.medium;
  }
  return "";
}

// mrMediaList mirrors the shared latest/search/filter response parse.
function mrMediaList(body) {
  var out = [];
  if (!body) return out;
  var raw;
  try {
    raw = JSON.parse(body);
  } catch (e) {
    return out;
  }
  var mediaList = [];
  if (Array.isArray(raw)) {
    mediaList = raw;
  } else if (raw && typeof raw === "object") {
    if (Array.isArray(raw.media)) {
      mediaList = raw.media;
    } else {
      var keys = ["results", "data"];
      for (var i = 0; i < keys.length; i++) {
        if (Array.isArray(raw[keys[i]])) { mediaList = raw[keys[i]]; break; }
      }
    }
  }
  mediaList.forEach(function (item) {
    if (!item || typeof item !== "object") return;
    var id = "";
    if (typeof item.id === "number") id = String(Math.trunc(item.id));
    out.push({
      title: mrResolveTitle(item.title),
      img: mrExtractCover(item.coverImage),
      slug: "/watch/" + id,
      source: SOURCE_ID,
      url: BASE_URL + "/watch/" + id
    });
  });
  return out;
}

function latest(page) {
  var p = parseInt(page, 10);
  if (isNaN(p) || p < 1) p = 1;
  return mrMediaList(mrPipeRequest("search/browse", {
    type: "ANIME", status: "RELEASING", page: p, perPage: 20, sort: "UPDATED_AT_DESC"
  }));
}

function search(query, page) {
  var q = String(query || "");
  var p = parseInt(page, 10);
  if (isNaN(p) || p < 1) p = 1;
  var path, pipeQuery;
  if (q !== "") {
    path = "search";
    pipeQuery = { q: q, type: "ANIME", limit: 20, offset: (p - 1) * 20 };
  } else {
    path = "search/browse";
    pipeQuery = { type: "ANIME", page: p, perPage: 20, sort: "TRENDING_DESC" };
  }
  return mrMediaList(mrPipeRequest(path, pipeQuery));
}

function mrExtractStatus(s) {
  switch (String(s || "").toUpperCase()) {
    case "RELEASING": return "Ongoing";
    case "FINISHED": return "Completed";
    case "NOT_YET_RELEASED": return "Not Yet Aired";
    case "CANCELLED": return "Cancelled";
    case "HIATUS": return "Hiatus";
    default: return String(s || "");
  }
}

function info(slug, page, limit) {
  slug = String(slug || "");
  var stripped = slug;
  if (stripped.indexOf("/watch/") === 0) stripped = stripped.substring(7);
  var anilistId = (stripped.split("/")[0]) || "";
  if (anilistId === "") anilistId = slug;
  function skeleton(rating) {
    return {
      title: "", slug: slug, img: "", url: BASE_URL + "/watch/" + anilistId,
      year: "", rating: rating, type: "", creator: "", source: SOURCE_ID,
      alternativeTitle: "", status: "", desc: "", tags: [], episodes: [],
      totalEpisodes: 0, totalPages: 0, currentPage: 0
    };
  }
  var body = mrPipeRequest("info/" + anilistId, null);
  if (!body) return skeleton("");
  var data = skeleton("N/A");
  var raw;
  try {
    raw = JSON.parse(body);
  } catch (e) {
    return data;
  }
  var mediaRaw = raw;
  if (raw && typeof raw === "object" && raw.media && typeof raw.media === "object") {
    mediaRaw = raw.media;
  }
  if (!mediaRaw || typeof mediaRaw !== "object") return data;
  var media = mediaRaw;
  data.title = mrResolveTitle(media.title);
  data.img = mrExtractCover(media.coverImage);
  if (typeof media.description === "string") {
    var desc = media.description.split("<br>").join("\n").split("<br/>").join("\n")
      .split("</p>").join("\n").split("<p>").join("");
    desc = desc.replace(/<[^>]+>/g, "");
    data.desc = desc.trim();
  }
  if (typeof media.status === "string") data.status = mrExtractStatus(media.status);
  if (media.studios && typeof media.studios === "object" && Array.isArray(media.studios.edges)) {
    for (var i = 0; i < media.studios.edges.length; i++) {
      var edge = media.studios.edges[i];
      if (edge && edge.isMain === true && edge.node && typeof edge.node.name === "string") {
        data.creator = edge.node.name;
        break;
      }
    }
  }
  if (Array.isArray(media.genres)) {
    media.genres.forEach(function (g) {
      if (typeof g === "string") {
        data.tags.push({ name: g, slug: g.toLowerCase() });
      }
    });
  }
  var epBody = mrPipeRequest("episodes", { anilistId: anilistId });
  if (epBody) {
    var epResp;
    try {
      epResp = JSON.parse(epBody);
    } catch (e) {
      epResp = null;
    }
    if (epResp && typeof epResp === "object") {
      var providers = epResp.providers;
      var providerData = (providers && providers.kiwi) || null;
      var providerName = "kiwi";
      if (!providerData && providers && typeof providers === "object") {
        for (var provKey in providers) {
          if (providers[provKey] && typeof providers[provKey] === "object") {
            providerData = providers[provKey];
            providerName = provKey;
            break;
          }
        }
      }
      if (providerData && providerData.episodes && typeof providerData.episodes === "object") {
        var epMap = {};
        Object.keys(providerData.episodes).forEach(function (subType) {
          var epList = providerData.episodes[subType];
          if (!Array.isArray(epList)) return;
          epList.forEach(function (epItem) {
            if (!epItem || typeof epItem !== "object") return;
            var number = (typeof epItem.number === "number") ? epItem.number : 0;
            var epId = (typeof epItem.id === "string") ? epItem.id : "";
            var epTitle = (typeof epItem.title === "string" && epItem.title !== "") ? epItem.title : "";
            var epNum = String(number);
            if (!epMap[epNum]) {
              epMap[epNum] = { number: number, title: epTitle, subID: {} };
            }
            epMap[epNum].subID[subType] = epId;
          });
        });
        Object.keys(epMap).sort().forEach(function (epNum) {
          var entry = epMap[epNum];
          var defaultSub = "sub";
          if (entry.subID["sub"] === undefined) {
            for (var k in entry.subID) { defaultSub = k; break; }
          }
          var parts = [providerName, defaultSub];
          ["sub", "dub", "ssub"].forEach(function (st) {
            if (entry.subID[st] !== undefined) parts.push(st + "=" + entry.subID[st]);
          });
          var epIDStr = parts.join("|");
          if (entry.title !== "") epIDStr += "," + entry.title;
          var labels = [];
          if (entry.subID["sub"] !== undefined) labels.push("Sub");
          if (entry.subID["dub"] !== undefined) labels.push("Dub");
          if (entry.subID["ssub"] !== undefined) labels.push("Soft Sub");
          data.episodes.push({
            ep: epNum, title: entry.title, by: labels.join(" & "), createdAt: "",
            url: BASE_URL + "/watch/" + anilistId, epId: epIDStr
          });
        });
      }
    }
  }
  return data;
}

function watch(epId, slugParam) {
  epId = String(epId || "");
  // Dispatch 400s on missing id; Go 400s only when id AND subIDs are
  // both empty (id without "|" still proceeds with zero streams).
  var rawId = epId;
  var provider = "kiwi", defaultCategory = "sub", subTypeIDs = {}, title = "";
  var episodeId = rawId;
  var cut = rawId.indexOf(",");
  if (cut >= 0) {
    episodeId = rawId.substring(0, cut);
    title = rawId.substring(cut + 1);
  }
  var parts = episodeId.split("|");
  if (parts.length > 1) {
    provider = parts[0];
    defaultCategory = parts[1];
    for (var i = 2; i < parts.length; i++) {
      var kv = parts[i].indexOf("=");
      if (kv >= 0) subTypeIDs[parts[i].substring(0, kv)] = parts[i].substring(kv + 1);
    }
  }
  var slug = String(slugParam || "");
  var data = {
    title: title, slug: slug, url: BASE_URL + "/watch/", thumbnail: "",
    source: SOURCE_ID, streams: [], subtitles: []
  };
  if (episodeId === "" && Object.keys(subTypeIDs).length === 0) return null;
  var categories = [defaultCategory];
  Object.keys(subTypeIDs).forEach(function (st) {
    if (st !== defaultCategory) categories.push(st);
  });
  categories.forEach(function (cat) {
    var catEpId = subTypeIDs[cat] || "";
    if (catEpId === "") return;
    var srcBody = mrPipeRequest("sources", { episodeId: catEpId, provider: provider, category: cat });
    if (!srcBody) return;
    var srcResp;
    try {
      srcResp = JSON.parse(srcBody);
    } catch (e) {
      return;
    }
    if (!srcResp || typeof srcResp !== "object" || !Array.isArray(srcResp.streams)) return;
    var categoryLabel = cat;
    if (cat === "sub") categoryLabel = "Sub";
    else if (cat === "dub") categoryLabel = "Dub";
    else if (cat === "ssub") categoryLabel = "Soft Sub";
    srcResp.streams.forEach(function (stream) {
      if (!stream || typeof stream !== "object") return;
      if (stream.type !== "hls") return;
      if (typeof stream.url !== "string" || stream.url === "") return;
      var qualityStr = (typeof stream.quality === "string") ? stream.quality : "";
      var referer = (typeof stream.referer === "string" && stream.referer !== "") ? stream.referer : "https://kwik.cx/";
      var name = qualityStr + " " + categoryLabel;
      if (stream.resolution && typeof stream.resolution === "object") {
        var w = stream.resolution.width || 0, h = stream.resolution.height || 0;
        if (w > 0 || h > 0) name += " - " + Math.trunc(w) + "x" + Math.trunc(h);
      }
      if (typeof stream.codec === "string" && stream.codec !== "") name += " " + stream.codec;
      if (typeof stream.audio === "string" && stream.audio !== "") name += " " + stream.audio;
      if (typeof stream.fansub === "string" && stream.fansub !== "") name += " " + stream.fansub;
      data.streams.push({
        url: proxy.m3u8(stream.url, { referer: referer }),
        name: name,
        quality: qualityStr,
        type: "m3u8"
      });
    });
  });
  function qnum(q) {
    var n = parseInt(String(q || "").replace(/p$/, ""), 10);
    return isNaN(n) ? 0 : n;
  }
  data.streams.sort(function (a, b) { return qnum(b.quality) - qnum(a.quality); });
  return data;
}

function filterValues() {
  return FILTER_VALUES;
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
  function all(v) {
    if (v === undefined || v === null) return [];
    if (Array.isArray(v)) return v;
    return [String(v)];
  }
  var q = String(query || "").trim();
  if (q === "") q = first(params.s).trim();
  if (q !== "") {
    return mrMediaList(mrPipeRequest("search", {
      q: q, type: "ANIME", limit: 20, offset: (p - 1) * 20
    }));
  }
  var pipeQuery = { type: "ANIME", page: p, perPage: 20 };
  var sort = first(params.sort).trim();
  pipeQuery.sort = (sort !== "" && sort !== "all") ? sort : "TRENDING_DESC";
  var year = first(params.year).trim();
  if (year !== "" && year !== "0") {
    var yi = parseInt(year, 10);
    pipeQuery.year = isNaN(yi) ? 0 : yi;
  }
  // Go quirk: season reads ?status first, then ?season.
  var season = first(params.status).trim();
  if (season === "") season = first(params.season).trim();
  if (season !== "" && season !== "0") pipeQuery.season = season;
  var statusParam = first(params.status).trim();
  if (statusParam !== "" && statusParam !== "0") pipeQuery.status = statusParam;
  var genres = [];
  all(params.genre).forEach(function (g) {
    if (String(g).trim() !== "") genres.push(String(g));
  });
  if (genres.length > 0) pipeQuery.genre = genres;
  var formats = [];
  all(params.format).forEach(function (f) {
    if (String(f).trim() !== "") formats.push(String(f));
  });
  if (formats.length > 0) pipeQuery.format = formats;
  return mrMediaList(mrPipeRequest("search/browse", pipeQuery));
}

var FILTER_VALUES = [
  { name: "Search", key: "s", placeholder: "Search anime...", type: "input" },
  {
    name: "Sort", key: "sort", placeholder: "Select sort order", type: "select",
    values: [
      { name: "All", slug: "all" },
      { name: "Trending", slug: "TRENDING_DESC" },
      { name: "Popularity", slug: "POPULARITY_DESC" },
      { name: "Average Score", slug: "SCORE_DESC" },
      { name: "Favorites", slug: "FAVOURITES_DESC" },
      { name: "Latest", slug: "START_DATE_DESC" },
      { name: "Title A-Z", slug: "TITLE_ROMAJI" },
      { name: "Title Z-A", slug: "TITLE_ROMAJI_DESC" }
    ]
  },
  {
    name: "Genres", key: "genre", type: "multi-select-checkbox",
    values: [
      { name: "Action", slug: "Action" },
      { name: "Adventure", slug: "Adventure" },
      { name: "Comedy", slug: "Comedy" },
      { name: "Drama", slug: "Drama" },
      { name: "Ecchi", slug: "Ecchi" },
      { name: "Fantasy", slug: "Fantasy" },
      { name: "Horror", slug: "Horror" },
      { name: "Mahou Shoujo", slug: "Mahou Shoujo" },
      { name: "Mecha", slug: "Mecha" },
      { name: "Music", slug: "Music" },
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
    name: "Format", key: "format", type: "multi-select-checkbox",
    values: [
      { name: "TV", slug: "TV" },
      { name: "TV Short", slug: "TV_SHORT" },
      { name: "Movie", slug: "MOVIE" },
      { name: "Special", slug: "SPECIAL" },
      { name: "OVA", slug: "OVA" },
      { name: "ONA", slug: "ONA" },
      { name: "Music", slug: "MUSIC" }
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
    name: "Season", key: "season", placeholder: "Select season", type: "select",
    values: [
      { name: "All", slug: "0" },
      { name: "Winter", slug: "WINTER" },
      { name: "Spring", slug: "SPRING" },
      { name: "Summer", slug: "SUMMER" },
      { name: "Fall", slug: "FALL" }
    ]
  },
  {
    name: "Status", key: "status", placeholder: "Select status", type: "select",
    values: [
      { name: "All", slug: "0" },
      { name: "Airing", slug: "RELEASING" },
      { name: "Finished", slug: "FINISHED" },
      { name: "Not Yet Aired", slug: "NOT_YET_RELEASED" },
      { name: "Cancelled", slug: "CANCELLED" }
    ]
  }
];
