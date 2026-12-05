// HentaiEnvy plugin for Tori API (goja host).
// Ported from tori_api/controllers/douj/hentaienvy.go.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Notes: latest/info/search skip TLS verification in Go
// (CollyScraperInsecure), mirrored with {insecure: true}; read and filter
// use the plain scraper. Images are raw upstream URLs (Go returns them
// unproxied). Cards with an empty title are skipped, verbatim. Read
// rebuilds page URLs from the $.parseJSON gallery payload, same scheme as
// hentaifox. In filter, `m` and `en` are always "1" in Go (the Contains
// branches assign the same value) — kept verbatim; types/lang accept a
// string or an array (multi-select-checkbox UI).

var HE_INSECURE = { insecure: true };

function heExtractJson(s) {
  var pre = "$.parseJSON('";
  var suf = "');";
  var str = String(s || "");
  var i = str.indexOf(pre);
  if (i < 0) return "";
  var rest = str.slice(i + pre.length);
  var j = rest.indexOf(suf);
  if (j < 0) return "";
  return rest.slice(0, j).trim();
}

function heHost(src) {
  var m = String(src || "").match(/^(?:https?:)?\/\/([^\/]+)/);
  return m ? m[1] : "";
}

function heExt(code) {
  switch (code) {
    case "p": return "png";
    case "b": return "bmp";
    case "g": return "gif";
    case "w": return "webp";
    default: return "jpg";
  }
}

function heHas(v, sub) {
  if (v === undefined || v === null) return false;
  var s = Array.isArray(v) ? v.join(",") : String(v);
  return s.indexOf(sub) >= 0;
}

function hePages(text) {
  var m = String(text || "").match(/\d+/);
  return m ? m[0] : "";
}

function heTagKey(v) {
  if (v === undefined || v === null) return "";
  var list = Array.isArray(v) ? v.slice() : String(v).split(",");
  var enc = [];
  list.forEach(function (t) {
    var x = String(t).trim();
    if (x !== "") enc.push('%2Btag%3A"' + x + '"');
  });
  return enc.join("+");
}

function heCards(body) {
  var out = [];
  if (!body) return out;
  var doc = load(body);
  doc("div.thumb a").each(function (i, el) {
    var title = (el.find("div.title").text() || "").trim();
    if (title === "") return;
    var href = el.attr("href") || "";
    out.push({
      title: title,
      img: el.find("img").attr("data-src") || "",
      slug: href,
      source: SOURCE_ID,
      url: BASE_URL + href
    });
  });
  return out;
}

function latest(page, sort, limit) {
  var p = (page === undefined || page === null) ? "" : String(page);
  return heCards(http.get(BASE_URL + "/language/english/?page=" + p, HE_INSECURE));
}

function search(q, page, sort, limit) {
  var p = (page === undefined || page === null) ? "" : String(page);
  var s = String(q === undefined || q === null ? "" : q).split(" ").join("+");
  return heCards(http.get(BASE_URL + "/search/?s_key=" + s + "&page=" + p, HE_INSECURE));
}

function info(slug, page, limit) {
  slug = String(slug === undefined || slug === null ? "" : slug);
  var pageUrl = BASE_URL + slug;
  var data = {
    title: "", img: "", desc: "", slug: slug, source: SOURCE_ID,
    alternativeTitle: "", year: "", status: "", type: "", url: pageUrl,
    rating: "N/A", artists: [], country: "", tags: [], chapters: [],
    totalChapters: 0, totalPages: 0, currentPage: 0
  };
  var body = http.get(pageUrl, HE_INSECURE);
  if (!body) return data;
  var doc = load(body);
  doc("body").each(function (i, el) {
    data.title = (el.find("h1").text() || "").trim();
    data.img = el.find("div.gt_left img").attr("data-src") || "";
    data.desc = "Pages: " + hePages(el.find("span:contains('Pages:')").parent().text() || "") + "\n" +
      "Alternative Name:\n" + data.title + "\n" + data.alternativeTitle;
    el.find("span:contains('Artists:')").nextAll("li").each(function (j, s) {
      var n = (s.text() || "").trim().replace(/\d+/g, "");
      data.artists.push({ name: n, slug: n });
    });
    el.find("span:contains('Tags:')").nextAll("li").each(function (j, s) {
      var t = (s.text() || "").trim().replace(/\d+/g, "");
      data.tags.push({ name: t, slug: t });
    });
    data.chapters.push({
      ch: "1",
      title: "",
      by: "",
      createdAt: "",
      chId: data.slug,
      url: pageUrl
    });
  });
  return data;
}

