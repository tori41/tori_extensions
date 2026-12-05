// Doujindesu plugin for Tori API (goja host).
// Ported from tori_api/controllers/douj/doujindesu.go.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Notes: latest/search are DOM scrapes with RAW (unproxied) card images,
// verbatim. Search maps spaces to "+". Read uses ?id= (chId): two-step fetch —
// page HTML for title/prev/next + main#reader data-id, then POST to
// themes/ajax/ch.php with x-requested-with/XMLHttpRequest + urlencoded
// Content-Type + Referer + Origin headers; the returned HTML fragment is
// parsed with load() and images ride proxy.image(src, BASE_URL).

function ddLatestUrl(page) {
  var p = (page === undefined || page === null) ? "" : String(page);
  return BASE_URL + "/page/" + p + "/?type=Doujinshi";
}

function ddSearchUrl(q, page) {
  var p = (page === undefined || page === null) ? "" : String(page);
  return BASE_URL + "/page/" + p + "/?s=" + String(q || "").split(" ").join("+");
}

function ddCards(body) {
  var out = [];
  load(body)("article.entry").each(function (i, el) {
    var href = el.find("a").eq(0).attr("href") || "";
    out.push({
      title: (el.find("h3.title span").text() || "").trim(),
      source: SOURCE_ID,
      img: el.find("img").attr("src") || "",
      slug: href,
      url: BASE_URL + href
    });
  });
  return out;
}

function latest(page, sort, limit) {
  var body = http.get(ddLatestUrl(page));
  if (!body) return null;
  return ddCards(body);
}

function search(q, page, sort, limit) {
  var body = http.get(ddSearchUrl(q, page));
  if (!body) return null;
  return ddCards(body);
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
    data.title = el.find("h1.title").text() || "";
    data.img = el.find("figure.thumbnail a img").eq(0).attr("src") || "";
    data.alternativeTitle = el.find("span.alter i").text() || "";
    data.desc += "\nStatus: " + (el.find("td:Contains('Status')").next().text() || "").trim();
    data.desc += "\nType: " + (el.find("td:Contains('Type')").next().text() || "").trim();
    data.desc += "\nSeries: " + (el.find("td:Contains('Series')").next().text() || "").trim();
    if (data.alternativeTitle.length > 0) {
      data.desc += "\n\nAlternative Name:\n" + data.alternativeTitle;
    }
    data.year = (el.find("td:Contains('Created Date')").next().text() || "").trim();
    el.find("td:Contains('Author')").next().each(function (j, s) {
      data.artists.push({ name: (s.text() || "").trim(), slug: (s.text() || "").trim() });
    });
    el.find("div.tags a").each(function (j, s) {
      data.tags.push({ name: (s.text() || "").trim(), slug: (s.text() || "").trim() });
    });
    el.find("div.bxcl ul li").each(function (j, s) {
      var href = s.find("span.lchx a").attr("href") || "";
      data.chapters.push({
        ch: (s.find("chapter").text() || "").trim(),
        title: (s.find("span.lchx a").text() || "").trim(),
        by: "",
        createdAt: (s.find("span.date").text() || "").trim(),
        chId: href,
        url: BASE_URL + href
      });
    });
  });
  return data;
}

function read(id, slug) {
  var chId = (id === undefined || id === null) ? "" : String(id);
  var pageUrl = BASE_URL + chId;
  var body = http.get(pageUrl);
  if (!body) return null;
  var data = {
    title: "", slug: String(slug || ""), ch: "1", source: SOURCE_ID,
    url: pageUrl, prev: null, next: null, read: []
  };
  load(body)("html").each(function (i, el) {
    data.title = el.find("h1").text() || "";
    var prev = el.find('a[title="Previous Chapter"]').attr("href") || "";
    if (prev !== "") {
      data.prev = { ch: "", title: "", by: "", createdAt: "", chId: prev, url: BASE_URL + prev };
    }
    var next = el.find('a[title="Next Chapter"]').attr("href") || "";
    if (next !== "") {
      data.next = { ch: "", title: "", by: "", createdAt: "", chId: next, url: BASE_URL + next };
    }
    var gid = el.find("main#reader").attr("data-id") || "";
    var ajax = http.post(BASE_URL + "/themes/ajax/ch.php", "id=" + gid, {
      headers: {
        "x-requested-with": "XMLHttpRequest",
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        "Referer": pageUrl,
        "Origin": BASE_URL
      }
    });
    if (!ajax) return;
    load(ajax)("img").each(function (j, s) {
      data.read.push({
        img: proxy.image(s.attr("src") || "", BASE_URL),
        readId: String(j + 1)
      });
    });
  });
  return data;
}
