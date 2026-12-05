// AllManga plugin for Tori API (goja host).
// Ported from tori_api/controllers/manga/allmanga.go
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
// GraphQL API (api.allanime.day). Encrypted chapter pages are decrypted via
// the host utils.aesGcmDecrypt bridge (same key/iv layout as Go).
// NOTE: the rod/Lightpanda browser path has no JS equivalent and is skipped;
// reads always use the GraphQL (+decrypt) fallback, which is also what Go
// uses whenever the browser is unreachable.

var GQL_URL = "https://api.allanime.day/api";
var IMG_BASE = "https://wp.youtube-anime.com/aln.youtube-anime.com/";
var FALLBACK_DOMAIN = "https://ytimgf.youtube-anime.com/";
var AES_KEY = "Xot36i3lK3:v1";

function amHeaders() {
  return { headers: { "Content-Type": "application/json", "Referer": BASE_URL + "/" } };
}

function amPost(payload) {
  var body = http.post(GQL_URL, payload, amHeaders());
  if (!body) return null;
  try {
    return JSON.parse(body);
  } catch (e) {
    return null;
  }
}

function amImg(thumb) {
  var img = thumb || "";
  if (img.indexOf("https") === -1) img = IMG_BASE + img;
  return proxy.image(img, BASE_URL + "/");
}

function amTitle(item) {
  if (item.englishName && item.englishName.length > 0) return item.englishName;
  return item.name || "";
}

var LATEST_Q = 'query($search: SearchInput, $limit: Int, $page: Int, $translationType: VaildTranslationTypeMangaEnumType, $countryOrigin: VaildCountryOriginEnumType) { mangas(search: $search, limit: $limit, page: $page, translationType: $translationType, countryOrigin: $countryOrigin) { edges { _id name thumbnail englishName } } }';

function latest(page) {
  var n = parseInt(page, 10);
  if (isNaN(n)) n = 0;
  var data = amPost(JSON.stringify({
    query: LATEST_Q,
    variables: { search: { isManga: true, allowAdult: true }, limit: 20, page: n, translationType: "sub", countryOrigin: "ALL" }
  }));
  var out = [];
  var edges = (data && data.data && data.data.mangas && data.data.mangas.edges) || [];
  for (var i = 0; i < edges.length; i++) {
    out.push({
      title: amTitle(edges[i]),
      img: amImg(edges[i].thumbnail),
      slug: edges[i]._id || "",
      source: SOURCE_ID,
      url: BASE_URL + "/manga/" + (edges[i]._id || "")
    });
  }
  return out;
}

function search(query, page) {
  var n = parseInt(page, 10);
  if (isNaN(n)) n = 0;
  var data = amPost(JSON.stringify({
    query: LATEST_Q,
    variables: {
      search: { query: query || "", isManga: true, allowAdult: true },
      limit: 20, page: n, translationType: "sub", countryOrigin: "ALL"
    }
  }));
  var out = [];
  var edges = (data && data.data && data.data.mangas && data.data.mangas.edges) || [];
  for (var i = 0; i < edges.length; i++) {
    out.push({
      title: amTitle(edges[i]),
      img: amImg(edges[i].thumbnail),
      slug: edges[i]._id || "",
      source: SOURCE_ID,
      url: BASE_URL + "/manga/" + (edges[i]._id || "")
    });
  }
  return out;
}

function info(slug) {
  slug = slug || "";
  var out = {
    title: "", img: "", desc: "", slug: slug,
    url: BASE_URL + "/manga/", source: SOURCE_ID,
    alternativeTitle: "", year: "", status: "", type: "",
    rating: "", artists: [], country: "",
    tags: [], chapters: [], totalChapters: 0, totalPages: 0, currentPage: 0
  };
  var data = amPost(JSON.stringify({
    query: "query($id: String!) { manga(_id: $id) { _id name thumbnail description authors genres tags status altNames englishName } }",
    variables: { id: slug }
  }));
  var manga = (data && data.data && data.data.manga) || null;
  if (!manga) return out;
  out.url = BASE_URL + "/manga/" + (manga._id || "");
  out.status = manga.status;
  out.img = amImg(manga.thumbnail);
  out.slug = slug;
  out.desc = utils.cleanTextAdvanced(manga.description || "");
  if (out.desc.length === 0) {
    out.desc = "Alternative Titles:\n";
    (manga.altNames || []).forEach(function (t) { out.desc += t + "\n"; });
  } else {
    out.desc += "\n\nAlternative Titles:\n";
    (manga.altNames || []).forEach(function (t) { out.desc += t + "\n"; });
  }
  out.title = (manga.englishName && manga.englishName.length > 0) ? manga.englishName : (manga.name || "");
  if (manga.year !== undefined && manga.year !== null) out.year = String(manga.year);
  if (manga.status === 1) out.year = "Ongoing";
  (manga.authors || []).forEach(function (a) { out.artists.push({ name: a, slug: a }); });
  (manga.genres || []).forEach(function (g) { out.tags.push({ name: g, slug: g }); });
  (manga.tags || []).forEach(function (t) { out.tags.push({ name: t, slug: t }); });
  var chapters = amChapters(manga._id || "", out.title);
  out.chapters = chapters;
  out.totalChapters = chapters.length;
  return out;
}

