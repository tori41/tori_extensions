// NovelBuddy plugin for Tori API (goja host).
// Ported from tori_api/controllers/novel/novelbuddy.go
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
// JSON search/chapter APIs; __NEXT_DATA__ fallback for info/read.

var API_URL = "https://api.novelbuddy.me";

function nbTrimPath(p) {
  return String(p || "").trim().replace(/^\//, "");
}

function nbImage(raw) {
  var r = String(raw || "").trim();
  if (r === "") return "";
  // Go passes covers through with a site-root Referer.
  return proxy.image(r, BASE_URL + "/");
}

function nbPage(p) {
  var s = String(p === undefined || p === null ? "" : p).trim();
  var n = parseInt(s, 10);
  if (isNaN(n) || n < 1) return "1";
  return s;
}

function nbClampQuery(q) {
  var runes = Array.from(String(q || ""));
  if (runes.length <= 50) return runes.join("");
  return runes.slice(0, 50).join("");
}

function nbMapStatus(raw) {
  switch (String(raw || "").trim().toLowerCase()) {
    case "ongoing": return "Ongoing";
    case "hiatus": return "On Hiatus";
    case "dropped":
    case "cancelled": return "Cancelled";
    case "completed":
    case "complete": return "Completed";
    case "": return "Unknown";
    default: return raw;
  }
}

function nbCleanSummary(h) {
  if (!h) return "";
  var s = String(h).split("<br />").join("\n").split("<br/>").join("\n").split("<br>").join("\n");
  s = s.split("</p>").join("\n\n");
  s = s.replace(/<[^>]*>/g, "");
  var paras = [];
  var lines = s.split("\n");
  for (var i = 0; i < lines.length; i++) {
    var t = lines[i].trim();
    if (t !== "") paras.push(t);
  }
  return paras.join("\n\n");
}

var NB_NOTICE = /Find authorized novels in Webnovel.*?Please click www\.webnovel\.com for visiting\./i;

function nbCleanContent(h) {
  if (!h) return "";
  return String(h).replace(NB_NOTICE, "").trim();
}

var NB_ENTITIES = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", "#39": "'",
  nbsp: " ", hellip: "…", mdash: "—", ndash: "–",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”",
  laquo: "«", raquo: "»", copy: "©", reg: "®", trade: "™"
};

function nbUnescape(s) {
  return String(s || "").replace(/&(#\d+|#x[0-9a-fA-F]+|[a-zA-Z0-9]+);/g, function (m, ent) {
    if (ent.charAt(0) === "#") {
      var code = ent.charAt(1).toLowerCase() === "x" ? parseInt(ent.substring(2), 16) : parseInt(ent.substring(1), 10);
      if (!isNaN(code)) return String.fromCharCode(code);
      return m;
    }
    if (NB_ENTITIES.hasOwnProperty(ent)) return NB_ENTITIES[ent];
    return m;
  });
}

// nbSplitChapter splits "Chapter 12 Some Title" into {ch, title}.
// A bare "Chapter 12" yields ch "12", title "".
function nbSplitChapter(name, number) {
  var ch = "";
  if (typeof number === "number" && number > 0) {
    ch = String(number);
  } else {
    var m = String(name || "").match(/chapter\s*(\d+)/i);
    if (m) ch = m[1];
  }
  var title = nbUnescape(String(name || "").replace(/^\s*chapters?\s*\d+\s*[-–—:.]?\s*/i, "")).trim();
  return { ch: ch, title: title };
}

function nbCreatedAt() {
  for (var i = 0; i < arguments.length; i++) {
    var s = String(arguments[i] || "").trim();
    if (s !== "") return nbRelativeDate(s);
  }
  return "";
}

