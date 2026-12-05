// Hentai0 plugin for Tori API (goja host).
// Ported from tori_api/controllers/hentai/hentai0.go.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Notes: latest/search are two-step — GET /new-movies for the CSRF token
// plus cookies, then POST /fetchvideos (url-encoded form, x-csrf-token +
// Cookie headers; the host keeps no cookie jar so both are forwarded
// manually). Poster id is integer-divided by 5 verbatim (Math.floor).
// Info/watch parse the vue-player :video / :video_source / :related
// JSON attrs; episodes group same-Name related entries DESC by episode.

function h0Cookies(setCookie) {
  var out = [];
  String(setCookie || "").split("\n").forEach(function (line) {
    var pair = String(line).split(";")[0].trim();
    if (pair !== "") out.push(pair);
  });
  return out.join("; ");
}

function h0Form(obj) {
  return Object.keys(obj).sort().map(function (k) {
    return utils.encode(k) + "=" + utils.encode(String(obj[k]));
  }).join("&");
}

function h0Fetch(keyword, page) {
  var out = [];
  var p = (page === undefined || page === null || page === "") ? "" : String(page);
  var tokenRes = http.fetch(BASE_URL + "/new-movies");
  if (!tokenRes || !tokenRes.body) return out;
  var csrf = "";
  try {
    csrf = load(tokenRes.body)("meta[name=csrf-token]").attr("content") || "";
  } catch (e) { csrf = ""; }
  var cookie = h0Cookies(tokenRes.headers && tokenRes.headers["set-cookie"]);
  var payload = h0Form({
    keyword: String(keyword || ""),
    tag_id: "",
    title: "",
    grid: "true",
    source: "dedicated-new",
    popular_order: "views",
    sortBy: "false"
  });
  var headers = { "Content-Type": "application/x-www-form-urlencoded" };
  if (csrf) headers["x-csrf-token"] = csrf;
  if (cookie) headers["Cookie"] = cookie;
  var res = http.fetch(BASE_URL + "/fetchvideos?page=" + p, {
    method: "POST", body: payload, headers: headers
  });
  if (!res || !res.body) return out;
  var parsed;
  try {
    parsed = JSON.parse(res.body);
  } catch (e) {
    return out;
  }
  var rows = (((parsed || {}).data || {}).data) || [];
  var slugs = (parsed || {}).slugs || [];
  rows.forEach(function (v, i) {
    out.push({
      title: v.name || "",
      source: SOURCE_ID,
      img: BASE_URL + "/assets/screens/poster/" + v.id + "/" + Math.floor((v.poster || 0) / 5) + ".jpg",
      slug: slugs[i] || "",
      url: BASE_URL + (slugs[i] || "")
    });
  });
  return out;
}

function latest(page) {
  return h0Fetch("", page);
}

function search(query, page) {
  return h0Fetch(query, page);
}

function h0Parse(raw) {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (e) {
    return null;
  }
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
  var player = doc("vue-player");
  var vi = h0Parse(player.attr(":video") || "");
  var related = h0Parse(player.attr(":related") || "") || [];
  if (!vi) return data;
  data.title = vi.name || "";
  data.img = BASE_URL + "/assets/screens/poster/" + (vi.poster || "");
  data.desc = vi.description || "";
  data.year = vi.humanDate || "";
  data.status = "Completed";
  ((vi && vi.tags) || []).forEach(function (t) {
    data.tags.push({ name: t.name || "", slug: t.slug || "" });
  });
  var all = [vi];
  (related || []).forEach(function (v) {
    if (v && v.name === vi.name) all.push(v);
  });
  all.sort(function (a, b) { return (b.episode || 0) - (a.episode || 0); });
  all.forEach(function (v) {
    var epNum = (v.episode === undefined || v.episode === null) ? "" : String(v.episode);
    data.episodes.push({
      ep: epNum,
      title: "",
      by: "",
      createdAt: v.humanDate || "",
      epId: "/movie/" + (v.slug || "") + "-" + (v.id || ""),
      url: BASE_URL + "/movie/" + (v.slug || "") + "-" + (v.id || "")
    });
  });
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
  var player = doc("vue-player");
  var vi = h0Parse(player.attr(":video") || "");
  var sources = h0Parse(player.attr(":video_source") || "") || [];
  if (!vi) return data;
  data.title = vi.name || "";
  data.thumbnail = BASE_URL + "/assets/screens/poster/" + (vi.poster || "");
  var res = (vi && vi.resolutions) || [];
  (sources || []).forEach(function (u, i) {
    data.streams.push({
      url: u || "",
      name: vi.name || "",
      quality: ((res[i] || {}).resolution) || "",
      type: ((res[i] || {}).format) || ""
    });
  });
  data.streams.reverse();
  return data;
}
