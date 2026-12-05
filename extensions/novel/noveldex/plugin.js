// NovelDex plugin for Tori API (goja host).
// Ported from tori_api/controllers/novel/noveldex.go
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
// Next.js RSC flight streams (RSC: 1 header) decoded in JS: client-ID
// lookup + balanced-brace extraction + payload scan. Chapter bodies are
// XOR-encrypted (FNV-1a + splitmix-style key, uint32 Math.imul math).

var ND_NOVEL_TYPES = "WEB_NOVEL,LIGHT_NOVEL,NOVEL,FANFICTION,PUBLISHED_NOVEL,ORIGINAL_FICTION";

function ndRscHeaders() {
  return {
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      Referer: BASE_URL + "/",
      RSC: "1",
      Accept: "*/*"
    }
  };
}

function ndFetchRsc(url) {
  return http.get(url, ndRscHeaders()) || "";
}

function ndEscapeReg(s) {
  return String(s || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// ndExtractBalanced returns the {..} or [..] substring starting at start,
// respecting string literals and backslash escapes.
function ndExtractBalanced(text, start) {
  if (start < 0 || start >= text.length) return "";
  var open = text[start], close = "";
  if (open === "{") close = "}";
  else if (open === "[") close = "]";
  else return "";
  var depth = 0, inString = false, escaped = false;
  for (var i = start; i < text.length; i++) {
    var ch = text[i];
    if (escaped) { escaped = false; continue; }
    if (ch === "\\") { escaped = true; continue; }
    if (ch === '"') { inString = !inString; continue; }
    if (inString) continue;
    if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) return text.substring(start, i + 1);
    }
  }
  return "";
}

function ndFindClientID(rsc, component) {
  var esc = ndEscapeReg(component);
  var re1 = new RegExp("^([0-9a-fA-F]+):I\\[(\\d+),\\[[^\\]]*\\],\"" + esc + '"\\]', "m");
  var m1 = rsc.match(re1);
  if (m1) return m1[1];
  var defRe = new RegExp("^([0-9a-fA-F]+):\"" + esc + '"$', "gm");
  var def;
  while ((def = defRe.exec(rsc)) !== null) {
    var re2 = new RegExp("^([0-9a-fA-F]+):I\\[(\\d+),\\[[^\\]]*\\],\"\\$" + ndEscapeReg(def[1]) + '"\\]', "m");
    var m2 = rsc.match(re2);
    if (m2) return m2[1];
  }
  return "";
}

// ndScanPayloads walks every "$Lxx",null,{...} flight row and returns the
// first balanced object containing all mustContain keys.
function ndScanPayloads(rsc) {
  var mustContain = Array.prototype.slice.call(arguments, 1);
  var search = rsc;
  for (;;) {
    var idx = search.indexOf('"$L');
    if (idx < 0) return "";
    var rest = search.substring(idx);
    var nullIdx = rest.indexOf(",null,");
    if (nullIdx < 0 || nullIdx > 40) { search = search.substring(idx + 3); continue; }
    var objStart = idx + nullIdx + ",null,".length;
    if (objStart >= search.length || (search[objStart] !== "{" && search[objStart] !== "[")) {
      search = search.substring(idx + 3);
      continue;
    }
    var obj = ndExtractBalanced(search, objStart);
    if (obj === "") { search = search.substring(idx + 3); continue; }
    var ok = true;
    for (var k = 0; k < mustContain.length; k++) {
      if (obj.indexOf('"' + mustContain[k] + '"') < 0) { ok = false; break; }
    }
    if (ok) return obj;
    search = search.substring(idx + 3);
  }
}

function ndExtractSeriesPage(rsc) {
  var id = ndFindClientID(rsc, "SeriesDetailClient");
  if (id !== "") {
    var marker = '"$L' + id + '",null,';
    var offset = 0;
    for (;;) {
      var rel = rsc.substring(offset).indexOf(marker);
      if (rel < 0) break;
      var obj = ndExtractBalanced(rsc, offset + rel + marker.length);
      if (obj !== "") {
        try {
          var parsed = JSON.parse(obj);
          if (parsed && parsed.series && parsed.series.title) return parsed;
        } catch (e) { /* try next */ }
      }
      offset += rel + marker.length;
    }
  }
  var scan = ndScanPayloads(rsc, "series", "chapters");
  if (scan !== "") {
    try {
      var p2 = JSON.parse(scan);
      if (p2 && p2.series && p2.series.title) return p2;
    } catch (e) { /* fall through */ }
  }
  return null;
}

