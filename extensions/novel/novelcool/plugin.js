// NovelCool plugin for Tori API (goja host).
// Ported from tori_api/controllers/novel/novelcool.go
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
// HTML scraping via load(); chapter bodies cleaned with utils.readability
// (same go-readability pipeline as Go).

function ncAbs(u) {
  var s = (u === null || u === undefined) ? "" : String(u).trim();
  if (s === "") return "";
  if (s.indexOf("http://") === 0 || s.indexOf("https://") === 0) return s;
  if (s.indexOf("//") === 0) return "https:" + s;
  if (s.indexOf("/") === 0) return BASE_URL + s;
  return BASE_URL + "/" + s;
}

function ncStripBase(href) {
  return String(href || "").split(BASE_URL).join("");
}

function ncMapList(doc, imgSel, imgAttr, firstOnly) {
  var out = [];
  doc("div.book-item").each(function (i, el) {
    if (el.find("div.book-type").text() !== "Novel") return;
    var href = el.find("div.book-info a").attr("href") || "";
    var nameSel = el.find("div.book-name");
    // Search uses Eq(0) (first match only); latest concatenates all.
    var title = firstOnly ? nameSel.eq(0).text() : nameSel.text();
    out.push({
      title: title,
      img: ncAbs(el.find(imgSel).attr(imgAttr)),
      slug: ncStripBase(href),
      source: SOURCE_ID,
      url: href
    });
  });
  return out;
}

function latest() {
  var body = http.get(BASE_URL + "/category/latest/category_id-1090.html");
  if (!body) return [];
  return ncMapList(load(body), "img.lazy-img", "lazy_url");
}

function search(query, page) {
  var p = (page === undefined || page === null) ? "" : String(page);
  var body = http.get(BASE_URL + "/search/?name_sel=&name=" + (query || "") + "&author_sel=&author=&artist_sel=&artist=&category_id=&out_category_id=&completed_series=&page=" + p + ".html");
  if (!body) return [];
  return ncMapList(load(body), "img", "cover_url", true);
}

function info(slug) {
  slug = slug || "";
  var out = {
    title: "", img: "", desc: "", slug: slug, source: SOURCE_ID,
    alternativeTitle: "", year: "", status: "", type: "",
    url: BASE_URL + slug, rating: "", artists: [], country: "",
    tags: [], chapters: [], totalChapters: 0, totalPages: 0, currentPage: 0
  };
  var body = http.get(BASE_URL + slug);
  if (!body) return out;
  var doc = load(body);
  out.title = doc("h1.bookinfo-title").text();
  out.img = doc("img.bookinfo-pic-img").attr("src");
  out.desc = doc("div.bk-summary-txt").text().trim();
  out.status = doc("a.hover-underline").eq(1).text();
  doc("div.bookinfo-author a span").each(function (i, el) {
    var t = el.text();
    out.artists.push({ name: t, slug: t });
  });
  doc("a.color-inherit").each(function (i, el) {
    var t = el.text().trim();
    out.tags.push({ name: t, slug: t });
  });
  doc("div.chp-item a").each(function (i, el) {
    var href = el.attr("href") || "";
    out.chapters.push({
      ch: String(el.find("span.chapter-item-headtitle").text()).split("Chapter ").join(""),
      title: "",
      by: "",
      createdAt: el.find("span.chapter-item-time").text(),
      chId: ncStripBase(href),
      url: ncAbs(href)
    });
  });
  return out;
}

function read(chId, slug) {
  var data = {
    slug: slug || "",
    source: SOURCE_ID,
    url: BASE_URL + (chId || ""),
    ch: "",
    title: "",
    prev: null,
    next: null,
    read: { url: "", title: "", description: "", content: "" }
  };
  var body = http.get(BASE_URL + (chId || ""));
  if (!body) return data;
  var doc = load(body);
  data.title = doc("div.r-n-bk-name").text();
  // Go: strings.Replace(text, "Chapter ", "", 1) — first occurrence only.
  data.ch = String(doc("h2.chapter-title").text()).replace("Chapter ", "");
  var prev = doc("div:contains('<<Prev')").parentFiltered("a").attr("href") || "";
  if (prev !== "") data.prev = { ch: "", title: "", by: "", createdAt: "", chId: ncStripBase(prev), url: "" };
  var next = doc("div:contains('Next>>')").parentFiltered("a").attr("href") || "";
  if (next !== "") data.next = { ch: "", title: "", by: "", createdAt: "", chId: ncStripBase(next), url: "" };
  var html = doc("body").html();
  if (html) data.read.content = utils.readability(html);
  return data;
}
