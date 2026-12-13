// Mangaball plugin for Tori API (goja host).
// Ported from tori_api/controllers/manga/mangaball.go
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, crawl,
// utils, log. Cloudflare sessions + Referer are auto-injected by the host.
// The fire-and-forget views-update POST is intentionally skipped (invisible
// to clients). Chapter listing uses POST chapter-listing-by-title-id (single
// call, mirrors upstream MangaBall.kt getChapterList) with the old
// prev/next crawl.chain walk kept as a fallback. Results cached 5 min.

var API_URL = BASE_URL + "/api/v1";
var COVER_BASE = "https://bulbasaur.poke-black-and-white.net/covers/";
var SEARCH_LIMIT = 24;

function mbTrim(s) {
  return (s || "").replace(/^\/+|\/+$/g, "");
}

function mbQ(params) {
  var parts = [];
  for (var k in params) {
    if (params[k] === undefined || params[k] === null || params[k] === "") continue;
    parts.push(utils.encode(k) + "=" + utils.encode(String(params[k])));
  }
  return parts.join("&");
}

function mbImage(imgUrl) {
  if (!imgUrl) return "";
  var u = imgUrl;
  if (u.indexOf("//") === 0) u = "https:" + u;
  return proxy.image(u, BASE_URL + "/");
}

