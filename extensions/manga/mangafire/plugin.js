// MangaFire plugin for Tori API (goja host).
// Ported from tori_api/controllers/manga/mangafire.go
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
// Referer + X-Requested-With are sent explicitly, mirroring Go.
// NOTE: info Year is overwritten with "Ongoing" when status == 1 (Go quirk).

var API_URL = BASE_URL + "/ajax";

function mfHeaders(ajax) {
  if (ajax) return { headers: { "Referer": BASE_URL + "/", "X-Requested-With": "XMLHttpRequest" } };
  return { headers: { "Referer": BASE_URL + "/" } };
}

function mfStripPrefix(href) {
  href = href || "";
  if (href.indexOf("/manga/") === 0) return href.substring(7);
  return href;
}

function mfCards(html) {
  var $ = load(html);
  var out = [];
  $(".original.card-lg .unit .inner").each(function (i, el) {
    var link = el.find(".info > a").attr("href") || "";
    out.push({
      title: el.find(".info > a").first().text().trim(),
      img: el.find("img").attr("src") || "",
      slug: mfStripPrefix(link),
      source: SOURCE_ID,
      url: BASE_URL + link
    });
  });
  return out;
}

function latest(page) {
  return mfCards(http.get(BASE_URL + "/filter?sort=recently_updated&language[]=en&page=" + (page || "1"), mfHeaders(false)));
}

function search(query, page) {
  var q = (query || "").split(" ").join("+");
  return mfCards(http.get(BASE_URL + "/filter?keyword=" + q + "&language[]=en&page=" + (page || "1"), mfHeaders(false)));
}

function mfStatus(s) {
  switch ((s || "").toLowerCase().trim()) {
    case "releasing": return "Ongoing";
    case "completed": return "Completed";
    case "on_hiatus": return "Hiatus";
    case "discontinued": return "Cancelled";
    default: return "Unknown";
  }
}

function info(slug) {
  slug = slug || "";
  var pageUrl = BASE_URL + "/manga/" + slug;
  var html = http.get(pageUrl, mfHeaders(false));
  var $ = load(html);
  var doc = $(null);
  var out = {
    title: "", img: "", desc: "", slug: slug, source: SOURCE_ID,
    alternativeTitle: "", year: "", status: "", type: "",
    url: pageUrl, rating: "", artists: [], country: "",
    tags: [], chapters: [], totalChapters: 0, totalPages: 0, currentPage: 0
  };
  if (!html) return out;
  var mainInner = doc.find(".main-inner:not(.manga-bottom)");
  out.title = mainInner.find("h1").text().trim();
  out.img = mainInner.find(".poster img").attr("src") || "";
  out.status = mfStatus(mainInner.find(".info > p").text());
  var desc = doc.find("#synopsis .modal-content").text();
  var altTitle = mainInner.find("h6").text();
  if (altTitle !== "") {
    out.alternativeTitle = altTitle;
    desc += "\n\nAlternative title: " + altTitle;
  }
  out.desc = desc.trim();
  var meta = mainInner.find(".meta");
  var author = meta.find("span:contains('Author:') + span").text().trim();
  if (author !== "") out.artists.push({ name: author, slug: author });
  var mangaType = meta.find("span:contains('Type:') + span").text().trim();
  var genres = meta.find("span:contains('Genres:') + span").text().trim();
  if (mangaType !== "") {
    out.type = mangaType;
    out.tags.push({ name: mangaType, slug: mangaType });
  }
  if (genres !== "") {
    genres.split(",").forEach(function (g) {
      g = g.trim();
      if (g !== "") out.tags.push({ name: g, slug: g });
    });
  }
  var mangaId = slug;
  var dotIdx = slug.lastIndexOf(".");
  if (dotIdx > 0) mangaId = slug.substring(dotIdx + 1);
  out.chapters = mfChapters(mangaId);
  out.totalChapters = out.chapters.length;
  return out;
}

