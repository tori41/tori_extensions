// MangaHub plugin for Tori API (goja host).
// Ported from tori_api/controllers/manga/mangahub.go
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
// The mhub_access API key lifecycle (no-redirect cookie harvest + refresh)
// is implemented here on top of the generic http.fetch bridge; Cloudflare
// session injection comes from the host automatically. Chapter pages may be
// enc:v1 AES-GCM payloads, decrypted via utils.aesGcmOpen (keys fetched
// from /api/chapter-crypto, same as Go).

var API_ERR_RE = /rate\s*limit|api\s*key(?:\s*invalid)?|encryption(?:\s*error)?/i;

function mhHeaders(key) {
  return {
    headers: {
      "Content-Type": "application/json",
      "Accept": "application/json",
      "x-mhub-access": key,
      "Origin": BASE_URL,
      "Cookie": "mhub_access=" + key,
      "Referer": BASE_URL + "/"
    }
  };
}

function mhRandomKey() {
  var s = "";
  for (var i = 0; i < 32; i++) s += "0123456789abcdef"[Math.floor(Math.random() * 16)];
  return s;
}

function mhRefreshKey(refreshURL, oldKey) {
  if (!refreshURL) refreshURL = BASE_URL + "/chapter/martial-peak/chapter-" + (1000 + (Date.now() % 2000));
  var referer = BASE_URL + "/";
  var parts = refreshURL.replace(/^\/+|\/+$/g, "").split("/");
  if (parts.length >= 2) {
    referer = BASE_URL + "/manga/" + parts[parts.length - 2];
    if (refreshURL.indexOf(BASE_URL + "/manga/") === 0) referer = refreshURL;
  }
  for (var i = 0; i < 2; i++) {
    var u = refreshURL + (i === 1 ? "?reloadKey=1" : "");
    var r = http.fetch(u, { headers: { "Referer": referer }, redirect: "manual" });
    var cookies = (r.headers && r.headers["set-cookie"]) || "";
    var m = cookies.match(/mhub_access=([^;]+)/);
    if (m && m[1] !== "" && m[1] !== oldKey) return m[1];
  }
  return "";
}

function mhGetKey() {
  var cached = cache.get("access-key");
  if (cached) return cached;
  var key = mhRefreshKey("", "");
  if (!key) key = mhRandomKey();
  cache.set("access-key", key, 86400);
  return key;
}

function mhInvalidateKey() {
  cache.delete("access-key");
}

function mhGraphQL(query, refreshURL) {
  var payload = JSON.stringify({ query: query });
  for (var attempt = 0; attempt < 3; attempt++) {
    var key = mhGetKey();
    var body = http.post(BASE_URL + "/graphql", payload, mhHeaders(key));
    if (!body) {
      if (attempt < 2) {
        mhInvalidateKey();
        var nk = mhRefreshKey(refreshURL, key);
        cache.set("access-key", nk || mhRandomKey(), 86400);
        continue;
      }
      throw new Error("request failed after retry");
    }
    var parsed;
    try { parsed = JSON.parse(body); } catch (e) { throw new Error("bad graphql response"); }
    var errs = (parsed && parsed.errors) || [];
    if (errs.length > 0) {
      var msg = (errs[0] && errs[0].message) || "";
      if (attempt < 2 && API_ERR_RE.test(msg)) {
        mhInvalidateKey();
        var nk2 = mhRefreshKey(refreshURL, key);
        cache.set("access-key", nk2 || mhRandomKey(), 86400);
        continue;
      }
      throw new Error("api error: " + msg);
    }
    return body;
  }
  throw new Error("request failed after retry");
}

function mhEscape(s) {
  return JSON.stringify((s || "").trim()).slice(1, -1);
}

function mhSearchQuery(query, genre, order, hideNsfw, hideYaoi, page) {
  return '{search(x: m01, q: "' + mhEscape(query) + '", genre: "' + genre + '", mod: ' + order +
    ', hideNSFW: ' + !!hideNsfw + ', hideYaoi: ' + !!hideYaoi + ', offset: ' + ((page - 1) * 30) + '){rows{title, slug, image}}}';
}

function mhImage(img) {
  var u = (img || "").trim();
  if (u !== "" && u.indexOf("http") !== 0) u = "https://thumb.mghcdn.com/" + u.replace(/^\/+/, "");
  return proxy.image(u, BASE_URL + "/");
}

