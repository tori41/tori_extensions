// Nepu plugin for Tori API (goja host).
// Ported from Cloudstream Kotlin provider (NepuProvider.kt / NepuCF.kt / FirebaseDomainHelper.kt).
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Site: https://nepu.io (dynamic mirror via Firebase RTDB helper).
// Catalog: div.list-movie cards; search via /ajax/posts?q=; detail via
// .detail-text h1 / .detail-content .cover .media-cover / .video-attr rows /
// .episodes > div.tab-pane panes; streams via POST /ajax/embed {id} ->
// relayManifestUrl m3u8; subtitles via POST /ajax/subtitlecached.
// Anubis/Cloudflare sessions come from the host auto-inject (cf.session per
// SOURCE_ID); explicit Cookie/UA is only attached on embed/subtitle calls
// (netflix cookie-bypass pattern). No PoW solver in JS (25s call cap).

var NEPU_STATIC = "https://nepu.io";
var NEPU_FIREBASE = "https://cloudstreampluginhelper-default-rtdb.firebaseio.com/.json";
var NEPU_DEFAULT_UA = "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Mobile Safari/537.36";

var nepuDynBase = "";
var nepuDynTs = 0;

function nepuSession() {
  try {
    var s = cf.session();
    if (s && typeof s === "object") return s;
  } catch (e) { /* host without cf bridge */ }
  return null;
}

function nepuUA() {
  var s = nepuSession();
  if (s && s.userAgent) return s.userAgent;
  return NEPU_DEFAULT_UA;
}

function nepuCookie() {
  var s = nepuSession();
  if (s && s.cookie) return s.cookie;
  return "";
}

// FirebaseDomainHelper port: {nepu, nepu_url, nepu_domain} -> first non-blank,
// 5-minute memo mirroring the Kotlin CACHE_TTL_MS.
function nepuResolveBase() {
  var now = Math.floor(Date.now() / 1000);
  if (nepuDynBase !== "" && (now - nepuDynTs) < 300) return nepuDynBase;
  var fallback = NEPU_STATIC;
  try {
    if (typeof BASE_URL === "string" && BASE_URL !== "") fallback = BASE_URL;
  } catch (e) { /* keep static */ }
  try {
    var hit = cache.get("api");
    if (hit && typeof hit === "string" && hit.indexOf("nepu") >= 0) {
      nepuDynBase = String(hit).replace(/\/+$/, "");
      nepuDynTs = now;
      return nepuDynBase;
    }
  } catch (e) { /* keep resolving */ }
  var body = null;
  try {
    body = http.get(NEPU_FIREBASE);
  } catch (e) { body = null; }
  if (body) {
    try {
      var parsed = JSON.parse(body);
      var cand = parsed["nepu"] || parsed["nepu_url"] || parsed["nepu_domain"] || "";
      if (cand && String(cand).indexOf("nepu") >= 0) {
        nepuDynBase = String(cand).replace(/\/+$/, "");
        nepuDynTs = now;
        try { cache.set("api", nepuDynBase, 300); } catch (e) { /* best effort */ }
        return nepuDynBase;
      }
    } catch (e) { /* keep fallback */ }
  }
  nepuDynBase = fallback.replace(/\/+$/, "");
  nepuDynTs = now;
  return nepuDynBase;
}

function nepuAbsolute(href, base) {
  var h = String(href || "");
  if (h === "") return "";
  if (h.indexOf("http://") === 0 || h.indexOf("https://") === 0) return h;
  if (h.indexOf("/") === 0) return base + h;
  return base + "/" + h;
}

function nepuSlug(full, base) {
  var f = String(full || "");
  if (f.indexOf(base) === 0) return f.substring(base.length);
  return f;
}

function nepuProxyImage(img, base) {
  if (!img) return "";
  var abs = nepuAbsolute(img, base);
  if (abs === "") return "";
  try {
    return proxy.image(abs, base + "/");
  } catch (e) {
    return abs;
  }
}

function nepuHumanize(s) {
  var t = String(s || "").split("?")[0].split("#")[0];
  t = t.substring(t.lastIndexOf("/") + 1).split("-").join(" ").trim();
  if (t === "") t = String(s || "");
  return t.replace(/\b\w/g, function (c) { return c.toUpperCase(); });
}

