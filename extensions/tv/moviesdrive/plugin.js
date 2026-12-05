// MoviesDrive plugin for Tori API (goja host).
// Ported from tori_api/controllers/tv/moviesdrive.go
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Dynamic base URLs come from the urls.json list (module-level 1h cache,
// mirroring the Go package vars). vcloud/hubcloud links resolve through
// the proxy.video hubcloud chain; everything else is verbatim.

var MD_STATIC = "https://new2.moviesdrive.christmas";
var MD_AIOMETQA = "https://aiometadata.elfhosted.com/stremio/9197a4a9-2f5b-4911-845e-8704c520bdf7/meta";
var MD_URLS_JSON = "https://raw.githubusercontent.com/SaurabhKaperwan/Utils/refs/heads/main/urls.json";

var mdDynUrls = null;
var mdDynTs = 0;

// mdGetLatestBaseUrl mirrors moviesDriveGetLatestBaseUrl (1h memo; on
// fetch/parse failure the previous map is kept, like Go).
function mdGetLatestBaseUrl(baseUrl, source) {
  var now = Math.floor(Date.now() / 1000);
  if (mdDynUrls === null || (now - mdDynTs) > 3600) {
    var body = http.get(MD_URLS_JSON);
    if (body) {
      try {
        var urls = JSON.parse(body);
        if (urls && typeof urls === "object") {
          mdDynUrls = urls;
          mdDynTs = now;
        }
      } catch (e) { /* keep previous */ }
    }
    if (mdDynUrls === null) {
      mdDynUrls = {};
      mdDynTs = now;
    }
  }
  if (mdDynUrls && typeof mdDynUrls[source] === "string" && mdDynUrls[source].trim() !== "") {
    return mdDynUrls[source];
  }
  return baseUrl;
}

function mdResolveMainUrl() {
  return mdGetLatestBaseUrl(MD_STATIC, "moviesdrive");
}

// mdResolveLatestUrl mirrors moviesDriveResolveLatestUrl (swap base host
// when the dynamic list disagrees).
function mdResolveLatestUrl(urlStr, source) {
  var m = String(urlStr || "").match(/^([a-z]+:\/\/[^\/]+)/i);
  if (!m) return urlStr;
  var base = m[1];
  var latest = mdGetLatestBaseUrl(base, source);
  if (base !== latest) return urlStr.split(base).join(latest);
  return urlStr;
}

function mdProxyImage(img) {
  if (!img) return "";
  return proxy.image(img, MD_STATIC + "/");
}

function mdCard(el, baseUrl) {
  var title = (el.find("p").text() || "").split("Download ").join("").trim();
  var href = el.attr("href") || "";
  var poster = el.find("img").attr("src") || "";
  var slug = href;
  if (href.indexOf(baseUrl) === 0) slug = href.substring(baseUrl.length);
  return { title: title, img: mdProxyImage(poster), slug: slug, source: SOURCE_ID, url: href };
}

function latest(page) {
  var p = (page === undefined || page === null || page === "") ? "1" : String(page);
  var baseUrl = mdResolveMainUrl();
  var out = [];
  var body = http.get(baseUrl + "/page/" + p + "/");
  if (!body) return out;
  var doc = load(body);
  doc("#moviesGridMain > a").each(function (i, el) {
    out.push(mdCard(el, baseUrl));
  });
  return out;
}

function search(query, page) {
  var p = (page === undefined || page === null || page === "") ? "1" : String(page);
  var baseUrl = mdResolveMainUrl();
  var body = http.get(baseUrl + "/search.php?q=" + utils.encode(String(query || "")) + "&page=" + p);
  var out = [];
  if (!body) return out;
  var resp;
  try {
    resp = JSON.parse(body);
  } catch (e) {
    return out;
  }
  ((resp && resp.hits) || []).forEach(function (hit) {
    var d = (hit && hit.document) || {};
    var title = String(d.post_title || "").split("Download ").join("");
    var permalink = d.permalink || "";
    if (permalink.indexOf("http") !== 0) permalink = baseUrl + permalink;
    var slug = permalink;
    if (slug.indexOf(baseUrl) === 0) slug = slug.substring(baseUrl.length);
    out.push({ title: title, img: mdProxyImage(d.post_thumbnail || ""), slug: slug, source: SOURCE_ID, url: permalink });
  });
  return out;
}

// mdExtractImdbId mirrors moviesDriveExtractImdbId.
function mdExtractImdbId(href) {
  var m = String(href || "").match(/title\/(tt\d+)/);
  if (m) return m[1];
  var cut = String(href || "").indexOf("title/");
  if (cut >= 0) {
    var rest = String(href).substring(cut + 6).replace(/^\/+/, "");
    var part = rest.split("/")[0] || "";
    if (part.indexOf("tt") === 0) return part;
  }
  return "";
}

function mdHasSeasonHeaders(htmlContent) {
  if (!htmlContent) return false;
  var doc = load(htmlContent);
  var re = /season\s*\d+/i;
  var found = false;
  doc("h5 > a").each(function (i, s) {
    if (found) return;
    if ((s.text() || "").toLowerCase().indexOf("zip") >= 0) return;
    var mainTitle = (s.parent().prev().text() || "").trim();
    if (re.test(mainTitle)) found = true;
  });
  return found;
}

// mdAiMetaMatches mirrors moviesDriveAiMetaMatches (significant tokens).
function mdAiMetaMatches(aiMeta, scrapedTitle) {
  if (!aiMeta) return false;
  var metaName = String((aiMeta.meta && aiMeta.meta.name) || "").toLowerCase().trim();
  if (metaName === "") return false;
  if (!scrapedTitle) return true;
  var scraped = String(scrapedTitle).toLowerCase().trim();
  if (scraped === metaName) return true;
  var toks = scraped.split(/[^\w]+/);
  var matches = 0;
  for (var i = 0; i < toks.length; i++) {
    if (toks[i].length <= 3) continue;
    if (metaName.indexOf(toks[i]) >= 0) matches++;
  }
  return matches >= 1;
}

function mdFetchAiMeta(imdbId, tvType) {
  var body = http.get(MD_AIOMETQA + "/" + tvType + "/" + imdbId + ".json");
  if (!body) return null;
  try {
    return JSON.parse(body);
  } catch (e) {
    return null;
  }
}

// mdFetchEpisodeGroups mirrors moviesDriveFetchEpisodeLinks (span layout
// with global href dedupe, else flat archive layout).
function mdFetchEpisodeGroups(pageUrl) {
  var groups = [];
  var seen = {};
  var body = http.get(pageUrl);
  if (!body) return groups;
  var doc = load(body);
  var spanEpRe = /Ep(\d{2})/;
  var archiveEpRe = /ep\s*0?(\d+)/i;
  function isHost(href) {
    var l = String(href || "").toLowerCase();
    return l.indexOf("hubcloud") >= 0 || l.indexOf("gdflix") >= 0 || l.indexOf("gdlink") >= 0;
  }
  var spans = doc("span:matches((?i)(Ep))");
  if (spans.length() > 0) {
    spans.each(function (i, el) {
      var epNum = 0;
      var m = (el.text() || "").match(spanEpRe);
      if (m) epNum = parseInt(m[1], 10);
      var epLinks = [];
      var hTag = el.parent().next();
      for (;;) {
        if (hTag.length() === 0) break;
        var text = (hTag.text() || "").toLowerCase();
        if (text.indexOf("hubcloud") < 0 && text.indexOf("gdflix") < 0 && text.indexOf("gdlink") < 0) break;
        hTag.find("a").each(function (j, a) {
          var href = a.attr("href") || "";
          if (href !== "" && !seen[href]) {
            seen[href] = true;
            epLinks.push(href);
          }
        });
        hTag = hTag.next();
      }
      if (epLinks.length > 0) groups.push({ ep: epNum, links: epLinks });
    });
    return groups;
  }
  var currentEp = 0, currentLinks = [];
  function flush() {
    if (currentLinks.length > 0) {
      groups.push({ ep: currentEp, links: currentLinks });
      currentLinks = [];
    }
  }
  doc("h5").each(function (i, h5) {
    var a = h5.find("a");
    if (a.length() > 0) {
      var href = a.attr("href") || "";
      if (href !== "" && isHost(href)) {
        if (!seen[href]) {
          seen[href] = true;
          currentLinks.push(href);
        }
        return;
      }
    }
    var text = (h5.text() || "").trim();
    var m = text.match(archiveEpRe);
    if (m) {
      flush();
      currentEp = parseInt(m[1], 10);
    }
  });
  flush();
  return groups;
}

function info(slug, page, limit) {
  slug = String(slug || "");
  var baseUrl = mdResolveMainUrl();
  var pageUrl = baseUrl + slug;
  var data = {
    title: "", slug: slug, img: "", url: pageUrl, year: "", rating: "N/A",
    type: "", creator: "", source: SOURCE_ID, alternativeTitle: "",
    status: "", desc: "", tags: [], episodes: [],
    totalEpisodes: 0, totalPages: 0, currentPage: 0
  };
  var body = http.get(pageUrl);
  if (!body) return data;
  var doc = load(body);
  var title = "";
  var titleTag = (doc("title").first().text() || "").trim();
  if (titleTag !== "") {
    title = titleTag.split("Download ").join("").trim();
  }
  if (!title) {
    var h1 = (doc("h1.post-title").text() || "").trim();
    if (h1 !== "") title = h1.split("Download ").join("");
  }
  if (!title) {
    var h1f = (doc("h1").first().text() || "").trim();
    if (h1f !== "") title = h1f.split("Download ").join("");
  }
  var posterUrl = doc("main > p > img").attr("src") || "";
  if (posterUrl === "") posterUrl = doc("main img").first().attr("src") || "";
  var imdbId = "";
  doc('a[href*="imdb"]').each(function (i, el) {
    if (imdbId !== "") return;
    imdbId = mdExtractImdbId(el.attr("href") || "");
  });
  var seasonRe = /season\s*\d+/i;
  var lowerTitle = title.toLowerCase();
  var seasonSlugRe = /season[-_]?\d+|\/s\d+\b/i;
  var isSeries = lowerTitle.indexOf("episode") >= 0 || seasonRe.test(title) ||
    lowerTitle.indexOf("series") >= 0 || seasonRe.test(slug) || seasonSlugRe.test(slug);
  var docHtml = "";
  try {
    docHtml = doc("main").html() || "";
  } catch (e) {
    docHtml = "";
  }
  if (docHtml === "") {
    try {
      docHtml = doc("body").html() || "";
    } catch (e) {
      docHtml = "";
    }
  }
  if (!isSeries && mdHasSeasonHeaders(docHtml)) isSeries = true;
  var tvType = isSeries ? "series" : "movie";
  var aiMeta = null;
  if (imdbId !== "") {
    aiMeta = mdFetchAiMeta(imdbId, tvType);
    if (aiMeta && mdAiMetaMatches(aiMeta, title)) {
      var meta = aiMeta.meta || {};
      if (meta.description) data.desc = meta.description;
      if (meta.poster && meta.poster.indexOf("missing_poster") < 0) posterUrl = meta.poster;
      if (meta.imdbRating) data.rating = meta.imdbRating;
      if (meta.year) data.year = meta.year;
      ((meta.genre || [])).forEach(function (g) {
        data.tags.push({ name: g, slug: g });
      });
      var castNames = [];
      (((meta.app_extras || {}).cast) || []).forEach(function (c) {
        if (c && c.name) castNames.push(c.name);
      });
      if (castNames.length > 0) data.creator = castNames.join(", ");
    } else {
      aiMeta = null;
    }
  }
  data.title = title;
  data.img = mdProxyImage(posterUrl);
  if (isSeries) {
    data.type = "tv";
    data.episodes = mdSeriesEpisodes(docHtml, aiMeta);
  } else {
    data.type = "movie";
    data.episodes = mdMovieEpisodes(docHtml);
  }
  data.episodes.reverse();
  return data;
}

function mdSeriesEpisodes(htmlContent, aiMeta) {
  var episodes = [];
  if (!htmlContent) return episodes;
  var doc = load(htmlContent);
  var epMap = {};
  var keyOrder = [];
  var realSeasonRe = /(?:Season |S)(\d+)/;
  doc("h5 > a").each(function (i, button) {
    if (/zip/i.test(button.text() || "")) return;
    var mainTitle = (button.parent().prev().text() || "").trim();
    var realSeason = 0;
    var sm = mainTitle.match(realSeasonRe);
    if (sm) realSeason = parseInt(sm[1], 10);
    var episodeLink = button.attr("href") || "";
    if (episodeLink === "") return;
    var groups = mdFetchEpisodeGroups(episodeLink);
    var e = 1;
    groups.forEach(function (grp) {
      var epNum = (grp.ep || 0) > 0 ? grp.ep : 0;
      if (epNum > 0) {
        e = epNum;
      } else {
        epNum = e;
      }
      var key = "S" + realSeason + ":E" + epNum;
      if (epMap[key]) {
        epMap[key] = epMap[key].concat(grp.links);
      } else {
        epMap[key] = (grp.links || []).slice();
        keyOrder.push(key);
      }
      e++;
    });
  });
  keyOrder.forEach(function (key) {
    var urls = epMap[key];
    if (!urls || urls.length === 0) return;
    var km = key.match(/^S(\d+):E(\d+)$/);
    var ks = km ? parseInt(km[1], 10) : 0, ke = km ? parseInt(km[2], 10) : 0;
    var epName = "";
    if (aiMeta && aiMeta.meta && Array.isArray(aiMeta.meta.videos)) {
      for (var i = 0; i < aiMeta.meta.videos.length; i++) {
        var v = aiMeta.meta.videos[i] || {};
        if (v.season === ks && v.episode === ke) {
          epName = v.name || v.title || "";
          break;
        }
      }
    }
    episodes.push({ ep: key, title: epName, by: "", createdAt: "", url: urls[0], epId: urls.join(",") });
  });
  episodes.sort(function (a, b) {
    function k(ep) {
      var m = String(ep || "").match(/^S(\d+):E(\d+)$/);
      return m ? [parseInt(m[1], 10), parseInt(m[2], 10)] : [0, 0];
    }
    var ka = k(a.ep), kb = k(b.ep);
    if (ka[0] !== kb[0]) return ka[0] - kb[0];
    return ka[1] - kb[1];
  });
  return episodes;
}

// mdVisitAndCollect mirrors moviesDriveVisitAndCollect (45-link cap
// checked at entry, like Go).
function mdVisitAndCollect(pageUrl, collector, seen) {
  if (collector.length >= 3 * 15) return;
  var body = http.get(pageUrl);
  if (!body) return;
  var re = /hubcloud|gdflix|gdlink/i;
  load(body)("a").each(function (i, el) {
    var href = el.attr("href") || "";
    if (href !== "" && re.test(href) && !seen[href]) {
      seen[href] = true;
      collector.push(href);
    }
  });
}

function mdMovieEpisodes(htmlContent) {
  if (!htmlContent) return [];
  var doc = load(htmlContent);
  var allUrls = [];
  var seen = {};
  doc("h5 > a").each(function (i, button) {
    var link = button.attr("href") || "";
    if (link === "") return;
    mdVisitAndCollect(link, allUrls, seen);
  });
  if (allUrls.length === 0) return [];
  return [{ ep: "1", title: "", by: "", createdAt: "", url: allUrls[0], epId: allUrls.join(",") }];
}

function mdHubQuality(rawUrl) {
  var m = String(rawUrl || "").match(/(1080p|720p|480p|2160p|4K)/i);
  return m ? m[1].toUpperCase() : "HD";
}

function watch(epId, slugParam) {
  epId = String(epId || "");
  // Go 400s on missing id (dispatch covers).
  var slug = String(slugParam || "");
  var data = {
    title: String(slug).split("/download-").join(" ").split("/").join(" ").split("-").join(" ").trim(),
    slug: slug, url: epId, thumbnail: "", source: SOURCE_ID, streams: [], subtitles: []
  };
  epId.split(",").forEach(function (part) {
    var rawUrl = part.trim();
    if (rawUrl === "") return;
    var lower = rawUrl.toLowerCase();
    function pushHub(url) {
      var ex;
      try {
        ex = proxy.video("hubcloud", url);
      } catch (e) {
        return;
      }
      ((ex && ex.source) || []).forEach(function (s) { data.streams.push(s); });
    }
    if (lower.indexOf("vcloud") >= 0 || lower.indexOf("hubcloud") >= 0) {
      pushHub(mdResolveLatestUrl(rawUrl, "hubcloud"));
    } else {
      var before = data.streams.length;
      pushHub(rawUrl);
      if (data.streams.length === before) {
        data.streams.push({
          url: rawUrl, name: "Direct Link", quality: mdHubQuality(rawUrl), type: "direct"
        });
      }
    }
  });
  data.streams.reverse();
  return data;
}
