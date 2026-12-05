// Xvideo plugin for Tori API (goja host).
// Ported from tori_api/controllers/jav/xvideo.go.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Notes: fixed Chrome-115 UA + accept/Host headers sent verbatim on
// every request (the bridge uses net/http too, so transport handling
// matches). Missing player-script markers yield "" (Go would index-panic
// and 500; JS has no error channel). Watch maps the HLS variants through
// the host m3u8 extractor.

var XV_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/115.0.0.0 Safari/537.36";

function xvOpts() {
  return {
    headers: {
      "User-Agent": XV_UA,
      "accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7",
      "accept-language": "en",
      "Host": "www.xvideos.com"
    }
  };
}

function xvCards(body) {
  var out = [];
  if (!body) return out;
  load(body)("div.mozaique div.frame-block").each(function (i, el) {
    var href = el.find("p.title a").attr("href") || "";
    out.push({
      title: el.find("p.title a").text() || "",
      img: el.find("img").attr("data-src") || "",
      slug: href,
      source: SOURCE_ID,
      url: BASE_URL + href
    });
  });
  return out;
}

function latest(page) {
  var p = parseInt(page, 10);
  if (isNaN(p)) p = 0;
  var url = BASE_URL + "/new/" + (p - 1);
  if (p === 1) url = BASE_URL;
  return xvCards(http.get(url, xvOpts()));
}

function search(query, page) {
  var p = parseInt(page, 10);
  if (isNaN(p)) p = 0;
  var q = String(query || "").split(" ").join("+");
  return xvCards(http.get(BASE_URL + "/?k=" + q + "&p=" + (p - 1), xvOpts()));
}

function xvPlayerField(script, marker) {
  var a = String(script || "").split(marker);
  if (a.length < 2) return "";
  return a[1].split("');")[0];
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
  var body = http.get(pageUrl, xvOpts());
  if (!body) return data;
  var doc = load(body);
  data.title = doc("h2.page-title").text() || "";
  data.desc = "Description: \n" + (doc("h2.page-title").text() || "");
  var script = "";
  try { script = doc('script:contains("var html5player")').text() || ""; } catch (e) { script = ""; }
  data.img = xvPlayerField(script, "html5player.setThumbUrl('");
  data.creator = doc('a[class="btn btn-default label profile hover-name is-pornstar"] span.name').first().text() || "";
  doc('a[class="is-keyword btn btn-default"]').each(function (i, s) {
    var t = (s.text() || "").trim();
    data.tags.push({ name: t, slug: t });
  });
  data.episodes.push({ ep: "1", title: "", by: "", createdAt: "", epId: slug, url: pageUrl });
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
  var body = http.get(targetUrl, xvOpts());
  if (!body) return data;
  var doc = load(body);
  data.title = doc("h2.page-title").text() || "";
  var script = "";
  try { script = doc('script:contains("var html5player")').text() || ""; } catch (e) { script = ""; }
  data.thumbnail = xvPlayerField(script, "html5player.setThumbUrl169('");
  var m3u8 = xvPlayerField(script, "html5player.setVideoHLS('");
  if (m3u8 === "") return data;
  var ex = null;
  try { ex = proxy.video("m3u8", m3u8); } catch (e) { ex = null; }
  ((ex && ex.source) || []).forEach(function (v) {
    data.streams.push({
      url: v.url || "", name: "HLS " + (v.quality || ""),
      quality: v.quality || "", type: ""
    });
  });
  return data;
}
