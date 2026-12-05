// Bunkobon plugin for Tori API (goja host).
// Ported from tori_api/controllers/novel/bunkobon.go
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
// JSON API (bunkobon.moe/api). Chapter bodies come from cached EPUBs via
// the epub.html bridge (same shared helper as Go); internal EPUB images
// stay on the Go /epub-image endpoint (registered in NovelRoutes).

// bbParseSlug mirrors helper.BunkobonParseSlug: "3343/en", "3343",
// "/series/3343/en" or full URL -> [id, lang] (default "en").
function bbParseSlug(s) {
  s = String(s || "").trim();
  if (s === "") return ["", "en"];
  var h = s.search(/[?#]/);
  if (h >= 0) s = s.substring(0, h);
  if (s.indexOf("http://") === 0 || s.indexOf("https://") === 0) {
    var m = s.match(/^https?:\/\/[^\/]+(\/.*)?$/);
    s = (m && m[1]) || "";
  }
  s = s.replace(/^\/+|\/+$/g, "");
  var parts = s === "" ? [] : s.split("/");
  while (parts.length > 0 && (parts[0] === "series" || parts[0] === "book" ||
         parts[0] === "read" || parts[0] === "t")) parts.shift();
  var id = "", lang = "en";
  if (parts.length > 0) id = parts[0].trim();
  if (parts.length > 1) {
    var l = parts[1].trim().toLowerCase();
    if (l === "en" || l === "ut" || l === "jp" || l === "ja") {
      lang = (l === "ja") ? "jp" : l;
    }
  }
  return [id, lang];
}

function bbIDString(v) {
  if (v === null || v === undefined) return "";
  if (typeof v === "string") return v.trim();
  if (typeof v === "number") return String(Math.trunc(v));
  return String(v).trim();
}

function bbCover(raw) {
  var r = String(raw || "").trim();
  if (r === "") return "";
  return proxy.image(r, BASE_URL + "/");
}

function bbSeriesCover(id) {
  id = String(id || "").trim();
  if (id === "") return "";
  // Covers live under /data/official/covers/ even for jp titles.
  return BASE_URL + "/data/official/covers/" + utils.encode(id) + ".webp";
}

function bbLangMatch(bookLang, reqLang) {
  var bl = String(bookLang || "").trim().toLowerCase();
  var rl = String(reqLang || "").trim().toLowerCase();
  if (bl === "") return true;
  if (bl === rl) return true;
  if ((rl === "jp" && bl === "ja") || (rl === "ja" && bl === "jp")) return true;
  return false;
}

function bbStatus(s) {
  switch (String(s || "").trim().toLowerCase()) {
    case "ongoing": return "Ongoing";
    case "completed":
    case "complete":
    case "finished": return "Completed";
    case "hiatus": return "OnHiatus";
    default:
      if (String(s || "").trim() === "") return "Unknown";
      return String(s).trim();
  }
}

// bunkobonReleaseDate converts an int YYYYMMDD stamp to YYYY-MM-DD.
function bbReleaseDate(n) {
  n = Math.trunc(Number(n) || 0);
  if (n <= 0) return "";
  var year = Math.floor(n / 10000);
  var month = Math.floor((n % 10000) / 100);
  var day = n % 100;
  if (year < 1000 || month < 1 || month > 12 || day < 1 || day > 31) {
    if (year >= 1000) return String(year);
    return "";
  }
  function p2(x) { return (x < 10 ? "0" : "") + x; }
  return year + "-" + p2(month) + "-" + p2(day);
}

function bbReleaseYear() {
  for (var i = 0; i < arguments.length; i++) {
    var v = Number(arguments[i]) || 0;
    if (v > 0) {
      var d = bbReleaseDate(v);
      if (d.length >= 4) return d.substring(0, 4);
    }
  }
  return "";
}

// bunkobonVolumeNumber extracts the volume number from a book title,
// falling back to the site sort_order.
function bbVolumeNumber(title, order) {
  var t = String(title || "").trim();
  if (t === "" && order > 0) return String(order);
  var m = t.match(/(?:vol(?:ume)?\.?\s*|第\s*)([0-9]+(?:\.[0-9]+)?)/i);
  if (m) {
    var f = parseFloat(m[1]);
    if (!isNaN(f) && Math.floor(f) === f) return String(Math.floor(f));
    return m[1].trim();
  }
  var m2 = t.match(/([0-9]+(?:\.[0-9]+)?)\s*$/);
  if (m2) {
    var f2 = parseFloat(m2[1]);
    if (!isNaN(f2) && Math.floor(f2) === f2) return String(Math.floor(f2));
    return m2[1].trim();
  }
  if (order > 0) return String(order);
  return "";
}

// bunkobonStripVolumeTitle removes a leading volume marker (verified
// separator classes: TrimLeft uses | U+007C; 第 rule uses ・ U+30FB).
function bbStripVolumeTitle(title, num) {
  var t = String(title || "").trim();
  if (t === "") return "";
  var lower = t.toLowerCase();
  num = String(num || "").trim();
  if (num !== "") {
    var prefixes = ["volume " + num, "vol. " + num, "vol " + num];
    for (var i = 0; i < prefixes.length; i++) {
      if (lower.indexOf(prefixes[i].toLowerCase()) === 0) {
        return t.substring(prefixes[i].length).trim().replace(/^[:：\-–—.|\xb7]+/, "").trim();
      }
    }
  }
  var m = t.match(/^(?:volume|vol\.?)\s*[0-9]+(?:\.[0-9]+)?\s*[:\-–—.|\xb7]?\s*(.*)$/i);
  if (m) return m[1].trim();
  var m2 = t.match(/^第\s*[0-9]+\s*巻\s*[:：\-–—・]?\s*(.*)$/);
  if (m2) return m2[1].trim();
  return t;
}

function bbCleanDesc(s) {
  s = String(s || "").trim();
  if (s === "") return "";
  s = s.replace(/\[From \[([^\]]+)\]\((https?:\/\/[^)\s]+)\)\]/g, "From $1");
  s = s.replace(/[ \t]*\n[ \t]*/g, "\n").replace(/[ \t]{2,}/g, " ").replace(/\n{3,}/g, "\n\n");
  return s.trim();
}