function ndExtractBrowsePage(rsc) {
  var id = ndFindClientID(rsc, "SeriesBrowseGrid");
  if (id !== "") {
    var marker = '"$L' + id + '",null,';
    var offset = 0;
    for (;;) {
      var rel = rsc.substring(offset).indexOf(marker);
      if (rel < 0) break;
      var obj = ndExtractBalanced(rsc, offset + rel + marker.length);
      if (obj !== "") {
        try {
          var parsed = JSON.parse(obj);
          if (parsed && parsed.initialSeries) return parsed;
        } catch (e) { /* try next */ }
      }
      offset += rel + marker.length;
    }
  }
  var scan = ndScanPayloads(rsc, "initialSeries");
  if (scan !== "") {
    try {
      var p2 = JSON.parse(scan);
      if (p2 && p2.initialSeries) return p2;
    } catch (e) { /* fall through */ }
  }
  return null;
}

function ndIsNovelType(t) {
  switch (String(t || "").trim().toUpperCase()) {
    case "WEB_NOVEL":
    case "LIGHT_NOVEL":
    case "NOVEL":
    case "FANFICTION":
    case "PUBLISHED_NOVEL":
    case "ORIGINAL_FICTION":
      return true;
    default:
      return false;
  }
}

function ndCover(cover) {
  var c = String(cover || "").trim();
  if (c === "") return "";
  var raw = c;
  if (c.charAt(0) === "/") raw = BASE_URL + c;
  else if (c.indexOf("http://") !== 0 && c.indexOf("https://") !== 0) raw = BASE_URL + "/" + c.replace(/^\/+/, "");
  // Go pairs the proxy with a site-root Referer (no &source param there,
  // but &source only triggers a CF-session lookup and is a no-op here).
  return proxy.image(raw, BASE_URL + "/");
}

function ndBuildSeriesUrl(page, q, sort, f) {
  var parts = [];
  if (sort) parts.push("sort=" + utils.encode(sort));
  if (q) parts.push("q=" + utils.encode(q));
  if (f) {
    ["type", "status", "origin", "genre"].forEach(function (key) {
      var vals = f[key] || [];
      var clean = [];
      for (var i = 0; i < vals.length; i++) {
        if (String(vals[i]).trim() !== "") clean.push(vals[i]);
      }
      if (clean.length > 0) parts.push(key + "=" + utils.encode(clean.join(",")));
    });
    ["ch_min", "ch_max"].forEach(function (key) {
      if (f[key]) parts.push(key + "=" + utils.encode(f[key]));
    });
  }
  if (page > 1) parts.push("page=" + page);
  return BASE_URL + "/series" + (parts.length ? "?" + parts.join("&") : "");
}

function ndFetchBrowse(fetchURL) {
  var out = [];
  var rsc = ndFetchRsc(fetchURL);
  if (String(rsc).trim() === "") return out;
  var page = ndExtractBrowsePage(rsc);
  if (!page) return out;
  var items = page.initialSeries || [];
  for (var i = 0; i < items.length; i++) {
    var s = items[i] || {};
    var title = String(s.title || "").trim();
    if (title === "" || String(s.urlSlug || "").trim() === "") continue;
    var t = String(s.type || "").trim().toUpperCase();
    if (t !== "" && !ndIsNovelType(t)) continue;
    var path = "/series/novel/" + String(s.urlSlug).replace(/^\/+|\/+$/g, "");
    out.push({
      title: title,
      img: ndCover(s.coverImage),
      slug: path,
      source: SOURCE_ID,
      url: BASE_URL + path
    });
  }
  return out;
}

function latest(page) {
  var n = parseInt(page, 10);
  if (isNaN(n) || n < 1) n = 1;
  return ndFetchBrowse(ndBuildSeriesUrl(n, "", "", { type: [ND_NOVEL_TYPES] }));
}

function search(query, page) {
  var s = String(query || "").trim();
  var n = parseInt(page, 10);
  if (isNaN(n) || n < 1) n = 1;
  if (s === "") return [];
  var url = BASE_URL + "/series?q=" + utils.encode(s) + "&sort=views&type=" + utils.encode(ND_NOVEL_TYPES);
  if (n > 1) url += "&page=" + n;
  return ndFetchBrowse(url);
}