// NepuProvider.filterValue port.
function nepuFilterValue(f) {
  if (f === "all") return "null";
  if (f === "popular") return '{"sorting":"popular"}';
  if (f === "imdb") return '{"sorting":"imdb"}';
  return '{"category":"' + f + '","sorting":"newest"}';
}

function nepuListUrl(base, section, filter, page) {
  return base + "/" + section + "?filter=" + utils.encode(nepuFilterValue(filter)) + "&page=" + page;
}

function nepuCard(el, base) {
  var a = el.find("a[href]").first();
  var href = (a && a.attr("href")) || el.find("a[href]").attr("href") || "";
  var full = nepuAbsolute(href, base);
  if (full === "") return null;
  if (full.indexOf("/movie/") < 0 && full.indexOf("/show/") < 0) return null;
  var title = (el.find(".list-caption a").text() || "").trim();
  if (title === "") return null;
  var poster = el.find(".media-cover").attr("data-src") || "";
  if (poster === "") poster = el.find(".media-cover").attr("src") || "";
  return {
    title: title,
    img: nepuProxyImage(poster, base),
    slug: nepuSlug(full, base),
    source: SOURCE_ID,
    url: full
  };
}

function nepuParseCards(body, base) {
  var out = [];
  var seen = {};
  if (!body) return out;
  var doc = load(body);
  doc("div.list-movie").each(function (i, el) {
    var card = null;
    try {
      card = nepuCard(el, base);
    } catch (e) {
      card = null;
    }
    if (!card) return;
    if (seen[card.url]) return;
    seen[card.url] = true;
    out.push(card);
  });
  return out;
}

function nepuFetchHeaders(extra) {
  var h = { "User-Agent": nepuUA() };
  if (extra) for (var k in extra) h[k] = extra[k];
  return h;
}

function latest(page) {
  var p = (page === undefined || page === null || page === "") ? "1" : String(page);
  var base = nepuResolveBase();
  var sections = ["movies|all", "shows|all", "anime|all"];
  var urls = sections.map(function (s) {
    var parts = s.split("|");
    return nepuListUrl(base, parts[0], parts[1], p);
  });
  var bodies = [];
  try {
    bodies = http.getAll(urls, { headers: nepuFetchHeaders() }) || [];
  } catch (e) {
    bodies = [];
  }
  // Fallback to sequential if the fan-out bridge is unavailable.
  if (bodies.length === 0) {
    bodies = urls.map(function (u) {
      try {
        return http.get(u, { headers: nepuFetchHeaders() });
      } catch (e) {
        return "";
      }
    });
  }
  var out = [];
  var seen = {};
  bodies.forEach(function (body) {
    nepuParseCards(body, base).forEach(function (card) {
      if (seen[card.url]) return;
      seen[card.url] = true;
      out.push(card);
    });
  });
  return out;
}

function search(query, page) {
  var q = String(query || "").trim().replace(/\s+/g, "-");
  if (q === "") return [];
  var base = nepuResolveBase();
  var url = base + "/ajax/posts?q=" + utils.encode(q);
  var body = null;
  try {
    body = http.get(url, {
      headers: nepuFetchHeaders({
        "Accept": "application/json, text/javascript, */*; q=0.01",
        "X-Requested-With": "XMLHttpRequest"
      })
    });
  } catch (e) {
    return [];
  }
  if (!body) return [];
  var payload = null;
  try {
    payload = JSON.parse(body);
  } catch (e) {
    return [];
  }
  var out = [];
  ((payload && payload.data) || []).forEach(function (item) {
    item = item || {};
    var full = nepuAbsolute(item.url || "", base);
    if (full === "") return;
    if (full.indexOf("/movie/") < 0 && full.indexOf("/show/") < 0) return;
    var title = String(item.name || "").trim();
    if (title === "") return;
    out.push({
      title: title,
      img: nepuProxyImage(item.image || "", base),
      slug: nepuSlug(full, base),
      source: SOURCE_ID,
      url: full
    });
  });
  return out;
}

function nepuAttrText(doc, label) {
  var found = "";
  try {
    doc(".detail-text .video-attr").each(function (i, block) {
      if (found !== "") return;
      var lab = "";
      try {
        lab = (block.find(".attr").text() || "").trim();
      } catch (e) {
        lab = "";
      }
      if (lab.toLowerCase() === String(label).toLowerCase()) {
        try {
          found = (block.find(".text").text() || "").trim();
        } catch (e) {
          found = "";
        }
      }
    });
  } catch (e) { /* keep */ }
  return found;
}

