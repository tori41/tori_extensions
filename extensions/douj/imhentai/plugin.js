// ImHentai plugin for Tori API (goja host).
// Ported from tori_api/controllers/douj/imhentai.go.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Notes: Go prefixes card/info images with CORS_URL; proxy.cors()
// reproduces the prefix server-side (verbatim).
// Read-page image URLs are built raw (no proxy, verbatim) from the host
// of the cover image plus the load_id/load_dir hidden inputs; page
// indices sort numerically ascending. Upstream failures yield null
// (never throw).

function imhAbs(href, pageUrl) {
  href = String(href || "").trim();
  if (href === "") return "";
  if (/^https?:\/\//i.test(href)) return href;
  if (href.indexOf("//") === 0) return "https:" + href;
  var m = String(pageUrl || "").match(/^(https?:\/\/[^\/]+)/);
  var origin = m ? m[1] : BASE_URL;
  if (href.charAt(0) === "/") return origin + href;
  return origin + "/" + href;
}

function imhLatestCards(body, pageUrl) {
  var out = [];
  if (!body) return null;
  load(body)("div.thumb > div").each(function (i, el) {
    var href = el.find(".caption > a").attr("href") || "";
    out.push({
      title: (el.find(".caption > a").text() || "").trim(),
      source: SOURCE_ID,
      img: proxy.cors(el.find(".inner_thumb > a > img").attr("data-src") || ""),
      slug: href,
      url: imhAbs(href, pageUrl)
    });
  });
  return out;
}

function latest(page, sort, limit) {
  var p = (page === undefined || page === null || String(page) === "") ? "1" : String(page);
  var url = BASE_URL + "/search/?key=&lt=1&pp=0&dl=0&tr=0&m=1&d=1&w=1&i=1&a=1&g=1&en=1&jp=0&es=0&fr=0&kr=0&de=0&ru=0&page=" + p;
  return imhLatestCards(http.get(url), url);
}

function search(q, page, sort, limit) {
  var p = (page === undefined || page === null || String(page) === "") ? "" : String(page);
  var url = BASE_URL + "/search/?key=" + String(q || "") + "&lt=0&pp=0&dl=0&tr=0&m=1&d=1&w=1&i=1&a=1&g=1&en=1&jp=0&es=0&fr=0&kr=0&de=0&ru=0&page=" + p;
  return imhLatestCards(http.get(url), url);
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
    data.title = el.find("h1").text() || "";
    data.alternativeTitle = el.find(".subtitle").text() || "";
    data.img = proxy.cors(el.find("img.lazy").eq(0).attr("data-src") || "");
    data.alternativeTitle = el.find("h2.title").text() || "";
    if (data.alternativeTitle.length > 0) {
      data.desc = "\nAlternative Name:\n" + data.alternativeTitle;
    }
    var langHref = (el.find("li:Contains('Languages:') a").eq(0).attr("href") || "").trim();
    data.desc += "\nLanguage:\n" + langHref.split("/language/").join("").split("/").join("");
    data.desc += "\n" + (el.find("li.pages").text() || "");
    data.desc += "\n" + (el.find("li.posted").text() || "");
    el.find("span:contains('Artists:')").nextAll().each(function (j, s) {
      var nm = (s.text() || "").replace(/[0-9]+/g, "").trim();
      data.artists.push({ name: nm, slug: nm });
    });
    el.find("span:contains('Tags:')").nextAll().each(function (j, s) {
      var nm = (s.text() || "").replace(/[0-9]+/g, "").trim();
      data.tags.push({ name: nm, slug: nm });
    });
    data.chapters.push({
      ch: "1", title: data.title, by: "",
      createdAt: String(el.find("li.posted").text() || "").split("Posted: ").join(""),
      chId: el.find(".gthumb a").eq(0).attr("href") || "",
      url: pageUrl
    });
  });
  return data;
}

function imhExtractJson(s) {
  var pre = "$.parseJSON('", suf = "');";
  s = String(s || "");
  var a = s.indexOf(pre);
  if (a < 0) return "";
  a += pre.length;
  var b = s.indexOf(suf, a);
  if (b < 0) return "";
  return s.substring(a, b).trim();
}

