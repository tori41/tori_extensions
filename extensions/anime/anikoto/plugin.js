// Anikoto plugin for Tori API (goja host).
// Ported from tori_api/controllers/anime/anikoto.go
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// NOTE (upstream drift, verified 2026-12-05): the vidtube.site
// getSourcesNew API now returns {"tracks":[...],"enc":"..."} with no
// "sources" object, so watch() resolves zero streams — exactly like the
// Go controller (which requires .sources.file). Verbatim parity kept;
// if vidtube restores plain sources the extractor path works again.
// Mapper tokens (pahe URLs) 500 on /ajax/server?get= in both sides too.

var AK_VIDTUBE = "https://vidtube.site";
var AK_MAPPER = "https://mapper.nekostream.site";

// akRC4 mirrors anikotoRC4 (key "simple-hash").
function akRC4(key, input) {
  var s = [];
  for (var i = 0; i < 256; i++) s[i] = i;
  var a = 0, kb = [];
  for (var k = 0; k < key.length; k++) kb[k] = key.charCodeAt(k) & 0xff;
  for (var n = 0; n < 256; n++) {
    a = (s[n] + a + kb[n % kb.length]) % 256;
    var t = s[n]; s[n] = s[a]; s[a] = t;
  }
  var ib = [];
  for (var c = 0; c < input.length; c++) ib[c] = input.charCodeAt(c) & 0xff;
  var out = [], n2 = 0, a2 = 0;
  for (var r = 0; r < ib.length; r++) {
    n2 = (n2 + 1) % 256;
    a2 = (s[n2] + a2) % 256;
    var t2 = s[n2]; s[n2] = s[a2]; s[a2] = t2;
    out[r] = ib[r] ^ s[(s[n2] + s[a2]) % 256];
  }
  return out;
}

// akB64Encode mirrors base64.StdEncoding over the RC4 bytes.
function akB64Encode(bytes) {
  var alpha = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  var s = "";
  for (var i = 0; i < bytes.length; i += 3) {
    var b0 = bytes[i], b1 = (i + 1 < bytes.length) ? bytes[i + 1] : 0;
    var b2 = (i + 2 < bytes.length) ? bytes[i + 2] : 0;
    s += alpha[b0 >> 2];
    s += alpha[((b0 & 3) << 4) | (b1 >> 4)];
    s += (i + 1 < bytes.length) ? alpha[((b1 & 15) << 2) | (b2 >> 6)] : "=";
    s += (i + 2 < bytes.length) ? alpha[b2 & 63] : "=";
  }
  return s;
}

function akEncodeVrf(animeId) {
  return akB64Encode(akRC4("simple-hash", String(animeId)));
}

function akHeaders(slug) {
  var h = {
    "Referer": BASE_URL + "/",
    "X-Requested-With": "XMLHttpRequest",
    "Accept": "application/json, text/javascript, */*; q=0.01",
    "Accept-Language": "en-US,en;q=0.9"
  };
  if (slug) h["Referer"] = BASE_URL + "/watch/" + slug + "/ep-1";
  return h;
}

function akParseItem(el) {
  var nameLink = el.find("a.name.d-title");
  if (nameLink.length() === 0) nameLink = el.find("div.ani.poster.tip > a");
  var href = nameLink.attr("href") || "";
  var slug = "";
  var cut = href.indexOf("/watch/");
  if (cut >= 0) {
    slug = href.substring(cut + 7);
    var ep = slug.indexOf("/ep-");
    if (ep >= 0) slug = slug.substring(0, ep);
    slug = slug.replace(/\/+$/, "");
  }
  var title = (nameLink.text() || "").trim();
  if (title === "") title = nameLink.attr("data-jp") || "";
  var poster = el.find("div.ani.poster.tip img").attr("src") || "";
  if (poster === "") poster = (el.find("img").attr("src") || "").trim();
  return {
    title: title,
    img: poster ? proxy.image(poster, BASE_URL + "/") : "",
    slug: slug,
    source: SOURCE_ID,
    url: slug ? BASE_URL + "/watch/" + slug : ""
  };
}

function akList(url) {
  var out = [];
  var body = http.get(url, { headers: { "Referer": BASE_URL + "/" } });
  if (!body) return out;
  var doc = load(body);
  doc("div#list-items > div.item").each(function (i, el) {
    out.push(akParseItem(el));
  });
  return out;
}

function latest(page) {
  var p = String(page || "1");
  return akList(BASE_URL + "/latest-updated?page=" + utils.encode(p));
}

function search(query, page) {
  var p = String(page || "1");
  return akList(BASE_URL + "/filter?keyword=" + utils.encode(String(query || "")) + "&page=" + utils.encode(p));
}

