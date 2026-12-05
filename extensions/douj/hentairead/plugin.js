// HentaiRead plugin for Tori API (goja host).
// Ported from tori_api/controllers/douj/hentairead.go.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Notes: Go wires the stored Cloudflare session (UA + cookie + referer) into
// every request; the host auto-injects that session, so plain http.get calls
// are equivalent. Card/cover images ride proxy.image with a site-root
// referer; read pages additionally forward &accept=image/webp,image/*
// (verbatim). The info year selector uses Eq(-1), which is always empty in
// goquery — kept verbatim, so year/createdAt stay "" like Go.

function hrStrip(s) {
  return String(s || "").replace(/[0-9]+[kK]?|\s+/g, "").trim();
}

function hrStripBy(s) {
  return String(s || "").replace(/[0-9]+[kK]?/g, "");
}

function hrCards(body) {
  var out = [];
  if (!body) return out;
  var doc = load(body);
  doc("div.manga-item__wrapper").each(function (i, el) {
    var href = el.find("h3 a").attr("href") || "";
    out.push({
      title: (el.find("h3 a").text() || "").trim(),
      img: proxy.image(el.find("img.manga-item__img-inner").attr("src") || "", BASE_URL + "/"),
      slug: String(href).split(BASE_URL).join(""),
      source: SOURCE_ID,
      url: href
    });
  });
  return out;
}

function latest(page, sort, limit) {
  var p = (page === undefined || page === null) ? "" : String(page);
  return hrCards(http.get(BASE_URL + "/hentai/page/" + p + "/"));
}

function search(q, page, sort, limit) {
  var p = (page === undefined || page === null) ? "" : String(page);
  var s = utils.encode(String(q === undefined || q === null ? "" : q));
  return hrCards(http.get(BASE_URL + "/page/" + p + "/?s=" + s));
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
  var body = http.get(pageUrl);
  if (!body) return data;
  var doc = load(body);
  doc("body").each(function (i, el) {
    data.title = el.find("h1.text-3xl").text() || "";
    data.alternativeTitle = el.find("h2.text-lg").text() || "";
    data.img = proxy.image(el.find('div[class="flex flex-col items-center gap-7"] a img').attr("src") || "", BASE_URL + "/");
    data.type = hrStrip(el.find("div:contains('Category:')").nextFiltered("a").text() || "");
    data.year = (el.find('div[class="grid grid-cols-[auto_1fr] gap-2"] div').eq(-1).text() || "").trim();
    el.find("div:contains('Circle:')").nextAll("a").each(function (j, s) {
      var n = hrStrip(s.text() || "");
      data.artists.push({ name: n, slug: n });
    });
    el.find("div:contains('Tags:')").nextAll("a").each(function (j, s) {
      var t = hrStrip(s.text() || "");
      data.tags.push({ name: t, slug: t });
    });
    data.chapters.push({
      ch: "1",
      title: "",
      by: hrStripBy(el.find("div:contains('Scanlator:')").nextFiltered("a").text() || ""),
      createdAt: data.year,
      chId: slug,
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
    data.title = (el.find("h1.text-3xl").text() || "").trim();
    el.find("li.chapter-image-item a.block img").each(function (j, s) {
      var src = String(s.attr("src") || "").split("cover").join("read").split("/preview").join("");
      data.read.push({
        img: proxy.image(src, BASE_URL, SOURCE_ID, "&accept=" + utils.encode("image/webp,image/*")),
        readId: String(j + 1)
      });
    });
  });
  return data;
}

var HR_FILTER_VALUES = [
  {
    name: "Sort",
    key: "sort",
    placeholder: "Select Sort",
    type: "select",
    values: [
      { name: "All Time Views", slug: "all_top" },
      { name: "Yearly View", slug: "yearly_top" },
      { name: "Monthly Views", slug: "monthly_top" },
      { name: "Weekly Views", slug: "weekly_top" },
      { name: "Daily View", slug: "daily_top" },
      { name: "Comments", slug: "comments" },
      { name: "Rating", slug: "rating" },
      { name: "Favorite", slug: "favorite" }
    ]
  },
  {
    name: "Tags",
    key: "tag",
    placeholder: "milf,vanilla",
    type: "input"
  }
];

function filterValues() {
  return HR_FILTER_VALUES;
}

function filter(q, page, params) {
  params = params || {};
  var p = (page === undefined || page === null) ? "" : String(page);
  var tag = params.tag === undefined || params.tag === null ? "" : String(params.tag);
  var sort = params.sort === undefined || params.sort === null ? "" : String(params.sort);
  return hrCards(http.get(BASE_URL + "/tag/" + tag + "/page/" + p + "/?sortby=" + sort));
}
