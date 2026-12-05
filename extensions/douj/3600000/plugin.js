function beautySlug(href) {
  return String(href || "").split(BASE_URL).join("");
}

function beautyCards(doc, withImg) {
  var out = [];
  doc("div.blog-entry-content").each(function (i, el) {
    var href = el.find("h2.entry-title a").attr("href") || "";
    out.push({
      title: (el.find("h2.entry-title a").text() || "").trim(),
      img: withImg ? proxy.image(el.find("img").attr("file") || "") : "",
      slug: beautySlug(href),
      source: SOURCE_ID,
      url: href
    });
  });
  return out;
}

function latest(page, sort, limit) {
  var p = String(page === undefined || page === null ? "" : page);
  if (p === "") p = "1";
  var body = http.get(BASE_URL + "/page/" + p + "/");
  if (!body) return [];
  return beautyCards(load(body), true);
}

function search(q, page, sort, limit) {
  var p = String(page === undefined || page === null ? "" : page);
  if (p === "") p = "1";
  var body = http.get(BASE_URL + "/page/" + p + "/?s=" + String(q === undefined || q === null ? "" : q));
  if (!body) return [];
  return beautyCards(load(body), false);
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
  if (!body) return data;
  load(body)("body").each(function (i, el) {
    data.title = el.find("h1.entry-title").text() || "";
    data.img = proxy.image(el.find("div.entry-content p img").eq(0).attr("file") || "");
    data.year = (el.find("span.posted-on a time").eq(0).text() || "").trim();
    data.desc = el.find("h1.entry-title").text() || "";
    el.find("span.author > a").each(function (j, s) {
      data.artists.push({ name: s.text() || "", slug: s.text() || "" });
    });
    el.find("div.tags-links > a").each(function (j, s) {
      data.tags.push({ name: s.text() || "", slug: s.text() || "" });
    });
    data.chapters.push({
      ch: "1", title: data.title, by: "", createdAt: data.year,
      chId: data.slug, url: pageUrl
    });
  });
  return data;
}

function read(id, slug) {
  slug = String(slug || "");
  var targetUrl = BASE_URL + slug;
  var data = {
    title: "", slug: slug, ch: "1", url: targetUrl,
    source: SOURCE_ID, prev: null, next: null, read: []
  };
  var body = http.get(targetUrl);
  if (!body) return data;
  load(body)("html").each(function (i, el) {
    data.title = (el.find("h1.entry-title").text() || "").trim();
    el.find("div.entry-content p img").each(function (j, s) {
      data.read.push({ img: proxy.image(s.attr("file") || ""), readId: String(j) });
    });
  });
  return data;
}