// akParseEpisodes mirrors anikotoParseEpisodes (document order).
function akParseEpisodes(html, slug) {
  var eps = [];
  var doc = load(html || "");
  doc("ul.ep-range a, .ep-range a").each(function (i, s) {
    var num = s.attr("data-num") || "";
    if (num === "") return;
    var malId = s.attr("data-mal") || "";
    var ts = s.attr("data-timestamp") || "";
    var ids = s.attr("data-ids") || "";
    var epTitle = s.attr("title") || "";
    var clean = epTitle.split("|").join("│");
    eps.push({
      ep: num,
      title: epTitle,
      by: "",
      createdAt: "",
      url: BASE_URL + "/watch/" + slug + "/ep-" + num,
      epId: slug + "/ep-" + num + "|" + malId + "|" + ts + "|" + ids + "|" + clean
    });
  });
  return eps;
}

// akParseServerList mirrors anikotoParseServerList.
function akParseServerList(html) {
  var tasks = [];
  var doc = load(html || "");
  doc("div.servers > div.type").each(function (i, t) {
    var dt = t.attr("data-type") || "";
    var label = dt;
    if (dt === "dub") label = "DUB";
    else if (dt === "sub") label = "SUB";
    else if (dt === "hsub") label = "HSUB";
    t.find("li").each(function (j, li) {
      var linkId = li.attr("data-link-id") || "";
      var name = (li.text() || "").trim();
      if (linkId === "") return;
      tasks.push({ label: label + " - " + name, token: linkId, audioType: dt });
    });
  });
  return tasks;
}

// akParseMapper mirrors anikotoParseMapperResponse. Key order follows the
// JSON document (Go map iteration is random; task SET is what matters).
function akParseMapper(body) {
  var tasks = [];
  var obj;
  try {
    obj = JSON.parse(body);
  } catch (e) {
    return tasks;
  }
  if (!obj || typeof obj !== "object") return tasks;
  Object.keys(obj).forEach(function (key) {
    if (key === "status" || key.slice(-1) !== "-") return;
    var serverName = key.slice(0, -1);
    var el = obj[key];
    if (!el || typeof el !== "object") return;
    if (el.sub && el.sub.url) {
      tasks.push({ label: "H-SUB - " + serverName, token: el.sub.url, audioType: "sub" });
    }
    if (el.dub && el.dub.url) {
      tasks.push({ label: "A-DUB - " + serverName, token: el.dub.url, audioType: "dub" });
    }
  });
  return tasks;
}

function info(slug, page, limit) {
  slug = String(slug || "");
  var data = {
    title: "", slug: slug, img: "", url: BASE_URL + "/watch/" + slug + "/ep-1",
    year: "", rating: "N/A", type: "", creator: "", source: SOURCE_ID,
    alternativeTitle: "", status: "", desc: "", tags: [], episodes: [],
    totalEpisodes: 0, totalPages: 0, currentPage: 0
  };
  if (slug === "") return data;
  var body = http.get(BASE_URL + "/watch/" + slug + "/ep-1", { headers: { "Referer": BASE_URL + "/" } });
  if (!body) return data;
  var doc = load(body);
  data.title = doc("#w-info h1.title.d-title").text() || "";
  var img = doc("#w-info .poster img").attr("src") || "";
  if (img !== "") data.img = proxy.image(img, BASE_URL + "/");
  data.desc = ((doc("#w-info .synopsis .content").text() || "").trim());
  data.status = doc("#w-info .bmeta a[href*=\"/status/\"]").text() || "";
  doc("#w-info .bmeta .meta > div").each(function (i, el) {
    if ((el.text() || "").toLowerCase().indexOf("studios") < 0) return;
    if (data.creator === "") data.creator = el.find("a").text() || "";
  });
  doc("#w-info .bmeta a[href*=\"/genre/\"]").each(function (i, el) {
    data.tags.push({ name: (el.text() || "").trim(), slug: (el.attr("href") || "").trim() });
  });
  var animeId = doc("#watch-main").attr("data-id") || "";
  var eps = [];
  if (animeId !== "") {
    var vrf = akEncodeVrf(animeId);
    var epBody = http.get(
      BASE_URL + "/ajax/episode/list/" + animeId + "?vrf=" + utils.encode(vrf) + "&style=default",
      { headers: akHeaders(slug) }
    );
    if (epBody) {
      try {
        var resp = JSON.parse(epBody);
        if (resp && resp.status === 200 && resp.result) {
          eps = akParseEpisodes(resp.result, slug);
        }
      } catch (e) { /* keep empty */ }
    }
  }
  eps.reverse();
  data.episodes = eps;
  return data;
}

