// HentaiCity plugin for Tori API (goja host).
// Ported from tori_api/controllers/douj/hentaicity.go.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Notes: BASE_URL is the Go const https://www.hentaicity.com (sources.go lists
// https://hentaicity.com without www). Card images are raw (unproxied)
// verbatim. Read uses ?id= (chId): thumb-ratio-pics anchors first (readId is
// the anchor id), thumb-list images as fallback. Filter is tag-based
// (/tags/gallery/<tags>/<page>/). Episode chapters are reversed verbatim.

function hcLatestUrl(page) {
  var p = (page === undefined || page === null) ? "" : String(page);
  return BASE_URL + "/galleries/straight/all-recent-" + p + ".html";
}

function hcSearchUrl(q, page) {
  var p = (page === undefined || page === null) ? "" : String(page);
  return BASE_URL + "/search/gallery/" + String(q || "").split(" ").join("+") + "/" + p + "/";
}

function hcFilterUrl(tags, page) {
  var p = (page === undefined || page === null) ? "" : String(page);
  return BASE_URL + "/tags/gallery/" + String(tags || "") + "/" + p + "/";
}

function hcCards(body) {
  var out = [];
  load(body)("div.outer-item-pics div").each(function (i, el) {
    var title = (el.find("p a").text() || "").trim();
    if (title === "") return;
    var href = el.find("p a").attr("href") || "";
    out.push({
      title: title,
      source: SOURCE_ID,
      img: el.find("img").attr("src") || "",
      slug: String(href).split(BASE_URL).join(""),
      url: href.indexOf("http") === 0 ? href : BASE_URL + href
    });
  });
  return out;
}

function latest(page, sort, limit) {
  var body = http.get(hcLatestUrl(page));
  if (!body) return null;
  return hcCards(body);
}

function search(q, page, sort, limit) {
  var body = http.get(hcSearchUrl(q, page));
  if (!body) return null;
  return hcCards(body);
}

function info(slug, page, limit) {
  slug = String(slug || "");
  var pageUrl = BASE_URL + slug;
  var body = http.get(pageUrl);
  if (!body) return null;
  var data = {
    title: "", img: "", desc: "", slug: slug, source: SOURCE_ID,
    alternativeTitle: "", year: "", status: "", type: "", url: pageUrl,
    rating: "N/A", artists: [], country: "", tags: [], chapters: [],
    totalChapters: 0, totalPages: 0, currentPage: 0
  };
  load(body)("body").each(function (i, el) {
    data.title = el.find("h1").text() || "";
    data.img = el.find("div.thumb-ratio-pics a img").eq(0).attr("src") || "";
    if (data.img === "") data.img = el.find("div.thumb-list img").eq(0).attr("src") || "";
    data.desc = "\nAlternative Name:\n" + data.title;
    var rawYear = (el.find("div.ubox-addedby").text() || "").trim();
    var yearParts = rawYear.split("\n");
    if (yearParts.length > 0) data.year = (yearParts[0] || "").trim();
    el.find("div#taglink a").each(function (j, s) {
      if ((s.attr("href") || "").indexOf("profile/") >= 0) {
        data.artists.push({ name: (s.text() || "").trim(), slug: (s.text() || "").trim() });
      }
    });
    el.find("div#taglink a").each(function (j, s) {
      var href = s.attr("href") || "";
      if (href.indexOf("tags/") >= 0 || href.indexOf("galleries/") >= 0) {
        data.tags.push({ name: (s.text() || "").trim(), slug: (s.text() || "").trim() });
      }
    });
    el.find("div.ubox-text-in div a").each(function (j, s) {
      var ch = (s.text() || "").trim();
      if (ch.indexOf("Episode") >= 0) {
        data.chapters.push({
          ch: ch.split("Episode ").join(""),
          title: "",
          by: "",
          createdAt: data.year,
          chId: (s.attr("href") || "").split(BASE_URL).join(""),
          url: pageUrl
        });
      }
    });
    if (data.chapters.length === 0) {
      data.chapters.push({
        ch: "1", title: "", by: "", createdAt: data.year,
        chId: slug, url: pageUrl
      });
    }
    data.chapters.reverse();
  });
  return data;
}

function read(id, slug) {
  var chId = (id === undefined || id === null) ? "" : String(id);
  var url = BASE_URL + chId;
  var body = http.get(url);
  if (!body) return null;
  var data = {
    title: "", slug: String(slug || ""), ch: "1", source: SOURCE_ID,
    url: url, prev: null, next: null, read: []
  };
  load(body)("html").each(function (i, el) {
    data.title = el.find("h1").text() || "";
    el.find("div.thumb-ratio-pics a").each(function (j, s) {
      data.read.push({
        img: s.attr("href") || "",
        readId: s.attr("id") || ""
      });
    });
    if (data.read.length === 0) {
      el.find("div.thumb-list img").each(function (j, s) {
        data.read.push({
          img: s.attr("src") || "",
          readId: String(j + 1)
        });
      });
    }
  });
  return data;
}

function filterValues() {
  return [{"name":"Tags","key":"tags","placeholder":"milf,vanilla","type":"input"}];
}

function filter(q, page, params) {
  params = params || {};
  var tags = (params.tags !== undefined && params.tags !== null && String(params.tags) !== "") ? String(params.tags) : String(q || "");
  var body = http.get(hcFilterUrl(tags, page));
  if (!body) return null;
  return hcCards(body);
}
