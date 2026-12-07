// ManhwaH plugin for Tori API (goja host).
// Ported from keiyoushi/extensions-source src/en/manhwah (ManhwaH.kt, Dto.kt, Filters.kt).
// Host globals: BASE_URL, SOURCE_ID, http, proxy, cache, utils, log.
//
// Notes: pure JSON API (no HTML scraping). Slugs are upstream comic ids,
// chIds are upstream chapter ids. Mirrors the site default for raw chapters
// (raws shown only when a title has no translated chapters). Reader images
// use image_url primary with backup_url fallback (the Kotlin interceptor
// retries on the backup host on failure — no JS equivalent, so we pick the
// first non-empty URL). Cloudflare managed challenge sits in front of the
// API — no custom headers/cookies here, the host session auto-inject applies.

var MH_LIMIT = 24;

var MH_SORTS = ["popular", "latest", "new", "rating", "az"];

function mhHeaders() {
  return {
    headers: {
      "X-Requested-With": "XMLHttpRequest",
      "Accept": "application/json",
      "Referer": BASE_URL + "/"
    }
  };
}

function mhFetchJson(url) {
  var body = "";
  try {
    body = http.get(url, mhHeaders());
  } catch (e) {
    body = "";
  }
  if (!body) return null;
  try {
    return JSON.parse(body);
  } catch (e) {
    return null;
  }
}

function mhImg(raw) {
  if (!raw) return "";
  return proxy.image(raw, BASE_URL + "/");
}

function mhGenreOf(type, genres) {
  var parts = [];
  if (type) parts.push(type);
  (genres || []).forEach(function (g) {
    if (g && g.name) parts.push(g.name);
  });
  var seen = {};
  var uniq = [];
  parts.forEach(function (p) {
    if (!seen[p]) { seen[p] = true; uniq.push(p); }
  });
  return uniq.join(", ");
}

function mhStatus(raw) {
  var s = String(raw || "").toLowerCase();
  if (s === "ongoing" || s === "on-going") return "Ongoing";
  if (s === "completed") return "Completed";
  if (s === "hiatus") return "Hiatus";
  if (s === "cancelled") return "Cancelled";
  return raw || "";
}

function mhChapterNum(n) {
  if (n === undefined || n === null) return "";
  var s = String(n);
  if (s.slice(-2) === ".0") return s.slice(0, -2);
  return s;
}

function mhHumanize(slug) {
  var s = String(slug || "").split("/").pop().split("?")[0];
  s = s.replace(/[-_]+/g, " ").trim();
  if (!s) return "";
  return s.replace(/\b\w/g, function (c) { return c.toUpperCase(); });
}

