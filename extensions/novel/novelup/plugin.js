// NovelUpdates plugin for Tori API (goja host).
// Ported from tori_api/controllers/novel/novelup.go
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
// Lists come from series-finder/series-ranking HTML; chapters arrive via
// the admin-ajax nd_getchapters POST; chapter bodies live on external
// translator sites (WordPress/Blogspot extraction with readability
// fallback). Cloudflare sessions auto-inject when posted for this source.
//
// NOTE: novelupdates.com currently 403s datacenter IPs without a session,
// so live checks below the filter/values level only prove empty-parity.
// The mapping code is covered by node unit tests (scripts/novelup.unit.js
// pattern) and mirrors Go line-by-line.

function nuAbs(href) {
  var h = String(href || "").trim();
  if (h === "") return "";
  if (h.indexOf("//") === 0) return "https:" + h;
  if (h.indexOf("/") === 0) return BASE_URL + h;
  return h;
}

function nuTrimPath(p) {
  return String(p || "").trim().replace(/^\//, "");
}

function nuNormalizeSlug(s) {
  s = String(s || "").trim();
  if (s.indexOf(BASE_URL) === 0) s = s.substring(BASE_URL.length);
  s = s.replace(/^https:\/\/www\.novelupdates\.com/, "");
  s = s.replace(/^\/?series\//, "");
  return s.replace(/^\/+|\/+$/g, "");
}

function nuImage(raw) {
  var r = String(raw || "").trim();
  if (r === "") return "";
  if (r.indexOf("/api/image-proxy") !== -1) return r;
  if (r.indexOf("//") === 0) r = "https:" + r;
  return proxy.image(r, BASE_URL + "/");
}

function nuPage(p) {
  var n = parseInt(p, 10);
  if (isNaN(n) || n < 1) n = 1;
  return n;
}

// NovelUpSearchTerm: longest *-split segment, smart quotes folded.
function nuSearchTerm(s) {
  s = String(s || "").trim();
  if (s === "") return "";
  var longest = s;
  var parts = s.split("*");
  for (var i = 0; i < parts.length; i++) {
    if (parts[i].length > longest.length) longest = parts[i];
  }
  longest = longest.split("‘").join("'").split("’").join("'");
  return longest.split(/\s+/).filter(function (w) { return w !== ""; }).join(" ");
}

function nuFetchLatest(url) {
  var body = http.get(url);
  if (!body) return [];
  var out = [];
  load(body)(".search_main_box_nu").each(function (i, el) {
    var href = el.find(".search_title a").attr("href");
    href = (href === undefined || href === null) ? "" : String(href).trim();
    if (href === "") return;
    var abs = nuAbs(href);
    // e.Request.AbsoluteURL: resolve against the fetched page URL.
    if (abs !== "" && abs.indexOf("http") !== 0) abs = url.split("?")[0].replace(/\/[^\/]*$/, "") + "/" + abs;
    var img = String(el.find(".search_img_nu img").attr("src") || "").trim();
    if (img === "") img = String(el.find("img").attr("src") || "").trim();
    out.push({
      title: el.find(".search_title").text().trim(),
      img: nuImage(img),
      slug: nuNormalizeSlug(href),
      source: SOURCE_ID,
      url: abs
    });
  });
  return out;
}

function latest(page) {
  var n = nuPage(page);
  return nuFetchLatest(BASE_URL + "/series-finder/?sf=1&sort=sdate&order=desc&pg=" + n);
}

function search(query, page) {
  var n = nuPage(page);
  var s = nuSearchTerm(query);
  return nuFetchLatest(BASE_URL + "/series-finder/?sf=1&sh=" + utils.encode(s) + "&sort=srank&order=asc&pg=" + n);
}

// nuNovelID extracts the WordPress post id (3 fallbacks, like Go).
function nuNovelID(doc) {
  var id = String(doc("input#mypostid").attr("value") || "").trim();
  if (id === "") {
    var m = String(doc("body").attr("class") || "").match(/\bpostid-(\d+)\b/);
    if (m) id = m[1];
  }
  if (id === "") {
    var href = doc('a[href*="sid="]').attr("href") || "";
    var m2 = String(href).match(/[?&]sid=(\d+)/);
    if (m2) id = m2[1];
  }
  return String(id || "").trim();
}

// nuChapters fetches the full chapter list (DESCENDING, newest first).
function nuChapters(novelID) {
  var chapters = [];
  if (String(novelID || "").trim() === "") return chapters;
  var body = http.post(BASE_URL + "/wp-admin/admin-ajax.php",
    "action=nd_getchapters&mygrr=0&mypostid=" + utils.encode(String(novelID).trim()),
    { headers: { "Content-Type": "application/x-www-form-urlencoded" } });
  if (!body) return chapters;
  load(body)("li.sp_li_chp").each(function (i, el) {
    var anchors = el.find("a");
    var href = "", by = "";
    if (anchors.length() > 1) {
      href = String(anchors.eq(1).attr("href") || "").trim();
      by = anchors.first().text().trim();
    } else {
      href = String(anchors.last().attr("href") || "").trim();
    }
    if (href === "") return;
    var abs = nuAbs(href);
    var rawName = el.text().split(/\s+/).filter(function (w) { return w !== ""; }).join(" ");
    var formatted = nuFormatChapterName(rawName);
    var split = nuSplitNumTitle(formatted);
    if (split.ch === "") return;
    var createdAt = "";
    var dm = rawName.match(/\d{1,2}\/\d{1,2}\/\d{2,4}/);
    if (dm) createdAt = nuRelativeDate(dm[0]);
    chapters.push({
      ch: split.ch, title: split.title, by: by, createdAt: createdAt,
      chId: abs, url: abs
    });
  });
  chapters.reverse();
  return chapters;
}

function nuFormatChapterName(raw) {
  var s = String(raw || "").split(/\s+/).filter(function (w) { return w !== ""; }).join(" ");
  s = s.replace(/\bv(\d)/gi, "Volume $1");
  s = s.replace(/\bc(\d)/gi, "Chapter $1");
  s = s.split("part").join("Part ").split("ss").join("SS");
  var words = s.split(" ");
  for (var i = 0; i < words.length; i++) {
    var w = words[i];
    if (w === "") continue;
    if (w === w.toUpperCase() && w.length > 1) continue;
    words[i] = w.charAt(0).toUpperCase() + w.substring(1);
  }
  return words.join(" ").trim();
}

// nuSplitNumTitle splits "Volume 1 Chapter 12 Title" into {ch, title}.
function nuSplitNumTitle(formatted) {
  var m = String(formatted || "").match(/\d+(?:\.\d+)?/);
  if (!m) return { ch: "", title: "" };
  var title = String(formatted).replace(/^\s*(volume\s*[\d.]+\s*)?(chapter\s*[\d.]+\s*[-–:.]?\s*)?/i, "");
  title = title.replace(/^[-–:. ]+|[-–:. ]+$/g, "").trim();
  if (title === m[0]) title = "";
  return { ch: m[0], title: title };
}

// Mirrors utils.FormatRelativeDate (Go).
function nuRelativeDate(dateStr) {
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

function info(slug, page, limit) {
  slug = nuNormalizeSlug(slug);
  var n = nuPage(page);
  var lim = parseInt(limit, 10);
  if (isNaN(lim) || lim <= 0) lim = 100;
  if (lim > 500) lim = 500;
  var scrapeURL = BASE_URL + "/series/" + slug + "/";
  var out = {
    title: "", img: "", desc: "", slug: slug, source: SOURCE_ID,
    alternativeTitle: "", year: "", status: "", type: "",
    url: scrapeURL, rating: "", artists: [], country: "",
    tags: [], chapters: [], totalChapters: 0, totalPages: 1, currentPage: 1
  };
  var body = http.get(scrapeURL);
  if (!body) return out;
  var doc = load(body);
  out.title = doc(".seriestitlenu").text().trim();
  if (out.title === "") out.title = doc("h1").first().text().trim();
  var img = String(doc(".wpb_wrapper img").attr("src") || "").trim();
  if (img === "") img = String(doc("div.serieseditimg > img").attr("src") || "").trim();
  if (img === "") img = String(doc("div.seriesimg img").attr("src") || "").trim();
  out.img = nuImage(img);
  out.year = doc("#edityear").text().trim();
  out.desc = doc("#editdescription").text().trim();
  out.type = doc("div#showtype").text().trim();
  var status = doc("#editstatus").text().trim();
  if (status.indexOf("Ongoing") !== -1) out.status = "Ongoing";
  else if (status.indexOf("Completed") !== -1) out.status = "Completed";
  else out.status = status;
  var r1 = doc(".seriesother .uvotes").text().match(/(\d+\.\d+)\s*\//);
  if (r1) out.rating = r1[1];
  else {
    var r2 = doc("span.uvotes").text().match(/(\d+\.\d+)\s*\//);
    if (r2) out.rating = r2[1];
  }
  var altHtml = doc("#editassociated").html();
  if (altHtml && altHtml.trim() !== "") {
    out.alternativeTitle = altHtml.split("<br/>").join(",").split("<br>").join(",").split(/\s+/).filter(function (w) { return w !== ""; }).join(" ").trim();
  }
  doc("#authtag").each(function (i, el) {
    var name = el.text().trim();
    if (name !== "") out.artists.push({ name: name, slug: name });
  });
  var seen = {};
  function addTag(el) {
    var name = el.text().trim();
    if (name === "" || seen[name]) return;
    seen[name] = true;
    out.tags.push({ name: name, slug: name });
  }
  doc("div#seriesgenre a, #seriesgenre a").each(function (i, el) { addTag(el); });
  doc("div#showtags a, #showtags a").each(function (i, el) { addTag(el); });
  var novelID = nuNovelID(doc);
  var all = nuChapters(novelID);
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
  slug = nuNormalizeSlug(slug);
  var body = http.get(BASE_URL + "/series/" + slug + "/");
  if (!body) return [];
  return nuChapters(nuNovelID(load(body)));
}

function nuFindChapter(chapters, wantID) {
  wantID = String(wantID || "").trim();
  if (wantID === "" || chapters.length === 0) return -1;
  var decoded = utils.decode(wantID);
  for (var i = 0; i < chapters.length; i++) {
    if (chapters[i].chId === wantID || chapters[i].url === wantID ||
        chapters[i].chId === decoded || chapters[i].url === decoded) return i;
  }
  function norm(s) {
    s = String(s || "").trim();
    s = s.replace(/^https:\/\//, "").replace(/^http:\/\//, "");
    return s.replace(/^\/+|\/+$/g, "");
  }
  var nw = norm(wantID), nd = norm(decoded);
  for (var k = 0; k < chapters.length; k++) {
    if (norm(chapters[k].chId).slice(-nw.length) === nw ||
        norm(chapters[k].url).slice(-nw.length) === nw) return k;
    if (nd !== nw && (norm(chapters[k].chId).slice(-nd.length) === nd ||
        norm(chapters[k].url).slice(-nd.length) === nd)) return k;
  }
  return -1;
}

function read(chId, slug) {
  slug = nuNormalizeSlug(slug);
  var wantID = String(chId || "").trim();
  var scrapeURL = BASE_URL + "/series/" + slug + "/";
  var data = {
    slug: slug, source: SOURCE_ID, url: scrapeURL,
    ch: "", title: "", prev: null, next: null,
    read: { url: "", title: "", description: "", content: "" }
  };
  var seriesBody = http.get(scrapeURL);
  if (!seriesBody) return null;
  var seriesDoc = load(seriesBody);
  var seriesTitle = seriesDoc(".seriestitlenu").text().trim();
  if (seriesTitle !== "") data.title = seriesTitle;
  var novelID = nuNovelID(seriesDoc);
  var chapters = nuChapters(novelID);
  var idx = nuFindChapter(chapters, wantID);
  // Go 404s here ("Chapter not found"); JS has no 404 channel, so null
  // (empty 200) per the plugin failure contract.
  if (idx < 0) return null;
  var target = chapters[idx];
  data.ch = target.ch;
  data.url = target.url;
  data.title = (target.title !== "") ? ("Chapter " + target.ch + " - " + target.title) : ("Chapter " + target.ch);
  if (idx + 1 < chapters.length) data.prev = chapters[idx + 1];
  if (idx - 1 >= 0) data.next = chapters[idx - 1];
  var chapBody = http.get(target.url);
  if (chapBody) {
    var content = nuExtractContent(load(chapBody), target.url);
    data.read.url = target.url;
    data.read.title = data.title;
    data.read.content = content;
  }
  // Go 404s on empty translator content; same null contract as above.
  if (data.read.content.trim() === "") return null;
  return data;
}

// nuExtractChapterContent mirrors the Go lnreader-style fallback:
// WordPress vs Blogspot scoped selectors, readability, then absolutize.
function nuExtractContent(doc, pageURL) {
  var det = nuDetectPlatform(doc);
  if (!det.wp && !det.blog) {
    var bodyHtml = doc("body").html();
    if (bodyHtml && bodyHtml.trim() !== "") {
      var art = utils.readability(bodyHtml);
      if (art && art.trim() !== "") return nuAbsolutize(art, pageURL);
    }
    return "";
  }
  var bloat = det.wp ? WP_BLOAT : BLOG_BLOAT;
  for (var b = 0; b < bloat.length; b++) doc(bloat[b]).remove();
  var titles = det.wp ? WP_TITLES : BLOG_TITLES;
  var title = "";
  for (var t = 0; t < titles.length; t++) {
    var tt = doc(titles[t]).first().text().trim();
    if (tt !== "") { title = tt; break; }
  }
  var contents = det.wp ? WP_CONTENTS : BLOG_CONTENTS;
  var content = "";
  for (var c = 0; c < contents.length; c++) {
    var sel = doc(contents[c]).first();
    if (sel.length() === 0) continue;
    if (sel.text().trim() === "" || sel.text().trim().length < 50) continue;
    var html = sel.html();
    if (html && html.trim() !== "") { content = html; break; }
  }
  if (content === "") {
    var fallback = doc("body").html();
    if (fallback && fallback.trim() !== "") content = utils.readability(fallback) || "";
  }
  content = String(content || "").trim();
  if (content === "") return "";
  if (title !== "") return "<h2>" + title + "</h2><hr><br>" + nuAbsolutize(content, pageURL);
  return nuAbsolutize(content, pageURL);
}

function nuDetectPlatform(doc) {
  var wp = false, blog = false;
  doc('meta[name="generator"]').each(function (i, el) {
    var c = String(el.attr("content") || "").toLowerCase();
    if (c.indexOf("wordpress") !== -1) wp = true;
    if (c.indexOf("blogger") !== -1) blog = true;
  });
  doc("link, script, img").each(function (i, el) {
    var attrs = [el.attr("src") || "", el.attr("href") || ""];
    for (var k = 0; k < attrs.length; k++) {
      var v = String(attrs[k]).toLowerCase();
      if (v.indexOf("/wp-content/") !== -1 || v.indexOf("/wp-includes/") !== -1) wp = true;
      if (v.indexOf("blogger.com/feeds") !== -1 || v.indexOf("blogspot.com/feeds") !== -1 ||
          v.indexOf("www.blogger.com/static") !== -1) blog = true;
    }
  });
  if (doc('link[rel="https://api.w.org/"]').length() > 0) wp = true;
  doc("script").each(function (i, el) {
    var t = el.text().toLowerCase();
    if (t.indexOf("wp-embed") !== -1 || t.indexOf("wp-emoji") !== -1 ||
        t.indexOf("_widgetmanager._init") !== -1) wp = true;
  });
  return { wp: wp, blog: blog && !wp };
}

function nuAbsolutize(html, pageURL) {
  var m = String(pageURL || "").match(/^(https?):\/\/([^\/]+)/);
  if (!m) return String(html || "");
  var base = m[1] + "://" + m[2];
  return String(html || "").split('href="/').join('href="' + base + '/').split('src="/').join('src="' + base + '/');
}

var WP_BLOAT = [".ad", ".author-avatar", ".chapter-warning", ".entry-meta", ".ezoic-ad", ".mb-center", ".patreon-widget", ".post-cats", ".pre-bar", ".sharedaddy", ".sidebar", ".wp-block-buttons", ".wp-next-post-navi", "#hpk", "#jp-post-flair", "#textbox"];
var BLOG_BLOAT = [".button-container", ".ChapterNav", ".ch-bottom", ".separator"];
var WP_TITLES = [".entry-title", ".chapter__title", ".title-content", ".wp-block-post-title", ".title_story", "#chapter-heading", ".chapter-title", "h1:first-of-type", "h2:first-of-type", ".active"];
var WP_CONTENTS = [".chapter__content", ".entry-content", ".text_story", ".post-content", ".contenta", ".single_post", ".main-content", ".reader-content", "#content", "#the-content", "article.post", ".chp_raw"];
var BLOG_TITLES = [".entry-title", ".post-title"];
var BLOG_CONTENTS = [".content-post", ".entry-content", ".post-body"];

function filterValues() {
  return FILTER_VALUES;
}

function filter(query, page, params) {
  params = params || {};
  var n = nuPage(page);
  var sort = nuStr(params.sort).trim();
  if (sort === "") sort = "sdate";
  var order = nuStr(params.order).trim();
  if (order === "") order = "desc";
  // Popular ranking uses a different endpoint.
  if (sort === "popmonth" || sort === "popular") {
    return nuFetchLatest(BASE_URL + "/series-ranking/?rank=" + sort + "&pg=" + n);
  }
  var url = BASE_URL + "/series-finder/?sf=1";
  var gi = nuStrArr(params.gi), ge = nuStrArr(params.ge);
  if (gi.length > 0 || ge.length > 0) {
    var mgi = nuStr(params.mgi).trim();
    url += "&mgi=" + (mgi === "or" ? "or" : "and");
  }
  var nt = nuStrArr(params.nt);
  if (nt.length > 0) url += "&nt=" + nt.join(",");
  url += "&sort=" + utils.encode(sort) + "&order=" + utils.encode(order);
  var org = nuStrArr(params.org);
  if (org.length > 0) url += "&org=" + org.join(",");
  if (gi.length > 0) url += "&gi=" + gi.join(",");
  if (ge.length > 0) url += "&ge=" + ge.join(",");
  var ss = nuStr(params.ss).trim();
  if (ss !== "" && ss !== "0") url += "&ss=" + utils.encode(ss);
  var s = nuSearchTerm((query || "").trim() !== "" ? query : nuStr(params.s));
  if (s !== "") url += "&sh=" + utils.encode(s);
  url += "&pg=" + n;
  return nuFetchLatest(url);
}

function nuStr(v) {
  if (v === undefined || v === null) return "";
  if (typeof v !== "string") v = String(v);
  return v;
}

function nuStrArr(v) {
  if (v === undefined || v === null) return [];
  if (typeof v === "string") return v === "" ? [] : v.split(",").map(function (x) { return x.trim(); }).filter(function (x) { return x !== ""; });
  if (Array.isArray(v)) {
    var out = [];
    for (var i = 0; i < v.length; i++) {
      String(v[i]).split(",").forEach(function (x) { if (x.trim() !== "") out.push(x.trim()); });
    }
    return out;
  }
  return [String(v)];
}

var FILTER_VALUES = [
  { name: "Search", key: "s", placeholder: "Search series...", type: "input" },
  {
    name: "Sort By", key: "sort", type: "select",
    values: [
      { name: "Popular (Month)", slug: "popmonth" },
      { name: "Popular (All)", slug: "popular" },
      { name: "Last Updated", slug: "sdate" },
      { name: "Rating", slug: "srate" },
      { name: "Rank", slug: "srank" },
      { name: "Reviews", slug: "sreview" },
      { name: "Chapters", slug: "srel" },
      { name: "Title", slug: "abc" },
      { name: "Readers", slug: "sread" },
      { name: "Frequency", slug: "sfrel" }
    ]
  },
  {
    name: "Order", key: "order", type: "select",
    values: [
      { name: "Descending", slug: "desc" },
      { name: "Ascending", slug: "asc" }
    ]
  },
  {
    name: "Story Status", key: "ss", type: "select",
    values: [
      { name: "All", slug: "0" },
      { name: "Completed", slug: "2" },
      { name: "Ongoing", slug: "3" },
      { name: "Hiatus", slug: "4" }
    ]
  },
  {
    name: "Genre Match", key: "mgi", type: "select",
    values: [
      { name: "And", slug: "and" },
      { name: "Or", slug: "or" }
    ]
  },
  {
    name: "Genres (Include)", key: "gi", type: "multi-select-checkbox",
    values: [
      { name: "Action", slug: "8" },
      { name: "Adult", slug: "280" },
      { name: "Adventure", slug: "13" },
      { name: "Comedy", slug: "17" },
      { name: "Drama", slug: "9" },
      { name: "Ecchi", slug: "292" },
      { name: "Fantasy", slug: "5" },
      { name: "Gender Bender", slug: "168" },
      { name: "Harem", slug: "3" },
      { name: "Historical", slug: "330" },
      { name: "Horror", slug: "343" },
      { name: "Josei", slug: "324" },
      { name: "Martial Arts", slug: "14" },
      { name: "Mature", slug: "4" },
      { name: "Mecha", slug: "10" },
      { name: "Mystery", slug: "245" },
      { name: "Psychological", slug: "486" },
      { name: "Romance", slug: "15" },
      { name: "School Life", slug: "6" },
      { name: "Sci-fi", slug: "11" },
      { name: "Seinen", slug: "18" },
      { name: "Shoujo", slug: "157" },
      { name: "Shoujo Ai", slug: "851" },
      { name: "Shounen", slug: "12" },
      { name: "Shounen Ai", slug: "1692" },
      { name: "Slice of Life", slug: "7" },
      { name: "Smut", slug: "281" },
      { name: "Sports", slug: "1357" },
      { name: "Supernatural", slug: "16" },
      { name: "Tragedy", slug: "132" },
      { name: "Wuxia", slug: "479" },
      { name: "Xianxia", slug: "480" },
      { name: "Xuanhuan", slug: "3954" },
      { name: "Yaoi", slug: "560" },
      { name: "Yuri", slug: "922" }
    ]
  },
  {
    name: "Genres (Exclude)", key: "ge", type: "multi-select-checkbox",
    values: [
      { name: "Action", slug: "8" },
      { name: "Adult", slug: "280" },
      { name: "Adventure", slug: "13" },
      { name: "Comedy", slug: "17" },
      { name: "Drama", slug: "9" },
      { name: "Ecchi", slug: "292" },
      { name: "Fantasy", slug: "5" },
      { name: "Gender Bender", slug: "168" },
      { name: "Harem", slug: "3" },
      { name: "Mature", slug: "4" },
      { name: "Romance", slug: "15" },
      { name: "Smut", slug: "281" }
    ]
  },
  {
    name: "Language", key: "org", type: "multi-select-checkbox",
    values: [
      { name: "Chinese", slug: "495" },
      { name: "Filipino", slug: "9181" },
      { name: "Indonesian", slug: "9179" },
      { name: "Japanese", slug: "496" },
      { name: "Khmer", slug: "18657" },
      { name: "Korean", slug: "497" },
      { name: "Malaysian", slug: "9183" },
      { name: "Thai", slug: "9954" },
      { name: "Vietnamese", slug: "9177" }
    ]
  },
  {
    name: "Novel Type", key: "nt", type: "multi-select-checkbox",
    values: [
      { name: "Light Novel", slug: "2443" },
      { name: "Published Novel", slug: "26874" },
      { name: "Web Novel", slug: "2444" }
    ]
  }
];
