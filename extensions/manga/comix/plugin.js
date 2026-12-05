// Comix plugin for Tori API (goja host).
// Ported from tori_api/controllers/manga/comix.go
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
// API requests carry a custom RC4+mutation signature (keys embedded below,
// decoded from the Go controller's base64 constants). Cloudflare cookie is
// auto-injected; Referer is sent explicitly bare like Go.

var API_URL = BASE_URL + "/api/v1";

var CX_KEYS = [
[215,118,3,187,174,238,14,1,92,206,141,195,158,228,200,81,26,154,179,137,95,48,67,192,13,142,137,105,234,164,203,236],
[200,76,187,192,23,193,115,232,44,96,248,144,47,254,3,125,221,41,32,22,69,204,204,43,182,84,80,27,3,23,203,116],
[202,179,254,17,80,53,15],
[189,157,183,69,62,233,109,41,113,194,44,160,144,119,117,118,20,232,34,75,188,72,209,207,11,165,119,232,190,28,159,3],
[65,125,44,45,168,78,7,37,139,113,97,167,191,169,125,242,244,46,117,106,157,68,141,195,57,112,93,138,223,91,196,33],
[88,156,32,168,41,159],
[6,69,136,241,247,170,74,80,217,40,202,186,107,7,243,90,85,50,166,95,60,159,62,185,41,84,102,164,125,17,88,135],
[191,177,8,166,36,16,141,221,129,26,226,115,49,176,64,210,163,214,13,36,190,193,50,81,67,187,134,205,158,171,36,171],
[213,37,17,121,137,66,68],
[70,139,160,142,33,71,145,34,172,219,64,217,232,21,151,137,108,16,80,102,87,182,199,153,35,36,22,43,62,94,27,126],
[44,191,123,115,10,3,160,110,92,195,196,38,132,143,138,73,108,223,91,239,21,122,18,33,250,41,211,198,117,73,218,155],
[231,104,131,170,60,229,169,239],
[83,210,209,96,82,246,205,117,56,78,208,11,33,128,227,250,80,128,77,25,63,16,155,71,239,252,187,169,134,13,150,31],
[123,241,173,125,241,67,78,249,240,236,176,81,139,16,3,250,33,162,198,58,147,171,217,8,103,89,180,30,63,172,233,246],
[197,189,151,192,115,65]
];

function cxHeaders() {
  return { headers: { "Referer": BASE_URL } };
}

function cxRC4(key, data) {
  if (key.length === 0) return data.slice();
  var s = [];
  for (var i = 0; i < 256; i++) s[i] = i;
  var j = 0;
  for (var a = 0; a < 256; a++) {
    j = (j + s[a] + key[a % key.length]) % 256;
    var t = s[a]; s[a] = s[j]; s[j] = t;
  }
  var x = 0; j = 0;
  var out = [];
  for (var k = 0; k < data.length; k++) {
    x = (x + 1) % 256;
    j = (j + s[x]) % 256;
    var u = s[x]; s[x] = s[j]; s[j] = u;
    out.push(data[k] ^ s[(s[x] + s[j]) % 256]);
  }
  return out;
}

function cxMutS(e) { return (e + 143) % 256; }
function cxMutL(e) { return ((e >> 1) | (e << 7)) & 255; }
function cxMutC(e) { return (e + 115) % 256; }
function cxMutM(e) { return e ^ 177; }
function cxMutF(e) { return (e - 188 + 256) % 256; }
function cxMutG(e) { return ((e << 2) | (e >> 6)) & 255; }
function cxMutH(e) { return (e - 42 + 256) % 256; }
function cxMutDollar(e) { return ((e << 4) | (e >> 4)) & 255; }
function cxMutB(e) { return (e - 12 + 256) % 256; }
function cxMutUnderscore(e) { return (e - 20 + 256) % 256; }
function cxMutY(e) { return ((e >> 1) | (e << 7)) & 255; }
function cxMutK(e) { return (e - 241 + 256) % 256; }

