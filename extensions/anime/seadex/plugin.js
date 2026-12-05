// SeaDex plugin for Tori API (goja host).
// Ported from tori_api/controllers/anime/seadex.go
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// AniList GraphQL (POST, Origin: releases.moe) for metadata + the SeaDex
// API for curated torrents. Magnet fragments are appended VERBATIM here
// (Go only pre-encodes them in the torrentio controller, not in seadex),
// via the proxy.torrent bridge.

var SD_API = BASE_URL + "/api";
var SD_GRAPHQL = "https://graphql.anilist.co";

var SD_Q_LIST = "query($search:String,$ids:[Int],$sort:[MediaSort],$format:[MediaFormat],$page:Int,$perPage:Int){Page(page:$page,perPage:$perPage){pageInfo{total},media(id_in:$ids,type:ANIME,search:$search,sort:$sort,format_not:MUSIC,format_in:$format,status_not_in:[NOT_YET_RELEASED,CANCELLED]){id,title{userPreferred,english},coverImage{large},seasonYear,startDate{year},format,episodes}}}";
var SD_Q_LATEST = "query($search:String,$ids:[Int],$sort:[MediaSort],$format:[MediaFormat],$page:Int,$perPage:Int){Page(page:$page,perPage:$perPage){pageInfo{total},media(id_in:$ids,type:ANIME,search:$search,sort:$sort,format_not:MUSIC,format_in:$format,status_not_in:[NOT_YET_RELEASED,CANCELLED]){id,title{userPreferred,english},coverImage{large},seasonYear,startDate{year},format,episodes}}}";
var SD_Q_INFO = "query ($id: Int) { Media(id: $id, type: ANIME) { id title { romaji english native } coverImage { extraLarge } description status season seasonYear format episodes genres tags { name } studios { nodes { name } } } }";

function sdPostGraphQL(query, variables) {
  var res = http.fetch(SD_GRAPHQL, {
    method: "POST",
    body: JSON.stringify({ query: query, variables: variables }),
    headers: { "Content-Type": "application/json", "Accept": "application/json", "Origin": "https://releases.moe" }
  });
  if (!res || res.status === 0) return null;
  try {
    return JSON.parse(res.body || "");
  } catch (e) {
    return null;
  }
}

// sdListIDs mirrors getSeadexListIDs (CSV text, trimmed, ints only).
function sdListIDs() {
  var body = http.get(SD_API + "/listIDs");
  var out = [];
  if (!body) return out;
  body.split(",").forEach(function (part) {
    var t = part.trim();
    // Mirrors strconv.Atoi (optional sign + digits, so "007" -> 7).
    if (!/^[+-]?\d+$/.test(t)) return;
    out.push(parseInt(t, 10));
  });
  return out;
}

function sdMapList(media) {
  var out = [];
  (media || []).forEach(function (m) {
    m = m || {};
    out.push({
      title: ((m.title || {}).english) || "",
      source: SOURCE_ID,
      img: ((m.coverImage || {}).large) || "",
      slug: String(m.id),
      url: BASE_URL + "/" + m.id
    });
  });
  return out;
}

function latest(page) {
  // Go: Atoi without clamp ("" -> 0 passes through to the query).
  var p = parseInt(page, 10);
  if (isNaN(p)) p = 0;
  var resp = sdPostGraphQL(SD_Q_LATEST, { ids: sdListIDs(), sort: "START_DATE_DESC", page: p, perPage: 30 });
  if (!resp) return [];
  var media = resp && resp.data && resp.data.Page && resp.data.Page.media;
  return sdMapList(media);
}

function search(query, page) {
  var p = parseInt(page, 10);
  if (isNaN(p)) p = 0;
  var resp = sdPostGraphQL(SD_Q_LIST, {
    ids: sdListIDs(), sort: "START_DATE_DESC", page: p,
    search: String(query || ""), perPage: 30
  });
  if (!resp) return [];
  var media = resp && resp.data && resp.data.Page && resp.data.Page.media;
  return sdMapList(media);
}

// sdMediaInfo mirrors getSeadexMediaInfo (single page, expand=trs).
function sdMediaInfo(id) {
  var body = http.get(
    SD_API + "/collections/entries/records?page=1&perPage=1&filter=alID%3D%22" + id + "%22&skipTotal=1&expand=trs",
    { headers: { "Content-Type": "application/json", "Accept": "*/*", "Referer": "https://releases.moe/" } }
  );
  if (!body) return { items: [] };
  try {
    var parsed = JSON.parse(body);
    if (!parsed || !Array.isArray(parsed.items)) return { items: [] };
    return parsed;
  } catch (e) {
    return { items: [] };
  }
}

