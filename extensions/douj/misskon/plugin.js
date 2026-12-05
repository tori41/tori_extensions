// Miss Kon plugin for Tori API (goja host).
// Ported from tori_api/controllers/douj/misskon.go.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Notes: latest/search share the article.item-list loop (search adds
// ?s= with utils.encode, verbatim). Read images use data-src with 0-based
// readIds (verbatim). Chapters carry no dates (Go leaves CreatedAt empty).

function mkPage(p) {
  return (p === undefined || p === null) ? "" : String(p);
}

function mkLatestUrl(p) {
  return BASE_URL + "/page/" + mkPage(p) + "/";
}

function mkSearchUrl(q, p) {
  return BASE_URL + "/page/" + mkPage(p) + "/?s=" + utils.encode(String(q || ""));
}

function mkCards(body) {
  var out = [];
  if (!body) return out;
  load(body)("article.item-list").each(function (i, el) {
    var href = el.find("h2.post-box-title a").attr("href") || "";
    out.push({
      title: (el.find("h2.post-box-title a").text() || "").trim(),
      source: SOURCE_ID,
      img: proxy.image(el.find("img").attr("data-src") || ""),
      slug: String(href).split(BASE_URL).join(""),
      url: href
    });
  });
  return out;
}

function latest(page) {
  return mkCards(http.get(mkLatestUrl(page)));
}

function search(query, page) {
  return mkCards(http.get(mkSearchUrl(query, page)));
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
    data.title = (el.find("h1.post-title span").text() || "").trim();
    data.img = proxy.image(el.find('img[class="aligncenter lazy"]').eq(0).attr("data-src") || "");
    data.desc = "Album title: " + el.find("strong:contains('Album title:')").nextFiltered("strong em").text() + "\n";
    data.desc += "Cosplayer/Team: " + el.find("strong:contains('Cosplayer/Team:')").nextFiltered("strong em").text() + "\n";
    data.desc += "Number of items: " + el.find("strong:contains('Number of items:')").nextFiltered("strong em").text() + "\n";
    data.desc += "File size: " + el.find("strong:contains('File size:')").nextFiltered("strong em").text() + "\n";
    data.desc += "Dimensions: " + el.find("strong:contains('Dimensions:')").nextFiltered("strong em").text() + "\n";
    el.find("p.post-tag a").each(function (j, s) {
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
    data.title = (el.find("h1.post-title span").text() || "").trim();
    el.find('img[class="aligncenter lazy"]').each(function (j, s) {
      data.read.push({ img: proxy.image(s.attr("data-src") || ""), readId: String(j) });
    });
  });
  return data;
}