function bbCatalogFetch(apiURL) {
  var out = [];
  var body = http.get(apiURL);
  if (!body) return out;
  var parsed;
  try {
    parsed = JSON.parse(body);
  } catch (e) {
    return out;
  }
  var items = (parsed && parsed.items) || [];
  for (var i = 0; i < items.length; i++) {
    var it = items[i] || {};
    var id = bbIDString(it.ranobedbId);
    if (id === "" || String(it.title || "").trim() === "") continue;
    var lang = String(it.lang || "").trim().toLowerCase();
    if (lang === "en" || lang === "ut" || lang === "jp" || lang === "ja") {
      if (lang === "ja") lang = "jp";
    } else {
      lang = "en";
    }
    out.push({
      title: String(it.title).trim(),
      img: bbCover(bbSeriesCover(id)),
      slug: id + "/" + lang,
      source: SOURCE_ID,
      url: BASE_URL + "/series/" + id + "/" + lang
    });
  }
  return out;
}

function latest(page) {
  var n = parseInt(page, 10);
  if (isNaN(n) || n < 1) n = 1;
  var limit = 20, offset = (n - 1) * limit;
  return bbCatalogFetch(BASE_URL + "/api/catalog?cat=all&sort=newest&limit=" + limit + "&offset=" + offset);
}

function search(query, page) {
  var s = String(query || "").trim();
  var n = parseInt(page, 10);
  if (isNaN(n) || n < 1) n = 1;
  if (s === "") return [];
  var limit = 20, offset = (n - 1) * limit;
  return bbCatalogFetch(BASE_URL + "/api/catalog?cat=all&sort=az&limit=" + limit + "&offset=" + offset + "&q=" + utils.encode(s));
}

function bbSeriesDetail(seriesID, lang) {
  var body = http.get(BASE_URL + "/api/series?id=" + utils.encode(seriesID) + "&lang=" + lang);
  if (!body) return null;
  try {
    return JSON.parse(body);
  } catch (e) {
    return null;
  }
}

