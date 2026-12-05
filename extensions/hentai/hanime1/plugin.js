// Hanime1 plugin for Tori API (goja host).
// Ported from tori_api/controllers/hentai/hanime1.go.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Notes: Cloudflare sessions auto-inject via the host (no manual
// session code needed — mirrors the Go GetCloudflareSession blocks).
// Slugs are utils-encoded hrefs verbatim; images ride proxy.image
// (same url/source/referer shape as Go's manual image-proxy URLs).

function h1Cards(body) {
  var out = [];
  if (!body) return out;
  var doc = load(body);
  doc("div.video-item-container div a").each(function (i, el) {
    var href = el.attr("href") || "";
    if (href.indexOf("/watch") < 0) return;
    out.push({
      title: (el.find("div.title").text() || "").trim(),
      source: SOURCE_ID,
      img: proxy.image(el.find("img").attr("src") || ""),
      slug: utils.encode(String(href).split(BASE_URL).join("")),
      url: href
    });
  });
  return out;
}

function latest(page) {
  var p = (page === undefined || page === null || page === "") ? "" : String(page);
  var body = http.get(BASE_URL + "/search?page=" + p);
  return h1Cards(body);
}

function search(query, page) {
  var p = (page === undefined || page === null || page === "") ? "" : String(page);
  var body = http.get(BASE_URL + "/search?query=" + utils.encode(String(query || "")) + "&page=" + p);
  return h1Cards(body);
}

function info(slug) {
  slug = String(slug || "");
  var pageUrl = BASE_URL + utils.decode(slug);
  var data = {
    title: "", slug: slug, img: "", url: pageUrl, year: "", rating: "N/A",
    type: "", creator: "N/A", source: SOURCE_ID, alternativeTitle: "",
    status: "", desc: "", tags: [], episodes: [],
    totalEpisodes: 0, totalPages: 0, currentPage: 0
  };
  var body = http.get(pageUrl);
  if (!body) return data;
  var doc = load(body);
  data.title = (doc("h3#shareBtn-title").text() || "").trim();
  data.img = proxy.image(doc("video#player").attr("poster") || "");
  try {
    data.desc = utils.cleanText(doc("div.video-description-panel").text() || "");
  } catch (e) { data.desc = doc("div.video-description-panel").text() || ""; }
  data.creator = (doc("a#video-artist-name").text() || "").trim();
  doc("div.single-video-tag a").each(function (i, el) {
    var t = (el.text() || "").trim();
    data.tags.push({ name: t, slug: t });
  });
  data.episodes.push({
    ep: "1", title: "", by: data.creator, createdAt: "",
    epId: slug, url: pageUrl
  });
  return data;
}

function watch(epId, slugParam) {
  var slug = String(slugParam || "");
  if (slug === "") slug = String(epId || "");
  var pageUrl = BASE_URL + utils.decode(slug);
  var data = {
    title: "", slug: slug, url: pageUrl, thumbnail: "",
    source: SOURCE_ID, streams: [], subtitles: []
  };
  var body = http.get(pageUrl);
  if (!body) return data;
  var doc = load(body);
  data.title = (doc("h3#shareBtn-title").text() || "").trim();
  data.thumbnail = proxy.image(doc("video#player").attr("poster") || "");
  doc("video#player source").each(function (i, el) {
    data.streams.push({
      url: el.attr("src") || "",
      name: "Hanime1 Stream",
      quality: el.attr("size") || "",
      type: el.attr("type") || ""
    });
  });
  data.streams.sort(function (a, b) {
    return (parseInt(b.quality || "0", 10) || 0) - (parseInt(a.quality || "0", 10) || 0);
  });
  return data;
}