function mhSearchFetch(query) {
  var body = mhGraphQL(query, "");
  var data = JSON.parse(body);
  var rows = (data && data.data && data.data.search && data.data.search.rows) || [];
  var out = [];
  var seen = {};
  for (var i = 0; i < rows.length; i++) {
    if (seen[rows[i].slug]) continue;
    seen[rows[i].slug] = true;
    out.push({
      title: (rows[i].title || "").trim(),
      img: mhImage(rows[i].image),
      slug: rows[i].slug,
      source: SOURCE_ID,
      url: BASE_URL + "/manga/" + (rows[i].slug || "")
    });
  }
  return out;
}

function latest(page) {
  var n = parseInt(page, 10);
  if (isNaN(n) || n < 1) n = 1;
  return mhSearchFetch(mhSearchQuery("", "all", "LATEST", false, false, n));
}

function search(query, page) {
  var n = parseInt(page, 10);
  if (isNaN(n) || n < 1) n = 1;
  return mhSearchFetch(mhSearchQuery(query || "", "all", "POPULAR", false, false, n));
}

function mhParseStatus(s) {
  switch ((s || "").toLowerCase().trim()) {
    case "ongoing": return "Ongoing";
    case "completed": return "Completed";
    case "hiatus": return "Hiatus";
    case "cancelled": return "Cancelled";
    case "": return "";
    default: return s;
  }
}

function mhFormatChapter(n) {
  if (typeof n !== "number" || isNaN(n)) return "";
  if (n === Math.floor(n)) return String(n);
  return String(n);
}

function mhCleanTitle(raw, number) {
  var t = (raw || "").replace(/\s+/g, " ").trim();
  if (t === "") return "";
  if (t.indexOf(number) !== -1) {
    var lower = t.toLowerCase();
    var prefixes = ["chapter " + String(number).toLowerCase(), "ch " + String(number).toLowerCase()];
    for (var i = 0; i < prefixes.length; i++) {
      if (lower.indexOf(prefixes[i]) === 0) {
        t = t.substring(prefixes[i].length).trim().replace(/^[-–—:. ]+/, "").trim();
        break;
      }
    }
    return t;
  }
  return t;
}

function info(slug, page, limit) {
  var p = parseInt(page, 10);
  if (!(p >= 1)) p = 1;
  var l = parseInt(limit, 10);
  if (!(l >= 1)) l = 100;
  if (l > 500) l = 500;
  slug = (slug || "").replace(/^\/+|\/+$/g, "");
  var out = {
    title: "", img: "", desc: "", slug: slug, source: SOURCE_ID,
    alternativeTitle: "", year: "", status: "", type: "",
    url: BASE_URL + "/manga/" + slug, rating: "", artists: [], country: "",
    tags: [], chapters: [], totalChapters: 0, totalPages: 1, currentPage: 1
  };
  if (slug === "") return out;
  var body = mhGraphQL('{manga(x: m01, slug: "' + slug + '"){title, slug, status, image, author, artist, genres, description, alternativeTitle, chapters{number, title, date}}}', out.url);
  var data = JSON.parse(body);
  var m = (data && data.data && data.data.manga) || {};
  if (m.title !== undefined && m.title !== null) out.title = String(m.title).trim();
  if (m.slug !== undefined && m.slug !== null && String(m.slug).trim() !== "") {
    out.slug = String(m.slug).trim();
    out.url = BASE_URL + "/manga/" + out.slug;
  }
  if (m.image !== undefined && m.image !== null) {
    var img = String(m.image).trim();
    if (img !== "" && img.indexOf("http") !== 0) img = "https://thumb.mghcdn.com/" + img.replace(/^\/+/, "");
    out.img = proxy.image(img, BASE_URL + "/");
  }
  if (m.description !== undefined && m.description !== null) out.desc = String(m.description).trim();
  if (m.alternativeTitle !== undefined && m.alternativeTitle !== null) {
    var altTitles = [];
    String(m.alternativeTitle).split(";").forEach(function (a) {
      a = a.trim();
      if (a !== "") altTitles.push("- " + a);
    });
    if (altTitles.length > 0) {
      if (out.desc !== "") out.desc += "\n\n";
      out.desc += "Alternative Names:\n" + altTitles.join("\n");
      out.alternativeTitle = altTitles.join(", ");
    }
  }
  if (m.status !== undefined && m.status !== null) out.status = mhParseStatus(m.status);
  if (m.author !== undefined && m.author !== null) {
    var an = String(m.author).trim();
    if (an !== "") out.artists.push({ name: an, slug: an.toLowerCase() });
  }
  if (m.artist !== undefined && m.artist !== null) {
    var an2 = String(m.artist).trim();
    if (an2 !== "" && (m.author === undefined || m.author === null || an2 !== String(m.author).trim())) {
      out.artists.push({ name: an2, slug: an2.toLowerCase() });
    }
  }
  if (m.genres !== undefined && m.genres !== null) {
    String(m.genres).split(",").forEach(function (g) {
      g = g.trim();
      if (g !== "") out.tags.push({ name: g, slug: g.toLowerCase() });
    });
  }
  var all = [];
  (m.chapters || []).forEach(function (ch) {
    var chStr = mhFormatChapter(ch.number);
    all.push({
      ch: chStr,
      title: mhCleanTitle(ch.title, chStr),
      by: "",
      createdAt: mbRelativeDate((ch.date || "").trim()),
      chId: chStr,
      url: BASE_URL + "/chapter/" + out.slug + "/chapter-" + chStr
    });
  });
  all.sort(function (a, b) {
    var fa = parseFloat(a.ch), fb = parseFloat(b.ch);
    var aNaN = isNaN(fa), bNaN = isNaN(fb);
    if (!aNaN && !bNaN) return fb - fa;
    if (a.ch < b.ch) return 1;
    if (a.ch > b.ch) return -1;
    return 0;
  });
  out.totalChapters = all.length;
  if (all.length === 0) return out;
  var totalPages = Math.ceil(all.length / l);
  if (p > totalPages) p = totalPages;
  out.chapters = all.slice((p - 1) * l, (p - 1) * l + l);
  out.totalPages = totalPages;
  out.currentPage = p;
  return out;
}