// bbChapters returns the FULL volume list newest-first (highest sort_order).
// ChID is the stable "{bookId}/{lang}".
function bbChapters(seriesID, lang) {
  var data = [];
  if (String(seriesID || "").trim() === "") return data;
  var parsed = bbSeriesDetail(seriesID, lang);
  if (!parsed) return data;
  var vols = [];
  (parsed.books || []).forEach(function (b) {
    b = b || {};
    if (b.hidden || b.locked) return;
    if (!bbLangMatch(b.lang, lang)) return;
    vols.push({ order: b.sort_order || 0, entry: b });
  });
  vols.sort(function (a, b) { return b.order - a.order; });
  for (var i = 0; i < vols.length; i++) {
    var bookID = bbIDString(vols[i].entry.id);
    if (bookID === "") continue;
    var v = vols[i].entry;
    var num = bbVolumeNumber(v.title, vols[i].order);
    var date = "";
    var d = bbReleaseDate(v.c_release_date || 0);
    if (d !== "") date = rbRelativeDate(d);
    data.push({
      ch: num,
      title: bbStripVolumeTitle(v.title, num),
      by: "",
      createdAt: date,
      chId: bookID + "/" + lang,
      url: BASE_URL + "/book/" + bookID + "/" + lang
    });
  }
  return data;
}