function mbResolveCover(image) {
  if (!image) return "";
  if (image.cover && image.cover.path) {
    var p = String(image.cover.path).replace(/\\/g, "/").trim();
    if (/^https?:\/\//i.test(p)) return p;
    return COVER_BASE + p.replace(/^\/+/, "");
  }
  var fallbacks = [image.file, image.cdn_mangadex, image.cdn_mangaupdate, image.cdn_mangaupdates];
  for (var i = 0; i < fallbacks.length; i++) {
    if (fallbacks[i] && String(fallbacks[i]).trim() !== "") return String(fallbacks[i]).trim();
  }
  return "";
}

function mbParseStatus(s) {
  switch ((s || "").toLowerCase().trim()) {
    case "ongoing": return "Ongoing";
    case "completed": return "Completed";
    case "hiatus": return "Hiatus";
    case "cancelled": return "Cancelled";
    default: return s || "";
  }
}

function mbNumberToString(n) {
  if (n === null || n === undefined) return "0";
  var s = String(n);
  return s;
}

function mbEscapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function mbSplitChapterTitle(numberStr, name) {
  var num = (numberStr || "").trim();
  var t = (name || "").trim();
  if (t === "") return [numberStr, ""];
  // Preserve a leading volume marker ("Vol. 2") so same-number chapters
  // from different volumes stay distinguishable; it is not a chapter number.
  var vol = "";
  var vm = t.match(/^vol\.?\s*[\d.]+\s+/i);
  if (vm) {
    vol = vm[0].trim();
    t = t.substring(vm[0].length).trim();
  }
  // Strip a leading chapter-number marker: "Chapter 12", "Ch. 12", "Ch 12",
  // "Episode 12", "Ep. 12", "Ep 12", with optional trailing separators.
  if (num !== "") {
    var re = new RegExp("^(?:chapter|ch|episode|ep)\\.?\\s*" + mbEscapeRegExp(num) + "\\b\\s*[-–—:.]*\\s*", "i");
    t = t.replace(re, "").trim();
    // Bare number as the whole name ("12") carries no title text.
    if (t === num) t = "";
  }
  t = t.replace(/^[-–—:. ]+/, "").trim();
  if (vol !== "" && t !== "") t = vol + " " + t;
  else if (vol !== "" && t === "") t = vol;
  return [numberStr, t];
}

function mbMapSearchItem(item) {
  return {
    title: ((item.name || "").trim()),
    img: mbImage(mbResolveCover(item.image)),
    slug: mbTrim(item.slug),
    source: SOURCE_ID,
    url: BASE_URL + "/title-detail/" + mbTrim(item.slug)
  };
}

function mbSearchFetch(url) {
  var body = http.get(url);
  if (!body) return [];
  var data = JSON.parse(body);
  var out = [];
  var items = (data && data.data) || [];
  for (var i = 0; i < items.length; i++) out.push(mbMapSearchItem(items[i]));
  return out;
}

function latest(page) {
  var p = parseInt(page, 10);
  if (!(p >= 1)) p = 1;
  var url = API_URL + "/title/search-advanced?" + mbQ({
    page: p, limit: SEARCH_LIMIT, sort_by: "lastupdate", sort_order: "desc",
    tag_mode: "AND", adult_mode: "all", chapterLanguage: "en"
  });
  return mbSearchFetch(url);
}

function search(query, page) {
  var p = parseInt(page, 10);
  if (!(p >= 1)) p = 1;
  var q = { page: p, limit: SEARCH_LIMIT, tag_mode: "AND", adult_mode: "all", chapterLanguage: "en" };
  var s = (query || "").trim();
  if (s !== "") q.keyword = s;
  else { q.sort_by = "lastupdate"; q.sort_order = "desc"; }
  return mbSearchFetch(API_URL + "/title/search-advanced?" + mbQ(q));
}

function mbTitleDetail(slug) {
  var body = http.get(API_URL + "/title/detail/" + encodeURIComponent(slug));
  if (!body) return {};
  var data = JSON.parse(body);
  return (data && data.data) || {};
}

function info(slug, page, limit) {
  var p = parseInt(page, 10);
  if (!(p >= 1)) p = 1;
  var l = parseInt(limit, 10);
  if (!(l >= 1)) l = 100;
  if (l > 500) l = 500;
  slug = mbTrim(slug);
  var out = {
    title: "", img: "", desc: "", slug: slug, source: SOURCE_ID,
    alternativeTitle: "", year: "", status: "", type: "", url: BASE_URL + "/title-detail/" + slug,
    rating: "", artists: [], country: "", tags: [], chapters: [],
    totalChapters: 0, totalPages: 1, currentPage: 1
  };
  var d = mbTitleDetail(slug);
  if (!d.id && !d.name) return out;
  var titleId = (d.id || "").trim();
  out.title = (d.name || "").trim();
  out.img = mbImage(mbResolveCover(d.image));
  out.slug = mbTrim(d.slug) || slug;
  out.url = BASE_URL + "/title-detail/" + out.slug;
  var desc = ((d.description || []).join("\n\n")).trim();
  var altNames = [];
  (d.alternateName || []).forEach(function (a) {
    a = (a || "").trim();
    if (a !== "") altNames.push("- " + a);
  });
  if (altNames.length > 0) {
    if (desc !== "") desc += "\n\n";
    desc += "Alternative Names: \n" + altNames.join("\n");
    out.alternativeTitle = altNames.join(", ");
  }
  out.desc = desc;
  out.status = mbParseStatus(d.status);
  (d.tags || []).forEach(function (t) {
    var name = ((t && t.name) || "").trim();
    if (name !== "") out.tags.push({ name: name, slug: name.toLowerCase() });
  });
  (d.author || []).forEach(function (a) {
    var name = ((a && a.name) || "").trim();
    if (name !== "") out.artists.push({ name: name, slug: name.toLowerCase() });
  });
  if (titleId === "") return out;
  var all = mbChaptersFull(titleId);
  out.totalChapters = all.length;
  if (all.length === 0) return out;
  var totalPages = Math.ceil(all.length / l);
  if (p > totalPages) p = totalPages;
  out.chapters = all.slice((p - 1) * l, (p - 1) * l + l);
  out.totalPages = totalPages;
  out.currentPage = p;
  return out;
}

function mbSameGroup(a, b) {
  var x = (a || "").trim().toLowerCase();
  var y = (b || "").trim().toLowerCase();
  return x !== "" && x === y;
}

// Find the nearest entry in direction `step` (-1 = newer/next, +1 = older/prev)
// whose chapter number differs from chapters[j]. Prefers the same scanlation
// group; falls back to the closest entry from any group. Skipping same-number
// entries keeps prev/next from landing on another upload of the same chapter.
function mbFindNeighbor(chapters, j, step) {
  var cur = chapters[j];
  var k;
  if (cur.by && cur.by.trim() !== "") {
    for (k = j + step; k >= 0 && k < chapters.length; k += step) {
      if (chapters[k].ch !== cur.ch && mbSameGroup(chapters[k].by, cur.by)) return chapters[k];
    }
  }
  for (k = j + step; k >= 0 && k < chapters.length; k += step) {
    if (chapters[k].ch !== cur.ch) return chapters[k];
  }
  return null;
}

function mbToReadNav(entry) {
  if (!entry) return null;
  return { chId: entry.chId, url: entry.url, ch: entry.ch, title: entry.title, by: entry.by, createdAt: entry.createdAt };
}

function read(chId, slug) {
  var chapterId = mbTrim(chId);
  slug = mbTrim(slug || "");
  var pageUrl = BASE_URL + "/chapter-detail/" + chapterId;
  var out = { source: SOURCE_ID, url: pageUrl, ch: "", slug: slug, title: "", prev: null, next: null, read: [] };
  var body = http.get(API_URL + "/chapter-detail?chapter_id=" + utils.encode(chapterId));
  if (!body) return out;
  var data = JSON.parse(body);
  var ch = (data && data.data && data.data.chapter) || {};
  var titleId = ((ch.title_id) || "").trim();
  var pages = ch.pages || [];
  for (var i = 0; i < pages.length; i++) {
    var pg = (pages[i] || "").trim();
    if (pg === "") continue;
    out.read.push({ img: mbImage(pg), readId: String(i + 1) });
  }
  if (titleId !== "") {
    var chapters = mbChaptersFull(titleId);
    for (var j = 0; j < chapters.length; j++) {
      if (chapters[j].chId === chapterId) {
        out.ch = chapters[j].ch;
        if (chapters[j].title) out.title = chapters[j].title;
        out.prev = mbToReadNav(mbFindNeighbor(chapters, j, 1));
        out.next = mbToReadNav(mbFindNeighbor(chapters, j, -1));
        break;
      }
    }
  }
  if (!out.title) out.title = mbTitleCase(slug.replace(/-/g, " "));
  return out;
}

function chaptersList(slug) {
  slug = mbTrim(slug);
  if (slug === "") return [];
  var d = mbTitleDetail(slug);
  var titleId = ((d && d.id) || "").trim();
  if (titleId === "") return [];
  return mbChaptersFull(titleId);
}

function mbMapChapterEntry(ch) {
  if (!ch || !ch.id) return null;
  if (ch.lang !== undefined && ch.lang !== null && ch.lang !== "" && ch.lang !== "en") return null;
  var numberStr = mbNumberToString(ch.number);
  if (numberStr === "") numberStr = "0";
  var split = mbSplitChapterTitle(numberStr, ch.name || "");
  var groupName = (ch.group && ch.group.name) ? String(ch.group.name).trim() : "";
  var createdRaw = ch.created_at !== undefined && ch.created_at !== null ? ch.created_at : (ch.createdAt || "");
  return {
    ch: split[0],
    title: split[1],
    by: groupName,
    createdAt: mbRelativeDate(mbNormalizeDate(String(createdRaw).trim())),
    chId: String(ch.id).trim(),
    url: BASE_URL + "/chapter-detail/" + String(ch.id).trim()
  };
}

function mbSortChaptersDesc(out) {
  out.sort(function (a, b) {
    var fa = parseFloat(a.ch), fb = parseFloat(b.ch);
    if (!isNaN(fa) && !isNaN(fb)) return fb - fa;
    if (a.ch < b.ch) return 1;
    if (a.ch > b.ch) return -1;
    return 0;
  });
  return out;
}

// Primary path: single POST returning the whole chapter list, mirroring
// upstream MangaBall.kt getChapterList. Unlike prev/next chain-walking this
// cannot drop chapters on side branches or non-English nodes.
function mbChaptersViaListing(titleId) {
  var body = "";
  try {
    body = http.post(
      API_URL + "/chapter/chapter-listing-by-title-id",
      JSON.stringify({ title_id: titleId }),
      { headers: { "Content-Type": "application/json" } }
    );
  } catch (e) {
    return [];
  }
  if (!body) return [];
  var data = null;
  try {
    data = JSON.parse(body);
  } catch (e) {
    return [];
  }
  var items = (data && data.data) || [];
  var out = [];
  for (var i = 0; i < items.length; i++) {
    var mapped = mbMapChapterEntry(items[i]);
    if (mapped) out.push(mapped);
  }
  return mbSortChaptersDesc(out);
}

// Fallback path: walk prev/next chains from both ends (old behavior).
function mbChaptersViaChain(titleId) {
  var d = mbTitleDetailById(titleId);
  var latestID = ((d.latest_chapter_id) || "").trim();
  var firstID = ((d.first_chapter_id) || "").trim();
  var expected = d.chapters_count || 0;
  if (latestID === "") return [];
  var limit = expected;
  if (!(limit >= 1) || limit > 3000) limit = 3000;
  var starts = [latestID];
  if (firstID !== "" && firstID !== latestID) starts.push(firstID);
  var nodes = [];
  try {
    nodes = crawl.chain({
      starts: starts,
      prefix: API_URL + "/chapter-detail?chapter_id=",
      prev: "data.chapter.prev_chapter",
      next: "data.chapter.next_chapter",
      limit: limit
    });
  } catch (e) {
    return [];
  }
  var out = [];
  for (var i = 0; i < nodes.length; i++) {
    var ch = nodes[i] && nodes[i].data && nodes[i].data.chapter;
    var mapped = mbMapChapterEntry(ch);
    if (mapped) out.push(mapped);
  }
  return mbSortChaptersDesc(out);
}

function mbChaptersFull(titleId) {
  titleId = (titleId || "").trim();
  if (titleId === "") return [];
  var key = "chapters:" + titleId;
  try {
    var cached = cache.get(key);
    if (cached) return cached;
  } catch (e) {}
  var listed = mbChaptersViaListing(titleId);
  if (listed && listed.length > 0) {
    try { cache.set(key, listed, 300); } catch (e) {}
    return listed;
  }
  var fb = mbChaptersViaChain(titleId);
  if (fb && fb.length > 0) {
    try { cache.set(key, fb, 300); } catch (e) {}
  }
  return fb || [];
}

function mbTitleDetailById(titleId) {
  var body = http.get(API_URL + "/title/detail/" + encodeURIComponent(titleId));
  if (!body) return {};
  var data = JSON.parse(body);
  return (data && data.data) || {};
}

function mbNormalizeDate(s) {
  if (!s) return "";
  var m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4}) (\d{2}):(\d{2}):(\d{2})$/);
  if (m) {
    var iso = m[3] + "-" + ("0" + m[1]).slice(-2) + "-" + ("0" + m[2]).slice(-2) +
      "T" + m[4] + ":" + m[5] + ":" + m[6] + "Z";
    return iso;
  }
  return s;
}