function cxGetMutKey(mk, idx) {
  if (mk.length > 0 && (idx % 32) < mk.length) return mk[idx % 32];
  return 0;
}

function cxRound(data, ki, mi, pi, preCount, table) {
  var enc = cxRC4(CX_KEYS[ki] || [], data);
  var mutKey = CX_KEYS[mi] || [];
  var prefKey = CX_KEYS[pi] || [];
  var out = [];
  for (var i = 0; i < enc.length; i++) {
    if (i < preCount && i < prefKey.length) out.push(prefKey[i]);
    var v = enc[i] ^ cxGetMutKey(mutKey, i);
    var fn = table[i % 10];
    if (fn) v = fn(v);
    out.push(v & 255);
  }
  return out;
}

function cxRound1(d) { return cxRound(d, 0, 1, 2, 7, {0:cxMutC,1:cxMutB,2:cxMutY,3:cxMutDollar,4:cxMutH,5:cxMutS,6:cxMutH,7:cxMutK,8:cxMutL,9:cxMutC}); }
function cxRound2(d) { return cxRound(d, 3, 4, 5, 6, {0:cxMutC,1:cxMutB,2:cxMutDollar,3:cxMutH,4:cxMutS,5:cxMutK,6:cxMutDollar,7:cxMutUnderscore,8:cxMutC,9:cxMutS}); }
function cxRound3(d) { return cxRound(d, 6, 7, 8, 7, {0:cxMutC,1:cxMutF,2:cxMutS,3:cxMutG,4:cxMutY,5:cxMutM,6:cxMutDollar,7:cxMutK,8:cxMutS,9:cxMutB}); }
function cxRound4(d) { return cxRound(d, 9, 10, 11, 8, {0:cxMutB,1:cxMutM,2:cxMutL,3:cxMutS,4:cxMutUnderscore,5:cxMutS,6:cxMutUnderscore,7:cxMutL,8:cxMutY,9:cxMutM}); }
function cxRound5(d) { return cxRound(d, 12, 13, 14, 6, {0:cxMutUnderscore,1:cxMutS,2:cxMutC,3:cxMutM,4:cxMutB,5:cxMutM,6:cxMutF,7:cxMutS,8:cxMutDollar,9:cxMutG}); }

function cxB64UrlNoPad(bytes) {
  var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  var out = "";
  var i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    var n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out += chars[(n >> 18) & 63] + chars[(n >> 12) & 63] + chars[(n >> 6) & 63] + chars[n & 63];
  }
  var rem = bytes.length - i;
  if (rem === 1) {
    var n1 = bytes[i] << 16;
    out += chars[(n1 >> 18) & 63] + chars[(n1 >> 12) & 63];
  } else if (rem === 2) {
    var n2 = (bytes[i] << 16) | (bytes[i + 1] << 8);
    out += chars[(n2 >> 18) & 63] + chars[(n2 >> 12) & 63] + chars[(n2 >> 6) & 63];
  }
  return out;
}

function cxGenerateHash(path, bodySize, timeVal) {
  var baseString = path + ":" + bodySize + ":" + timeVal;
  var encoded = utils.encode(baseString).split("+").join("%20").split("*").join("%2A").split("%7E").join("~");
  var initialBytes = [];
  for (var i = 0; i < encoded.length; i++) initialBytes.push(encoded.charCodeAt(i) & 0xFF);
  var r5 = cxRound5(cxRound4(cxRound3(cxRound2(cxRound1(initialBytes)))));
  return cxB64UrlNoPad(r5);
}

function cxGet(url) {
  var body = http.get(url, cxHeaders());
  if (!body) return null;
  try {
    return JSON.parse(body);
  } catch (e) {
    return null;
  }
}

