// Hentai2Read plugin for Tori API (goja host).
// Ported from tori_api/controllers/douj/hentai2read.go.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Notes: BASE_URL is the Go const (https://hentai2read.com); sources.go
// leaves this source's URL empty. Read uses the `id` param for the page URL
// and `slug` for data.slug. The reader payload is the second <script> tag's
// `var gData = {...};` (backslashes stripped, single quotes flipped to
// double quotes before JSON.parse); unparsable payloads return whatever was
// collected, never throw. Read images ride proxy.cors (verbatim Go
// CORS_URL prefix); readId is 0-based, verbatim. Search interpolates
// the raw query without encoding, verbatim. There is no filterValues route
// in Go, so no filterValues() here.

var H2R_STATIC = "https://static.hentai.direct/hentai";

function h2rCards(body) {
  var out = [];
  if (!body) return out;
  var doc = load(body);
  doc("div.book-grid-item-container > div.book-grid-item").each(function (i, el) {
    var href = el.find("a").attr("href") || "";
    out.push({
      title: (el.find("span.title-text").text() || "").trim(),
      img: el.find("picture > img").attr("src") || "",
      slug: String(href).split(BASE_URL).join(""),
      source: SOURCE_ID,
      url: href
    });
  });
  return out;
}

function h2rParseGdata(scriptText) {
  var m = String(scriptText || "").match(/var gData = (\{[\s\S]*?\});/);
  if (!m) return null;
  var js = m[1].split("\\").join("").split("'").join('"');
  try {
    return JSON.parse(js);
  } catch (e) {
    return null;
  }
}

function latest(page, sort, limit) {
  var p = (page === undefined || page === null) ? "" : String(page);
  return h2rCards(http.get(BASE_URL + "/hentai-list/all/any/all/early-added/" + p));
}

function search(q, page, sort, limit) {
  var p = (page === undefined || page === null) ? "" : String(page);
  return h2rCards(http.get(BASE_URL + "/hentai-list/search/" + String(q === undefined || q === null ? "" : q) + "/all/name-az/" + p + "/"));
}

function info(slug, page, limit) {
  slug = String(slug === undefined || slug === null ? "" : slug);
  var pageUrl = BASE_URL + slug;
  var data = {
    title: "", img: "", desc: "", slug: slug, source: SOURCE_ID,
    alternativeTitle: "", year: "", status: "", type: "", url: pageUrl,
    rating: "N/A", artists: [], country: "", tags: [], chapters: [],
    totalChapters: 0, totalPages: 0, currentPage: 0
  };
  var body = http.get(pageUrl);
  if (!body) return data;
  var doc = load(body);
  doc("body").each(function (i, el) {
    data.title = (el.find("h3.block-title a").eq(0).text() || "").trim();
    data.img = el.find("div.img-container > a > picture > img").attr("src") || "";
    data.desc = el.find("b:contains('Storyline')").next().text() || "";
    data.status = (el.find("b:contains('Status')").next().text() || "").trim();
    data.year = el.find("b:contains('Release Year')").next().text() || "";
    el.find("b:contains('Artist')").nextAll("a").each(function (j, s) {
      data.artists.push({ name: s.text() || "", slug: s.text() || "" });
    });
    el.find("b:contains('Content')").nextAll("a").each(function (j, s) {
      data.tags.push({ name: s.text() || "", slug: s.text() || "" });
    });
    el.find("div.media > a").each(function (j, s) {
      var href = s.attr("href") || "";
      var small = s.find("small").text() || "";
      var t = String(s.text() || "").trim().split(small).join("").trim();
      data.chapters.push({
        ch: "",
        title: t,
        by: small,
        createdAt: "",
        chId: String(href).split(BASE_URL).join(""),
        url: href
      });
    });
  });
  return data;
}

function read(id, slug) {
  var rid = String(id === undefined || id === null ? "" : id);
  var pageUrl = BASE_URL + rid;
  var data = {
    source: SOURCE_ID, url: pageUrl, ch: "1",
    slug: String(slug === undefined || slug === null ? "" : slug),
    title: "", prev: null, next: null, read: []
  };
  var body = http.get(pageUrl);
  if (!body) return data;
  var doc = load(body);
  doc("html").each(function (i, el) {
    var g = h2rParseGdata(el.find("script").eq(1).text() || "");
    if (!g) return;
    data.title = String(g.title || "").split(" - by")[0];
    if (g.previousURL) {
      data.prev = { ch: "", title: "", by: "", createdAt: "", chId: String(g.previousURL).split(BASE_URL).join(""), url: "" };
    }
    if (g.nextURL) {
      data.next = { ch: "", title: "", by: "", createdAt: "", chId: String(g.nextURL).split(BASE_URL).join(""), url: "" };
    }
    var images = g.images || [];
    images.forEach(function (item, k) {
      data.read.push({ img: proxy.cors(H2R_STATIC + String(item)), readId: String(k) });
    });
  });
  return data;
}

function filter(q, page, params) {
  params = params || {};
  var p = (page === undefined || page === null) ? "" : String(page);
  var tag = params.tag === undefined || params.tag === null ? "" : String(params.tag);
  var order = params.order === undefined || params.order === null ? "" : String(params.order);
  return h2rCards(http.get(BASE_URL + "/hentai-list/category/" + tag + "/all/" + order + "/" + p + "/"));
}
