// MangaDotNet plugin for Tori API (goja host).
// Ported from tori_api/controllers/manga/mangadotnet.go
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
// Lists arrive in React Flight (RSC) format: a flat array with numeric
// references, decoded here by mdRscDecode (port of the Go decoder).

function mdImage(imgUrl) {
  var u = imgUrl || "";
  if (u !== "" && u.indexOf("http") !== 0) u = "";
  return proxy.image(u, BASE_URL);
}

function mdBuildImg(photo) {
  if (photo === null || photo === undefined) return "";
  var p = String(photo);
  if (p.indexOf("/") === 0) return BASE_URL + p;
  if (p.indexOf("http") === 0) return p;
  return "";
}

function mdRscDecode(flat) {
  var cache = new Array(flat.length);
  var filled = new Array(flat.length).fill(false);
  var NIL = {};
  function resolve(i) {
    if (i < 0 || i >= flat.length) return null;
    if (filled[i]) return cache[i] === NIL ? null : cache[i];
    var el = flat[i];
    var result;
    if (el === null || el === undefined) {
      result = null;
    } else if (typeof el === "string" || typeof el === "number" || typeof el === "boolean") {
      result = el;
    } else if (Array.isArray(el)) {
      result = el.map(function (v) {
        return (typeof v === "number") ? resolve(Math.trunc(v)) : v;
      });
    } else if (typeof el === "object") {
      result = {};
      for (var k in el) {
        var keyIdx = parseInt(String(k).replace(/^_/, ""), 10);
        if (isNaN(keyIdx) || keyIdx < 0 || keyIdx >= flat.length) continue;
        if (typeof flat[keyIdx] !== "string") continue;
        var v = el[k];
        result[flat[keyIdx]] = (typeof v === "number") ? resolve(Math.trunc(v)) : v;
      }
    } else {
      result = null;
    }
    cache[i] = (result === null || result === undefined) ? NIL : result;
    filled[i] = true;
    return (result === null || result === undefined) ? null : result;
  }
  return resolve(0);
}

function mdDecodeRoute(body, key) {
  if (!body) return null;
  var flat;
  try {
    flat = JSON.parse(body);
    if (!Array.isArray(flat)) return null;
  } catch (e) {
    return null;
  }
  var decoded = mdRscDecode(flat);
  if (!decoded || typeof decoded !== "object") return null;
  return decoded[key] || null;
}

function mdMapList(list) {
  var out = [];
  for (var i = 0; i < (list || []).length; i++) {
    var item = list[i];
    out.push({
      title: item.title || "",
      img: mdImage(mdBuildImg(item.photo === undefined ? null : item.photo)),
      slug: String(item.id),
      source: SOURCE_ID,
      url: BASE_URL + "/manga/" + item.id
    });
  }
  return out;
}

function latest(page) {
  var n = parseInt(page, 10);
  if (isNaN(n) || n < 1) n = 1;
  var body = http.get(BASE_URL + "/view-all/latest-updates.data?_routes=pages/ViewAllPage&page=" + n + "&adult=0");
  var routes = mdDecodeRoute(body, "pages/ViewAllPage");
  if (!routes) return [];
  var data = ((routes.data || {}).data) || {};
  var list = data.manga_list || [];
  if (list.length === 0) list = data.results || [];
  return mdMapList(list);
}

function search(query, page) {
  var n = parseInt(page, 10);
  if (isNaN(n) || n < 1) n = 1;
  var body = http.get(BASE_URL + "/search.data?_routes=pages/SearchPage&search=" + utils.encode(query || "") + "&page=" + n + "&adult=0");
  var routes = mdDecodeRoute(body, "pages/SearchPage");
  if (!routes) return [];
  // Schema drift: newer deployments nest results under data.payload
  // (with pagination/facets); older ones use data.data. Read both.
  var data = ((routes.data || {}).data) || {};
  var list = data.manga_list || [];
  if (list.length === 0) list = data.results || [];
  if (list.length === 0) {
    var payload = ((routes.data || {}).payload) || {};
    list = payload.manga_list || [];
    if (list.length === 0) list = payload.results || [];
  }
  return mdMapList(list);
}

