// PornhwaDB Reader plugin for Tori API (goja host).
// Ported from keiyoushi/extensions-source src/en/pornhwadbreader (PornhwadbReader.kt).
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Notes: HTML scrape (Next.js SSR). Cards and chapter lists render inside
// hidden S: stream segments as real HTML, so plain selectors match them —
// no template merging needed. Series slugs are the full "/series/<id>/<slug>"
// path verbatim (id-only URLs 404). Chapter chIds are the full chapter href
// path verbatim ("/series/<id>/<slug>/chapter-<n>"). Editions (standard /
// uncensored) are merged with the upstream position rule: numberless chapters
// keep the position of the chapter above them. Reader pages are plain
// ".page-box img" tags in document order.

var PH_MAX_PAGES = 30;
var PH_MAX_EDITIONS = 3;

var PH_SORTS = ["", "latest", "added", "rating", "trending", "read", "rated", "title", "chapters"];

function phGet(url) {
  var body = "";
  try {
    body = http.get(url);
  } catch (e) {
    body = "";
  }
  return body || "";
}

function phImg(raw, pageUrl) {
  if (!raw) return "";
  return proxy.image(raw, pageUrl || (BASE_URL + "/"));
}

function phHumanize(slug) {
  var s = String(slug || "").split("?")[0].split("#")[0];
  s = s.split("/").filter(function (p) { return p !== ""; }).pop() || "";
  s = s.replace(/[-_]+/g, " ").trim();
  if (!s) return "";
  return s.replace(/\b\w/g, function (c) { return c.toUpperCase(); });
}

