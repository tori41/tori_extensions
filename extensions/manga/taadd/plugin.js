// Taadd plugin for Tori API (goja host).
// Ported from tori_api/controllers/manga/taadd.go
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, utils, log.
// NOTE: read() implements the pagination-read flow (model.ReadByPagination
// shape). The legacy /pagination-read path is aliased to it; /read serves
// the same payload.

var SEARCH_BASE = "https://my.taadd.com";

function tdStrip(href) {
  return (href || "").split(BASE_URL).join("");
}

function latest(page) {
  var boundary = "----tori" + Date.now();
  var body = "--" + boundary + "\r\n" +
    "Content-Disposition: form-data; name=\"page\"\r\n\r\n" +
    (page || "") + "\r\n" +
    "--" + boundary + "--\r\n";
  var resp = http.post(BASE_URL + "/ajax/more#mobile", body, {
    headers: { "Content-Type": "multipart/form-data; boundary=" + boundary },
    insecure: true
  });
  if (!resp) return [];
  var items = JSON.parse(resp);
  var out = [];
  for (var i = 0; i < items.length; i++) {
    out.push({
      title: items[i].name,
      img: items[i].cover,
      source: SOURCE_ID,
      slug: utils.encode(tdStrip(items[i].manga_url)),
      url: items[i].manga_url
    });
  }
  return out;
}

function search(query, page) {
  var html = http.get(SEARCH_BASE + "/search/es/?wd=" + (query || "") +
    "&released=&author=&artist=&category_id=&out_category_id=&completed_series=&page=" + (page || ""),
    { insecure: true });
  var $ = load(html);
  var out = [];
  $("div.clistChr ul li:not(.dot-line1):not(.dot-line0)").each(function (i, el) {
    var href = el.find("div.cover a").attr("href") || "";
    out.push({
      title: el.find("h2").text(),
      source: SOURCE_ID,
      img: el.find("img").attr("src") || "",
      slug: tdStrip(href),
      url: href
    });
  });
  return out;
}

function info(slug) {
  var url = BASE_URL + (slug || "");
  var html = http.get(url, { insecure: true });
  var $ = load(html);
  var doc = $(null);
  var authorText = doc.find("p:contains('Author(s):')").children().text();
  var out = {
    title: doc.find("p.title").text().split(" Manga").join(""),
    img: doc.find("div.manga-detail-top img").attr("src") || "",
    desc: doc.find("div.manga-summary").text().trim(),
    slug: slug || "",
    source: SOURCE_ID,
    alternativeTitle: doc.find("p:contains('Alternative(s):')").text().split("Alternative(s): ").join(""),
    year: doc.find("p:contains('Released:')").children().text(),
    status: doc.find("p:contains('Status:')").children().text(),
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
  doc.find("p:contains('Author(s):')").children().each(function (i, el) {
    out.artists.push({ name: el.text(), slug: el.text() });
  });
  doc.find("div.manga-genres ul li").each(function (i, el) {
    out.tags.push({ name: el.text(), slug: el.text() });
  });
  doc.find("div.manga-chapters ul li a").each(function (i, el) {
    var href = el.attr("href") || "";
    out.chapters.push({
      ch: el.text().split("Ch ").join(""),
      title: "",
      by: authorText,
      createdAt: "",
      chId: tdStrip(href),
      url: href
    });
  });
  out.totalChapters = out.chapters.length;
  return out;
}

function read(chId, slug) {
  var id = chId || "";
  var url = BASE_URL + id;
  var html = http.get(url, { insecure: true });
  var $ = load(html);
  var doc = $(null);
  var cur = doc.find(".mangaread-chapter option[selected]").text();
  var total = doc.find("select.mangaread-page option").eq(-1).text();
  var curNum = parseInt(cur, 10);
  if (isNaN(curNum)) curNum = 0;
  var totalNum = parseInt(total, 10);
  if (isNaN(totalNum)) totalNum = 0;
  var out = {
    source: SOURCE_ID,
    url: url,
    ch: cur,
    slug: slug || "",
    title: doc.find("div.return-title").text(),
    currentPage: cur,
    totalPage: total,
    nextPageId: null,
    prev: null,
    next: null,
    read: []
  };
  var prev = doc.find(".mangaread-chapter option[selected]").next().attr("value") || "";
  if (prev.length !== 0) out.prev = { ch: "", title: "", by: "", createdAt: "", chId: tdStrip(prev), url: "" };
  var next = doc.find(".mangaread-chapter option[selected]").prev().attr("value") || "";
  if (next.length !== 0) out.next = { ch: "", title: "", by: "", createdAt: "", chId: tdStrip(next), url: "" };
  out.read.push({
    img: doc.find("div.read_img > a > img").attr("src") || "",
    readId: cur
  });
  if (curNum < totalNum) {
    var selVal = doc.find('option[selected="selected"]').attr("value") || "";
    for (var i = curNum + 1; i <= curNum + 5 && i <= totalNum; i++) {
      var pageUrl = selVal.split("-" + curNum + ".html").join("-" + i + ".html");
      var pHtml = http.get(pageUrl, { insecure: true });
      if (!pHtml) continue;
      var $p = load(pHtml);
      out.read.push({
        img: $p("div.read_img > a > img").attr("src") || "",
        readId: String(i)
      });
    }
    var nextPageVal = doc.find("select.mangaread-page option").eq(curNum + 5).attr("value") || "";
    if (nextPageVal.length !== 0) out.nextPageId = tdStrip(nextPageVal);
  }
  return out;
}
