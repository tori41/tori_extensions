// AnimePahe plugin for Tori API (goja host).
// Ported from tori_api/controllers/anime/animepahe.go
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
// JSON API (animepahe.pw/api) + kwik.cx packed-script unpacking (pure JS).
//
// NOTES (verified 2026-12-05):
// - Upstream sits behind a Cloudflare managed challenge (403) at this IP,
//   so every verb currently returns Go-identical empty/skeleton payloads.
//   The Go DDoS-Guard cookie dance only triggers on a "ddos-guard" Server
//   header (Cloudflare challenges are handled host-side via the cf bridge
//   + auto-inject, not per-plugin), so it is deliberately not ported.
// - Go fires OnHTML only on success: under a block the Sprintf image wrap
//   never runs and img stays "". JS mirrors this by skipping the parse on
//   empty bodies (proxy.image("") would also be "").
// - Go search ignores ?page (no page in the ?m=search URL). Mirrored.

var AP_API = BASE_URL + "/api";

// apRelativeDate mirrors utils.FormatRelativeDate (Go).
function apRelativeDate(dateStr) {
  if (!dateStr) return "";
  var t;
  if (/^\d+$/.test(dateStr)) {
    var n = parseInt(dateStr, 10);
    t = dateStr.length === 13 ? n : n * 1000;
  } else {
    t = Date.parse(dateStr);
    if (isNaN(t)) return dateStr;
  }
  var diff = Date.now() - t;
  var future = diff < 0;
  if (future) diff = -diff;
  var mins = Math.floor(diff / 60000);
  var hours = diff / 3600000;
  if (hours < 1) {
    if (mins < 1) return future ? "in a few seconds" : "just now";
    if (future) return mins === 1 ? "in 1 minute" : "in " + mins + " minutes";
    return mins === 1 ? "1 minute ago" : mins + " minutes ago";
  }
  if (hours < 24) {
    var h = Math.floor(hours);
    if (future) return h === 1 ? "in 1 hour" : "in " + h + " hours";
    return h === 1 ? "1 hour ago" : h + " hours ago";
  }
  if (hours < 48) return future ? "tomorrow" : "yesterday";
  if (hours < 24 * 30) {
    var d = Math.floor(hours / (24 * 30));
    if (future) return d === 1 ? "in 1 day" : "in " + d + " days";
    return d === 1 ? "1 day ago" : d + " days ago";
  }
  if (hours < 24 * 365) {
    var mo = Math.floor(hours / (24 * 30));
    if (future) return mo === 1 ? "in 1 month" : "in " + mo + " months";
    return mo === 1 ? "1 month ago" : mo + " months ago";
  }
  var y = Math.floor(hours / (24 * 365));
  if (future) return y === 1 ? "in 1 year" : "in " + y + " years";
  return y === 1 ? "1 year ago" : y + " years ago";
}

function latest(page) {
  var p = String(page === undefined || page === null || page === "" ? "1" : page);
  var body = http.get(AP_API + "?m=airing&page=" + utils.encode(p), { headers: { "Referer": BASE_URL + "/" } });
  var out = [];
  if (!body) return out;
  var resp;
  try {
    resp = JSON.parse(body);
  } catch (e) {
    return out;
  }
  (resp.data || []).forEach(function (item) {
    item = item || {};
    var title = item.anime_title || "";
    if (title === "") title = item.title || "";
    var img = item.anime_snapshot || "";
    if (img === "") img = item.snapshot || "";
    var id = item.anime_id;
    out.push({
      title: title,
      img: img ? proxy.image(img, BASE_URL + "/") : "",
      slug: String(id),
      url: BASE_URL + "/a/" + id,
      source: SOURCE_ID
    });
  });
  return out;
}

function search(query, page) {
  // Go ignores ?page for ?m=search; mirrored.
  var body = http.get(AP_API + "?m=search&q=" + utils.encode(String(query || "")), { headers: { "Referer": BASE_URL + "/" } });
  var out = [];
  if (!body) return out;
  var resp;
  try {
    resp = JSON.parse(body);
  } catch (e) {
    return out;
  }
  (resp.data || []).forEach(function (item) {
    item = item || {};
    out.push({
      title: item.title || "",
      img: item.poster ? proxy.image(item.poster, BASE_URL + "/") : "",
      slug: String(item.id),
      url: BASE_URL + "/a/" + item.id,
      source: SOURCE_ID
    });
  });
  return out;
}

