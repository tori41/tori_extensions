// Nhentai plugin for Tori API (goja host).
// Ported from tori_api/controllers/douj/nhentai.go.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Notes: card/info images ride proxy.image with referer BASE_URL + "/"
// (matching Go's &referer=<base>/). Search with a numeric query returns
// the single /g/<id> gallery (Go: strconv.Atoi branch). Read-page thumbs
// undergo Go's exact string surgery (webp.webp->webp, jpg.webp->jpg,
// https://t->https://i, then (\d+)t.EXT$ -> $1.EXT) with 1-based readIds.
// Upstream failures yield null (never throw).

function nhAbs(href, pageUrl) {
  href = String(href || "").trim();
  if (href === "") return "";
  if (/^https?:\/\//i.test(href)) return href;
  if (href.indexOf("//") === 0) return "https:" + href;
  var m = String(pageUrl || "").match(/^(https?:\/\/[^\/]+)/);
  var origin = m ? m[1] : BASE_URL;
  if (href.charAt(0) === "/") return origin + href;
  return origin + "/" + href;
}

function nhCards(body, pageUrl) {
  var out = [];
  if (!body) return null;
  load(body)("div.gallery > a").each(function (i, el) {
    var href = el.attr("href") || "";
    out.push({
      title: (el.find("div.caption").text() || "").trim(),
      source: SOURCE_ID,
      img: proxy.image(el.find("img").attr("src") || ""),
      slug: href,
      url: nhAbs(href, pageUrl)
    });
  });
  return out;
}

function latest(page, sort, limit) {
  var p = (page === undefined || page === null || String(page) === "") ? "1" : String(page);
  var url = BASE_URL + "/language/english/?page=" + p;
  return nhCards(http.get(url), url);
}

function search(q, page, sort, limit) {
  var s = String(q || "");
  var p = (page === undefined || page === null || String(page) === "") ? "" : String(page);
  if (/^[+-]?\d+$/.test(s)) {
    var id = parseInt(s, 10);
    var url = BASE_URL + "/g/" + id;
    var body = http.get(url);
    if (!body) return null;
    var out = [];
    load(body)("body").each(function (i, el) {
      out.push({
        title: el.find("h1.title").text() || "",
        source: SOURCE_ID,
        img: proxy.image(el.find("div#cover > a > img").attr("src") || ""),
        slug: "/g/" + id + "/",
        url: url
      });
    });
    return out;
  }
  var url2 = BASE_URL + "/search/?q=" + utils.encode(s) + "&page=" + p;
  return nhCards(http.get(url2), url2);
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
    data.title = el.find("h1.title").text() || "";
    data.img = proxy.image(el.find("div#cover > a > img").attr("src") || "");
    data.type = (el.find("div:contains('Categories:') > span > a > span").eq(0).text() || "").trim();
    data.year = (el.find("div:contains('Uploaded:') > span > time").text() || "").trim();
    data.alternativeTitle = el.find("h2.title").text() || "";
    data.desc = "\nAlternative Title:\n" + data.title + "\n" + data.alternativeTitle;
    data.desc += "\n\nLanguage: " + (el.find("div:contains('Languages:') > span > a > span.name").eq(0).text() || "");
    data.desc += "\nCategories: " + data.type;
    data.desc += "\nPages: " + (el.find("div:contains('Pages:') > span > a > span").eq(0).text() || "");
    data.desc += "\nUploaded: " + data.year;
    el.find("div:contains('Artists:') > span > a").each(function (j, s) {
      var nm = (s.text() || "").replace(/[0-9]+[kK]?/g, "");
      data.artists.push({ name: nm, slug: nm });
    });
    el.find("div:contains('Tags:') > span > a").each(function (j, s) {
      var nm = (s.text() || "").replace(/[0-9]+[kK]?/g, "");
      data.tags.push({ name: nm, slug: nm });
    });
    var chHref = el.find("div#cover > a").attr("href") || "";
    data.chapters.push({
      ch: "1", title: "", by: "",
      createdAt: data.year, chId: chHref, url: BASE_URL + chHref
    });
  });
  return data;
}

function nhReadImg(src) {
  var img = String(src || "");
  img = img.split("webp.webp").join("webp").split("jpg.webp").join("jpg").split("https://t").join("https://i");
  img = img.replace(/(\d+)t\.([a-zA-Z]+)$/, "$1.$2");
  return img;
}

function read(id, slug) {
  slug = String(slug || "");
  var pageUrl = BASE_URL + slug;
  var data = {
    title: "", slug: slug, ch: "1", url: pageUrl,
    source: SOURCE_ID, prev: null, next: null, read: []
  };
  var body = http.get(pageUrl);
  if (!body) return null;
  load(body)("html").each(function (i, el) {
    data.title = el.find("h1.title").text() || "";
    el.find("a.gallerythumb img").each(function (j, s) {
      data.read.push({
        img: proxy.image(nhReadImg(s.attr("src") || "")),
        readId: String(j + 1)
      });
    });
  });
  return data;
}

function filterValues() {
  return [
    {
      name: "Sort",
      key: "sort",
      placeholder: "Select Sort",
      type: "select",
      values: [
        { name: "Today", slug: "popular-today" },
        { name: "Weekly", slug: "popular-week" },
        { name: "All Time", slug: "popular" }
      ]
    },
    {
      name: "Language",
      key: "lang",
      type: "multi-select-checkbox",
      values: [
        { name: "English", slug: "english" },
        { name: "Japanese", slug: "japanese" },
        { name: "Chinese", slug: "chinese" }
      ]
    },
    { name: "Tags", key: "tags", placeholder: "milf,vanilla", type: "input" }
  ];
}

function filter(q, page, params) {
  params = params || {};
  var p = (page === undefined || page === null || String(page) === "") ? "" : String(page);
  var url = BASE_URL + "/search/?q=" + String(params.tags || "").split(",").join("+") + "+" +
    String(params.lang || "").split(",").join("+") + "&page=" + p + "&sort=" + String(params.sort || "");
  return nhCards(http.get(url), url);
}
