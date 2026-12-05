// Xanime Porn plugin for Tori API (goja host).
// Ported from tori_api/controllers/hentai/xanime.go.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Notes: latest uses filtre=date&cat=0; tags come from the
// span:contains('Genres') sibling subtree; episodes reversed;
// watch pulls posterImage out of the inline player script and direct
// links out of div[data-title='Downloads'].

function xanimeCards(body) {
  var out = [];
  if (!body) return out;
  var doc = load(body);
  doc("ul.listing-videos li").each(function (i, el) {
    var href = el.find("a").attr("href") || "";
    out.push({
      title: el.find("a span").text() || "",
      source: SOURCE_ID,
      img: el.find("img").attr("src") || "",
      slug: String(href).replace(BASE_URL, ""),
      url: href
    });
  });
  return out;
}

function latest(page) {
  var p = (page === undefined || page === null || page === "") ? "" : String(page);
  var body = http.get(BASE_URL + "/page/" + p + "/?filtre=date&cat=0");
  return xanimeCards(body);
}

function search(query, page) {
  var p = (page === undefined || page === null || page === "") ? "" : String(page);
  var body = http.get(BASE_URL + "/page/" + p + "/?s=" + utils.encode(String(query || "")));
  return xanimeCards(body);
}

function info(slug) {
  slug = String(slug || "");
  var pageUrl = BASE_URL + slug;
  var data = {
    title: "", slug: slug, img: "", url: pageUrl, year: "", rating: "N/A",
    type: "", creator: "N/A", source: SOURCE_ID, alternativeTitle: "",
    status: "", desc: "", tags: [], episodes: [],
    totalEpisodes: 0, totalPages: 0, currentPage: 0
  };
  var body = http.get(pageUrl);
  if (!body) return data;
  var doc = load(body);
  data.title = (doc("h1.border-radius-top-5 span").text() || "").trim();
  data.img = doc("meta[property='og:image']").attr("content") || "";
  data.desc = doc("div[data-title='Description'] p").text() || "";
  doc("span:contains('Genres')").parent().next().find("li a").each(function (i, el) {
    var t = (el.text() || "").trim();
    data.tags.push({ name: t, slug: t });
  });
  doc("div[data-title='Episodes'] div a").each(function (i, el) {
    var href = el.attr("href") || "";
    data.episodes.push({
      ep: ((el.find("span").text() || "").replace(/Episode /g, "")).trim(),
      title: "",
      by: "",
      createdAt: "",
      epId: String(href).replace(BASE_URL, ""),
      url: href
    });
  });
  data.episodes.reverse();
  return data;
}

function watch(epId, slugParam) {
  epId = String(epId || "");
  var targetUrl = BASE_URL + epId;
  var data = {
    title: "", slug: String(slugParam || ""), url: targetUrl, thumbnail: "",
    source: SOURCE_ID, streams: [], subtitles: []
  };
  var body = http.get(targetUrl);
  if (!body) return data;
  var doc = load(body);
  data.title = (doc("h1.border-radius-top-5 span").text() || "").trim();
  var script = doc("script:contains('var player =')").text() || "";
  var m = script.match(/posterImage:\s*'([^']+)/);
  if (m) data.thumbnail = m[1];
  doc("div[data-title='Downloads'] div a").each(function (i, el) {
    data.streams.push({
      url: el.attr("href") || "",
      name: "",
      quality: (el.find("span").text() || "").trim(),
      type: ""
    });
  });
  return data;
}
