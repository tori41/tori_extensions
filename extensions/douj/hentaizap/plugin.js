// HentaiZap plugin for Tori API (goja host).
// Ported from tori_api/controllers/douj/hentaizap.go.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Notes: latest/info/search/filter skip TLS verification in Go
// (CollyScraperInsecure), mirrored with {insecure: true}; read uses the
// plain scraper. Images are raw upstream URLs (Go returns them unproxied).
// Read rebuilds page URLs from the $.parseJSON gallery payload, same scheme
// as hentaifox. Parse failures return whatever was collected, never throw.

var HZ_INSECURE = { insecure: true };

function hzExtractJson(s) {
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

function hzHost(src) {
  var m = String(src || "").match(/^(?:https?:)?\/\/([^\/]+)/);
  return m ? m[1] : "";
}

function hzExt(code) {
  switch (code) {
    case "p": return "png";
    case "b": return "bmp";
    case "g": return "gif";
    case "w": return "webp";
    default: return "jpg";
  }
}

function hzCards(body) {
  var out = [];
  if (!body) return out;
  var doc = load(body);
  doc("div.thumb").each(function (i, el) {
    var href = el.find("h2 a").attr("href") || "";
    out.push({
      title: (el.find("h2 a").text() || "").trim(),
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
  var url = BASE_URL + "/search/?filter=yes&lt=1&m=1&d=1&w=1&i=1&a=1&g=1&en=1&de=1&ru=1&page=" + p;
  return hzCards(http.get(url, HZ_INSECURE));
}

function search(q, page, sort, limit) {
  var s = String(q === undefined || q === null ? "" : q).split(" ").join("+");
  return hzCards(http.get(BASE_URL + "/search/?key=" + s, HZ_INSECURE));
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
  var body = http.get(pageUrl, HZ_INSECURE);
  if (!body) return data;
  var doc = load(body);
  doc("body").each(function (i, el) {
    data.title = (el.find("h1").text() || "").trim();
    data.img = el.find("div.gp_cover img").attr("data-src") || "";
    data.desc = "Alternative Name:\n" + data.title + "\n" + data.alternativeTitle;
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
    var host = hzHost(el.find("div.gp_cover img").attr("data-src") || "");
    var gId = el.find('input[name="load_id"]').attr("value") || "";
    var imgDir = el.find('input[name="load_dir"]').attr("value") || "";
    var raw = null;
    try {
      raw = JSON.parse(hzExtractJson(el.find("script:contains('parseJSON')").text() || ""));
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
      var imgUrl = "https://" + host + "/" + imgDir + "/" + gId + "/" + idx + "." + hzExt(parts[0].charAt(0));
      data.read.push({ img: imgUrl, readId: String(idx) });
    });
  });
  return data;
}

var HZ_FILTER_VALUES = [
  {
    name: "Sort",
    key: "sort",
    placeholder: "Select Sort",
    type: "select",
    values: [
      { name: "Popular", slug: "popular" },
      { name: "Latest", slug: "latest" }
    ]
  },
  {
    name: "Tags",
    key: "tags",
    placeholder: "milf,vanilla",
    type: "input"
  }
];

function filterValues() {
  return HZ_FILTER_VALUES;
}

function filter(q, page, params) {
  params = params || {};
  var p = (page === undefined || page === null) ? "" : String(page);
  var tag = params.tags === undefined || params.tags === null ? "" : String(params.tags);
  var sort = params.sort === undefined || params.sort === null ? "" : String(params.sort);
  var url = sort === "latest"
    ? BASE_URL + "/tag/" + tag + "/?page=" + p
    : BASE_URL + "/tag/" + tag + "/popular/?page=" + p;
  return hzCards(http.get(url, HZ_INSECURE));
}