function info(slug, page, limit) {
  slug = String(slug || "");
  var base = nepuResolveBase();
  var pageUrl = slug.indexOf("http") === 0 ? slug : (slug.indexOf("/") === 0 ? base + slug : base + "/" + slug);
  var data = {
    title: "", slug: slug, img: "", url: pageUrl, year: "", rating: "N/A",
    type: "", creator: "", source: SOURCE_ID, alternativeTitle: "",
    status: "", desc: "", tags: [], episodes: [],
    totalEpisodes: 0, totalPages: 0, currentPage: 0
  };
  var body = null;
  try {
    body = http.get(pageUrl, { headers: nepuFetchHeaders() });
  } catch (e) {
    body = null;
  }
  if (!body) {
    data.title = nepuHumanize(slug);
    return data;
  }
  var doc = load(body);
  var title = "";
  try {
    title = (doc(".detail-text h1").text() || "").trim();
    if (title === "") title = (doc("h1").text() || "").trim();
  } catch (e) {
    title = "";
  }
  if (title === "") title = nepuHumanize(slug);
  var poster = "";
  try {
    poster = doc(".detail-content .cover .media-cover").attr("data-src") || "";
    if (poster === "") poster = doc(".detail-content .cover .media-cover").attr("src") || "";
    if (poster === "") poster = doc("meta[property='og:image']").attr("content") || "";
  } catch (e) {
    poster = "";
  }
  var release = nepuAttrText(doc, "Release Date");
  var year = release.length >= 4 ? release.substring(0, 4) : "";
  var imdb = nepuAttrText(doc, "IMDB");
  var plot = nepuAttrText(doc, "Overview");
  var genres = [];
  try {
    doc(".detail-text .video-attr a[href*='/category/']").each(function (i, el) {
      var g = (el.text() || "").trim();
      if (g !== "") genres.push({ name: g, slug: g });
    });
  } catch (e) { /* keep */ }
  var episodes = [];
  try {
    doc(".episodes > div.tab-pane").each(function (i, pane) {
      var pid = "";
      try {
        pid = pane.attr("id") || "";
      } catch (e) {
        pid = "";
      }
      var digits = String(pid).replace(/[^0-9]/g, "");
      var season = digits !== "" ? parseInt(digits, 10) : 1;
      if (isNaN(season) || season < 1) season = 1;
      pane.find("a[href]").each(function (j, link) {
        var href = "";
        try {
          href = link.attr("href") || "";
        } catch (e) {
          href = "";
        }
        var full = nepuAbsolute(href, base);
        if (full === "") return;
        var numTxt = "";
        try {
          numTxt = (link.find(".episode").text() || "").trim();
        } catch (e) {
          numTxt = "";
        }
        var num = 0;
        if (numTxt !== "") {
          var tail = numTxt.substring(numTxt.lastIndexOf(" ") + 1);
          var n = parseInt(tail, 10);
          if (!isNaN(n)) num = n;
        }
        var epName = "";
        try {
          epName = (link.find(".name").text() || "").trim();
        } catch (e) {
          epName = "";
        }
        var ep = num > 0 ? "S" + season + ":E" + num : "S" + season + ":E" + (j + 1);
        episodes.push({
          ep: ep, title: epName, by: "", createdAt: "",
          url: full, epId: full
        });
      });
    });
  } catch (e) { /* keep */ }
  var isAnimeTitle = title.indexOf("[SUB]") === 0 || title.indexOf("[DUB]") === 0;
  var hasAnimation = false;
  genres.forEach(function (g) {
    if (String(g.name || "").toLowerCase() === "animation") hasAnimation = true;
  });
  if (episodes.length > 0) {
    episodes.sort(function (a, b) {
      function k(ep) {
        var m = String(ep || "").match(/^S(\d+):E(\d+)$/);
        return m ? [parseInt(m[1], 10), parseInt(m[2], 10)] : [0, 0];
      }
      var ka = k(a.ep), kb = k(b.ep);
      if (ka[0] !== kb[0]) return kb[0] - ka[0];
      return kb[1] - ka[1];
    });
    var ctype = "tv";
    if (isAnimeTitle) ctype = "tv";
    else if (pageUrl.indexOf("/show/") >= 0 && hasAnimation) ctype = "tv";
    data.type = ctype;
    data.episodes = episodes;
  } else {
    data.type = "movie";
    data.episodes = [{
      ep: "1", title: "", by: "", createdAt: "",
      url: pageUrl, epId: pageUrl
    }];
  }
  data.title = title;
  data.img = nepuProxyImage(poster, base);
  data.desc = plot;
  data.year = year;
  if (imdb !== "") data.rating = imdb;
  data.tags = genres;
  return data;
}

