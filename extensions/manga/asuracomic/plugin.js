// AsuraComic plugin for Tori API (goja host).
// Ported from tori_api/controllers/manga/asuracomic.go
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, cf, utils, log.
// Cloudflare session (cookie + UA) is auto-injected by the host. Chapter
// lists come from the paged JSON API; reads prefer the no-auth chapter
// pages API, then the Astro-props HTML path, then the premium Bearer path.
// NOTE: script:containsData(pageToken) matches nothing in goquery, so the
// page token is always the "asura-reader-2026" default (same as Go).

var API_URL = BASE_URL.replace("asurascans.com", "api.asurascans.com") + "/api";

function asTrim(s) {
  return (s || "").replace(/^\/+|\/+$/g, "");
}

function asStripHtml(s) {
  return (s || "").replace(/<[^>]*>/g, " ").trim();
}

function asParseStatus(s) {
  switch ((s || "").toLowerCase().trim()) {
    case "ongoing": return "Ongoing";
    case "completed": return "Completed";
    case "hiatus": return "Hiatus";
    case "dropped":
    case "axed":
    case "cancelled": return "Cancelled";
    default:
      if (!s) return "";
      return s;
  }
}




function asUnwrapAstro(data) {
  if (Array.isArray(data)) {
    if (data.length === 2) {
      var f = data[0];
      if (typeof f === "number" || typeof f === "string" || typeof f === "boolean" || f === null || f === undefined) {
        return asUnwrapAstro(data[1]);
      }
    }
    return data.map(asUnwrapAstro);
  }
  if (data !== null && typeof data === "object") {
    var out = {};
    for (var k in data) out[k] = asUnwrapAstro(data[k]);
    return out;
  }
  return data;
}

function asExtractAstroProp(doc, key) {
  var sel = doc.find('[props*="' + key + '"]');
  if (sel.length() === 0) throw new Error("unable to find prop with " + key);
  var prop = sel.attr("props") || "";
  if (prop === "") throw new Error("empty props attribute for " + key);
  var data;
  try {
    data = JSON.parse(prop);
  } catch (e) {
    try {
      data = JSON.parse(utils.decode(prop));
    } catch (e2) {
      throw new Error("failed to parse props: " + e);
    }
  }
  return asUnwrapAstro(data);
}

