// Hentaidb plugin for Tori API (goja host).
// Ported from tori_api/controllers/hentai/hentaidb.go (CAT catalog +
// site query.js engine + murmur-style token hashes + watch extractors).
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Notes: catalog (self.CAT=...) loads from the data-cat script URL and
// is normalized + cached 30m; latest/search run the query engine
// client-side (limit default 120, cap 500). Info 404s surface as null
// and catalog failures as []/null (JS has no error channel). Studio
// prefix/substring ties may differ from Go (Go iterates a map in random
// order; JS uses insertion order). Watch mirrors the dl-o / video /
// m3u8 / iframe extractors and the verified /dl/ ladder (HEAD + cache).
// Hentaidb plugin for Tori API (goja host).
// Ported from tori_api/controllers/hentai/hentaidb.go.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Notes: catalog (self.CAT=...) loads from the data-cat script URL and
// is normalized + cached 30m; latest/search run the site's query engine
// client-side (limit default 120, cap 500). Info 404s surface as null
// and catalog failures as []/null (JS has no error channel). Studio
// prefix/substring ties may differ from Go (Go iterates a map in random
// order; JS uses insertion order). Watch mirrors the dl-o / video /
// m3u8 / iframe extractors and the verified /dl/ ladder (HEAD + cache).

var HD_B62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
var HD_TYPES = ["OVA", "Movie", "TV Series", "Web", "Other"];
var HD_STATUSES = ["Completed", "Ongoing", "Stalled"];
var HD_TK = ["", "ova", "movie", "tv", "web", "other"];
var HD_SORT_KEYS = { pop: 1, title: 1, eps: 1, runtime: 1, eplen: 1, quality: 1, subs: 1, year: 1, studio: 1 };
var HD_META = {
  "censored": [[["c", 1]], [["c", 2]]],
  "uncensored": [[["c", 2]], [["c", 1]]],
  "4k": [[["q", 2160]], null],
  "4k 48fps": [[["q", 2160], ["f48", 1]], null],
  "48fps": [[["f48", 1]], null],
  "1080p": [[["q", 1080]], null],
  "720p": [[["q", 720]], null],
  "hd": [[["q", 720]], null]
};
var HD_DL_SERVERS = [4, 7];
var HD_DL_RUNGS = [2160, 1080, 720, 480, 360];
var HD_FOLD_SRC = "[^a-z0-9]+";
var HD_PARSE_SRC = '(-?)([a-z]+):(?:"([^"]*)"|(\\S+))|"([^"]*)"|(\\S+)';
var HD_PARAM_SRC = "^(q|sort|tag|not|fq|fu|fc|fs|ft|fa|fe|fps|len|dub|studio)=";
var HD_LEAD_SRC = "^(?:v\\d+(?:\\.\\d+)?\\b|vol\\.?\\s*\\d+(?:\\.\\d+)?\\b|volume\\s*\\d+(?:\\.\\d+)?\\b|episode\\s*\\d+(?:\\.\\d+)?\\b|ep\\.?\\s*\\d+(?:\\.\\d+)?\\b|chapter\\s*\\d+(?:\\.\\d+)?\\b|ch\\.?\\s*\\d+(?:\\.\\d+)?\\b|chap\\.?\\s*\\d+(?:\\.\\d+)?\\b|\\d+(?:\\.\\d+)?\\b)\\s*[:\uff1a\\-\u2013\u2014._|\u00b7]?\\s*";
var HD_MID_SRC = "^.*?\\b(?:chapter|episode|ep\\.?)\\s*\\d+(?:\\.\\d+)?\\b\\s*[:\uff1a\\-\u2013\u2014._|\u00b7]?\\s*";

