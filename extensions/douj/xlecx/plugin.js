// Xlecx plugin for Tori API (goja host).
// Ported from tori_api/controllers/douj/xlecx.go.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Notes: latest/search/filter share the div#dle-content card loop, kept
// only when the label mentions img/pages (verbatim). Read runs two loops
// (gallery imgs raw, highslide imgs BASE_URL-prefixed) with independent
// 1-based readIds (verbatim). Filter appends sort/tags/exclude_tags/artist
// segments in Go order; spaces become "+" (verbatim).

function xlecxPage(p) {
  return (p === undefined || p === null) ? "" : String(p);
}

function xlecxPlus(s) {
  return String(s || "").split(" ").join("+");
}

function xlecxCards(body) {
  var out = [];
  if (!body) return out;
  load(body)("div#dle-content > a").each(function (i, el) {
    var cat = el.find("div.thumb__label--time").text() || "";
    if (cat.indexOf("img") >= 0 || cat.indexOf("pages") >= 0) {
      var href = el.attr("href") || "";
      out.push({
        title: (el.find("h3.thumb__title").text() || "").trim(),
        source: SOURCE_ID,
        img: proxy.image(BASE_URL + (el.find("div.thumb__img img").attr("src") || "")),
        slug: String(href).split(BASE_URL).join(""),
        url: href
      });
    }
  });
  return out;
}

function xlecxFilterUrl(p, params) {
  var url = BASE_URL + "/f/order=desc/page/" + xlecxPage(p) + "/";
  var sort = (params && params.sort !== undefined && params.sort !== null) ? String(params.sort) : "";
  var tags = (params && params.tags !== undefined && params.tags !== null) ? String(params.tags) : "";
  var excludeTags = (params && params.exclude_tags !== undefined && params.exclude_tags !== null) ? String(params.exclude_tags) : "";
  var artist = (params && params.artist !== undefined && params.artist !== null) ? String(params.artist) : "";
  if (sort !== "") url += "sort=" + sort + "/";
  if (tags !== "") url += "n.m.tags=" + xlecxPlus(tags) + "/";
  if (excludeTags !== "") url += "!n.m.tags=" + xlecxPlus(excludeTags) + "/";
  if (artist !== "") url += "artist=" + xlecxPlus(artist) + "/";
  return url;
}

var XLECX_FILTER_VALUES = [
  {
    name: "Sort",
    key: "sort",
    placeholder: "Select Sort",
    type: "select",
    values: [
      { name: "Date", slug: "date" },
      { name: "Title", slug: "comment" },
      { name: "Comments", slug: "comments" },
      { name: "Views", slug: "views" },
      { name: "Rating", slug: "rating" }
    ]
  },
  { name: "Tags", key: "tags", placeholder: "milf,vanilla", type: "input" },
  { name: "Exclude Tags", key: "exclude_tags", placeholder: "yaoi,scat", type: "input" },
  { name: "Artist", key: "artist", placeholder: "gonza", type: "input" }
];

function latest(page) {
  return xlecxCards(http.get(BASE_URL + "/page/" + xlecxPage(page) + "/"));
}

function search(query, page) {
  var q = (query === undefined || query === null) ? "" : String(query).split(" ").join("+");
  var url = BASE_URL + "/index.php?do=search&subaction=search&search_start=" + xlecxPage(page) + "&full_search=0&story=" + q;
  return xlecxCards(http.get(url));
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
    var img = el.find("div.imagegall23  img").eq(0).attr("src") || "";
    if (img === "") img = BASE_URL + (el.find("a.highslide  img").eq(0).attr("data-src") || "");
    data.img = proxy.image(img);
    data.year = el.find("div.page__meta-item--date").text();
    data.desc = "\nAlternative Name:\n" + data.title;
    el.find("div:contains('Artist:')").nextAll("a").each(function (j, s) {
      var name = (s.text() || "").trim();
      data.artists.push({ name: name, slug: name });
    });
    el.find("div.tags-list a").each(function (j, s) {
      var tname = (s.text() || "").trim();
      data.tags.push({ name: tname, slug: tname });
    });
    data.chapters.push({
      ch: "1", title: "", by: el.find("div.page__meta-item--author span").text(),
      createdAt: data.year, chId: data.slug, url: pageUrl
    });
  });
  return data;
}

function filter(q, page, params) {
  void q;
  return xlecxCards(http.get(xlecxFilterUrl(page, params)));
}

function filterValues() {
  return XLECX_FILTER_VALUES;
}

function read(id, slug) {
  void id;
  slug = String(slug || "");
  var pageUrl = BASE_URL + slug;
  var data = {
    title: "", slug: slug, ch: "1", url: pageUrl,
    source: SOURCE_ID, prev: null, next: null, read: []
  };
  var body = http.get(pageUrl);
  if (!body) return data;
  load(body)("html").each(function (i, el) {
    data.title = el.find("h1").text();
    el.find("div.imagegall23  img").each(function (j, s) {
      var img = s.attr("data-src") || "";
      if (img === "") img = s.attr("src") || "";
      data.read.push({ img: proxy.image(img), readId: String(j + 1) });
    });
    el.find("a.highslide  img").each(function (j, s) {
      var himg = s.attr("data-src") || "";
      if (himg === "") himg = s.attr("src") || "";
      data.read.push({ img: proxy.image(BASE_URL + himg), readId: String(j + 1) });
    });
  });
  return data;
}
