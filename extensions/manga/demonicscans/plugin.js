// Demonicscans plugin for Tori API (goja host).
// Ported from tori_api/controllers/manga/demonicscans.go
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, utils, log.

function latest(page) {
  var p = page || "";
  var html = http.get(BASE_URL + "/lastupdates.php?list=" + p);
  var $ = load(html);
  var out = [];
  $("div.updates-element-info").each(function (i, el) {
    var href = el.find("h2 a").attr("href") || "";
    out.push({
      title: el.find("h2").text().trim(),
      img: el.prev().find("img").attr("src") || "",
      source: SOURCE_ID,
      slug: href,
      url: BASE_URL + href
    });
  });
  return out;
}

function search(query) {
  var url = BASE_URL + "/search.php?manga=" + utils.encode(query || "");
  var html = http.get(url);
  var $ = load(html);
  var out = [];
  $("a").each(function (i, el) {
    var href = el.attr("href") || "";
    out.push({
      title: el.find("div.seach-right div").first().text().trim(),
      img: el.find("img").attr("src") || "",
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
    title: doc.find("h1.big-fat-titles").text().trim(),
    img: doc.find('div[class="center-align full-width"] img').attr("src") || "",
    desc: doc.find('div[class="white-font"]').text().trim(),
    slug: slug || "",
    source: SOURCE_ID,
    alternativeTitle: doc.find("li:contains('Alternatives')").next().text().trim(),
    year: doc.find("li:contains('Last Update')").next().text(),
    status: doc.find("li:contains('Status')").next().text(),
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
  doc.find("li:contains('Author')").nextAll("li").each(function (i, el) {
    out.artists.push({ name: el.text(), slug: el.text() });
  });
  doc.find("div.genres-list li").each(function (i, el) {
    var t = el.text().trim();
    out.tags.push({ name: t, slug: t });
  });
  doc.find("div#chapters-list li a").each(function (i, el) {
    var spanText = el.find("span").text();
    out.chapters.push({
      ch: el.text().replace(/Chapter /g, "").replace(spanText, "").trim(),
      title: "",
      by: "",
      createdAt: spanText,
      chId: utils.encode(el.attr("href") || ""),
      url: BASE_URL + (el.attr("href") || "")
    });
  });
  out.totalChapters = out.chapters.length;
  return out;
}

function read(chId, slug) {
  var url = BASE_URL + (chId || "");
  var html = http.get(url);
  var $ = load(html);
  var doc = $(null);
  var out = {
    source: SOURCE_ID,
    url: url,
    ch: doc.find("option[selected]").first().text().replace(/Chapter:/g, ""),
    slug: slug || "",
    title: doc.find("div.chapter-info h1").text(),
    prev: null,
    next: null,
    read: []
  };
  var prev = doc.find("a.prevchap").attr("href") || "";
  if (prev.length !== 0) out.prev = { ch: "", title: "", by: "", createdAt: "", chId: utils.encode(prev), url: "" };
  var next = doc.find("a.nextchap").attr("href") || "";
  if (next.length !== 0) out.next = { ch: "", title: "", by: "", createdAt: "", chId: utils.encode(next), url: "" };
  doc.find('img[style="max-width:100%;"]').each(function (i, el) {
    if ((el.attr("alt") || "").length !== 0) {
      out.read.push({ img: el.attr("src") || "", readId: el.attr("alt") || "" });
    }
  });
  return out;
}
