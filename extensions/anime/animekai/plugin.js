// AnimeKai plugin for Tori API (goja host).
// Ported from tori_api/controllers/anime/animekai.go
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// NOTE (verified 2026-12-05): anikai.to does not resolve (DNS) at this IP,
// so every verb currently returns Go-identical empty/skeleton payloads.
// The enc-dec.app token service + MegaUp/Rapid decode chain are ported
// verbatim (pure JS) and covered by node unit tests with canned fixtures.

var AK_DECODE_API = "https://enc-dec.app/api/enc-kai?text=";
var AK_DEC_API = "https://enc-dec.app/api/dec-kai?text=";
var AK_MEGAUP_API = "https://enc-dec.app/api/dec-mega";
var AK_RAPID_API = "https://enc-dec.app/api/dec-rapid";

function akAjaxHeaders(referer) {
  return {
    "Referer": referer,
    "X-Requested-With": "XMLHttpRequest",
    "Accept": "application/json"
  };
}

function akParseItem(el) {
  var titleEl = el.find("a.title");
  var title = titleEl.attr("title") || "";
  var href = el.find("a").attr("href") || "";
  var poster = el.find(".poster img").attr("data-src") || "";
  var slug = href;
  if (slug.indexOf("/") === 0) slug = slug.substring(1);
  return {
    title: title,
    img: poster,
    slug: slug,
    source: SOURCE_ID,
    url: BASE_URL + href
  };
}

function akList(url) {
  var out = [];
  var body = http.get(url, { headers: { "Referer": BASE_URL + "/" } });
  if (!body) return out;
  var doc = load(body);
  doc("div.aitem").each(function (i, el) {
    out.push(akParseItem(el));
  });
  return out;
}

function latest(page) {
  var p = String(page === undefined || page === null || page === "" ? "1" : page);
  return akList(BASE_URL + "/updates?page=" + p);
}

function search(query, page, params) {
  params = params || {};
  var p = String(page === undefined || page === null || page === "" ? "1" : page);
  var sort = "trending";
  if (params.sort !== undefined && params.sort !== null && String(params.sort) !== "") {
    sort = String(params.sort);
  }
  return akList(BASE_URL + "/browser?keyword=" + utils.encode(String(query || "")) + "&page=" + p + "&sort=" + sort);
}

// akGetDecodeToken mirrors animekaiGetDecodeToken (token appended RAW).
function akGetDecodeToken(token) {
  var body = http.get(AK_DECODE_API + token);
  if (!body) return "";
  try {
    var resp = JSON.parse(body);
    return resp.result || "";
  } catch (e) {
    return "";
  }
}

// akGetDecodedLink mirrors animekaiGetDecodedLink (link QueryEscaped).
function akGetDecodedLink(encodedLink) {
  var body = http.get(AK_DEC_API + utils.encode(encodedLink));
  if (!body) return "";
  try {
    var resp = JSON.parse(body);
    var obj = JSON.parse(resp.result);
    return (obj && obj.url) || "";
  } catch (e) {
    return "";
  }
}

// akTypeDisplay mirrors animekaiGetTypeDisplayName (strings.Title default).
function akTypeDisplay(t) {
  if (t === "sub") return "Subtitled";
  if (t === "dub") return "Dubbed";
  if (t === "softsub") return "Softsubbed";
  return String(t || "").split(" ").map(function (w) {
    return w.length > 0 ? w.charAt(0).toUpperCase() + w.substring(1) : w;
  }).join(" ");
}

// akParseEpisodes mirrors animekaiParseEpisodes (primary selector with
// "Episode"-title quirk, a[num][token] fallback).
function akParseEpisodes(html, slug) {
  var eps = [];
  var doc = load(html || "");
  doc("div.eplist.titles ul.range li > a[num][slug][token]").each(function (i, s) {
    var num = s.attr("num") || "";
    var token = s.attr("token") || "";
    var jp = s.find("span[data-jp]").text() || "";
    var name = "";
    if (jp !== "" && jp.indexOf("Episode") < 0) name = ": " + jp;
    eps.push({
      ep: num, title: name, by: "", createdAt: "",
      url: BASE_URL + "/" + slug + "?token=" + token, epId: token
    });
  });
  if (eps.length === 0) {
    doc("a[num][token]").each(function (i, s) {
      var num = s.attr("num") || "";
      var token = s.attr("token") || "";
      var jp = s.find("span[data-jp]").text() || "";
      var name = jp !== "" ? "Episode " + num + ": " + jp : "Episode " + num;
      eps.push({
        ep: num, title: name, by: "", createdAt: "",
        url: BASE_URL + "/" + slug + "?token=" + token, epId: token
      });
    });
  }
  return eps;
}

