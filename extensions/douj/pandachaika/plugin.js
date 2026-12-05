// Panda Chaika plugin for Tori API (goja host).
// Ported from tori_api/controllers/douj/pandachaika.go.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Notes: latest/search consume the site's JSON listing (?json=&page= —
// colly OnResponse in Go); slugs are archive paths with BASE_URL stripped.
// Info scrapes the archive page and appends a single synthetic "1" chapter
// like Go. Read gap: Go lists a remote ZIP server-side (utils.GetZipReader
// over HTTP ranges) and serves pages via the Go-only
// /api/douj/pandachaika/image endpoint — impossible in the goja host
// (text-only fetch, no unzip). PandachaikaRead + PandachaikaImage stay in Go
// (explicit routes win over the plugin fallback); this plugin serves
// latest/search/info only.

function pcPage(p) {
  return (p === undefined || p === null) ? "" : String(p);
}

function pcCards(text) {
  var out = [];
  if (!text) return out;
  var parsed;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    return out; // Go ignores decode errors and returns what was collected
  }
  ((parsed && parsed.archives) || []).forEach(function (el) {
    var url = el.url || "";
    out.push({
      title: el.title || "",
      img: proxy.image(el.thumbnail || ""),
      source: SOURCE_ID,
      slug: String(url).split(BASE_URL).join(""),
      url: url
    });
  });
  return out;
}

function latest(page) {
  var body = http.get(BASE_URL + "/?tags=language:english&sort=public_date&apply=&json=&page=" + pcPage(page));
  if (!body) return [];
  return pcCards(body);
}

function search(query, page) {
  var q = (query === undefined || query === null) ? "" : String(query).split(" ").join("+");
  var body = http.get(BASE_URL + "/?title=" + q + "&sort=public_date&apply=&json=&page=" + pcPage(page));
  if (!body) return [];
  return pcCards(body);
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
    data.title = el.find("li.title-main  h5").text();
    data.img = proxy.image(el.find('a[class="btn btn-light img-preview"]').attr("data-image-url") || "");
    data.alternativeTitle = el.find("li.subtitle").eq(0).text();
    data.type = el.find("th:contains('Category')").nextFiltered("td").children().text();
    data.year = el.find("th:contains('Posted')").nextFiltered("td").text();
    data.desc = "Details:\n";
    data.desc += "Images: " + el.find("th:contains('Images')").nextFiltered("td").text() + "\n";
    data.desc += "Total image size: " + el.find("th:contains('Total image size')").nextFiltered("td").children().eq(0).text() + "\n";
    data.desc += "Posted: " + el.find("th:contains('Posted')").nextFiltered("td").text() + "\n";
    data.desc += "Type: " + data.type + "\n";
    data.desc += "\nAlternative Title:\n " + data.title + "\n" + data.alternativeTitle;
    el.find("label:contains('artist:')").nextAll("a").each(function (j, s) {
      var name = (s.text() || "").trim();
      data.artists.push({ name: name, slug: name });
    });
    el.find("label:contains('female:')").nextAll("a").each(function (j, s) {
      var fname = (s.text() || "").trim();
      data.tags.push({ name: fname, slug: fname });
    });
    el.find("label:contains('male:')").nextAll("a").each(function (j, s) {
      var mname = (s.text() || "").trim();
      data.tags.push({ name: mname, slug: mname });
    });
    data.chapters.push({
      ch: "1", title: "", by: "", createdAt: data.year,
      chId: data.slug, url: pageUrl
    });
  });
  return data;
}
