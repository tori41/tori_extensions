// Haho plugin for Tori API (goja host).
// Ported from tori_api/controllers/hentai/haho.go.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Notes: latest/browse send Cookie "loop-view=thumb" verbatim; info
// reverses episodes (slices.Reverse); watch is a two-step fetch — the
// episode page's iframe src is fetched with Referer=<episode url> and its
// video#player source elements become streams.

function hahoCards(body) {
  var out = [];
  if (!body) return out;
  var doc = load(body);
  doc("ul.anime-loop li a").each(function (i, el) {
    var href = el.attr("href") || "";
    out.push({
      title: el.find("span.thumb-title").text() || "",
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
  var url = BASE_URL + "/anime?s=rel-d&page=" + p;
  var body = http.get(url, { headers: { "Cookie": "loop-view=thumb" } });
  return hahoCards(body);
}

function search(query, page) {
  var p = (page === undefined || page === null || page === "") ? "" : String(page);
  var url = BASE_URL + "/anime?q=" + utils.encode(String(query || "")) + "&page=" + p;
  var body = http.get(url, { headers: { "Cookie": "loop-view=thumb" } });
  return hahoCards(body);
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
  data.title = (doc("h1.mb-3").text() || "").trim();
  data.img = doc("img.cover-image").attr("src") || "";
  data.desc = doc('meta[property="og:description"]').attr("content") || "";
  data.status = (doc("li.status span.value").text() || "").trim();
  data.year = doc("li.release-date span.value").attr("title") || "";
  data.creator = (doc("li.production span.value").text() || "").trim();
  data.type = (doc("li.type span.value").text() || "").trim();
  doc("li.resolution span.value a").each(function (i, el) {
    var t = (el.text() || "").trim();
    data.tags.push({ name: t, slug: t });
  });
  doc("ul.episode-loop li a").each(function (i, el) {
    var num = ((el.find('div[class="episode-number"]').text() || "").replace(/Episode /g, "")).trim();
    var href = el.attr("href") || "";
    data.episodes.push({
      ep: num,
      title: "",
      by: "",
      createdAt: el.find("div.date").attr("title") || "",
      epId: String(href).replace(BASE_URL, ""),
      url: href
    });
  });
  data.episodes.reverse();
  return data;
}

function hahoAbs(u) {
  u = String(u || "");
  if (u === "") return "";
  if (u.indexOf("//") === 0) return "https:" + u;
  if (u.indexOf("http://") === 0 || u.indexOf("https://") === 0) return u;
  if (u.charAt(0) === "/") return BASE_URL + u;
  return u;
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
  data.title = (doc("h1.mb-3").text() || "").trim();
  data.thumbnail = doc('meta[property="og:image"]').attr("content") || "";
  var frame = hahoAbs(doc("iframe").attr("src") || "");
  if (frame === "") return data;
  var fbody = http.get(frame, { headers: { "referer": targetUrl } });
  if (!fbody) return data;
  var fdoc = load(fbody);
  fdoc("video#player source").each(function (i, el) {
    data.streams.push({
      url: el.attr("src") || "",
      name: data.title,
      quality: el.attr("title") || "",
      type: el.attr("type") || ""
    });
  });
  return data;
}