function mfChapters(mangaId) {
  if (!mangaId) return [];
  var key = "chapters:" + mangaId;
  var cached = cache.get(key);
  if (cached) return cached;
  var body = http.get(API_URL + "/manga/" + mangaId + "/chapter/en", mfHeaders(true));
  if (!body) return [];
  var data;
  try { data = JSON.parse(body); } catch (e) { return []; }
  var $ = load((data && data.result) || "");
  var out = [];
  $("li").each(function (i, el) {
    var link = el.find("a").attr("href") || "";
    var number = el.attr("data-number") || "";
    var chNum = number.replace(/\.0$/, "");
    if (chNum === "") chNum = number;
    out.push({
      ch: chNum,
      title: el.find("span").first().text().trim(),
      by: "",
      createdAt: mbRelativeDate(el.find("span").eq(1).text().trim()),
      chId: link,
      url: BASE_URL + link
    });
  });
  if (out.length > 0) cache.set(key, out, 300);
  return out;
}

function read(chId, slug) {
  var chapterId = chId || "";
  slug = slug || "";
  if (chapterId === "") return { source: SOURCE_ID, url: "", ch: "", slug: slug, title: "", prev: null, next: null, read: [] };
  var pageUrl = BASE_URL + chapterId;
  var html = http.get(pageUrl, mfHeaders(false));
  var $ = load(html);
  var doc = $(null);
  var out = {
    source: SOURCE_ID,
    url: pageUrl,
    ch: "",
    slug: slug,
    title: doc.find("h1").first().text().trim(),
    prev: null,
    next: null,
    read: []
  };
  var m = chapterId.match(/chapter-(\d+(?:\.\d+)?)/);
  if (m) out.ch = m[1];
  var readId = "";
  doc.find("#readerContainer, .reader-content, [data-id]").each(function (i, el) {
    var id = el.attr("data-id") || "";
    if (id !== "") readId = id;
  });
  if (readId === "") {
    doc.find("script").each(function (i, el) {
      var mm = el.text().match(/(?:readId|data-id|chapterId)\s*[=:]\s*["']?(\d+)["']?/);
      if (mm) readId = mm[1];
    });
  }
  doc.find(".reader-images img, .page-img, img[data-src]").each(function (i, el) {
    var src = el.attr("data-src") || "";
    if (src === "") src = el.attr("src") || "";
    if (src !== "" && src.indexOf("logo") === -1 && src.indexOf("loading") === -1) {
      out.read.push({ img: src, readId: String(i) });
    }
  });
  if (readId !== "" && out.read.length === 0) {
    var apiBody = http.get(API_URL + "/read/chapter/" + readId, mfHeaders(true));
    if (apiBody) {
      try {
        var apiResp = JSON.parse(apiBody);
        var images = (apiResp && apiResp.result && apiResp.result.images) || [];
        for (var i = 0; i < images.length; i++) {
          if (images[i] && images[i].length > 0 && typeof images[i][0] === "string" && images[i][0] !== "") {
            out.read.push({ img: images[i][0], readId: String(i) });
          }
        }
      } catch (e) { /* fall through with empty pages */ }
    }
  }
  if (slug !== "") {
    var mangaId = slug;
    var dotIdx = slug.lastIndexOf(".");
    if (dotIdx > 0) mangaId = slug.substring(dotIdx + 1);
    var chapters = mfChapters(mangaId);
    var currentNum = parseFloat(out.ch);
    if (isNaN(currentNum)) currentNum = 0;
    var prevNum = -1, nextNum = -1, prevCh = null, nextCh = null;
    for (var i = 0; i < chapters.length; i++) {
      var chNum = parseFloat(chapters[i].ch);
      if (isNaN(chNum)) chNum = 0;
      if (chNum > currentNum && (nextNum < 0 || chNum < nextNum)) { nextNum = chNum; nextCh = chapters[i]; }
      if (chNum < currentNum && (prevNum < 0 || chNum > prevNum)) { prevNum = chNum; prevCh = chapters[i]; }
    }
    out.next = nextCh;
    out.prev = prevCh;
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