function phCap(s) {
  s = String(s || "");
  if (s === "") return s;
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// Mirrors utils.FormatRelativeDate (Go) used by other JSON/HTML plugins.
function phRelativeDate(dateStr) {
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

function phAsArray(v) {
  if (v === undefined || v === null) return [];
  if (Array.isArray(v)) return v.map(String);
  return [String(v)];
}

function phCards(html, pageUrl) {
  var out = [];
  if (!html) return out;
  var $ = load(html);
  $("ul.cover-grid article.cover-card").each(function (i, el) {
    var a = el.find("h3.cover-title a");
    var href = (a.attr("href") || "").trim();
    if (!href) return;
    var img = (el.find("img").attr("src") || "").trim();
    if (!img) img = (el.find("img").attr("data-src") || "").trim();
    out.push({
      title: (a.text() || "").trim(),
      img: phImg(img, pageUrl),
      source: SOURCE_ID,
      slug: href,
      url: href.indexOf("http") === 0 ? href : BASE_URL + href
    });
  });
  return out;
}

function phBrowseUrl(page, params) {
  var n = parseInt(page, 10);
  if (isNaN(n) || n < 1) n = 1;
  var parts = [];
  if (params) {
    for (var k in params) {
      if (params[k] === undefined || params[k] === null || params[k] === "") continue;
      parts.push(utils.encode(k) + "=" + utils.encode(String(params[k])));
    }
  }
  parts.push("page=" + n);
  return BASE_URL + "/browse?" + parts.join("&");
}

function latest(page) {
  var url = phBrowseUrl(page, {});
  return phCards(phGet(url), url);
}

function search(query, page) {
  var q = String(query || "").trim();
  var params = {};
  if (q !== "") params.q = q;
  var url = phBrowseUrl(page, params);
  return phCards(phGet(url), url);
}

function phFilterParams(params) {
  params = params || {};
  var out = {};
  var sort = String(params.sort === undefined || params.sort === null ? "" : params.sort);
  if (PH_SORTS.indexOf(sort) < 0) sort = "";
  if (sort !== "") out.sort = sort;
  ["status", "rating", "len", "updated", "orientation", "year"].forEach(function (k) {
    var v = String(params[k] === undefined || params[k] === null ? "" : params[k]).trim();
    if (v !== "" && v !== "0") out[k] = v;
  });
  if (String(params.unc) === "1") out.unc = "1";
  return out;
}

function filter(query, page, params) {
  params = params || {};
  var fp = phFilterParams(params);
  var q = String(query || "").trim();
  if (q === "") q = String(params.s === undefined || params.s === null ? "" : params.s).trim();
  if (q !== "") fp.q = q;
  // Tri-state genres are split into include (g) / exclude (xg) groups.
  var inc = [], exc = [];
  phAsArray(params.g).forEach(function (g) {
    g = String(g).trim();
    if (g !== "") inc.push(g);
  });
  phAsArray(params.xg).forEach(function (g) {
    g = String(g).trim();
    if (g !== "") exc.push(g);
  });
  var parts = [];
  for (var k in fp) parts.push(utils.encode(k) + "=" + utils.encode(String(fp[k])));
  inc.forEach(function (g) { parts.push("g=" + utils.encode(g)); });
  exc.forEach(function (g) { parts.push("xg=" + utils.encode(g)); });
  var n = parseInt(page, 10);
  if (isNaN(n) || n < 1) n = 1;
  parts.push("page=" + n);
  var url = BASE_URL + "/browse?" + parts.join("&");
  return phCards(phGet(url), url);
}

function phBrowseFilterData() {
  var cached = null;
  try { cached = cache.get("browse-filters"); } catch (e) { cached = null; }
  if (cached && typeof cached === "object") return cached;
  var data = { genres: [], years: [] };
  var html = phGet(BASE_URL + "/browse");
  if (html) {
    var $ = load(html);
    var seenG = {}, seenY = {};
    $("a").each(function (i, el) {
      var href = el.attr("href") || "";
      var m;
      if (href.indexOf("/browse?") === 0) {
        m = href.match(/[?&]g=([^&]*)/);
        if (m) {
          var g = "";
          try { g = utils.decode(m[1].replace(/\+/g, " ")); } catch (e) { g = m[1]; }
          if (g !== "" && !seenG[g]) { seenG[g] = true; data.genres.push(g); }
        }
        m = href.match(/[?&]year=([^&]*)/);
        if (m && !seenY[m[1]]) { seenY[m[1]] = true; data.years.push(m[1]); }
      }
    });
  }
  try { if (data.genres.length > 0 || data.years.length > 0) cache.set("browse-filters", data, 86400); } catch (e) {}
  return data;
}

function phSelect(name, key, placeholder, pairs) {
  var values = pairs.map(function (p) { return { name: p[0], slug: p[1] }; });
  return { name: name, key: key, placeholder: placeholder, type: "select", values: values };
}

function filterValues() {
  var out = [
    { name: "Search", key: "s", placeholder: "Search by title...", type: "input" },
    phSelect("Sort by", "sort", "Default", [["Default", ""], ["Latest", "latest"], ["Newest series", "added"], ["Top rated", "rating"], ["Trending", "trending"], ["Most read", "read"], ["Most rated", "rated"], ["A-Z", "title"], ["Most chapters", "chapters"]]),
    phSelect("Status", "status", "Any", [["Any", ""], ["Ongoing", "ongoing"], ["Completed", "completed"], ["Hiatus", "hiatus"]]),
    phSelect("Rating", "rating", "Any", [["Any", ""], ["3+", "3"], ["3.5+", "3.5"], ["4+", "4"], ["4.5+", "4.5"]]),
    phSelect("Length", "len", "Any", [["Any", ""], ["Under 20 chapters", "short"], ["20 to 60 chapters", "medium"], ["60+ chapters", "long"]]),
    phSelect("Updated", "updated", "Any time", [["Any time", ""], ["This week", "7"], ["This month", "30"]]),
    phSelect("Orientation", "orientation", "Any", [["Any", ""], ["Yaoi", "yaoi"], ["Yuri", "yuri"]])
  ];
  var data = { genres: [], years: [] };
  try { data = phBrowseFilterData(); } catch (e) { data = { genres: [], years: [] }; }
  if (data.genres.length > 0) {
    out.push({
      name: "Genres (include)", key: "g", type: "multi-select-checkbox",
      values: data.genres.map(function (g) { return { name: g, slug: g }; })
    });
    out.push({
      name: "Genres (exclude)", key: "xg", type: "multi-select-checkbox",
      values: data.genres.map(function (g) { return { name: g, slug: g }; })
    });
  }
  out.push({ name: "Has uncensored edition", key: "unc", type: "select", placeholder: "Any", values: [{ name: "Any", slug: "0" }, { name: "Yes", slug: "1" }] });
  if (data.years.length > 0) {
    var yvals = [{ name: "Any", slug: "" }];
    data.years.forEach(function (y) { yvals.push({ name: y, slug: y }); });
    out.push({ name: "Released", key: "year", placeholder: "Any", type: "select", values: yvals });
  }
  return out;
}

function phStatus(raw) {
  var s = String(raw || "").toLowerCase();
  if (s.indexOf("ongoing") >= 0) return "Ongoing";
  if (s.indexOf("completed") >= 0 || s.indexOf("complete") >= 0) return "Completed";
  if (s.indexOf("hiatus") >= 0) return "Hiatus";
  if (s.indexOf("cancel") >= 0) return "Cancelled";
  return (raw || "").trim();
}

function phParseChapter(li) {
  var a = li.find("a[data-edition]");
  var href = ((a.attr("href") || "").trim());
  if (!href) return null;
  var numRaw = li.attr("data-number");
  var num = (numRaw === undefined || numRaw === null || numRaw === "") ? -1 : parseFloat(numRaw);
  if (isNaN(num)) num = -1;
  var titleEl = a.find(".chapter-title");
  var name = ((titleEl.text() || "").trim());
  var ch = "";
  if (num >= 0) {
    ch = String(num);
    if (ch.slice(-2) === ".0") ch = ch.slice(0, -2);
  }
  var timeEl = a.find("time");
  var dt = (timeEl.attr("datetime") || timeEl.attr("dateTime") || "").trim();
  var ed = ((a.attr("data-edition") || "").trim());
  return {
    ch: ch, title: "", by: phCap(ed), createdAt: phRelativeDate(dt),
    chId: href, url: href.indexOf("http") === 0 ? href : BASE_URL + href,
    _num: num, _name: name
  };
}

function phCollectEdition(html) {
  var out = [];
  var seen = {};
  var url = null;
  var guard = 0;
  var body = html;
  while (body && guard < PH_MAX_PAGES) {
    guard++;
    var $ = load(body);
    var nextHref = "";
    // Chapter <li>s arrive both inside the main <ol> and as bare fragments
    // in hidden S: stream segments (the Kotlin port merges those via
    // resolveStreamedSegments; without an insert API we select both).
    $("ol.chapter-list > li, div[hidden] li").each(function (i, li) {
      var c = phParseChapter(li);
      if (c && !seen[c.chId]) { seen[c.chId] = true; out.push(c); }
    });
    var root = $(null);
    root.find(".chapter-results nav.pagination a, nav.pagination a.pagination-step").each(function (i, el) {
      if (((el.text() || "").indexOf("Next") >= 0) && !nextHref) {
        nextHref = (el.attr("href") || "").trim();
      }
    });
    if (!nextHref) break;
    url = nextHref.indexOf("http") === 0 ? nextHref : BASE_URL + nextHref;
    body = phGet(url);
  }
  return out;
}

function phBuildChapters(firstHtml, firstUrl) {
  var editions = [phCollectEdition(firstHtml)];
  try {
    var $ = load(firstHtml);
    var seen = {};
    var extra = [];
    $(".edition-switch a").each(function (i, el) {
      if ((el.attr("aria-current") || "") !== "") return;
      var href = (el.attr("href") || "").trim();
      if (!href || seen[href]) return;
      seen[href] = true;
      extra.push(href.indexOf("http") === 0 ? href : BASE_URL + href);
    });
    for (var k = 0; k < extra.length && k < PH_MAX_EDITIONS; k++) {
      var h = phGet(extra[k]);
      if (h) editions.push(phCollectEdition(h));
    }
  } catch (e) {}
  // Upstream position rule: numberless chapters keep the position of the
  // chapter above them within their edition, then merge descending.
  var positioned = [];
  editions.forEach(function (list) {
    var pos = Number.MAX_VALUE;
    list.forEach(function (c) {
      if (c._num >= 0) pos = c._num;
      positioned.push({ pos: pos, c: c });
    });
  });
  positioned.sort(function (a, b) {
    if (a.pos !== b.pos) return b.pos - a.pos;
    if (a.c.chId < b.c.chId) return 1;
    if (a.c.chId > b.c.chId) return -1;
    return 0;
  });
  var seenId = {};
  var out = [];
  positioned.forEach(function (p) {
    if (seenId[p.c.chId]) return;
    seenId[p.c.chId] = true;
    out.push({ ch: p.c.ch, title: p.c.title, by: p.c.by, createdAt: p.c.createdAt, chId: p.c.chId, url: p.c.url });
  });
  return out;
}

function phChapters(slug) {
  var key = "chapters:" + slug;
  var cached = null;
  try { cached = cache.get(key); } catch (e) { cached = null; }
  if (cached && Array.isArray(cached) && cached.length > 0) return cached;
  var url = BASE_URL + (slug.charAt(0) === "/" ? slug : "/" + slug);
  var html = phGet(url);
  if (!html) return [];
  var list = phBuildChapters(html, url);
  if (list.length > 0) {
    try { cache.set(key, list, 300); } catch (e) {}
  }
  return list;
}

function info(slug) {
  slug = String(slug || "");
  var pageUrl = BASE_URL + (slug.charAt(0) === "/" ? slug : "/" + slug);
  var data = {
    title: "", img: "", desc: "", slug: slug, source: SOURCE_ID,
    alternativeTitle: "", year: "", status: "", type: "", url: pageUrl,
    rating: "", artists: [], country: "", tags: [], chapters: [],
    totalChapters: 0, totalPages: 0, currentPage: 0
  };
  if (slug === "") return data;
  var html = phGet(pageUrl);
  if (!html) {
    data.title = phHumanize(slug);
    return data;
  }
  var $ = load(html);
  var root = $(null);
  var canon = (root.find("link[rel=canonical]").attr("href") || "").trim();
  if (canon.indexOf("/series/") >= 0) {
    data.url = canon;
  }
  data.title = (root.find("h1#series-title").first().text() || "").trim() || phHumanize(slug);
  var cover = root.find(".series-cover img").first();
  data.img = phImg((cover.attr("src") || cover.attr("data-src") || "").trim(), pageUrl);
  // Credits: Story -> author-ish, Art -> artist-ish; both go to artists.
  var seenA = {};
  root.find("p.credits span").each(function (i, el) {
    var t = (el.text() || "").trim();
    if (t.indexOf("Story") < 0 && t.indexOf("Art") < 0) return;
    el.find("a").each(function (j, a) {
      var name = (a.text() || "").trim();
      if (name !== "" && !seenA[name]) { seenA[name] = true; data.artists.push({ name: name, slug: name }); }
    });
  });
  root.find("ul[aria-label=Genres] a, ul.series-genres a").each(function (i, el) {
    var name = (el.text() || "").trim();
    if (name !== "") data.tags.push({ name: name, slug: name });
  });
  root.find("dt").each(function (i, el) {
    var label = (el.text() || "").trim().toLowerCase();
    var dd = el.nextFiltered("dd");
    var val = ((dd.text() || "").trim());
    if (label.indexOf("status") >= 0 && !data.status) {
      data.status = phStatus(val);
    } else if ((label.indexOf("also known as") >= 0 || label.indexOf("alt") === 0) && !data.alternativeTitle) {
      data.alternativeTitle = val;
    }
  });
  var syn = root.find(".synopsis p, .synopsis").first();
  data.desc = ((syn.text() || "").trim());
  var chapters = phBuildChapters(html, pageUrl);
  data.chapters = chapters;
  data.totalChapters = chapters.length;
  if (chapters.length > 0) {
    try { cache.set("chapters:" + slug, chapters, 300); } catch (e) {}
  }
  return data;
}

function phReaderPages(html, pageUrl) {
  var byOrd = {};
  // Embedded Next.js data blob: {\"ordinal\":N,\"url\":\"...\"} — the only
  // place carrying every page (SSR renders just the first few <img>s).
  var re = /\\"ordinal\\":(\d+),\\"url\\":\\"([^"\\]+)/g;
  var m;
  while ((m = re.exec(html)) !== null) {
    var ord = parseInt(m[1], 10);
    var u = String(m[2]).split("\\/").join("/");
    if (u !== "" && !byOrd[ord]) byOrd[ord] = u;
  }
  var keys = Object.keys(byOrd).map(Number).sort(function (a, b) { return a - b; });
  var out = [];
  keys.forEach(function (o, i) {
    out.push({ img: phImg(byOrd[o], pageUrl), readId: String(i) });
  });
  return out;
}

