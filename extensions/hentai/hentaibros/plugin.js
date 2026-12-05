// HentaiBros plugin for Tori API (goja host).
// Ported from tori_api/controllers/hentai/hentaibros.go.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Notes: episode slugs ("...-episode...") resolve info against
// /anime/<base>; img prefers the data-item splash except on episode
// slugs (video-main-thumb wins, verbatim); empty episode lists fall
// back to a single episode.

function hbrosCards(body) {
  var out = [];
  if (!body) return out;
  var doc = load(body);
  doc("article a").each(function (i, el) {
    var href = el.attr("href") || "";
    out.push({
      title: (el.find("header span").text() || "").trim(),
      source: SOURCE_ID,
      img: el.find("img").attr("src") || "",
      slug: String(href).split(BASE_URL).join(""),
      url: href
    });
  });
  return out;
}

function latest(page) {
  var p = (page === undefined || page === null || page === "") ? "" : String(page);
  var body = http.get(BASE_URL + "/page/" + p + "/");
  return hbrosCards(body);
}

function search(query, page) {
  var p = (page === undefined || page === null || page === "") ? "" : String(page);
  var q = String(query || "").split(" ").join("+");
  var body = http.get(BASE_URL + "/page/" + p + "/?s=" + q);
  return hbrosCards(body);
}

function hbParseItem(raw) {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (e) {
    return null;
  }
}

function info(slug) {
  slug = String(slug || "");
  var url = BASE_URL + slug;
  if (slug.indexOf("-episode") >= 0) {
    url = BASE_URL + "/anime/" + slug.split("-episode")[0];
  }
  var data = {
    title: "", slug: slug, img: "", url: url, year: "", rating: "N/A",
    type: "", creator: "N/A", source: SOURCE_ID, alternativeTitle: "",
    status: "", desc: "", tags: [], episodes: [],
    totalEpisodes: 0, totalPages: 0, currentPage: 0
  };
  var body = http.get(url);
  if (!body) return data;
  var doc = load(body);
  data.title = (doc("h1.widget-title span").text() || "").replace(/OVA /g, "").trim();
  if (data.title === "") data.title = doc("h1.entry-title").text() || "";
  var item = hbParseItem(doc("div.responsive-player div").attr("data-item") || "");
  if (item && item.splash) data.img = item.splash;
  if (slug.indexOf("-episode") >= 0) {
    data.img = doc("img.video-main-thumb").eq(0).attr("src") || "";
  }
  data.desc = doc("div.archive-description").text() || "";
  if (data.desc === "") {
    try {
      data.desc = utils.cleanText(doc("div.desc").text() || "");
    } catch (e) { data.desc = doc("div.desc").text() || ""; }
  }
  doc("div.tags-list a").each(function (i, el) {
    var t = (el.text() || "").trim();
    data.tags.push({ name: t, slug: t });
  });
  doc("main div.videos-list article a").each(function (i, el) {
    var href = el.attr("href") || "";
    var ep = ((el.find("header span").text() || "").replace(/OVA /g, "")).replace(data.title + " episode ", "").trim();
    data.episodes.push({
      ep: ep, title: "", by: "", createdAt: "",
      epId: String(href).split(BASE_URL).join(""),
      url: href
    });
  });
  if (data.episodes.length === 0) {
    data.episodes.push({ ep: "1", title: "", by: "", createdAt: "", epId: slug, url: url });
  }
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
  data.title = doc("h1.entry-title").text() || "";
  var item = hbParseItem(doc("div.responsive-player div").attr("data-item") || "");
  if (!item) return data;
  if (item.splash) data.thumbnail = item.splash;
  ((item && item.sources) || []).forEach(function (s) {
    data.streams.push({
      url: s.src || "",
      name: data.title,
      quality: "720p",
      type: "video/mp4"
    });
  });
  return data;
}