function ndFormatNumber(f) {
  if (Math.floor(f) === f) return String(f);
  return String(f);
}

function ndMapChapters(chapters, base) {
  var out = [];
  for (var i = 0; i < (chapters || []).length; i++) {
    var ch = chapters[i] || {};
    var num = ndFormatNumber(Number(ch.number) || 0);
    var title = String(ch.title || "").trim();
    if (title === "") title = "Chapter " + num;
    if (ch.hasAccess === false) title = "🔒 " + title;
    var path = base + "/chapter/" + num;
    out.push({
      ch: num,
      title: title,
      by: "",
      createdAt: ndRelativeDate(String(ch.publishedAt || "").trim()),
      chId: path,
      url: BASE_URL + path
    });
  }
  return out;
}

// ndFetchSeries returns {series, chapters} with chapters ASCENDING.
function ndFetchSeries(base) {
  var firstRsc = ndFetchRsc(BASE_URL + base + "?page=1");
  if (String(firstRsc).trim() === "") return { series: null, chapters: [] };
  var first = ndExtractSeriesPage(firstRsc);
  if (!first) return { series: null, chapters: [] };
  var all = ndMapChapters(first.chapters, base);
  var total = first.totalPages || 0;
  if (total < 1) total = 1;
  if (total > 50) total = 50;
  for (var p = 2; p <= total; p++) {
    var rsc = ndFetchRsc(BASE_URL + base + "?page=" + p);
    if (String(rsc).trim() === "") continue;
    var next = ndExtractSeriesPage(rsc);
    if (!next || !(next.chapters || []).length) continue;
    all = all.concat(ndMapChapters(next.chapters, base));
  }
  all.sort(function (a, b) {
    var na = parseFloat(a.ch), nb = parseFloat(b.ch);
    if (isNaN(na)) na = 0;
    if (isNaN(nb)) nb = 0;
    if (na !== nb) return na - nb;
    if (a.chId < b.chId) return -1;
    if (a.chId > b.chId) return 1;
    return 0;
  });
  var seen = {}, out = [];
  for (var k = 0; k < all.length; k++) {
    if (seen[all[k].chId]) continue;
    seen[all[k].chId] = true;
    out.push(all[k]);
  }
  return { series: first.series, chapters: out };
}

function ndStatus(s) {
  switch (String(s || "").trim().toUpperCase()) {
    case "ONGOING": return "Ongoing";
    case "COMPLETED": return "Completed";
    case "HIATUS": return "OnHiatus";
    case "DROPPED":
    case "DISCONTINUED":
    case "CANCELLED":
    case "CANCELED": return "Cancelled";
    case "UPCOMING":
    case "INACTIVE": return "Upcoming";
    case "LICENSED": return "Completed";
    default:
      if (String(s || "").trim() === "") return "Unknown";
      return String(s).trim();
  }
}

function ndCleanDesc(s) {
  return String(s || "").split("\\r\\n").join("\n").split("\\n").join("\n").split("\r\n").join("\n").trim();
}

