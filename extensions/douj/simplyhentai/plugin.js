// Simply Hentai plugin for Tori API (goja host).
// Ported from tori_api/controllers/douj/simplyhentai.go.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Notes: latest/info/filter/read scrape HTML (colly in Go); search hits the
// v3 JSON API (raw query insert, verbatim). Read page images swap "small"
// for "giant" (verbatim) with 0-based readIds. Go has no filterValues
// endpoint, so this plugin defines no filterValues (filter takes tag via
// params.tag). Search 500s in Go on transport/decode errors — null here.

var SH_API = "https://api-v3.simply-hentai.com/v3";

function shPage(p) {
  return (p === undefined || p === null) ? "" : String(p);
}

function shLatestUrl(p) {
  return BASE_URL + "/2-mangas/page-" + shPage(p);
}

function shFilterUrl(tag, p) {
  return BASE_URL + "/tag/1-" + String(tag || "") + "/page-" + shPage(p) + "?filter[language][0]=English";
}

function shSearchUrl(q, p) {
  return SH_API + "/search/complex?filter[language][0]=English&query=" + String(q || "") + "&page=" + shPage(p);
}

function shDomCards(body) {
  var out = [];
  if (!body) return out;
  load(body)("article.object-container").each(function (i, el) {
    var href = el.find("h3.title a").attr("href") || "";
    out.push({
      title: (el.find("h3.title a").text() || "").trim(),
      source: SOURCE_ID,
      img: proxy.image(el.find("img").attr("data-src") || ""),
      slug: href,
      url: href.indexOf("http") === 0 ? href : BASE_URL + href
    });
  });
  return out;
}

function shSearchCards(text) {
  var out = [];
  var parsed = JSON.parse(text);
  ((parsed && parsed.data) || []).forEach(function (item) {
    var obj = item.object || {};
    var series = obj.series || {};
    var preview = obj.preview || {};
    var sizes = preview.sizes || {};
    var slug = "/" + (series.slug || "") + "/" + (obj.slug || "");
    out.push({
      title: obj.title || "",
      img: proxy.image(sizes.thumb || ""),
      source: SOURCE_ID,
      slug: slug,
      url: BASE_URL + slug
    });
  });
  return out;
}

function latest(page) {
  return shDomCards(http.get(shLatestUrl(page)));
}

function search(query, page) {
  var q = (query === undefined || query === null) ? "" : String(query);
  var body = http.get(shSearchUrl(q, page));
  if (!body) return null;
  try {
    return shSearchCards(body);
  } catch (e) {
    return null; // Go 500s on transport/decode errors
  }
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
    data.title = el.find("h1").text();
    data.img = proxy.image(el.find("div.image-wrapper img").attr("data-src") || "");
    data.type = (el.find("div:contains('Series')").nextFiltered("a").text() || "").trim();
    data.year = ((el.find("div:contains('Views')").nextFiltered("div").text() || "").trim().split("Uploaded").join(""));
    el.find("div:contains('Artists')").nextAll("a").each(function (j, s) {
      data.artists.push({ name: s.text() || "", slug: s.text() || "" });
    });
    el.find("div:contains('Tags')").nextAll("a").each(function (j, s) {
      data.tags.push({ name: s.text() || "", slug: s.text() || "" });
    });
    data.chapters.push({
      ch: "1", title: data.title, by: "", createdAt: data.year,
      chId: data.slug, url: pageUrl
    });
  });
  return data;
}

function filter(q, page, params) {
  var tag = (params && params.tag !== undefined && params.tag !== null) ? String(params.tag) : "";
  return shDomCards(http.get(shFilterUrl(tag, page)));
}

function read(id, slug) {
  void id;
  slug = String(slug || "");
  var pageUrl = BASE_URL + slug + "/all-pages";
  var data = {
    title: "", slug: slug, ch: "1", url: pageUrl,
    source: SOURCE_ID, prev: null, next: null, read: []
  };
  var body = http.get(pageUrl);
  if (!body) return data;
  load(body)("html").each(function (i, el) {
    data.title = (el.find("h1.content-headline a").text() || "").trim();
    el.find("a.d-block div.image-wrapper img").each(function (j, s) {
      var img = (s.attr("data-src") || "").split("small").join("giant");
      data.read.push({ img: proxy.image(img), readId: String(j) });
    });
  });
  return data;
}
