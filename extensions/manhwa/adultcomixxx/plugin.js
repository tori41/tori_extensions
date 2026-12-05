// AdultComixxx plugin for Tori API (goja host).
// Ported from tori_api/controllers/manhwa/adultcomixxx.go.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Notes: latest uses a different card selector on page 1 vs later pages
// (verbatim); read prev/next come from onclick attrs with triple-strip.

function acxImg(el) {
  var img = el.find("img");
  var v = (img.attr("data-lazy-src") || "").trim();
  if (v === "") v = (img.attr("src") || "").trim();
  return v;
}

function acxCards(body, sel) {
  var out = [];
  if (!body) return out;
  load(body)(sel).each(function (i, el) {
    var href = el.attr("href") || "";
    out.push({
      title: (el.find("span.postitemtitle").text() || "").trim(),
      source: SOURCE_ID,
      img: acxImg(el),
      slug: String(href).split(BASE_URL).join(""),
      url: href
    });
  });
  return out;
}

function latest(page) {
  var p = (page === undefined || page === null || page === "") ? "" : String(page);
  var body = http.get(BASE_URL + "/page/" + p + "/");
  if (p === "1") return acxCards(body, "div.newpost div.allposts div a");
  return acxCards(body, "div.postitem a");
}

function search(query, page) {
  var p = (page === undefined || page === null || page === "") ? "" : String(page);
  var body = http.get(BASE_URL + "/page/" + p + "/?s=" + utils.encode(String(query || "")));
  return acxCards(body, "div.postitem a");
}

function info(slug) {
  slug = String(slug || "");
  var pageUrl = BASE_URL + slug;
  var data = {
    title: "", img: "", desc: "", slug: slug, source: SOURCE_ID,
    alternativeTitle: "", year: "", status: "", type: "", url: pageUrl,
    rating: "N/A", artists: [], country: "", tags: [], chapters: [],
    totalChapters: 0, totalPages: 0, currentPage: 0
  };
  var body = http.get(pageUrl);
  if (!body) return data;
  load(body)("body").each(function (i, el) {
    data.title = el.find("h1").text() || "";
    data.img = el.find("div.poster img").attr("src") || "";
    try {
      data.desc = (el.find("div.moreinfo").nextFiltered("p").text() || "").trim();
    } catch (e) { data.desc = ""; }
    data.year = el.find("span:contains('Release')").parent().next().text() || "";
    el.find("span:contains('Author')").parent().next().childrenFiltered("a").each(function (j, s) {
      data.artists.push({ name: s.text() || "", slug: s.text() || "" });
    });
    el.find("span:contains('Genre')").parent().next().childrenFiltered("a").each(function (j, s) {
      data.tags.push({ name: s.text() || "", slug: s.text() || "" });
    });
    el.find("div#chapterslist a").each(function (j, s) {
      var href = s.attr("href") || "";
      data.chapters.push({
        ch: ((s.text() || "").replace(/Chapter /g, "")).trim(),
        title: "", by: "", createdAt: "",
        chId: String(href).split(BASE_URL).join(""),
        url: href
      });
    });
    data.chapters.reverse();
  });
  return data;
}

function acxStripOnclick(v) {
  return String(v || "").split(BASE_URL).join("").split("location.href='").join("").split("'").join("");
}

function read(id, slug) {
  var targetUrl = BASE_URL + String(id || "");
  var data = {
    title: "", slug: String(slug || ""), ch: "", url: targetUrl,
    source: SOURCE_ID, prev: null, next: null, read: []
  };
  var body = http.get(targetUrl);
  if (!body) return data;
  load(body)("body").each(function (i, el) {
    data.title = (el.find("div.ttbot p").eq(0).text() || "").trim();
    data.ch = ((el.find("li.chaptertext").text() || "").replace(/Chapter /g, "")).trim();
    var prev = "";
    try {
      prev = acxStripOnclick(el.find("li.chaptertext").prevFiltered("li").children().attr("onclick") || "");
    } catch (e) { prev = ""; }
    var next = "";
    try {
      next = acxStripOnclick(el.find("li.chaptertext").nextFiltered("li").children().attr("onclick") || "");
    } catch (e) { next = ""; }
    if (prev !== "") data.prev = { ch: "", title: "", by: "", createdAt: "", chId: prev, url: "" };
    if (next !== "") data.next = { ch: "", title: "", by: "", createdAt: "", chId: next, url: "" };
    el.find("div.page-break img").each(function (j, s) {
      var img = (s.attr("data-lazy-src") || "").trim();
      if (img === "") img = (s.attr("src") || "").trim();
      data.read.push({ img: img, readId: String(j + 1) });
    });
  });
  return data;
}