function amChapters(slug, title) {
  if (!slug) return [];
  var key = "chapters:" + slug;
  var cached = cache.get(key);
  if (cached) return cached;
  var data = amPost(JSON.stringify({
    query: "query($id: String!, $chapterNumStart: Float!, $chapterNumEnd: Float!) { episodeInfos(showId: $id, episodeNumStart: $chapterNumStart, episodeNumEnd: $chapterNumEnd) { episodeIdNum notes uploadDates } }",
    variables: { id: "manga@" + slug, chapterNumStart: 0, chapterNumEnd: 9999 }
  }));
  var list = (data && data.data && data.data.episodeInfos) || [];
  list.sort(function (a, b) { return (a.episodeIdNum || 0) - (b.episodeIdNum); });
  list.reverse();
  var out = [];
  for (var i = 0; i < list.length; i++) {
    var num = list[i].episodeIdNum;
    if (num === undefined || num === null) num = 0;
    var notes = list[i].notes || "";
    var sub = (list[i].uploadDates && list[i].uploadDates.sub) || "";
    out.push({
      ch: String(num),
      chId: String(num) + "/" + (title || ""),
      title: notes,
      createdAt: mbRelativeDate(sub),
      url: ""
    });
  }
  if (out.length > 0) cache.set(key, out, 300);
  return out;
}

function read(chId, slug) {
  slug = slug || "";
  var parts = (chId || "").split("/");
  var num = parts[0] || "";
  var titlePart = parts.length > 1 ? parts.slice(1).join("/") : "";
  var out = {
    source: SOURCE_ID,
    url: BASE_URL + "/read/" + slug + "/chapter-" + (chId || "") + "-sub",
    ch: "",
    slug: slug,
    title: utils.decode(titlePart),
    prev: null,
    next: null,
    read: []
  };
  var data = amPost(JSON.stringify({
    query: "query($id: String!, $translationType: VaildTranslationTypeMangaEnumType!, $chapterNum: String!) { chapterPages(mangaId: $id, translationType: $translationType, chapterString: $chapterNum) { edges { pictureUrls pictureUrlHead } } }",
    variables: { id: slug, translationType: "sub", chapterNum: num }
  }));
  var edges = [];
  if (data && data.data && data.data.tobeparsed) {
    var plain = utils.aesGcmDecrypt(data.data.tobeparsed, AES_KEY);
    if (plain) {
      try {
        var dec = JSON.parse(plain);
        edges = (dec && dec.chapterPages && dec.chapterPages.edges) || [];
      } catch (e) { /* fall through empty */ }
    }
  } else if (data && data.data && data.data.chapterPages) {
    edges = data.data.chapterPages.edges || [];
  }
  var chapters = amChapters(slug, out.title);
  for (var i = 0; i < chapters.length; i++) {
    if ((chId || "") === chapters[i].chId) {
      out.title = chapters[i].title;
      if (out.title.length === 0) out.title = utils.decode(titlePart);
      out.ch = chapters[i].ch;
      if (i + 1 < chapters.length) out.prev = { ch: "", title: "", by: "", createdAt: "", chId: chapters[i + 1].chId, url: "" };
      if (i - 1 >= 0) out.next = { ch: "", title: "", by: "", createdAt: "", chId: chapters[i - 1].chId, url: "" };
      break;
    }
  }
  if (edges.length === 0) return out;
  var isUrl = /^https?:\/\/.*/;
  var selected = null;
  for (var e = 0; e < edges.length; e++) {
    var pics = edges[e].pictureUrls || [];
    for (var p = 0; p < pics.length; p++) {
      if (isUrl.test(pics[p].url || "") || (edges[e].pictureUrlHead || "").length > 0) {
        selected = edges[e];
        break;
      }
    }
    if (selected) break;
  }
  if (!selected) selected = edges[0];
  var domain = FALLBACK_DOMAIN;
  if ((selected.pictureUrlHead || "").length > 0) {
    domain = selected.pictureUrlHead;
    if (!isUrl.test(domain)) domain = "https://" + domain;
    domain = domain.replace(/\/+$/, "") + "/";
  }
  var urls = selected.pictureUrls || [];
  for (var k = 0; k < urls.length; k++) {
    if (!urls[k].url || urls[k].url.length === 0) continue;
    var imageUrl = isUrl.test(urls[k].url) ? urls[k].url : domain + urls[k].url.replace(/^\/+/, "");
    out.read.push({ img: proxy.image(imageUrl, BASE_URL + "/"), readId: String(urls[k].num || 0) });
  }
  return out;
}

// Mirrors utils.FormatRelativeDate (Go).
function mbRelativeDate(dateStr) {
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