function ndNormalizeBase(s) {
  s = String(s || "").trim().replace(/^\/+|\/+$/g, "");
  if (s === "") return "";
  var q = s.indexOf("?");
  if (q >= 0) s = s.substring(0, q);
  if (s.indexOf("/chapter/") !== -1) s = s.split("/chapter/")[0];
  s = s.replace(/\/+$/, "");
  if (s.indexOf("http") === 0) {
    var i = s.indexOf("/series/novel/");
    if (i >= 0) s = s.substring(i);
  }
  s = "/" + s.replace(/^\/+|\/+$/g, "");
  if (s.indexOf("/series/novel/") !== 0) {
    var slug = s.replace(/^\/+|\/+$/g, "")
      .replace(/^series\/novel\//, "").replace(/^novel\//, "").replace(/^\/+|\/+$/g, "");
    s = "/series/novel/" + slug;
  }
  var q2 = s.indexOf("?");
  if (q2 >= 0) s = s.substring(0, q2);
  return s.replace(/\/+$/, "");
}

function ndSplitChapterPath(full) {
  full = String(full || "").trim();
  var q = full.indexOf("?");
  if (q >= 0) full = full.substring(0, q);
  var parts = full.split("/chapter/");
  var num = "";
  if (parts.length > 1) num = parts[1].split("/")[0].replace(/^\/+|\/+$/g, "");
  return { base: ndNormalizeBase(parts[0]), num: num };
}

function ndExtractChapterNumber(id) {
  id = String(id || "").trim();
  if (id === "") return "";
  if (id.indexOf("/chapter/") !== -1) return ndSplitChapterPath(id).num;
  id = id.replace(/^\/+|\/+$/g, "");
  var q = id.indexOf("?");
  if (q >= 0) id = id.substring(0, q);
  var parts = id.split("/");
  return String(parts[parts.length - 1] || "").trim();
}

// Mirrors utils.FormatRelativeDate (Go).
function ndRelativeDate(dateStr) {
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

// Novel page HTML fallback (used when RSC client IDs change).
function ndParseNovelFromHTML(base) {
  var body = http.get(BASE_URL + base, { headers: { Referer: BASE_URL + "/" } });
  if (String(body || "").trim() === "") return null;
  var doc = load(body);
  var title = doc("h1").first().text().trim();
  var coverSrc = "";
  doc("img").each(function (i, el) {
    if (coverSrc !== "") return;
    var alt = el.attr("alt");
    if (alt !== undefined && alt !== null && title !== "" && String(alt).trim() === title) {
      coverSrc = el.attr("src") || "";
    }
  });
  if (coverSrc === "") coverSrc = doc("img").first().attr("src") || "";
  var cleaned = String(body).split("\\\\").join("\\").split('\\"').join('"');
  var series = {};
  var si = cleaned.indexOf('{"id"');
  if (si >= 0) {
    var sj = cleaned.substring(si).indexOf(',"chapters"');
    if (sj >= 0) {
      try {
        series = JSON.parse(cleaned.substring(si, si + sj) + "}") || {};
      } catch (e) { series = {}; }
    }
  }
  var chapters = [];
  var ci = cleaned.indexOf('"chapters":[');
  if (ci >= 0) {
    var arr = ndExtractBalanced(cleaned, ci + '"chapters":'.length);
    if (arr !== "") {
      try {
        chapters = ndMapChapters(JSON.parse(arr), base);
        chapters.sort(function (a, b) {
          var na = parseFloat(a.ch), nb = parseFloat(b.ch);
          if (isNaN(na)) na = 0;
          if (isNaN(nb)) nb = 0;
          return na - nb;
        });
      } catch (e) { chapters = []; }
    }
  }
  if (title === "") title = series.title || "";
  if (title === "" && chapters.length === 0) return null;
  if (title === "") title = "Untitled";
  var cover = series.coverImage || coverSrc;
  var tags = [];
  (series.genres || []).forEach(function (g) {
    var name = String((g || {}).name || "").trim();
    if (name !== "") tags.push({ name: name, slug: name });
  });
  return {
    title: title,
    img: ndCover(cover),
    desc: ndCleanDesc(series.description || ""),
    tags: tags,
    status: ndStatus(series.status),
    chapters: chapters
  };
}

function info(slug) {
  var base = ndNormalizeBase(slug);
  var out = {
    title: "", img: "", desc: "", slug: base, source: SOURCE_ID,
    alternativeTitle: "", year: "", status: "", type: "",
    url: BASE_URL + base, rating: "", artists: [], country: "",
    tags: [], chapters: [], totalChapters: 0, totalPages: 0, currentPage: 0
  };
  var res = ndFetchSeries(base);
  if (res.series) {
    out.title = res.series.title || "";
    out.desc = ndCleanDesc(res.series.description);
    out.img = ndCover(res.series.coverImage);
    out.status = ndStatus(res.series.status);
    var seen = {};
    (res.series.genres || []).forEach(function (g) {
      var name = String((g || {}).name || "").trim();
      if (name === "" || seen[name]) return;
      seen[name] = true;
      out.tags.push({ name: name, slug: name });
    });
  }
  if (res.chapters.length > 0) {
    out.chapters = res.chapters;
  } else if (res.series) {
    var fb = ndParseNovelFromHTML(base);
    if (fb) {
      if (out.title === "") out.title = fb.title;
      if (out.img === "") out.img = fb.img;
      if (out.desc === "") out.desc = fb.desc;
      if (fb.chapters.length > 0) out.chapters = fb.chapters;
      out.tags = fb.tags;
      if (out.status === "" || out.status === "Unknown") out.status = fb.status;
    }
  }
  if (out.title === "") {
    var fb2 = ndParseNovelFromHTML(base);
    if (fb2) {
      out.title = fb2.title;
      out.img = fb2.img;
      out.desc = fb2.desc;
      out.chapters = fb2.chapters;
      out.tags = fb2.tags;
      out.status = fb2.status;
    }
  }
  out.chapters.reverse();
  return out;
}

function chaptersList(slug) {
  var base = ndNormalizeBase(slug);
  var res = ndFetchSeries(base);
  var chapters = res.chapters.slice();
  chapters.reverse();
  return chapters;
}

// ---- chapter decryption ----

function ndB64ToBytes(b64) {
  var alpha = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  var clean = "";
  for (var i = 0; i < b64.length; i++) {
    if (alpha.indexOf(b64[i]) >= 0) clean += b64[i];
  }
  var out = [];
  function idx(ch) { return alpha.indexOf(ch); }
  for (var k = 0; k < clean.length; k += 4) {
    var a = idx(clean[k]);
    var b = k + 1 < clean.length ? idx(clean[k + 1]) : -1;
    var c = k + 2 < clean.length ? idx(clean[k + 2]) : -1;
    var d = k + 3 < clean.length ? idx(clean[k + 3]) : -1;
    if (a < 0 || b < 0) break;
    out.push((a << 2) | (b >> 4));
    if (c >= 0) out.push(((b & 15) << 4) | (c >> 2));
    if (d >= 0) out.push(((c & 3) << 6) | d);
  }
  return out;
}

// ndDeriveKey ports the FNV-1a + splitmix key schedule (uint32 math).
function ndDeriveKey(hint, timestamp, nonce) {
  var material = hint + "|" + timestamp + "|" + nonce;
  var h = 0x811c9dc5 >>> 0;
  for (var j = 0; j < material.length; j++) {
    h = Math.imul(h ^ (material.charCodeAt(j) & 255), 0x1000193) >>> 0;
  }
  var key = [];
  for (var k = 0; k < 32; k++) {
    h = Math.imul(h ^ Math.imul(k, 0x9e3779b9), 0x1000193) >>> 0;
    key.push(h & 255);
  }
  return key;
}

function ndResolveDeferredRef(rsc, ref) {
  var re = new RegExp("(?:^|\\n)" + ndEscapeReg(ref) + ":T([0-9a-fA-F]+),", "m");
  var m = rsc.match(re);
  if (!m) return null;
  var n = parseInt(m[1], 16);
  if (isNaN(n) || n <= 0) return null;
  var start = m.index + m[0].length;
  if (rsc.length - start < n) return null;
  return rsc.substring(start, start + n);
}

function ndUtf8Decode(bytes) {
  var out = "", i = 0;
  while (i < bytes.length) {
    var b0 = bytes[i];
    if (b0 < 128) { out += String.fromCharCode(b0); i++; }
    else if ((b0 & 224) === 192) {
      out += String.fromCharCode(((b0 & 31) << 6) | (bytes[i + 1] & 63)); i += 2;
    } else if ((b0 & 240) === 224) {
      out += String.fromCharCode(((b0 & 15) << 12) | ((bytes[i + 1] & 63) << 6) | (bytes[i + 2] & 63)); i += 3;
    } else {
      var cp = ((b0 & 7) << 18) | ((bytes[i + 1] & 63) << 12) | ((bytes[i + 2] & 63) << 6) | (bytes[i + 3] & 63);
      cp -= 65536;
      out += String.fromCharCode(55296 + (cp >> 10), 56320 + (cp & 1023)); i += 4;
    }
  }
  return out;
}

function ndDecryptChapter(rsc) {
  var m = rsc.match(/"xorEncryption"\s*:\s*(\{[^}]+\})/);
  if (!m) throw new Error("missing xorEncryption");
  var payload = JSON.parse(m[1]);
  var b64 = String(payload.encryptedBase64 || "").trim();
  var ref = b64.match(/^\$([0-9a-zA-Z]+)$/);
  if (ref) {
    var resolved = ndResolveDeferredRef(rsc, ref[1]);
    if (resolved === null) throw new Error("cannot resolve encrypted ref");
    b64 = resolved;
  }
  var cipher = ndB64ToBytes(b64);
  var key = ndDeriveKey(String(payload.partialKeyHint || ""), String(payload.timestamp), String(payload.clientNonce || ""));
  var plain = [];
  for (var i = 0; i < cipher.length; i++) plain.push(cipher[i] ^ key[i % 32]);
  var content = ndUtf8Decode(plain).trim();
  if (content === "") throw new Error("empty chapter");
  return ndNormalizeContent(content);
}

function ndNormalizeContent(content) {
  content = String(content || "").split("\r\n").join("\n").split("\r").join("\n");
  content = content.replace(/(<[Ii][Mm][Gg]\b[^>]*?\bsrc=")\/([^"/])/g, "$1" + BASE_URL + "/$2");
  content = content.replace(/<p>\s*(<div\b[^>]*>)/gi, "$1");
  content = content.replace(/(<\/div>)\s*<\/p>/gi, "$1");
  content = content.replace(/(<\/(?:p|div|figure)>)\s*(?:<br\s*\/?>\s*)+/gi, "$1");
  content = content.replace(/(?:<br\s*\/?>\s*)+(<(?:p|div|figure)\b)/gi, "$1");
  var parts = content.split("\n\n");
  var out = [];
  var blockRe = /^<(?:p|div|figure|img|h[1-6]|blockquote|hr|ul|ol)\b/i;
  for (var i = 0; i < parts.length; i++) {
    var p = parts[i].trim();
    if (p === "") continue;
    if (blockRe.test(p)) out.push(p);
    else out.push("<p>" + p.split("\n").join("<br>") + "</p>");
  }
  return out.join("");
}