// akResolveVidTube mirrors anikotoResolveVidTube. Returns {sources, subtitles}.
function akResolveVidTube(iframeUrl, audioType, serverName) {
  var sources = [], subtitles = [];
  var page = http.get(iframeUrl, {
    headers: {
      "Referer": AK_VIDTUBE + "/",
      "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9"
    }
  });
  if (!page) return { sources: sources, subtitles: subtitles };
  var m = page.match(/data-id="(\d+)"/);
  if (!m) return { sources: sources, subtitles: subtitles };
  var apiBody = http.get(AK_VIDTUBE + "/stream/getSourcesNew?id=" + m[1] + "&type=" + audioType, {
    headers: {
      "Referer": AK_VIDTUBE + "/",
      "X-Requested-With": "XMLHttpRequest",
      "Accept": "*/*",
      "Accept-Language": "en-US,en;q=0.9"
    }
  });
  if (!apiBody) return { sources: sources, subtitles: subtitles };
  var resp;
  try {
    resp = JSON.parse(apiBody);
  } catch (e) {
    return { sources: sources, subtitles: subtitles };
  }
  if (!resp || !resp.sources || !resp.sources.file) return { sources: sources, subtitles: subtitles };
  var master = resp.sources.file;
  if (master.indexOf("http") !== 0) return { sources: sources, subtitles: subtitles };
  var extracted = [];
  try {
    var r = proxy.video("m3u8", master, AK_VIDTUBE + "/");
    if (r && r.source) extracted = r.source;
  } catch (e) {
    extracted = [];
  }
  if (extracted.length > 0) {
    extracted.forEach(function (s) {
      sources.push({
        url: proxy.m3u8(s.url, AK_VIDTUBE + "/"),
        name: serverName,
        quality: s.quality || "",
        type: s.type || ""
      });
    });
  } else {
    sources.push({
      url: proxy.m3u8(master, AK_VIDTUBE + "/"),
      name: serverName,
      quality: "Auto",
      type: "m3u8"
    });
  }
  (resp.tracks || []).forEach(function (t) {
    if (!t || !t.file || t.file.indexOf("http") !== 0 || !t.label) return;
    subtitles.push({ name: t.label, url: t.file, lang: t.label });
  });
  return { sources: sources, subtitles: subtitles };
}

function watch(epId, slugParam) {
  epId = String(epId || "");
  // Go 400s on missing/invalid id; JS has no error channel — null.
  var parts = epId.split("|");
  if (parts.length < 4) return null;
  var urlPart = parts[0], malId = parts[1], ts = parts[2], dataIds = parts[3];
  var epTitle = "";
  if (parts.length > 4) {
    epTitle = parts.slice(4).join("|").split("│").join("|");
  }
  var slug = String(slugParam || "");
  if (slug === "") {
    slug = urlPart;
    var cut = urlPart.indexOf("/ep-");
    if (cut >= 0) slug = urlPart.substring(0, cut);
  }
  var data = {
    title: epTitle, slug: slug, url: BASE_URL + "/watch/" + slug,
    thumbnail: "", source: SOURCE_ID, streams: [], subtitles: []
  };
  var tasks = [];
  if (dataIds !== "") {
    var primary = http.get(BASE_URL + "/ajax/server/list?servers=" + dataIds, { headers: akHeaders(slug) });
    if (primary) {
      try {
        var pr = JSON.parse(primary);
        if (pr && pr.status === 200 && pr.result) {
          tasks = tasks.concat(akParseServerList(pr.result));
        }
      } catch (e) { /* keep */ }
    }
  }
  if (malId !== "" && ts !== "") {
    var epNum = "";
    if (urlPart.indexOf("/ep-") >= 0) epNum = urlPart.split("/ep-")[1];
    if (epNum !== "") {
      var mapperBody = http.get(AK_MAPPER + "/api/mal/" + malId + "/" + epNum + "/" + ts, { headers: akHeaders(slug) });
      if (mapperBody) tasks = tasks.concat(akParseMapper(mapperBody));
    }
  }
  tasks.forEach(function (task) {
    var srvBody = http.get(BASE_URL + "/ajax/server?get=" + utils.encode(task.token), { headers: akHeaders(slug) });
    if (!srvBody) return;
    var srv;
    try {
      srv = JSON.parse(srvBody);
    } catch (e) {
      return;
    }
    if (!srv || srv.status !== 200 || !srv.result || !srv.result.url) return;
    if (srv.result.url.indexOf("vidtube.site") < 0) return;
    var res = akResolveVidTube(srv.result.url, task.audioType, task.label);
    res.sources.forEach(function (s) { data.streams.push(s); });
    res.subtitles.forEach(function (sub) {
      var exists = false;
      for (var i = 0; i < data.subtitles.length; i++) {
        if (data.subtitles[i].url === sub.url) { exists = true; break; }
      }
      if (!exists) data.subtitles.push(sub);
    });
  });
  // Sort desc by numeric quality (Go: Atoi fail -> 0; SliceStable).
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
  var p = String(page || "1");
  var url = BASE_URL + "/filter?page=" + utils.encode(p);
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
  if (q !== "") url += "&keyword=" + utils.encode(q);
  var sort = first(params.sort).trim();
  if (sort !== "" && sort !== "default") url += "&sort=" + sort;
  all(params.genre).forEach(function (g) {
    if (String(g).trim() !== "") url += "&genre[]=" + g;
  });
  all(params.term_type).forEach(function (t) {
    if (String(t).trim() !== "") url += "&term_type[]=" + t;
  });
  all(params.status).forEach(function (s) {
    if (String(s).trim() !== "") url += "&status[]=" + s;
  });
  all(params.language).forEach(function (l) {
    if (String(l).trim() !== "") url += "&language[]=" + l;
  });
  return akList(url);
}