function filterValues() {
  return [
    { name: "Search", key: "s", placeholder: "Search titles...", type: "input" },
    {
      name: "Order", key: "mod", type: "select",
      values: [
        { name: "Popular", slug: "POPULAR" },
        { name: "Latest Updates", slug: "LATEST" },
        { name: "A-Z", slug: "ALPHABET" },
        { name: "New", slug: "NEW" },
        { name: "Completed", slug: "COMPLETED" }
      ]
    },
    { name: "Genre", key: "genre", placeholder: "Genre slug (e.g. action), all for everything", type: "input" },
    {
      name: "Hide NSFW", key: "hideNSFW", type: "select",
      values: [{ name: "Show all", slug: "0" }, { name: "Hide NSFW", slug: "1" }]
    },
    {
      name: "Hide Yaoi", key: "hideYaoi", type: "select",
      values: [{ name: "Show all", slug: "0" }, { name: "Hide Yaoi", slug: "1" }]
    }
  ];
}

function filter(query, page, params) {
  var n = parseInt(page, 10);
  if (isNaN(n) || n < 1) n = 1;
  params = params || {};
  var order = params.mod;
  if (["POPULAR", "LATEST", "ALPHABET", "NEW", "COMPLETED"].indexOf(order) === -1) order = "POPULAR";
  var genre = (params.genre !== undefined && params.genre !== null) ? String(params.genre).trim() : "";
  if (genre === "" || genre === "0") genre = "all";
  return mhSearchFetch(mhSearchQuery(query || "", genre, order, params.hideNSFW === "1", params.hideYaoi === "1", n));
}

function mhSlugToTitle(slug) {
  return (slug || "").split("-").map(function (w) {
    return w.length > 0 ? w[0].toUpperCase() + w.slice(1) : w;
  }).join(" ");
}

function mhParsePagePaths(pagesString) {
  var s = (pagesString || "").trim();
  if (s === "") return null;
  var generic;
  try { generic = JSON.parse(s); } catch (e) { return null; }
  if (generic !== null && typeof generic === "object" && !Array.isArray(generic)) {
    if (Array.isArray(generic.i)) {
      var prefix = generic.p || "";
      if (typeof prefix !== "string") prefix = "";
      var paths = [];
      for (var i = 0; i < generic.i.length; i++) {
        if (typeof generic.i[i] === "string") paths.push(prefix + generic.i[i]);
      }
      return paths;
    }
    var out = [];
    for (var k in generic) {
      if (typeof generic[k] === "string") out.push(generic[k]);
    }
    return out;
  }
  if (Array.isArray(generic)) {
    var arr = [];
    for (var j = 0; j < generic.length; j++) {
      if (typeof generic[j] === "string") arr.push(generic[j]);
    }
    return arr;
  }
  return null;
}