var SD_PAT1 = /- (\d{2,3})\s*[\[\.]/;
var SD_PAT2 = /S\d{2}E(\d{2,3})/;

// sdFileEpNum mirrors the filename -> episode extraction (no zero-trim;
// info keys on Atoi, watch compares zero-trimmed strings).
function sdFileEpNum(name) {
  var m = SD_PAT1.exec(name || "");
  if (m) return m[1];
  m = SD_PAT2.exec(name || "");
  if (m) return m[1];
  return "";
}

function sdQuality(length, group) {
  var gb = length / (1024 * 1024 * 1024);
  if (gb >= 1) return gb.toFixed(2) + " GB - " + group;
  return (length / (1024 * 1024)).toFixed(0) + " MB - " + group;
}

function info(slug, page, limit) {
  slug = String(slug || "");
  var data = {
    title: "", slug: slug, img: "", url: "", year: "", rating: "N/A",
    type: "", creator: "N/A", source: SOURCE_ID, alternativeTitle: "",
    status: "", desc: "", tags: [], episodes: [],
    totalEpisodes: 0, totalPages: 0, currentPage: 0
  };
  var resp = sdPostGraphQL(SD_Q_INFO, { id: slug });
  if (resp) {
    var media = (resp.data && resp.data.Media) || {};
    var title = ((media.title || {}).english) || "";
    if (title === "") title = ((media.title || {}).romaji) || "";
    data.title = title;
    data.alternativeTitle = ((media.title || {}).romaji) || "";
    data.img = ((media.coverImage || {}).extraLarge) || "";
    var nodes = ((media.studios || {}).nodes) || [];
    if (nodes.length > 0 && nodes[0].name) data.creator = nodes[0].name;
    data.rating = media.status || "";
    ((media.genres || [])).forEach(function (g) {
      data.tags.push({ name: g, slug: g });
    });
    data.desc = (typeof media.description === "string") ? media.description : "";
    data.year = String(media.seasonYear || 0);
    data.type = media.format || "";
    data.status = media.status || "";
    ((media.tags || [])).forEach(function (t) {
      if (t && t.name) data.tags.push({ name: t.name, slug: t.name });
    });
  }
  var eps = [];
  if (data.type === "TV") {
    var seen = {};
    (sdMediaInfo(slug).items || []).forEach(function (item) {
      (((item || {}).expand || {}).trs || []).forEach(function (torrent) {
        ((torrent || {}).files || []).forEach(function (file) {
          var epNum = sdFileEpNum(file.name);
          if (epNum === "") return;
          var n = parseInt(epNum, 10);
          if (isNaN(n)) return;
          seen[n] = true;
        });
      });
    });
    Object.keys(seen).map(Number).sort(function (a, b) { return a - b; }).forEach(function (ep) {
      eps.push({ ep: String(ep), title: "", by: "", createdAt: "", epId: String(ep), url: BASE_URL + "/" + slug });
    });
  }
  if (data.type === "MOVIE") {
    eps.push({ ep: "1", title: "", by: "", createdAt: "", epId: "movie", url: BASE_URL + "/" + slug });
  }
  eps.reverse();
  data.episodes = eps;
  return data;
}

function watch(epId, slugParam) {
  epId = String(epId === undefined || epId === null ? "" : epId);
  var slug = String(slugParam || "");
  var data = {
    title: "", slug: slug, url: BASE_URL + "/" + slug, thumbnail: "",
    source: SOURCE_ID, streams: [], subtitles: []
  };
  // Go 400s nothing here; missing slug just yields empty media info.
  var mediaInfo = sdMediaInfo(slug);
  data.title = "Episode " + epId;
  if (epId === "movie") data.title = "Movie";
  var seen = {};
  (mediaInfo.items || []).forEach(function (item) {
    (((item || {}).expand || {}).trs || []).forEach(function (torrent) {
      torrent = torrent || {};
      if (!torrent.infoHash || torrent.infoHash === "<redacted>") return;
      if (epId === "movie") {
        if (seen[torrent.infoHash]) return;
        seen[torrent.infoHash] = true;
        var totalSize = 0;
        ((torrent.files || [])).forEach(function (f) { totalSize += (f.length || 0); });
        var fileName = torrent.releaseGroup || "";
        if ((torrent.files || []).length > 0) fileName = torrent.files[0].name;
        data.streams.push({
          url: proxy.torrent("magnet:?xt=urn:btih:" + torrent.infoHash),
          quality: sdQuality(totalSize, torrent.releaseGroup),
          name: fileName,
          type: "torrent"
        });
        return;
      }
      ((torrent.files || [])).forEach(function (file, fileIdx) {
        var fileEpNum = sdFileEpNum(file.name);
        fileEpNum = fileEpNum.replace(/^0+/, "");
        if (fileEpNum === "") fileEpNum = "0";
        if (fileEpNum !== epId) return;
        var idx = (torrent.groupedUrl) ? 0 : fileIdx;
        var key = torrent.infoHash + "-" + idx;
        if (seen[key]) return;
        seen[key] = true;
        data.streams.push({
          url: proxy.torrent("magnet:?xt=urn:btih:" + torrent.infoHash + "&idx=" + idx),
          quality: sdQuality(file.length || 0, torrent.releaseGroup),
          name: file.name,
          type: "torrent"
        });
      });
    });
  });
  return data;
}