function nepuQuality(label) {
  var l = String(label || "");
  if (l.indexOf("4K") >= 0 || l.toLowerCase().indexOf("ultra hd") >= 0) return "2160p";
  if (l.indexOf("Full HD") >= 0) return "1080p";
  if (l.indexOf("HD") >= 0) return "720p";
  if (l.indexOf("SD") >= 0) return "480p";
  if (l.indexOf("CAM") >= 0) return "360p";
  return "HD";
}

function filterValues() {
  return [
    {
      name: "Section",
      key: "section",
      placeholder: "Select section",
      type: "select",
      values: [
        { name: "Latest Movies", slug: "movies|all" },
        { name: "Latest Shows", slug: "shows|all" },
        { name: "Latest Anime", slug: "anime|all" },
        { name: "Popular Movies", slug: "movies|popular" },
        { name: "Popular Shows", slug: "shows|popular" },
        { name: "Top Rated Movies", slug: "movies|imdb" },
        { name: "Top Rated Shows", slug: "shows|imdb" },
        { name: "4K Movies", slug: "movies|31" },
        { name: "3D Movies", slug: "movies|32" },
        { name: "Cartoons", slug: "shows|3" },
        { name: "Subbed Anime Series", slug: "anime|33" },
        { name: "Dubbed Anime Series", slug: "anime|37" },
        { name: "Subbed Anime Movies", slug: "anime|35" },
        { name: "Dubbed Anime Movies", slug: "anime|36" }
      ]
    },
    { name: "Search", key: "s", placeholder: "Search...", type: "input" }
  ];
}

function filter(query, page, params) {
  var p = (page === undefined || page === null || page === "") ? "1" : String(page);
  params = params || {};
  var base = nepuResolveBase();
  var section = "movies|all";
  if (params.section) section = String(params.section);
  var parts = section.split("|");
  var sec = parts[0] || "movies";
  var fil = parts.length > 1 ? parts.slice(1).join("|") : "all";
  var q = String(query || "").trim();
  if (q === "" && params.s !== undefined && params.s !== null) q = String(params.s).trim();
  if (q !== "") {
    var out = search(q, p);
    return out;
  }
  var body = null;
  try {
    body = http.get(nepuListUrl(base, sec, fil, p), { headers: nepuFetchHeaders() });
  } catch (e) {
    return [];
  }
  return nepuParseCards(body, base);
}