// akParseServers mirrors animekaiParseServers.
function akParseServers(html) {
  var servers = [];
  var doc = load(html || "");
  doc("div.server-items").each(function (i, s) {
    var type = s.attr("data-id") || "";
    s.find("span.server[data-lid]").each(function (j, span) {
      servers.push({
        name: span.text() || "",
        id: span.attr("data-lid") || "",
        type: type
      });
    });
  });
  return servers;
}

// akExtractMegaUp mirrors helper.ExtractMegaUp (media page + decode POST,
// optional ?sub.list= external subs). Pure JS: reusable if another source
// needs MegaUp/Rapid links.
function akExtractMegaUp(streamUrl, serverName) {
  var sources = [], subtitles = [];
  var decodeApi = streamUrl.indexOf("rapid") >= 0 ? AK_RAPID_API : AK_MEGAUP_API;
  var mediaUrl = String(streamUrl).replace("/e/", "/media/").replace("/e2/", "/media/");
  var mediaBody = http.get(mediaUrl, {
    headers: { "Referer": "https://yflix.to/", "Accept": "text/html, */*; q=0.01" }
  });
  if (!mediaBody) return { sources: sources, subtitles: subtitles };
  var media;
  try {
    media = JSON.parse(mediaBody);
  } catch (e) {
    return { sources: sources, subtitles: subtitles };
  }
  if (!media || !media.result) return { sources: sources, subtitles: subtitles };
  // Go posts utils.UserAgent as the agent (constant, upstream-visible).
  var decBody = http.post(decodeApi, JSON.stringify({ text: media.result, agent: "Mozilla/5.0 (Linux; Android 6.0; Nexus 5 Build/MRA58N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Mobile Safari/537.36" }), {
    headers: { "Content-Type": "application/json" }
  });
  if (!decBody) return { sources: sources, subtitles: subtitles };
  var root;
  try {
    root = JSON.parse(decBody);
  } catch (e) {
    return { sources: sources, subtitles: subtitles };
  }
  var res = root && root.result;
  var srcs = (res && res.sources) || [];
  if (srcs.length > 0) {
    var first = srcs[0], m3u8File = "";
    if (typeof first === "string") m3u8File = first;
    else if (first && typeof first === "object" && typeof first.file === "string") m3u8File = first.file;
    if (m3u8File !== "") {
      sources.push({ url: m3u8File, name: serverName, quality: "Auto", type: "m3u8" });
    }
  }
  ((res && res.tracks) || []).forEach(function (track) {
    track = track || {};
    if (track.kind === "captions" || track.label) {
      subtitles.push({ name: track.label, url: track.file, lang: track.label });
    }
  });
  var subList = "";
  var qm = String(streamUrl).indexOf("?");
  if (qm >= 0) {
    String(streamUrl).substring(qm + 1).split("&").forEach(function (kv) {
      var eq = kv.indexOf("=");
      if (eq > 0 && utils.decode(kv.substring(0, eq)) === "sub.list") {
        subList = utils.decode(kv.substring(eq + 1));
      }
    });
  }
  if (subList !== "") {
    var extBody = http.get(subList);
    if (extBody) {
      try {
        (JSON.parse(extBody) || []).forEach(function (sub) {
          sub = sub || {};
          if (sub.file && sub.label) {
            subtitles.push({ name: sub.label, url: sub.file, lang: sub.label });
          }
        });
      } catch (e) { /* keep */ }
    }
  }
  return { sources: sources, subtitles: subtitles };
}