// Mirrors utils.FormatRelativeDate (Go).
function rbRelativeDate(dateStr) {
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

function info(slug, page, limit) {
  var parts = bbParseSlug(slug);
  var seriesID = parts[0], lang = parts[1];
  // Go 400s on empty slug; JS has no error channel — empty skeleton.
  var n = parseInt(page, 10);
  if (isNaN(n) || n < 1) n = 1;
  var lim = parseInt(limit, 10);
  if (isNaN(lim) || lim <= 0) lim = 100;
  if (lim > 500) lim = 500;
  var out = {
    title: "", img: "", desc: "", slug: (seriesID ? seriesID + "/" + lang : ""), source: SOURCE_ID,
    alternativeTitle: "", year: "", status: "", type: "",
    url: BASE_URL + "/series/" + utils.encode(seriesID) + "/" + lang, rating: "", artists: [], country: "",
    tags: [], chapters: [], totalChapters: 0, totalPages: 1, currentPage: 1
  };
  var parsed = seriesID ? bbSeriesDetail(seriesID, lang) : null;
  if (!parsed) return out;
  if (lang === "jp") {
    if (parsed.title_orig) out.title = parsed.title_orig;
    else if (parsed.title) out.title = parsed.title;
  } else if (parsed.title) {
    out.title = parsed.title;
  }
  var desc = String((parsed.book_description && parsed.book_description.description) || "").trim();
  if (lang === "jp") {
    var jd = String((parsed.book_description && parsed.book_description.description_ja) || "").trim();
    if (jd !== "") desc = jd;
    else if (parsed.description) desc = String(parsed.description).trim();
  }
  if (desc === "") desc = String(parsed.description || "").trim();
  out.desc = bbCleanDesc(desc);
  out.status = bbStatus(parsed.publication_status);
  if (parsed.rating && parsed.rating.score > 0) out.rating = Number(parsed.rating.score).toFixed(2);
  out.type = "Light Novel";
  var year = bbReleaseYear(parsed.c_start_date, parsed.start_date);
  if (year !== "") out.year = year;
  var seen = {};
  (parsed.staff || []).forEach(function (s) {
    s = s || {};
    var name = String(s.romaji || "").trim();
    if (lang === "jp" || name === "") name = String(s.name || "").trim();
    if (name === "" || seen["a:" + name]) return;
    seen["a:" + name] = true;
    out.artists.push({ name: name, slug: name });
  });
  (parsed.tags || []).forEach(function (t) {
    t = t || {};
    var name = String(t.name || "").trim();
    if (lang === "jp") {
      if (t.name_ja) name = String(t.name_ja).trim();
      else if (t.name_orig) name = String(t.name_orig).trim();
    }
    if (name === "" || seen["t:" + name]) return;
    seen["t:" + name] = true;
    out.tags.push({ name: name, slug: name });
  });
  out.img = bbCover(bbSeriesCover(seriesID));
  // Go 404s on empty title; JS has no error channel — skeleton as-is.
  var all = bbChapters(seriesID, lang);
  out.totalChapters = all.length;
  if (all.length === 0) {
    out.totalPages = 1;
    out.currentPage = 1;
    return out;
  }
  var totalPages = Math.ceil(all.length / lim);
  if (n > totalPages) n = totalPages;
  out.chapters = all.slice((n - 1) * lim, (n - 1) * lim + lim);
  out.totalPages = totalPages;
  out.currentPage = n;
  return out;
}

function chaptersList(slug) {
  var parts = bbParseSlug(slug);
  return bbChapters(parts[0], parts[1]);
}

function bbBookDetail(bookID, lang) {
  var body = http.get(BASE_URL + "/api/books?id=" + utils.encode(bookID) + "&lang=" + lang);
  if (!body) return null;
  try {
    return JSON.parse(body);
  } catch (e) {
    return null;
  }
}

function read(chId, slug) {
  var sp = bbParseSlug(slug);
  var seriesID = sp[0], seriesLang = sp[1];
  var bp = bbParseSlug(chId);
  var bookID = bp[0], bookLang = bp[1];
  if (bookLang === "all" || bookLang === "") bookLang = seriesLang;
  // Go 400s on missing chapter id; null here.
  if (bookID === "") return null;
  if (seriesID === "") {
    var det = bbBookDetail(bookID, bookLang);
    if (det && det.series) seriesID = bbIDString(det.series.id);
  }
  var pageURL = BASE_URL + "/book/" + utils.encode(bookID) + "/" + bookLang;
  var data = {
    slug: seriesID + "/" + bookLang, source: SOURCE_ID, url: pageURL,
    ch: "", title: "", prev: null, next: null,
    read: { url: "", title: "", description: "", content: "" }
  };
  var parsed = bbBookDetail(bookID, bookLang);
  if (!parsed || (bbIDString(parsed.id) === "" && String(parsed.title || "").trim() === "")) {
    // Go 404s ("no book info"); null here.
    return null;
  }
  var hasMapping = !!parsed.hasEpubMapping;
  if (hasMapping && String(parsed.title || "").trim() !== "") {
    data.title = String(parsed.title).trim();
  }
  var content = "";
  if (hasMapping) {
    try {
      content = epub.html(bookID, bookLang) || "";
    } catch (e) {
      content = "";
    }
  }
  // Go 404s on empty content; null here.
  if (String(content).trim() === "") return null;
  data.read.content = content;
  data.read.title = data.title;
  data.read.url = pageURL;
  if (seriesID !== "") {
    var chapters = bbChapters(seriesID, bookLang);
    var want = bookID + "/" + bookLang;
    for (var i = 0; i < chapters.length; i++) {
      if (chapters[i].chId === want) {
        data.ch = chapters[i].ch;
        if (data.title === "") data.title = chapters[i].title;
        if (i > 0) data.next = chapters[i - 1];
        if (i < chapters.length - 1) data.prev = chapters[i + 1];
        break;
      }
    }
  }
  return data;
}

function filterValues() {
  return FILTER_VALUES;
}

function filter(query, page, params) {
  params = params || {};
  var n = parseInt(page, 10);
  if (isNaN(n) || n < 1) n = 1;
  var limit = 20, offset = (n - 1) * limit;
  var cat = String(params.cat === undefined || params.cat === null ? "" : params.cat).trim().toLowerCase();
  if (cat !== "en" && cat !== "ut" && cat !== "jp" && cat !== "all") cat = "all";
  var sortMode = String(params.sort === undefined || params.sort === null ? "" : params.sort).trim().toLowerCase();
  if (sortMode !== "az" && sortMode !== "newest" && sortMode !== "oldest") sortMode = "az";
  var url = BASE_URL + "/api/catalog?cat=" + cat + "&sort=" + sortMode;
  var q = String(query || "").trim();
  if (q === "") q = String(params.s === undefined || params.s === null ? "" : params.s).trim();
  if (q !== "") url += "&q=" + utils.encode(q);
  ["genre", "tag"].forEach(function (key) {
    var vals = params[key];
    if (vals === undefined || vals === null) return;
    if (typeof vals === "string") vals = [vals];
    if (!Array.isArray(vals)) vals = [String(vals)];
    vals.forEach(function (v) {
      v = String(v).trim();
      if (v !== "") url += "&" + key + "=" + utils.encode(v);
    });
  });
  url += "&limit=" + limit + "&offset=" + offset;
  return bbCatalogFetch(url);
}

var FILTER_VALUES = [
  { name: "Search", key: "s", placeholder: "Search light novels...", type: "input" },
  {
    name: "Category", key: "cat", placeholder: "Select category", type: "select",
    values: [
      { name: "All", slug: "all" },
      { name: "Official", slug: "en" },
      { name: "Unofficial", slug: "ut" },
      { name: "Japanese", slug: "jp" }
    ]
  },
  {
    name: "Sort By", key: "sort", placeholder: "Select sort", type: "select",
    values: [
      { name: "A–Z", slug: "az" },
      { name: "Newest", slug: "newest" },
      { name: "Oldest", slug: "oldest" }
    ]
  },
  {
    name: "Genres", key: "genre", type: "multi-select-checkbox",
    values: [
      { name: "Action", slug: "action" },
      { name: "Adventure", slug: "adventure" },
      { name: "Boys Love", slug: "boys love" },
      { name: "Comedy", slug: "comedy" },
      { name: "Drama", slug: "drama" },
      { name: "Ecchi", slug: "ecchi" },
      { name: "Fantasy", slug: "fantasy" },
      { name: "Girls Love", slug: "girls love" },
      { name: "Hentai", slug: "hentai" },
      { name: "Horror", slug: "horror" },
      { name: "Mystery", slug: "mystery" },
      { name: "Romance", slug: "romance" },
      { name: "Sci-Fi", slug: "sci-fi" },
      { name: "Slice of Life", slug: "slice of life" },
      { name: "Supernatural", slug: "supernatural" },
      { name: "Thriller", slug: "thriller" }
    ]
  },
  {
    name: "Tags", key: "tag", type: "multi-select-checkbox",
    values: [
      { name: "Academy", slug: "academy" },
      { name: "Action", slug: "action" },
      { name: "Adult Protagonist", slug: "adult protagonist" },
      { name: "Adventure", slug: "adventure" },
      { name: "Alchemy", slug: "alchemy" },
      { name: "Animals", slug: "animals" },
      { name: "Anime Tie-in", slug: "anime tie-in" },
      { name: "Battle", slug: "battle" },
      { name: "Comedy", slug: "comedy" },
      { name: "Cooking", slug: "cooking" },
      { name: "Crime", slug: "crime" },
      { name: "Dark", slug: "dark" },
      { name: "Dungeon", slug: "dungeon" },
      { name: "Elf", slug: "elf" },
      { name: "Fantasy", slug: "fantasy" },
      { name: "Fantasy World", slug: "fantasy world" },
      { name: "Female Protagonist", slug: "female protagonist" },
      { name: "First Person", slug: "first person" },
      { name: "Friendship", slug: "friendship" },
      { name: "Game Elements", slug: "game elements" },
      { name: "Harem", slug: "harem" },
      { name: "Heartwarming", slug: "heartwarming" },
      { name: "High School", slug: "high school" },
      { name: "Historical", slug: "historical" },
      { name: "Humor", slug: "humor" },
      { name: "Isekai", slug: "isekai" },
      { name: "Knights", slug: "knights" },
      { name: "Magic", slug: "magic" },
      { name: "Magic Academy", slug: "magic academy" },
      { name: "Male Protagonist", slug: "male protagonist" },
      { name: "Manga Tie-in", slug: "manga tie-in" },
      { name: "Martial Arts", slug: "martial arts" },
      { name: "Military", slug: "military" },
      { name: "Monsters", slug: "monsters" },
      { name: "Mystery", slug: "mystery" },
      { name: "Nobility", slug: "nobility" },
      { name: "OP Protagonist", slug: "op protagonist" },
      { name: "Overpowered", slug: "overpowered" },
      { name: "Politics", slug: "politics" },
      { name: "Reincarnation", slug: "reincarnation" },
      { name: "Revenge", slug: "revenge" },
      { name: "Romance", slug: "romance" },
      { name: "School", slug: "school" },
      { name: "School Life", slug: "school life" },
      { name: "Slow Life", slug: "slow life" },
      { name: "Strong Female Lead", slug: "strong female lead" },
      { name: "Supernatural", slug: "supernatural" },
      { name: "Sword and Sorcery", slug: "sword and sorcery" },
      { name: "Time Travel", slug: "time travel" },
      { name: "Villainess", slug: "villainess" },
      { name: "War", slug: "war" },
      { name: "Witch", slug: "witch" }
    ]
  }
];
