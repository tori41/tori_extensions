// MissAv plugin for Tori API (goja host).
// Ported from tori_api/controllers/jav/missav.go.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, cf, utils, log.
//
// Notes: three mirrors fail over on Cloudflare-challenge bodies (first
// 4096 chars); all-challenged yields null (Go 503s — JS has no error
// channel). CF sessions auto-inject; explicit Referer/Origin per mirror
// (verbatim). Watch unpacks packed eval scripts via the host unpack
// bridge and maps variants through proxy.video m3u8. Search falls back
// to the Recombee JSON API (HMAC via host bridge) when the site serves
// its recommend placeholder.

var MV_MIRRORS = ["https://missav.live", "https://missav.ai", "https://missav.ws"];
var MV_API = "https://client-rapi-missav.recombee.com";
var MV_TOKEN = "Ikkg568nlM51RHvldlPvc2GzPE9R4XGzaH9Qj4zK9npbbbTly1gj9K4mgRn0QlV";
var MV_COUNT = 24;
var MV_DATE_RE = /\d{4}-\d{2}-\d{2}/;

function mvOpts(base) {
  return {
    headers: { "Referer": base + "/", "Origin": base }
  };
}

function mvBlocked(body) {
  var s = String(body || "").substring(0, 4096);
  return s.indexOf("Just a moment") >= 0 ||
    s.indexOf("challenge-platform") >= 0 ||
    s.indexOf("__cf_chl_") >= 0;
}

function mvFetch(url, base) {
  var res = http.fetch(url, mvOpts(base));
  if (!res || res.status === 0) return { body: "", challenged: false, failed: true };
  var body = res.body || "";
  if (mvBlocked(body)) return { body: body, challenged: true, failed: false };
  return { body: body, challenged: false, failed: false };
}

function mvProxyImage(base, raw) {
  raw = String(raw || "").trim();
  if (raw === "") return "";
  return proxy.image(raw, base + "/", "missav");
}

function mvThumb(el, base) {
  var link = el.find("a.text-secondary");
  try {
    if (link.length() === 0) link = el.find("div.truncate > a");
  } catch (e) { /* keep */ }
  var title = "";
  var href = "";
  try {
    title = (link.first().text() || "").trim();
    href = (link.first().attr("href") || "").trim();
  } catch (e) { title = ""; href = ""; }
  if (title === "" || href === "") return null;
  var img = "";
  try {
    img = (el.find("img").first().attr("data-src") || "").trim();
    if (img === "") img = (el.find("img").first().attr("src") || "").trim();
  } catch (e) { img = ""; }
  var slug = href, fullURL = href;
  if (href.indexOf("http") === 0) {
    var matched = false;
    for (var i = 0; i < MV_MIRRORS.length; i++) {
      if (href.indexOf(MV_MIRRORS[i]) === 0) {
        slug = href.substring(MV_MIRRORS[i].length);
        matched = true;
        break;
      }
    }
    if (!matched) {
      var qm = href.indexOf("?");
      var path = qm >= 0 ? href.substring(0, qm) : href;
      var pm = path.match(/^[a-z]+:\/\/[^\/]+(\/.*)$/i);
      slug = pm ? pm[1] : path;
      if (qm >= 0) slug += href.substring(qm);
    }
    fullURL = href;
  } else {
    if (slug.charAt(0) !== "/") slug = "/" + slug;
    fullURL = base + slug;
  }
  return {
    title: title, source: SOURCE_ID, img: mvProxyImage(base, img),
    slug: slug, url: fullURL
  };
}

function mvCards(body, base) {
  var out = [];
  if (!body) return out;
  load(body)("div.thumbnail").each(function (i, el) {
    var item = null;
    try { item = mvThumb(el, base); } catch (e) { item = null; }
    if (item) out.push(item);
  });
  return out;
}