function read(id, slug) {
  slug = String(slug === undefined || slug === null ? "" : slug);
  var pageUrl = BASE_URL + slug;
  var data = {
    source: SOURCE_ID, url: pageUrl, ch: "1", slug: slug, title: "",
    prev: null, next: null, read: []
  };
  var body = http.get(pageUrl);
  if (!body) return data;
  var doc = load(body);
  doc("html").each(function (i, el) {
    data.title = (el.find("h1").text() || "").trim();
    var host = heHost(el.find("div.gt_left img").attr("data-src") || "");
    var gId = el.find('input[name="load_id"]').attr("value") || "";
    var imgDir = el.find('input[name="load_dir"]').attr("value") || "";
    var raw = null;
    try {
      raw = JSON.parse(heExtractJson(el.find("script:contains('parseJSON')").text() || ""));
    } catch (e) {
      raw = null;
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
    var keys = [];
    Object.keys(raw).forEach(function (k) {
      if (/^[+-]?[0-9]+$/.test(k)) keys.push(parseInt(k, 10));
    });
    keys.sort(function (a, b) { return a - b; });
    keys.forEach(function (idx) {
      var cleanValue = String(raw[String(idx)]).replace(/^"+|"+$/g, "");
      var parts = cleanValue.split(",");
      if (parts.length < 1) return;
      var imgUrl = "https://" + host + "/" + imgDir + "/" + gId + "/" + idx + "." + heExt(parts[0].charAt(0));
      data.read.push({ img: imgUrl, readId: String(idx) });
    });
  });
  return data;
}

var HE_FILTER_VALUES = [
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
  {
    name: "Tag",
    key: "tag",
    placeholder: "use a comma (,) after each tag...",
    type: "input"
  }
];

function filterValues() {
  return HE_FILTER_VALUES;
}

function filter(q, page, params) {
  params = params || {};
  var sort = params.sort === undefined || params.sort === null ? "" : String(params.sort);
  var types = params.types;
  var lang = params.lang;
  var lt = sort === "popular" ? "0" : "1";
  var pp = sort === "popular" ? "1" : "0";
  var dl = sort === "downloaded" ? "1" : "0";
  var tr = sort === "top-rated" ? "1" : "0";
  var m = "1";
  if (heHas(types, "manga")) m = "1";
  var d = heHas(types, "doujin") ? "1" : "0";
  var w = heHas(types, "western") ? "1" : "0";
  var im = heHas(types, "image") ? "1" : "0";
  var a = heHas(types, "artist") ? "1" : "0";
  var g = heHas(types, "game") ? "1" : "0";
  var en = "1";
  if (heHas(lang, "en")) en = "1";
  var jp = heHas(lang, "jp") ? "1" : "0";
  var es = heHas(lang, "es") ? "1" : "0";
  var fr = heHas(lang, "fr") ? "1" : "0";
  var kr = heHas(lang, "kr") ? "1" : "0";
  var p = (page === undefined || page === null) ? "" : String(page);
  var url = BASE_URL + "/advanced-search/?lt=" + lt + "&pp=" + pp + "&m=" + m + "&d=" + d +
    "&w=" + w + "&i=" + im + "&a=" + a + "&g=" + g + "&en=" + en + "&jp=" + jp +
    "&es=" + es + "&fr=" + fr + "&kr=" + kr + "&de=0&ru=0&dl=" + dl + "&tr=" + tr +
    "&page=" + p + "&key=" + heTagKey(params.tag);
  return heCards(http.get(url));
}
