// Torrentio plugin for Tori API (goja host).
// Ported from tori_api/controllers/anime/torrentio.go
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// AniList GraphQL (POST) + AniZip mappings + Torrentio streams.
// Go 500s (common.HandleError on GraphQL failure) surface as null/[]
// here — JS has no error channel. Magnet links go through the
// proxy.torrent bridge (verbatim magnet fragment, like Go).

var TIO_ANILIST = "https://anilist.co";
var TIO_GRAPHQL = "https://graphql.anilist.co";
var TIO_ANIZIP = "https://api.ani.zip";
var TIO_PROVIDERS = "yts,eztv,rarbg,1337x,kickasstorrents,torrentgalaxy,magnetdl,rutor,rutracker,nyaasi,tokyotosho,anidex";

var TIO_Q_LATEST = "query ($page: Int, $perPage: Int) { Page(page: $page, perPage: $perPage) { media(type: ANIME, status: RELEASING, sort: [TRENDING_DESC, POPULARITY_DESC], isAdult: false, countryOfOrigin_not_in: [\"CN\"], format_not: MUSIC) { id title { romaji english native } coverImage { extraLarge } countryOfOrigin isAdult } } }";
var TIO_Q_SEARCH = "query ($page: Int, $perPage: Int, $search: String) { Page(page: $page, perPage: $perPage) { media(search: $search, sort: SEARCH_MATCH, type: ANIME) { id title { romaji english native } coverImage { extraLarge } } } }";
var TIO_Q_INFO = "query ($id: Int) { Media(id: $id, type: ANIME) { id title { romaji english native } coverImage { extraLarge } description status season seasonYear format episodes genres tags { name } studios { nodes { name } } } }";
var TIO_Q_WATCH = "query ($id: Int) { Media(id: $id, type: ANIME) { id title { romaji english native } coverImage { extraLarge } } }";

// tioRelativeDate mirrors utils.FormatRelativeDate (Go).
function tioRelativeDate(dateStr) {
  if (!dateStr) return "";
  var t;
  if (/^\d+$/.test(dateStr)) {
    var n = parseInt(dateStr, 10);
    t = dateStr.length === 13 ? n : n * 1000;
  } else {
    t = Date.parse(dateStr);
    if (isNaN(t)) return dateStr;
  }
  var diff = Date.now() - t;
  var future = diff < 0;
  if (future) diff = -diff;
  var mins = Math.floor(diff / 60000);
  var hours = diff / 3600000;
  if (hours < 1) {
    if (mins < 1) return future ? "in a few seconds" : "just now";
    if (future) return mins === 1 ? "in 1 minute" : "in " + mins + " minutes";
    return mins === 1 ? "1 minute ago" : mins + " minutes ago";
  }
  if (hours < 24) {
    var h = Math.floor(hours);
    if (future) return h === 1 ? "in 1 hour" : "in " + h + " hours";
    return h === 1 ? "1 hour ago" : h + " hours ago";
  }
  if (hours < 48) return future ? "tomorrow" : "yesterday";
  if (hours < 24 * 30) {
    var d = Math.floor(hours / (24 * 30));
    if (future) return d === 1 ? "in 1 day" : "in " + d + " days";
    return d === 1 ? "1 day ago" : d + " days ago";
  }
  if (hours < 24 * 365) {
    var mo = Math.floor(hours / (24 * 30));
    if (future) return mo === 1 ? "in 1 month" : "in " + mo + " months";
    return mo === 1 ? "1 month ago" : mo + " months ago";
  }
  var y = Math.floor(hours / (24 * 365));
  if (future) return y === 1 ? "in 1 year" : "in " + y + " years";
  return y === 1 ? "1 year ago" : y + " years ago";
}

// tioGraphQL mirrors makeGraphQLRequest (single POST, no retry; Go used a
// plain colly collector without the retry middleware). Returns the parsed
// body or null; throws on transport errors like Go's error return.
function tioGraphQL(query, variables) {
  var res = http.fetch(TIO_GRAPHQL, {
    method: "POST",
    body: JSON.stringify({ query: query, variables: variables }),
    headers: { "Content-Type": "application/json", "Accept": "application/json" }
  });
  if (!res || res.status === 0) throw new Error("graphql transport failed");
  var parsed;
  try {
    parsed = JSON.parse(res.body || "");
  } catch (e) {
    throw new Error("graphql parse failed");
  }
  if (parsed && parsed.errors && parsed.errors.length > 0) {
    throw new Error("anilist error: " + parsed.errors[0].message);
  }
  return parsed;
}

function tioTitle(t) {
  t = t || {};
  return t.english || t.romaji || "";
}

function tioMapList(media) {
  var out = [];
  (media || []).forEach(function (m) {
    m = m || {};
    out.push({
      title: tioTitle(m.title),
      img: ((m.coverImage || {}).extraLarge) || "",
      slug: String(m.id),
      source: SOURCE_ID,
      url: TIO_ANILIST + "/anime/" + m.id
    });
  });
  return out;
}

