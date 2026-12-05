// Toonily plugin for Tori API (goja host).
// Ported from tori_api/controllers/manhwa/toonily.go.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Notes: every request sends Cookie toonily-mature=1 plus static
// Authority/Accept headers (verbatim). Card/info image URLs are embedded
// RAW in image-proxy URLs by Go (no encoding); the bridge encodes + adds
// &source=, so img strings differ in shape but resolve to the same file.
// Read-page images are encoded by Go — proxy.image matches those exactly
// modulo the &source= no-op. Search encodes the page number verbatim.

function toonHeaders(extra) {
  var h = {
    "Authority": "toonily.com",
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/png,image/jpg,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7",
    "Accept-Language": "en-US,en;q=0.9",
    "Cache-Control": "max-age=0",
    "Cookie": "toonily-mature=1"
  };
  if (extra) for (var k in extra) h[k] = extra[k];
  return { headers: h };
}

function latest(page) {
  var p = (page === undefined || page === null || page === "") ? "" : String(page);
  var url = BASE_URL + "/webtoons/page/" + p + "/?m_orderby=latest";
  var body = http.get(url, toonHeaders());
  var out = [];
  if (!body) return out;
  load(body)("div.page-item-detail").each(function (i, el) {
    var href = el.find("div.item-thumb > a").attr("href") || "";
    out.push({
      title: (el.find("h3.h5 > a").text() || "").trim(),
      source: SOURCE_ID,
      img: proxy.image(el.find("div.item-thumb > a > img").attr("src") || "", url),
      slug: String(href).split(BASE_URL).join(""),
      url: href
    });
  });
  return out;
}

function search(query, page) {
  var p = (page === undefined || page === null || page === "") ? "" : String(page);
  var url = BASE_URL + "/search/" + String(query || "") + "/page/" + utils.encode(p) + "/?&adult";
  var body = http.get(url, toonHeaders());
  var out = [];
  if (!body) return out;
  load(body)("div.page-item-detail").each(function (i, el) {
    var href = el.find("div.item-thumb > a").attr("href") || "";
    out.push({
      title: (el.find("h3.h5 > a").text() || "").trim(),
      source: SOURCE_ID,
      img: proxy.image(el.find("div.item-thumb > a > img").attr("src") || "", url),
      slug: String(href).split(BASE_URL).join(""),
      url: href
    });
  });
  return out;
}

function info(slug) {
  slug = String(slug || "");
  var pageUrl = BASE_URL + slug;
  var data = {
    title: "", img: "", desc: "", slug: slug, source: SOURCE_ID,
    alternativeTitle: "", year: "", status: "", type: "", url: pageUrl,
    rating: "N/A", artists: [], country: "", tags: [], chapters: [],
    totalChapters: 0, totalPages: 0, currentPage: 0
  };
  var body = http.get(pageUrl, toonHeaders());
  if (!body) return data;
  load(body)("body").each(function (i, el) {
    data.title = el.find("div.post-title > h1").text() || "";
    data.img = proxy.image(el.find("div.summary_image a img").attr("src") || "", pageUrl);
    try { data.desc = (el.find("div.summary__content  > p").eq(-1).text() || "").trim(); } catch (e) { data.desc = ""; }
    data.status = (el.find("h5:contains('Status')").parent().next().text() || "").trim();
    data.alternativeTitle = (el.find("h5:contains('Alt Name(s)')").parent().next().text() || "").trim();
    el.find("div.author-content > a").each(function (j, s) {
      data.artists.push({ name: s.text() || "", slug: s.text() || "" });
    });
    el.find("div.artist-content > a").each(function (j, s) {
      data.artists.push({ name: s.text() || "", slug: s.text() || "" });
    });
    el.find("div.genres-content a").each(function (j, s) {
      data.tags.push({ name: s.text() || "", slug: s.text() || "" });
    });
    el.find("ul.version-chap > li").each(function (j, s) {
      var href = s.find("a").attr("href") || "";
      data.chapters.push({
        ch: ((s.find("a").text() || "").replace(/Chapter /g, "")).trim(),
        title: "", by: "",
        createdAt: (s.find("span.chapter-release-date").text() || "").trim(),
        chId: String(href).split(BASE_URL).join(""),
        url: href
      });
    });
  });
  return data;
}

function read(id, slug) {
  var targetUrl = BASE_URL + String(id || "");
  var data = {
    title: "", slug: String(slug || ""), ch: "", url: targetUrl,
    source: SOURCE_ID, prev: null, next: null, read: []
  };
  var body = http.get(targetUrl, toonHeaders());
  if (!body) return data;
  load(body)("body").each(function (i, el) {
    data.title = (el.find("ol.breadcrumb > li").eq(1).text() || "").trim();
    data.ch = ((el.find("ol.breadcrumb > li").eq(2).text() || "").replace(/Chapter /g, "")).trim();
    var prev = el.find("a.prev_page").attr("href") || "";
    var next = el.find("a.next_page").attr("href") || "";
    if (prev !== "") data.prev = { ch: "", title: "", by: "", createdAt: "", chId: String(prev).split(BASE_URL).join(""), url: "" };
    if (next !== "") data.next = { ch: "", title: "", by: "", createdAt: "", chId: String(next).split(BASE_URL).join(""), url: "" };
    el.find("div.reading-content > div.page-break > img").each(function (j, s) {
      data.read.push({
        img: proxy.image((s.attr("src") || "").trim(), targetUrl),
        readId: s.attr("id") || ""
      });
    });
  });
  return data;
}