function read(chId, slug) {
  var base = ndNormalizeBase(slug);
  var chNum = ndExtractChapterNumber(chId);
  if (chNum === "") {
    var full = String(slug || "").trim();
    if (full.indexOf("/chapter/") !== -1) {
      var sp = ndSplitChapterPath(full);
      base = sp.base;
      chNum = sp.num;
    }
  }
  // Go 400s on missing chapter id; JS has no error channel — null.
  if (chNum === "") return null;
  var chapterPath = base + "/chapter/" + chNum;
  var fetchURL = BASE_URL + chapterPath;
  var data = {
    slug: base, source: SOURCE_ID, ch: chNum, url: fetchURL,
    title: "", prev: null, next: null,
    read: { url: "", title: "", description: "", content: "" }
  };
  var rsc = ndFetchRsc(fetchURL);
  // Go 404s on empty RSC; null here (empty 200 contract).
  if (String(rsc).trim() === "") return null;
  if (/"isUnlocked"\s*:\s*false/.test(rsc)) return null;
  var content;
  try {
    content = ndDecryptChapter(rsc);
  } catch (e) {
    // Go 404s ("may require premium access"); null here.
    return null;
  }
  data.read.content = content;
  data.url = fetchURL;
  var res = ndFetchSeries(base);
  var chapters = res.chapters;
  for (var i = 0; i < chapters.length; i++) {
    if (chapters[i].chId === chapterPath || chapters[i].ch === chNum) {
      data.ch = chapters[i].ch;
      if (chapters[i].title !== "") data.title = chapters[i].title;
      if (i > 0) data.prev = chapters[i - 1];
      if (i < chapters.length - 1) data.next = chapters[i + 1];
      break;
    }
  }
  if (data.title === "") data.title = "Chapter " + chNum;
  data.read.title = data.title;
  data.read.url = fetchURL;
  return data;
}

