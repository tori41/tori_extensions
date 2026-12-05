// MangaKatana plugin for Tori API (goja host).
// Ported from tori_api/controllers/manga/mangakatana.go
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, utils, log.
// NOTE: Go calls log.Fatalf (process exit) when the thzq image JSON fails
// to parse; the plugin returns an empty page list instead.

function mkStrip(href) {
  return (href || "").split(BASE_URL).join("");
}

function mkItems(html) {
  var $ = load(html);
  var out = [];
  $("div#book_list div.item ").each(function (i, el) {
    var href = el.find("h3.title a").attr("href") || "";
    out.push({
      title: el.find("h3.title a").text(),
      img: el.find("div.wrap_img a img").attr("src") || "",
      source: SOURCE_ID,
      slug: mkStrip(href),
      url: href
    });
  });
  return { $, out: out };
}

function latest(page) {
  return mkItems(http.get(BASE_URL + "/latest/page/" + (page || ""))).out;
}

function search(query, page) {
  var searchUrl = BASE_URL + "/page/" + (page || "") + "?search=" + (query || "") + "&search_by=book_name";
  var r = mkItems(http.get(searchUrl));
  // The Go body handler is registered when data is empty at setup time
  // (always), so it unconditionally appends one fallback entry.
  var doc = r.$(null);
  r.out.push({
    title: doc.find("h1.heading").text().trim(),
    img: doc.find("div.cover img").attr("src") || "",
    source: SOURCE_ID,
    slug: mkStrip(searchUrl),
    url: searchUrl
  });
  return r.out;
}

function info(slug) {
  var url = BASE_URL + (slug || "");
  var html = http.get(url);
  var $ = load(html);
  var doc = $(null);
  var altName = doc.find("li.d-row-small").eq(0).children().eq(1).text();
  var out = {
    title: doc.find("h1.heading").text().trim(),
    img: doc.find("div.cover img").attr("src") || "",
    desc: doc.find("div.summary p").text() + "\nAlt name(s):\n" + altName +
      "\nUpdate at: " + doc.find("li.d-row-small").eq(5).children().eq(1).text(),
    slug: slug || "",
    source: SOURCE_ID,
    alternativeTitle: altName,
    year: "",
    status: doc.find("li.d-row-small").eq(3).children().eq(1).text(),
    type: "",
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
  doc.find("a.author").each(function (i, el) {
    out.artists.push({ name: el.text(), slug: el.text() });
  });
  doc.find("div.genres a").each(function (i, el) {
    out.tags.push({ name: el.text(), slug: el.text() });
  });
  doc.find("tbody tr").each(function (i, el) {
    var href = el.find("div.chapter a").attr("href") || "";
    out.chapters.push({
      ch: el.find("div.chapter a").text().replace(/Chapter /g, ""),
      title: "",
      by: "",
      createdAt: el.find("div.update_time").text(),
      chId: mkStrip(href),
      url: href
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
  var out = {
    source: SOURCE_ID,
    url: url,
    ch: doc.find('option[selected="selected"]').first().text().replace(/Chapter /g, "").trim(),
    slug: slug || "",
    title: doc.find('span[property="name"]').eq(1).text(),
    prev: null,
    next: null,
    read: []
  };
  var next = doc.find('a[class="nav_button next"]').first().attr("href") || "";
  if (next !== "javascript:;") out.next = { ch: "", title: "", by: "", createdAt: "", chId: mkStrip(next), url: "" };
  var prev = doc.find('a[class="nav_button prev"]').first().attr("href") || "";
  if (prev !== "javascript:;") out.prev = { ch: "", title: "", by: "", createdAt: "", chId: mkStrip(prev), url: "" };
  var script = doc.find("script:contains('var thzq')").text();
  var m = script.match(/var\s+thzq\s*=\s*(\[[^\]]+\]);/);
  if (m) {
    var cleaned = m[1].replace(/,\s*\]/g, "]").split("'").join('"').split("\n").join("").split("\r").join("").trim();
    try {
      var imgs = JSON.parse(cleaned);
      for (var i = 0; i < imgs.length; i++) {
        out.read.push({ img: imgs[i], readId: String(i) });
      }
    } catch (e) {
      log.error("katana thzq parse: " + e);
    }
  }
  return out;
}
