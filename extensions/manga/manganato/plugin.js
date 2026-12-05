// Manganato plugin for Tori API (goja host).
// Ported from tori_api/controllers/manga/manganato.go
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, utils, log.

function mnStrip(href) {
  return (href || "").split(BASE_URL).join("");
}

function mnChapters(slug) {
  var body = http.get(BASE_URL + "/api" + slug + "/chapters?limit=-1");
  if (!body) return [];
  var data = JSON.parse(body);
  var list = (data && data.data && data.data.chapters) || [];
  var out = [];
  for (var i = 0; i < list.length; i++) {
    var c = list[i];
    out.push({
      num: c.chapter_num,
      ch: String(c.chapter_num),
      chId: c.chapter_slug || "",
      createdAt: mbRelativeDate(c.updated_at || ""),
      url: BASE_URL + slug + "/" + (c.chapter_slug || "")
    });
  }
  return out;
}

// Mirrors utils.FormatRelativeDate (Go).
function mbRelativeDate(dateStr) {
  if (!dateStr) return "";
  var t;
  if (/^\d+$/.test(dateStr)) {
    var n = parseInt(dateStr, 10);
    t = dateStr.length === 13 ? n : n * 1000;
  } else {
    t = Date.parse(dateStr);
    if (isNaN(t)) return dateStr;
  }
  var diff = Date.now() - t;
  var future = diff < 0;
  if (future) diff = -diff;
  var mins = Math.floor(diff / 60000);
  var hours = diff / 3600000;
  if (hours < 1) {
    if (mins < 1) return future ? "in a few seconds" : "just now";
    if (future) return mins === 1 ? "in 1 minute" : "in " + mins + " minutes";
    return mins === 1 ? "1 minute ago" : mins + " minutes ago";
  }
  if (hours < 24) {
    var h = Math.floor(hours);
    if (future) return h === 1 ? "in 1 hour" : "in " + h + " hours";
    return h === 1 ? "1 hour ago" : h + " hours ago";
  }
  if (hours < 48) return future ? "tomorrow" : "yesterday";
  if (hours < 24 * 30) {
    var d = Math.floor(hours / 24);
    if (future) return d === 1 ? "in 1 day" : "in " + d + " days";
    return d === 1 ? "1 day ago" : d + " days ago";
  }
  if (hours < 24 * 365) {
    var mo = Math.floor(hours / (24 * 30));
    if (future) return mo === 1 ? "in 1 month" : "in " + mo + " months";
    return mo === 1 ? "1 month ago" : mo + " months ago";
  }
  var y = Math.floor(hours / (24 * 365));
  if (future) return y === 1 ? "in 1 year" : "in " + y + " years";
  return y === 1 ? "1 year ago" : y + " years ago";
}

function latest(page) {
  var html = http.get(BASE_URL + "/manga-list/latest-manga?page=" + (page || ""));
  var $ = load(html);
  var out = [];
  $("div.list-comic-item-wrap").each(function (i, el) {
    var href = el.find("h3 a").attr("href") || "";
    out.push({
      title: el.find("h3 a").text(),
      source: SOURCE_ID,
      img: proxy.image(el.find("img").attr("data-src") || "", BASE_URL + "/"),
      slug: mnStrip(href),
      url: href
    });
  });
  return out;
}

function search(query, page) {
  var q = (query || "").toLowerCase().split(" ").join("_");
  var html = http.get(
    BASE_URL + "/search/story/" + q + "?page=" + (page || ""),
    { headers: { "Cache-Control": "no-cache", "Pragma": "no-cache", "If-Modified-Since": "0" } }
  );
  var $ = load(html);
  var out = [];
  $("div.panel-content-genres > div.content-genres-item").each(function (i, el) {
    var href = el.find("a.genres-item-img").attr("href") || "";
    out.push({
      title: el.find("h3").text(),
      source: SOURCE_ID,
      img: proxy.image(el.find("img").attr("src") || "", BASE_URL + "/"),
      slug: mnStrip(href),
      url: href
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
    title: doc.find("h1").first().text(),
    img: proxy.image(doc.find("div.manga-info-pic > img").attr("src") || "", BASE_URL + "/"),
    desc: utils.cleanText(doc.find("div#contentBox").first().text()),
    slug: slug || "",
    source: SOURCE_ID,
    alternativeTitle: doc.find("h2:contains('Alternative')").text().replace("Alternative : ", ""),
    year: "",
    status: doc.find("li:contains('Status :')").text().replace("Status : ", ""),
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
  doc.find("li:contains('Author(s) :')").children("a").each(function (i, el) {
    var name = el.text().trim();
    out.artists.push({ name: name, slug: name.toLowerCase() });
  });
  doc.find("li.genres a").each(function (i, el) {
    var name = el.text().trim();
    out.tags.push({ name: name, slug: name.toLowerCase() });
  });
  var list = mnChapters(slug || "");
  for (var i = 0; i < list.length; i++) {
    out.chapters.push({
      ch: list[i].ch,
      title: "",
      by: "",
      createdAt: list[i].createdAt,
      chId: list[i].chId,
      url: list[i].url
    });
  }
  out.totalChapters = out.chapters.length;
  return out;
}

function read(chId, slug) {
  slug = slug || "";
  var url = BASE_URL + slug + "/" + (chId || "");
  var html = http.get(url);
  var $ = load(html);
  var doc = $(null);
  var out = {
    source: SOURCE_ID,
    url: url,
    ch: doc.find('span[itemprop="name"]').eq(2).text().replace("Chapter ", ""),
    slug: slug,
    title: doc.find('span[itemprop="name"]').eq(1).text(),
    prev: null,
    next: null,
    read: []
  };
  var list = mnChapters(slug);
  for (var i = 0; i < list.length; i++) {
    if (list[i].chId === (chId || "")) {
      if (i > 0) out.next = { ch: "", title: "", by: "", createdAt: "", chId: list[i - 1].chId, url: "" };
      if (i < list.length - 1) out.prev = { ch: "", title: "", by: "", createdAt: "", chId: list[i + 1].chId, url: "" };
      break;
    }
  }
  doc.find("div.container-chapter-reader > img").each(function (i, el) {
    out.read.push({
      img: proxy.image(el.attr("src") || "", BASE_URL + "/"),
      readId: el.attr("title") || ""
    });
  });
  return out;
}