function hdFold(s) {
  return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function hdHash8(str) {
  var h1 = 0x9e3779b9, h2 = 0x85ebca6b;
  str = String(str);
  for (var i = 0; i < str.length; i++) {
    var c = str.charCodeAt(i);
    h1 = (Math.imul(h1 ^ c, 2654435761)) >>> 0;
    h2 = (Math.imul(h2 ^ c, 1597334677)) >>> 0;
  }
  h1 = (Math.imul((h1 ^ (h1 >>> 16)) >>> 0, 2246822507)) >>> 0;
  h1 = (h1 ^ (Math.imul((h2 ^ (h2 >>> 13)) >>> 0, 3266489909) >>> 0)) >>> 0;
  h2 = (Math.imul((h2 ^ (h2 >>> 16)) >>> 0, 2246822507)) >>> 0;
  h2 = (h2 ^ (Math.imul((h1 ^ (h1 >>> 13)) >>> 0, 3266489909) >>> 0)) >>> 0;
  var n = 4294967296 * (h2 & 2097151) + h1;
  var t = "";
  for (var k = 0; k < 8; k++) {
    var r = n % 62;
    t = HD_B62.charAt(r) + t;
    n = (n - r) / 62;
  }
  return t;
}

function hdStok(slug) { return hdHash8("hdb-s/" + slug); }
function hdWtok(id) { return hdHash8("hdb/" + id); }
function hdSurl(slug) { return "/s/" + hdStok(slug); }
function hdWurl(id) { return "/watch/" + hdWtok(id); }

function hdNorm(cat) {
  var c = {
    rows: [], tags: cat.tags || [], tagIdx: {}, tagFold: {},
    tagCorr: {}, spn: {}, spc: {}, bySlug: {}, byToken: {}
  };
  (cat.mig && cat.mig.t ? Object.keys(cat.mig.t) : []).forEach(function (k) {
    c.tagCorr[k] = cat.mig.t[k];
  });
  c.tags.forEach(function (t, i) {
    c.tagIdx[t] = i;
    var f = hdFold(t);
    if (f !== "" && c.tagFold[f] === undefined) c.tagFold[f] = i;
  });
  var uses = {};
  var rows = cat.rows || [];
  rows.forEach(function (o) {
    ((o.g) || []).forEach(function (k) { uses[k] = (uses[k] || 0) + 1; });
  });
  var total = rows.length;
  rows.forEach(function (o) {
    var r = {
      s: o.s || "", t: o.t || "", a: o.a || "", y: o.y || 0,
      st: "", e: o.e || 0, en: o.en || [], d: o.d || [],
      ty: "", sa: "", c: null, q: o.q || 0, f48: (o.f48 || 0) !== 0,
      u: o.u || 0, ul: o.ul || 0, dub: (o.dub || 0) !== 0,
      g: o.g || [], p: o.p || 0, k: o.k || "",
      run: 0, med: 0, tl: "", tf: "", sw: "", sp: [], x: []
    };
    if (o.st !== undefined && o.st !== null && o.st >= 0 && o.st < (cat.studios || []).length) {
      r.st = cat.studios[o.st];
    }
    if (o.ty !== undefined && o.ty !== null && o.ty >= 1 && o.ty <= HD_TYPES.length) {
      r.ty = HD_TYPES[o.ty - 1];
    }
    if (o.sa !== undefined && o.sa !== null && o.sa >= 1 && o.sa <= HD_STATUSES.length) {
      r.sa = HD_STATUSES[o.sa - 1];
    }
    if (o.c === 1) r.c = true;
    else if (o.c === 2) r.c = false;
    var known = [];
    r.d.forEach(function (x) { if (x > 0) known.push(x); });
    known.sort(function (a, b) { return a - b; });
    if (r.d.length > 0 && known.length === r.d.length) {
      known.forEach(function (x) { r.run += x; });
    }
    if (known.length > 0) {
      var m = known.length >> 1;
      if (known.length % 2 === 1) r.med = known[m];
      else r.med = (known[m - 1] + known[m]) / 2;
    }
    r.tl = r.t.toLowerCase();
    r.tf = hdFold(r.t);
    var parts = [];
    if (r.st !== "") {
      r.st.split(",").forEach(function (p) {
        if (String(p).trim() !== "") parts.push(String(p).trim());
      });
    }
    parts.forEach(function (p) {
      var f = hdFold(p);
      r.sp.push(f);
      if (f !== "" && c.spn[f] === undefined) c.spn[f] = p;
    });
    var lowerParts = parts.map(function (p) { return String(p).toLowerCase(); });
    var joined = lowerParts.join(" ");
    r.sw = " " + joined.replace(/[^a-z0-9]+/g, " ") + " " + joined;
    var x = [];
    r.g.forEach(function (k) {
      if ((uses[k] || 0) <= total / 2) x.push(k);
    });
    x.sort(function (a, b) {
      if ((uses[a] || 0) !== (uses[b] || 0)) return (uses[a] || 0) - (uses[b] || 0);
      return a - b;
    });
    if (x.length > 3) x = x.slice(0, 3);
    r.x = x;
    c.rows.push(r);
    c.bySlug[r.s] = r;
    c.byToken[hdStok(r.s)] = r;
    if (r.st !== "") c.spc[r.st] = (c.spc[r.st] || 0) + 1;
  });
  return c;
}

function hdLoad() {
  try {
    var cached = cache.get("catv1");
    if (cached && cached.rows && cached.rows.length > 0) {
      var c = {
        rows: cached.rows, tags: cached.tags || [], tagIdx: {}, tagFold: {},
        tagCorr: cached.tagCorr || {}, spn: cached.spn || {}, spc: cached.spc || {},
        bySlug: {}, byToken: {}
      };
      c.tags.forEach(function (t, i) {
        c.tagIdx[t] = i;
        var f = hdFold(t);
        if (f !== "" && c.tagFold[f] === undefined) c.tagFold[f] = i;
      });
      c.rows.forEach(function (r) {
        c.bySlug[r.s] = r;
        c.byToken[hdStok(r.s)] = r;
      });
      return c;
    }
  } catch (e) { /* no cache bridge */ }
  var home = http.get(BASE_URL + "/");
  if (!home) return null;
  var href = "";
  try {
    load(home)("script[data-cat]").each(function (i, el) {
      if (!href) href = (el.attr("data-cat") || "").trim();
    });
  } catch (e) { href = ""; }
  if (!href) return null;
  var js = http.get(BASE_URL + href);
  if (!js) return null;
  var s = String(js).trim();
  if (s.indexOf("self.CAT=") === 0) s = s.substring("self.CAT=".length);
  if (s.charAt(s.length - 1) === ";") s = s.substring(0, s.length - 1);
  var parsed;
  try {
    parsed = JSON.parse(s.trim());
  } catch (e) {
    return null;
  }
  if (!parsed || !parsed.rows || parsed.rows.length === 0) return null;
  var cat = hdNorm(parsed);
  try {
    cache.set("catv1", {
      rows: cat.rows, tags: cat.tags, tagCorr: cat.tagCorr,
      spn: cat.spn, spc: cat.spc
    }, 1800);
  } catch (e) { /* no cache bridge */ }
  return cat;
}

function hdHeld(r) {
  if (r.en && r.en.length > 0) return r.en;
  var out = [];
  for (var i = 1; i <= (r.e || 0); i++) out.push(i);
  return out;
}

function hdPoster(r) {
  var a = String(r.a || "").trim();
  if (a === "") return "";
  if (a.indexOf("/v/") === 0 || a.indexOf("/cm/") === 0) return "/i/480" + a;
  return a;
}

function hdProxyImg(raw) {
  raw = String(raw || "").trim();
  if (raw === "") return "";
  if (raw.charAt(0) === "/") raw = BASE_URL + raw;
  if (raw.indexOf("http") !== 0) return raw;
  return proxy.image(raw);
}

function hdBlank() {
  return {
    w: [], tin: [], tex: [], bad: [], q: 0, u: 0, c: 0, s: 0,
    t: 0, e: 0, f48: false, len: "", dub: false, st: "",
    sort: "pop", dir: 0
  };
}

function hdTypedTag(cat, v) {
  if (cat.tagIdx[v] !== undefined) return { k: cat.tagIdx[v], ok: true };
  var f = hdFold(v);
  if (cat.tagFold[f] !== undefined) return { k: cat.tagFold[f], ok: true };
  return { k: 0, ok: false };
}

function hdMetaFor(name) {
  if (HD_META[name] !== undefined) return { pos: HD_META[name][0], neg: HD_META[name][1], ok: true };
  return { pos: null, neg: null, ok: false };
}

function hdApplyMeta(n, pairs) {
  (pairs || []).forEach(function (p) {
    switch (p[0]) {
      case "c": n.c = p[1]; break;
      case "q": n.q = p[1]; break;
      case "f48": n.f48 = p[1] !== 0; break;
      case "u": n.u = p[1]; break;
      case "s": n.s = p[1]; break;
      case "t": n.t = p[1]; break;
      case "e": n.e = p[1]; break;
    }
  });
}

function hdAddTag(n, list, k) {
  for (var i = 0; i < n.tin.length; i++) if (n.tin[i] === k) return;
  for (var j = 0; j < n.tex.length; j++) if (n.tex[j] === k) return;
  if (list === "tex") n.tex.push(k);
  else n.tin.push(k);
}

function hdTKIndex(f) {
  for (var i = 0; i < HD_TK.length; i++) if (HD_TK[i] === f) return i;
  return 0;
}

function hdStudioOf(cat, v) {
  var f = hdFold(v);
  if (f === "") return "";
  if (cat.spn[f] !== undefined) return f;
  var best = "", bestCount = -1;
  Object.keys(cat.spn).forEach(function (k) {
    if (k.indexOf(f) === 0 && (cat.spc[cat.spn[k]] || 0) > bestCount) {
      best = k; bestCount = cat.spc[cat.spn[k]] || 0;
    }
  });
  if (best !== "") return best;
  Object.keys(cat.spn).forEach(function (k) {
    if (k.indexOf(f) >= 0 && (cat.spc[cat.spn[k]] || 0) > bestCount) {
      best = k; bestCount = cat.spc[cat.spn[k]] || 0;
    }
  });
  return best;
}

function hdParse(cat, str, baseSort, baseDir) {
  var n = hdBlank();
  if (baseSort) { n.sort = baseSort; n.dir = baseDir || 0; }
  var re = new RegExp(HD_PARSE_SRC, "gi");
  var m;
  while ((m = re.exec(String(str || ""))) !== null) {
    if (m[0] === "") break;
    var neg = m[1] === "-";
    var hasKey = !!m[2];
    var key = String(m[2] || "").toLowerCase();
    var v = m[3] !== undefined ? m[3] : m[4];
    if (hasKey) {
      var lv = String(v || "").toLowerCase();
      switch (key) {
        case "tag": {
          var tt = hdTypedTag(cat, v || "");
          if (tt.ok) hdAddTag(n, neg ? "tex" : "tin", tt.k);
          else {
            var mf = hdMetaFor(lv);
            if (mf.ok) {
              if (neg) {
                if (mf.neg == null) n.bad.push(m[0]);
                else hdApplyMeta(n, mf.neg);
              } else hdApplyMeta(n, mf.pos);
            } else n.bad.push(m[0]);
          }
          break;
        }
        case "q":
          if (neg) n.bad.push(m[0]);
          else if (/^(4k|2160p?\+?)$/i.test(lv)) n.q = 2160;
          else if (/^(1080p?\+?)$/i.test(lv)) n.q = 1080;
          else if (/^(720p?\+?)$/i.test(lv)) n.q = 720;
          else n.bad.push(m[0]);
          break;
        case "subs":
          if (neg) n.bad.push(m[0]);
          else if (/^(en|eng|english)$/i.test(lv)) n.u = 2;
          else if (lv === "any") n.u = 1;
          else n.bad.push(m[0]);
          break;
        case "type":
          if (neg) n.bad.push(m[0]);
          else if (hdTKIndex(hdFold(v || "")) > 0) n.t = hdTKIndex(hdFold(v || ""));
          else n.bad.push(m[0]);
          break;
        case "eps":
          if (neg) n.bad.push(m[0]);
          else if (/^(1|2-4|2|5\+?)$/i.test(lv)) {
            if (lv === "1") n.e = 1;
            else if (lv.charAt(0) === "5") n.e = 5;
            else n.e = 2;
          } else n.bad.push(m[0]);
          break;
        case "len":
          if (neg) n.bad.push(m[0]);
          else if (lv === "short" || lv === "mid" || lv === "long") n.len = lv;
          else n.bad.push(m[0]);
          break;
        case "studio":
          if (neg) n.bad.push(m[0]);
          else if (hdStudioOf(cat, v || "") !== "") n.st = hdStudioOf(cat, v || "");
          else n.bad.push(m[0]);
          break;
        case "sort":
          if (neg) n.bad.push(m[0]);
          else {
            var sk = lv.replace(/^-/, "");
            if (HD_SORT_KEYS[sk]) {
              n.sort = sk;
              n.dir = lv.charAt(0) === "-" ? -1 : 0;
            } else n.bad.push(m[0]);
          }
          break;
        default:
          n.bad.push(m[0]);
      }
      continue;
    }
    if (m[5] !== undefined) {
      String(m[5]).split(/\s+/).forEach(function (w) {
        if (w !== "") n.w.push(w);
      });
      continue;
    }
    var w = m[6] || "";
    var lw = String(w).toLowerCase();
    var ng = lw.length > 1 && lw.charAt(0) === "-";
    var b = ng ? lw.substring(1) : lw;
    if (b === "uncensored") n.c = ng ? 1 : 2;
    else if (b === "censored") n.c = ng ? 2 : 1;
    else if (ng) {
      var bt = hdTypedTag(cat, b);
      if (bt.ok) hdAddTag(n, "tex", bt.k);
      else n.bad.push(w);
    }
    else if (b === "4k") n.q = 2160;
    else if (b === "en") n.u = 2;
    else if (b === "48fps") n.f48 = true;
    else if (b === "dub") n.dub = true;
    else if (b === "short") n.len = "short";
    else if (b === "completed" || b === "ongoing" || b === "stalled") {
      for (var si = 0; si < HD_STATUSES.length; si++) {
        if (HD_STATUSES[si].toLowerCase() === b) n.s = si + 1;
      }
    }
    else if (new RegExp(HD_PARAM_SRC, "i").test(w)) n.bad.push(w);
    else n.w.push(w);
  }
  return n;
}

// Hentaidb part 2: query test/score/sort/run + endpoints + watch.
function hdTagWords(cat) {
  return (cat.tags || []).map(function (t) {
    var lowered = String(t).toLowerCase();
    return lowered.replace(/[^a-z0-9]+/g, " ").split(/\s+/).filter(function (x) { return x !== ""; });
  });
}

function hdTest(r, n) {
  if (n.q !== 0 && r.q < n.q) return false;
  if (n.u !== 0 && r.u < n.u) return false;
  if (n.c !== 0) {
    if (n.c === 2) { if (r.c === null || r.c !== false) return false; }
    else if (r.c === null || r.c !== true) return false;
  }
  if (n.f48 && !r.f48) return false;
  if (n.s !== 0 && r.sa !== HD_STATUSES[n.s - 1]) return false;
  if (n.t !== 0 && r.ty !== HD_TYPES[n.t - 1]) return false;
  if (n.e !== 0) {
    if (n.e === 1) { if (r.e !== 1) return false; }
    else if (n.e === 5) { if (r.e < 5) return false; }
    else if (r.e < 2 || r.e > 4) return false;
  }
  if (n.len !== "") {
    if (!r.med) return false;
    if (n.len === "short") { if (r.med >= 600) return false; }
    else if (n.len === "mid") { if (r.med < 600 || r.med > 1200) return false; }
    else { if (r.med <= 1200) return false; }
  }
  if (n.dub && !r.dub) return false;
  if (n.st !== "") {
    var found = false;
    for (var i = 0; i < (r.sp || []).length; i++) {
      if (r.sp[i] === n.st) { found = true; break; }
    }
    if (!found) return false;
  }
  for (var ti = 0; ti < n.tin.length; ti++) {
    var ok = false;
    for (var gi = 0; gi < (r.g || []).length; gi++) {
      if (r.g[gi] === n.tin[ti]) { ok = true; break; }
    }
    if (!ok) return false;
  }
  for (var xi = 0; xi < n.tex.length; xi++) {
    for (var yi = 0; yi < (r.g || []).length; yi++) {
      if (r.g[yi] === n.tex[xi]) return false;
    }
  }
  return true;
}

function hdTerm(cat, tw, r, t) {
  var idx = r.tl.indexOf(t);
  if (idx >= 0) {
    if (r.tl === t) return [100, ""];
    if (idx === 0) return [70, ""];
    if (r.tl.indexOf(" " + t) >= 0) return [50, ""];
    return [35, ""];
  }
  var f = hdFold(t);
  if (f.length > 2) {
    var fi = r.tf.indexOf(f);
    if (fi >= 0) {
      if (fi === 0) return [60, ""];
      return [30, ""];
    }
  }
  if (r.sw.indexOf(" " + t) >= 0) return [25, "Studio: " + r.st];
  if ((" " + r.k).indexOf(" " + t) >= 0 ||
      (f.length > 2 && f !== t && (" " + r.k).indexOf(" " + f) >= 0)) {
    return [25, "Also known as"];
  }
  for (var k = 0; k < (r.g || []).length; k++) {
    var kk = r.g[k];
    if (kk < 0 || kk >= tw.length) continue;
    for (var xi = 0; xi < tw[kk].length; xi++) {
      if (tw[kk][xi].indexOf(t) === 0) return [15, "Tag: " + cat.tags[kk]];
    }
  }
  return [0, ""];
}

function hdScore(cat, tw, r, ws) {
  var s = 0, why = "", skipped = 0;
  for (var i = 0; i < ws.length; i++) {
    var xw = hdTerm(cat, tw, r, ws[i]);
    if (xw[0] === 0) {
      if (ws[i].length <= 2 && ws.length > 1) { skipped++; continue; }
      return [-1, ""];
    }
    s += xw[0];
    if (why === "") why = xw[1];
  }
  if (skipped > 0 && s === 0) return [-1, ""];
  return [s, why];
}

function hdLess(a, b, sortKey) {
  switch (sortKey) {
    case "title": {
      var x = String(a.t || "").toLowerCase(), y = String(b.t || "").toLowerCase();
      return x < y ? -1 : (x > y ? 1 : 0);
    }
    case "eps": return b.e - a.e;
    case "runtime": return b.run - a.run;
    case "eplen":
      if (a.med < b.med) return -1;
      if (a.med > b.med) return 1;
      return 0;
    case "quality":
      if (a.q !== b.q) return b.q - a.q;
      if (a.f48 !== b.f48) return b.f48 ? 1 : -1;
      return 0;
    case "subs":
      if (a.ul !== b.ul) return b.ul - a.ul;
      return b.u - a.u;
    case "year": return b.y - a.y;
    case "studio": {
      var u = String(a.st || "").toLowerCase(), v = String(b.st || "").toLowerCase();
      return u < v ? -1 : (u > v ? 1 : 0);
    }
    default: return a.p - b.p;
  }
}

function hdUnknown(r, sortKey) {
  switch (sortKey) {
    case "pop": return r.p === 0;
    case "runtime": return r.run === 0;
    case "eplen": return r.med === 0;
    case "quality": return r.q === 0;
    case "subs": return r.ul === 0;
    case "year": return r.y === 0;
    case "studio": return r.st === "";
    default: return false;
  }
}

function hdSortRows(rows, sortKey, dir) {
  var out = rows.slice();
  var m = dir !== 0 ? -1 : 1;
  out.sort(function (a, b) {
    var ua = hdUnknown(a, sortKey), ub = hdUnknown(b, sortKey);
    if (ua !== ub) return ub ? -1 : 1;
    var v = hdLess(a, b, sortKey);
    if (m < 0) v = -v;
    if (v !== 0) return v < 0 ? -1 : 1;
    var x = String(a.t || "").toLowerCase(), y = String(b.t || "").toLowerCase();
    if (x !== y) return x < y ? -1 : 1;
    if (a.s === b.s) return 0;
    return a.s < b.s ? -1 : 1;
  });
  return out;
}

function hdRun(cat, n) {
  var tw = hdTagWords(cat);
  var sortKey = HD_SORT_KEYS[n.sort] ? n.sort : "pop";
  var ws = [];
  (n.w || []).forEach(function (w) {
    if (String(w).trim() !== "") ws.push(String(w).toLowerCase());
  });
  var out = [];
  hdSortRows(cat.rows, sortKey, n.dir).forEach(function (r) {
    if (!hdTest(r, n)) return;
    var sc = hdScore(cat, tw, r, ws);
    if (sc[0] >= 0) out.push({ r: r, s: sc[0] });
  });
  if (ws.length > 0) {
    out.sort(function (a, b) { return b.s - a.s; });
  }
  return out.map(function (o) { return o.r; });
}

function hdDisplayTitle(t) {
  return String(t || "").trim().replace(/^#+/, "").trim();
}

function hdToLatest(r) {
  var slug = hdSurl(r.s);
  return {
    title: hdDisplayTitle(r.t), source: SOURCE_ID,
    img: hdProxyImg(hdPoster(r)), slug: slug, url: BASE_URL + slug
  };
}

function hdFindRow(cat, slug) {
  slug = String(slug || "").trim();
  if (slug.indexOf(BASE_URL) === 0) slug = slug.substring(BASE_URL.length);
  if (slug.indexOf("/s/") === 0) slug = slug.substring(3);
  if (cat.byToken[slug] !== undefined) return cat.byToken[slug];
  if (cat.bySlug[slug] !== undefined) return cat.bySlug[slug];
  return null;
}

function hdPageLimit(page, limit, defLimit) {
  var p = parseInt(String(page || "").trim(), 10);
  if (isNaN(p) || p < 1) p = 1;
  var lim = parseInt(String(limit === undefined || limit === null ? "" : limit).trim(), 10);
  if (isNaN(lim) || lim <= 0) lim = defLimit;
  if (lim > 500) lim = 500;
  return [p, lim];
}

function hdBaseSort(sortParam) {
  var sp = String(sortParam || "").trim();
  if (sp === "") return ["pop", 0];
  var dir = 0, key = sp;
  if (key.charAt(0) === "-") { dir = -1; key = key.substring(1); }
  if (!HD_SORT_KEYS[key]) return ["pop", 0];
  return [key, dir];
}

function hdPaginate(rows, page, limit) {
  var from = (page - 1) * limit;
  if (from >= rows.length) return [];
  var to = from + limit;
  if (to > rows.length) to = rows.length;
  return rows.slice(from, to);
}

function latest(page, sort, limit) {
  var cat = hdLoad();
  if (!cat) return [];
  var pl = hdPageLimit(page, limit, 120);
  var bs = hdBaseSort(sort);
  var n = hdBlank();
  n.sort = bs[0]; n.dir = bs[1];
  return hdPaginate(hdRun(cat, n), pl[0], pl[1]).map(hdToLatest);
}

function search(query, page, sort, limit) {
  var cat = hdLoad();
  if (!cat) return [];
  var pl = hdPageLimit(page, limit, 120);
  var bs = hdBaseSort(sort);
  var n = hdParse(cat, query, bs[0], bs[1]);
  return hdPaginate(hdRun(cat, n), pl[0], pl[1]).map(hdToLatest);
}

function hdStripTitle(title) {
  var leadRe = new RegExp(HD_LEAD_SRC, "i");
  var midRe = new RegExp(HD_MID_SRC, "i");
  var t = String(title || "").trim();
  for (;;) {
    var rest = t.replace(midRe, "");
    rest = rest.replace(leadRe, "");
    rest = rest.replace(/^[ \t:\uff1a\-\u2013\u2014._|\u00b7]+/, "").trim();
    if (rest === t) break;
    t = rest;
  }
  return t.trim();
}

function info(slug) {
  slug = String(slug || "");
  var cat = hdLoad();
  if (!cat) return null;
  var r = hdFindRow(cat, slug);
  if (!r) return null;
  var canon = hdSurl(r.s);
  var year = r.y ? String(r.y) : "";
  var status = r.sa || "Completed";
  var data = {
    title: hdDisplayTitle(r.t), slug: canon, img: hdProxyImg(hdPoster(r)),
    url: BASE_URL + canon, year: year, rating: "N/A", type: r.ty || "",
    creator: r.st || "", source: SOURCE_ID, alternativeTitle: "",
    status: status, desc: "", tags: [], episodes: [],
    totalEpisodes: r.e || 0, totalPages: 1, currentPage: 1
  };
  (r.g || []).forEach(function (k) {
    if (k < 0 || k >= cat.tags.length) return;
    data.tags.push({ name: cat.tags[k], slug: cat.tags[k] });
  });
  hdHeld(r).forEach(function (num) {
    var epID = r.s + "~" + num;
    data.episodes.push({
      ep: String(num), title: "", by: "", createdAt: "",
      epId: epID, url: BASE_URL + hdWurl(epID)
    });
  });
  data.episodes.sort(function (a, b) {
    return (parseInt(b.ep, 10) || 0) - (parseInt(a.ep, 10) || 0);
  });
  var body = http.get(BASE_URL + canon);
  if (body) {
    try {
      load(body)("#syn p, .syn p").each(function (i, el) {
        if (data.desc !== "") return;
        var t = (el.text() || "").trim();
        if (t !== "") data.desc = t;
      });
    } catch (e) { /* keep */ }
  }
  return data;
}

function hdGuessQuality(raw) {
  var lower = String(raw || "").toLowerCase();
  var qs = ["2160", "1080", "720", "480", "360"];
  for (var i = 0; i < qs.length; i++) {
    if (lower.indexOf(qs[i]) >= 0) return qs[i] + "p";
  }
  var m = lower.match(/(\d{3,4})p/);
  if (m) return m[1] + "p";
  return "Auto";
}

function hdVerifyDl(fileUrl) {
  var key = "dl:" + fileUrl;
  try {
    var cached = cache.get(key);
    if (cached && cached.v !== undefined) {
      var sv = Number(cached.v);
      return [sv, sv >= 0];
    }
  } catch (e) { /* no cache bridge */ }
  var size = -1, ok = false;
  try {
    var res = http.fetch(fileUrl, {
      method: "HEAD", headers: { "Referer": BASE_URL + "/" }
    });
    if (res && res.status === 200) {
      var len = parseInt((res.headers && res.headers["content-length"]) || "", 10);
      var ct = String((res.headers && res.headers["content-type"]) || "").toLowerCase();
      if (!isNaN(len) && len > 0 &&
          (ct === "" || ct.indexOf("video") >= 0 || ct.indexOf("octet-stream") >= 0)) {
        size = len; ok = true;
      }
    }
  } catch (e) { size = -1; ok = false; }
  try {
    cache.set(key, { v: ok ? size : -1 }, ok ? 86400 : 300);
  } catch (e) { /* no cache bridge */ }
  return [size, ok];
}

function hdDirectStreams(slug, ep, bestQ) {
  var streams = [];
  HD_DL_RUNGS.forEach(function (rung) {
    if (bestQ > 0 && rung > bestQ) return;
    var epStr = ep < 10 ? "0" + ep : String(ep);
    var name = "ep" + epStr + "-" + rung + "p.mp4";
    for (var si = 0; si < HD_DL_SERVERS.length; si++) {
      var srv = HD_DL_SERVERS[si];
      var fileUrl = BASE_URL + "/dl/" + srv + "/" + slug + "/" + name;
      var vr = hdVerifyDl(fileUrl);
      if (!vr[1]) continue;
      var label = rung + "p";
      var nm = "Hentaidb " + label + " \u00b7 Server " + srv;
      if (vr[0] > 0) nm += " \u00b7 " + Math.floor(vr[0] / 1000000) + " MB";
      streams.push({ url: fileUrl, name: nm, quality: label, type: "mp4" });
      break;
    }
  });
  return streams;
}

function hdExtractStreams(doc, data, isTop) {
  doc("a.dl-o[href]").each(function (i, s) {
    var href = (s.attr("href") || "").trim();
    if (href === "") return;
    if (href.charAt(0) === "/") href = BASE_URL + href;
    var quality = (s.find(".r").first().text() || "").trim();
    if (quality === "") quality = hdGuessQuality(href);
    var meta = (s.find(".c").first().text() || "").trim();
    var size = (s.find(".sz").first().text() || "").trim();
    var nm = "Hentaidb " + quality;
    if (meta !== "") nm += " \u00b7 " + meta.split(/\s+/).join(" ");
    if (size !== "") nm += " \u00b7 " + size.split(/\s+/).join(" ");
    data.streams.push({
      url: href, name: nm, quality: quality,
      type: href.indexOf(".m3u8") >= 0 ? "m3u8" : "mp4"
    });
  });
  if (data.title === "") {
    var h1 = "";
    try { h1 = (doc("h1").first().text() || "").trim(); } catch (e) { h1 = ""; }
    if (h1 !== "") data.title = hdStripTitle(h1);
  }
  if (data.thumbnail === "") {
    var og = "";
    try { og = doc('meta[property="og:image"]').attr("content") || ""; } catch (e) { og = ""; }
    if (og.trim() !== "") data.thumbnail = proxy.image(og.trim());
  }
  doc("video source[src], video[src]").each(function (i, s) {
    var src = (s.attr("src") || "").trim();
    if (src === "") return;
    if (src.charAt(0) === "/") src = BASE_URL + src;
    if (src.indexOf(".m3u8") >= 0) {
      var ex = null;
      try { ex = proxy.video("m3u8", src, { referer: BASE_URL + "/" }); } catch (e) { ex = null; }
      ((ex && ex.source) || []).forEach(function (v) {
        data.streams.push({
          url: v.url || "", name: v.name || "",
          quality: v.quality || "", type: v.type || ""
        });
      });
      return;
    }
    data.streams.push({
      url: src, name: "Hentaidb " + hdGuessQuality(src),
      quality: hdGuessQuality(src), type: "mp4"
    });
  });
  var html = "";
  try { html = doc("html").html() || ""; } catch (e) { html = ""; }
  var m3u8Re = /["'](https?:\/\/[^"']+\.m3u8[^"']*)["']/g;
  var mm;
  while ((mm = m3u8Re.exec(html)) !== null) {
    var ex2 = null;
    try { ex2 = proxy.video("m3u8", mm[1], { referer: BASE_URL + "/" }); } catch (e) { ex2 = null; }
    ((ex2 && ex2.source) || []).forEach(function (v) {
      data.streams.push({
        url: v.url || "", name: v.name || "",
        quality: v.quality || "", type: v.type || ""
      });
    });
  }
  var fileRe = /(?:file|source)\s*:\s*["']([^"']+\.(?:mp4|webm)[^"']*)["']/g;
  var mf;
  while ((mf = fileRe.exec(html)) !== null) {
    var fsrc = mf[1];
    if (fsrc.charAt(0) === "/") fsrc = BASE_URL + fsrc;
    data.streams.push({
      url: fsrc, name: "Hentaidb " + hdGuessQuality(fsrc),
      quality: hdGuessQuality(fsrc), type: "mp4"
    });
  }
  doc("track[kind]").each(function (i, s) {
    var kind = String(s.attr("kind") || "").toLowerCase().trim();
    if (kind !== "subtitles" && kind !== "captions") return;
    var tsrc = (s.attr("src") || "").trim();
    if (tsrc === "") return;
    if (tsrc.charAt(0) === "/") tsrc = BASE_URL + tsrc;
    var label = (s.attr("label") || "").trim();
    if (label === "") label = (s.attr("srclang") || "en").trim();
    data.subtitles.push({ name: label, url: tsrc, lang: label });
  });
}

function watch(epId, slugParam) {
  var id = String(epId || "").trim();
  if (id === "") id = String(slugParam || "").trim();
  var watchPath = id;
  var cat = null;
  try { cat = hdLoad(); } catch (e) { cat = null; }
  if (id.indexOf("/watch/") === 0) {
    watchPath = id;
  } else if (id.indexOf("~") >= 0) {
    var bare = id;
    if (bare.indexOf(BASE_URL) === 0) bare = bare.substring(BASE_URL.length);
    watchPath = hdWurl(bare);
  } else if (id.indexOf("/s/") === 0 || id.length === 8) {
    if (cat) {
      var rr = hdFindRow(cat, id);
      if (rr) {
        var held = hdHeld(rr);
        var epID = rr.s + "~" + held[held.length - 1];
        watchPath = hdWurl(epID);
        id = epID;
      } else {
        watchPath = BASE_URL + id;
      }
    }
  }
  var url = watchPath;
  if (url.indexOf("http") !== 0) url = BASE_URL + watchPath;
  var dlRow = null, dlSlug = "", dlEp = 0, dlBestQ = 0;
  if (cat) {
    var cut = id.lastIndexOf("~");
    if (cut >= 0) {
      var fr = hdFindRow(cat, id.substring(0, cut));
      if (fr) {
        dlRow = fr; dlSlug = fr.s;
        dlEp = parseInt(id.substring(cut + 1), 10) || 0;
        dlBestQ = fr.q || 0;
      }
    } else {
      var fr2 = hdFindRow(cat, id);
      if (fr2) {
        dlRow = fr2; dlSlug = fr2.s;
        var held2 = hdHeld(fr2);
        dlEp = held2[held2.length - 1];
        dlBestQ = fr2.q || 0;
      }
    }
  }
  if (!dlRow && dlSlug === "") {
    var cut2 = id.lastIndexOf("~");
    if (cut2 >= 0) {
      dlSlug = id.substring(0, cut2).trim();
      dlEp = parseInt(id.substring(cut2 + 1).trim(), 10) || 0;
    }
  }
  var data = {
    title: "", slug: String(slugParam || ""), url: url, thumbnail: "",
    source: SOURCE_ID, streams: [], subtitles: []
  };
  var body = http.get(url);
  if (body) {
    var doc = load(body);
    hdExtractStreams(doc, data, true);
    if (data.streams.length === 0) {
      var frames = [];
      try {
        doc("iframe[src]").each(function (i, s) {
          frames.push((s.attr("src") || "").trim());
        });
      } catch (e) { frames = []; }
      for (var fi = 0; fi < frames.length; fi++) {
        if (data.streams.length !== 0) break;
        var fsrc = frames[fi];
        var lower = fsrc.toLowerCase();
        if (lower.indexOf("player") < 0 && lower.indexOf("embed") < 0 &&
            lower.indexOf("video") < 0 && lower.indexOf("stream") < 0) continue;
        if (fsrc.charAt(0) === "/") fsrc = BASE_URL + fsrc;
        var ebody = http.get(fsrc);
        if (!ebody) continue;
        try {
          hdExtractStreams(load(ebody), data, false);
        } catch (e) { /* keep */ }
      }
    }
  }
  if (data.streams.length === 0 && dlSlug !== "" && dlEp > 0) {
    data.streams = hdDirectStreams(dlSlug, dlEp, dlBestQ);
  }
  if (dlRow) {
    if (data.title === "") data.title = hdDisplayTitle(dlRow.t);
    if (data.thumbnail === "") data.thumbnail = hdProxyImg(hdPoster(dlRow));
  }
  return data;
}