function info(slug) {
  slug = slug || "";
  var out = {
    title: "", img: "", desc: "", slug: slug, source: SOURCE_ID,
    alternativeTitle: "", year: "", status: "", type: "",
    url: BASE_URL + "/manga/" + slug, rating: "", artists: [], country: "",
    tags: [], chapters: [], totalChapters: 0, totalPages: 1, currentPage: 1
  };
  var body = http.get(BASE_URL + "/manga/" + slug + ".data?_routes=pages/MangaDetailPage");
  var routes = mdDecodeRoute(body, "pages/MangaDetailPage");
  if (!routes) return out;
  var manga = (((routes.data || {}).mangaData || {}).manga) || null;
  if (!manga) return out;
  out.title = manga.title || "";
  out.img = mdImage(mdBuildImg(manga.photo === undefined ? null : manga.photo));
  out.desc = manga.description || "";
  out.slug = String(manga.id);
  out.url = BASE_URL + "/manga/" + manga.id;
  var coo = manga.country_of_origin;
  if (coo === "JP") { out.type = "Manga"; out.country = "Japan"; }
  else if (coo === "KR") { out.type = "Manhwa"; out.country = "South Korea"; }
  else if (coo === "CN") { out.type = "Manhua"; out.country = "China"; }
  out.status = mdMapStatus(manga.status, manga.hiatus, manga.genres);
  if (typeof manga.rating === "number") out.rating = manga.rating.toFixed(1);
  if (Array.isArray(manga.altTitles) && manga.altTitles.length > 0) {
    out.alternativeTitle = manga.altTitles.join(", ");
  }
  (manga.genres || []).forEach(function (g) {
    var name = String(g).trim();
    if (name !== "") out.tags.push({ name: name, slug: name });
  });
  [manga.authors, manga.artists].forEach(function (field) {
    if (typeof field !== "string") return;
    var arr;
    try { arr = JSON.parse(field); } catch (e) { arr = null; }
    if (Array.isArray(arr)) {
      arr.forEach(function (a) {
        a = String(a).trim();
        if (a !== "") out.artists.push({ name: a, slug: a });
      });
    } else if (field.trim() !== "") {
      out.artists.push({ name: field.trim(), slug: field.trim() });
    }
  });
  var chapters = mdChapters(String(manga.id), manga.title || "");
  chapters.reverse();
  out.chapters = chapters;
  out.totalChapters = chapters.length;
  return out;
}

function mdMapStatus(status, hiatus, genres) {
  if ((genres || []).indexOf("One Shot") !== -1) return "Completed";
  if (hiatus === "Yes") return "On Hiatus";
  if (typeof status === "string") {
    switch (status.toLowerCase()) {
      case "ongoing": return "Ongoing";
      case "completed": return "Completed";
    }
  }
  return "Unknown";
}

function mdFormatApiNumber(f) {
  if (typeof f !== "number" || isNaN(f)) return "";
  var s = f.toFixed(1).replace(/0$/, "").replace(/\.$/, "");
  return s;
}

// The API sends `chapter_number` (number OR numeric string like "1.00"),
// never `number`. Normalize both to a clean display string.
function mdChapterNum(v) {
  if (typeof v === "number" && !isNaN(v)) return mdFormatApiNumber(v);
  var s = String(v === null || v === undefined ? "" : v).trim();
  if (/^[+-]?[\d.]+$/.test(s)) {
    var f = parseFloat(s);
    if (!isNaN(f)) return mdFormatApiNumber(f);
  }
  return s;
}

// Split into [ch, title] with no chapter number left in the title.
// The title marker's number is stripped generically: chapter_title often
// carries a ".0" suffix ("Chapter 39.0") while chapter_number is the int 39.
function mdSplitChapter(num, title, vol) {
  var n = (num || "").trim();
  var t = (title || "").trim();
  t = t.replace(/^(?:chapter|ch|episode|ep)\.?[\s_]*[\d.]+[a-z]?\b[\s_]*[-–—:.]*[\s_]*/i, "").trim().replace(/^[-–—:. ]+/, "").trim();
  if (t === n) t = "";
  var v = (vol === null || vol === undefined) ? "" : String(vol).trim();
  if (v !== "" && /^[+-]?[\d.]+$/.test(v)) {
    var vf = parseFloat(v);
    v = isNaN(vf) ? "" : mdFormatApiNumber(vf);
  }
  if (v !== "" && v !== "0") {
    t = t !== "" ? "Vol. " + v + " " + t : "Vol. " + v;
  }
  return [n, t];
}

// "2026-12-04 22:45:34.739753+00" -> ISO so Date.parse handles it.
function mdNormalizeDate(s) {
  s = (s || "").trim();
  if (s === "") return "";
  var m = s.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)\s*(.*)$/);
  if (m) {
    var tz = (m[3] || "").trim();
    if (tz === "" || tz === "+00" || tz === "-00" || tz === "00:00") tz = "Z";
    else if (/^[+-]\d{2}$/.test(tz)) tz = tz + ":00";
    else if (/^[+-]\d{4}$/.test(tz)) tz = tz.substring(0, 3) + ":" + tz.substring(3);
    return m[1] + "T" + m[2] + tz;
  }
  return s;
}

