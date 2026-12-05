// HentaiCity plugin for Tori API (goja host).
// Ported from tori_api/controllers/hentai/hentaicity.go.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Notes: latest/search URL shapes differ (recent vs search/video);
// info falls back to h1 when the bold title is absent and to a single
// episode when no thumb-img links exist; watch runs the page's <source>
// through the host m3u8 extractor (proxy.video) and reverses streams.

function hcityCard(doc, el) {
  var href = el.find("p a").attr("href") || "";
  var title = (el.find("p a").text() || "").trim();
  if (title === "") return null;
  return {
    title: title,
    source: SOURCE_ID,
    img: el.find("img").attr("src") || "",
    slug: String(href).split(BASE_URL).join(""),
    url: BASE_URL + href
  };
}

function latest(page) {
  var p = (page === undefined || page === null || page === "") ? "" : String(page);
  var body = http.get(BASE_URL + "/videos/straight/all-recent-" + p + ".html");
  var out = [];
  if (!body) return out;
  var doc = load(body);
  doc("div.outer-item div").each(function (i, el) {
    var c = hcityCard(doc, el);
    if (c) out.push(c);
  });
  return out;
}

function search(query, page) {
  var p = (page === undefined || page === null || page === "") ? "" : String(page);
  var q = String(query || "").split(" ").join("+");
  var body = http.get(BASE_URL + "/search/video/" + q + "/" + p + "/");
  var out = [];
  if (!body) return out;
  var doc = load(body);
  doc("div.outer-item-pics div").each(function (i, el) {
    var c = hcityCard(doc, el);
    if (c) out.push(c);
  });
  return out;
}

function info(slug) {
  slug = String(slug || "");
  var pageUrl = BASE_URL + slug;
  var data = {
    title: "", slug: slug, img: "", url: pageUrl, year: "", rating: "N/A",
    type: "", creator: "", source: SOURCE_ID, alternativeTitle: "",
    status: "", desc: "", tags: [], episodes: [],
    totalEpisodes: 0, totalPages: 0, currentPage: 0
  };
  var body = http.get(pageUrl);
  if (!body) return data;
  var doc = load(body);
  data.title = doc('b[style="font-weight: bold"]').text() || "";
  if (data.title === "") data.title = doc("h1").text() || "";
  data.img = doc('meta[property="og:image"]').attr("content") || "";
  data.desc = doc('div[style="margin-bottom: 10px"]').eq(1).text() || "";
  if (data.desc === "") {
    try {
      data.desc = (doc("div.ubox-text").eq(1).text() || "").trim();
    } catch (e) { /* keep */ }
  }
  var rawYear = (doc("div.ubox-addedby").text() || "").split("\n");
  if (rawYear.length > 0) data.year = (rawYear[0] || "").trim();
  if ((doc("div#taglink a").eq(0).attr("href") || "").indexOf("profile/") >= 0) {
    data.creator = (doc("div#taglink a").eq(0).text() || "").trim();
  }
  doc("div#taglink a").each(function (i, el) {
    var href = el.attr("href") || "";
    if (href.indexOf("tags/") >= 0 || href.indexOf("galleries/") >= 0) {
      var t = (el.text() || "").trim();
      data.tags.push({ name: t, slug: t });
    }
  });
  doc("a.thumb-img").each(function (i, el) {
    var href = el.attr("href") || "";
    var epId = String(href).split(BASE_URL).join("");
    if (epId === "") epId = slug;
    data.episodes.push({
      ep: ((el.text() || "").replace(/Episode /g, "")).trim(),
      title: "",
      by: "",
      createdAt: "",
      epId: epId,
      url: href
    });
  });
  if (data.episodes.length === 0) {
    data.episodes.push({ ep: "1", title: "", by: "", createdAt: "", epId: slug, url: pageUrl });
  }
  data.episodes.reverse();
  return data;
}

function watch(epId, slugParam) {
  epId = String(epId || "");
  var targetUrl = BASE_URL + epId;
  var data = {
    title: "", slug: String(slugParam || ""), url: targetUrl, thumbnail: "",
    source: SOURCE_ID, streams: [], subtitles: []
  };
  var body = http.get(targetUrl);
  if (!body) return data;
  var doc = load(body);
  data.title = doc('b[style="font-weight: bold"]').text() || "";
  if (data.title === "") data.title = doc("h1").text() || "";
  data.thumbnail = doc('meta[property="og:image"]').attr("content") || "";
  var sourceUrl = doc("source").eq(0).attr("src") || "";
  if (sourceUrl === "") return data;
  var ex;
  try {
    ex = proxy.video("m3u8", sourceUrl);
  } catch (e) {
    return data;
  }
  ((ex && ex.source) || []).forEach(function (v) {
    data.streams.push({
      url: v.url || "",
      name: "Hentai City - " + (v.quality || ""),
      quality: v.quality || "",
      type: "m3u8"
    });
  });
  data.streams.reverse();
  return data;
}
