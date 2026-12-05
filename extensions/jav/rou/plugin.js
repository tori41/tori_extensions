// RouVideo plugin for Tori API (goja host).
// Ported from tori_api/controllers/jav/rou.go.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Notes: latest/search are __NEXT_DATA__ JSON islands (verbatim lowercase
// accept headers; the bogus "Host: https://rou.video" header is sent
// verbatim like Go — the bridge uses net/http too, so whatever the
// transport does with it matches). Watch decrypts ev.d with the
// byte-subtraction cipher in pure JS (key truncates float64 like Go's
// int() conversion) and wraps videoUrl in m3u8-proxy.

var ROU_B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function rouB64Bytes(s) {
  s = String(s || "").replace(/[^A-Za-z0-9+\/=]/g, "");
  while (s.length % 4 !== 0) s += "=";
  var out = [];
  for (var i = 0; i < s.length; i += 4) {
    var c0 = ROU_B64.indexOf(s.charAt(i)), c1 = ROU_B64.indexOf(s.charAt(i + 1));
    var c2 = ROU_B64.indexOf(s.charAt(i + 2)), c3 = ROU_B64.indexOf(s.charAt(i + 3));
    if (c0 < 0 || c1 < 0) break;
    var n = (c0 << 18) | (c1 << 12) | ((c2 < 0 ? 0 : c2) << 6) | (c3 < 0 ? 0 : c3);
    out.push((n >> 16) & 255);
    if (c2 >= 0 && s.charAt(i + 2) !== "=") out.push((n >> 8) & 255);
    if (c3 >= 0 && s.charAt(i + 3) !== "=") out.push(n & 255);
  }
  return out;
}

function rouHeaders() {
  return {
    headers: {
      "accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7",
      "accept-language": "en",
      "Host": "https://rou.video"
    }
  };
}

function rouCards(body) {
  var out = [];
  if (!body) return out;
  var m = body.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) return out;
  var parsed;
  try {
    parsed = JSON.parse(m[1]);
  } catch (e) {
    return out;
  }
  var videos = (((parsed.props || {}).pageProps || {}).videos) || [];
  videos.forEach(function (item) {
    out.push({
      title: item.name || "",
      img: item.coverImageUrl || "",
      slug: "/v/" + (item.id || ""),
      source: SOURCE_ID,
      url: BASE_URL + "/v/" + (item.id || "")
    });
  });
  return out;
}

function latest(page) {
  var p = (page === undefined || page === null || page === "") ? "" : String(page);
  return rouCards(http.get(BASE_URL + "/v?order=createdAt&page=" + p, rouHeaders()));
}

function search(query, page) {
  var p = (page === undefined || page === null || page === "") ? "" : String(page);
  return rouCards(http.get(BASE_URL + "/search?q=" + utils.encode(String(query || "")) + "&t=&sort=&page=" + p, rouHeaders()));
}

function info(slug) {
  slug = String(slug || "");
  var pageUrl = BASE_URL + slug;
  var data = {
    title: "", slug: slug, img: "", url: pageUrl, year: "", rating: "N/A",
    type: "", creator: "N/A", source: SOURCE_ID, alternativeTitle: "",
    status: "", desc: "", tags: [], episodes: [],
    totalEpisodes: 0, totalPages: 0, currentPage: 0
  };
  var body = http.get(pageUrl);
  if (!body) return data;
  var doc = load(body);
  data.title = (doc("h1").text() || "").trim();
  data.img = doc("video").attr("poster") || "";
  data.desc = (doc("h1").text() || "").trim();
  doc('div[class="flex flex-wrap gap-1.5"] a span').each(function (i, s) {
    var t = (s.text() || "").trim();
    data.tags.push({ name: t, slug: t });
  });
  data.episodes.push({
    ep: "1", title: "", by: "", createdAt: data.year,
    epId: slug, url: pageUrl
  });
  return data;
}

function watch(epId, slugParam) {
  var slug = String(slugParam || "");
  if (slug === "") slug = String(epId || "");
  var targetUrl = BASE_URL + slug;
  var data = {
    title: "", slug: slug, url: targetUrl, thumbnail: "",
    source: SOURCE_ID, streams: [], subtitles: []
  };
  var body = http.get(targetUrl);
  if (!body) return data;
  var m = body.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) return data;
  var parsed;
  try {
    parsed = JSON.parse(m[1]);
  } catch (e) {
    return data;
  }
  var pp = (parsed.props || {}).pageProps || {};
  data.thumbnail = ((pp.video || {}).coverImageUrl) || "";
  data.title = ((pp.video || {}).name) || "";
  var ev = pp.ev || {};
  var enc = ev.d || "";
  var key = Math.trunc(Number(ev.k) || 0);
  if (enc === "" || key === 0) return data;
  var decoded = rouB64Bytes(enc);
  if (decoded.length === 0) return data;
  var chars = [];
  for (var i = 0; i < decoded.length; i++) {
    // Go byte(int(b)-key) wraps mod 256 (single +256 only fixes key<256).
    chars.push(String.fromCharCode((((decoded[i] - key) % 256) + 256) % 256));
  }
  var result;
  try {
    result = JSON.parse(chars.join(""));
  } catch (e) {
    return data;
  }
  if (!result || !result.videoUrl) return data;
  data.streams.push({
    url: proxy.m3u8(result.videoUrl, BASE_URL + "/"),
    name: data.title,
    quality: "Default",
    type: ""
  });
  return data;
}