function mdScanlator(ch) {
  var keys = ["scanlator_name", "scanlator", "group_name", "group"];
  for (var i = 0; i < keys.length; i++) {
    if (typeof ch[keys[i]] === "string" && ch[keys[i]].trim() !== "") return ch[keys[i]].trim();
  }
  if (ch.groups && ch.groups[0] && typeof ch.groups[0].name === "string") return ch.groups[0].name.trim();
  return "";
}

function mdChapters(mangaID, mangaTitle) {
  var key = "chapters:" + mangaID;
  var cached = cache.get(key);
  if (cached) return cached;
  // Go always sends Referer on this endpoint (unconditional OnRequest).
  var body = http.get(BASE_URL + "/api/manga/" + mangaID + "/chapters/list?lang=en", { headers: { Referer: BASE_URL + "/" } });
  if (!body) return [];
  var arr;
  try {
    arr = JSON.parse(body);
    if (!Array.isArray(arr)) return [];
  } catch (e) {
    return [];
  }
  var out = [];
  for (var i = 0; i < arr.length; i++) {
    var ch = arr[i] || {};
    var chID = ch.id + "|" + (ch.source || "") + "|" + (mangaTitle || "");
    var chNum = mdChapterNum(ch.chapter_number);
    var rawTitle = (typeof ch.chapter_title === "string") ? ch.chapter_title : ((typeof ch.title === "string") ? ch.title : "");
    var split = mdSplitChapter(chNum, rawTitle, ch.volume_number);
    var dateRaw = ch.date_added || ch.date || "";
    out.push({
      ch: split[0],
      title: split[1],
      by: mdScanlator(ch),
      createdAt: mbRelativeDate(mdNormalizeDate(typeof dateRaw === "string" ? dateRaw.trim() : "")),
      chId: chID,
      url: BASE_URL + "/chapter/" + ch.id
    });
  }
  if (out.length > 0) cache.set(key, out, 300);
  return out;
}

function read(chId, slug) {
  var parts = (chId || "").split("|");
  var chapterID = parts[0];
  var source = parts.length > 1 ? parts[1] : "user";
  var mangaTitle = parts.length > 2 ? parts.slice(2).join("|") : "";
  var apiPath = (source === "user") ? "uploads" : "chapters";
  var data = {
    source: SOURCE_ID,
    title: mangaTitle,
    slug: slug || "",
    url: BASE_URL + "/chapter/" + chapterID,
    ch: "",
    prev: null,
    next: null,
    read: []
  };
  var body = http.get(BASE_URL + "/api/" + apiPath + "/" + chapterID + "/images");
  if (body) {
    try {
      var images = JSON.parse(body);
      if (images.manga && typeof images.manga.title === "string" && images.manga.title.trim() !== "") {
        data.title = images.manga.title.trim();
        if (!mangaTitle) mangaTitle = data.title;
      }
      // Parse the current chapter straight from the response so `ch` is
      // correct even if the chapters-list lookup below misses.
      var cur = images.chapter || {};
      var curSplit = mdSplitChapter(mdChapterNum(cur.chapter_number), (typeof cur.chapter_title === "string") ? cur.chapter_title : "", cur.volume_number);
      if (curSplit[0] !== "" || curSplit[1] !== "") data.ch = curSplit[0];
      var mangaID = String((images.manga && images.manga.id) || "");
      var chapters = mdChapters(mangaID, mangaTitle);
      var currentIndex = -1;
      for (var i = 0; i < chapters.length; i++) {
        if (chapters[i].chId === (chId || "")) {
          currentIndex = i;
          data.ch = chapters[i].ch;
          break;
        }
      }
      if (currentIndex >= 0) {
        var currentBy = chapters[currentIndex].by;
        var prev = null;
        for (var b = currentIndex - 1; b >= 0; b--) {
          if (chapters[b].by === currentBy) { prev = chapters[b]; break; }
        }
        if (prev === null && currentIndex > 0) prev = chapters[currentIndex - 1];
        data.prev = prev;
        var next = null;
        for (var f = currentIndex + 1; f < chapters.length; f++) {
          if (chapters[f].by === currentBy) { next = chapters[f]; break; }
        }
        if (next === null && currentIndex < chapters.length - 1) next = chapters[currentIndex + 1];
        data.next = next;
      }
      var list = (images.images) || [];
      for (var k = 0; k < list.length; k++) {
        var imgURL = (list[k].url || "").trim();
        if (imgURL === "") continue;
        if (imgURL.indexOf("/") === 0) imgURL = BASE_URL + imgURL;
        out_push(data, imgURL, k);
      }
    } catch (e) { /* fall through with whatever was collected */ }
  }
  return data;
}

function out_push(data, imgURL, k) {
  data.read.push({ img: mdImage(imgURL), readId: String(k + 1) });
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
