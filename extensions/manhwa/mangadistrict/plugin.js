// MangaDistrict plugin for Tori API (goja host).
// Ported from tori_api/controllers/manhwa/mangadistrict.go.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Notes: raw image URLs (no image proxy, verbatim). Eq(-1) is ported
// verbatim — goquery resolves it to empty on both sides, so desc/ch
// fall back the same way. Read pages carry the image id in ReadId
// (not a counter, verbatim).

function mdImg(el, sel) {
  var img = (el.find(sel).attr("src") || "").trim();
  if (img === "" || img.indexOf("https") < 0) img = (el.find(sel).attr("data-cfsrc") || "").trim();
  if (img.indexOf("https") < 0) img = (el.find(sel).attr("data-mature-static") || "").trim();
  return img;
}

function latest(page) {
  var p = (page === undefined || page === null || page === "") ? "" : String(page);
  var body = http.get(BASE_URL + "/page/" + p);
  var out = [];
  if (!body) return out;
  load(body)("div.page-item-detail").each(function (i, el) {
    var href = el.find("h3.h5 > a").attr("href") || "";
    out.push({
      title: (el.find("h3.h5").text() || "").trim(),
      source: SOURCE_ID,
      img: mdImg(el, "div.page-item-detail div.c-image-hover a img"),
      slug: String(href).split(BASE_URL).join(""),
      url: href
    });
  });
  return out;
}

function search(query, page) {
  var p = (page === undefined || page === null || page === "") ? "" : String(page);
  var body = http.get(BASE_URL + "/page/" + p + "/?s=" + utils.encode(String(query || "")) + "&post_type=wp-manga");
  var out = [];
  if (!body) return out;
  load(body)("div.c-tabs-item__content").each(function (i, el) {
    var href = el.find("h3.h4 > a").attr("href") || "";
    out.push({
      title: (el.find("h3.h4").text() || "").trim(),
      source: SOURCE_ID,
      img: mdImg(el, "div.tab-thumb  > a > img"),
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
  var body = http.get(pageUrl);
  if (!body) return data;
  load(body)("body").each(function (i, el) {
    data.title = (el.find("div.post-title > h1").text() || "").trim();
    var sumImg = el.find("div.summary_image a img");
    data.img = (sumImg.attr("data-cfsrc") || "").trim();
    if (data.img === "") data.img = (sumImg.attr("src") || "").trim();
    if (data.img.indexOf("https") < 0) data.img = (sumImg.attr("data-mature-static") || "").trim();
    try { data.desc = (el.find("div.summary__content  > p").eq(-1).text() || "").trim(); } catch (e) { data.desc = ""; }
    data.status = (el.find("h5:contains(' Status ')").parent().next().text() || "").trim();
    data.type = (el.find("h5:contains(' Type ')").parent().next().text() || "").trim();
    data.year = (el.find("h5:contains(' Release ')").parent().next().text() || "").trim();
    data.alternativeTitle = el.find("h5:contains(' Alternative ')").parent().next().text() || "";
    el.find("div.author-content > a").each(function (j, s) {
      data.artists.push({ name: s.text() || "", slug: s.text() || "" });
    });
    el.find("div.artist-content > a").each(function (j, s) {
      data.artists.push({ name: s.text() || "", slug: s.text() || "" });
    });
    el.find("div.genres-content > a").each(function (j, s) {
      data.tags.push({ name: s.text() || "", slug: s.text() || "" });
    });
    el.find("li.wp-manga-chapter").each(function (j, s) {
      var href = s.find("a").attr("href") || "";
      data.chapters.push({
        ch: (s.find("a").text() || "").replace(/Chapter /g, ""),
        title: "", by: "",
        createdAt: (s.find(".chapter-release-date").text() || "").trim(),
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
  var body = http.get(targetUrl);
  if (!body) return data;
  load(body)("body").each(function (i, el) {
    data.title = (el.find("ol.breadcrumb > li").eq(2).text() || "").trim();
    var rawCh = "";
    try { rawCh = el.find("ol.breadcrumb > li").eq(-1).text() || ""; } catch (e) { rawCh = ""; }
    data.ch = (rawCh.replace(/Chapter /g, "")).trim();
    var prev = el.find("a.prev_page").attr("href") || "";
    var next = el.find("a.next_page").attr("href") || "";
    if (prev !== "") data.prev = { ch: "", title: "", by: "", createdAt: "", chId: String(prev).split(BASE_URL).join(""), url: "" };
    if (next !== "") data.next = { ch: "", title: "", by: "", createdAt: "", chId: String(next).split(BASE_URL).join(""), url: "" };
    el.find("div.page-break img").each(function (j, s) {
      data.read.push({ img: s.attr("src") || "", readId: s.attr("id") || "" });
    });
  });
  return data;
}
