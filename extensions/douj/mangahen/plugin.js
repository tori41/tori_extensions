// MangaHen plugin for Tori API (goja host).
// Ported from tori_api/controllers/douj/mangahen.go.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Notes: the Go controller const is https://gensura.net (manifest
// baseUrl follows it; sources.go lists https://manga-hen.com). Image URLs
// are raw absolute URLs (no image proxy, verbatim). Chapter lists from
// `ul li.my-1 a` reverse in place (Go: slices.Reverse); a gallery with no
// chapter list falls back to a single chapter. Read-image URLs strip
// every "-t" occurrence (Go: strings.ReplaceAll, verbatim). Upstream
// failures yield null (never throw).

function mhAbs(href, pageUrl) {
  href = String(href || "").trim();
  if (href === "") return "";
  if (/^https?:\/\//i.test(href)) return href;
  if (href.indexOf("//") === 0) return "https:" + href;
  var m = String(pageUrl || "").match(/^(https?:\/\/[^\/]+)/);
  var origin = m ? m[1] : BASE_URL;
  if (href.charAt(0) === "/") return origin + href;
  return origin + "/" + href;
}

function mhCards(body, pageUrl, sel) {
  var out = [];
  if (!body) return null;
  load(body)(sel).each(function (i, el) {
    var href = el.attr("href") || "";
    out.push({
      title: (el.find("h2.box-title").text() || "").trim(),
      source: SOURCE_ID,
      img: mhAbs(el.find("img.img-responsive").attr("src") || "", pageUrl),
      slug: href,
      url: mhAbs(href, pageUrl)
    });
  });
  return out;
}

function latest(page, sort, limit) {
  var p = (page === undefined || page === null || String(page) === "") ? "1" : String(page);
  var url = BASE_URL + "/newest/" + p + "/";
  return mhCards(http.get(url), url, 'a[class="text-base-content"]');
}

function search(q, page, sort, limit) {
  var p = (page === undefined || page === null || String(page) === "") ? "" : String(page);
  var url = BASE_URL + "/search/" + p + "/?q=" + String(q || "");
  return mhCards(http.get(url), url, 'a[class="visited:text-pink-900 text-white"]');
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
    data.title = el.find("h1.text-2xl").text() || "";
    data.img = mhAbs(el.find('img[class="w-96 m-auto"]').attr("src") || "", pageUrl);
    data.alternativeTitle = el.find("h2").eq(0).text() || "";
    data.type = el.find("td:contains('Categories:')").nextFiltered("td").children().text() || "";
    data.desc = "Details:\nPage: " + (el.find("td:contains('Pages:')").nextFiltered("td").children().text() || "") +
      "\nViews: " + (el.find("td:contains('Views:')").nextFiltered("td").children().text() || "") + "\n";
    data.desc += "Type: " + data.type;
    data.desc += "\n\nAlternative Title:\n " + data.title + "\n" + data.alternativeTitle;
    var authors = el.find("td:contains('Authors:')").nextFiltered("td").children().text() || "";
    el.find("td:contains('Authors:')").nextFiltered("td").children().each(function (j, s) {
      data.artists.push({ name: s.text() || "", slug: s.text() || "" });
    });
    el.find("td:contains('Tags:')").nextFiltered("td").children().each(function (j, s) {
      data.tags.push({ name: s.text() || "", slug: s.text() || "" });
    });
    el.find("ul li.my-1 a").each(function (j, s) {
      var href = s.attr("href") || "";
      data.chapters.push({
        ch: s.text() || "",
        title: "",
        createdAt: "",
        by: authors,
        chId: href,
        url: mhAbs(href, pageUrl)
      });
    });
    data.chapters.reverse();
    if (data.chapters.length === 0) {
      data.chapters.push({
        ch: "1", title: data.title, by: "",
        createdAt: "", chId: data.slug, url: pageUrl
      });
    }
  });
  return data;
}

function read(id, slug) {
  var rid = String(id || "");
  var targetUrl = BASE_URL + rid;
  var data = {
    title: "", slug: String(slug || ""), ch: "1", url: targetUrl,
    source: SOURCE_ID, prev: null, next: null, read: []
  };
  var body = http.get(targetUrl);
  if (!body) return null;
  load(body)("html").each(function (i, el) {
    data.title = el.find("h2.text-pink-600").text() || "";
    var prev = el.find('li[class="my-1 text-lg font-semibold"]').prevFiltered("li").children().attr("href") || "";
    if (prev.length > 1) data.prev = { ch: "", title: "", by: "", createdAt: "", chId: prev, url: "" };
    var next = el.find('li[class="my-1 text-lg font-semibold"]').nextFiltered("li").children().attr("href") || "";
    if (next.length > 1) data.next = { ch: "", title: "", by: "", createdAt: "", chId: next, url: "" };
    el.find("div.img-thumb a div img").each(function (j, s) {
      var img = mhAbs(s.attr("src") || "", targetUrl).split("-t").join("");
      data.read.push({ img: img, readId: (s.parent().text() || "").trim() });
    });
    el.find("div.lazy-img-thumb a div img").each(function (j, s) {
      var img = mhAbs(s.attr("data-src") || "", targetUrl).split("-t").join("");
      data.read.push({ img: img, readId: (s.parent().text() || "").trim() });
    });
  });
  return data;
}

function filterValues() {
  return [
    { name: "Tags", key: "tag", placeholder: "milf,vanilla", type: "input" }
  ];
}

function filter(q, page, params) {
  params = params || {};
  var p = (page === undefined || page === null || String(page) === "") ? "" : String(page);
  var url = BASE_URL + "/tags/" + String(params.tag || "") + "/" + p + "/";
  return mhCards(http.get(url), url, 'a[class="visited:text-pink-900 text-white"]');
}
