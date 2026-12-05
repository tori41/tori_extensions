// Konkon plugin for Tori API (goja host).
// Ported from tori_api/controllers/novel/konkon.go
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
// Pure JSON API (api-k.konkon.ink). Every request carries
// Accept: application/json + a site-root Referer, like Go.

var API_URL = "https://api-k.konkon.ink";

function kkHeaders() {
  return { headers: { Accept: "application/json", Referer: BASE_URL + "/" } };
}

function kkTrimPath(p) {
  return String(p || "").trim().replace(/^\//, "");
}

// kkNormalizeSlug accepts a bare slug or a "/read/{slug}" path.
function kkNormalizeSlug(s) {
  s = String(s || "").trim();
  s = s.replace(/^\/read\//, "").replace(/^read\//, "");
  s = s.replace(/^\/+|\/+$/g, "");
  var i = s.search(/[?#]/);
  if (i >= 0) s = s.substring(0, i);
  return s;
}

// kkExtractChapterID accepts a numeric id or a "/read/chapter/{id}/{slug}" path.
function kkExtractChapterID(s) {
  s = String(s || "").trim().replace(/^\/+|\/+$/g, "");
  if (s === "") return "";
  var parts = s.split("/");
  for (var i = 0; i < parts.length; i++) {
    if (parts[i] === "chapter" && i + 1 < parts.length) return parts[i + 1];
  }
  for (var k = 0; k < parts.length; k++) {
    if (parts[k] !== "" && /^[0-9]+$/.test(parts[k])) return parts[k];
  }
  return s;
}

// kkB64 standard-base64 encodes a Latin-1 string (S3 media keys).
function kkB64(str) {
  var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  var s = String(str || "");
  var out = "", i = 0;
  while (i < s.length) {
    var c1 = s.charCodeAt(i++) & 255, c2 = i < s.length ? s.charCodeAt(i++) & 255 : NaN, c3 = i < s.length ? s.charCodeAt(i++) & 255 : NaN;
    var b1 = c1 >> 2, b2 = ((c1 & 3) << 4) | (isNaN(c2) ? 0 : (c2 >> 4));
    var b3 = isNaN(c2) ? 64 : (((c2 & 15) << 2) | (isNaN(c3) ? 0 : (c3 >> 6)));
    var b4 = isNaN(c3) ? 64 : (c3 & 63);
    out += chars.charAt(b1) + chars.charAt(b2) + (b3 === 64 ? "=" : chars.charAt(b3)) + (b4 === 64 ? "=" : chars.charAt(b4));
  }
  return out;
}

function kkCover(keys) {
  keys = keys || {};
  var key = String(keys.featured_image_thumb_medium_key || "").trim();
  if (key === "") key = String(keys.featured_image_key || "").trim();
  if (key === "") key = String(keys.featured_image_thumb_small_key || "").trim();
  if (key === "") key = String(keys.featured_image || "").trim();
  if (key === "") return "";
  var raw = key;
  if (key.indexOf("http://") !== 0 && key.indexOf("https://") !== 0) {
    raw = API_URL + "/api/media/k/" + kkB64(key);
  }
  // Go pairs the proxy with a site-root Referer (no &source param there,
  // but &source only triggers a CF-session lookup and is a no-op here).
  return proxy.image(raw, BASE_URL + "/");
}

function kkSummaryText(h) {
  h = String(h || "").trim();
  if (h === "") return "";
  var paras = [];
  load(h)("p").each(function (i, el) {
    var t = el.text().trim();
    if (t !== "") paras.push(t);
  });
  if (paras.length > 0) return paras.join("\n\n");
  return load(h)().text().trim() || h.trim();
}

function kkStatus(s) {
  switch (String(s || "").trim().toLowerCase()) {
    case "ongoing": return "Ongoing";
    case "completed":
    case "complete": return "Completed";
    case "cancelled":
    case "canceled": return "Cancelled";
    case "hiatus":
    case "on hiatus": return "OnHiatus";
    default: return "Unknown";
  }
}

// kkStripChapterTitle mirrors Go (number-specific prefix, then generic).
function kkStripChapterTitle(title, num) {
  var t = String(title || "").trim();
  if (t === "") return "";
  num = String(num || "").trim();
  var lower = t.toLowerCase();
  if (num !== "") {
    var prefixes = ["chapter " + num.toLowerCase(), "chapter" + num.toLowerCase()];
    for (var i = 0; i < prefixes.length; i++) {
      if (lower.indexOf(prefixes[i]) === 0) {
        return t.substring(prefixes[i].length).trim().replace(/^[:：\-–—.|·]+/, "").trim();
      }
    }
  }
  if (lower.indexOf("chapter") === 0) {
    var rest = t.substring("chapter".length).trim();
    var k = 0;
    while (k < rest.length && ((rest[k] >= "0" && rest[k] <= "9") || rest[k] === "." || rest[k] === " " || rest[k] === "-")) k++;
    if (k > 0) {
      return rest.substring(k).trim().replace(/^[:：\-–—.|·]+/, "").trim();
    }
  }
  return t;
}

// Mirrors utils.FormatRelativeDate (Go).
function kkRelativeDate(dateStr) {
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
  var body = http.get(API_URL + "/api/public/latest-updates?per_page=20&page=" + n, kkHeaders());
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
    var it = items[i] || {};
    out.push({
      title: it.title || "",
      img: kkCover(it),
      slug: it.slug || "",
      source: SOURCE_ID,
      url: BASE_URL + "/read/" + (it.slug || "")
    });
  }
  return out;
}

function search(query, page) {
  var n = parseInt(page, 10);
  if (isNaN(n) || n < 1) n = 1;
  if (n > 1) return [];
  var body = http.get(API_URL + "/api/public/search?q=" + utils.encode(String(query || "").trim()), kkHeaders());
  if (!body) return [];
  var parsed;
  try {
    parsed = JSON.parse(body);
  } catch (e) {
    return [];
  }
  var out = [];
  var items = (parsed && parsed.results) || [];
  for (var i = 0; i < items.length; i++) {
    var it = items[i] || {};
    out.push({
      title: it.title || "",
      img: kkCover(it),
      slug: it.slug || "",
      source: SOURCE_ID,
      url: BASE_URL + "/read/" + (it.slug || "")
    });
  }
  return out;
}

// kkDetail fetches one novels page (volumes + pagination marker).
function kkDetail(slug, pageNo) {
  var body = http.get(API_URL + "/api/public/novels/" + utils.encode(slug) + "?page=" + pageNo + "&per_page=100", kkHeaders());
  if (!body) return { detail: null, lastPage: 1 };
  try {
    var parsed = JSON.parse(body);
    var detail = (parsed && parsed.data) || null;
    var lastPage = (detail && detail.chapters_pagination && detail.chapters_pagination.last_page) || 0;
    return { detail: detail, lastPage: lastPage > 0 ? lastPage : 1 };
  } catch (e) {
    return { detail: null, lastPage: 1 };
  }
}

// kkChapters flattens volumes (published only) ordered by volume + sort,
// numbered from 1 in ascending order (callers reverse for display).
function kkChapters(slug) {
  var data = [];
  if (!slug) return data;
  var first = kkDetail(slug, 1);
  var pages = [first.detail];
  for (var p = 2; p <= first.lastPage; p++) pages.push(kkDetail(slug, p).detail);
  var flat = [];
  for (var i = 0; i < pages.length; i++) {
    var vols = (pages[i] && pages[i].volumes) || [];
    for (var v = 0; v < vols.length; v++) {
      var chs = vols[v].chapters || [];
      for (var c = 0; c < chs.length; c++) {
        var ch = chs[c] || {};
        if (String(ch.status || "").trim().toLowerCase() !== "published") continue;
        flat.push({ volOrder: vols[v].order || 0, sortOrd: ch.sort_order || 0, ch: ch });
      }
    }
  }
  flat.sort(function (a, b) {
    if (a.volOrder !== b.volOrder) return a.volOrder - b.volOrder;
    return a.sortOrd - b.sortOrd;
  });
  for (var k = 0; k < flat.length; k++) {
    var f = flat[k].ch;
    var numStr = String(k + 1);
    var title = kkStripChapterTitle(f.title, numStr);
    if (f.is_locked && !f.user_has_access && title !== "") title = "🔒 " + title;
    var release = String(f.scheduled_for || "").trim();
    if (release === "") release = f.created_at;
    var id = String(f.id);
    data.push({
      ch: numStr,
      title: title,
      by: "",
      createdAt: kkRelativeDate(String(release || "").trim()),
      chId: id,
      url: BASE_URL + "/read/chapter/" + id + "/" + String(f.slug || "").trim()
    });
  }
  return data;
}

function info(slug) {
  slug = kkNormalizeSlug(slug);
  var out = {
    title: "", img: "", desc: "", slug: slug, source: SOURCE_ID,
    alternativeTitle: "", year: "", status: "", type: "",
    url: BASE_URL + "/read/" + slug, rating: "", artists: [], country: "",
    tags: [], chapters: [], totalChapters: 0, totalPages: 0, currentPage: 0
  };
  var res = kkDetail(slug, 1);
  var detail = res.detail;
  if (!detail) return out;
  if (detail.title) out.title = detail.title;
  out.img = kkCover(detail);
  var author = String(detail.author_name || "").trim();
  if (author !== "") out.artists.push({ name: author, slug: author });
  if (detail.description) out.desc = kkSummaryText(detail.description);
  out.status = kkStatus(detail.novel_status);
  var seen = {};
  var genres = detail.genres || [];
  for (var g = 0; g < genres.length; g++) {
    var gname = String((genres[g] || {}).name || "").trim();
    if (gname === "" || seen[gname]) continue;
    seen[gname] = true;
    out.tags.push({ name: gname, slug: gname });
  }
  var tags = detail.tags || [];
  for (var t = 0; t < tags.length; t++) {
    var tname = String((tags[t] || {}).name || "").trim();
    if (tname === "" || seen[tname]) continue;
    seen[tname] = true;
    out.tags.push({ name: tname, slug: tname });
  }
  var chapters = kkChapters(slug);
  chapters.reverse();
  out.chapters = chapters;
  return out;
}

function read(chId, slug) {
  slug = kkNormalizeSlug(slug);
  var chapterID = kkExtractChapterID(chId);
  var data = {
    slug: slug,
    source: SOURCE_ID,
    url: BASE_URL + "/read/chapter/" + chapterID,
    ch: "",
    title: "",
    prev: null,
    next: null,
    read: { url: "", title: "", description: "", content: "" }
  };
  var body = http.get(API_URL + "/api/public/chapters/" + utils.encode(chapterID), kkHeaders());
  var locked = false, hasContent = false;
  if (body) {
    try {
      var parsed = JSON.parse(body);
      var ch = (parsed && parsed.data) || {};
      if ((ch.locked || ch.is_locked) && !ch.user_has_access) {
        locked = true;
      } else {
        if (ch.title) data.title = ch.title;
        var content = ch.content || "";
        if (content !== "") {
          var cleaned = utils.readability(content);
          data.read.content = (cleaned && cleaned.trim() !== "") ? cleaned : content;
          hasContent = true;
        }
      }
    } catch (e) { /* fall through to the access re-check */ }
  }
  // Re-check lock state exactly like Go (403 locked / 404 empty).
  // JS has no error channel, so both surface as null (empty 200).
  var reBody = http.get(API_URL + "/api/public/chapters/" + utils.encode(chapterID), kkHeaders());
  if (reBody) {
    try {
      var re = JSON.parse(reBody);
      var rch = (re && re.data) || {};
      if ((rch.locked || rch.is_locked) && !rch.user_has_access) locked = true;
      else if (String(rch.content || "").trim() !== "") hasContent = true;
    } catch (e) { /* fall through */ }
  }
  if (locked || !hasContent) return null;
  if (slug !== "") {
    var chapters = kkChapters(slug);
    for (var i = 0; i < chapters.length; i++) {
      if (chapters[i].chId === chapterID) {
        data.ch = chapters[i].ch;
        if (data.title === "") data.title = chapters[i].title;
        if (i > 0) data.prev = chapters[i - 1];
        if (i < chapters.length - 1) data.next = chapters[i + 1];
        break;
      }
    }
  }
  return data;
}