function imhExt(code) {
  if (code === "p") return "png";
  if (code === "b") return "bmp";
  if (code === "g") return "gif";
  if (code === "w") return "webp";
  return "jpg";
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
    data.title = el.find("h1").text() || "";
    var raw = imhExtractJson(el.find("script:contains('parseJSON')").text() || "");
    if (raw === "") return;
    var parsed = null;
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      return;
    }
    var host = "";
    var hm = String(el.find("img.lazy").eq(0).attr("data-src") || "").match(/^(?:https?:)?\/\/([^\/]+)/);
    if (hm) host = hm[1];
    var gId = el.find('input[name="load_id"]').attr("value") || "";
    var imgDir = el.find('input[name="load_dir"]').attr("value") || "";
    var keys = [];
    for (var k in parsed) {
      if (!Object.prototype.hasOwnProperty.call(parsed, k)) continue;
      var n = parseInt(k, 10);
      if (!isNaN(n)) keys.push(n);
    }
    keys.sort(function (x, y) { return x - y; });
    for (var j = 0; j < keys.length; j++) {
      var idx = keys[j];
      var value = parsed[String(idx)];
      if (value === undefined || value === null) value = "";
      var clean = String(value).replace(/^"|"$/g, "");
      var parts = clean.split(",");
      if (parts.length < 1) continue;
      var ext = imhExt(parts[0].charAt(0));
      data.read.push({
        img: "https://" + host + "/" + imgDir + "/" + gId + "/" + idx + "." + ext,
        readId: String(idx)
      });
    }
  });
  return data;
}

function filterValues() {
  return [
    {
      name: "Sort by",
      key: "sort",
      placeholder: "Select Sort",
      type: "select",
      values: [
        { name: "Latest", slug: "latest" },
        { name: "Popular", slug: "popular" },
        { name: "Downloaded", slug: "downloaded" },
        { name: "Top Rated", slug: "top-rated" }
      ]
    },
    {
      name: "Types",
      key: "types",
      type: "multi-select-checkbox",
      values: [
        { name: "Manga", slug: "manga" },
        { name: "Doujin", slug: "doujin" },
        { name: "Western", slug: "western" },
        { name: "Image Set", slug: "image" },
        { name: "Artist CG", slug: "artist" },
        { name: "Game CG", slug: "game" }
      ]
    },
    {
      name: "Language",
      key: "lang",
      type: "multi-select-checkbox",
      values: [
        { name: "English", slug: "en" },
        { name: "Japanese", slug: "jp" },
        { name: "Spanish", slug: "es" },
        { name: "French", slug: "fr" },
        { name: "Korean", slug: "kr" }
      ]
    },
    { type: "separator" },
    { name: "Separate tags with commas (,)", type: "header" },
    { name: "Tag", key: "tag", placeholder: "use a comma (,) after each tag...", type: "input" }
  ];
}

function filter(q, page, params) {
  params = params || {};
  var sort = String(params.sort || "");
  var types = String(params.types || "");
  var lang = String(params.lang || "");
  var lt = "1";
  if (sort === "popular") lt = "0";
  var pp = "0";
  if (sort === "popular") pp = "1";
  var dl = "0";
  if (sort === "downloaded") dl = "1";
  var tr = "0";
  if (sort === "top-rated") tr = "1";
  var m = "1";
  if (types.indexOf("manga") >= 0) m = "1";
  var d = "0";
  if (types.indexOf("doujin") >= 0) d = "1";
  var w = "0";
  if (types.indexOf("western") >= 0) w = "1";
  var im = "0";
  if (types.indexOf("image") >= 0) im = "1";
  var a = "0";
  if (types.indexOf("artist") >= 0) a = "1";
  var g = "0";
  if (types.indexOf("game") >= 0) g = "1";
  var en = "1";
  if (lang.indexOf("en") >= 0) en = "1";
  var jp = "0";
  if (lang.indexOf("jp") >= 0) jp = "1";
  var es = "0";
  if (lang.indexOf("es") >= 0) es = "1";
  var fr = "0";
  if (lang.indexOf("fr") >= 0) fr = "1";
  var kr = "0";
  if (lang.indexOf("kr") >= 0) kr = "1";
  var tags = "";
  if (String(params.tag || "") !== "") {
    tags = String(params.tag).split(",").map(function (t) {
      return "%2Btag%3A\"" + String(t).trim() + "\"";
    }).join("+");
  }
  var p = (page === undefined || page === null || String(page) === "") ? "" : String(page);
  var url = BASE_URL + "/advsearch/?lt=" + lt + "&pp=" + pp + "&m=" + m + "&d=" + d + "&w=" + w +
    "&i=" + im + "&a=" + a + "&g=" + g + "&apply=Search&en=" + en + "&jp=" + jp + "&es=" + es +
    "&fr=" + fr + "&kr=" + kr + "&de=0&ru=0&dl=" + dl + "&tr=" + tr + "&page=" + p + "&key=" + tags;
  var body = http.get(url);
  if (!body) return null;
  var out = [];
  load(body)("div.thumbnail").each(function (i, el) {
    var href = el.find(".caption > a").attr("href") || "";
    out.push({
      title: (el.find(".caption > a").text() || "").trim(),
      source: SOURCE_ID,
      img: proxy.cors(el.find(".inner_thumb > a > img").attr("data-src") || ""),
      slug: href,
      url: imhAbs(href, url)
    });
  });
  return out;
}