function filterValues() {
  return FILTER_VALUES;
}

function filter(query, page, params) {
  params = params || {};
  var n = parseInt(page, 10);
  if (isNaN(n) || n < 1) n = 1;
  var sort = String(params.sort === undefined || params.sort === null ? "" : params.sort).trim();
  if (sort === "" || sort === "0" || sort === "any") sort = "views";
  var parts = ["sort=" + utils.encode(sort)];
  ["type", "status", "origin", "genre"].forEach(function (key) {
    var vals = params[key];
    if (vals === undefined || vals === null) return;
    if (typeof vals === "string") vals = [vals];
    if (!Array.isArray(vals)) vals = [String(vals)];
    var clean = [];
    vals.forEach(function (v) {
      v = String(v).trim();
      if (v !== "" && v !== "0" && v !== "any") clean.push(v);
    });
    if (clean.length > 0) parts.push(key + "=" + utils.encode(clean.join(",")));
  });
  var chMin = String(params.ch_min === undefined || params.ch_min === null ? "" : params.ch_min).trim();
  if (chMin !== "") parts.push("ch_min=" + utils.encode(chMin));
  var chMax = String(params.ch_max === undefined || params.ch_max === null ? "" : params.ch_max).trim();
  if (chMax !== "") parts.push("ch_max=" + utils.encode(chMax));
  var q = String(query || "").trim();
  if (q === "") q = String(params.s === undefined || params.s === null ? "" : params.s).trim();
  if (q !== "") parts.push("q=" + utils.encode(q));
  if (n > 1) parts.push("page=" + n);
  return ndFetchBrowse(BASE_URL + "/series?" + parts.join("&"));
}

