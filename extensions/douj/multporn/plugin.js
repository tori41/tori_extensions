// Multporn plugin for Tori API (goja host).
// Ported from tori_api/controllers/douj/multporn.go.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Notes: Go prefixes card/info/read images with CORS_URL; proxy.cors()
// reproduces the prefix server-side (verbatim).
// /video/ entries are skipped in latest. Read pages regex-harvest
// src="..." out of the no-video-devices noscript block with 0-based
// readIds (verbatim). Upstream failures yield null (never throw).

function mpAbs(href, pageUrl) {
  href = String(href || "").trim();
  if (href === "") return "";
  if (/^https?:\/\//i.test(href)) return href;
  if (href.indexOf("//") === 0) return "https:" + href;
  var m = String(pageUrl || "").match(/^(https?:\/\/[^\/]+)/);
  var origin = m ? m[1] : BASE_URL;
  if (href.charAt(0) === "/") return origin + href;
  return origin + "/" + href;
}

function mpReadImgs(txt) {
  var out = [];
  var re = /src="([^"]+)"/g, m, idx = 0;
  while ((m = re.exec(String(txt || ""))) !== null) {
    out.push({ img: proxy.cors(m[1]), readId: String(idx) });
    idx++;
  }
  return out;
}

function latest(page, sort, limit) {
  var p = (page === undefined || page === null || String(page) === "") ? "1" : String(page);
  var url = BASE_URL + "/new?type=All&language=1&field_user_discription_value=All&sort_by=created&sort_order=DESC&undefined=Apply&page=" + p;
  var body = http.get(url);
  if (!body) return null;
  var out = [];
  load(body)("div.masonry-item").each(function (i, el) {
    var href = el.find("strong.field-content > a").attr("href") || "";
    if (href.indexOf("/video/") >= 0) return;
    out.push({
      title: (el.find("strong.field-content > a").text() || "").trim(),
      source: SOURCE_ID,
      img: proxy.cors(el.find("img").attr("data-cfsrc") || ""),
      slug: href,
      url: mpAbs(el.find("strong.field-content > a").attr("href") || "", url)
    });
  });
  return out;
}

function search(q, page, sort, limit) {
  var p = (page === undefined || page === null || String(page) === "") ? "" : String(page);
  var url = BASE_URL + "/search?search_api_views_fulltext=" + String(q || "") + "&undefined=Search&page=" + p;
  var body = http.get(url);
  if (!body) return null;
  var out = [];
  load(body)("div.masonry-item").each(function (i, el) {
    var href = el.find("a").attr("href") || "";
    if (href.indexOf("/video/") >= 0) return;
    out.push({
      title: (el.find("div.views-field-title").text() || "").trim(),
      source: SOURCE_ID,
      img: proxy.cors(el.find("img").attr("data-cfsrc") || ""),
      slug: href,
      url: mpAbs(href, url)
    });
  });
  return out;
}

function info(slug, page, limit) {
  slug = String(slug || "");
  var pageUrl = BASE_URL + slug;
  var data = {
    title: "", img: "", desc: "", slug: slug, source: SOURCE_ID,
    alternativeTitle: "", year: "", status: "", type: "", url: pageUrl,
    rating: "N/A", artists: [], country: "", tags: [], chapters: [],
    totalChapters: 0, totalPages: 0, currentPage: 0
  };
  var body = http.get(pageUrl);
  if (!body) return null;
  load(body)("html").each(function (i, el) {
    data.title = (el.find("h1#page-title").text() || "").trim();
    data.img = proxy.cors(el.find('meta[property="og:image"]').attr("content") || "");
    data.type = el.find("h3:contains('Section: ')").next().text() || "";
    el.find("h3:contains('Author: ')").nextAll("ul").find("a").each(function (j, s) {
      data.artists.push({ name: s.text() || "", slug: s.text() || "" });
    });
    el.find("h3:contains('Tags: ')").nextAll("ul").find("a").each(function (j, s) {
      data.tags.push({ name: s.text() || "", slug: s.text() || "" });
    });
    data.chapters.push({
      ch: "1", title: data.title, by: "",
      createdAt: "", chId: data.slug, url: pageUrl
    });
  });
  return data;
}

function read(id, slug) {
  slug = String(slug || "");
  var pageUrl = BASE_URL + slug;
  var data = {
    title: "", slug: slug, ch: "1", url: pageUrl,
    source: SOURCE_ID, prev: null, next: null, read: []
  };
  var body = http.get(pageUrl);
  if (!body) return null;
  load(body)("html").each(function (i, el) {
    data.title = (el.find("h1#page-title").text() || "").trim();
    var txt = el.find("noscript:contains('<!-- Image gallery content for non-javascript devices -->')").text() || "";
    data.read = mpReadImgs(txt);
  });
  return data;
}
