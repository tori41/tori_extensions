// HentaiOmg plugin for Tori API (goja host).
// Ported from tori_api/controllers/douj/hentaiomg.go.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Notes: CF sessions auto-inject (UA + cookie + site-root Referer, like
// Go's GetCloudflareSession wiring). Upstream failures yield null (never
// throw). Image URLs ride proxy.image with the default referer
// (BASE_URL + "/"), matching Go's &referer=<base>/ verbatim.

function homCards(body) {
  var out = [];
  if (!body) return null;
  load(body)("div.gridmag-grid-post-inside").each(function (i, el) {
    var a = el.find("h3.gridmag-grid-post-title a");
    var title = (a.text() || "").trim();
    if (title === "") return;
    var href = a.attr("href") || "";
    out.push({
      title: title,
      source: SOURCE_ID,
      img: proxy.image(el.find("img.gridmag-grid-post-thumbnail-img").attr("src") || ""),
      slug: String(href).split(BASE_URL).join(""),
      url: href
    });
  });
  return out;
}

function latest(page, sort, limit) {
  var p = (page === undefined || page === null || String(page) === "") ? "1" : String(page);
  return homCards(http.get(BASE_URL + "/page/" + p + "/"));
}

function search(q, page, sort, limit) {
  var p = (page === undefined || page === null || String(page) === "") ? "1" : String(page);
  return homCards(http.get(BASE_URL + "/page/" + p + "/?s=" + String(q || "")));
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
  load(body)("body").each(function (i, el) {
    data.title = (String(el.find("strong:contains('Title:')").parent().text() || "").split("Title:").join("")).trim();
    data.img = proxy.image(el.find("p > a > img").attr("src") || "");
    data.type = String(el.find("strong:contains('Type:')").parent().text() || "").split("Type: ").join("");
    data.year = String(el.find("strong:contains('Release Date:')").parent().text() || "").split("Release Date: ").join("");
    var artist = String(el.find("strong:contains('Circle/Artist: ')").parent().text() || "").split("Circle/Artist: ").join("");
    data.artists.push({ name: artist, slug: artist });
    data.chapters.push({
      ch: "1", title: data.title, by: "",
      createdAt: data.year, chId: data.slug, url: pageUrl
    });
  });
  return data;
}

function read(id, slug) {
  slug = String(slug || "");
  var targetUrl = BASE_URL + slug;
  var data = {
    title: "", slug: slug, ch: "1", url: targetUrl,
    source: SOURCE_ID, prev: null, next: null, read: []
  };
  var body = http.get(targetUrl);
  if (!body) return null;
  load(body)("html").each(function (i, el) {
    data.title = (String(el.find("strong:contains('Title:')").parent().text() || "").split("Title:").join("")).trim();
    el.find("center a img").each(function (j, s) {
      data.read.push({
        img: proxy.image(s.attr("src") || ""),
        readId: String(j + 1)
      });
    });
  });
  return data;
}
