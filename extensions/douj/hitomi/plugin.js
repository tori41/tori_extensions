// Hitomi plugin for Tori API (goja host).
// Ported from tori_api/controllers/douj/hitomi.go.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Notes: list endpoints page the ltn nozomi byte API with Range headers
// (verbatim: referer BASE_URL+"/", origin BASE_URL, Cache-Control
// no-cache), then scrape one galleryblock fragment per id. Go fanned the
// fragment fetches out with goroutines; JS walks them sequentially, so
// card order is stable (Go's was arrival order). Upstream failures yield
// null (never throw).
//
// Binary nozomi/galleriesindex payloads use http.getBytes (JS number array):
// raw bytes do not survive the goja string bridge (UTF-8-decoding), so
// charCodeAt & 0xFF recovery is lossy and must not be used for binary.
// Image URLs rebuild the gg.js subdomain-offset algorithm exactly
// (subdomainOffsetDefault / case map / b: commonImageId, imageIdFromHash
// tail surgery, avif-always, bigtn vs w/a subdomains).
// Search keeps a per-term id cache in the host cache (Go: process map).

var HIT_LTN = "https://ltn.gold-usergeneratedcontent.net";
var HIT_CDN = "gold-usergeneratedcontent.net";

function hitDaysIn(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function hitRel(dateStr) {
  if (!dateStr) return "";
  var s = String(dateStr).trim();
  var t;
  if (/^\d+$/.test(s)) {
    var n = parseInt(s, 10);
    t = s.length === 13 ? n : n * 1000;
  } else {
    var dm = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (dm) {
      var a = parseInt(dm[1], 10), b = parseInt(dm[2], 10), yr = parseInt(dm[3], 10);
      if (a >= 1 && a <= 12 && b >= 1 && b <= hitDaysIn(yr, a)) t = Date.UTC(yr, a - 1, b);
      else if (b >= 1 && b <= 12 && a >= 1 && a <= hitDaysIn(yr, b)) t = Date.UTC(yr, b - 1, a);
      else return s;
    } else if (s.indexOf("/") >= 0) {
      return s;
    } else {
      // Go layouts: SQL-like with/without TZ offset ("-07", "-07:00",
      // "-0700"), RFC3339, ISO. Wall time without offset is UTC (verbatim);
      // a numeric offset shifts the instant like Go's time.Parse.
      var m2 = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?\s*([Zz]|[+-]\d{2}:?\d{2}|[+-]\d{4}|[+-]\d{2})?$/);
      if (m2) {
        t = Date.UTC(parseInt(m2[1], 10), parseInt(m2[2], 10) - 1, parseInt(m2[3], 10),
          parseInt(m2[4], 10), parseInt(m2[5], 10), parseInt(m2[6] || "0", 10));
        var z = m2[7] || "";
        if (z !== "" && !/^[Zz]$/.test(z)) {
          var sign = (z.charAt(0) === "-") ? -1 : 1;
          var digits = z.slice(1).replace(":", "");
          if (digits.length === 2) digits += "00";
          var offMin = sign * (parseInt(digits.slice(0, 2), 10) * 60 + parseInt(digits.slice(2, 4), 10));
          t = t - offMin * 60000;
        }
      } else {
        t = Date.parse(s);
        if (isNaN(t)) return s;
      }
      if (isNaN(t)) return s;
    }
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

function hitHdrs(extra) {
  var h = { "referer": BASE_URL + "/", "origin": BASE_URL };
  if (extra) for (var k in extra) h[k] = extra[k];
  return { headers: h };
}

function hitAbsPage(href, pageUrl) {
  href = String(href || "").trim();
  if (href === "") return "";
  if (/^https?:\/\//i.test(href)) return href;
  if (href.indexOf("//") === 0) return "https:" + href;
  var m = String(pageUrl || "").match(/^(https?:\/\/[^\/]+)/);
  var origin = m ? m[1] : BASE_URL;
  if (href.charAt(0) === "/") return origin + href;
  return origin + "/" + href;
}

function hitBytes(s) {
  // getBytes returns a JS Array of numbers; plain http.get returns a string
  // (charCodeAt path kept for text bodies and node-test stubs).
  if (s && typeof s !== "string" && typeof s.length === "number") {
    var a = [];
    for (var i = 0; i < s.length; i++) a.push(s[i] & 0xFF);
    return a;
  }
  var b = [];
  s = String(s || "");
  for (var j = 0; j < s.length; j++) b.push(s.charCodeAt(j) & 0xFF);
  return b;
}

function hitU32(b, o) {
  return (b[o] * 16777216 + b[o + 1] * 65536 + b[o + 2] * 256 + b[o + 3]) >>> 0;
}

function hitU64(b, o) {
  return hitU32(b, o) * 4294967296 + hitU32(b, o + 4);
}

function hitPageRange(page) {
  var pg = parseInt(page, 10);
  if (isNaN(pg)) pg = 0;
  var start = (pg - 1) * 25 * 4;
  return { start: start, end: start + 99 };
}

function hitNozomiIds(area, tag, lang, range) {
  var addr = (area === null || area === undefined || area === "")
    ? HIT_LTN + "/" + tag + "-" + lang + ".nozomi"
    : HIT_LTN + "/" + area + "/" + tag + "-" + lang + ".nozomi";
  var body = null;
  try {
    body = http.getBytes(addr, hitHdrs({ "Range": "bytes=" + range.start + "-" + range.end, "Cache-Control": "no-cache" }));
  } catch (e) { body = null; }
  if (!body) return null;
  var b = hitBytes(body);
  var out = [];
  for (var i = 0; i < b.length; i += 4) {
    if (i + 4 <= b.length) out.push(String(hitU32(b, i)));
  }
  return out;
}

// mode "proxy" (latest: image-proxy referer BASE_URL+"/"), "noslash"
// (search: image-proxy referer BASE_URL), "raw" (filter: Go verbatim
// CORS_URL + "https:" + src + "&referer=" + hitomi, no trailing slash).
function hitCardBody(id, body, mode, pageUrl) {
  if (!body) return null;
  var item = null;
  load(body)("div.dj, div.manga, div.imageset").each(function (i, el) {
    var title = (el.find("h1.lillie a").text() || "").trim();
    var href = el.find("h1.lillie a").attr("href") || "";
    var src = el.find("div.dj-img1 picture img").attr("data-src") || "";
    var img = "";
    if (src !== "") {
      if (mode === "raw") img = proxy.cors("https:" + src + "&referer=" + BASE_URL);
      else if (mode === "noslash") img = proxy.image("https:" + src, BASE_URL);
      else img = proxy.image("https:" + src, BASE_URL + "/");
    }
    item = {
      title: title,
      source: SOURCE_ID,
      img: img,
      slug: String(id),
      url: hitAbsPage(href, pageUrl || (HIT_LTN + "/galleryblock/" + id + ".html"))
    };
  });
  return item;
}

// Galleryblock fragments fan out concurrently in Go (goroutines, arrival
// order); http.getAll mirrors the fan-out while preserving input order.
function hitCards(ids, mode) {
  var urls = [];
  for (var i = 0; i < ids.length; i++) urls.push(HIT_LTN + "/galleryblock/" + ids[i] + ".html");
  var bodies = [];
  try {
    bodies = http.getAll(urls, hitHdrs()) || [];
  } catch (e) { bodies = []; }
  var out = [];
  for (var j = 0; j < ids.length; j++) {
    var item = hitCardBody(ids[j], bodies[j], mode);
    if (item) out.push(item);
  }
  return out;
}

function hitGG() {
  var cached = null;
  try { cached = cache.get("gg"); } catch (e) { cached = null; }
  if (cached && cached.common !== undefined) return cached;
  var body = http.get(HIT_LTN + "/gg.js?_=" + Date.now(), hitHdrs());
  if (!body) return null;
  var m1 = body.match(/var o = (\d)/);
  var m2 = body.match(/o = (\d); break;/);
  var m4 = body.match(/b: '(.+)'/);
  if (!m1 || !m2 || !m4) return null;
  var o = parseInt(m2[1], 10);
  if (isNaN(o)) return null;
  var map = {};
  var re = /case (\d+):/g, cm;
  while ((cm = re.exec(body)) !== null) map[parseInt(cm[1], 10)] = o;
  var def = parseInt(m1[1], 10);
  if (isNaN(def)) return null;
  var gg = { def: def, map: map, common: m4[1] };
  try { cache.set("gg", gg, 60); } catch (e) {}
  return gg;
}

function hitImageId(hash) {
  var m = String(hash).match(/(..)(.)$/);
  if (!m) return null;
  var n = parseInt(m[2] + m[1], 16);
  if (isNaN(n)) return null;
  return n;
}

function hitImgUrl(hash, gif, thumbnail) {
  var imageId = hitImageId(hash);
  if (imageId === null) return null;
  var gg = hitGG();
  if (!gg) return null;
  var off = (gg.map[imageId] !== undefined) ? gg.map[imageId] : gg.def;
  if (thumbnail) {
    var sub = String.fromCharCode(97 + off) + "tn";
    var mid = String(hash).replace(/^.*(..)(.)$/, "$2/$1");
    return "https://" + sub + "." + HIT_CDN + "/avifbigtn/" + mid + "/" + hash + ".avif";
  }
  var sub2 = (gif === "1" ? "a" : "w") + String(off + 1);
  return "https://" + sub2 + "." + HIT_CDN + "/" + gg.common + imageId + "/" + hash + ".avif";
}

function hitGalleryJs(slug) {
  var body = http.get(HIT_LTN + "/galleries/" + slug + ".js", hitHdrs());
  if (!body) return null;
  var m = body.match(/var galleryinfo = (\{.*?\})(?:\s*;|\s*$)/);
  if (!m) return null;
  try {
    return JSON.parse(m[1]);
  } catch (e) {
    return null;
  }
}

function hitVersion() {
  var body = http.get(HIT_LTN + "/galleriesindex/version?_=" + Date.now());
  if (!body) return null;
  return String(body).trim();
}

function hitRange(url, start, end) {
  var body = null;
  try {
    body = http.getBytes(url, { headers: { "Referer": BASE_URL, "Origin": BASE_URL, "Range": "bytes=" + start + "-" + end } });
  } catch (e) { body = null; }
  if (!body) return null;
  return hitBytes(body);
}

function hitDecodeNode(b) {
  if (b.length < 4) return null;
  var nKeys = hitU32(b, 0);
  if (nKeys > 1000) return null;
  var off = 4, keys = [], i;
  for (i = 0; i < nKeys; i++) {
    if (off + 4 > b.length) return null;
    var ks = hitU32(b, off);
    off += 4;
    if (ks === 0 || ks > 32) return null;
    if (off + ks > b.length) return null;
    keys.push(b.slice(off, off + ks));
    off += ks;
  }
  if (off + 4 > b.length) return null;
  var nDatas = hitU32(b, off);
  off += 4;
  var datas = [];
  for (i = 0; i < nDatas; i++) {
    if (off + 12 > b.length) return null;
    datas.push({ offset: hitU64(b, off), length: hitU32(b, off + 8) });
    off += 12;
  }
  var addrs = [];
  for (i = 0; i < 17; i++) {
    if (off + 8 > b.length) return null;
    addrs.push(hitU64(b, off));
    off += 8;
  }
  return { keys: keys, datas: datas, addrs: addrs };
}

function hitCmp(a, b) {
  var top = Math.min(a.length, b.length);
  for (var i = 0; i < top; i++) {
    if (a[i] < b[i]) return -1;
    if (a[i] > b[i]) return 1;
  }
  return 0;
}

function hitNodeAt(version, address) {
  var b = hitRange(HIT_LTN + "/galleriesindex/galleries." + version + ".index", address, address + 463);
  if (!b) return null;
  return hitDecodeNode(b);
}

function hitBSearch(version, key, node) {
  if (node.keys.length === 0) return null;
  var where = node.keys.length, there = false;
  for (var i = 0; i < node.keys.length; i++) {
    var c = hitCmp(key, node.keys[i]);
    if (c <= 0) {
      there = (c === 0);
      where = i;
      break;
    }
  }
  if (there) {
    if (where >= node.datas.length) return null;
    return node.datas[where];
  }
  var leaf = true;
  for (var j = 0; j < node.addrs.length; j++) {
    if (node.addrs[j] !== 0) { leaf = false; break; }
  }
  if (leaf) return null;
  if (where >= node.addrs.length) return null;
  var next = hitNodeAt(version, node.addrs[where]);
  if (!next) return null;
  return hitBSearch(version, key, next);
}

function hitIDsFromData(version, pair) {
  if (pair.length < 1 || pair.length > 100000000) return null;
  var b = hitRange(HIT_LTN + "/galleriesindex/galleries." + version + ".data", pair.offset, pair.offset + pair.length - 1);
  if (!b) return null;
  var n = hitU32(b, 0);
  if (n < 1 || n > 10000000) return null;
  if (b.length !== n * 4 + 4) return null;
  var out = [];
  for (var i = 0; i < n; i++) out.push(hitU32(b, 4 + i * 4));
  return out;
}

function latest(page, sort, limit) {
  var p = (page === undefined || page === null || String(page) === "") ? "1" : String(page);
  var ids = hitNozomiIds(null, "index", "english", hitPageRange(p));
  if (ids === null) return null;
  return hitCards(ids, "proxy");
}

function search(q, page, sort, limit) {
  var term = String(q || "");
  if (term === "") return null;
  var pg = parseInt(page, 10);
  if (isNaN(pg) || pg < 1) pg = 1;
  var ids = null;
  if (pg === 1) {
    var hex = utils.sha256(term);
    if (!hex) return null;
    var key = [];
    for (var k = 0; k < 4; k++) {
      var bv = parseInt(String(hex).substr(k * 2, 2), 16);
      if (isNaN(bv)) return null;
      key.push(bv);
    }
    var ver = hitVersion();
    if (!ver) return null;
    var root = hitNodeAt(ver, 0);
    if (!root) return null;
    var pair = hitBSearch(ver, key, root);
    if (pair === null || pair === undefined) ids = [];
    else {
      ids = hitIDsFromData(ver, pair);
      if (ids === null) return null;
    }
    try { cache.set("search:" + term, ids, 3600); } catch (e) {}
  } else {
    try { ids = cache.get("search:" + term); } catch (e) { ids = null; }
    if (!ids) return [];
  }
  var start = (pg - 1) * 25;
  if (start >= ids.length) return [];
  var slice = ids.slice(start, Math.min(start + 25, ids.length));
  if (slice.length === 0) return [];
  return hitCards(slice, "noslash");
}

function info(slug, page, limit) {
  slug = String(slug || "");
  var pageUrl = HIT_LTN + "/galleries/" + slug + ".js";
  var data = {
    title: "", img: "", desc: "", slug: slug, source: SOURCE_ID,
    alternativeTitle: "", year: "", status: "", type: "", url: pageUrl,
    rating: "N/A", artists: [], country: "", tags: [], chapters: [],
    totalChapters: 0, totalPages: 0, currentPage: 0
  };
  var g = hitGalleryJs(slug);
  if (!g) return null;
  data.title = g.title || "";
  data.alternativeTitle = g.japanese_title || "";
  var f0 = (g.files && g.files[0]) || null;
  if (f0) {
    var iu = hitImgUrl(f0.hash, String(f0.hasavif), true);
    if (iu === null) return null;
    data.img = proxy.image(iu, BASE_URL);
  }
  data.year = hitRel(g.date || "");
  data.type = g.type || "";
  ((g.tags) || []).forEach(function (t) { data.tags.push({ name: t.tag, slug: t.tag }); });
  ((g.characters) || []).forEach(function (t) { data.tags.push({ name: t.character, slug: t.character }); });
  ((g.parodys) || []).forEach(function (t) { data.tags.push({ name: t.parody, slug: t.parody }); });
  ((g.artists) || []).forEach(function (t) { data.artists.push({ name: t.artist, slug: t.artist }); });
  data.chapters.push({
    ch: "1", title: data.title, by: "",
    createdAt: data.year, chId: data.slug, url: ""
  });
  return data;
}

function read(id, slug) {
  slug = String(slug || "");
  var pageUrl = HIT_LTN + "/galleries/" + slug + ".js";
  var data = {
    title: "", slug: slug, ch: "1", url: pageUrl,
    source: SOURCE_ID, prev: null, next: null, read: []
  };
  var g = hitGalleryJs(slug);
  if (!g) return null;
  data.title = g.title || "";
  var files = g.files || [];
  for (var i = 0; i < files.length; i++) {
    var iu = hitImgUrl(files[i].hash, String(files[i].hasavif), false);
    if (iu === null) return null;
    data.read.push({ img: proxy.image(iu, BASE_URL + "/"), readId: files[i].hash });
  }
  return data;
}

function filterValues() {
  return [
    {
      name: "Sort by",
      key: "sort",
      placeholder: "Select Sort",
      type: "select",
      values: [
        { name: "Date Added", slug: "index" },
        { name: "Date Published", slug: "date/published" },
        { name: "Popular: Today", slug: "popular/today" },
        { name: "Popular: Week", slug: "popular/week" },
        { name: "Popular: Month", slug: "popular/month" },
        { name: "Popular: Year", slug: "popular/year" }
      ]
    },
    {
      name: "Types",
      key: "types",
      type: "multi-select-checkbox",
      values: [
        { name: "Anime", slug: "anime" },
        { name: "Artist CG", slug: "artistcg" },
        { name: "Game CG", slug: "gamecg" },
        { name: "Image Set", slug: "imageset" },
        { name: "Manga", slug: "manga" }
      ]
    },
    { type: "separator" },
    { name: "Separate tags with commas (,)", type: "header" },
    { name: "Artist", key: "artist", placeholder: "Artist", type: "input" },
    { name: "Female Tag", key: "female", placeholder: "Only pass female tags", type: "input" },
    { name: "Male Tag", key: "male", placeholder: "Only pass male tags", type: "input" },
    { type: "separator" },
    { name: "Tag", key: "tag", placeholder: "Don't Pass male and female tag here", type: "input" }
  ];
}

function filter(q, page, params) {
  params = params || {};
  var p = (page === undefined || page === null || String(page) === "") ? "1" : String(page);
  var area = "", tags = "", lang = "english";
  var artist = String(params.artist || "");
  if (artist !== "") {
    area = "artist";
    tags = artist + ",";
  }
  var female = String(params.female || "");
  if (female !== "") {
    area = "tag";
    tags = "female:" + female;
  }
  var male = String(params.male || "");
  if (male !== "") {
    area = "tag";
    tags = "male:" + male;
  }
  var tag = String(params.tag || "");
  if (tag !== "") {
    area = "tag";
    tags = tag;
  }
  var types = String(params.types || "");
  if (types !== "") {
    area = "tag";
    tags += "type:" + types + " ";
  }
  var sort = String(params.sort || "");
  if (sort !== "") {
    if (area !== "") area += "/" + sort;
    else tags = String(sort);
  }
  var ids = hitNozomiIds(area === "" ? null : area, tags, lang, hitPageRange(p));
  if (ids === null) return null;
  return hitCards(ids, "raw");
}
