// MadaraDex plugin for Tori API (goja host).
// Ported from tori_api/controllers/manhwa/madaradex.go.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, cf, utils, log.
//
// Notes: CF sessions auto-inject (UA + cookie + referer, like Go's
// madaradexSetup); a random mdx_fp cookie is minted per request and
// forwarded both as Cookie header and &cookie= image-proxy param
// (verbatim). Read pages resolve Ch/Title/Prev/Next against the full
// DESC chapter list. The image-status diagnostic route is intentionally
// not ported (no plugin-contract equivalent).

var MDX_CDN = "https://cdn.madaradex.org";

function mdxFp() {
  var h = "";
  for (var i = 0; i < 32; i++) h += "0123456789abcdef".charAt(Math.floor(Math.random() * 16));
  return h;
}

function mdxCookies() {
  var parts = [];
  var sess = null;
  try { sess = cf.session(); } catch (e) { sess = null; }
  if (sess && sess.cookie) {
    sess.cookie.split(";").forEach(function (part) {
      var p = String(part).trim();
      if (p !== "") parts.push(p);
    });
  }
  var hasFp = false;
  parts.forEach(function (p) {
    if (p.indexOf("mdx_fp=") === 0) hasFp = true;
  });
  if (!hasFp) parts.push("mdx_fp=" + mdxFp());
  return parts.join("; ");
}

function mdxOpts() {
  var ck = mdxCookies();
  var h = {
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/png,image/jpg,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
    "Referer": BASE_URL + "/"
  };
  if (ck !== "") h["Cookie"] = ck;
  return { headers: h };
}

function mdxProxy(raw) {
  raw = String(raw || "").trim();
  if (raw === "") return "";
  if (raw.indexOf("//") === 0) raw = "https:" + raw;
  var ck = mdxCookies();
  var u = proxy.image(raw, BASE_URL + "/", SOURCE_ID, ck !== "" ? "&cookie=" + utils.encode(ck) : "");
  return u;
}

function mdxAbs(href) {
  href = String(href || "").trim();
  if (href === "") return "";
  if (href.indexOf("//") === 0) return "https:" + href;
  if (href.indexOf("http://") === 0 || href.indexOf("https://") === 0) return href;
  if (href.charAt(0) === "/") return BASE_URL + href;
  return BASE_URL + "/" + href;
}

var MDX_CH_RE = /^(?:chapter|ch|episode)\s*([\d.]+)\s*[-–—:.]?\s*(.*)$/i;
var MDX_TITLE_RE = /^(.*?)\s+-\s+(Chapter\s+[\d.]+)/;

function mdxSplitChapter(raw) {
  var t = String(raw || "").trim();
  var m = t.match(MDX_CH_RE);
  if (m) return [m[1].trim(), (m[2] || "").trim()];
  return [t, ""];
}

function mdxImgSrc(el) {
  var attrs = ["data-mdx-protected-src", "data-src", "src", "data-srcset", "srcset", "data-lazy-src"];
  for (var i = 0; i < attrs.length; i++) {
    var v = (el.attr(attrs[i]) || "").trim();
    if (v === "" || v.indexOf("data:") === 0) continue;
    if (v.indexOf(",") >= 0) v = v.substring(0, v.indexOf(",")).trim();
    v = v.split(" ")[0].trim();
    if (v !== "") return mdxAbs(v);
  }
  return "";
}

function mdxTagSlug(href, name) {
  href = String(href || "").trim();
  if (href !== "") {
    var q = href.indexOf("?");
    if (q >= 0) href = href.substring(0, q);
    href = href.replace(/^\/+|\/+$/g, "");
    var parts = href.split("/");
    if (parts.length > 0 && parts[parts.length - 1].trim() !== "") {
      return parts[parts.length - 1].trim();
    }
  }
  return String(name || "").trim().toLowerCase();
}

