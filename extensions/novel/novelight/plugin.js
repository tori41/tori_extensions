// Novelight plugin for Tori API (goja host).
// Ported from tori_api/controllers/novel/novelight.go
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
// Lists are plain HTML; chapters + bodies arrive via book/ajax JSON APIs.
// Chapter bodies cleaned with utils.readability (same pipeline as Go).

// Stray base stripped from chapter hrefs in Go (vynovel leftovers) —
// a no-op for novelight hrefs, mirrored for parity.
var VY_BASE = "https://www.vynovel.com";

function nlAbs(u) {
  var s = (u === null || u === undefined) ? "" : String(u).trim();
  if (s === "") return "";
  if (s.indexOf("http://") === 0 || s.indexOf("https://") === 0) return s;
  if (s.indexOf("//") === 0) return "https:" + s;
  if (s.indexOf("/") === 0) return BASE_URL + s;
  return BASE_URL + "/" + s;
}

function nlMapList(doc) {
  var out = [];
  doc("div.manga-grid-list a").each(function (i, el) {
    var href = el.attr("href") || "";
    out.push({
      title: el.find("div.title").text().trim(),
      img: nlAbs(el.find("img").attr("src")),
      slug: href,
      source: SOURCE_ID,
      url: BASE_URL + href
    });
  });
  return out;
}

function latest(page) {
  var p = (page === undefined || page === null) ? "" : String(page);
  var body = http.get(BASE_URL + "/catalog/?page=" + p);
  if (!body) return [];
  return nlMapList(load(body));
}

function search(query, page) {
  var p = (page === undefined || page === null) ? "" : String(page);
  var body = http.get(BASE_URL + "/catalog/?search=" + String(query || "").split(" ").join("+") + "&page=" + p);
  if (!body) return [];
  return nlMapList(load(body));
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
  out.title = doc("h1.clamp").text();
  out.img = nlAbs(doc("div.poster img").attr("src"));
  out.desc = doc("section.text-info p").text().trim();
  // Go: NextFiltered("div") — first following sibling div. nextAll+first
  // agrees wherever the immediate next sibling is the value div.
  out.status = doc("div:contains('Status')").nextFiltered("div").text().trim();
  out.year = doc("div:contains('Year of Realese')").nextFiltered("div").text().trim();
  out.type = doc("div:contains('Type')").nextFiltered("div").text().trim();
  out.country = doc("div:contains('Country')").nextFiltered("div").text().trim();
  out.alternativeTitle = doc("div:contains('Alternative')").nextFiltered("div").text().trim();
  doc("section.tags a").each(function (i, el) {
    var t = el.text();
    out.tags.push({ name: t, slug: t });
  });
  // Chapter list arrives via AJAX, keyed by CSRF token + book/chapter ids
  // scraped from inline scripts (Go panics when absent — throw here too).
  var csrfScripts = doc("script:contains('CSRF_TOKEN')");
  var token = nlRegex(/window\.CSRF_TOKEN\s*=\s*"([^"]+)"/, csrfScripts.eq(0).text());
  if (!token) throw new Error("novelight: CSRF_TOKEN not found");
  var bookId = nlRegex(/const\s+BOOK_ID\s*=\s*"([^"]+)"/, doc("script:contains('BOOK_ID')").text());
  if (!bookId) throw new Error("novelight: BOOK_ID not found");
  var readHref = doc("a.read-btn").attr("href") || "";
  var parts = String(readHref).split("/");
  var chapterId = parts[parts.length - 1];
  var ajaxBody = http.get(BASE_URL + "/book/ajax/chapter-pagination?csrfmiddlewaretoken=" + token + "&book_id=" + bookId + "&current_id=" + chapterId + "&page=1&pagination=0", {
    headers: { "X-Requested-With": "XMLHttpRequest" }
  });
  if (ajaxBody) {
    try {
      var ajax = JSON.parse(ajaxBody);
      var list = load(String((ajax && ajax.html) || ""))("a.chapter");
      list.each(function (i, el) {
        var href = el.attr("href") || "";
        out.chapters.push({
          ch: el.find("div.title").text().split("chapter ").join("").trim(),
          title: "",
          by: el.find("span.author").text().trim(),
          createdAt: el.find("span.date").text(),
          chId: String(href).split(VY_BASE).join(""),
          url: nlAbs(href)
        });
      });
    } catch (e) { /* fall through with whatever was collected */ }
  }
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
  data.title = doc("a.header-title span").text().trim();
  // Go: strings.Replace(text, "Chapter ", "", 1) — first occurrence only.
  data.ch = String(doc("div.table-of-contents-btn span").eq(0).text()).replace("Chapter ", "");
  var toc = doc("div.table-of-contents-btn");
  var prev = toc.prev().attr("href") || "";
  if (prev !== "") data.prev = { ch: "", title: "", by: "", createdAt: "", chId: prev, url: "" };
  var next = toc.next().attr("href") || "";
  if (next !== "") data.next = { ch: "", title: "", by: "", createdAt: "", chId: next, url: "" };
  var chapterId = nlRegex(/const\s+CHAPTER_ID\s*=\s*"([^"]+)"/, doc("script:contains('CHAPTER_ID')").text());
  if (chapterId) {
    var ajaxBody = http.get(BASE_URL + "/book/ajax/read-chapter/" + chapterId, {
      headers: { "X-Requested-With": "XMLHttpRequest" }
    });
    if (ajaxBody) {
      try {
        var ajax = JSON.parse(ajaxBody);
        var html = load(String((ajax && ajax.content) || ""))("div." + (ajax ? ajax.class : "")).html();
        if (html) data.read.content = utils.readability(html);
      } catch (e) { /* fall through with whatever was collected */ }
    }
  }
  return data;
}

function nlRegex(re, text) {
  var m = String(text || "").match(re);
  return (m && m[1]) ? m[1] : "";
}