function info(slug, page, limit) {
  slug = String(slug || "");
  var animeUrl = BASE_URL + "/" + slug;
  var data = {
    title: "", slug: slug, img: "", url: animeUrl, year: "", rating: "N/A",
    type: "", creator: "", source: SOURCE_ID, alternativeTitle: "",
    status: "", desc: "", tags: [], episodes: [],
    totalEpisodes: 0, totalPages: 0, currentPage: 0
  };
  var body = http.get(animeUrl, { headers: { "Referer": BASE_URL + "/" } });
  if (!body) return data;
  var doc = load(body);
  data.title = doc("h1.title").text() || "";
  data.img = doc(".poster img").attr("src") || "";
  data.desc = (doc("div.desc.text-expand").text() || "").trim();
  data.status = doc("div.detail div:contains(Status) span").eq(0).text() || "";
  data.year = doc("span[itemprop=\"dateCreated\"]").text() || "";
  data.creator = doc("a[itemprop=\"director\"] span").text() || "";
  doc("div.detail div:contains(Genres) span a").each(function (i, el) {
    data.tags.push({ name: el.text() || "", slug: el.attr("href") || "" });
  });
  var animeId = doc("div.rate-box").attr("data-id") || "";
  var eps = [];
  if (animeId !== "") {
    var token = akGetDecodeToken(animeId);
    if (token !== "") {
      var epBody = http.get(
        BASE_URL + "/ajax/episodes/list?ani_id=" + utils.encode(animeId) + "&_=" + utils.encode(token),
        { headers: akAjaxHeaders(animeUrl) }
      );
      if (epBody) {
        try {
          var epResp = JSON.parse(epBody);
          if (epResp && epResp.result) eps = akParseEpisodes(epResp.result, slug);
        } catch (e) { /* keep empty */ }
      }
    }
  }
  eps.reverse();
  data.episodes = eps;
  return data;
}

function watch(epId, slugParam) {
  epId = String(epId || "");
  // Go 400s on missing id (dispatch covers); Go 500s on token/links
  // failures become null here (JS has no error channel).
  var slug = String(slugParam || "");
  var data = {
    title: "", slug: slug, url: BASE_URL + "/" + slug, thumbnail: "",
    source: SOURCE_ID, streams: [], subtitles: []
  };
  if (epId === "") return null;
  var secondary = akGetDecodeToken(epId);
  if (secondary === "") return null;
  var linksBody = http.get(
    BASE_URL + "/ajax/links/list?token=" + utils.encode(epId) + "&_=" + utils.encode(secondary),
    { headers: akAjaxHeaders(BASE_URL) }
  );
  if (!linksBody) return null;
  var linksResp;
  try {
    linksResp = JSON.parse(linksBody);
  } catch (e) {
    return null;
  }
  if (!linksResp || !linksResp.result) return null;
  var servers = akParseServers(linksResp.result);
  var titleDoc = load(linksResp.result);
  data.title = titleDoc("div.server-note b").text() || "";
  if (data.title === "") data.title = titleDoc("b").text() || "";
  servers.forEach(function (server) {
    var streamToken = akGetDecodeToken(server.id);
    if (streamToken === "") return;
    var streamBody = http.get(
      BASE_URL + "/ajax/links/view?id=" + server.id + "&_=" + streamToken,
      { headers: akAjaxHeaders(BASE_URL) }
    );
    if (!streamBody) return;
    var streamResp;
    try {
      streamResp = JSON.parse(streamBody);
    } catch (e) {
      return;
    }
    if (!streamResp || !streamResp.result) return;
    var decoded = akGetDecodedLink(String(streamResp.result).trim());
    if (decoded === "") return;
    var typeDisplay = akTypeDisplay(server.type);
    var out = { sources: [], subtitles: [] };
    if (decoded.indexOf("megaup") >= 0 || decoded.indexOf("rapid") >= 0) {
      out = akExtractMegaUp(decoded, server.name);
    } else if (decoded.indexOf(".m3u8") >= 0) {
      out.sources.push({ url: decoded, name: server.name, quality: "Auto", type: "m3u8" });
    } else {
      return;
    }
    out.sources.forEach(function (s) {
      s.name = typeDisplay + " | " + server.name;
      data.streams.push(s);
    });
    out.subtitles.forEach(function (sub) {
      if (String(sub.lang || "").trim().toLowerCase().indexOf("english") !== 0) return;
      var exists = false;
      for (var i = 0; i < data.subtitles.length; i++) {
        if (data.subtitles[i].name === sub.name) { exists = true; break; }
      }
      if (!exists) data.subtitles.push(sub);
    });
  });
  return data;
}