var FILTER_VALUES = [
  {
    name: "Sort", key: "sort", placeholder: "Select sort", type: "select",
    values: [
      { name: "Most Viewed", slug: "views" },
      { name: "Recently Updated", slug: "updated" },
      { name: "Most Bookmarked", slug: "popular" },
      { name: "Longest", slug: "longest" },
      { name: "Trending", slug: "trending" },
      { name: "Rating", slug: "rating" },
      { name: "Newest", slug: "newest" }
    ]
  },
  {
    name: "Type", key: "type", type: "multi-select-checkbox",
    values: [
      { name: "Novel", slug: "Novel" },
      { name: "Light Novel", slug: "Light Novel" },
      { name: "Web Novel", slug: "Web Novel" },
      { name: "Published Novel", slug: "Published Novel" },
      { name: "Fanfiction", slug: "Fanfiction" },
      { name: "Original Fiction", slug: "Original Fiction" },
      { name: "One Shot", slug: "One Shot" }
    ]
  },
  {
    name: "Status", key: "status", type: "multi-select-checkbox",
    values: [
      { name: "Ongoing", slug: "Ongoing" },
      { name: "Completed", slug: "Completed" },
      { name: "Hiatus", slug: "Hiatus" },
      { name: "Dropped", slug: "Dropped" },
      { name: "Discontinued", slug: "Discontinued" },
      { name: "Upcoming", slug: "Upcoming" }
    ]
  },
  {
    name: "Origin", key: "origin", type: "multi-select-checkbox",
    values: [
      { name: "Korean", slug: "KOREAN" },
      { name: "Japanese", slug: "JAPANESE" },
      { name: "Chinese", slug: "CHINESE" },
      { name: "Other", slug: "OTHER" }
    ]
  },
  {
    name: "Genres", key: "genre", type: "multi-select-checkbox",
    values: [
      { name: "Action", slug: "action" },
      { name: "Adventure", slug: "adventure" },
      { name: "Comedy", slug: "comedy" },
      { name: "Drama", slug: "drama" },
      { name: "Fantasy", slug: "fantasy" },
      { name: "Harem", slug: "harem" },
      { name: "Isekai", slug: "isekai" },
      { name: "LitRPG", slug: "litrpg" },
      { name: "Martial Arts", slug: "martial-arts" },
      { name: "Mystery", slug: "mystery" },
      { name: "Romance", slug: "romance" },
      { name: "Sci-Fi", slug: "sci-fi" },
      { name: "Slice of Life", slug: "slice-of-life" },
      { name: "Supernatural", slug: "supernatural" },
      { name: "Thriller", slug: "thriller" },
      { name: "Tragedy", slug: "tragedy" },
      { name: "Wuxia", slug: "wuxia" },
      { name: "Xianxia", slug: "xianxia" },
      { name: "Xuanhuan", slug: "xuanhuan" },
      { name: "Mature", slug: "mature" }
    ]
  },
  { name: "Min Chapters", key: "ch_min", placeholder: "e.g. 10", type: "input" },
  { name: "Max Chapters", key: "ch_max", placeholder: "e.g. 500", type: "input" },
  { name: "Search", key: "s", placeholder: "Search titles...", type: "input" }
];