function mbTitleCase(s) {
  return (s || "").split(" ").map(function (w) {
    return w.length > 0 ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w;
  }).join(" ");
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
    var dd = Math.floor(hours / 24);
    if (future) return dd === 1 ? "in 1 day" : "in " + dd + " days";
    return dd === 1 ? "1 day ago" : dd + " days ago";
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

function filterValues() {
  return FILTER_VALUES;
}

function filter(query, page, params) {
  var p = parseInt(page, 10);
  if (!(p >= 1)) p = 1;
  params = params || {};
  var q = { page: p, limit: SEARCH_LIMIT };
  var s = (query || "").trim();
  if (s === "") s = (params.s !== undefined && params.s !== null) ? String(params.s).trim() : "";
  if (s !== "") q.keyword = s;
  var sortBy = strParam(params.sort_by);
  if (sortBy !== "" && sortBy !== "0") {
    q.sort_by = sortBy;
    q.sort_order = "desc";
    var so = strParam(params.sort_order);
    if (so === "asc" || so === "desc") q.sort_order = so;
  }
  var typ = strParam(params.type);
  if (typ !== "" && typ !== "0") q.type = typ;
  var ol = strParam(params.originalLanguage);
  if (ol !== "" && ol !== "0") q.originalLanguage = ol;
  var demo = strParam(params.publicationDemographic);
  if (demo !== "" && demo !== "0") q.publicationDemographic = demo;
  var st = strParam(params.status);
  if (st !== "" && st !== "0") q.status = st;
  var tm = strParam(params.tag_mode);
  q.tag_mode = (tm === "AND" || tm === "OR") ? tm : "AND";
  var cl = strParam(params.chapterLanguage);
  q.chapterLanguage = (cl !== "" && cl !== "0") ? cl : "en";
  var am = strParam(params.adult_mode);
  q.adult_mode = am !== "" ? am : "all";
  var flat = [];
  var inc = params.included_tags;
  if (typeof inc === "string") inc = [inc];
  (inc || []).forEach(function (v) {
    String(v).split(",").forEach(function (part) {
      part = part.trim();
      if (part !== "") flat.push(part);
    });
  });
  if (flat.length > 0) q.included_tags = flat.join(",");
  var ex = strParam(params.excluded_tags).trim();
  if (ex !== "") q.excluded_tags = ex;
  return mbSearchFetch(API_URL + "/title/search-advanced?" + mbQ(q));
}

function strParam(v) {
  if (v === undefined || v === null) return "";
  if (typeof v !== "string") v = String(v);
  return v;
}

var FILTER_VALUES = [
  {
    "name": "Search",
    "key": "s",
    "placeholder": "Search titles...",
    "type": "input"
  },
  {
    "name": "Sort By",
    "key": "sort_by",
    "type": "select",
    "values": [
      {"name": "Relevance", "slug": "0"},
      {"name": "Latest Updated", "slug": "lastupdate"},
      {"name": "Most Viewed", "slug": "views"},
      {"name": "Top Rated", "slug": "rating"},
      {"name": "Recently Added", "slug": "created_at"},
      {"name": "Title", "slug": "name"}
    ]
  },
  {
    "name": "Sort Order",
    "key": "sort_order",
    "type": "select",
    "values": [
      {"name": "Descending", "slug": "desc"},
      {"name": "Ascending", "slug": "asc"}
    ]
  },
  {
    "name": "Type",
    "key": "type",
    "type": "select",
    "values": [
      {"name": "All", "slug": "0"},
      {"name": "Manga", "slug": "manga"},
      {"name": "Manhwa", "slug": "manhwa"},
      {"name": "Manhua", "slug": "manhua"},
      {"name": "Comics", "slug": "comics"}
    ]
  },
  {
    "name": "Original Language",
    "key": "originalLanguage",
    "type": "select",
    "values": [
      {"name": "All", "slug": "0"},
      {"name": "Japanese", "slug": "ja"},
      {"name": "Korean", "slug": "ko"},
      {"name": "Chinese", "slug": "cn"},
      {"name": "English", "slug": "en"},
      {"name": "Filipino", "slug": "tl"},
      {"name": "French", "slug": "fr"},
      {"name": "German", "slug": "de"},
      {"name": "Indonesian", "slug": "id"},
      {"name": "Italian", "slug": "it"},
      {"name": "Malay", "slug": "ms"},
      {"name": "Polish", "slug": "pl"},
      {"name": "Portuguese (BR)", "slug": "pt-br"},
      {"name": "Russian", "slug": "ru"},
      {"name": "Spanish", "slug": "es"},
      {"name": "Swedish", "slug": "sv"},
      {"name": "Thai", "slug": "th"},
      {"name": "Vietnamese", "slug": "vi"}
    ]
  },
  {
    "name": "Magazine Demographic",
    "key": "publicationDemographic",
    "type": "select",
    "values": [
      {"name": "All", "slug": "0"},
      {"name": "Shounen", "slug": "shounen"},
      {"name": "Shoujo", "slug": "shoujo"},
      {"name": "Seinen", "slug": "seinen"},
      {"name": "Josei", "slug": "josei"}
    ]
  },
  {
    "name": "Publication Status",
    "key": "status",
    "type": "select",
    "values": [
      {"name": "All", "slug": "0"},
      {"name": "Ongoing", "slug": "ongoing"},
      {"name": "Completed", "slug": "completed"},
      {"name": "Hiatus", "slug": "hiatus"},
      {"name": "Cancelled", "slug": "cancelled"}
    ]
  },
  {
    "name": "Tag Mode",
    "key": "tag_mode",
    "type": "select",
    "values": [
      {"name": "AND (all)", "slug": "AND"},
      {"name": "OR (any)", "slug": "OR"}
    ]
  },
  {
    "name": "Translated Chapters",
    "key": "chapterLanguage",
    "type": "select",
    "values": [
      {"name": "English only", "slug": "en"},
      {"name": "All languages", "slug": "0"}
    ]
  },
  {
    "name": "\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500",
    "key": "",
    "type": "separator"
  },
  {
    "name": "Included - Content",
    "key": "included_tags",
    "type": "multi-select-checkbox",
    "values": [
      {"name": "Gore", "slug": "685148d115e8b86aae68e4f3"},
      {"name": "Sexual Violence", "slug": "685146c5f3ed681c80f257e7"}
    ]
  },
  {
    "name": "Included - Format",
    "key": "included_tags",
    "type": "multi-select-checkbox",
    "values": [
      {"name": "4-Koma", "slug": "685148d115e8b86aae68e4ec"},
      {"name": "Adaptation", "slug": "685148cf15e8b86aae68e4de"},
      {"name": "Anthology", "slug": "685148e915e8b86aae68e558"},
      {"name": "Award Winning", "slug": "685148fe15e8b86aae68e5a7"},
      {"name": "Doujinshi", "slug": "6851490e15e8b86aae68e5da"},
      {"name": "Fan Colored", "slug": "6851498215e8b86aae68e704"},
      {"name": "Full Color", "slug": "685148d615e8b86aae68e502"},
      {"name": "Long Strip", "slug": "685148d915e8b86aae68e517"},
      {"name": "Official Colored", "slug": "6851493515e8b86aae68e64a"},
      {"name": "Oneshot", "slug": "685148eb15e8b86aae68e56c"},
      {"name": "Self-Published", "slug": "6851492e15e8b86aae68e633"},
      {"name": "Web Comic", "slug": "685148d715e8b86aae68e50d"}
    ]
  },
  {
    "name": "Included - Genre",
    "key": "included_tags",
    "type": "multi-select-checkbox",
    "values": [
      {"name": "Action", "slug": "685146c5f3ed681c80f257e3"},
      {"name": "Adult", "slug": "689371f0a943baf927094f03"},
      {"name": "Adventure", "slug": "685146c5f3ed681c80f257e6"},
      {"name": "Boys' Love", "slug": "685148ef15e8b86aae68e573"},
      {"name": "Comic", "slug": "68ecab8507ec62d87e62780f"},
      {"name": "Comedy", "slug": "685146c5f3ed681c80f257e5"},
      {"name": "Crime", "slug": "685148da15e8b86aae68e51f"},
      {"name": "Drama", "slug": "685148cf15e8b86aae68e4dd"},
      {"name": "Ecchi", "slug": "6892a73ba943baf927094e37"},
      {"name": "Fantasy", "slug": "685146c5f3ed681c80f257ea"},
      {"name": "Girls' Love", "slug": "685148da15e8b86aae68e524"},
      {"name": "Historical", "slug": "685148db15e8b86aae68e527"},
      {"name": "Horror", "slug": "685148da15e8b86aae68e520"},
      {"name": "Isekai", "slug": "685146c5f3ed681c80f257e9"},
      {"name": "Josei(W)", "slug": "694cc2d9f8014f5e0a63ac73"},
      {"name": "Magical Girls", "slug": "6851490d15e8b86aae68e5d4"},
      {"name": "Manga", "slug": "68ecab1e07ec62d87e627806"},
      {"name": "Manhua", "slug": "68ecab4807ec62d87e62780b"},
      {"name": "Manhwa", "slug": "68ecab3b07ec62d87e627809"},
      {"name": "Mature", "slug": "68932d11a943baf927094e7b"},
      {"name": "Mecha", "slug": "6851490c15e8b86aae68e5d2"},
      {"name": "Medical", "slug": "6851494e15e8b86aae68e66e"},
      {"name": "Mystery", "slug": "685148d215e8b86aae68e4f4"},
      {"name": "Philosophical", "slug": "685148e215e8b86aae68e544"},
      {"name": "Psychological", "slug": "685148d715e8b86aae68e507"},
      {"name": "Revenge", "slug": "694cc2d9f8014f5e0a63ac75"},
      {"name": "Romance", "slug": "685148cf15e8b86aae68e4db"},
      {"name": "Sci-Fi", "slug": "685148cf15e8b86aae68e4da"},
      {"name": "Shoujo(G)", "slug": "694cc2d9f8014f5e0a63ac74"},
      {"name": "Shounen Ai", "slug": "689f0ab1f2e66744c6091524"},
      {"name": "Slice of Life", "slug": "685148d015e8b86aae68e4e3"},
      {"name": "Smut", "slug": "689371f2a943baf927094f04"},
      {"name": "Sports", "slug": "685148f515e8b86aae68e588"},
      {"name": "Superhero", "slug": "6851492915e8b86aae68e61c"},
      {"name": "Thriller", "slug": "685148d915e8b86aae68e51e"},
      {"name": "Tragedy", "slug": "685148db15e8b86aae68e529"},
      {"name": "User Created", "slug": "68932c3ea943baf927094e77"},
      {"name": "Wuxia", "slug": "6851490715e8b86aae68e5c3"},
      {"name": "Yaoi", "slug": "68932f68a943baf927094eaa"},
      {"name": "Yuri", "slug": "6896a885a943baf927094e66"}
    ]
  },
  {
    "name": "Included - Theme",
    "key": "included_tags",
    "type": "multi-select-checkbox",
    "values": [
      {"name": "3D", "slug": "6a0026ba63a8d384c0a4be13"},
      {"name": "Aliens", "slug": "6851490d15e8b86aae68e5d5"},
      {"name": "Animals", "slug": "685148e715e8b86aae68e54b"},
      {"name": "Comics", "slug": "68bf09ff8fdeab0b6a9bc2b7"},
      {"name": "Cooking", "slug": "685148d215e8b86aae68e4f8"},
      {"name": "Crossdressing", "slug": "685148df15e8b86aae68e534"},
      {"name": "Delinquents", "slug": "685148d915e8b86aae68e519"},
      {"name": "Demons", "slug": "685146c5f3ed681c80f257e4"},
      {"name": "Genderswap", "slug": "685148d715e8b86aae68e505"},
      {"name": "Ghosts", "slug": "685148d615e8b86aae68e501"},
      {"name": "Gyaru", "slug": "685148d015e8b86aae68e4e8"},
      {"name": "Harem", "slug": "685146c5f3ed681c80f257e8"},
      {"name": "Hentai", "slug": "68bfceaf4dbc442a26519889"},
      {"name": "Incest", "slug": "685148f215e8b86aae68e584"},
      {"name": "Loli", "slug": "685148d715e8b86aae68e506"},
      {"name": "Mafia", "slug": "685148d915e8b86aae68e518"},
      {"name": "Magic", "slug": "685148d715e8b86aae68e509"},
      {"name": "Manhwa 18+", "slug": "68f5f5ce5f29d3c1863dec3a"},
      {"name": "Martial Arts", "slug": "6851490615e8b86aae68e5c2"},
      {"name": "Military", "slug": "685148e215e8b86aae68e541"},
      {"name": "Monster Girls", "slug": "685148db15e8b86aae68e52c"},
      {"name": "Monsters", "slug": "685146c5f3ed681c80f257e2"},
      {"name": "Music", "slug": "685148d015e8b86aae68e4e4"},
      {"name": "Ninja", "slug": "685148d715e8b86aae68e508"},
      {"name": "Office Workers", "slug": "685148d315e8b86aae68e4fd"},
      {"name": "Police", "slug": "6851498815e8b86aae68e714"},
      {"name": "Post-Apocalyptic", "slug": "685148e215e8b86aae68e540"},
      {"name": "Reincarnation", "slug": "685146c5f3ed681c80f257e1"},
      {"name": "Reverse Harem", "slug": "685148df15e8b86aae68e533"},
      {"name": "Samurai", "slug": "6851490415e8b86aae68e5b9"},
      {"name": "School Life", "slug": "685148d015e8b86aae68e4e7"},
      {"name": "Seinen", "slug": "6a0025c263a8d384c0a4be07"},
      {"name": "Shota", "slug": "685148d115e8b86aae68e4ed"},
      {"name": "Supernatural", "slug": "685148db15e8b86aae68e528"},
      {"name": "Survival", "slug": "685148cf15e8b86aae68e4dc"},
      {"name": "Time Travel", "slug": "6851490c15e8b86aae68e5d1"},
      {"name": "Traditional Games", "slug": "6851493515e8b86aae68e645"},
      {"name": "Vampires", "slug": "685148f915e8b86aae68e597"},
      {"name": "Video Games", "slug": "685148e115e8b86aae68e53c"},
      {"name": "Villainess", "slug": "6851492115e8b86aae68e602"},
      {"name": "Virtual Reality", "slug": "68514a1115e8b86aae68e83e"},
      {"name": "Zombies", "slug": "6851490c15e8b86aae68e5d3"}
    ]
  },
  {
    "name": "Excluded Tag IDs (comma-separated)",
    "key": "excluded_tags",
    "placeholder": "e.g. 685146c5f3ed681c80f257e3",
    "type": "input"
  }
];