function mvRelative(dateStr) {
  if (!dateStr) return "";
  var t = Date.parse(String(dateStr));
  if (isNaN(t)) return String(dateStr);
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

function mvInfoGet(doc, part) {
  var out = [];
  try {
    doc('div.text-secondary > a[href*="' + part + '"]').each(function (i, a) {
      var t = (a.text() || "").trim();
      if (t !== "") out.push(t);
    });
  } catch (e) { /* keep */ }
  return out;
}

function mvStripID(id) {
  return String(id || "").toLowerCase().replace(/-(uncensored-leak|chinese-subtitle|english-subtitle)/gi, "");
}

function mvPathEscape(s) {
  // Go url.PathEscape for a path segment: everything except
  // [A-Za-z0-9-_.~$&+=:@] becomes %XX (UTF-8).
  var out = "";
  var enc = encodeURIComponent(String(s || "")).replace(/[!'()*]/g, function (c) {
    return "%" + c.charCodeAt(0).toString(16).toUpperCase();
  });
  var i = 0;
  while (i < enc.length) {
    var c = enc.charAt(i);
    if (c === "%" && i + 2 < enc.length) {
      var hex = enc.substring(i + 1, i + 3);
      var chr = String.fromCharCode(parseInt(hex, 16));
      if ("$&+=:@".indexOf(chr) >= 0) {
        out += chr;
        i += 3;
        continue;
      }
      out += enc.substring(i, i + 3);
      i += 3;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

function mvUuid() {
  function h(n) {
    var s = "";
    for (var i = 0; i < n; i++) s += "0123456789abcdef".charAt(Math.floor(Math.random() * 16));
    return s;
  }
  return h(8) + "-" + h(4) + "-4" + h(3) + "-" + "89ab".charAt(Math.floor(Math.random() * 4)) + h(3) + "-" + h(12);
}

function mvHmacSign(path) {
  var sig = "";
  try { sig = utils.hmacSha1(MV_TOKEN, path); } catch (e) { sig = ""; }
  return path + "&frontend_sign=" + sig;
}

function mvPostJSON(fullURL, payload) {
  var res = http.fetch(fullURL, {
    method: "POST",
    body: JSON.stringify(payload),
    headers: {
      "Content-Type": "application/json",
      "Referer": MV_MIRRORS[0] + "/",
      "Origin": MV_MIRRORS[0]
    }
  });
  if (!res || res.status < 200 || res.status >= 300 || !res.body) return null;
  try {
    return JSON.parse(res.body);
  } catch (e) {
    return null;
  }
}

function mvMapRecomms(recomms) {
  var out = [];
  (recomms || []).forEach(function (r) {
    var vals = r.values || {};
    if (vals.dm === undefined || vals.dm === null) return;
    if (!vals.title_en) return;
    var stripped = mvStripID(r.id || "");
    if (stripped === "") return;
    var slug = (vals.dm === 0) ? ("/en/" + (r.id || "")) : ("/dm" + vals.dm + "/en/" + (r.id || ""));
    var cover = "https://fourhoi.com/" + stripped + "/cover-t.jpg";
    out.push({
      title: (String(stripped).toUpperCase() + " " + vals.title_en).trim(),
      source: SOURCE_ID,
      img: mvProxyImage(MV_MIRRORS[0], cover),
      slug: slug,
      url: MV_MIRRORS[0] + slug
    });
  });
  return out;
}

function mvFallbackSearch(query, page) {
  var p = parseInt(page, 10);
  if (isNaN(p) || p < 1) p = 1;
  var searchPath = "/missav-default/search/users/" + mvUuid() + "/items/?frontend_timestamp=" + Date.now();
  var sres = mvPostJSON(MV_API + mvHmacSign(searchPath), {
    count: MV_COUNT, scenario: "search", searchQuery: String(query || ""),
    returnProperties: true, includedProperties: ["title_en", "dm"], cascadeCreate: true
  });
  if (!sres) return null;
  if (p === 1) return mvMapRecomms(sres.recomms);
  var recommId = sres.recommId || "";
  var last = [];
  for (var i = 1; i < p; i++) {
    if (recommId === "") break;
    var rp = "/missav-default/recomms/next/items/" + recommId + "?frontend_timestamp=" + Date.now();
    var rr = mvPostJSON(MV_API + mvHmacSign(rp), { count: MV_COUNT, cascadeCreate: true });
    if (!rr) return null;
    if (rr.recommId) recommId = rr.recommId;
    last = rr.recomms || [];
  }
  return mvMapRecomms(last);
}

function latest(page) {
  var p = String(page || "").trim();
  if (p === "" || p === "0") p = "1";
  var blocked = false;
  for (var i = 0; i < MV_MIRRORS.length; i++) {
    var r = mvFetch(MV_MIRRORS[i] + "/en/new?page=" + p, MV_MIRRORS[i]);
    if (r.failed) return [];
    if (r.challenged) { blocked = true; continue; }
    return mvCards(r.body, MV_MIRRORS[i]);
  }
  return blocked ? null : [];
}

function search(query, page) {
  var p = String(page || "").trim();
  if (p === "" || p === "0") p = "1";
  var pi = parseInt(p, 10);
  if (isNaN(pi) || pi < 1) pi = 1;
  var s = String(query || "").trim();
  var blocked = false;
  for (var i = 0; i < MV_MIRRORS.length; i++) {
    var r = mvFetch(MV_MIRRORS[i] + "/en/search/" + mvPathEscape(s) + "?page=" + pi, MV_MIRRORS[i]);
    if (r.failed) return [];
    if (r.challenged) { blocked = true; continue; }
    var isRecommend = false;
    try {
      if (load(r.body)("div[x-data*=handleRecommendResponse]").length() > 0) isRecommend = true;
    } catch (e) { isRecommend = false; }
    var items = mvCards(r.body, MV_MIRRORS[i]);
    if (isRecommend && items.length === 0 && s !== "") {
      var fb = null;
      try { fb = mvFallbackSearch(s, pi); } catch (e) { fb = null; }
      if (fb && fb.length > 0) return fb;
    }
    return items;
  }
  if (blocked && s !== "") {
    var fb2 = null;
    try { fb2 = mvFallbackSearch(s, pi); } catch (e) { fb2 = null; }
    if (fb2 && fb2.length > 0) return fb2;
    return null;
  }
  return [];
}

function info(slug) {
  slug = String(slug || "");
  var rawSlug = slug;
  var blocked = false;
  for (var i = 0; i < MV_MIRRORS.length; i++) {
    var base = MV_MIRRORS[i];
    var s2 = slug;
    if (s2.charAt(0) !== "/") s2 = "/" + s2;
    var r = mvFetch(base + s2, base);
    if (r.challenged) { blocked = true; continue; }
    var data = {
      title: "", slug: rawSlug, img: "", url: base + s2, year: "", rating: "N/A",
      type: "", creator: "N/A", source: SOURCE_ID, alternativeTitle: "",
      status: "Completed", desc: "", tags: [], episodes: [],
      totalEpisodes: 0, totalPages: 0, currentPage: 0
    };
    if (r.body) {
      var doc = load(r.body);
      data.title = (doc("h1.text-base").first().text() || "").trim();
      if (data.title === "") data.title = (doc("h1").first().text() || "").trim();
      var poster = "";
      try {
        poster = (doc("video.player").first().attr("data-poster") || "").trim();
        if (poster === "") poster = (doc('meta[property="og:image"]').first().attr("content") || "").trim();
      } catch (e) { poster = ""; }
      data.img = mvProxyImage(base, poster);
      var jpTitle = "";
      doc("div.text-secondary").each(function (a, div) {
        div.find("span").each(function (b, sp) {
          if (String(sp.text() || "").trim().toLowerCase() === "title") {
            var nx = null;
            try { nx = sp.next(); } catch (e) { nx = null; }
            if (nx) {
              var t = "";
              try { t = (nx.text() || "").trim(); } catch (e) { t = ""; }
              if (t !== "") jpTitle = t;
            }
          }
        });
      });
      data.alternativeTitle = jpTitle;
      var parts = [];
      var mb1 = "";
      try { mb1 = (doc("div.mb-1").first().text() || "").trim(); } catch (e) { mb1 = ""; }
      if (mb1 !== "") parts.push(mb1);
      mvInfoGet(doc, "/labels/").forEach(function (l) { parts.push("Label: " + l); });
      var seriesList = mvInfoGet(doc, "/series/");
      if (seriesList.length > 0) parts.push("Series: " + seriesList.join(", "));
      doc("div.text-secondary").each(function (a, div) {
        var hasA = false, hasSpan = false;
        try { hasA = div.find("a").length() > 0; } catch (e) { hasA = false; }
        try { hasSpan = div.find("span").length() > 0; } catch (e) { hasSpan = false; }
        if (!hasA && hasSpan) {
          var t = "";
          try { t = (div.text() || "").trim(); } catch (e) { t = ""; }
          if (t !== "") parts.push(t);
        }
      });
      data.desc = parts.join("\n").trim();
      var creators = mvInfoGet(doc, "/directors/").concat(mvInfoGet(doc, "/makers/"));
      if (creators.length > 0) data.creator = creators.join(", ");
      mvInfoGet(doc, "/genres/").forEach(function (g) {
        data.tags.push({ name: g, slug: g });
      });
      var year = "";
      doc("div.text-secondary").each(function (a, div) {
        var txt = "";
        try { txt = div.text() || ""; } catch (e) { txt = ""; }
        if (txt.toLowerCase().indexOf("release date") >= 0) {
          var m = txt.match(MV_DATE_RE);
          if (m) year = m[0];
        }
      });
      if (year === "") {
        var rd = "";
        try { rd = doc("span:contains('Release date:')").next().text() || ""; } catch (e) { rd = ""; }
        var m2 = String(rd).trim().match(MV_DATE_RE);
        if (m2) year = m2[0];
      }
      data.year = year;
      var createdAt = year;
      if (year !== "") createdAt = mvRelative(year);
      var thumbs = "";
      try { thumbs = (doc("button#thumbs_up").first().text() || "").trim(); } catch (e) { thumbs = ""; }
      if (thumbs !== "") data.rating = thumbs;
      var epTitle = data.title !== "" ? data.title : "Episode";
      data.episodes.push({
        ep: "1", title: epTitle, by: data.creator, createdAt: createdAt,
        epId: rawSlug, url: base + s2
      });
      data.totalEpisodes = data.episodes.length;
      data.totalPages = 1;
      data.currentPage = 1;
    }
    return data;
  }
  return null; // unreachable; all-challenged surfaces as null (Go 503s)
}

function mvExtractEval(text) {
  var marker = "eval(function(p,a,c,k,e,d)";
  var start = String(text || "").indexOf(marker);
  if (start < 0) return String(text || "");
  var depth = 0, quote = null, escaped = false;
  for (var i = start + 4; i < text.length; i++) {
    var ch = text.charAt(i);
    if (quote) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") quote = ch;
    else if (ch === "(") depth++;
    else if (ch === ")") {
      depth--;
      if (depth === 0) return text.substring(start, i + 1);
    }
  }
  return text.substring(start);
}

function watch(epId, slugParam) {
  var slug = String(slugParam || "");
  if (slug === "") slug = String(epId || "");
  var rawSlug = slug;
  var blocked = false;
  for (var mi = 0; mi < MV_MIRRORS.length; mi++) {
    var base = MV_MIRRORS[mi];
    var s2 = slug;
    if (s2.charAt(0) !== "/") s2 = "/" + s2;
    var r = mvFetch(base + s2, base);
    if (r.challenged) { blocked = true; continue; }
    var data = {
      title: "", slug: rawSlug, url: base + s2, thumbnail: "",
      source: SOURCE_ID, streams: [], subtitles: []
    };
    if (r.body) {
      var doc = load(r.body);
      data.title = (doc("h1.text-base").first().text() || "").trim();
      if (data.title === "") data.title = (doc("h1").first().text() || "").trim();
      var poster = "";
      try {
        poster = (doc("video.player").first().attr("data-poster") || "").trim();
        if (poster === "") poster = (doc('meta[property="og:image"]').first().attr("content") || "").trim();
      } catch (e) { poster = ""; }
      data.thumbnail = mvProxyImage(base, poster);
      var masters = [];
      var seen = {};
      var srcRe = /source\s*=\s*"([^"]+)"/g;
      var srcReS = /source\s*=\s*'([^']+)'/g;
      var urlRe = /https?:\/\/[^\s'"\\]+\.m3u8[^\s'"\\]*/g;
      doc("script").each(function (i, s) {
        var text = "";
        try { text = s.text() || ""; } catch (e) { text = ""; }
        if (text.indexOf("function(p,a,c,k,e,d)") < 0) return;
        var unpacked = "";
        try { unpacked = utils.unpack(mvExtractEval(text)); } catch (e) { unpacked = ""; }
        try { log.info("MVDBG unpackedLen=" + unpacked.length + " head=" + unpacked.substring(0, 80)); } catch (e) {}
        try { unpacked = utils.unpack(mvExtractEval(text)); } catch (e) { unpacked = ""; }
        if (unpacked === "") {
          try { unpacked = utils.unpack(text); } catch (e) { unpacked = ""; }
        }
        if (unpacked === "") unpacked = text;
        var m, found = false;
        srcRe.lastIndex = 0;
        while ((m = srcRe.exec(unpacked)) !== null) {
          if (!seen[m[1]]) { seen[m[1]] = true; masters.push(m[1]); }
          found = true;
        }
        if (!found) {
          srcReS.lastIndex = 0;
          while ((m = srcReS.exec(unpacked)) !== null) {
            if (!seen[m[1]]) { seen[m[1]] = true; masters.push(m[1]); }
          }
        }
        if (masters.length === 0) {
          urlRe.lastIndex = 0;
          while ((m = urlRe.exec(unpacked)) !== null) {
            if (!seen[m[0]]) { seen[m[0]] = true; masters.push(m[0]); }
          }
        }
      });
      masters.forEach(function (master) {
        var streams = [];
        try {
          var ex = proxy.video("m3u8", master, { referer: base + "/" });
          streams = (ex && ex.source) || [];
        } catch (e) { streams = []; }
        if (streams.length === 0 && master.indexOf(".m3u8") >= 0) {
          streams = [{ url: master, quality: "Auto", type: "m3u8" }];
        }
        streams.forEach(function (v) {
          var q = v.quality || "";
          if (q === "" || q === "Auto") q = "default";
          data.streams.push({
            url: proxy.m3u8(v.url || "", base + "/"),
            name: "MissAV",
            quality: q,
            type: "m3u8"
          });
        });
      });
    }
    if (data.title !== "" || data.streams.length > 0) return data;
    return data;
  }
  return null; // unreachable; all-challenged surfaces as null (Go 503s)
}

function filterValues() {
  return [
    { name: "Search", key: "s", type: "input", placeholder: "Search videos..." },
    {
      name: "Sort by", key: "sort", type: "select",
      values: [
        { name: "Default", slug: "0" },
        { name: "Release date", slug: "released_at" },
        { name: "Recent update", slug: "published_at" },
        { name: "Today views", slug: "today_views" },
        { name: "Weekly views", slug: "weekly_views" },
        { name: "Monthly views", slug: "monthly_views" },
        { name: "Total views", slug: "views" }
      ]
    },
    {
      name: "Genre", key: "genre", type: "select",
      values: [
        { name: "Any", slug: "0" },
        { name: "Uncensored Leak", slug: "en/uncensored-leak" },
        { name: "Amateur", slug: "en/genres/Amateur" },
        { name: "Anal Sex", slug: "en/genres/Anal%20Sex" },
        { name: "Big Breasts", slug: "en/genres/Big%20Breasts" },
        { name: "Bukkake", slug: "en/genres/Bukkake" },
        { name: "Cosplay", slug: "en/genres/Cosplay" },
        { name: "Creampie", slug: "en/genres/Creampie" },
        { name: "Documentary", slug: "en/genres/Documentary" },
        { name: "Exclusive", slug: "en/genres/Exclusive" },
        { name: "Fetish", slug: "en/genres/Fetish" },
        { name: "Hd", slug: "en/genres/Hd" },
        { name: "Humiliation", slug: "en/genres/Humiliation" },
        { name: "Incest", slug: "en/genres/Incest" },
        { name: "Lesbian", slug: "en/genres/Lesbian" },
        { name: "Maid", slug: "en/genres/Maid" },
        { name: "Married Woman", slug: "en/genres/Married%20Woman" },
        { name: "Mature Woman", slug: "en/genres/Mature%20Woman" },
        { name: "Ntr", slug: "en/genres/Ntr" },
        { name: "Nurse", slug: "en/genres/Nurse" },
        { name: "Ol", slug: "en/genres/Ol" },
        { name: "Oral Sex", slug: "en/genres/Oral%20Sex" },
        { name: "Orgy", slug: "en/genres/Orgy" },
        { name: "Pretty Girl", slug: "en/genres/Pretty%20Girl" },
        { name: "Rape", slug: "en/genres/Rape" },
        { name: "Restraint", slug: "en/genres/Restraint" },
        { name: "School Girl", slug: "en/genres/High%20School%20Girl" },
        { name: "Sister", slug: "en/genres/Sister" },
        { name: "Slim", slug: "en/genres/Slim" },
        { name: "Slut", slug: "en/genres/Slut" },
        { name: "Squirting", slug: "en/genres/Squirting" },
        { name: "Uniform", slug: "en/genres/Uniform" },
        { name: "Wife", slug: "en/genres/Wife" },
        { name: "Young Wife", slug: "en/genres/Young%20Wife" }
      ]
    },
    { name: "─────────────────", key: "", type: "separator" }
  ];
}

function mvFirst(v) {
  if (v === undefined || v === null) return "";
  if (Array.isArray(v)) return v.length > 0 ? String(v[0]) : "";
  return String(v);
}

function filter(query, page, params) {
  var p = String(page || "").trim();
  if (p === "" || p === "0") p = "1";
  params = params || {};
  var sort = mvFirst(params.sort);
  var genre = mvFirst(params.genre);
  var s = String(query || "").trim();
  var path = "";
  if (s !== "") path = "/en/search/" + mvPathEscape(s);
  else if (genre !== "" && genre !== "0" && genre !== "any") {
    path = "/" + genre.replace(/^\/+|\/+$/g, "");
  } else path = "/en/new";
  var qs = "";
  if (sort !== "" && sort !== "0" && sort !== "any") qs += "sort=" + sort + "&";
  qs += "page=" + p;
  var blocked = false;
  for (var i = 0; i < MV_MIRRORS.length; i++) {
    var r = mvFetch(MV_MIRRORS[i] + path + "?" + qs, MV_MIRRORS[i]);
    if (r.failed) return [];
    if (r.challenged) { blocked = true; continue; }
    return mvCards(r.body, MV_MIRRORS[i]);
  }
  return blocked ? null : [];
}