function mdxRel(dateStr) {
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

function mdxParseChapter(li) {
  var a = li.find("a").first();
  var href = (a.attr("href") || "").trim();
  if (href === "") return null;
  var raw = (a.find("span.mdxr-chapter-name").first().text() || "").trim();
  if (raw === "") raw = (a.text() || "").trim();
  if (raw === "") raw = (li.text() || "").trim();
  var sp = mdxSplitChapter(raw);
  var ch = sp[0], title = sp[1];
  if (ch === "") return null;
  var createdAt = "";
  var t = li.find("time.chapter-release-date").first();
  try {
    if (t.length() > 0) {
      createdAt = (t.attr("datetime") || "").trim();
      if (createdAt === "") createdAt = (t.text() || "").trim();
    }
  } catch (e) { createdAt = ""; }
  if (createdAt === "") {
    try { createdAt = (li.find("span.chapter-release-date").text() || "").trim(); } catch (e) { createdAt = ""; }
  }
  if (createdAt === "") {
    try { createdAt = (li.find("span i").first().text() || "").trim(); } catch (e) { createdAt = ""; }
  }
  if (createdAt === "") {
    try {
      var last = (li.find("span").last().text() || "").trim();
      if (last !== raw) createdAt = last;
    } catch (e) { createdAt = ""; }
  }
  return {
    ch: ch, title: title, by: "", createdAt: mdxRel(createdAt),
    chId: String(href).split(BASE_URL).join(""), url: href
  };
}

function mdxChaptersFull(pageUrl) {
  var seen = {};
  var out = [];
  var body = http.get(pageUrl, mdxOpts());
  if (!body) return out;
  load(body)("li.wp-manga-chapter").each(function (i, li) {
    var ch = mdxParseChapter(li);
    if (!ch || ch.chId === "" || seen[ch.chId]) return;
    seen[ch.chId] = true;
    out.push(ch);
  });
  out.sort(function (a, b) {
    var fa = parseFloat(a.ch), fb = parseFloat(b.ch);
    if (!isNaN(fa) && !isNaN(fb)) return fb - fa;
    if (a.ch < b.ch) return 1;
    if (a.ch > b.ch) return -1;
    return 0;
  });
  return out;
}

function mdxParseLatest(card, doc) {
  var href = (card.find("a.mdxr-cover-link").attr("href") || "").trim();
  if (href === "") href = (card.find("div.mdxr-card-copy > h3 > a").attr("href") || "").trim();
  var title = (card.find("div.mdxr-card-copy > h3 > a").text() || "").trim();
  if (title === "") title = (card.find("a.mdxr-cover-link").attr("aria-label") || "").trim();
  if (title === "") title = (card.find("a.mdxr-cover-link").attr("title") || "").trim();
  if (title === "" || href === "") return null;
  var img = "";
  var im = card.find("a.mdxr-cover-link > img").first();
  try {
    if (im.length() > 0) {
      img = (im.attr("data-src") || "").trim();
      if (img === "" || img.indexOf("data:") === 0) img = (im.attr("src") || "").trim();
      if (img === "") {
        var ss = (im.attr("data-srcset") || "").trim();
        if (ss !== "") img = ss.split(",")[0].split(" ")[0].trim();
      }
      img = mdxAbs(img);
    }
  } catch (e) { img = ""; }
  return {
    title: title, source: SOURCE_ID, img: mdxProxy(img),
    slug: String(href).split(BASE_URL).join(""), url: href
  };
}

function latest(page) {
  var p = (page === undefined || page === null || String(page).trim() === "") ? "1" : String(page).trim();
  var body = http.get(BASE_URL + "/all/?mdxr_index=1&mdxr_page=" + p, mdxOpts());
  var out = [];
  if (!body) return out;
  var doc = load(body);
  doc("article.mdxr-card").each(function (i, card) {
    var item = mdxParseLatest(card, doc);
    if (item) out.push(item);
  });
  return out;
}

function search(query, page) {
  var p = (page === undefined || page === null || String(page).trim() === "") ? "1" : String(page).trim();
  var q = String(query || "").trim().split(" ").join("+");
  var body = http.get(BASE_URL + "/all/?mdxr_index=1&q=" + q + "&mdxr_page=" + p, mdxOpts());
  var out = [];
  if (!body) return out;
  var doc = load(body);
  doc("article.mdxr-card").each(function (i, card) {
    var item = mdxParseLatest(card, doc);
    if (item) out.push(item);
  });
  return out;
}

function info(slug, page, limit) {
  slug = String(slug || "");
  var pg = parseInt(page, 10);
  if (isNaN(pg) || pg < 1) pg = 1;
  var lim = parseInt(limit, 10);
  if (isNaN(lim) || lim <= 0) lim = 100;
  if (lim > 500) lim = 500;
  var pageUrl = BASE_URL + slug;
  var data = {
    title: "", img: "", desc: "", slug: slug, source: SOURCE_ID,
    alternativeTitle: "", year: "", status: "", type: "", url: pageUrl,
    rating: "N/A", artists: [], country: "", tags: [], chapters: [],
    totalChapters: 0, totalPages: 1, currentPage: pg
  };
  var body = http.get(pageUrl, mdxOpts());
  if (body) {
    var doc = load(body);
    data.title = (doc("h1#mdxr-series-title").first().text() || "").trim();
    if (data.title === "") data.title = (doc("div.post-title > h1").first().text() || "").trim();
    if (data.title === "") data.title = (doc("ol.breadcrumb > li").eq(1).text() || "").trim();
    var cover = doc(".mdxr-series-cover img").first();
    try {
      if (cover.length() > 0) {
        var raw = (cover.attr("src") || "").trim();
        if (raw === "" || raw.indexOf("data:") === 0) raw = (cover.attr("data-src") || "").trim();
        data.img = mdxProxy(mdxAbs(raw));
      }
    } catch (e) { /* keep */ }
    if (data.img === "") {
      var cover2 = doc("div.summary_image a img").first();
      try {
        if (cover2.length() > 0) {
          var raw2 = (cover2.attr("data-src") || "").trim();
          if (raw2 === "") raw2 = (cover2.attr("src") || "").trim();
          data.img = mdxProxy(mdxAbs(raw2));
        }
      } catch (e) { /* keep */ }
    }
    data.desc = (doc(".description-summary").text() || "").trim();
    if (data.desc === "") data.desc = (doc("div.summary__content").text() || "").trim();
    data.status = (doc("[data-detail-field=status]").first().text() || "").trim();
    if (data.status === "") data.status = (doc("h5:contains('Status')").parent().next().text() || "").trim();
    data.alternativeTitle = (doc("[data-detail-field=alternative]").first().text() || "").trim();
    if (data.alternativeTitle === "") data.alternativeTitle = (doc("h5:contains('Alt Name(s)')").parent().next().text() || "").trim();
    doc("[data-detail-field=author] a, div.author-content > a").each(function (i, s) {
      var nm = (s.text() || "").trim();
      if (nm !== "") data.artists.push({ name: nm, slug: nm.toLowerCase() });
    });
    doc("[data-detail-field=artist] a, div.artist-content > a").each(function (i, s) {
      var nm = (s.text() || "").trim();
      if (nm !== "") data.artists.push({ name: nm, slug: nm.toLowerCase() });
    });
    doc("[data-term-group=genres] a, div.genres-content a").each(function (i, s) {
      var nm = (s.text() || "").trim();
      if (nm === "") return;
      data.tags.push({ name: nm, slug: mdxTagSlug(s.attr("href") || "", nm) });
    });
  }
  var all = mdxChaptersFull(pageUrl);
  data.totalChapters = all.length;
  if (all.length === 0) return data;
  var totalPages = Math.floor((all.length + lim - 1) / lim);
  if (pg > totalPages) pg = totalPages;
  data.totalPages = totalPages;
  data.currentPage = pg;
  var start = (pg - 1) * lim;
  var end = Math.min(start + lim, all.length);
  if (start < all.length) data.chapters = all.slice(start, end);
  return data;
}

function read(id, slug) {
  var rid = String(id || "").trim();
  if (rid === "") rid = String(slug || "");
  slug = String(slug || "");
  var targetUrl = BASE_URL + rid;
  var data = {
    title: "", slug: slug, ch: "", url: targetUrl,
    source: SOURCE_ID, prev: null, next: null, read: []
  };
  var body = http.get(targetUrl, mdxOpts());
  if (body) {
    var doc = load(body);
    var mt = doc("head title").text() || "";
    var tm = String(mt).trim().match(MDX_TITLE_RE);
    if (tm) {
      data.title = (tm[1] || "").trim();
      var sp0 = mdxSplitChapter((tm[2] || "").trim());
      if (sp0[0] !== "") data.ch = sp0[0];
    }
    if (data.title === "") data.title = (doc("ol.breadcrumb > li").eq(1).text() || "").trim();
    if (data.title === "") data.title = (doc("div.post-title > h1").first().text() || "").trim();
    var rawCh = (doc("ol.breadcrumb > li").eq(2).text() || "").trim();
    if (data.ch === "") {
      var sp1 = mdxSplitChapter(rawCh);
      if (sp1[0] !== "") data.ch = sp1[0];
      else data.ch = rawCh.replace(/Chapter /g, "");
    }
    var prev = (doc("a.prev_page").attr("href") || "").trim();
    var next = (doc("a.next_page").attr("href") || "").trim();
    if (prev !== "") data.prev = { ch: "", title: "", by: "", createdAt: "", chId: String(prev).split(BASE_URL).join(""), url: "" };
    if (next !== "") data.next = { ch: "", title: "", by: "", createdAt: "", chId: String(next).split(BASE_URL).join(""), url: "" };
    doc("div.reading-content img").each(function (i, s) {
      var src = "";
      try { src = mdxImgSrc(s); } catch (e) { src = ""; }
      if (src === "") return;
      data.read.push({ img: mdxProxy(src), readId: String(i + 1) });
    });
  }
  if (slug.trim() !== "") {
    var chapters = mdxChaptersFull(BASE_URL + slug);
    if (chapters.length > 0) {
      for (var i = 0; i < chapters.length; i++) {
        if (chapters[i].chId === rid || (data.ch !== "" && chapters[i].ch === data.ch)) {
          data.ch = chapters[i].ch;
          if (data.title === "" && chapters[i].title !== "") data.title = chapters[i].title;
          if (i + 1 < chapters.length) {
            var pv = chapters[i + 1];
            data.prev = { ch: pv.ch, title: pv.title, by: "", createdAt: pv.createdAt, chId: pv.chId, url: pv.url };
          }
          if (i - 1 >= 0) {
            var nx = chapters[i - 1];
            data.next = { ch: nx.ch, title: nx.title, by: "", createdAt: nx.createdAt, chId: nx.chId, url: nx.url };
          }
          break;
        }
      }
    }
  }
  return data;
}
