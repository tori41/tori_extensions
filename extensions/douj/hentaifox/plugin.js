// HentaiFox plugin for Tori API (goja host).
// Ported from tori_api/controllers/douj/hentaifox.go.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Notes: latest uses /page/2 only when page == 2, /pag/N otherwise (verbatim;
// a missing/bad page behaves like Go's failed Atoi, i.e. 0). Card and cover
// images are raw upstream URLs (Go returns them unproxied here). Read
// rebuilds page URLs from the $.parseJSON gallery payload: the first char of
// each value is a format code (p/b/g/w -> png/bmp/gif/webp, else jpg).
// Parse failures return whatever was collected, never throw.

function hfPage(v) {
  var s = String(v === undefined || v === null ? "" : v);
  if (!/^[+-]?[0-9]+$/.test(s)) return 0;
  return parseInt(s, 10);
}

function hfExtractJson(s) {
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

function hfHost(src) {
  var m = String(src || "").match(/^(?:https?:)?\/\/([^\/]+)/);
  return m ? m[1] : "";
}

function hfExt(code) {
  switch (code) {
    case "p": return "png";
    case "b": return "bmp";
    case "g": return "gif";
    case "w": return "webp";
    default: return "jpg";
  }
}

function hfAbs(href) {
  href = String(href || "");
  if (href === "") return "";
  if (/^https?:\/\//.test(href)) return href;
  if (href.charAt(0) === "/") return BASE_URL + href;
  return BASE_URL + "/" + href;
}

function hfSlug(href) {
  return String(href || "").split("/gallery/").join("").split("/").join("");
}

function hfCards(body) {
  var out = [];
  if (!body) return out;
  var doc = load(body);
  doc("div.lc_galleries div.thumb").each(function (i, el) {
    var link = el.find("h2.g_title a");
    var href = link.attr("href") || "";
    out.push({
      title: link.text() || "",
      img: el.find("div.inner_thumb a img").attr("data-src") || "",
      slug: hfSlug(href),
      source: SOURCE_ID,
      url: hfAbs(href)
    });
  });
  return out;
}

function latest(page, sort, limit) {
  var p = hfPage(page);
  var url = p === 2 ? BASE_URL + "/page/" + p : BASE_URL + "/pag/" + p;
  return hfCards(http.get(url));
}

function search(q, page, sort, limit) {
  var p = hfPage(page);
  var s = utils.encode(String(q === undefined || q === null ? "" : q));
  return hfCards(http.get(BASE_URL + "/search/?q=" + s + "&page=" + p));
}

function info(slug, page, limit) {
  slug = String(slug === undefined || slug === null ? "" : slug);
  var pageUrl = BASE_URL + "/gallery/" + slug;
  var data = {
    title: "", img: "", desc: "", slug: slug, source: SOURCE_ID,
    alternativeTitle: "", year: "", status: "", type: "", url: pageUrl,
    rating: "N/A", artists: [], country: "", tags: [], chapters: [],
    totalChapters: 0, totalPages: 0, currentPage: 0
  };
  var body = http.get(pageUrl);
  if (!body) return data;
  var doc = load(body);
  doc("body").each(function (i, el) {
    data.title = el.find("div.info h1").text() || "";
    data.img = el.find("div.cover img").attr("src") || "";
    var posted = (el.find("div.info span.i_text").last().text() || "").replace("Posted: ", "");
    data.year = posted;
    data.rating = (el.find("button#thumbs_up").text() || "").trim();
    var langHref = el.find("ul.languages li a").attr("href") || "";
    data.desc = "Language: " + String(langHref).trim().split("/language/").join("").split("/").join("") + "\n" +
      (el.find("span.pages").eq(0).text() || "").trim() +
      "\nAlternative Name:\n" + data.title;
    el.find("ul.artists li a").each(function (j, s) {
      var n = (s.text() || "").trim();
      data.artists.push({ name: n, slug: n.replace(/\d+/g, "") });
    });
    el.find("ul.tags li a").each(function (j, s) {
      var t = String(s.text() || "").replace(/\d+/g, "");
      data.tags.push({ name: t, slug: t });
    });
    data.chapters.push({
      ch: "1",
      title: "",
      by: String(el.find("ul.artists > li > a").text() || "").replace(/\d+/g, ""),
      createdAt: posted,
      chId: el.find("a.g_button").attr("href") || "",
      url: hfAbs(el.find("a.g_button").attr("href") || "")
    });
  });
  return data;
}

function read(id, slug) {
  slug = String(slug === undefined || slug === null ? "" : slug);
  var pageUrl = BASE_URL + "/gallery/" + slug;
  var data = {
    source: SOURCE_ID, url: pageUrl, ch: "1", slug: slug, title: "",
    prev: null, next: null, read: []
  };
  var body = http.get(pageUrl);
  if (!body) return data;
  var doc = load(body);
  doc("html").each(function (i, el) {
    data.title = el.find("div.info h1").text() || "";
    var host = hfHost(el.find("div.cover img").attr("src") || "");
    var gId = el.find('input[name="load_id"]').attr("value") || "";
    var imgDir = el.find('input[name="load_dir"]').attr("value") || "";
    var raw = null;
    try {
      raw = JSON.parse(hfExtractJson(el.find("script:contains('parseJSON')").text() || ""));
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
      var imgUrl = "https://" + host + "/" + imgDir + "/" + gId + "/" + idx + "." + hfExt(parts[0].charAt(0));
      data.read.push({ img: imgUrl, readId: String(idx) });
    });
  });
  return data;
}

var HF_FILTER_VALUES = [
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
  return HF_FILTER_VALUES;
}

function filter(q, page, params) {
  params = params || {};
  var p = hfPage(page);
  var tag = params.tags === undefined || params.tags === null ? "" : String(params.tags);
  var sort = params.sort === undefined || params.sort === null ? "" : String(params.sort);
  var url = sort === "latest"
    ? BASE_URL + "/tag/" + tag + "/pag/" + p + "/"
    : BASE_URL + "/tag/" + tag + "/" + sort + "/pag/" + p + "/";
  return hfCards(http.get(url));
}
