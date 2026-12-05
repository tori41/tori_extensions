// Bato plugin for Tori API (goja host).
// Ported from tori_api/controllers/manga/bato.go
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, utils, log.
// NOTE: BatoRead in Go sets source to "mangasee" (upstream copy-paste quirk);
// mirrored here for byte parity with existing clients.

function latest(page) {
  var p = page || "";
  var html = http.get(BASE_URL + "/browse?genres=|yaoi&langs=en&sort=update.za&page=" + p);
  var $ = load(html);
  var out = [];
  $("div#series-list div.item ").each(function (i, el) {
    var href = el.find("a.item-title").attr("href") || "";
    out.push({
      title: el.find("a.item-title").text(),
      img: el.find("a.item-cover img").attr("src") || "",
      source: SOURCE_ID,
      slug: href,
      url: BASE_URL + href
    });
  });
  return out;
}

function search(query, page) {
  var p = page || "";
  var html = http.get(BASE_URL + "/search?word=" + (query || "") + "&page=" + p);
  var $ = load(html);
  var out = [];
  $("div#series-list div.item ").each(function (i, el) {
    var href = el.find("a.item-title").attr("href") || "";
    out.push({
      title: el.find("a.item-title").text(),
      img: el.find("a.item-cover img").attr("src") || "",
      source: SOURCE_ID,
      slug: href,
      url: BASE_URL + href
    });
  });
  return out;
}

function info(slug) {
  var url = BASE_URL + (slug || "");
  var html = http.get(url);
  var $ = load(html);
  var doc = $(null);
  var out = {
    title: doc.find("h3.item-title a").first().text().trim(),
    img: doc.find("div.attr-cover img").attr("src") || "",
    desc: doc.find("div.limit-html").text(),
    slug: slug || "",
    source: SOURCE_ID,
    alternativeTitle: "",
    year: doc.find("b:contains('Year of Release:')").next().text(),
    status: doc.find("b:contains('Original work:')").next().text(),
    type: doc.find("b:contains('Original language:')").next().text(),
    url: url,
    rating: "",
    artists: [],
    country: "",
    tags: [],
    chapters: [],
    totalChapters: 0,
    totalPages: 0,
    currentPage: 0
  };
  doc.find("b:contains('Artists:')").nextAll("span").find("a").each(function (i, el) {
    out.artists.push({ name: el.text(), slug: el.text() });
  });
  doc.find("b:contains('Genres:')").nextAll("span").children().each(function (i, el) {
    out.tags.push({ name: el.text(), slug: el.text() });
  });
  doc.find("div.main div.d-flex").each(function (i, el) {
    var chHref = el.find("a.chapt").attr("href") || "";
    out.chapters.push({
      ch: el.find("a.chapt b").text().replace(/Chapter /g, ""),
      title: "",
      by: el.find("a.ps-3 span").text(),
      createdAt: el.find("i.ps-3").text(),
      chId: chHref,
      url: BASE_URL + chHref
    });
  });
  out.totalChapters = out.chapters.length;
  return out;
}

function read(chId, slug) {
  var id = chId || "";
  var url = BASE_URL + id;
  var html = http.get(url);
  var $ = load(html);
  var doc = $(null);
  var parts = id.split("/");
  var optVal = parts.length > 2 ? parts[2] : "";
  var out = {
    source: "mangasee",
    url: url,
    ch: doc.find('option[value="' + optVal + '"]').first().text().replace(/Chapter /g, "").trim(),
    slug: slug || "",
    title: doc.find("h3.nav-title a").text(),
    prev: null,
    next: null,
    read: []
  };
  var next = doc.find("span:contains('Next \u25B6')").first().parentFiltered("a").attr("href") || "";
  if (next.length > 0) out.next = { ch: "", title: "", by: "", createdAt: "", chId: next, url: "" };
  var prev = doc.find("span:contains('\u25C0 Prev')").first().parentFiltered("a").attr("href") || "";
  if (prev.length > 0) out.prev = { ch: "", title: "", by: "", createdAt: "", chId: prev, url: "" };
  var script = doc.find("script:contains('imgHttps')").text();
  var m = script.match(/const imgHttps = (\[.*?\]);/);
  if (m) {
    var imgs = JSON.parse(m[1]);
    for (var i = 0; i < imgs.length; i++) {
      out.read.push({ img: imgs[i], readId: String(i) });
    }
  }
  return out;
}
