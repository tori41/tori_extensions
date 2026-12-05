// Torrentio (TV) plugin for Tori API (goja host).
// Ported from tori_api/controllers/tv/torrentio.go
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// JustWatch GraphQL + Cinemeta + Torrentio streams. NOTE the swapped
// Name/Quality convention vs the anime torrentio controller (here
// Name = stream title text, Quality = sanitized name). Magnet links go
// through the proxy.torrent bridge. Go 400/500s (bad slug, GraphQL
// failure) surface as null/[] here — JS has no error channel.

var TIO_JW_API = "https://apis.justwatch.com/graphql";
var TIO_JUSTWATCH = "https://justwatch.com";
var TIO_PROVIDERS = "providers=yts,eztv,rarbg,1337x,kickasstorrents,torrentgalaxy,magnetdl,nyaasi,rutor,rutracker";

var TIO_Q_LIST = "query GetPopularTitles($country: Country!, $first: Int!, $language: Language!, $offset: Int, $searchQuery: String, $packages: [String!]!, $objectTypes: [ObjectType!]!, $popularTitlesSortBy: PopularTitlesSorting!, $releaseYear: IntFilter) { popularTitles(country: $country, first: $first, offset: $offset, sortBy: $popularTitlesSortBy, filter: {objectTypes: $objectTypes, searchQuery: $searchQuery, packages: $packages, genres: [], excludeGenres: [], releaseYear: $releaseYear}) { edges { node { id objectType content(country: $country, language: $language) { fullPath title shortDescription externalIds { imdbId } posterUrl } } } } }";
var TIO_Q_INFO = "query GetUrlTitleDetails($fullPath: String!, $country: Country!, $language: Language!) { urlV2(fullPath: $fullPath) { node { ... on MovieOrShowOrSeason { id objectType content(country: $country, language: $language) { title shortDescription externalIds { imdbId } posterUrl genres { translation(language: $language) } } } } } }";

// tioPageInt mirrors fmt.Sscanf(page, "%d") with pageInt preset to 1
// (leading whitespace skipped, optional sign, leading digits; else 1).
function tioPageInt(page) {
  var s = String(page === undefined || page === null ? "" : page).replace(/^\s+/, "");
  var m = s.match(/^[+-]?\d+/);
  return m ? parseInt(m[0], 10) : 1;
}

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
    var d = Math.floor(hours / 24);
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

function tioJWPost(query, variables) {
  var res = http.fetch(TIO_JW_API, {
    method: "POST",
    body: JSON.stringify({ query: query, variables: variables }),
    headers: { "Content-Type": "application/json; charset=utf-8" }
  });
  if (!res || res.status === 0) return null;
  try {
    return JSON.parse(res.body || "");
  } catch (e) {
    return null;
  }
}

function tioTypeStr(objectType) {
  if (objectType === "MOVIE") return "movie";
  if (objectType !== "SHOW") return objectType;
  return "series";
}

function tioMapList(edges) {
  var out = [];
  (edges || []).forEach(function (edge) {
    var node = (edge && edge.node) || {};
    var content = node.content || {};
    var typeStr = tioTypeStr(node.objectType);
    var poster = "https://images.justwatch.com" + (content.posterUrl || "");
    poster = poster.replace("{profile}", "s276").replace("{format}", "webp");
    out.push({
      title: content.title || "",
      img: poster,
      slug: (content.externalIds && content.externalIds.imdbId || "") + "," + typeStr + "," + (content.fullPath || ""),
      source: SOURCE_ID,
      url: TIO_JUSTWATCH + (content.fullPath || "")
    });
  });
  return out;
}

function tioList(searchQuery, page) {
  var pageInt = tioPageInt(page);
  var perPage = 40, offset = (pageInt - 1) * perPage;
  var resp = tioJWPost(TIO_Q_LIST, {
    first: perPage, offset: offset, platform: "WEB", country: "US",
    language: "en", searchQuery: searchQuery, packages: [], objectTypes: [],
    popularTitlesSortBy: "TRENDING", releaseYear: { min: 0, max: 0 }
  });
  if (!resp) return [];
  var edges = resp && resp.data && resp.data.popularTitles && resp.data.popularTitles.edges;
  return tioMapList(edges);
}

function latest(page) {
  return tioList("", page);
}