function latest(page) {
  var p = parseInt(page, 10);
  if (isNaN(p) || p < 1) p = 1;
  var resp;
  try {
    resp = tioGraphQL(TIO_Q_LATEST, { page: p, perPage: 30 });
  } catch (e) {
    return [];
  }
  var media = resp && resp.data && resp.data.Page && resp.data.Page.media;
  return tioMapList(media);
}

function search(query, page) {
  // Go short-circuits page "2" (string compare) to [] before any fetch.
  if (String(page) === "2") return [];
  var p = parseInt(page, 10);
  if (isNaN(p) || p < 1) p = 1;
  var resp;
  try {
    resp = tioGraphQL(TIO_Q_SEARCH, { page: p, perPage: 30, search: String(query || "") });
  } catch (e) {
    return [];
  }
  var media = resp && resp.data && resp.data.Page && resp.data.Page.media;
  return tioMapList(media);
}

function info(slug, page, limit) {
  slug = String(slug || "");
  var idInt = parseInt(slug, 10);
  if (isNaN(idInt)) idInt = 0;
  var resp;
  try {
    resp = tioGraphQL(TIO_Q_INFO, { id: idInt });
  } catch (e) {
    return null;
  }
  var media = (resp && resp.data && resp.data.Media) || {};
  var aniBody = http.get(TIO_ANIZIP + "/mappings?anilist_id=" + slug);
  var aniZip = {};
  if (aniBody) {
    try {
      aniZip = JSON.parse(aniBody);
    } catch (e) {
      aniZip = {};
    }
  }
  var episodes = [];
  var mappings = aniZip.mappings || {};
  if (mappings.type === "MOVIE") {
    var path = "/stream/movie/kitsu:" + mappings.kitsu_id + ".json";
    episodes.push({ ep: "1", title: "Movie", by: "", createdAt: "", epId: path, url: path });
  } else {
    Object.keys(aniZip.episodes || {}).forEach(function (k) {
      var v = aniZip.episodes[k] || {};
      if (isNaN(parseFloat(v.episode))) return;
      var ep = String(v.episode);
      episodes.push({
        ep: ep,
        title: ((v.title || {}).en) || "",
        by: "",
        createdAt: tioRelativeDate(v.airDate || ""),
        epId: "/stream/series/kitsu:" + mappings.kitsu_id + ":" + ep + ".json",
        url: BASE_URL + "/stream/series/kitsu:" + mappings.kitsu_id + ":" + ep + ".json"
      });
    });
    episodes.sort(function (a, b) {
      return (parseFloat(b.ep) || 0) - (parseFloat(a.ep) || 0);
    });
  }
  var tags = [];
  ((media.tags || [])).forEach(function (t) {
    if (t && t.name) tags.push({ name: t.name, slug: t.name });
  });
  ((media.genres || [])).forEach(function (g) {
    tags.push({ name: g, slug: g });
  });
  var creator = "N/A";
  var nodes = ((media.studios || {}).nodes) || [];
  if (nodes.length > 0 && nodes[0].name) creator = nodes[0].name;
  var desc = "";
  try {
    desc = utils.cleanTextAdvanced(media.description || "");
  } catch (e) {
    desc = "";
  }
  return {
    title: tioTitle(media.title),
    slug: String(media.id),
    img: ((media.coverImage || {}).extraLarge) || "",
    url: TIO_ANILIST + "/anime/" + media.id,
    year: String(media.seasonYear || 0),
    type: media.format || "",
    status: media.status || "",
    desc: desc,
    tags: tags,
    rating: "N/A",
    episodes: episodes,
    source: SOURCE_ID,
    creator: creator,
    alternativeTitle: ((media.title || {}).native) || "",
    totalEpisodes: 0, totalPages: 0, currentPage: 0
  };
}

function watch(epId, slugParam) {
  epId = String(epId || "");
  var path = epId;
  var slug = String(slugParam || "");
  var url = BASE_URL + "/providers=" + TIO_PROVIDERS + path;
  var data = {
    title: "", slug: slug, url: url, thumbnail: "", source: SOURCE_ID,
    streams: [], subtitles: []
  };
  var slugInt = parseInt(slug, 10);
  if (isNaN(slugInt)) slugInt = 0;
  var resp;
  try {
    resp = tioGraphQL(TIO_Q_WATCH, { id: slugInt });
  } catch (e) {
    return null;
  }
  var media = (resp && resp.data && resp.data.Media) || {};
  data.title = tioTitle(media.title);
  data.thumbnail = ((media.coverImage || {}).extraLarge) || "";
  var body = http.get(url);
  if (!body) return data;
  var streamData;
  try {
    streamData = JSON.parse(body);
  } catch (e) {
    return data;
  }
  (streamData.streams || []).forEach(function (stream) {
    stream = stream || {};
    var target = stream.url || "";
    if (target === "" && stream.infoHash) {
      target = utils.encode("magnet:?xt=urn:btih:" + stream.infoHash) + "&idx=" + (stream.fileIdx || 0);
    }
    if (target === "") return;
    var quality = String(stream.name || "").split("Torrentio\n").join("");
    data.streams.push({
      url: proxy.torrent(target),
      name: stream.title || "",
      quality: quality,
      type: "torrent"
    });
  });
  return data;
}