function latest(page) {
  var data = cxGet(API_URL + "/manga?order[chapter_updated_at]=desc&genres[]=-8&genres[]=-87268&limit=28&page=" + (page || ""));
  var out = [];
  var items = (data && data.result && data.result.items) || [];
  for (var i = 0; i < items.length; i++) {
    var href = (items[i].url || "").split(BASE_URL + "/title/").join("");
    out.push({
      title: items[i].title,
      img: proxy.image(items[i].poster ? items[i].poster.medium : "", BASE_URL + "/"),
      slug: href,
      source: SOURCE_ID,
      url: items[i].url
    });
  }
  return out;
}

function search(query, page) {
  var data = cxGet(API_URL + "/manga?keyword=" + utils.encode(query || "") + "&order[relevance]=desc&genres[]=-8&genres[]=-87268&limit=28&page=" + (page || ""));
  var out = [];
  var items = (data && data.result && data.result.items) || [];
  for (var i = 0; i < items.length; i++) {
    var slug = (items[i].hash_id || "") + "-" + (items[i].slug || "");
    out.push({
      title: items[i].title,
      img: (items[i].poster && items[i].poster.medium) || "",
      slug: slug,
      source: SOURCE_ID,
      url: BASE_URL + "/title/" + slug
    });
  }
  return out;
}

function info(slug) {
  slug = slug || "";
  var html = http.get(BASE_URL + slug, cxHeaders());
  var $ = load(html);
  var doc = $(null);
  var out = {
    title: "", img: "", desc: "", slug: slug, source: SOURCE_ID,
    alternativeTitle: "", year: "", status: "", type: "",
    url: BASE_URL + slug, rating: "", artists: [], country: "",
    tags: [], chapters: [], totalChapters: 0, totalPages: 0, currentPage: 0
  };
  var raw = doc.find("script#initial-data").text();
  if (!raw) return out;
  var initial;
  try { initial = JSON.parse(raw); } catch (e) { return out; }
  var hid = (initial.manga && initial.manga.hid) || "";
  var detailKey = '["manga","detail","' + hid + '"]';
  var detail = null;
  var queries = initial.queries || {};
  if (queries[detailKey]) {
    try { detail = JSON.parse(queries[detailKey]); } catch (e) { detail = null; }
  } else {
    for (var k in queries) {
      if (k.indexOf('"manga"') !== -1 && k.indexOf('"detail"') !== -1) {
        try { detail = JSON.parse(queries[k]); break; } catch (e) { /* try next */ }
      }
    }
  }
  if (!detail) return out;
  out.title = detail.title;
  out.img = proxy.image(detail.poster ? detail.poster.large : "", BASE_URL + "/");
  out.desc = detail.synopsis;
  if ((detail.altTitles || []).length > 0) {
    out.alternativeTitle = detail.altTitles.join(", ");
    out.desc += "\n\nAlternative Titles:\n" + out.alternativeTitle;
  }
  if (detail.year > 0) out.year = String(detail.year);
  out.status = detail.status;
  out.type = detail.type;
  if (detail.ratedAvg > 0) out.rating = String(detail.ratedAvg);
  (detail.genres || []).forEach(function (g) { out.tags.push({ name: g.title, slug: g.slug }); });
  (detail.tags || []).forEach(function (t) { out.tags.push({ name: t.title, slug: t.slug }); });
  (detail.authors || []).forEach(function (a) { out.artists.push({ name: a.title, slug: a.slug }); });
  (detail.artists || []).forEach(function (a) { out.artists.push({ name: a.title, slug: a.slug }); });
  var mangaId = hid;
  if (mangaId === "") mangaId = slug.split("-")[0];
  out.chapters = cxChapters(mangaId);
  out.totalChapters = out.chapters.length;
  return out;
}

