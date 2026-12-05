// Chikari plugin for Tori API (goja host).
// Ported from tori_api/controllers/novel/chikari.go
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
// Pure JSON API: /api/series, /api/novels/{slug}, /api/novels/{slug}/chapters,
// chapter bodies at /api/novels/{slug}/chapters/{num}/read.

var API_URL = BASE_URL + "/api";

function ckImage(cover) {
  var c = (cover === null || cover === undefined) ? "" : String(cover).trim();
  if (c === "") return "";
  var abs = c;
  if (abs.indexOf("http://") !== 0 && abs.indexOf("https://") !== 0) {
    abs = BASE_URL.replace(/\/$/, "") + "/" + c.replace(/^\//, "");
  }
  // Go pairs the proxy with a site-root Referer (no &source param there,
  // but &source only triggers a CF-session lookup and is a no-op here).
  return proxy.image(abs, BASE_URL + "/");
}

function ckMapList(items) {
  var out = [];
  for (var i = 0; i < (items || []).length; i++) {
    var item = items[i] || {};
    out.push({
      title: item.title || "",
      img: ckImage(item.cover_url),
      slug: item.slug || "",
      source: SOURCE_ID,
      url: BASE_URL + "/novels/" + (item.slug || "")
    });
  }
  return out;
}

function latest(page) {
  var n = parseInt(page, 10);
  if (isNaN(n) || n < 1) n = 1;
  var limit = 60;
  var offset = (n - 1) * limit;
  var body = http.get(API_URL + "/series?type=novel&sort=updated&limit=" + limit + "&offset=" + offset);
  if (!body) return [];
  var parsed;
  try {
    parsed = JSON.parse(body);
  } catch (e) {
    return [];
  }
  return ckMapList(parsed.items);
}

function search(query, page) {
  var n = parseInt(page, 10);
  if (isNaN(n) || n < 1) n = 1;
  var limit = 36;
  var offset = (n - 1) * limit;
  var body = http.get(API_URL + "/series?type=novel&sort=popular&q=" + utils.encode(query || "") + "&limit=" + limit + "&offset=" + offset);
  if (!body) return [];
  var parsed;
  try {
    parsed = JSON.parse(body);
  } catch (e) {
    return [];
  }
  return ckMapList(parsed.items);
}

function info(slug) {
  slug = slug || "";
  var out = {
    title: "", img: "", desc: "", slug: slug, source: SOURCE_ID,
    alternativeTitle: "", year: "", status: "", type: "",
    url: BASE_URL + "/novels/" + slug, rating: "", artists: [], country: "",
    tags: [], chapters: [], totalChapters: 0, totalPages: 0, currentPage: 0
  };
  var body = http.get(API_URL + "/novels/" + slug);
  if (body) {
    try {
      var detail = JSON.parse(body);
      if (detail.title) out.title = detail.title;
      out.img = ckImage(detail.cover_url);
      out.desc = detail.description || "";
      if (typeof detail.status === "string") {
        if (detail.status.toLowerCase() === "releasing") out.status = "Ongoing";
        else if (detail.status !== "") out.status = "Completed";
      }
      var authors = detail.authors || [];
      for (var a = 0; a < authors.length; a++) {
        var name = String(authors[a].name || "").trim();
        if (name !== "") out.artists.push({ name: name, slug: name });
      }
      var genres = detail.genres || [];
      for (var g = 0; g < genres.length; g++) {
        var gname = String(genres[g].name || "").trim();
        if (gname !== "") out.tags.push({ name: gname, slug: gname });
      }
    } catch (e) { /* fall through with whatever was collected */ }
  }
  var chapters = ckChapters(slug);
  chapters.reverse();
  out.chapters = chapters;
  return out;
}

function read(chId, slug) {
  var id = String(chId || "").replace(/^\//, "");
  var data = {
    slug: slug || "",
    source: SOURCE_ID,
    url: BASE_URL + "/" + id,
    ch: "",
    title: "",
    prev: null,
    next: null,
    read: { url: "", title: "", description: "", content: "" }
  };
  var novelSlug = ckSlugFromChapterID(id, slug || "");
  if (novelSlug !== "") {
    var chapters = ckChapters(novelSlug);
    for (var i = 0; i < chapters.length; i++) {
      if (chapters[i].chId === id) {
        data.ch = chapters[i].ch;
        data.title = chapters[i].title;
        if (i > 0) data.prev = chapters[i - 1];
        if (i < chapters.length - 1) data.next = chapters[i + 1];
        break;
      }
    }
  }
  var body = http.get(BASE_URL + "/" + id);
  if (body) {
    try {
      var parsed = JSON.parse(body);
      if (parsed.title && data.title === "") data.title = parsed.title;
      // The API returns plaintext with \n separators; same <p> transform as Go.
      var parts = String(parsed.body || "").split("\n");
      var htmlParts = [];
      for (var p = 0; p < parts.length; p++) {
        var line = parts[p].trim();
        if (line === "") continue;
        htmlParts.push("<p>" + line + "</p>");
      }
      data.read.content = htmlParts.join("");
    } catch (e) { /* fall through with whatever was collected */ }
  }
  return data;
}

function filterValues() {
  return FILTER_VALUES;
}

function filter(query, page, params) {
  var n = parseInt(page, 10);
  if (isNaN(n) || n < 1) n = 1;
  params = params || {};
  var limit = 60;
  var offset = (n - 1) * limit;
  var sort = ckStr(params.sort);
  if (sort === "") sort = "popular";
  var url = API_URL + "/series?type=novel&sort=" + sort;
  var genres = ckArr(params.genre);
  for (var i = 0; i < genres.length; i++) {
    if (genres[i] !== "") url += "&genre=" + genres[i];
  }
  var exGenres = ckArr(params.genre_exclude);
  for (var j = 0; j < exGenres.length; j++) {
    if (exGenres[j] !== "") url += "&genre_exclude=" + exGenres[j];
  }
  var s = (query || "").trim();
  if (s === "") s = ckStr(params.s).trim();
  if (s !== "") url += "&q=" + utils.encode(s);
  url += "&limit=" + limit + "&offset=" + offset;
  var body = http.get(url);
  if (!body) return [];
  var parsed;
  try {
    parsed = JSON.parse(body);
  } catch (e) {
    return [];
  }
  return ckMapList(parsed.items);
}

function ckStr(v) {
  if (v === undefined || v === null) return "";
  if (typeof v !== "string") v = String(v);
  return v;
}

function ckArr(v) {
  if (v === undefined || v === null) return [];
  if (typeof v === "string") return v === "" ? [] : [v];
  if (Array.isArray(v)) {
    var out = [];
    for (var i = 0; i < v.length; i++) out.push(String(v[i]));
    return out;
  }
  return [String(v)];
}

// ckChapters paginates /chapters with limit=500 until a short batch,
// mirroring Go (ascending order; callers reverse for display).
function ckChapters(slug) {
  var data = [];
  var limit = 500;
  var offset = 0;
  for (;;) {
    var body = http.get(API_URL + "/novels/" + slug + "/chapters?order=asc&limit=" + limit + "&offset=" + offset);
    if (!body) break;
    var parsed;
    try {
      parsed = JSON.parse(body);
      if (!parsed || !Array.isArray(parsed.items)) break;
    } catch (e) {
      break;
    }
    for (var i = 0; i < parsed.items.length; i++) {
      var ch = parsed.items[i] || {};
      var numStr = ckChapterNum(ch.number);
      var chID = "api/novels/" + slug + "/chapters/" + numStr + "/read";
      data.push({
        ch: numStr,
        title: ckStripChapterTitle(ch.title, numStr),
        by: "",
        createdAt: ckRelativeDate(typeof ch.created_at === "string" ? ch.created_at.trim() : ""),
        chId: chID,
        url: BASE_URL + "/" + chID
      });
    }
    if (parsed.items.length < limit) break;
    offset += limit;
  }
  return data;
}

// ckChapterNum normalizes the API `number` field (int/float/string)
// to a clean integer-like string ("5" not "5.0").
function ckChapterNum(v) {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") {
    if (isNaN(v)) return "";
    return (Math.floor(v) === v) ? String(v) : String(v);
  }
  var s = String(v).trim();
  if (s === "") return "";
  var f = parseFloat(s);
  if (isNaN(f)) return s;
  if (f === Math.floor(f) && isFinite(f)) return String(Math.floor(f));
  if (s.indexOf(".") !== -1) s = s.replace(/0+$/, "").replace(/\.$/, "");
  return s;
}

// ckStripChapterTitle removes a leading "Chapter {num}" prefix so
// Title never duplicates the Ch number.
function ckStripChapterTitle(title, num) {
  var t = String(title || "").trim();
  if (t === "") return "";
  num = String(num || "").trim();
  if (num === "") return t;
  var lower = t.toLowerCase();
  var prefixes = ["chapter " + num.toLowerCase(), "chapter" + num.toLowerCase()];
  for (var i = 0; i < prefixes.length; i++) {
    if (lower.indexOf(prefixes[i]) === 0) {
      var rest = t.substring(prefixes[i].length).trim();
      rest = rest.replace(/^[:：\-–—.|·]+/, "").trim();
      return rest;
    }
  }
  return t;
}

// ckSlugFromChapterID extracts the novel slug from a chapter ID shaped
// like "api/novels/{slug}/chapters/{num}/read", falling back to slug.
function ckSlugFromChapterID(id, slug) {
  var parts = String(id || "").replace(/^\/|\/$/g, "").split("/");
  for (var i = 0; i + 1 < parts.length; i++) {
    if (parts[i] === "novels") return parts[i + 1];
  }
  return slug || "";
}

// Mirrors utils.FormatRelativeDate (Go).
function ckRelativeDate(dateStr) {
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

var FILTER_VALUES = [
  { name: "Search", key: "s", placeholder: "Search novels...", type: "input" },
  {
    name: "Sort By", key: "sort", placeholder: "Select sort", type: "select",
    values: [
      { name: "Popular", slug: "popular" },
      { name: "Trending", slug: "trending" },
      { name: "Top Rated", slug: "top_rated" },
      { name: "Recently Updated", slug: "updated" },
      { name: "Recently Added", slug: "added" },
      { name: "Most Bookmarked", slug: "most_bookmarked" }
    ]
  },
  {
    name: "Genres (Include)", key: "genre", type: "multi-select-checkbox",
    values: [
      { name: "Action", slug: "action" },
      { name: "Adventure", slug: "adventure" },
      { name: "Comedy", slug: "comedy" },
      { name: "Drama", slug: "drama" },
      { name: "Ecchi", slug: "ecchi" },
      { name: "Fantasy", slug: "fantasy" },
      { name: "Gender Bender", slug: "gender_bender" },
      { name: "Harem", slug: "harem" },
      { name: "Historical", slug: "historical" },
      { name: "Horror", slug: "horror" },
      { name: "Josei", slug: "josei" },
      { name: "Martial Arts", slug: "martial_arts" },
      { name: "Mature", slug: "mature" },
      { name: "Mecha", slug: "mecha" },
      { name: "Mystery", slug: "mystery" },
      { name: "Psychological", slug: "psychological" },
      { name: "Romance", slug: "romance" },
      { name: "School Life", slug: "school_life" },
      { name: "Sci-Fi", slug: "sci-fi" },
      { name: "Seinen", slug: "seinen" },
      { name: "Shoujo", slug: "shoujo" },
      { name: "Shoujo Ai", slug: "shoujo_ai" },
      { name: "Shounen", slug: "shounen" },
      { name: "Shounen Ai", slug: "shounen_ai" },
      { name: "Slice of Life", slug: "slice_of_life" },
      { name: "Sports", slug: "sports" },
      { name: "Supernatural", slug: "supernatural" },
      { name: "Tragedy", slug: "tragedy" },
      { name: "Yaoi", slug: "yaoi" },
      { name: "Yuri", slug: "yuri" }
    ]
  },
  {
    name: "Genres (Exclude)", key: "genre_exclude", type: "multi-select-checkbox",
    values: [
      { name: "Action", slug: "action" },
      { name: "Adventure", slug: "adventure" },
      { name: "Comedy", slug: "comedy" },
      { name: "Drama", slug: "drama" },
      { name: "Ecchi", slug: "ecchi" },
      { name: "Fantasy", slug: "fantasy" },
      { name: "Gender Bender", slug: "gender_bender" },
      { name: "Harem", slug: "harem" },
      { name: "Historical", slug: "historical" },
      { name: "Horror", slug: "horror" },
      { name: "Josei", slug: "josei" },
      { name: "Martial Arts", slug: "martial_arts" },
      { name: "Mature", slug: "mature" },
      { name: "Mecha", slug: "mecha" },
      { name: "Mystery", slug: "mystery" },
      { name: "Psychological", slug: "psychological" },
      { name: "Romance", slug: "romance" },
      { name: "School Life", slug: "school_life" },
      { name: "Sci-Fi", slug: "sci-fi" },
      { name: "Seinen", slug: "seinen" },
      { name: "Shoujo", slug: "shoujo" },
      { name: "Shoujo Ai", slug: "shoujo_ai" },
      { name: "Shounen", slug: "shounen" },
      { name: "Shounen Ai", slug: "shounen_ai" },
      { name: "Slice of Life", slug: "slice_of_life" },
      { name: "Sports", slug: "sports" },
      { name: "Supernatural", slug: "supernatural" },
      { name: "Tragedy", slug: "tragedy" },
      { name: "Yaoi", slug: "yaoi" },
      { name: "Yuri", slug: "yuri" }
    ]
  }
];
