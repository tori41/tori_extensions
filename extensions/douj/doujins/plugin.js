// Doujins plugin for Tori API (goja host).
// Ported from tori_api/controllers/douj/doujins.go.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Notes: latest is a JSON API (folders?start=&end=); the window math mirrors
// getLatestPageUrl (UTC midnight tomorrow, minus 7*(page-1) days; page "" parses
// as 0 verbatim). search scrapes the thumbnail-doujin card selector. filter()
// ports NhentaiFilter, NOT DoujinsFilter: the Go routes map
// /douj/doujins/filter to douj.NhentaiFilter (see routes/douj/doujins.go),
// so legacy behavior returns nhentai results — preserved verbatim below.
// Images ride proxy.image with referer BASE_URL + "/"
// (bridge appends &source= — documented no-op).

function djLatestUrl(page) {
  var p = parseInt(page, 10);
  if (isNaN(p)) p = 0;
  var now = new Date();
  var end = Math.floor(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1) / 1000) - 7 * 86400 * (p - 1);
  var start = end - 7 * 86400;
  return BASE_URL + "/folders?start=" + start + "&end=" + end;
}

function djCards(body) {
  var out = [];
  load(body)('div[class="row"] div:not(.premium-folder) div.thumbnail-doujin a').each(function (i, el) {
    var href = el.attr("href") || "";
    out.push({
      title: (el.find("div.text").text() || "").trim(),
      source: SOURCE_ID,
      img: proxy.image(el.find("img").attr("src") || "", BASE_URL + "/"),
      slug: href,
      url: href.indexOf("http") === 0 ? href : BASE_URL + href
    });
  });
  return out;
}

function latest(page, sort, limit) {
  var body = http.get(djLatestUrl(page));
  if (!body) return null;
  var parsed;
  try {
    parsed = JSON.parse(body);
  } catch (e) {
    return null;
  }
  var out = [];
  ((parsed && parsed.folders) || []).forEach(function (item) {
    out.push({
      title: item.name || "",
      source: SOURCE_ID,
      img: proxy.image(item.thumbnail || "", BASE_URL + "/"),
      slug: item.link || "",
      url: BASE_URL + (item.link || "")
    });
  });
  return out;
}

function search(q, page, sort, limit) {
  var p = (page === undefined || page === null) ? "" : String(page);
  var body = http.get(BASE_URL + "/searches?words=" + String(q || "") + "&page=" + p + "&sort=-cached_views");
  if (!body) return null;
  return djCards(body);
}

function info(slug, page, limit) {
  slug = String(slug || "");
  var pageUrl = BASE_URL + slug;
  var body = http.get(pageUrl);
  if (!body) return null;
  var data = {
    title: "", img: "", desc: "", slug: slug, source: SOURCE_ID,
    alternativeTitle: "", year: "", status: "", type: "", url: pageUrl,
    rating: "N/A", artists: [], country: "", tags: [], chapters: [],
    totalChapters: 0, totalPages: 0, currentPage: 0
  };
  load(body)("body").each(function (i, el) {
    data.title = el.find("div.folder-title a").eq(-1).text() || "";
    data.img = proxy.image(el.find('img[class="doujin active"]').attr("data-thumb") || "", BASE_URL + "/");
    data.year = ((el.find("div:contains('Translated by:')").nextFiltered("div").text() || "").trim().split(" •"))[0] || "";
    el.find("div.gallery-artist a").each(function (j, s) {
      data.artists.push({ name: s.text() || "", slug: s.text() || "" });
    });
    el.find("li.tag-area a").each(function (j, s) {
      data.tags.push({ name: s.text() || "", slug: s.text() || "" });
    });
    var by = ((el.find("div.gallery-artist").parent().nextFiltered("div").text() || "").trim().split("Translated by: ").join(""));
    data.chapters.push({
      ch: "1", title: data.title, by: by, createdAt: data.year,
      chId: slug, url: pageUrl
    });
  });
  return data;
}

function read(id, slug) {
  slug = String(slug || "");
  var url = BASE_URL + slug;
  var body = http.get(url);
  if (!body) return null;
  var data = {
    title: "", slug: slug, ch: "1", source: SOURCE_ID, url: url,
    prev: null, next: null, read: []
  };
  load(body)("html").each(function (i, el) {
    data.title = el.find("div.folder-title a").eq(-1).text() || "";
    el.find("img.doujin").each(function (j, s) {
      data.read.push({
        img: proxy.image(s.attr("data-file") || "", BASE_URL + "/"),
        readId: String(j + 1)
      });
    });
  });
  return data;
}

// Legacy quirk: Go routes/douj/doujins.go maps /douj/doujins/filter to
// NhentaiFilter (copy-paste in the Go routes), so the legacy endpoint
// returns nhentai results. Preserved verbatim — source stays "nhentai".
var NHENTAI = "https://nhentai.net";

function djNhAbs(href, pageUrl) {
  href = String(href || "").trim();
  if (href === "") return "";
  if (/^https?:\/\//i.test(href)) return href;
  if (href.indexOf("//") === 0) return "https:" + href;
  var m = String(pageUrl || "").match(/^(https?:\/\/[^\/]+)/);
  var origin = m ? m[1] : NHENTAI;
  if (href.charAt(0) === "/") return origin + href;
  return origin + "/" + href;
}

function filter(q, page, params) {
  params = params || {};
  var p = (page === undefined || page === null) ? "" : String(page);
  var url = NHENTAI + "/search/?q=" + String(params.tags || "").split(",").join("+") + "+" +
    String(params.lang || "").split(",").join("+") + "&page=" + p + "&sort=" + String(params.sort || "");
  var body = http.get(url);
  if (!body) return null;
  var out = [];
  load(body)("div.gallery > a").each(function (i, el) {
    var href = el.attr("href") || "";
    out.push({
      title: (el.find("div.caption").text() || "").trim(),
      source: "nhentai",
      img: proxy.image(el.find("img").attr("src") || "", NHENTAI + "/", "nhentai"),
      slug: href,
      url: djNhAbs(href, url)
    });
  });
  return out;
}