function read(chId, slug) {
  var cid = String(chId === undefined || chId === null ? "" : chId);
  slug = String(slug || "");
  var out = {
    source: SOURCE_ID,
    url: BASE_URL + (cid.charAt(0) === "/" ? cid : "/" + cid),
    ch: "", slug: slug, title: "", prev: null, next: null, read: []
  };
  if (cid === "") {
    out.title = phHumanize(slug);
    return out;
  }
  // Series title + chapter number/prev/next come from the full info payload
  // (single series-page fetch, chapters cached for later calls).
  var detail = info(slug);
  out.title = detail.title || phHumanize(slug) || ("Chapter " + cid);
  var chapters = detail.chapters || [];
  var html = phGet(out.url);
  if (html) {
    var pages = [];
    try { pages = phReaderPages(html, out.url); } catch (e) { pages = []; }
    if (pages.length === 0) {
      var $ = load(html);
      var idx = 0;
      $(".page-box img, .page-holder img").each(function (i, el) {
        var raw = ((el.attr("src") || "").trim()) || ((el.attr("data-src") || "").trim());
        if (!raw) return;
        pages.push({ img: phImg(raw, out.url), readId: String(idx) });
        idx++;
      });
    }
    out.read = pages;
  }
  for (var i = 0; i < chapters.length; i++) {
    if (chapters[i].chId === cid) {
      out.ch = chapters[i].ch;
      if (i > 0) out.next = chapters[i - 1];
      if (i < chapters.length - 1) out.prev = chapters[i + 1];
      break;
    }
  }
  return out;
}