// Mirrors utils.FormatRelativeDate (Go) used by other JSON plugins.
function mhRelativeDate(dateStr) {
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

function mhMapComic(item) {
  var id = (item && item.id) || "";
  return {
    title: (item && item.title) || "",
    img: mhImg(item && item.cover_image),
    slug: id,
    source: SOURCE_ID,
    url: BASE_URL + "/title-detail/" + id
  };
}

function mhSearchComics(page, sort, query, genres) {
  var n = parseInt(page, 10);
  if (isNaN(n) || n < 1) n = 1;
  var parts = ["page=" + n, "limit=" + MH_LIMIT];
  var s = String(sort || "popular");
  if (MH_SORTS.indexOf(s) < 0) s = "popular";
  parts.push("sort=" + s);
  var q = String(query || "").trim();
  if (q !== "") parts.push("search=" + utils.encode(q));
  if (genres && genres.length > 0) parts.push("genres=" + utils.encode(genres.join(",")));
  var data = mhFetchJson(BASE_URL + "/api/comics?" + parts.join("&"));
  if (!data || !data.data) return [];
  var out = [];
  (data.data || []).forEach(function (item) {
    if (item && item.id) out.push(mhMapComic(item));
  });
  return out;
}

function mhAsArray(v) {
  if (v === undefined || v === null) return [];
  if (Array.isArray(v)) return v.map(String);
  return [String(v)];
}

function mhGenres() {
  var cached = null;
  try { cached = cache.get("genres"); } catch (e) { cached = null; }
  if (cached && Array.isArray(cached) && cached.length > 0) return cached;
  var data = mhFetchJson(BASE_URL + "/api/genres");
  var list = (data && data.data) || [];
  var out = [];
  list.forEach(function (g) {
    if (g && g.id && g.name) out.push({ id: String(g.id), name: String(g.name) });
  });
  if (out.length > 0) {
    try { cache.set("genres", out, 86400); } catch (e) {}
  }
  return out;
}

function latest(page) {
  return mhSearchComics(page, "latest", "", []);
}

function search(query, page) {
  return mhSearchComics(page, "popular", query, []);
}

function filterValues() {
  var values = [{ name: "Most Popular", slug: "popular" },
    { name: "Latest Updates", slug: "latest" },
    { name: "Recently Added", slug: "new" },
    { name: "Highest Rating", slug: "rating" },
    { name: "A - Z (Alphabetical)", slug: "az" }];
  var out = [{
    name: "Sort", key: "sort", placeholder: "Select sort order", type: "select",
    values: values
  }];
  var genres = [];
  try { genres = mhGenres(); } catch (e) { genres = []; }
  if (genres.length > 0) {
    var gvals = [];
    genres.forEach(function (g) { gvals.push({ name: g.name, slug: g.id }); });
    out.push({ name: "Genres", key: "genres", type: "multi-select-checkbox", values: gvals });
  }
  return out;
}

function filter(query, page, params) {
  params = params || {};
  var sort = String(params.sort === undefined || params.sort === null ? "popular" : params.sort);
  if (MH_SORTS.indexOf(sort) < 0) sort = "popular";
  var genres = [];
  mhAsArray(params.genres).forEach(function (g) {
    g = String(g).trim();
    if (g !== "") genres.push(g);
  });
  return mhSearchComics(page, sort, query, genres);
}

function mhChapters(slug) {
  var key = "chapters:" + slug;
  var cached = null;
  try { cached = cache.get(key); } catch (e) { cached = null; }
  if (cached && Array.isArray(cached) && cached.length > 0) return cached;
  var data = mhFetchJson(BASE_URL + "/api/comics/" + utils.encode(slug));
  var detail = (data && data.data) || null;
  if (!detail) return [];
  var list = mhBuildChapters(detail);
  if (list.length > 0) {
    try { cache.set(key, list, 300); } catch (e) {}
  }
  return list;
}

function mhBuildChapters(detail) {
  var translated = detail.chapters || [];
  var raws = detail.raw_chapters || [];
  // Site default: raw chapters only for titles without translated chapters.
  var useRaws = translated.length === 0;
  var out = [];
  translated.forEach(function (c) {
    if (!c || !c.id) return;
    var num = mhChapterNum(c.chapter_number);
    out.push({
      ch: num, title: "", by: "", createdAt: mhRelativeDate(c.created_at || ""),
      chId: String(c.id), url: BASE_URL + "/chapter-detail/" + c.id,
      _num: (c.chapter_number === undefined || c.chapter_number === null) ? -1 : Number(c.chapter_number)
    });
  });
  if (useRaws) {
    raws.forEach(function (c) {
      if (!c || !c.id) return;
      var num = mhChapterNum(c.chapter_number);
      out.push({
        ch: num, title: "", by: "Raw", createdAt: mhRelativeDate(c.created_at || ""),
        chId: String(c.id), url: BASE_URL + "/chapter-detail/" + c.id,
        _num: (c.chapter_number === undefined || c.chapter_number === null) ? -1 : Number(c.chapter_number)
      });
    });
  }
  out.sort(function (a, b) {
    var fa = a._num, fb = b._num;
    if (!isNaN(fa) && !isNaN(fb) && fa !== fb) return fb - fa;
    if (a.ch < b.ch) return 1;
    if (a.ch > b.ch) return -1;
    return 0;
  });
  return out.map(function (c) {
    return { ch: c.ch, title: c.title, by: c.by, createdAt: c.createdAt, chId: c.chId, url: c.url };
  });
}

function info(slug) {
  slug = String(slug || "");
  var data = {
    title: "", img: "", desc: "", slug: slug, source: SOURCE_ID,
    alternativeTitle: "", year: "", status: "", type: "", url: BASE_URL + "/title-detail/" + slug,
    rating: "", artists: [], country: "", tags: [], chapters: [],
    totalChapters: 0, totalPages: 0, currentPage: 0
  };
  if (slug === "") return data;
  var res = mhFetchJson(BASE_URL + "/api/comics/" + utils.encode(slug));
  var d = (res && res.data) || null;
  if (!d) return data;
  data.title = d.title || mhHumanize(slug);
  data.img = mhImg(d.cover_image || "");
  data.desc = d.synopsis || "";
  var alts = String(d.alternative_titles || "").split(" | ").map(function (s) { return s.trim(); })
    .filter(function (s) { return s !== "" && s.toLowerCase() !== String(data.title).toLowerCase(); });
  var seenAlt = {};
  alts = alts.filter(function (s) {
    var k = s.toLowerCase();
    if (seenAlt[k]) return false;
    seenAlt[k] = true;
    return true;
  });
  data.alternativeTitle = alts.join(", ");
  data.year = d.release_year ? String(d.release_year) : "";
  data.status = mhStatus(d.status);
  data.type = d.type || "";
  if (d.rating !== undefined && d.rating !== null && (d.rating_count || 0) > 0) {
    data.rating = String(d.rating);
  }
  [d.author, d.artist].forEach(function (name) {
    if (name && name !== "Updating") data.artists.push({ name: String(name), slug: String(name) });
  });
  (d.genres || []).forEach(function (g) {
    if (g && g.name) data.tags.push({ name: String(g.name), slug: String(g.name) });
  });
  var chapters = mhBuildChapters(d);
  data.chapters = chapters;
  data.totalChapters = chapters.length;
  try { cache.set("chapters:" + slug, chapters, 300); } catch (e) {}
  return data;
}

function read(chId, slug) {
  var cid = String(chId === undefined || chId === null ? "" : chId);
  slug = String(slug || "");
  var out = {
    source: SOURCE_ID,
    url: BASE_URL + "/chapter-detail/" + cid,
    ch: "", slug: slug, title: "", prev: null, next: null, read: []
  };
  var detail = mhFetchJson(BASE_URL + "/api/chapters/" + utils.encode(cid));
  var rd = (detail && detail.data) || null;
  var comicId = (rd && rd.comic_id) || slug;
  out.slug = String(comicId || slug);
  out.title = (rd && rd.comic_title) || mhHumanize(out.slug) || ("Chapter " + cid);
  if (cid === "") return out;
  if (!rd) return out;
  var pages = (rd.pages || []).slice();
  pages.sort(function (a, b) {
    return Number(a.page_order || 0) - Number(b.page_order || 0);
  });
  pages.forEach(function (p, i) {
    var raw = (p && p.image_url) || (p && p.backup_url) || "";
    if (!raw) return;
    out.read.push({ img: mhImg(raw), readId: String(i) });
  });
  // Prev/next from the full descending chapter list.
  var chapters = [];
  try { chapters = mhChapters(out.slug); } catch (e) { chapters = []; }
  for (var i = 0; i < chapters.length; i++) {
    if (chapters[i].chId === cid) {
      out.ch = chapters[i].ch;
      if (out.title === "") out.title = chapters[i].title || out.title;
      if (i > 0) out.next = chapters[i - 1];
      if (i < chapters.length - 1) out.prev = chapters[i + 1];
      break;
    }
  }
  return out;
}