var FILTER_VALUES = [
  { name: "Search", key: "s", placeholder: "Search anime...", type: "input" },
  {
    name: "Sort", key: "sort", placeholder: "Select sort order", type: "select",
    values: [
      { name: "Default", slug: "default" },
      { name: "Latest Updated", slug: "latest-updated" },
      { name: "Latest Added", slug: "latest-added" },
      { name: "Score", slug: "score" },
      { name: "Name A-Z", slug: "name-az" },
      { name: "Release Date", slug: "release-date" },
      { name: "Most Viewed", slug: "most-viewed" },
      { name: "Number of Episodes", slug: "number_of_episodes" }
    ]
  },
  {
    name: "Genres", key: "genre", type: "multi-select-checkbox",
    values: [
      { name: "Action", slug: "1" },
      { name: "Adventure", slug: "2" },
      { name: "Cars", slug: "538" },
      { name: "Comedy", slug: "8" },
      { name: "Dementia", slug: "453" },
      { name: "Demons", slug: "119" },
      { name: "Drama", slug: "62" },
      { name: "Ecchi", slug: "214" },
      { name: "Fantasy", slug: "3" },
      { name: "Game", slug: "180" },
      { name: "Harem", slug: "215" },
      { name: "Historical", slug: "70" },
      { name: "Horror", slug: "222" },
      { name: "Isekai", slug: "74" },
      { name: "Josei", slug: "404" },
      { name: "Kids", slug: "46" },
      { name: "Magic", slug: "203" },
      { name: "Mahou Shoujo", slug: "2310" },
      { name: "Martial Arts", slug: "114" },
      { name: "Mecha", slug: "123" },
      { name: "Military", slug: "125" },
      { name: "Music", slug: "242" },
      { name: "Mystery", slug: "57" },
      { name: "Parody", slug: "162" },
      { name: "Police", slug: "136" },
      { name: "Psychological", slug: "73" },
      { name: "Romance", slug: "28" },
      { name: "Samurai", slug: "163" },
      { name: "School", slug: "14" },
      { name: "Sci-Fi", slug: "12" },
      { name: "Seinen", slug: "50" },
      { name: "Shoujo", slug: "252" },
      { name: "Shoujo Ai", slug: "235" },
      { name: "Shounen", slug: "15" },
      { name: "Shounen Ai", slug: "233" },
      { name: "Slice of Life", slug: "35" },
      { name: "Space", slug: "124" },
      { name: "Sports", slug: "29" },
      { name: "Super Power", slug: "16" },
      { name: "Supernatural", slug: "9" },
      { name: "Suspense", slug: "2316" },
      { name: "Thriller", slug: "54" },
      { name: "Vampire", slug: "58" }
    ]
  },
  {
    name: "Type", key: "term_type", type: "multi-select-checkbox",
    values: [
      { name: "TV", slug: "TV" },
      { name: "Movie", slug: "Movie" },
      { name: "OVA", slug: "OVA" },
      { name: "ONA", slug: "ONA" },
      { name: "Special", slug: "Special" },
      { name: "Music", slug: "Music" }
    ]
  },
  {
    name: "Status", key: "status", type: "multi-select-checkbox",
    values: [
      { name: "Finished Airing", slug: "finished-airing" },
      { name: "Currently Airing", slug: "currently-airing" },
      { name: "Not Yet Aired", slug: "not-yet-aired" }
    ]
  },
  {
    name: "Language", key: "language", type: "multi-select-checkbox",
    values: [
      { name: "Sub", slug: "sub" },
      { name: "Dub", slug: "dub" }
    ]
  }
];