function mhDecryptPages(pages) {
  var parts = (pages || "").split(":");
  if (parts.length < 6) throw new Error("invalid encrypted pages format");
  var keyId = parts[2], ivB64 = parts[3], tagB64 = parts[4];
  var ctB64 = parts.slice(5).join(":");
  var cryptoBody = http.get(BASE_URL + "/api/chapter-crypto", {
    headers: { "Accept": "application/json", "Origin": BASE_URL, "Referer": BASE_URL + "/" }
  });
  if (!cryptoBody) throw new Error("chapter-crypto unreachable");
  var cryptoParams = JSON.parse(cryptoBody);
  var keyB64 = "";
  if (cryptoParams.keys) keyB64 = cryptoParams.keys[keyId] || "";
  if (keyB64 === "" && (!cryptoParams.keyId || cryptoParams.keyId === keyId)) keyB64 = cryptoParams.key || "";
  if (keyB64 === "") throw new Error("key not found for keyId: " + keyId);
  var plain = utils.aesGcmOpen({ key: keyB64, iv: ivB64, ct: ctB64, tag: tagB64 });
  if (!plain) throw new Error("decrypt failed");
  return plain;
}

function read(chId, slug) {
  slug = (slug || "").replace(/^\/+|\/+$/g, "");
  var id = (chId || "").trim();
  var num = parseFloat(id);
  if (isNaN(num)) throw new Error("invalid chapter id");
  var numberArg = mhFormatChapter(num);
  var chapterURL = BASE_URL + "/chapter/" + slug + "/chapter-" + id;
  var out = {
    source: SOURCE_ID,
    url: chapterURL,
    ch: "",
    slug: slug,
    title: mhSlugToTitle(slug),
    prev: null,
    next: null,
    read: []
  };
  var body = mhGraphQL('{chapter(x: m01, slug: "' + slug + '", number: ' + numberArg + '){pages, mangaID, number}}', chapterURL);
  var data = JSON.parse(body);
  var ch = (data && data.data && data.data.chapter) || {};
  var chStr = mhFormatChapter(ch.number);
  out.ch = chStr;
  var pagesString = ch.pages || "";
  if (pagesString.indexOf("enc:v1") === 0) pagesString = mhDecryptPages(pagesString);
  var paths = mhParsePagePaths(pagesString) || [];
  for (var i = 0; i < paths.length; i++) {
    var u = (paths[i] || "").trim();
    if (u === "") continue;
    if (u.indexOf("http://") !== 0 && u.indexOf("https://") !== 0) {
      u = "https://imgx.mghcdn.com/" + u.replace(/^\/+/, "");
    }
    out.read.push({ img: proxy.image(u, BASE_URL + "/"), readId: String(i + 1) });
  }
  var cacheKey = "mangahub:chapters:" + slug;
  var chaptersData = cache.get(cacheKey);
  if (!chaptersData) {
    var mbody = mhGraphQL('{manga(x: m01, slug: "' + slug + '"){slug, chapters{number, title, date}}}', chapterURL);
    var mdata = JSON.parse(mbody);
    var mchs = (mdata && mdata.data && mdata.data.manga && mdata.data.manga.chapters) || null;
    if (mchs) {
      chaptersData = [];
      for (var j = 0; j < mchs.length; j++) {
        var cs = mhFormatChapter(mchs[j].number);
        chaptersData.push({
          ch: cs,
          title: mhCleanTitle(mchs[j].title, cs),
          by: "",
          createdAt: mbRelativeDate((mchs[j].date || "").trim()),
          chId: cs,
          url: BASE_URL + "/chapter/" + slug + "/chapter-" + cs
        });
      }
      chaptersData.sort(function (a, b) {
        var fa = parseFloat(a.ch);
        if (isNaN(fa)) fa = 0;
        var fb = parseFloat(b.ch);
        if (isNaN(fb)) fb = 0;
        return fb - fa;
      });
      if (chaptersData.length > 0) cache.set(cacheKey, chaptersData, 300);
    }
  }
  if (chaptersData) {
    for (var k = 0; k < chaptersData.length; k++) {
      if (chaptersData[k].chId === id) {
        if (chaptersData[k].title) out.title = chaptersData[k].title;
        if (k > 0) {
          var nx = chaptersData[k - 1];
          out.next = { chId: nx.chId, url: nx.url, ch: nx.ch, title: nx.title };
        }
        if (k < chaptersData.length - 1) {
          var pv = chaptersData[k + 1];
          out.prev = { chId: pv.chId, url: pv.url, ch: pv.ch, title: pv.title };
        }
        break;
      }
    }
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