function watch(epId, slugParam) {
  var rawEp = String(epId || "");
  var slug = String(slugParam || "");
  var base = nepuResolveBase();
  var pageUrl = rawEp !== "" ? rawEp : slug;
  if (pageUrl.indexOf("http") !== 0) {
    pageUrl = pageUrl.indexOf("/") === 0 ? base + pageUrl : base + "/" + pageUrl;
  }
  var titleFallback = nepuHumanize(slug !== "" ? slug : pageUrl);
  var data = {
    title: titleFallback, slug: slug, url: pageUrl, thumbnail: "",
    source: SOURCE_ID, streams: [], subtitles: []
  };
  var body = null;
  try {
    body = http.get(pageUrl, { headers: nepuFetchHeaders({ Referer: base + "/" }) });
  } catch (e) {
    body = null;
  }
  if (!body) return data;
  var doc = load(body);
  var title = "";
  try {
    title = (doc(".detail-text h1").text() || "").trim();
    if (title === "") title = (doc("h1").text() || "").trim();
  } catch (e) {
    title = "";
  }
  if (title !== "") data.title = title;
  try {
    var poster = doc(".detail-content .cover .media-cover").attr("data-src") || "";
    if (poster === "") poster = doc(".detail-content .cover .media-cover").attr("src") || "";
    if (poster === "") poster = doc("meta[property='og:image']").attr("content") || "";
    data.thumbnail = nepuProxyImage(poster, base);
  } catch (e) { /* keep */ }
  var sources = [];
  var seenIds = {};
  try {
    doc("a[data-embed]").each(function (i, el) {
      var id = "";
      try {
        id = (el.attr("data-embed") || "").trim();
      } catch (e) {
        id = "";
      }
      if (id === "" || seenIds[id]) return;
      var label = "";
      try {
        label = (el.find(".name").text() || "").trim();
        if (label === "") label = (el.find(".source-selected").text() || "").trim();
      } catch (e) {
        label = "";
      }
      if (label === "") label = "Source";
      seenIds[id] = true;
      sources.push({ id: id, label: label });
    });
  } catch (e) { /* keep */ }
  var ua = nepuUA();
  var cookie = nepuCookie();
  var playbackHeaders = { Origin: base, Referer: base + "/", "User-Agent": ua };
  if (cookie !== "") playbackHeaders["Cookie"] = cookie;
  sources.forEach(function (src) {
    var embedBody = null;
    try {
      embedBody = http.post(base + "/ajax/embed", "id=" + utils.encode(src.id), {
        headers: nepuFetchHeaders({
          "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
          "Accept": "*/*",
          "X-Requested-With": "XMLHttpRequest",
          Referer: pageUrl
        })
      });
    } catch (e) {
      embedBody = null;
    }
    if (!embedBody) return;
    var m = String(embedBody).match(/relayManifestUrl\s*=\s*"([^"]+)"/);
    if (!m) return;
    var manifest = nepuAbsolute(m[1].split("\\u0026").join("&"), base);
    if (manifest === "") return;
    var quality = nepuQuality(src.label);
    var pushed = false;
    try {
      var ex = proxy.video("m3u8", manifest, { referer: base + "/" });
      if (ex && ex.source && ex.source.length > 0) {
        ex.source.forEach(function (s) {
          data.streams.push({
            url: s.url || "", name: s.name || src.label,
            quality: s.quality || quality, type: s.type || "m3u8"
          });
        });
        pushed = true;
      }
    } catch (e) { /* fall through */ }
    if (!pushed) {
      var proxied = "";
      try {
        var opts = { referer: base + "/", origin: base, userAgent: ua };
        if (cookie !== "") opts.cookie = cookie;
        proxied = proxy.m3u8(manifest, opts);
      } catch (e) {
        proxied = "";
      }
      if (proxied !== "") {
        data.streams.push({ url: proxied, name: src.label, quality: quality, type: "m3u8" });
        pushed = true;
      }
    }
    if (!pushed) {
      data.streams.push({ url: manifest, name: src.label, quality: quality, type: "m3u8" });
    }
  });
  // Subtitles: #nepuSubtitlePanel[data-content-id][data-episode-id] +
  // POST /ajax/subtitlecached {content_id, episode_id, video_id}.
  try {
    var panel = doc("#nepuSubtitlePanel");
    var contentId = "";
    var episodeId = "";
    try {
      contentId = (panel.attr("data-content-id") || "").trim();
      episodeId = (panel.attr("data-episode-id") || "").trim();
    } catch (e) {
      contentId = "";
      episodeId = "";
    }
    if (contentId !== "" && !isNaN(parseInt(contentId, 10))) {
      var vid = sources.length > 0 ? sources[0].id : "0";
      var subBody = null;
      try {
        subBody = http.post(
          base + "/ajax/subtitlecached",
          "content_id=" + utils.encode(contentId) +
          "&episode_id=" + utils.encode(episodeId || "0") +
          "&video_id=" + utils.encode(vid),
          {
            headers: nepuFetchHeaders({
              "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
              Accept: "application/json, text/javascript, */*; q=0.01",
              "X-Requested-With": "XMLHttpRequest",
              Referer: base
            })
          }
        );
      } catch (e) {
        subBody = null;
      }
      if (subBody) {
        var payload = null;
        try {
          payload = JSON.parse(subBody);
        } catch (e) {
          payload = null;
        }
        if (payload && payload.ok === true) {
          ((payload.results) || []).forEach(function (item) {
            item = item || {};
            var path = String(item.url || "");
            if (path.indexOf("/") !== 0) return;
            var lang = String(item.language || "").trim();
            if (lang === "") lang = "en";
            var parts = [];
            if (String(item.language_name || "").trim() !== "") parts.push(String(item.language_name || "").trim());
            if (String(item.release_name || "").trim() !== "") parts.push(String(item.release_name || "").trim());
            var name = parts.join(" · ");
            if (name === "") name = "Subtitle";
            data.subtitles.push({ name: name, url: base + path, lang: lang });
          });
        }
      }
    }
  } catch (e) { /* subtitles best-effort */ }
  return data;
}
