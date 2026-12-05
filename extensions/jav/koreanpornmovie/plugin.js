// KoreanPornMovie plugin for Tori API (goja host).
// Ported from tori_api/controllers/jav/koreanpornmovie.go.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Notes: watch resolves the page URL from slug (dispatch forwards slug
// when epId is absent) and wraps the iframe's <source> in media-proxy.
// Tags come from the div.tags-list sibling subtree.

function latest(page) {
  var p = (page === undefined || page === null || page === "") ? "" : String(page);
  var body = http.get(BASE_URL + "/page/" + p);
  var out = [];
  if (!body) return out;
  load(body)("article.loop-video > a").each(function (i, el) {
    var href = el.attr("href") || "";
    out.push({
      title: el.find("header > span").text() || "",
      source: SOURCE_ID,
      img: el.find("img.video-main-thumb").attr("src") || "",
      slug: String(href).replace(BASE_URL, ""),
      url: href
    });
  });
  return out;
}

function search(query, page) {
  var p = (page === undefined || page === null || page === "") ? "" : String(page);
  var body = http.get(BASE_URL + "/page/" + p + "/?s=" + utils.encode(String(query || "")));
  var out = [];
  if (!body) return out;
  load(body)("article.loop-video > a").each(function (i, el) {
    var href = el.attr("href") || "";
    out.push({
      title: el.find("header > span").text() || "",
      source: SOURCE_ID,
      img: el.find("img").attr("data-src") || "",
      slug: String(href).replace(BASE_URL, ""),
      url: href
    });
  });
  return out;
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
  data.title = (doc("h1.entry-title").text() || "").trim();
  data.img = doc('meta[property="og:image"]').attr("content") || "";
  data.year = ((doc("div#video-date").text() || "").replace(/Date: /g, "")).trim();
  try {
    data.desc = (doc("p:contains('Synopsis:')").nextFiltered("p").text() || "").trim();
  } catch (e) { data.desc = ""; }
  data.creator = doc("div#video-author > a").text() || "";
  try {
    doc("div.tags-list > a").nextAll("a").each(function (i, s) {
      var t = (s.text() || "").trim();
      data.tags.push({ name: t, slug: t });
    });
  } catch (e) { /* keep */ }
  data.episodes.push({
    ep: "1", title: data.title, by: data.creator, createdAt: data.year,
    epId: slug, url: pageUrl
  });
  return data;
}

function watch(epId, slugParam) {
  var slug = String(slugParam || "");
  if (slug === "") slug = String(epId || "");
  var targetUrl = BASE_URL + slug;
  var data = {
    title: "", slug: slug, url: targetUrl, thumbnail: "",
    source: SOURCE_ID, streams: [], subtitles: []
  };
  var body = http.get(targetUrl);
  if (!body) return data;
  var doc = load(body);
  data.title = (doc("h1.entry-title").text() || "").trim();
  var frame = doc("iframe").attr("src") || "";
  if (frame === "") return data;
  var fbody = http.get(frame);
  if (!fbody) return data;
  var fdoc = load(fbody);
  data.thumbnail = fdoc("video").attr("poster") || "";
  var src = fdoc("source").attr("src") || "";
  var type = fdoc("source").attr("type") || "";
  data.streams.push({
    url: proxy.media(src, BASE_URL + "/"),
    name: "", quality: "1080", type: type
  });
  return data;
}