function asRandomSlug(publicURL, slug) {
  if (publicURL) {
    var path = publicURL;
    var m = publicURL.match(/^https?:\/\/[^\/]+(\/[^?#]*)/);
    if (m) path = m[1];
    var parts = path.replace(/^\/+|\/+$/g, "").split("/");
    if (parts.length > 0 && parts[parts.length - 1] !== "") return parts[parts.length - 1];
    parts = publicURL.replace(/^\/+|\/+$/g, "").split("/");
    if (parts.length > 0) return parts[parts.length - 1];
  }
  return (slug || "").replace(/^\/+|\/+$/g, "");
}

function asImage(imgUrl) {
  var u = imgUrl || "";
  if (u.indexOf("//") === 0) u = "https:" + u;
  return proxy.image(u, BASE_URL + "/");
}

function asResolveCover(item) {
  if (item.coverUrl) return item.coverUrl;
  return item.cover || "";
}

function asMapLatest(item) {
  var rslug = asRandomSlug(item.public_url || item.publicUrl, item.slug);
  return {
    title: (item.title || "").trim(),
    img: asImage(asResolveCover(item)),
    slug: rslug,
    source: SOURCE_ID,
    url: BASE_URL + "/comics/" + rslug
  };
}

function asSearchFetch(url) {
  var body = http.get(url);
  if (!body) return [];
  var data;
  try { data = JSON.parse(body); } catch (e) { return []; }
  var out = [];
  ((data && data.data) || []).forEach(function (item) { out.push(asMapLatest(item)); });
  return out;
}

function latest(page) {
  var n = parseInt(page, 10);
  if (isNaN(n) || n < 1) n = 1;
  return asSearchFetch(API_URL + "/series?offset=" + ((n - 1) * 20) + "&limit=20&order=update");
}

function search(query, page) {
  var n = parseInt(page, 10);
  if (isNaN(n) || n < 1) n = 1;
  return asSearchFetch(API_URL + "/series?offset=" + ((n - 1) * 20) + "&limit=20&search=" + utils.encode(query || ""));
}

function info(slug, page, limit) {
  var p = parseInt(page, 10);
  if (!(p >= 1)) p = 1;
  var l = parseInt(limit, 10);
  if (!(l >= 1)) l = 100;
  if (l > 500) l = 500;
  slug = asTrim(slug || "");
  var ci = slug.indexOf("/chapter/");
  if (ci !== -1) slug = slug.substring(0, ci);
  var si = slug.indexOf("/");
  if (si !== -1) {
    slug = slug.substring(si + 1);
    var si2 = slug.lastIndexOf("/");
    if (si2 !== -1) slug = slug.substring(si2 + 1);
  }
  var out = {
    title: "", img: "", desc: "", slug: slug, source: SOURCE_ID,
    alternativeTitle: "", year: "", status: "", type: "",
    url: BASE_URL + "/comics/" + slug, rating: "", artists: [], country: "",
    tags: [], chapters: [], totalChapters: 0, totalPages: 1, currentPage: 1
  };
  var html = http.get(BASE_URL + "/comics/" + slug);
  if (html) {
    var $ = load(html);
    var doc = $(null);
    try {
      var root = asExtractAstroProp(doc, "title");
      if (root && typeof root === "object") {
        if (typeof root.title === "string") out.title = root.title.trim();
        var cover = root.coverUrl || root.cover || "";
        if (cover) out.img = asImage(cover);
        if (typeof root.type === "string" && root.type !== "") {
          out.type = root.type.charAt(0).toUpperCase() + root.type.slice(1).toLowerCase();
        }
        out.status = asParseStatus(root.status);
        var descParts = [];
        var meta = [];
        if (typeof root.popularityRank === "number" && root.popularityRank > 0) meta.push("Rank: #" + Math.floor(root.popularityRank));
        if (typeof root.rating === "number" && root.rating > 0) meta.push("Rating: " + root.rating.toFixed(2));
        if (typeof root.bookmarkCount === "number" && root.bookmarkCount > 0) {
          var bm = Math.floor(root.bookmarkCount);
          var formatted;
          if (bm >= 1000000) formatted = (bm / 1000000).toFixed(1) + "M";
          else if (bm >= 1000) formatted = (bm / 1000).toFixed(1) + "K";
          else formatted = String(bm);
          meta.push("Bookmarks: " + formatted);
        } else if (typeof root.bookmark_count === "number" && root.bookmark_count > 0) {
          meta.push("Bookmarks: " + Math.floor(root.bookmark_count));
        }
        if (meta.length > 0) descParts.push(meta.join(" • "));
        if (typeof root.description === "string" && root.description !== "") {
          var clean = asStripHtml(root.description);
          if (clean !== "") descParts.push(clean);
        }
        if (typeof root.alternativeTitles === "string" && root.alternativeTitles !== "") {
          var titles = root.alternativeTitles.indexOf("•") !== -1 ?
            root.alternativeTitles.split("•") : root.alternativeTitles.split(",");
          var cleanAlt = [];
          titles.forEach(function (t) {
            t = t.trim();
            if (t !== "") cleanAlt.push("- " + t);
          });
          if (cleanAlt.length > 0) {
            descParts.push("Alternative Titles:\n" + cleanAlt.join("\n"));
            out.alternativeTitle = cleanAlt.join(", ");
          }
        }
        out.desc = descParts.join("\n\n");
        var author = (typeof root.author === "string") ? root.author : "";
        var artist = (typeof root.artist === "string") ? root.artist : "";
        if (author !== "") out.artists.push({ name: author, slug: author.toLowerCase() });
        if (artist !== "" && artist !== author) out.artists.push({ name: artist, slug: artist.toLowerCase() });
        if (Array.isArray(root.genres)) {
          root.genres.forEach(function (g) {
            var name = ((g && g.name) || "").trim();
            var gslug = ((g && g.slug) || "").trim();
            if (gslug === "" && name !== "") gslug = name.toLowerCase();
            if (name !== "") out.tags.push({ name: name, slug: gslug });
          });
        }
      }
    } catch (e) { /* fall through to API fallback */ }
    try {
      var pub = asExtractAstroProp(doc, "publicUrl");
      if (pub && typeof pub === "object") {
        var seriesSlug = pub.seriesSlug || pub.series_slug || "";
        if (pub.publicUrl) out.slug = asRandomSlug(pub.publicUrl, out.slug);
        else if (seriesSlug) out.slug = asRandomSlug("", seriesSlug);
        out.url = BASE_URL + "/comics/" + out.slug;
      }
    } catch (e) { /* keep slug */ }
  }
  if (out.title === "") {
    var apiBody = http.get(API_URL + "/series/" + slug);
    if (apiBody) {
      var seriesData = null;
      try {
        var wrapper = JSON.parse(apiBody);
        if (wrapper && wrapper.data && wrapper.data.series) seriesData = wrapper.data.series;
        else {
          var direct = JSON.parse(apiBody);
          if (direct && direct.series && direct.series.title) seriesData = direct.series;
        }
      } catch (e) { /* keep empty */ }
      if (seriesData) {
        var rslug = asRandomSlug(seriesData.public_url || seriesData.publicUrl, seriesData.slug);
        out.title = seriesData.title;
        out.img = asImage(asResolveCover(seriesData));
        if ((seriesData.description || "").indexOf("<") !== -1) out.desc = asStripHtml(seriesData.description || "");
        else out.desc = seriesData.description || "";
        out.status = asParseStatus(seriesData.status);
        out.type = seriesData.type || "";
        out.url = BASE_URL + "/comics/" + rslug;
        out.slug = rslug;
        if (seriesData.author) out.artists.push({ name: seriesData.author, slug: String(seriesData.author).toLowerCase() });
        if (seriesData.artist && seriesData.artist !== seriesData.author) {
          out.artists.push({ name: seriesData.artist, slug: String(seriesData.artist).toLowerCase() });
        }
        (seriesData.genres || []).forEach(function (g) {
          var gs = (g.slug || "").trim();
          if (gs === "") gs = (g.name || "").trim().toLowerCase();
          out.tags.push({ name: (g.name || "").trim(), slug: gs });
        });
      }
    }
  }
  var all = asChaptersFull(out.slug);
  out.totalChapters = all.length;
  if (all.length === 0) return out;
  var totalPages = Math.ceil(all.length / l);
  if (p > totalPages) p = totalPages;
  out.chapters = all.slice((p - 1) * l, (p - 1) * l + l);
  out.totalPages = totalPages;
  out.currentPage = p;
  return out;
}


function asChaptersFull(randomSlug) {
  randomSlug = asTrim(randomSlug || "");
  if (randomSlug === "") return [];
  var key = "asuracomic:chapters:" + randomSlug;
  var cached = cache.get(key);
  if (cached) return cached;
  var chapters = [];
  for (var pg = 0; pg < 50; pg++) {
    var body = http.get(API_URL + "/series/" + randomSlug + "/chapters?offset=" + (pg * 100) + "&limit=100");
    if (!body) break;
    var result;
    try { result = JSON.parse(body); } catch (e) { break; }
    var items = (result && result.data) || [];
    if (!Array.isArray(items) || items.length === 0) break;
    for (var i = 0; i < items.length; i++) {
      var ch = items[i];
      if (ch.is_premium === true) continue;
      if (typeof ch.early_access_until === "string" && ch.early_access_until !== "") {
        var t = Date.parse(ch.early_access_until);
        if (!isNaN(t) && t > Date.now()) continue;
      }
      var chNum = asFormatApiNumber(ch.number);
      if (chNum === "") continue;
      var seriesSlug = (ch.series_slug || "").trim() || randomSlug;
      var createdAt = (ch.published_at || "").trim() || (ch.created_at || "").trim();
      var chID = seriesSlug + "/chapter/" + chNum;
      chapters.push({
        ch: chNum,
        title: "",
        createdAt: mbRelativeDate(createdAt),
        chId: chID,
        url: BASE_URL + "/comics/" + chID
      });
    }
    if (items.length < 100) break;
  }
  chapters.sort(function (a, b) {
    var fa = parseFloat(a.ch), fb = parseFloat(b.ch);
    var aNaN = isNaN(fa), bNaN = isNaN(fb);
    if (!aNaN && !bNaN) return fb - fa;
    if (a.ch < b.ch) return 1;
    if (a.ch > b.ch) return -1;
    return 0;
  });
  if (chapters.length > 0) cache.set(key, chapters, 300);
  return chapters;
}

function asFormatApiNumber(f) {
  if (typeof f !== "number" || isNaN(f)) return "";
  if (f === Math.floor(f)) return String(f);
  return String(f);
}

function asSlugToTitle(slug) {
  return (slug || "").split("-").map(function (w) {
    return w.length > 0 ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w;
  }).join(" ");
}

function asAccessToken() {
  var session = null;
  try { session = cf.session(); } catch (e) { session = null; }
  if (!session || !session.cookie) return "";
  var parts = String(session.cookie).split(";");
  for (var i = 0; i < parts.length; i++) {
    var part = parts[i].trim();
    if (part.indexOf("access_token=") === 0) return part.substring(13).trim();
  }
  return "";
}

function asPremiumPages(mangaSlug, number, pageToken, accessToken) {
  var body = http.get(API_URL + "/series/" + mangaSlug + "/chapters/" + number, {
    headers: {
      "Authorization": "Bearer " + accessToken,
      "X-Page-Token": pageToken,
      "X-Requested-With": "XMLHttpRequest"
    }
  });
  if (!body) return [];
  var out = [];
  try {
    var premium = JSON.parse(body);
    var pages = (premium && premium.data && premium.data.chapter && premium.data.chapter.pages) || [];
    for (var i = 0; i < pages.length; i++) {
      var u = (pages[i].url || "").trim();
      if (u !== "") out.push(asImage(u));
    }
  } catch (e) { /* fall through empty */ }
  return out;
}

function asParsePages(propData) {
  var pages = [];
  if (!propData || typeof propData !== "object" || Array.isArray(propData)) return pages;
  var rawList = propData.pages;
  if (!Array.isArray(rawList)) return pages;
  for (var i = 0; i < rawList.length; i++) {
    var p = rawList[i];
    if (!p || typeof p !== "object") continue;
    var pageURL = (typeof p.url === "string") ? p.url : "";
    if (pageURL === "") continue;
    if (pageURL.indexOf("//") === 0) pageURL = "https:" + pageURL;
    var proxied = asImage(pageURL);
    var rawTiles = p.tiles;
    if (Array.isArray(rawTiles) && rawTiles.length > 0) {
      var tiles = [];
      for (var t = 0; t < rawTiles.length; t++) {
        if (typeof rawTiles[t] === "number") tiles.push(Math.floor(rawTiles[t]));
      }
      if (tiles.length > 0) {
        var tileCols = 4, tileRows = 5;
        if (typeof p.tile_cols === "number" && p.tile_cols > 0) tileCols = Math.floor(p.tile_cols);
        if (typeof p.tileCols === "number" && p.tileCols > 0) tileCols = Math.floor(p.tileCols);
        if (typeof p.tile_rows === "number" && p.tile_rows > 0) tileRows = Math.floor(p.tile_rows);
        if (typeof p.tileRows === "number" && p.tileRows > 0) tileRows = Math.floor(p.tileRows);
        proxied += "#" + JSON.stringify({ tileCols: tileCols, tileRows: tileRows, tiles: tiles });
      }
    }
    pages.push(proxied);
  }
  return pages;
}

function asChapterPagesAPI(mangaSlug, number) {
  var out = [];
  if (!mangaSlug.trim() || !String(number).trim()) return out;
  var body = http.get(API_URL + "/series/" + mangaSlug + "/chapters/" + String(number).trim());
  if (!body) return out;
  var resp;
  try { resp = JSON.parse(body); } catch (e) { return out; }
  if (resp && resp.data && String(resp.data.access_gate || "").trim() !== "") return out;
  var list = (resp && resp.data && resp.data.chapter && resp.data.chapter.pages) || [];
  for (var i = 0; i < list.length; i++) {
    var u = (list[i].url || "").trim();
    if (u === "") continue;
    out.push(asImage(u));
  }
  return out;
}

function read(chId, slug) {
  var id = asTrim(chId || "");
  slug = asTrim(slug || "");
  var parts = id.split("/chapter/");
  var seriesSlug = slug;
  var number = "";
  if (parts.length === 2) {
    seriesSlug = asTrim(parts[0]);
    number = asTrim(parts[1]);
  } else if (id !== "") {
    seriesSlug = id;
  }
  var chapterURL = BASE_URL + "/comics/" + id;
  if (id === "") chapterURL = BASE_URL + "/comics/" + slug;
  var randomSlug = slug;
  if (randomSlug === "") randomSlug = seriesSlug;
  var out = {
    source: SOURCE_ID,
    url: chapterURL,
    ch: "",
    slug: randomSlug,
    title: "",
    prev: null,
    next: null,
    read: []
  };
  if (number !== "") {
    var apiPages = asChapterPagesAPI(seriesSlug, number);
    if (apiPages.length === 0 && randomSlug !== "" && randomSlug !== seriesSlug) {
      apiPages = asChapterPagesAPI(randomSlug, number);
    }
    for (var i = 0; i < apiPages.length; i++) {
      out.read.push({ img: apiPages[i], readId: String(i + 1) });
    }
  }
  if (out.read.length === 0) {
    var html = http.get(chapterURL);
    if (html) {
      var $ = load(html);
      var doc = $(null);
      try {
        var propData = asExtractAstroProp(doc, "pages");
        var pages = asParsePages(propData);
        for (var j = 0; j < pages.length; j++) {
          out.read.push({ img: pages[j], readId: String(j + 1) });
        }
      } catch (e) { /* no pages prop */ }
      if (out.read.length === 0) {
        var token = "asura-reader-2026";
        var accessToken = asAccessToken();
        if (accessToken !== "" && number !== "") {
          var premium = asPremiumPages(seriesSlug, number, token, accessToken);
          for (var k = 0; k < premium.length; k++) {
            out.read.push({ img: premium[k], readId: String(k + 1) });
          }
        }
      }
    }
  }
  var chapters = asChaptersFull(seriesSlug);
  if (chapters.length === 0 && seriesSlug !== randomSlug) chapters = asChaptersFull(randomSlug);
  var matched = false;
  for (var c = 0; c < chapters.length; c++) {
    if (chapters[c].chId === id || (number !== "" && chapters[c].ch === number)) {
      out.ch = chapters[c].ch;
      if (chapters[c].title) out.title = chapters[c].title;
      if (c + 1 < chapters.length) {
        var pv = chapters[c + 1];
        out.prev = { chId: pv.chId, url: pv.url, ch: pv.ch, title: pv.title };
      }
      if (c - 1 >= 0) {
        var nx = chapters[c - 1];
        out.next = { chId: nx.chId, url: nx.url, ch: nx.ch, title: nx.title };
      }
      matched = true;
      break;
    }
  }
  if (!matched && number !== "") out.ch = number;
  if (!out.title) out.title = asSlugToTitle(seriesSlug);
  return out;
}

function filterValues() {
  return [
    { name: "Search", key: "s", placeholder: "Search series...", type: "input" },
    {
      name: "Sort By", key: "sort", type: "select",
      values: [
        { name: "Latest Update", slug: "latest" },
        { name: "Popular", slug: "popular" },
        { name: "Rating", slug: "rating" },
        { name: "A-Z", slug: "title" },
        { name: "Newest", slug: "update" }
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
      name: "Status", key: "status", type: "select",
      values: [
        { name: "All", slug: "0" },
        { name: "Ongoing", slug: "ongoing" },
        { name: "Completed", slug: "completed" },
        { name: "Hiatus", slug: "hiatus" },
        { name: "Dropped", slug: "dropped" },
        { name: "Axed", slug: "axed" }
      ]
    },
    {
      name: "Type", key: "type", type: "select",
      values: [
        { name: "All", slug: "0" },
        { name: "Manhwa", slug: "manhwa" },
        { name: "Manhua", slug: "manhua" },
        { name: "Manga", slug: "manga" }
      ]
    },
    { name: "Genres (comma-separated slugs)", key: "genres", placeholder: "e.g. action,fantasy", type: "input" },
    { name: "Author", key: "author", placeholder: "Author name...", type: "input" },
    { name: "Artist", key: "artist", placeholder: "Artist name...", type: "input" },
    { name: "Min Chapters", key: "min_chapters", placeholder: "e.g. 10", type: "input" }
  ];
}

function filter(query, page, params) {
  var n = parseInt(page, 10);
  if (isNaN(n) || n < 1) n = 1;
  params = params || {};
  var parts = ["offset=" + ((n - 1) * 20), "limit=20"];
  var s = (query || "").trim();
  if (s === "") {
    if (params.s !== undefined && params.s !== null) s = String(params.s).trim();
  }
  if (s !== "") parts.push("search=" + utils.encode(s));
  var sort = strParam(params.sort);
  if (sort !== "" && sort !== "0") parts.push("sort=" + utils.encode(sort));
  var order = strParam(params.order);
  if (order !== "" && order !== "0") parts.push("order=" + utils.encode(order));
  var status = strParam(params.status);
  if (status !== "" && status !== "0") parts.push("status=" + utils.encode(status));
  var typ = strParam(params.type);
  if (typ !== "" && typ !== "0") parts.push("type=" + utils.encode(typ));
  var genres = strParam(params.genres).trim();
  if (genres !== "") parts.push("genres=" + utils.encode(genres));
  var author = strParam(params.author).trim();
  if (author !== "") parts.push("author=" + utils.encode(author));
  var artist = strParam(params.artist).trim();
  if (artist !== "") parts.push("artist=" + utils.encode(artist));
  var minCh = strParam(params.min_chapters).trim();
  if (minCh !== "") parts.push("min_chapters=" + utils.encode(minCh));
  return asSearchFetch(API_URL + "/series?" + parts.join("&"));
}

function strParam(v) {
  if (v === undefined || v === null) return "";
  return String(v);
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