function info(slug, page, limit) {
  slug = String(slug || "");
  var animeUrl = BASE_URL + "/a/" + slug;
  var data = {
    title: "", slug: slug, img: "", url: animeUrl, year: "", rating: "N/A",
    type: "", creator: "N/A", source: SOURCE_ID, alternativeTitle: "",
    status: "", desc: "", tags: [], episodes: [],
    totalEpisodes: 0, totalPages: 0, currentPage: 0
  };
  // Follow the /a/{id} -> /a/{id}/{session} redirect manually so the
  // session (last path segment) is visible, like e.Request.URL in Go.
  var res = http.fetch(animeUrl, { redirect: "manual", headers: { "Referer": BASE_URL + "/" } });
  var finalUrl = animeUrl, body = "";
  if (res && res.status >= 300 && res.status < 400 && res.headers && res.headers.location) {
    var loc = res.headers.location;
    finalUrl = loc.indexOf("http") === 0 ? loc : BASE_URL + loc;
    body = http.get(finalUrl, { headers: { "Referer": finalUrl } });
  } else if (res && res.status >= 200 && res.status < 300) {
    body = res.body || "";
  }
  if (!body) return data;
  var doc = load(body);
  data.title = doc("div.title-wrapper > h1 > span").text() || "";
  var href = doc("div.anime-poster a").attr("href") || "";
  data.img = href ? proxy.image(href, BASE_URL + "/") : "";
  data.desc = doc("div.anime-synopsis").text() || "";
  data.alternativeTitle = doc("h2.japanese").text() || "";
  data.status = doc("div.col-sm-4.anime-info p:contains('Status:') a").text() || "";
  data.type = doc("strong:contains('Type:')").children().text() || "";
  data.year = doc("strong:contains('Season:')").children().text() || "";
  var studioText = doc("strong:contains('Studio:')").parent().text() || "";
  data.creator = studioText.split("Studio:").join("").trim();
  doc("div.anime-genre ul li a").each(function (i, el) {
    data.tags.push({ name: el.text() || "", slug: el.attr("href") || "" });
  });
  var parts = finalUrl.split("/");
  var session = parts[parts.length - 1] || "";
  var eps = [];
  if (session !== "") {
    var epPage = 1;
    for (;;) {
      var epBody = http.get(
        AP_API + "?m=release&id=" + session + "&sort=episode_asc&page=" + epPage,
        { headers: { "Referer": finalUrl } }
      );
      var epResp = null;
      if (epBody) {
        try {
          epResp = JSON.parse(epBody);
        } catch (e) {
          epResp = null;
        }
      }
      if (!epResp || !(epResp.data || []).length) break;
      epResp.data.forEach(function (item) {
        item = item || {};
        var epNum = String(item.episode);
        eps.push({
          ep: epNum,
          title: "",
          by: "",
          createdAt: apRelativeDate(item.created_at || ""),
          url: BASE_URL + "/play/" + session + "/" + (item.session || ""),
          epId: "/play/" + session + "/" + (item.session || "")
        });
      });
      if ((epResp.current_page || 0) >= (epResp.last_page || 0)) break;
      epPage++;
    }
  }
  eps.reverse();
  data.episodes = eps;
  return data;
}

// apBaseNEncode mirrors baseNEncode (packed-script placeholder decoding).
function apBaseNEncode(num, base) {
  var chars = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
  if (num === 0) return "0";
  if (base > chars.length) base = chars.length;
  var out = "";
  while (num > 0) {
    out = chars[num % base] + out;
    num = Math.floor(num / base);
  }
  return out;
}

function apRegexEscape(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// apKwikM3U8 mirrors getStreamUrlFromKwikM3U8 (pure string unpacking).
function apKwikM3U8(kwikUrl) {
  var body = http.get(kwikUrl, { headers: { "Referer": kwikUrl } });
  if (!body) return "";
  var re = /\}\('((?:[^'\\]|\\.)*)'\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*'([^']+)'/g;
  var m;
  while ((m = re.exec(body)) !== null) {
    var payload = m[1];
    var base = parseInt(m[2], 10);
    var count = parseInt(m[3], 10);
    var words = m[4].split("|");
    while (words.length < count) words.push("");
    var result = payload;
    for (var i = count - 1; i >= 0; i--) {
      if (i < words.length && words[i] !== "") {
        var key = new RegExp("\\b" + apRegexEscape(apBaseNEncode(i, base)) + "\\b", "g");
        result = result.replace(key, words[i]);
      }
    }
    result = result.split("\\'").join("'");
    var m2 = result.match(/'(https?:\/\/[^']*\.m3u8[^']*)'/);
    if (m2) return m2[1];
  }
  return "";
}

function watch(epId, slugParam) {
  epId = String(epId || "");
  // Dispatch 400s on missing epId; invalid ids yield the skeleton.
  // slug is client-echoed (Go: c.QueryParam("slug")).
  var episodeUrl = BASE_URL + epId;
  var data = {
    title: "", slug: String(slugParam || ""), url: episodeUrl, thumbnail: "", source: SOURCE_ID,
    streams: [], subtitles: []
  };
  var body = http.get(episodeUrl);
  if (!body) return data;
  var doc = load(body);
  data.title = doc("h1 a").text() || "";
  var qualityRe = /(.+?)\s+·\s+(\d{3,4}p)/;
  doc("#resolutionMenu button").each(function (i, s) {
    var dubText = (s.find("span").text() || "").toLowerCase();
    var streamType = dubText.indexOf("eng") >= 0 ? "DUB" : "SUB";
    var text = s.text() || "";
    var qm = text.match(qualityRe);
    var source = "Unknown", quality = "";
    if (qm) {
      source = qm[1].trim();
      quality = qm[2];
    }
    var href = s.attr("data-src") || "";
    if (href === "" || href.indexOf("kwik") < 0) return;
    var streamUrl = apKwikM3U8(href);
    if (streamUrl === "") return;
    var exists = false;
    for (var k = 0; k < data.streams.length; k++) {
      if (data.streams[k].url === streamUrl) { exists = true; break; }
    }
    if (exists) return;
    data.streams.push({
      url: proxy.m3u8(streamUrl, { referer: "https://kwik.cx/", origin: "https://kwik.cx" }),
      quality: quality,
      type: "m3u8",
      name: "Animepahe " + source + " [" + streamType + "]"
    });
  });
  data.streams.reverse();
  return data;
}
