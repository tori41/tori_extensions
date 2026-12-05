// Ranobes plugin for Tori API (goja host).
// Ported from tori_api/controllers/novel/ranobes.go
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
// HTML scraping via load(); chapter lists from window.__DATA__ JSON with a
// div.cat_block fallback; chapter bodies are cleaned #arrticle HTML (no
// readability pass). Cloudflare sessions auto-inject by host.
//
// NOTE: ranobes.net currently 503s every UA from here, so live checks only
// prove empty-parity. The pure helpers are covered by node unit tests built
// from the Go offline vectors (controllers/novel/ranobes_offline_test.go).

function rbNormalizeSlug(s) {
  s = String(s || "").trim();
  if (s === "") return "";
  var h = s.search(/[?#]/);
  if (h >= 0) s = s.substring(0, h);
  if (s.indexOf("http://") === 0 || s.indexOf("https://") === 0) {
    var i = s.indexOf(BASE_URL);
    if (i >= 0) s = s.substring(i + BASE_URL.length);
    else {
      i = s.indexOf("ranobes.net");
      if (i >= 0) s = s.substring(i + "ranobes.net".length);
      else {
        i = s.indexOf("ranobes.top");
        if (i >= 0) s = s.substring(i + "ranobes.top".length);
      }
    }
  }
  s = "/" + s.replace(/^\/+|\/+$/g, "");
  return s;
}

function rbNormalizeChapterPath(s) {
  s = String(s || "").trim();
  if (s === "") return "";
  var h = s.search(/[?#]/);
  if (h >= 0) s = s.substring(0, h);
  if (s.indexOf("http://") === 0 || s.indexOf("https://") === 0) {
    var hosts = [BASE_URL, "https://ranobes.net", "https://ranobes.top"];
    for (var k = 0; k < hosts.length; k++) {
      var i = s.indexOf(hosts[k]);
      if (i >= 0) { s = s.substring(i + hosts[k].length); break; }
    }
  }
  return "/" + s.replace(/^\/+|\/+$/g, "");
}

function rbIsChapterPath(s) {
  s = String(s || "").trim();
  if (s === "") return false;
  if (s.indexOf("/chapter/") !== -1 || s.indexOf("/chapters/") !== -1) return true;
  var p = rbNormalizeChapterPath(s);
  var parts = p.replace(/^\/+|\/+$/g, "").split("/");
  if (parts.length !== 2) return false;
  var tail = parts[1].replace(/\.html$/, "");
  if (!/^-?\d+$/.test(tail)) return false;
  return parts[0].indexOf("-") !== -1;
}

function rbIsChapterFile(s) {
  s = String(s || "").trim();
  if (s === "") return false;
  var h = s.search(/[?#]/);
  if (h >= 0) s = s.substring(0, h);
  if (s.indexOf("http://") === 0 || s.indexOf("https://") === 0) {
    var hosts = [BASE_URL, "https://ranobes.net", "https://ranobes.top"];
    for (var k = 0; k < hosts.length; k++) {
      var i = s.indexOf(hosts[k]);
      if (i >= 0) { s = s.substring(i + hosts[k].length); break; }
    }
  }
  var parts = s.replace(/^\/+|\/+$/g, "").split("/");
  if (parts.length !== 2) return false;
  if (parts[1].toLowerCase().slice(-5) !== ".html") return false;
  var base = parts[1].substring(0, parts[1].length - 5);
  if (base === "") return false;
  if (!/^-?\d+$/.test(base)) {
    // Allow slugs like ".../first.html" too (Go: any non-empty non-numeric).
    if (base === "") return false;
  }
  return parts[0].indexOf("-") !== -1;
}

function rbNovelSlugFromChapter(chapterPath) {
  chapterPath = "/" + String(chapterPath || "").replace(/^\/+|\/+$/g, "");
  var i = chapterPath.indexOf("/chapter/");
  if (i >= 0) return chapterPath.substring(0, i);
  i = chapterPath.indexOf("/chapters/");
  if (i >= 0) return chapterPath.substring(0, i);
  var parts = chapterPath.replace(/^\/+|\/+$/g, "").split("/");
  if (parts.length === 2) {
    var seg = parts[0], file = parts[1];
    if (/^-?\d+$/.test(file.replace(/\.html$/, ""))) {
      var dash = seg.lastIndexOf("-");
      if (dash > 0) {
        var bookID = seg.substring(dash + 1), slugPart = seg.substring(0, dash);
        if (/^-?\d+$/.test(bookID) && slugPart !== "") return "/novels/" + bookID + "-" + slugPart + ".html";
      }
    }
  }
  return "";
}

function rbPickCrumbNovel(href) {
  href = String(href || "").trim();
  if (href === "" || href.toLowerCase().slice(-5) !== ".html" || rbIsChapterPath(href)) return "";
  return rbNormalizeSlug(href);
}

function rbSplitChapterPath(full) {
  full = String(full || "").trim();
  var q = full.indexOf("?");
  if (q >= 0) full = full.substring(0, q);
  var parts = full.split("/chapter/");
  var base = rbNormalizeSlug(parts[0]);
  var num = "";
  if (parts.length > 1) num = parts[1].split("/")[0].replace(/^\/+|\/+$/g, "");
  return { base: base, num: num };
}

function rbExtractChapterNumber(id) {
  id = String(id || "").trim();
  if (id === "") return "";
  if (id.indexOf("/chapter/") !== -1) return rbSplitChapterPath(id).num;
  id = id.replace(/^\/+|\/+$/g, "");
  var q = id.indexOf("?");
  if (q >= 0) id = id.substring(0, q);
  var parts = id.split("/");
  return String(parts[parts.length - 1] || "").trim();
}

function rbAbsURL(href) {
  href = String(href || "").trim();
  if (href === "") return "";
  if (href.indexOf("http://") === 0 || href.indexOf("https://") === 0) return href;
  return BASE_URL + rbNormalizeSlug(href);
}

function rbCoverFromStyle(style) {
  var m = String(style || "").match(/url\(([^)]+)\)/);
  if (!m) return "";
  return m[1].trim().replace(/^['"]+|['"]+$/g, "");
}

function rbCover(raw) {
  var r = String(raw || "").trim();
  if (r === "") return "";
  if (r.charAt(0) === "/" && r.charAt(1) !== "/") r = BASE_URL + r;
  return proxy.image(r, BASE_URL + "/");
}

function rbCleanText(s) {
  s = String(s || "").trim();
  if (s === "") return "";
  s = s.replace(/[ \t]*\n[ \t]*/g, "\n").replace(/[ \t]{2,}/g, " ").replace(/\n{3,}/g, "\n\n");
  return s.trim();
}

function rbStatus(s) {
  switch (String(s || "").trim().toLowerCase()) {
    case "ongoing":
    case "ongoing series":
    case "в процессе": return "Ongoing";
    case "completed":
    case "complete":
    case "finished":
    case "завершён":
    case "завершен": return "Completed";
    default:
      if (String(s || "").trim() === "") return "Unknown";
      return String(s).trim();
  }
}

// rbSplitChapterName splits "Chapter 12: Title" into {num, title}.
function rbSplitChapterName(name) {
  var t = String(name || "").trim();
  if (t === "") return { num: "", title: "" };
  var m = t.match(/^chapter\s+([0-9]+(?:\.[0-9]+)?)\s*[:\-–—.|]?\s*(.*)$/i);
  if (m) return { num: m[1].trim(), title: m[2].trim() };
  var m2 = t.match(/^([0-9]+(?:\.[0-9]+)?)\s*[:\-–—.|]?\s+(.*)$/);
  if (m2) return { num: m2[1].trim(), title: m2[2].trim() };
  return { num: "", title: t };
}

// rbStripChapterTitle removes a leading "Chapter {num}" prefix
// (‚ is U+201A, mirrored from Go's TrimLeft set).
function rbStripChapterTitle(title, num) {
  var t = String(title || "").trim();
  if (t === "") return "";
  num = String(num || "").trim().toLowerCase();
  var lower = t.toLowerCase();
  if (num !== "") {
    var prefixes = ["chapter " + num, "chapter" + num];
    for (var i = 0; i < prefixes.length; i++) {
      if (lower.indexOf(prefixes[i]) === 0) {
        return t.substring(prefixes[i].length).trim().replace(/^[:：\-–—.‚|·]+/, "").trim();
      }
    }
  }
  if (lower.indexOf("chapter") === 0) {
    var rest = t.substring("chapter".length).trim();
    var k = 0;
    while (k < rest.length && ((rest[k] >= "0" && rest[k] <= "9") || rest[k] === "." || rest[k] === " " || rest[k] === "-")) k++;
    if (k > 0) {
      return rest.substring(k).trim().replace(/^[:：\-–—.‚|·]+/, "").trim();
    }
  }
  return t;
}

// rbParseDate converts EN relative dates to RFC3339 for the relative
// renderer; SQL datetimes and anything else pass through untouched.
function rbParseDate(s) {
  s = String(s || "").trim();
  if (s === "") return "";
  var now = Date.now();
  var parts = s.toLowerCase().split(/\s+/).filter(function (w) { return w !== ""; });
  if (parts.length === 3 && parts[2] === "ago") {
    var n = parseInt(parts[0], 10);
    if (!isNaN(n)) {
      var unit = parts[1];
      if (unit === "second" || unit === "seconds") return new Date(now - n * 1000).toISOString();
      if (unit === "minute" || unit === "minutes") return new Date(now - n * 60000).toISOString();
      if (unit === "hour" || unit === "hours") return new Date(now - n * 3600000).toISOString();
      if (unit === "day" || unit === "days") return new Date(now - n * 86400000).toISOString();
      if (unit === "week" || unit === "weeks") return new Date(now - 7 * n * 86400000).toISOString();
      if (unit === "month" || unit === "months") {
        var dm = new Date(now); dm.setMonth(dm.getMonth() - n); return dm.toISOString();
      }
      if (unit === "year" || unit === "years") {
        var dy = new Date(now); dy.setFullYear(dy.getFullYear() - n); return dy.toISOString();
      }
    }
  }
  if (s.toLowerCase() === "today") return new Date(now).toISOString();
  if (s.toLowerCase() === "yesterday") return new Date(now - 86400000).toISOString();
  return s;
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

function rbParseCount(v) {
  if (v === null || v === undefined) return 1;
  if (typeof v === "string") {
    var n = parseInt(v.trim(), 10);
    if (!isNaN(n) && n > 0) return n;
    var f = parseFloat(v.trim());
    if (!isNaN(f) && Math.floor(f) > 0) return Math.floor(f);
    return 1;
  }
  if (typeof v === "number") return Math.trunc(v) > 0 ? Math.trunc(v) : 1;
  return 1;
}

function rbExtractTocData(body) {
  var m = String(body || "").match(/window\.__DATA__\s*=\s*(\{[\s\S]*\})\s*;\s*<\/script>/);
  if (!m) return { entries: [], total: 1 };
  var parsed;
  try {
    parsed = JSON.parse(m[1]);
  } catch (e) {
    return { entries: [], total: 1 };
  }
  if (!parsed || !Array.isArray(parsed.chapters) || parsed.chapters.length === 0) {
    return { entries: [], total: 1 };
  }
  var entries = [];
  for (var i = 0; i < parsed.chapters.length; i++) {
    var ch = parsed.chapters[i] || {};
    var link = String(ch.link || "").trim();
    if (link === "") continue;
    entries.push({
      title: String(ch.title || "").trim(),
      date: String(ch.date || "").trim(),
      showDate: String(ch.showDate || "").trim(),
      link: link
    });
  }
  if (entries.length === 0) return { entries: [], total: 1 };
  return { entries: entries, total: rbParseCount(parsed.pages_count) };
}

function rbFindChaptersPath(novelBody) {
  var m = String(novelBody || "").match(/\/chapters\/(\d+)/);
  if (m) return "/chapters/" + m[1];
  return "";
}

function rbMapTocEntries(entries) {
  var data = [];
  for (var i = 0; i < (entries || []).length; i++) {
    var e = entries[i] || {};
    var link = String(e.link || "").trim();
    if (link === "") continue;
    var chID = rbNormalizeChapterPath(link);
    if (chID === "") continue;
    var split = rbSplitChapterName(String(e.title || "").trim());
    var title = rbStripChapterTitle(split.title, split.num);
    var num = split.num;
    if (num === "") {
      num = rbStripChapterTitle(String(e.title || "").trim(), "");
      if (isNaN(parseFloat(num))) num = "";
    }
    var date = String(e.date || "").trim();
    if (date === "") date = String(e.showDate || "").trim();
    data.push({
      ch: num,
      title: title,
      by: "",
      createdAt: rbRelativeDate(rbParseDate(date)),
      chId: chID,
      url: rbAbsURL(chID)
    });
  }
  return data;
}

// rbFetchTocPage fetches one TOC site page (newest-first entries).
function rbFetchTocPage(chaptersPath, sitePage) {
  var pageURL = BASE_URL + chaptersPath + "/";
  if (sitePage > 1) pageURL = BASE_URL + chaptersPath + "/page/" + sitePage + "/";
  var body = http.get(pageURL);
  if (String(body || "").trim() === "") return { entries: [], total: 1 };
  var doc = null;
  try {
    doc = load(body);
  } catch (e) { doc = null; }
  var htmlEntries = [], htmlPages = [];
  if (doc) {
    doc("div.cat_block.cat_line").each(function (i, el) {
      var a = el.find("a[title]");
      var title = String(a.attr("title") || "").trim();
      var href = String(a.attr("href") || "").trim();
      if (title === "") title = a.text().trim();
      if (title === "" || href === "") return;
      var date = el.find("span.grey.small small").text().trim();
      if (date === "") date = el.find("span.grey").text().trim();
      htmlEntries.push({ title: title, date: date, showDate: "", link: href });
    });
    doc("a[href]").each(function (i, el) {
      var link = String(el.attr("href") || "").trim();
      if (link.indexOf(chaptersPath + "/page/") < 0) return;
      var tail = link.split(chaptersPath + "/page/")[1] || "";
      var n = parseInt(tail.split("/")[0].replace(/^\/+|\/+$/g, ""), 10);
      if (!isNaN(n) && n > 0) htmlPages.push(n);
    });
  }
  var toc = rbExtractTocData(body);
  if (toc.entries.length > 0) return toc;
  if (htmlEntries.length > 0) {
    var total = 1;
    for (var k = 0; k < htmlPages.length; k++) if (htmlPages[k] > total) total = htmlPages[k];
    return { entries: htmlEntries, total: total };
  }
  return { entries: [], total: 1 };
}

function rbChaptersParse(chaptersPath) {
  var data = [];
  chaptersPath = "/" + String(chaptersPath || "").trim().replace(/^\/+|\/+$/g, "");
  if (chaptersPath === "/") return data;
  var first = rbFetchTocPage(chaptersPath, 1);
  var all = first.entries.slice();
  var total = first.total < 1 ? 1 : first.total;
  if (total > 200) total = 200;
  for (var p = 2; p <= total; p++) {
    var pg = rbFetchTocPage(chaptersPath, p);
    if (pg.entries.length === 0) continue;
    all = all.concat(pg.entries);
  }
  var seen = {}, entries = [];
  for (var i = 0; i < all.length; i++) {
    var link = String(all[i].link || "").trim();
    if (link === "") continue;
    var chID = rbNormalizeChapterPath(link);
    if (chID === "" || seen[chID]) continue;
    seen[chID] = true;
    entries.push(all[i]);
  }
  return rbMapTocEntries(entries);
}

// rbNovelChapters resolves the TOC path then returns the FULL list DESC.
function rbNovelChapters(novelSlug) {
  novelSlug = rbNormalizeSlug(novelSlug);
  if (novelSlug === "") return [];
  if (/^\/chapters\/\d+$/.test(novelSlug)) return rbChaptersParse(novelSlug);
  var derived = rbNovelSlugFromChapter(novelSlug);
  if (derived !== "" && derived !== novelSlug) return rbNovelChapters(derived);
  if (novelSlug.indexOf("/chapter/") !== -1 || novelSlug.indexOf("/chapters/") !== -1) return [];
  var novelBody = http.get(BASE_URL + novelSlug);
  if (String(novelBody || "").trim() === "") return [];
  var chaptersPath = rbFindChaptersPath(novelBody);
  if (chaptersPath === "") return [];
  return rbChaptersParse(chaptersPath);
}

function rbResolveChapterRef(novelSlug, ref) {
  ref = String(ref || "").trim();
  if (ref === "") return "";
  if (rbIsChapterPath(ref)) return rbNormalizeChapterPath(ref);
  var split = rbSplitChapterName(ref);
  if (split.num !== "") ref = split.num;
  var lower = ref.toLowerCase().trim();
  var chapters = rbNovelChapters(novelSlug);
  if (chapters.length === 0) return "";
  for (var i = 0; i < chapters.length; i++) {
    if (String(chapters[i].ch).trim() !== "" && String(chapters[i].ch).trim().toLowerCase() === lower) {
      return chapters[i].chId;
    }
  }
  for (var k = 0; k < chapters.length; k++) {
    if (chapters[k].chId.slice(-lower.length - 6) === "/" + lower + ".html") return chapters[k].chId;
  }
  for (var j = 0; j < chapters.length; j++) {
    if (chapters[j].chId.toLowerCase().indexOf(lower) !== -1) return chapters[j].chId;
  }
  return "";
}

function rbMapLatest(doc) {
  var out = [];
  doc("div.short-cont").each(function (i, el) {
    var href = String(el.find("h2.title a").attr("href") || "").trim();
    if (href === "") return;
    out.push({
      title: el.find("h2.title a").text().trim(),
      img: rbCover(rbCoverFromStyle(el.find("figure").attr("style") || "")),
      slug: rbNormalizeSlug(href),
      source: SOURCE_ID,
      url: rbAbsURL(href)
    });
  });
  return out;
}

function latest(page) {
  var n = parseInt(page, 10);
  if (isNaN(n) || n < 1) n = 1;
  var body = http.get(BASE_URL + "/novels/page/" + n + "/");
  if (!body) return [];
  return rbMapLatest(load(body));
}

function search(query, page) {
  var s = String(query || "").trim();
  var n = parseInt(page, 10);
  if (isNaN(n) || n < 1) n = 1;
  if (s === "") return [];
  var body = http.get(BASE_URL + "/search/" + utils.encode(s) + "/page/" + n + "/");
  if (!body) return [];
  return rbMapLatest(load(body));
}

function info(slug, page, limit) {
  slug = rbNormalizeSlug(slug);
  var n = parseInt(page, 10);
  if (isNaN(n) || n < 1) n = 1;
  var lim = parseInt(limit, 10);
  if (isNaN(lim) || lim <= 0) lim = 100;
  if (lim > 500) lim = 500;
  var url = BASE_URL + slug;
  var out = {
    title: "", img: "", desc: "", slug: slug, source: SOURCE_ID,
    alternativeTitle: "", year: "", status: "", type: "",
    url: url, rating: "", artists: [], country: "",
    tags: [], chapters: [], totalChapters: 0, totalPages: 1, currentPage: 1
  };
  var body = http.get(url);
  if (body) {
    var doc = load(body);
    var title = doc("div.poster img").attr("alt");
    title = (title === undefined || title === null) ? "" : String(title).trim();
    if (title === "") title = doc("h1.title").text().trim();
    out.title = title;
    var cover = String(doc("div.poster img").attr("src") || "").trim();
    if (cover === "") cover = String(doc('link[itemprop="image"]').attr("href") || "").trim();
    out.img = rbCover(cover);
    out.desc = rbCleanText(doc("div.moreless").text());
    if (out.desc === "") out.desc = rbCleanText(doc(".cont-text.showcont-h").first().text());
    var status = doc('li[title*="Original status"] a').text().trim();
    if (status === "") status = doc('li[title*="Статус оригинала"] a').text().trim();
    if (status === "") status = doc("li:contains('Status in COO: ') span").text().trim();
    out.status = rbStatus(status);
    out.rating = doc("div.rate-stat-num span").first().text().trim();
    out.type = doc("li:contains('Publishers: ') span").text().trim();
    out.year = doc('span[itemprop="copyrightYear"] a').text().trim();
    doc('[itemprop="creator"]').each(function (i, el) {
      var name = el.text().trim();
      if (name !== "") out.artists.push({ name: name, slug: name });
    });
    if (out.artists.length === 0) {
      doc("span.publishers_list a").each(function (i, el) {
        var name = el.text().trim();
        if (name !== "") out.artists.push({ name: name, slug: name });
      });
    }
    var seen = {};
    doc("div#mc-fs-genre div a, div#mc-fs-genre a").each(function (i, el) {
      var name = el.text().trim();
      if (name === "" || seen[name]) return;
      seen[name] = true;
      out.tags.push({ name: name, slug: name });
    });
  }
  var all = rbNovelChapters(slug);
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
  return rbNovelChapters(rbNormalizeSlug(slug));
}

function read(chId, slug) {
  var slugParam = String(slug || "").trim();
  var idParam = String(chId || "").trim();
  var chapterPath = "", novelSlug = "", chapterRef = "";
  if (rbIsChapterPath(slugParam)) {
    chapterPath = rbNormalizeChapterPath(slugParam);
    novelSlug = rbNovelSlugFromChapter(chapterPath);
  } else {
    novelSlug = rbNormalizeSlug(slugParam);
    if (rbIsChapterPath(idParam)) {
      chapterPath = rbNormalizeChapterPath(idParam);
    } else {
      chapterRef = idParam.trim();
    }
  }
  if (chapterPath === "" && chapterRef !== "") {
    // Go 400s without novel slug, 404s on unresolvable refs; null here.
    if (novelSlug === "") return null;
    chapterPath = rbResolveChapterRef(novelSlug, chapterRef);
    if (chapterPath === "") return null;
  }
  if (chapterPath === "") return null;
  if (novelSlug === "") novelSlug = rbNovelSlugFromChapter(chapterPath);
  var url = BASE_URL + chapterPath;
  var data = {
    slug: novelSlug, source: SOURCE_ID, url: url,
    ch: "", title: "", prev: null, next: null,
    read: { url: "", title: "", description: "", content: "" }
  };
  var body = http.get(url);
  // Never return an empty 200: fetch failures and empty content both
  // surface as null (Go 404s in both cases).
  if (!body) return null;
  var doc = load(body);
  var crumbNovel = rbPickCrumbNovel(doc("span#dle-speedbar a").eq(1).attr("href") || "");
  var novelTitle = doc("span#dle-speedbar a").eq(1).text().trim();
  var rawCh = doc("span#dle-speedbar span").text().trim();
  var split = rbSplitChapterName(rawCh);
  var num = split.num, title = split.title;
  if (num === "") {
    var h = doc("h1").first().text().trim();
    if (h !== "") {
      var s2 = rbSplitChapterName(h);
      num = s2.num; title = s2.title;
    }
  }
  data.ch = num;
  data.title = (title !== "") ? title : novelTitle;
  var prevHref = String(doc('a[title="Left button"]').attr("href") || "").trim();
  var nextHref = String(doc('a[title="Right button"]').attr("href") || "").trim();
  if (rbIsChapterFile(prevHref)) data.prev = { ch: "", title: "", by: "", createdAt: "", chId: rbNormalizeChapterPath(prevHref), url: "" };
  if (rbIsChapterFile(nextHref)) data.next = { ch: "", title: "", by: "", createdAt: "", chId: rbNormalizeChapterPath(nextHref), url: "" };
  var content = doc("div#arrticle");
  content.find("script, style, ins, [id^='bg-ssp']").remove();
  var html = content.html();
  if (!html) return null;
  data.read.content = String(html).trim();
  if (data.read.content === "") return null;
  var listSlug = novelSlug;
  if (crumbNovel !== "") listSlug = crumbNovel;
  if (listSlug === "") listSlug = rbNovelSlugFromChapter(chapterPath);
  if (listSlug !== "") {
    var chapters = rbNovelChapters(listSlug);
    for (var i = 0; i < chapters.length; i++) {
      if (chapters[i].chId === chapterPath) {
        data.ch = chapters[i].ch;
        if (data.title === "" || data.title === chapters[i].ch) {
          if (chapters[i].title !== "") data.title = chapters[i].title;
        }
        if (i > 0) data.next = chapters[i - 1];
        if (i < chapters.length - 1) data.prev = chapters[i + 1];
        break;
      }
    }
  }
  data.read.title = data.title;
  data.read.url = url;
  return data;
}
