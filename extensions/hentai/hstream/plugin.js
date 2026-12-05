// Hstream plugin for Tori API (goja host).
// Ported from tori_api/controllers/hentai/hstream.go.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Notes: images are raw (absolute or BASE_URL-joined, no image proxy).
// Watch is two-step: the episode page's input#e_id plus the XSRF-TOKEN
// cookie feed POST /player/api (JSON, X-XSRF-TOKEN header; the host
// keeps no cookie jar so Set-Cookie is forwarded manually). Legacy
// DASH manifests vs legacy mp4/webm files mirror Go exactly.

function hsAbs(u) {
  u = String(u || "");
  if (u === "") return "";
  if (u.indexOf("http") === 0) return u;
  if (u.charAt(0) === "/") return BASE_URL + u;
  return u;
}

function hsCards(body) {
  var out = [];
  if (!body) return out;
  var doc = load(body);
  doc("div.items-center div.w-full > a").each(function (i, el) {
    var href = el.attr("href") || "";
    out.push({
      title: el.find("img").attr("alt") || "",
      source: SOURCE_ID,
      img: hsAbs(el.find("img").attr("src") || ""),
      slug: String(href).split(BASE_URL).join(""),
      url: href
    });
  });
  return out;
}

function latest(page) {
  var p = (page === undefined || page === null || page === "") ? "" : String(page);
  var body = http.get(BASE_URL + "/search?order=recently-uploaded&view=poster&page=" + p);
  return hsCards(body);
}

function search(query, page) {
  var p = (page === undefined || page === null || page === "") ? "" : String(page);
  var q = String(query || "").split(" ").join("+");
  var body = http.get(BASE_URL + "/search?search=" + q + "&page=" + p);
  return hsCards(body);
}

function info(slug) {
  slug = String(slug || "");
  var targetUrl = BASE_URL + slug;
  var data = {
    title: "", slug: slug, img: "", url: targetUrl, year: "", rating: "N/A",
    type: "", creator: "", source: SOURCE_ID, alternativeTitle: "",
    status: "", desc: "", tags: [], episodes: [],
    totalEpisodes: 0, totalPages: 0, currentPage: 0
  };
  var body = http.get(targetUrl);
  if (!body) return data;
  var doc = load(body);
  data.title = doc("p:contains('More from') a").text() || "";
  data.img = hsAbs(doc('div[class="hidden shrink-0 md:block"] img').attr("src") || "");
  try {
    data.desc = (doc("h2:contains('Description')").next().text() || "").trim();
  } catch (e) { data.desc = ""; }
  data.year = (doc('i[class="fa-solid fa-upload text-xs"]').parent().text() || "").trim();
  doc("h2:contains('Genres')").next().find("a").each(function (i, el) {
    var t = (el.text() || "").trim();
    data.tags.push({ name: t, slug: t });
  });
  var parts = slug.split("/");
  var last = parts[parts.length - 1] || "";
  var epNum = "1";
  if (last.indexOf("-") >= 0) epNum = last.substring(last.lastIndexOf("-") + 1);
  data.episodes.push({
    ep: epNum, title: "", by: "", createdAt: data.year, epId: slug, url: ""
  });
  return data;
}

function hsCookies(setCookie) {
  var out = [];
  String(setCookie || "").split("\n").forEach(function (line) {
    var pair = String(line).split(";")[0].trim();
    if (pair !== "") out.push(pair);
  });
  return out.join("; ");
}

function watch(epId, slugParam) {
  var targetUrl = BASE_URL + String(slugParam || "");
  var data = {
    title: "", slug: String(slugParam || ""), url: targetUrl, thumbnail: "",
    source: SOURCE_ID, streams: [], subtitles: []
  };
  var res = http.fetch(targetUrl);
  if (!res || !res.body) return data;
  var doc = load(res.body);
  data.title = doc("h1 a").first().text() || "";
  data.thumbnail = hsAbs(doc("div.float-left > img.object-cover").attr("src") || "");
  var episodeId = doc("input#e_id").attr("value") || "";
  var cookie = hsCookies(res.headers && res.headers["set-cookie"]);
  var xsrf = "";
  cookie.split("; ").forEach(function (pair) {
    if (pair.indexOf("XSRF-TOKEN=") === 0) {
      try {
        xsrf = decodeURIComponent(pair.substring("XSRF-TOKEN=".length));
      } catch (e) {
        xsrf = pair.substring("XSRF-TOKEN=".length);
      }
    }
  });
  if (episodeId === "" || xsrf === "") return data;
  var headers = {
    "Content-Type": "application/json",
    "Referer": targetUrl,
    "Origin": BASE_URL,
    "X-Requested-With": "XMLHttpRequest",
    "X-XSRF-TOKEN": xsrf
  };
  if (cookie) headers["Cookie"] = cookie;
  var api = http.fetch(BASE_URL + "/player/api", {
    method: "POST",
    body: JSON.stringify({ episode_id: episodeId }),
    headers: headers
  });
  if (!api || !api.body) return data;
  var parsed;
  try {
    parsed = JSON.parse(api.body);
  } catch (e) {
    return data;
  }
  if (!parsed || !(parsed.stream_domains || []).length) return data;
  var urlBase = parsed.stream_domains[0] + "/" + (parsed.stream_url || "");
  data.subtitles.push({ name: "English", url: urlBase + "/eng.ass", lang: "English" });
  var resolutions = ["720", "1080"];
  if (parsed.resolution === "4k" || !parsed.resolution) resolutions.push("2160");
  var legacy = (parsed.legacy || 0) !== 0;
  resolutions.forEach(function (r) {
    var path;
    if (legacy) {
      path = (r === "720") ? "/x264.720p.mp4" : ("/av1." + r + ".webm");
    } else {
      path = "/" + r + "/manifest.mpd";
    }
    var full = urlBase + path;
    data.streams.push({
      url: full,
      name: "Hstream " + r + "p",
      quality: r + "p",
      type: full.slice(-4) === ".mpd" ? "dash" : "mp4"
    });
  });
  data.streams.reverse();
  return data;
}
