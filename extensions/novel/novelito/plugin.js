// Novelito plugin for Tori API (goja host).
// Ported from tori_api/controllers/novel/novelito.go
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
// JSON API (noveli.to/api) with browser-like headers (Windows Chrome UA +
// JSON Accept + site Referer — the chapter endpoint 403s without them).
// The title-strip regexes are byte-identical ports of the Go patterns
// (inline (?i) becomes the /i flag; U+FFFD kept verbatim).

var API_URL = BASE_URL + "/api";

function nitHeaders() {
  return {
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
      Accept: "application/json, text/plain, */*",
      Referer: BASE_URL + "/"
    }
  };
}

function nitIsDigits(s) {
  s = String(s || "");
  return s !== "" && /^[0-9]+$/.test(s);
}

function nitTrimPath(p) {
  return String(p || "").trim().replace(/^\//, "");
}

// novelitoNormalizeSlug accepts a numeric id, string slug, /novel/{slug}
// path, or full URL.
function nitNormalizeSlug(s) {
  s = String(s || "").trim();
  if (s === "") return "";
  var h = s.search(/[?#]/);
  if (h >= 0) s = s.substring(0, h);
  if (s.indexOf("http://") === 0 || s.indexOf("https://") === 0) {
    var rest = s.replace(/^https?:\/\//, "");
    var idx = rest.indexOf("/");
    s = idx >= 0 ? rest.substring(idx) : "";
  }
  s = s.replace(/^\/+|\/+$/g, "");
  var parts = s.split("/");
  while (parts.length > 0 && (parts[0] === "novel" || parts[0] === "read")) parts.shift();
  if (parts.length === 0) return "";
  return parts[0].trim();
}

// novelitoExtractChapterID accepts a numeric id or /novel/{nid}/chapter/{cid}.
function nitExtractChapterID(s) {
  s = String(s || "").trim();
  if (s === "") return "";
  var h = s.search(/[?#]/);
  if (h >= 0) s = s.substring(0, h);
  s = s.replace(/^\/+|\/+$/g, "");
  var parts = s.split("/");
  for (var i = 0; i < parts.length; i++) {
    if (parts[i] === "chapter" && i + 1 < parts.length) return parts[i + 1].trim();
  }
  for (var k = 0; k < parts.length; k++) {
    if (nitIsDigits(parts[k])) return parts[k];
  }
  return s.trim();
}

function nitCoerceString(v) {
  if (v === null || v === undefined) return "";
  if (typeof v === "string") return v;
  if (typeof v === "number") return nitChapterNumber(v);
  if (typeof v === "boolean") return v ? "true" : "false";
  return String(v).trim();
}

function nitCoerceID(v) {
  if (v === null || v === undefined) return "";
  if (typeof v === "string") return v.trim();
  if (typeof v === "number") {
    if (!(v > 0) || Math.floor(v) !== v) return "";
    return String(v);
  }
  return "";
}

function nitCoerceNumber(v) {
  if (v === null || v === undefined) return 0;
  if (typeof v === "number") return v;
  if (typeof v === "string") {
    var f = parseFloat(v.trim());
    return isNaN(f) ? 0 : f;
  }
  return 0;
}

function nitCoerceStringSlice(v) {
  if (!Array.isArray(v)) return [];
  var out = [];
  for (var i = 0; i < v.length; i++) out.push(nitCoerceString(v[i]));
  return out;
}

function nitMapLatest(item) {
  item = item || {};
  var title = nitCoerceString(item.title).trim();
  var id = nitCoerceID(item.id);
  if (title === "" || id === "") return null;
  return {
    title: title,
    img: nitCover(nitCoerceString(item.cover_image)),
    slug: id,
    source: SOURCE_ID,
    url: BASE_URL + "/novel/" + id
  };
}

function nitCover(raw) {
  var r = String(raw || "").trim();
  if (r === "") return "";
  var abs = r;
  if (r.indexOf("http://") !== 0 && r.indexOf("https://") !== 0) {
    if (r.indexOf("//") === 0) abs = "https:" + r;
    else {
      if (r.charAt(0) !== "/") r = "/" + r;
      abs = BASE_URL + r;
    }
  }
  // Go pairs the proxy with a site-root Referer (no &source param there,
  // but &source only triggers a CF-session lookup and is a no-op here).
  return proxy.image(abs, BASE_URL + "/");
}

function nitStatus(s) {
  switch (String(s || "").trim().toLowerCase()) {
    case "ongoing":
    case "releasing": return "Ongoing";
    case "completed":
    case "complete": return "Completed";
    case "hiatus":
    case "on hiatus":
    case "paused": return "OnHiatus";
    case "dropped":
    case "cancelled":
    case "canceled": return "Cancelled";
    default: return "Unknown";
  }
}

function nitDecodeEntities(s) {
  return String(s || "")
    .split("&amp;").join("&").split("&lt;").join("<").split("&gt;").join(">")
    .split("&quot;").join('"').split("&#39;").join("'").split("&apos;").join("'")
    .split("&nbsp;").join(" ").split("&hellip;").join("…").split("&ndash;").join("–")
    .split("&mdash;").join("—").split("&lsquo;").join("‘").split("&rsquo;").join("’")
    .split("&ldquo;").join("“").split("&rdquo;").join("”");
}

function nitEscapeHTML(s) {
  return String(s || "")
    .split("&").join("&amp;").split("<").join("&lt;").split(">").join("&gt;")
    .split('"').join("&quot;").split("'").join("&#39;");
}

function nitSummaryText(h) {
  h = String(h || "").trim();
  if (h === "") return "";
  var s = h.split("<br>").join("\n").split("<br/>").join("\n").split("<br />").join("\n").split("</p>").join("\n");
  var out = "", inTag = false;
  for (var i = 0; i < s.length; i++) {
    var c = s[i];
    if (c === "<") inTag = true;
    else if (c === ">") inTag = false;
    else if (!inTag) out += c;
  }
  var text = nitDecodeEntities(out);
  var lines = [];
  var parts = text.split("\n");
  for (var k = 0; k < parts.length; k++) {
    var line = parts[k].split(/\s+/).filter(function (w) { return w !== ""; }).join(" ").trim();
    if (line !== "") lines.push(line);
  }
  return lines.join("\n\n");
}

function nitChapterNumber(f) {
  if (Math.floor(f) === f) return String(f);
  return f.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}

var NIT_LEAD_RE = /^(?:v\d+(?:\.\d+)?\b|vol\.?\s*\d+(?:\.\d+)?\b|volume\s*\d+(?:\.\d+)?\b|chapter\s*\d+(?:\.\d+)?\b|ch\.?\s*\d+(?:\.\d+)?\b|chap\.?\s*\d+(?:\.\d+)?\b|cap[ií�]?tulo\s*\d+(?:\.\d+)?\b|\d+(?:\.\d+)?\b)\s*[:：\-–—._|·]?\s*/i;
var NIT_MID_RE = /^.*?\b(?:chapter|cap[ií�]?tulo)\s*\d+(?:\.\d+)?\b\s*[:：\-–—._|·]?\s*/i;

// novelitoStripChapterTitle removes ALL leading volume/chapter/number
// markers (loop until stable), mirroring Go exactly.
function nitStripChapterTitle(title) {
  var t = String(title || "").trim();
  while (t !== "") {
    var rest = t.replace(NIT_MID_RE, "");
    rest = rest.replace(NIT_LEAD_RE, "");
    rest = rest.replace(/^[ \t:：\-–—._|·]+/, "").trim();
    if (rest === t) break;
    t = rest;
  }
  return t.trim();
}

// novelitoChapterHTML drops reader chrome, honeypot/watermark paragraphs
// and site notices, wrapping each remaining paragraph in <p>.
function nitChapterHTML(paras) {
  var chrome = ["Settings", "Font Size", "A", "A", "16px", "Font Family", "Background Color"];
  var texts = [];
  for (var i = 0; i < (paras || []).length; i++) {
    var p = paras[i] || {};
    if (p.isHoneypot || p.isMidWatermark) continue;
    var html = p.html || "";
    if (html.indexOf("watermark-notice") !== -1 || html.indexOf("noveli-canary") !== -1) continue;
    var text = String(p.text || "").trim();
    if (text === "") text = nitSummaryText(html).trim();
    else text = nitDecodeEntities(text).trim();
    if (text === "" || text === "Provided by Noveli.to" ||
        text === "If you want to support more free releases please read on Noveli.to") continue;
    texts.push(text);
  }
  var start = 0;
  if (texts.length >= chrome.length) {
    var match = true;
    for (var k = 0; k < chrome.length; k++) {
      if (texts[k] !== chrome[k]) { match = false; break; }
    }
    if (match) start = chrome.length;
  }
  var parts = [];
  for (var j = start; j < texts.length; j++) {
    parts.push("<p>" + nitEscapeHTML(texts[j]) + "</p>");
  }
  return parts.join("\n").trim();
}

// Mirrors utils.FormatRelativeDate (Go).
function nitRelativeDate(dateStr) {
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

function latest(page) {
  var n = parseInt(page, 10);
  if (isNaN(n) || n < 1) n = 1;
  var body = http.get(API_URL + "/novels?page=" + n + "&limit=36&sort=popular", nitHeaders());
  if (!body) return [];
  var parsed;
  try {
    parsed = JSON.parse(body);
  } catch (e) {
    return [];
  }
  var out = [];
  var items = (parsed && parsed.data) || [];
  for (var i = 0; i < items.length; i++) {
    var m = nitMapLatest(items[i]);
    if (m) out.push(m);
  }
  return out;
}

function search(query, page) {
  var s = String(query || "").trim();
  var n = parseInt(page, 10);
  if (isNaN(n) || n < 1) n = 1;
  if (s === "") return [];
  var body = http.get(API_URL + "/novels?search=" + utils.encode(s) + "&page=" + n + "&limit=36", nitHeaders());
  if (!body) return [];
  var parsed;
  try {
    parsed = JSON.parse(body);
  } catch (e) {
    return [];
  }
  var out = [];
  var items = (parsed && parsed.data) || [];
  for (var i = 0; i < items.length; i++) {
    var m = nitMapLatest(items[i]);
    if (m) out.push(m);
  }
  return out;
}

function nitDetail(slug) {
  var body = http.get(API_URL + "/novels/" + utils.encode(slug), nitHeaders());
  if (!body) return null;
  try {
    var parsed = JSON.parse(body);
    if (parsed && parsed.data && nitCoerceString(parsed.data.title).trim() !== "") return parsed.data;
  } catch (e) { /* fall through */ }
  return null;
}

// nitChapters fetches the FULL chapter list DESCENDING (highest first).
function nitChapters(novelID) {
  var data = [];
  if (String(novelID || "").trim() === "") return data;
  var body = http.get(API_URL + "/novels/" + utils.encode(novelID) + "/chapters", nitHeaders());
  if (!body) return data;
  var parsed;
  try {
    parsed = JSON.parse(body);
  } catch (e) {
    return data;
  }
  var list = (parsed && parsed.chapters) || [];
  var flat = [], seen = {};
  for (var pos = 0; pos < list.length; pos++) {
    var ch = list[pos] || {};
    var id = nitCoerceID(ch.id);
    if (id === "" || seen[id]) continue;
    seen[id] = true;
    var num = nitCoerceNumber(ch.chapter_number);
    if (!(num > 0)) num = pos + 1;
    flat.push({ num: num, entry: ch });
  }
  // Stable descending sort (Go uses SliceStable — V8 sort is stable too).
  flat.sort(function (a, b) { return b.num - a.num; });
  for (var k = 0; k < flat.length; k++) {
    var f = flat[k].entry;
    var id2 = nitCoerceID(f.id);
    data.push({
      ch: nitChapterNumber(flat[k].num),
      title: nitStripChapterTitle(nitCoerceString(f.title)),
      by: "",
      createdAt: nitRelativeDate(nitCoerceString(f.created_at).trim()),
      chId: id2,
      url: BASE_URL + "/novel/" + utils.encode(novelID) + "/chapter/" + id2
    });
  }
  return data;
}

function info(slug, page, limit) {
  slug = nitNormalizeSlug(slug);
  // Go 400s on empty slug; JS has no error channel — empty skeleton.
  var n = parseInt(page, 10);
  if (isNaN(n) || n < 1) n = 1;
  var lim = parseInt(limit, 10);
  if (isNaN(lim) || lim <= 0) lim = 100;
  if (lim > 500) lim = 500;
  var out = {
    title: "", img: "", desc: "", slug: slug, source: SOURCE_ID,
    alternativeTitle: "", year: "", status: "", type: "",
    url: BASE_URL + "/novel/" + utils.encode(slug), rating: "", artists: [], country: "",
    tags: [], chapters: [], totalChapters: 0, totalPages: 1, currentPage: 1
  };
  var d = nitDetail(slug);
  if (!d) return out;
  out.title = nitCoerceString(d.title).trim();
  var id = nitCoerceID(d.id);
  if (id !== "") {
    out.slug = id;
    out.url = BASE_URL + "/novel/" + id;
  }
  out.img = nitCover(nitCoerceString(d.cover_image));
  var author = nitCoerceString(d.author).trim();
  if (author !== "") out.artists.push({ name: author, slug: author });
  var desc = nitCoerceString(d.description).trim();
  if (desc !== "") out.desc = nitSummaryText(desc);
  out.status = nitStatus(nitCoerceString(d.status));
  var rating = nitCoerceNumber(d.rating);
  if (rating > 0) out.rating = rating.toFixed(2);
  out.type = "Novel";
  var seen = {};
  var all = nitCoerceStringSlice(d.genres).concat(nitCoerceStringSlice(d.tags));
  for (var g = 0; g < all.length; g++) {
    var name = String(all[g] || "").trim();
    if (name === "" || seen[name]) continue;
    seen[name] = true;
    out.tags.push({ name: name, slug: name });
  }
  var chapters = nitChapters(out.slug);
  if (chapters.length === 0 && out.slug !== slug) chapters = nitChapters(slug);
  out.totalChapters = chapters.length;
  if (chapters.length === 0) {
    out.totalPages = 1;
    out.currentPage = 1;
    return out;
  }
  var totalPages = Math.ceil(chapters.length / lim);
  if (n > totalPages) n = totalPages;
  out.chapters = chapters.slice((n - 1) * lim, (n - 1) * lim + lim);
  out.totalPages = totalPages;
  out.currentPage = n;
  return out;
}

function chaptersList(slug) {
  slug = nitNormalizeSlug(slug);
  var d = nitDetail(slug);
  var canonical = (d && nitCoerceID(d.id)) || slug;
  var chapters = nitChapters(canonical);
  if (chapters.length === 0 && canonical !== slug) chapters = nitChapters(slug);
  return chapters;
}

function nitResolveNovelID(slug) {
  if (!slug || nitIsDigits(slug)) return slug;
  var d = nitDetail(slug);
  if (d) {
    var id = nitCoerceID(d.id);
    if (id !== "") return id;
  }
  return "";
}

function nitChapterContent(novelID, chapterID) {
  var body = http.get(API_URL + "/novels/" + utils.encode(novelID) + "/chapters/" + utils.encode(chapterID), nitHeaders());
  if (!body) return "";
  try {
    var parsed = JSON.parse(body);
    var ch = parsed && parsed.chapter;
    if (!ch) return "";
    return nitChapterHTML(ch.paragraphs);
  } catch (e) {
    return "";
  }
}

function read(chId, slug) {
  slug = nitNormalizeSlug(slug);
  var chapterID = nitExtractChapterID(chId);
  // Go 400s/404s on bad slug/id/empty content; JS returns null (empty 200).
  if (slug === "" || chapterID === "") return null;
  var novelID = slug;
  if (!nitIsDigits(slug)) {
    var resolved = nitResolveNovelID(slug);
    if (resolved !== "") novelID = resolved;
  }
  var data = {
    slug: novelID,
    source: SOURCE_ID,
    url: BASE_URL + "/novel/" + utils.encode(novelID) + "/chapter/" + utils.encode(chapterID),
    ch: "",
    title: "",
    prev: null,
    next: null,
    read: { url: "", title: "", description: "", content: "" }
  };
  var content = nitChapterContent(novelID, chapterID);
  if (content.trim() === "" && novelID === slug && !nitIsDigits(slug)) {
    var retryID = nitResolveNovelID(slug);
    if (retryID !== "") {
      novelID = retryID;
      data.slug = novelID;
      data.url = BASE_URL + "/novel/" + utils.encode(novelID) + "/chapter/" + utils.encode(chapterID);
      content = nitChapterContent(novelID, chapterID);
    }
  }
  if (content.trim() === "") return null;
  data.read.content = content;
  data.read.url = data.url;
  data.slug = novelID;
  data.url = data.url;
  var chapters = nitChapters(novelID);
  if (chapters.length === 0 && novelID !== slug) chapters = nitChapters(slug);
  for (var i = 0; i < chapters.length; i++) {
    if (chapters[i].chId === chapterID) {
      data.ch = chapters[i].ch;
      data.title = chapters[i].title;
      if (data.title === "") data.title = "Chapter " + chapters[i].ch;
      data.read.title = data.title;
      if (i > 0) data.next = chapters[i - 1];
      if (i < chapters.length - 1) data.prev = chapters[i + 1];
      break;
    }
  }
  if (data.title === "") {
    data.title = "Chapter " + chapterID;
    data.read.title = data.title;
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
  var url = API_URL + "/novels?page=" + n + "&limit=36";
  var sort = String(params.sort === undefined || params.sort === null ? "" : params.sort).trim();
  if (sort === "popular" || sort === "trending" || sort === "rating" || sort === "views" || sort === "newest") {
    url += "&sort=" + sort;
  } else {
    url += "&sort=popular";
  }
  var status = String(params.status === undefined || params.status === null ? "" : params.status).trim();
  if (status !== "" && status !== "All") url += "&status=" + utils.encode(status);
  var genres = [];
  var gi = params.genres, ge = params.genre;
  [gi, ge].forEach(function (v) {
    if (v === undefined || v === null) return;
    if (typeof v === "string") v = [v];
    if (!Array.isArray(v)) v = [String(v)];
    v.forEach(function (g) {
      g = String(g).trim();
      if (g !== "") genres.push(g);
    });
  });
  if (genres.length > 0) url += "&genres=" + utils.encode(genres.join(","));
  var s = String(query || "").trim();
  if (s === "") s = String(params.s === undefined || params.s === null ? "" : params.s).trim();
  if (s !== "") url += "&search=" + utils.encode(s);
  var body = http.get(url, nitHeaders());
  if (!body) return [];
  var parsed;
  try {
    parsed = JSON.parse(body);
  } catch (e) {
    return [];
  }
  var out = [];
  var items = (parsed && parsed.data) || [];
  for (var i = 0; i < items.length; i++) {
    var m = nitMapLatest(items[i]);
    if (m) out.push(m);
  }
  return out;
}

var FILTER_VALUES = [
  { name: "Search", key: "s", placeholder: "Search novels...", type: "input" },
  {
    name: "Sort By", key: "sort", placeholder: "Select sort", type: "select",
    values: [
      { name: "Popular", slug: "popular" },
      { name: "Trending", slug: "trending" },
      { name: "Top Rated", slug: "rating" },
      { name: "Most Viewed", slug: "views" },
      { name: "Newest", slug: "newest" }
    ]
  },
  {
    name: "Status", key: "status", placeholder: "Select status", type: "select",
    values: [
      { name: "All", slug: "All" },
      { name: "Ongoing", slug: "Ongoing" },
      { name: "Completed", slug: "Completed" }
    ]
  },
  {
    name: "Genres", key: "genres", type: "multi-select-checkbox",
    values: [
      { name: "LitRPG", slug: "LitRPG" },
      { name: "Progression", slug: "Progression" },
      { name: "Fantasy", slug: "Fantasy" },
      { name: "Action", slug: "Action" },
      { name: "Adventure", slug: "Adventure" },
      { name: "Cultivation", slug: "Cultivation" },
      { name: "Martial Arts", slug: "Martial Arts" },
      { name: "Sci-Fi", slug: "Sci-Fi" },
      { name: "Time Loop", slug: "Time Loop" },
      { name: "Comedy", slug: "Comedy" },
      { name: "Romance", slug: "Romance" }
    ]
  }
];