function search(query, page) {
  return tioList(String(query || ""), page);
}

// tioJustwatchInfo mirrors justwatchInfo (fullPath from slug part 3).
function tioJustwatchInfo(slug) {
  var data = {
    title: "", slug: slug, img: "", url: "", year: "", rating: "N/A",
    type: "", creator: "", source: SOURCE_ID, alternativeTitle: "",
    status: "", desc: "", tags: [], episodes: [],
    totalEpisodes: 0, totalPages: 0, currentPage: 0
  };
  var parts = String(slug || "").split(",");
  data.url = BASE_URL + (parts[2] || "");
  var resp = tioJWPost(TIO_Q_INFO, { fullPath: parts[2] || "", country: "US", language: "en" });
  if (!resp) return data;
  var content = (resp.data && resp.data.urlV2 && resp.data.urlV2.node && resp.data.urlV2.node.content) || {};
  data.title = content.title || "";
  data.desc = content.shortDescription || "";
  var poster = "https://images.justwatch.com" + (content.posterUrl || "");
  data.img = poster.replace("{profile}", "s718").replace("{format}", "webp");
  ((content.genres || [])).forEach(function (g) {
    if (g && g.translation) data.tags.push({ name: g.translation, slug: g.translation });
  });
  return data;
}

function info(slug, page, limit) {
  slug = String(slug || "");
  // Go 400s on <3 comma parts (and panics deeper); null here.
  var parts = slug.split(",");
  if (parts.length < 3) return null;
  var imdbId = parts[0], fullPath = parts[2];
  var data = tioJustwatchInfo(slug);
  data.slug = slug;
  data.url = TIO_JUSTWATCH + fullPath;
  data.rating = "N/A";
  var cmType = parts[1].toLowerCase();
  var body = http.get("https://cinemeta-live.strem.io/meta/" + cmType + "/" + imdbId + ".json");
  if (!body) return data;
  var parsed;
  try {
    parsed = JSON.parse(body);
  } catch (e) {
    return data;
  }
  var meta = (parsed && parsed.meta) || {};
  if (meta.type === "movie") {
    data.episodes.push({
      ep: "1", title: "", by: "", createdAt: "",
      epId: meta.id, url: BASE_URL + "/stream/movie/" + meta.id + ".json"
    });
  } else if (meta.type === "series") {
    ((meta.videos || [])).forEach(function (video) {
      video = video || {};
      if (video.season === 0) return;
      data.episodes.push({
        ep: video.season + "." + video.number,
        title: "S" + video.season + ":E" + video.number + " - " + (video.title || ""),
        by: "", createdAt: tioRelativeDate(video.released || ""),
        epId: video.id, url: BASE_URL + "/stream/series/" + video.id + ".json"
      });
    });
    data.episodes.reverse();
  }
  return data;
}

function watch(epId, slugParam) {
  epId = String(epId || "");
  var id = epId;
  if (id.indexOf("/") >= 0) {
    var sp = id.split("/");
    id = sp[sp.length - 1];
  }
  if (id.slice(-5) === ".json") id = id.substring(0, id.length - 5);
  var typeStr = id.indexOf(":") >= 0 ? "series" : "movie";
  var url = BASE_URL + "/" + TIO_PROVIDERS + "/stream/" + typeStr + "/" + id + ".json";
  var slug = String(slugParam || "");
  var data = {
    title: "", slug: slug, url: url, thumbnail: "",
    source: SOURCE_ID, streams: [], subtitles: []
  };
  var jw = tioJustwatchInfo(slug);
  data.title = jw.title;
  data.thumbnail = jw.img;
  var body = http.get(url);
  if (!body) return data;
  var parsed;
  try {
    parsed = JSON.parse(body);
  } catch (e) {
    return data;
  }
  ((parsed && parsed.streams) || []).forEach(function (stream) {
    stream = stream || {};
    var target = stream.url || "";
    if (target === "" && stream.infoHash) {
      target = utils.encode("magnet:?xt=urn:btih:" + stream.infoHash) + "&idx=" + (stream.fileIdx || 0);
    }
    if (target === "") return;
    var quality = stream.title || "";
    var name = String(stream.name || "").split("Torrentio\n").join("");
    data.streams.push({
      url: proxy.torrent(target), name: quality, quality: name, type: "torrent"
    });
  });
  return data;
}
