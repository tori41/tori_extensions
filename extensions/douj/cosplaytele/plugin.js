function teleImg(style) {
  var m = /url\('([^']+)'\)/.exec(String(style || ""));
  return m ? m[1] : "";
}

function teleSlug(href) {
  return String(href || "").split(BASE_URL).join("");
}

function teleCards(doc) {
  var out = [];
  doc("div.box-blog-post").each(function (i, el) {
    var href = el.find("h5.post-title a").eq(0).attr("href") || "";
    out.push({
      title: (el.find("h5.post-title a").text() || "").trim(),
      img: proxy.image(el.find("img").attr("src") || ""),
      slug: teleSlug(href),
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
  return teleCards(load(body));
}

function search(q, page, sort, limit) {
  var p = String(page === undefined || page === null ? "" : page);
  if (p === "") p = "1";
  var body = http.get(BASE_URL + "/page/" + p + "/?s=" + String(q === undefined || q === null ? "" : q));
  if (!body) return [];
  return teleCards(load(body));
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
    data.img = proxy.image(teleImg(el.find("div.page-title-bg  div").eq(0).attr("style")));
    data.desc = el.find("h1.entry-title").text() || "";
    el.find("strong:contains('Cosplayer: ')").each(function (j, s) {
      var name = String(s.text() || "").split("Cosplayer: ").join("");
      data.artists.push({ name: name, slug: name });
    });
    el.find("h6.entry-category > a").each(function (j, s) {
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
    el.find("div.gallery-icon a img").each(function (j, s) {
      data.read.push({ img: proxy.image(s.attr("src") || ""), readId: String(j) });
    });
  });
  return data;
}
