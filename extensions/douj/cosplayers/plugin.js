function cosCards(parsed) {
  var out = [];
  ((parsed && parsed.data) || []).forEach(function (item) {
    var slug = item.url_slug || "";
    out.push({
      title: item.title || "",
      img: BASE_URL + (item.primary_image || ""),
      slug: slug,
      source: SOURCE_ID,
      url: BASE_URL + "/albums/" + slug
    });
  });
  return out;
}

function cosList(url) {
  var body = http.get(url);
  if (!body) return [];
  var parsed;
  try {
    parsed = JSON.parse(body);
  } catch (e) {
    return [];
  }
  return cosCards(parsed);
}

function latest(page, sort, limit) {
  var p = String(page === undefined || page === null ? "" : page);
  if (p === "") p = "1";
  return cosList(BASE_URL + "/posts?p=" + p + "&latest=1");
}

function search(q, page, sort, limit) {
  var p = String(page === undefined || page === null ? "" : page);
  if (p === "") p = "1";
  return cosList(BASE_URL + "/posts?p=" + p + "&q=" + String(q === undefined || q === null ? "" : q));
}

function info(slug, page, limit) {
  slug = String(slug || "");
  var pageUrl = BASE_URL + "/albums/" + slug + "/";
  var data = {
    title: "", img: "", desc: "", slug: slug, source: SOURCE_ID,
    alternativeTitle: "", year: "", status: "", type: "", url: pageUrl,
    rating: "N/A", artists: [], country: "", tags: [], chapters: [],
    totalChapters: 0, totalPages: 0, currentPage: 0
  };
  var body = http.get(pageUrl);
  if (!body) return data;
  load(body)("body").each(function (i, el) {
    data.title = el.find("h1").eq(1).text() || "";
    data.img = proxy.image(BASE_URL + (el.find("ul.splide__list li img").attr("src") || ""));
    el.find("span:contains('Cosplayer:')").nextAll("div").each(function (j, s) {
      data.artists.push({ name: (s.text() || "").trim(), slug: (s.text() || "").trim() });
    });
    el.find("span:contains('Sources:')").nextAll("div").each(function (j, s) {
      data.tags.push({ name: (s.text() || "").trim(), slug: (s.text() || "").trim() });
    });
    el.find("span:contains('Character:')").nextAll("div").each(function (j, s) {
      data.tags.push({ name: (s.text() || "").trim(), slug: (s.text() || "").trim() });
    });
    data.chapters.push({
      ch: "1", title: data.title, by: el.find('h2[class="ml-3 my-auto text-lg font-medium"]').text() || "",
      createdAt: "", chId: data.slug, url: pageUrl
    });
  });
  return data;
}

function read(id, slug) {
  slug = String(slug || "");
  var targetUrl = BASE_URL + "/albums/" + slug;
  var data = {
    title: "", slug: slug, ch: "1", url: targetUrl,
    source: SOURCE_ID, prev: null, next: null, read: []
  };
  var body = http.get(targetUrl);
  if (!body) return data;
  load(body)("html").each(function (i, el) {
    data.title = el.find("h1").eq(1).text() || "";
    el.find('li[class="splide__slide flex px-4 sm:px-14"] img').each(function (j, s) {
      data.read.push({ img: proxy.image(BASE_URL + (s.attr("src") || "")), readId: String(j + 1) });
    });
  });
  return data;
}