function cxChapters(mangaId) {
  if (!mangaId) return [];
  var key = "chapters:" + mangaId;
  var cached = cache.get(key);
  if (cached) return cached;
  var out = [];
  var page = 1;
  for (;;) {
    var path = "/manga/" + mangaId + "/chapters";
    var hashToken = cxGenerateHash(path, 0, 1);
    var data = cxGet(API_URL + "/manga/" + mangaId + "/chapters?order[number]=desc&limit=100&page=" + page + "&time=1&_=" + hashToken);
    if (!data) break;
    var items = (data.result && data.result.items) || [];
    for (var i = 0; i < items.length; i++) {
      var chNum = String(items[i].number);
      out.push({
        ch: chNum,
        title: "",
        by: (items[i].scanlation_group && items[i].scanlation_group.name) || "",
        createdAt: mbRelativeDate(String(items[i].created_at)),
        chId: items[i].chapter_id + "-chapter-" + chNum,
        url: BASE_URL + "/title/" + mangaId + "/" + items[i].chapter_id + "-chapter-" + chNum
      });
    }
    var pg = (data.result && data.result.pagination) || {};
    if (!pg.current_page || !pg.last_page || !(pg.current_page < pg.last_page)) break;
    page = pg.current_page + 1;
  }
  if (out.length > 0) cache.set(key, out, 300);
  return out;
}

function cxNum(v) {
  var n = parseFloat(v);
  return isNaN(n) ? 0 : n;
}

function read(chId, slug) {
  var chapterId = chId || "";
  slug = slug || "";
  var path = "/chapters/" + chapterId;
  var token = cxGenerateHash(path, 0, 1);
  var apiUrl = API_URL + "/chapters/" + chapterId + "?_=" + utils.encode(token);
  var out = {
    source: SOURCE_ID,
    url: apiUrl,
    ch: "",
    slug: slug,
    title: "",
    prev: null,
    next: null,
    read: []
  };
  var data = cxGet(apiUrl);
  if (data && data.result) {
    out.title = data.result.name || "";
    if (out.title === "") out.title = "Chapter " + cxNum(data.result.number);
    out.ch = String(data.result.number);
    var images = data.result.images || [];
    for (var i = 0; i < images.length; i++) {
      if (!images[i].url) continue;
      out.read.push({ img: proxy.image(images[i].url, BASE_URL + "/"), readId: String(i) });
    }
  }
  if (slug !== "") {
    var mangaId = slug.split("-")[0];
    var chapters = cxChapters(mangaId);
    var curNum = "", curBy = "";
    for (var i = 0; i < chapters.length; i++) {
      if (chapters[i].chId === chapterId) {
        curNum = chapters[i].ch;
        curBy = chapters[i].by;
        out.ch = chapters[i].ch;
        break;
      }
    }
    if (curNum !== "") {
      var currentNum = cxNum(curNum);
      var nextNum = -1, nextSameBy = null, nextAnyBy = null;
      for (var j = 0; j < chapters.length; j++) {
        var chNum = cxNum(chapters[j].ch);
        if (chNum > currentNum) {
          if (nextNum < 0 || chNum < nextNum) {
            nextNum = chNum;
            nextAnyBy = chapters[j];
            if (chapters[j].by === curBy) nextSameBy = chapters[j];
            else nextSameBy = null;
          } else if (chNum === nextNum && chapters[j].by === curBy && nextSameBy === null) {
            nextSameBy = chapters[j];
          }
        }
      }
      out.next = nextSameBy !== null ? nextSameBy : nextAnyBy;
      var prevNum = -1, prevSameBy = null, prevAnyBy = null;
      for (var k = 0; k < chapters.length; k++) {
        var chNum2 = cxNum(chapters[k].ch);
        if (chNum2 < currentNum) {
          if (prevNum < 0 || chNum2 > prevNum) {
            prevNum = chNum2;
            prevAnyBy = chapters[k];
            if (chapters[k].by === curBy) prevSameBy = chapters[k];
            else prevSameBy = null;
          } else if (chNum2 === prevNum && chapters[k].by === curBy && prevSameBy === null) {
            prevSameBy = chapters[k];
          }
        }
      }
      out.prev = prevSameBy !== null ? prevSameBy : prevAnyBy;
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
