// Hentai Cosplay plugin for Tori API (goja host).
// Ported from tori_api/controllers/douj/hentaicosplay.go.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Notes: latest/search share the ul#entry_list card loop under different
// containers (verbatim). Titles strip the " - Hentai Cosplay" suffix
// (verbatim). Year is the posted-on text; chapters carry no dates (Go
// leaves CreatedAt empty). Read ids are 0-based (verbatim).

function hcPage(p) {
  return (p === undefined || p === null) ? "" : String(p);
}

function hcLatestUrl(p) {
  return BASE_URL + "/search/page/" + hcPage(p) + "/";
}

function hcSearchUrl(q, p) {
  var query = (q === undefined || q === null) ? "" : String(q).split(" ").join("+");
  return BASE_URL + "/search/keyword/" + query + "/page/" + hcPage(p) + "/";
}

function hcStripTitle(t) {
  return String(t || "").split(" - Hentai Cosplay").join("");
}

function hcPush(out, s) {
  var href = s.attr("href") || "";
  out.push({
    title: (s.find("span").last().text() || "").trim(),
    source: SOURCE_ID,
    img: proxy.image(s.find("img").attr("src") || ""),
    slug: href,
    url: BASE_URL + href
  });
}

function latest(page) {
  var out = [];
  var body = http.get(hcLatestUrl(page));
  if (!body) return out;
  load(body)("body").each(function (i, el) {
    el.find("h3:contains('New Cosplay List')").nextFiltered("ul#entry_list").find("li a").each(function (j, s) {
      hcPush(out, s);
    });
  });
  return out;
}

function search(query, page) {
  var out = [];
  var body = http.get(hcSearchUrl(query, page));
  if (!body) return out;
  load(body)("body").each(function (i, el) {
    el.find("span:contains('search results')").parent().nextAll("ul#entry_list").find("li a").each(function (j, s) {
      hcPush(out, s);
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
  load(body)("html").each(function (i, el) {
    data.title = hcStripTitle(el.find("title").text());
    data.img = proxy.image(el.find("a[data-modal-gallery-image-item] img").eq(0).attr("src") || "");
    data.year = (el.find("span.posted-on a time").eq(0).text() || "").trim();
    data.desc = data.title;
    el.find("p#detail_tag span a").each(function (j, s) {
      data.tags.push({ name: s.text() || "", slug: s.text() || "" });
    });
    data.chapters.push({
      ch: "1", title: "", by: "", createdAt: "",
      chId: data.slug, url: pageUrl
    });
  });
  return data;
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
    data.title = hcStripTitle(el.find("title").text());
    el.find("a[data-modal-gallery-image-item] img").each(function (j, s) {
      data.read.push({ img: proxy.image(s.attr("src") || ""), readId: String(j) });
    });
  });
  return data;
}