// Mirrors utils.FormatRelativeDate (Go).
function nbRelativeDate(dateStr) {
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

function nbMapTitles(items) {
  var out = [];
  for (var i = 0; i < (items || []).length; i++) {
    var it = items[i] || {};
    var slug = nbTrimPath(it.url);
    if (slug === "") slug = nbTrimPath(it.slug);
    if (slug === "" || !it.name) continue;
    var siteURL = it.url || "";
    if (String(siteURL).indexOf("http") !== 0) siteURL = BASE_URL + "/" + slug;
    out.push({
      title: it.name,
      img: nbImage(it.cover),
      slug: slug,
      source: SOURCE_ID,
      url: siteURL
    });
  }
  return out;
}

function nbFetchTitles(apiURL) {
  var body = http.get(apiURL);
  if (!body) return [];
  var parsed;
  try {
    parsed = JSON.parse(body);
  } catch (e) {
    return [];
  }
  if (!parsed || !parsed.data || !Array.isArray(parsed.data.items)) return [];
  return nbMapTitles(parsed.data.items);
}

// nbFetchChapters returns chapters newest-first (API order), like Go.
function nbFetchChapters(novelID, cv) {
  if (String(novelID || "").trim() === "") return [];
  var apiURL = API_URL + "/titles/" + novelID + "/chapters";
  if (cv !== undefined && cv !== null) apiURL += "?cv=" + cv;
  var body = http.get(apiURL);
  if (!body) return [];
  try {
    var parsed = JSON.parse(body);
    if (parsed && parsed.success && parsed.data && parsed.data.chapters && parsed.data.chapters.length > 0) {
      return parsed.data.chapters;
    }
  } catch (e) { /* fall through */ }
  return [];
}

function nbChapterIDs(chapters, novelID) {
  var out = [];
  for (var i = 0; i < (chapters || []).length; i++) {
    var ch = chapters[i] || {};
    var path = nbTrimPath(ch.url);
    if (path === "" || !ch.id) continue;
    var chID = path + "?id=" + novelID + "&chapterId=" + ch.id;
    var split = nbSplitChapter(ch.name, ch.number);
    out.push({
      ch: split.ch,
      title: split.title,
      by: "",
      createdAt: nbCreatedAt(ch.created_at, ch.updated_at, ch.updatedAt),
      chId: chID,
      url: BASE_URL + "/" + chID
    });
  }
  return out;
}

function latest(page) {
  return nbFetchTitles(API_URL + "/titles/search?sort=latest&page=" + nbPage(page) + "&limit=24");
}

function search(query, page) {
  var q = String(query || "").trim();
  var url = API_URL + "/titles/search?";
  if (q !== "") url += "q=" + utils.encode(nbClampQuery(q)) + "&";
  url += "limit=24&page=" + nbPage(page);
  return nbFetchTitles(url);
}

function info(slug) {
  slug = nbTrimPath(slug);
  var pageURL = BASE_URL + "/" + slug;
  var out = {
    title: "", img: "", desc: "", slug: slug, source: SOURCE_ID,
    alternativeTitle: "", year: "", status: "", type: "",
    url: pageURL, rating: "N/A", artists: [], country: "",
    tags: [], chapters: [], totalChapters: 0, totalPages: 0, currentPage: 0
  };
  var body = http.get(pageURL);
  if (!body) return out;
  var manga = null;
  try {
    var next = JSON.parse(load(body)("script#__NEXT_DATA__").text());
    if (next && next.props && next.props.pageProps && next.props.pageProps.initialManga) {
      manga = next.props.pageProps.initialManga;
    }
  } catch (e) { /* fall through */ }
  if (!manga) return out;
  out.title = manga.name || "";
  if (out.title === "") out.title = "Untitled";
  out.alternativeTitle = manga.altName || "";
  out.img = nbImage(manga.cover);
  out.desc = nbCleanSummary(manga.summary);
  out.status = nbMapStatus(manga.status);
  if (typeof manga.rating === "number" && manga.rating > 0) {
    out.rating = manga.rating.toFixed(1);
  } else if (manga.ratingStats && typeof manga.ratingStats.average === "number" && manga.ratingStats.average > 0) {
    out.rating = manga.ratingStats.average.toFixed(1);
  }
  var authors = manga.authors || [];
  for (var a = 0; a < authors.length; a++) {
    if (String((authors[a] || {}).name || "").trim() === "") continue;
    out.artists.push({ name: authors[a].name, slug: authors[a].slug });
  }
  var artists = manga.artists || [];
  for (var r = 0; r < artists.length; r++) {
    if (String((artists[r] || {}).name || "").trim() === "") continue;
    out.artists.push({ name: artists[r].name, slug: artists[r].slug });
  }
  var genres = manga.genres || [];
  for (var g = 0; g < genres.length; g++) {
    if (String((genres[g] || {}).name || "").trim() === "") continue;
    out.tags.push({ name: genres[g].name, slug: genres[g].slug });
  }
  var cv = (manga.cv !== undefined && manga.cv !== null) ? manga.cv : manga.content_version;
  var chapters = nbFetchChapters(manga.id, (cv !== undefined && cv !== null) ? cv : undefined);
  if (chapters.length === 0 && Array.isArray(manga.chapters)) chapters = manga.chapters;
  out.chapters = nbChapterIDs(chapters, manga.id);
  out.totalChapters = out.chapters.length;
  return out;
}

function read(chId, slug) {
  slug = nbTrimPath(slug);
  var rawID = String(chId || "").trim();
  var data = {
    slug: slug,
    source: SOURCE_ID,
    url: BASE_URL + "/" + nbTrimPath(rawID),
    ch: "",
    title: "",
    prev: null,
    next: null,
    read: { url: "", title: "", description: "", content: "" }
  };
  if (data.url === BASE_URL + "/") data.url = BASE_URL + "/" + slug;
  var novelID = nbQueryParam(rawID, "id");
  var chapterID = nbQueryParam(rawID, "chapterId");
  if (chapterID === "") chapterID = "";
  var content = "", chapterName = "", chapterNumber = 0, apiFailed = false;
  if (novelID !== "" && chapterID !== "") {
    // Single attempt (http.fetch never retries): the endpoint currently
    // 500s after ~10s, and doHTTP's 2-retry loop alone would blow the
    // 25s call budget. A 5xx still yields "" exactly like Go's scraper.
    var res = http.fetch(API_URL + "/titles/" + novelID + "/chapters/" + chapterID);
    if (res && res.status >= 200 && res.status < 300 && res.body) {
      try {
        var parsed = JSON.parse(res.body);
        var ch = parsed && parsed.data && parsed.data.chapter;
        if (ch) {
          content = ch.content || "";
          chapterName = ch.name || "";
          chapterNumber = ch.number || 0;
        }
      } catch (e) { /* fall through to HTML fallback */ }
    } else if (res && res.status >= 500) {
      // API host degraded (consistent 10s-then-500s): the HTML fallback's
      // initialChapter is SSR-nulled upstream for every UA (verified), so
      // fetching it only burns ~6s of the 25s call budget for zero data.
      // Go still fetches it (no call cap); outcomes are identical ("").
      apiFailed = true;
    }
  }
  if (String(content).trim() === "" && !apiFailed) {
    var chapterPath = nbTrimPath(String(rawID).split("?")[0]);
    if (chapterPath === "") chapterPath = slug;
    var pageURL = BASE_URL + "/" + chapterPath;
    data.url = pageURL;
    var pageBody = http.get(pageURL);
    if (pageBody) {
      try {
        var next = JSON.parse(load(pageBody)("script#__NEXT_DATA__").text());
        var init = next && next.props && next.props.pageProps && next.props.pageProps.initialChapter;
        if (init) {
          content = init.content || "";
          chapterName = init.name || "";
        }
      } catch (e) { /* fall through */ }
    }
  }
  content = nbCleanContent(content);
  data.read.content = content;
  data.read.url = data.url;
  var split = nbSplitChapter(chapterName, chapterNumber);
  data.ch = split.ch;
  data.title = split.title;
  data.read.title = split.title;
  // Prev/next from the descending chapter list (0 = newest).
  if (novelID !== "") {
    var chapters = nbFetchChapters(novelID);
    for (var i = 0; i < chapters.length; i++) {
      if (String(chapters[i].id) !== chapterID) continue;
      var resplit = nbSplitChapter(chapters[i].name, chapters[i].number);
      data.ch = resplit.ch;
      if (data.title === "") {
        data.title = resplit.title;
        data.read.title = resplit.title;
      }
      if (i < chapters.length - 1) {
        var pv = chapters[i + 1];
        var pvPath = nbTrimPath(pv.url);
        var pvID = pvPath + "?id=" + novelID + "&chapterId=" + pv.id;
        var pvSplit = nbSplitChapter(pv.name, pv.number);
        data.prev = {
          ch: pvSplit.ch, title: pvSplit.title, by: "",
          createdAt: nbCreatedAt(pv.created_at, pv.updated_at, pv.updatedAt),
          chId: pvID, url: BASE_URL + "/" + pvID
        };
      }
      if (i > 0) {
        var nx = chapters[i - 1];
        var nxPath = nbTrimPath(nx.url);
        var nxID = nxPath + "?id=" + novelID + "&chapterId=" + nx.id;
        var nxSplit = nbSplitChapter(nx.name, nx.number);
        data.next = {
          ch: nxSplit.ch, title: nxSplit.title, by: "",
          createdAt: nbCreatedAt(nx.created_at, nx.updated_at, nx.updatedAt),
          chId: nxID, url: BASE_URL + "/" + nxID
        };
      }
      break;
    }
  }
  if (data.ch === "") {
    var fallback = nbSplitChapter(chapterName, 0);
    data.ch = fallback.ch;
  }
  return data;
}

function nbQueryParam(url, key) {
  var m = String(url || "").match(new RegExp("[?&]" + key + "=([^&]+)"));
  return m ? m[1] : "";
}

function filterValues() {
  return FILTER_VALUES;
}

function filter(query, page, params) {
  params = params || {};
  var parts = [];
  var s = (query || "").trim();
  if (s === "") s = nbStr(params.s).trim();
  if (s !== "") parts.push("q=" + utils.encode(nbClampQuery(s)));
  var genres = nbStrArr(params.genres);
  if (genres.length > 0) parts.push("genres=" + utils.encode(genres.join(",")));
  var exclude = nbStrArr(params.exclude);
  if (exclude.length > 0) parts.push("exclude=" + utils.encode(exclude.join(",")));
  var demo = nbStrArr(params.demographic);
  if (demo.length > 0) parts.push("demographic=" + utils.encode(demo.join(",")));
  var sort = nbStr(params.sort).trim();
  parts.push("sort=" + utils.encode(sort !== "" ? sort : "views"));
  var status = nbStr(params.status).trim();
  if (status !== "" && status !== "all") parts.push("status=" + utils.encode(status));
  var minCh = nbStr(params.min_ch).trim();
  if (minCh !== "") {
    var lo = parseInt(minCh, 10);
    if (!isNaN(lo) && lo >= 0 && lo <= 10000) parts.push("min_ch=" + lo);
  }
  var maxCh = nbStr(params.max_ch).trim();
  if (maxCh !== "") {
    var up = parseInt(maxCh, 10);
    if (!isNaN(up) && up >= 0 && up <= 10000) parts.push("max_ch=" + up);
  }
  parts.push("page=" + nbPage(page));
  parts.push("limit=24");
  return nbFetchTitles(API_URL + "/titles/search?" + parts.join("&"));
}

function nbStr(v) {
  if (v === undefined || v === null) return "";
  if (typeof v !== "string") v = String(v);
  return v;
}

function nbStrArr(v) {
  if (v === undefined || v === null) return [];
  if (typeof v === "string") return v === "" ? [] : [v];
  if (Array.isArray(v)) {
    var out = [];
    for (var i = 0; i < v.length; i++) {
      if (String(v[i]) !== "") out.push(String(v[i]));
    }
    return out;
  }
  return [String(v)];
}

var FILTER_VALUES = [
  { name: "Search", key: "s", placeholder: "Search novels...", type: "input" },
  {
    name: "Order By", key: "sort", type: "select",
    values: [
      { name: "Most Viewed", slug: "views" },
      { name: "Latest Updated", slug: "latest" },
      { name: "Most Popular", slug: "popular" },
      { name: "A-Z", slug: "alphabetical" },
      { name: "Highest Rating", slug: "rating" },
      { name: "Most Chapters", slug: "chapters" }
    ]
  },
  {
    name: "Status", key: "status", type: "select",
    values: [
      { name: "All", slug: "all" },
      { name: "Ongoing", slug: "ongoing" },
      { name: "Completed", slug: "completed" },
      { name: "Hiatus", slug: "hiatus" },
      { name: "Cancelled", slug: "cancelled" }
    ]
  },
  {
    name: "Genres", key: "genres", type: "multi-select-checkbox",
    values: [
      { name: "Action", slug: "action" },
      { name: "Adventure", slug: "adventure" },
      { name: "Comedy", slug: "comedy" },
      { name: "Drama", slug: "drama" },
      { name: "Eastern", slug: "eastern" },
      { name: "Ecchi", slug: "ecchi" },
      { name: "Fan-Fiction", slug: "fan-fiction" },
      { name: "Fantasy", slug: "fantasy" },
      { name: "Game", slug: "game" },
      { name: "Gender Bender", slug: "gender-bender" },
      { name: "Harem", slug: "harem" },
      { name: "Historical", slug: "historical" },
      { name: "Horror", slug: "horror" },
      { name: "Isekai", slug: "isekai" },
      { name: "Josei", slug: "josei" },
      { name: "Magic", slug: "magic" },
      { name: "Martial Arts", slug: "martial-arts" },
      { name: "Mature", slug: "mature" },
      { name: "Mecha", slug: "mecha" },
      { name: "Military", slug: "military" },
      { name: "Mystery", slug: "mystery" },
      { name: "Psychological", slug: "psychological" },
      { name: "Reincarnation", slug: "reincarnation" },
      { name: "Romance", slug: "romance" },
      { name: "School Life", slug: "school-life" },
      { name: "Sci-fi", slug: "sci-fi" },
      { name: "Seinen", slug: "seinen" },
      { name: "Shoujo", slug: "shoujo" },
      { name: "Shounen", slug: "shounen" },
      { name: "Slice of Life", slug: "slice-of-life" },
      { name: "Smut", slug: "smut" },
      { name: "Sports", slug: "sports" },
      { name: "Supernatural", slug: "supernatural" },
      { name: "System", slug: "system" },
      { name: "Thriller", slug: "thriller" },
      { name: "Tragedy", slug: "tragedy" },
      { name: "Urban Life", slug: "urban-life" },
      { name: "Wuxia", slug: "wuxia" },
      { name: "Xianxia", slug: "xianxia" },
      { name: "Xuanhuan", slug: "xuanhuan" },
      { name: "Yaoi", slug: "yaoi" },
      { name: "Yuri", slug: "yuri" }
    ]
  },
  {
    name: "Exclude Genres", key: "exclude", type: "multi-select-checkbox",
    values: [
      { name: "Action", slug: "action" },
      { name: "Adventure", slug: "adventure" },
      { name: "Comedy", slug: "comedy" },
      { name: "Drama", slug: "drama" },
      { name: "Fantasy", slug: "fantasy" },
      { name: "Harem", slug: "harem" },
      { name: "Mature", slug: "mature" },
      { name: "Romance", slug: "romance" },
      { name: "Smut", slug: "smut" }
    ]
  },
  {
    name: "Demographics", key: "demographic", type: "multi-select-checkbox",
    values: [
      { name: "Shounen", slug: "shounen" },
      { name: "Shoujo", slug: "shoujo" },
      { name: "Seinen", slug: "seinen" },
      { name: "Josei", slug: "josei" }
    ]
  },
  { name: "Minimum Chapters", key: "min_ch", placeholder: "e.g. 10", type: "input" },
  { name: "Maximum Chapters", key: "max_ch", placeholder: "e.g. 500", type: "input" }
];
