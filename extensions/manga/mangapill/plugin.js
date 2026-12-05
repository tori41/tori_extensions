// Mangapill plugin for Tori API (goja host).
// Ported from tori_api/controllers/manga/mangapill.go
// Host globals: BASE_URL, http, load, proxy, utils, log.

function latest(page) {
  var url = BASE_URL + "/chapters";
  var html = http.get(url);
  var $ = load(html);
  var out = [];
  var cards = $("div.grid div").length() ? $("div.grid div") : null;
  // Primary selector (mirrors Go controller)
  var list = $('div[class="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3"] div');
  if (list.length() === 0) {
    list = $("div.grid div");
  }
  list.each(function (i, el) {
    var img = el.find("figure img").attr("data-src");
    if (img) {
      var a = el.find("a.leading-tight");
      var slug = a.attr("href") || "";
      var title = a.find("div").text() || a.text();
      out.push({
        title: title,
        img: proxy.image(img, BASE_URL + "/"),
        slug: slug,
        source: SOURCE_ID,
        url: BASE_URL + slug
      });
    }
  });
  return out;
}

function search(query, page) {
  var q = query.split(" ").join("+");
  var p = page || "1";
  var url = BASE_URL + "/search?q=" + q + "&status=&type=&page=" + p;
  var html = http.get(url);
  var $ = load(html);
  var out = [];
  var list = $('div[class="my-3 grid justify-end gap-3 grid-cols-2 md:grid-cols-3 lg:grid-cols-5"] div');
  if (list.length() === 0) {
    list = $("div.grid div");
  }
  list.each(function (i, el) {
    var img = el.find("figure img").attr("data-src");
    if (img) {
      var a = el.find("a.mb-2");
      var slug = a.attr("href") || "";
      var title = el.find("div.leading-tight").text();
      out.push({
        title: title,
        img: proxy.image(img, BASE_URL + "/"),
        slug: slug,
        source: SOURCE_ID,
        url: BASE_URL + slug
      });
    }
  });
  return out;
}

function info(slug) {
  var url = BASE_URL + slug;
  var html = http.get(url);
  var $ = load(html);
  var doc = $(null);
  var data = {
    title: $("h1").first().text().trim(),
    img: proxy.image($("div.bg-card img").first().attr("data-src") || "", BASE_URL + "/"),
    desc: $('p[class="text-sm text--secondary"]').text(),
    slug: slug,
    source: SOURCE_ID,
    alternativeTitle: $("h1").first().next().text(),
    year: $("label:contains('Year')").first().next().text(),
    status: $("label:contains('Status')").first().next().text(),
    type: $("label:contains('Type')").first().next().text(),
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
  // Tags
  $("label:contains('Genres')").first().nextAll("a").each(function (i, el) {
    data.tags.push({ name: el.text(), slug: el.text() });
  });
  // Chapters
  $("div#chapters div a").each(function (i, el) {
    var href = el.attr("href") || "";
    var label = el.text().replace("Chapter ", "");
    data.chapters.push({ ch: label, title: "", by: "", createdAt: "", chId: href, url: BASE_URL + href });
  });
  data.totalChapters = data.chapters.length;
  return data;
}

function read(chId, slug) {
  var url = BASE_URL + chId;
  var html = http.get(url);
  var $ = load(html);
  var h1 = $("h1#top").text() || "";
  var parts = h1.split(" Chapter ");
  var out = {
    source: SOURCE_ID,
    url: url,
    ch: parts.length > 1 ? parts[1] : "",
    slug: slug || "",
    title: parts.length > 0 ? parts[0] : h1,
    prev: null,
    next: null,
    read: []
  };
  var prevHref = $('a[data-hotkey="ArrowLeft"]').first().attr("href") || "";
  if (prevHref) {
    out.prev = { ch: "", title: "", by: "", createdAt: "", chId: prevHref, url: "" };
  }
  var nextHref = $('a[data-hotkey="ArrowRight"]').first().attr("href") || "";
  if (nextHref) {
    out.next = { ch: "", title: "", by: "", createdAt: "", chId: nextHref, url: "" };
  }
  $("picture img").each(function (i, el) {
    var alt = el.attr("alt") || "";
    if (alt) {
      out.read.push({
        img: proxy.image(el.attr("data-src") || "", BASE_URL + "/"),
        readId: alt
      });
    }
  });
  return out;
}
