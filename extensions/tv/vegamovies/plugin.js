// VegaMovies plugin for Tori API (goja host).
// Ported from tori_api/controllers/tv/vegamovies.go
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// NOTE: info builds its page URL as BASE_URL + slug (verbatim Go quirk),
// so absolute-URL slugs yield empty skeletons on both sides — the parse
// machinery below is covered by node unit tests with saved page fixtures.
// vcloud/hubcloud links resolve through the proxy.video hubcloud chain;
// vegaResolveRedirect (unused in Go's moviesdrive twin) IS used here for
// 10gbps links.

var VG_CINEMETA = "https://v3-cinemeta.strem.io/meta";
var VG_URLS_JSON = "https://raw.githubusercontent.com/SaurabhKaperwan/Utils/refs/heads/main/urls.json";

var vgDynUrls = null;
var vgDynTs = 0;

function vgGetLatestBaseUrl(baseUrl, source) {
  var now = Math.floor(Date.now() / 1000);
  if (vgDynUrls === null || (now - vgDynTs) > 3600) {
    var body = http.get(VG_URLS_JSON);
    if (body) {
      try {
        var urls = JSON.parse(body);
        if (urls && typeof urls === "object") {
          vgDynUrls = urls;
          vgDynTs = now;
        }
      } catch (e) { /* keep previous */ }
    }
    if (vgDynUrls === null) {
      vgDynUrls = {};
      vgDynTs = now;
    }
  }
  if (vgDynUrls && typeof vgDynUrls[source] === "string" && vgDynUrls[source].trim() !== "") {
    return vgDynUrls[source];
  }
  return baseUrl;
}

function vgResolveLatestUrl(urlStr, source) {
  var m = String(urlStr || "").match(/^([a-z]+:\/\/[^\/]+)/i);
  if (!m) return urlStr;
  var base = m[1];
  var latest = vgGetLatestBaseUrl(base, source);
  if (base !== latest) return String(urlStr).split(base).join(latest);
  return urlStr;
}

function vgGetBaseUrl(u) {
  var m = String(u || "").match(/^([a-z]+:\/\/[^\/]+)/i);
  return m ? m[1] : "";
}

// vgResolveRedirect mirrors vegaResolveRedirect (7 manual HEAD hops with
// the vega UA; Location taken verbatim).
function vgResolveRedirect(startUrl) {
  var current = String(startUrl || "");
  for (var i = 0; i < 7; i++) {
    var res = http.fetch(current, {
      method: "HEAD",
      redirect: "manual",
      headers: { "User-Agent": "Mozilla/5.0 (Linux; Android 6.0; Nexus 5 Build/MRA58N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Mobile Safari/537.36" }
    });
    if (!res || res.status === 0) return "";
    if (res.status >= 300 && res.status < 400) {
      var loc = (res.headers && res.headers.location) || "";
      if (loc === "") break;
      current = loc;
    } else {
      break;
    }
  }
  return current;
}

function latest(page) {
  var p = (page === undefined || page === null || page === "") ? "1" : String(page);
  var out = [];
  var body = http.get(BASE_URL + "/page/" + p + "/");
  if (!body) return out;
  load(body)("div.movies-grid a").each(function (i, el) {
    var img = el.find("div.poster-image img").attr("data-src") || "";
    if (img === "") img = el.find("div.poster-image img").attr("src") || "";
    out.push({
      title: (el.find("p.poster-title").text() || "").split("Download ").join(""),
      img: img,
      slug: (el.attr("href") || "").split(BASE_URL).join(""),
      source: SOURCE_ID,
      url: el.attr("href") || ""
    });
  });
  return out;
}

function search(query, page) {
  var p = (page === undefined || page === null || page === "") ? "1" : String(page);
  var body = http.get(BASE_URL + "/search.php?q=" + utils.encode(String(query || "")) + "&page=" + p);
  var out = [];
  if (!body) return out;
  var resp;
  try {
    resp = JSON.parse(body);
  } catch (e) {
    return out;
  }
  (((resp && resp.hits) || [])).forEach(function (hit) {
    var d = (hit && hit.document) || {};
    out.push({
      title: String(d.post_title || "").split("Download ").join(""),
      img: d.post_thumbnail || "",
      slug: d.permalink || "",
      source: SOURCE_ID,
      url: d.permalink || ""
    });
  });
  return out;
}

function vgExtractImdbId(href) {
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

function vgFetchCinemeta(imdbId, tvType) {
  var body = http.get(VG_CINEMETA + "/" + tvType + "/" + imdbId + ".json");
  if (!body) return null;
  try {
    return JSON.parse(body);
  } catch (e) {
    return null;
  }
}

// vgDoubleAtob mirrors vegaExtractDoubleAtob (base64 of base64).
function vgDoubleAtob(html) {
  var m = String(html || "").match(/var\s+url\s*=\s*atob\s*\(\s*atob\s*\(\s*['"]([^'"]+)['"]\s*\)\s*\)/);
  if (!m) return "";
  var first = utils.base64Decode(m[1]);
  if (first === "") return "";
  return utils.base64Decode(first);
}

function vgIndexQuality(s) {
  if (!s) return 0;
  var m = String(s).match(/(\d{3,4})[pP]/);
  if (m) {
    var q = parseInt(m[1], 10);
    if (!isNaN(q)) return q;
  }
  var lower = String(s).toLowerCase();
  if (lower.indexOf("8k") >= 0) return 4320;
  if (lower.indexOf("4k") >= 0) return 2160;
  if (lower.indexOf("2k") >= 0) return 1440;
  return 0;
}

function info(slug, page, limit) {
  slug = String(slug || "");
  var pageUrl = BASE_URL + slug;
  var data = {
    title: "", slug: slug, img: "", url: pageUrl, year: "", rating: "N/A",
    type: "", creator: "", source: SOURCE_ID, alternativeTitle: "",
    status: "", desc: "", tags: [], episodes: [],
    totalEpisodes: 0, totalPages: 0, currentPage: 0
  };
  var body = http.get(pageUrl);
  var title = "", posterUrl = "", imdbId = "", description = "", docHtml = "";
  var isSeries = false, tvType = "movie";
  if (body) {
    var doc = load(body);
    title = ((doc("h1.post-title").text() || "").split("Download ").join("")).trim();
    posterUrl = doc("main.page-body p img").attr("src") || "";
    if (posterUrl === "") posterUrl = doc("main.page-body p img").attr("src") || "";
    doc('a[href*="imdb"]').each(function (i, el) {
      if (imdbId !== "") return;
      imdbId = vgExtractImdbId(el.attr("href") || "");
    });
    doc("h3").each(function (i, s) {
      if (/Series[\s\-]*SYNOPSIS\/PLOT|Series Info|Series synopsis\/PLOT/i.test(s.text() || "")) {
        isSeries = true;
        tvType = "series";
      }
    });
    doc("h3").each(function (i, s) {
      if (s.find("span").length() > 0 && /SYNOPSIS\/PLOT/i.test(s.find("span").text() || "")) {
        var next = s.next();
        if (next.length() > 0) description = next.text() || "";
      }
    });
    try {
      docHtml = doc("main").html() || "";
    } catch (e) {
      docHtml = "";
    }
  }
  data.title = title;
  data.img = posterUrl;
  data.desc = description;
  if (imdbId !== "") {
    var cm = vgFetchCinemeta(imdbId, tvType);
    if (cm && cm.meta) {
      var meta = cm.meta;
      if (meta.name) data.title = title;
      if (meta.poster) data.img = meta.poster;
      if (meta.description) data.desc = meta.description;
      if (meta.imdbRating) data.rating = meta.imdbRating;
      if (meta.year) data.year = meta.year;
      ((meta.genre || [])).forEach(function (g) {
        data.tags.push({ name: g, slug: g });
      });
      if (Array.isArray(meta.cast) && meta.cast.length > 0) data.creator = meta.cast.join(", ");
    }
  }
  if (isSeries) {
    data.type = "series";
    data.episodes = vgSeriesEpisodes(docHtml, imdbId, tvType);
  } else {
    data.type = "movie";
    data.episodes = vgMovieEpisodes(docHtml);
  }
  data.episodes.reverse();
  return data;
}

function vgFetchVcloudLinks(pageUrl) {
  var links = [];
  var body = http.get(pageUrl);
  if (!body) return links;
  load(body)("p > a").each(function (i, s) {
    var href = s.attr("href") || "";
    if (href !== "" && href.toLowerCase().indexOf("vcloud") >= 0) links.push(href);
  });
  return links;
}

function vgSeriesEpisodes(htmlContent, imdbId, tvType) {
  var episodes = [];
  if (!htmlContent) return episodes;
  var doc = load(htmlContent);
  var qualityRe = /(4K|[0-9]*0p)/i;
  var seasonRe = /(?:Season |S)(\d+)/;
  var epMap = {};
  var keyOrder = [];
  doc("h3, h5").each(function (i, s) {
    var text = s.text() || "";
    if (text.toLowerCase().indexOf("zip") >= 0) return;
    if (!qualityRe.test(text)) return;
    var sm = text.match(seasonRe);
    var season = sm ? parseInt(sm[1], 10) : 0;
    var aTags = null;
    var next = s.nextFiltered("p");
    if (next.length() > 0) {
      aTags = next.find("a");
    } else {
      aTags = s.find("a");
    }
    var episodeLink = "";
    aTags.each(function (j, a) {
      if (episodeLink !== "") return;
      var href = a.attr("href") || "";
      if (href === "") return;
      var lt = (a.text() || "").toLowerCase();
      if (lt.indexOf("v-cloud") >= 0 || lt.indexOf("episode") >= 0 || lt.indexOf("download") >= 0) {
        episodeLink = href;
      }
    });
    if (episodeLink === "") {
      aTags.each(function (j, a) {
        if (episodeLink !== "") return;
        var href = a.attr("href") || "";
        if (href === "") return;
        if ((a.text() || "").toLowerCase().indexOf("g-direct") >= 0) episodeLink = href;
      });
    }
    if (episodeLink === "") return;
    var vlinks = vgFetchVcloudLinks(episodeLink);
    for (var k = 0; k < vlinks.length; k++) {
      var key = "S" + season + ":E" + (k + 1);
      if (epMap[key]) {
        epMap[key].push(vlinks[k]);
      } else {
        epMap[key] = [vlinks[k]];
        keyOrder.push(key);
      }
    }
  });
  var cinemeta = null;
  if (imdbId) cinemeta = vgFetchCinemeta(imdbId, tvType);
  keyOrder.forEach(function (key) {
    var urls = epMap[key];
    var km = key.match(/^S(\d+):E(\d+)$/);
    var ks = km ? parseInt(km[1], 10) : 0, ke = km ? parseInt(km[2], 10) : 0;
    var epName = "";
    if (cinemeta && cinemeta.meta && Array.isArray(cinemeta.meta.videos)) {
      for (var i = 0; i < cinemeta.meta.videos.length; i++) {
        var v = cinemeta.meta.videos[i] || {};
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

function vgFindVcloudLink(pageUrl) {
  var body = http.get(pageUrl);
  if (!body) return vgFindGDirect(pageUrl);
  var doc = load(body);
  var result = "";
  doc("a").each(function (i, s) {
    if (result !== "") return;
    var href = s.attr("href") || "";
    if (href === "") return;
    var lt = (s.text() || "").toLowerCase();
    if (lt.indexOf("v-cloud") >= 0 || lt.indexOf("vcloud") >= 0) result = href;
  });
  if (result === "") result = vgFindGDirect(pageUrl);
  return result;
}

function vgFindGDirect(pageUrl) {
  var body = http.get(pageUrl);
  if (!body) return "";
  var doc = load(body);
  var result = "";
  doc("a").each(function (i, s) {
    if (result !== "") return;
    var href = s.attr("href") || "";
    if (href === "") return;
    var lt = (s.text() || "").toLowerCase();
    if (lt.indexOf("g-direct") >= 0 || lt.indexOf("gdirect") >= 0) result = href;
  });
  return result;
}

function vgMovieEpisodes(htmlContent) {
  if (!htmlContent) return [];
  var doc = load(htmlContent);
  var allUrls = [];
  doc("a").each(function (i, s) {
    if (s.find("button.dwd-button").length() === 0) return;
    var href = s.attr("href") || "";
    if (href === "") return;
    var found = vgFindVcloudLink(href);
    if (found !== "") allUrls.push(found);
  });
  if (allUrls.length === 0) return [];
  return [{ ep: "1", title: "", by: "", createdAt: "", url: allUrls[0], epId: allUrls.join(",") }];
}

function vgResolveVcloudPage(vcloudUrl) {
  var m = String(vcloudUrl || "").match(/^([a-z]+:\/\/[^\/]+)/i);
  var base = m ? m[1] : "";
  var body = http.get(vcloudUrl);
  if (!body) return "";
  var doc = load(body);
  var resolved = "";
  if (vcloudUrl.indexOf("/video/") >= 0) {
    doc("div.vd > center > a").each(function (i, s) {
      if (resolved !== "") return;
      var href = s.attr("href") || "";
      if (href !== "") resolved = href;
    });
  }
  if (resolved === "") {
    doc("script").each(function (i, s) {
      if (resolved !== "") return;
      var txt = s.text() || "";
      if (txt.indexOf("var url") < 0) return;
      if (vcloudUrl.indexOf("vcloud") >= 0) resolved = vgDoubleAtob(txt);
      if (resolved === "") {
        var mm = txt.match(/var url = '([^']*)'/);
        if (mm) resolved = mm[1];
      }
    });
  }
  if (resolved === "") return "";
  if (resolved.indexOf("https://") !== 0 && resolved.indexOf("http://") !== 0) {
    resolved = base + resolved;
  }
  return resolved;
}

function vgBuzzServer(linkUrl) {
  var res = http.fetch(String(linkUrl || "") + "/download", {
    redirect: "manual",
    headers: {
      "User-Agent": "Mozilla/5.0 (Linux; Android 6.0; Nexus 5 Build/MRA58N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Mobile Safari/537.36",
      "Referer": String(linkUrl || "")
    }
  });
  if (!res || res.status === 0) return "";
  var hx = (res.headers && res.headers["hx-redirect"]) || "";
  if (hx === "") return "";
  if (hx.indexOf("http") === 0) return hx;
  return vgGetBaseUrl(linkUrl) + hx;
}

function vgExtractVcloudStreams(vcloudUrl) {
  var streams = [];
  var source = "vcloud";
  if (String(vcloudUrl || "").toLowerCase().indexOf("hubcloud") >= 0) source = "hubcloud";
  var latestUrl = vgResolveLatestUrl(vcloudUrl, source);
  var resolvedUrl = vgResolveVcloudPage(latestUrl);
  if (resolvedUrl === "") return streams;
  var body = http.get(resolvedUrl);
  if (!body) return streams;
  var doc = load(body);
  var pxlUrl = "";
  doc("script").each(function (i, el) {
    var txt = el.text() || "";
    if (txt.indexOf("var pxl") < 0) return;
    var m = txt.match(/var\s+pxl\s*=\s*["']([^"']+)["']/);
    if (m) pxlUrl = m[1];
  });
  var headerText = (doc("div.card-header").text() || "").trim();
  var sizeText = (doc("i#size").text() || "").trim();
  doc("h2 a.btn").each(function (i, el) {
    var link = el.attr("href") || "";
    if (link === "") return;
    var text = (el.text() || "").trim();
    var quality = vgIndexQuality(headerText);
    var qualityStr = quality + "p";
    if (quality === 0) qualityStr = "HD";
    if (sizeText !== "") qualityStr = qualityStr + " [" + sizeText + "]";
    var lowerText = text.toLowerCase();
    function push(url, name, type) {
      streams.push({ url: url, name: name, quality: qualityStr, type: type });
    }
    if (lowerText.indexOf("fsl") >= 0 && lowerText.indexOf("server") >= 0 && lowerText.indexOf("fslv2") < 0) {
      push(link, "V-Cloud [FSL Server]", "mp4");
    } else if (lowerText.indexOf("fslv2") >= 0) {
      push(link, "V-Cloud [FSLv2]", "mp4");
    } else if (lowerText.indexOf("mega server") >= 0) {
      push(link, "V-Cloud [Mega Server]", "mp4");
    } else if (lowerText.indexOf("download file") >= 0) {
      push(link, "V-Cloud", "mp4");
    } else if (lowerText.indexOf("buzzserver") >= 0) {
      push(link, "V-Cloud [BuzzServer]", "mp4");
      var finalUrl = vgBuzzServer(link);
      if (finalUrl !== "") push(finalUrl, "V-Cloud [BuzzServer Direct]", "mp4");
    } else if (link.toLowerCase().indexOf("pixeldra") >= 0) {
      var pixelLink = pxlUrl !== "" ? pxlUrl : link;
      var pbase = vgGetBaseUrl(pixelLink);
      var finalUrl;
      if (pixelLink.toLowerCase().indexOf("download") >= 0) {
        finalUrl = pixelLink;
      } else {
        var fileId = pixelLink.substring(pixelLink.lastIndexOf("/") + 1);
        finalUrl = pbase + "/api/file/" + fileId + "?download";
      }
      push(finalUrl, "V-Cloud [Pixeldrain]", "mp4");
    } else if (lowerText.indexOf("10gbps") >= 0 || lowerText.indexOf("server : 10gbps") >= 0) {
      var redirectUrl = vgResolveRedirect(link);
      if (redirectUrl !== "") {
        if (redirectUrl.indexOf("link=") >= 0) {
          redirectUrl = redirectUrl.substring(redirectUrl.lastIndexOf("link=") + 5);
        }
        push(redirectUrl, "V-Cloud [Download]", "mp4");
      }
    } else if (lowerText.indexOf("g-direct") >= 0 || lowerText.indexOf("gdirect") >= 0) {
      var ex;
      try {
        ex = proxy.video("hubcloud", link);
      } catch (e) {
        ex = null;
      }
      if (ex && ex.source && ex.source.length > 0) {
        ex.source.forEach(function (s) {
          push(s.url, "V-Cloud [G-Direct]", s.type);
        });
      } else {
        push(link, "V-Cloud [G-Direct]", "direct");
      }
    } else {
      var ex2;
      try {
        ex2 = proxy.video("hubcloud", link);
      } catch (e) {
        ex2 = null;
      }
      if (ex2 && ex2.source && ex2.source.length > 0) {
        ex2.source.forEach(function (s) {
          push(s.url, s.name, s.type);
        });
      } else {
        push(link, "V-Cloud", "direct");
      }
    }
  });
  return streams;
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
    if (lower.indexOf("vcloud") >= 0 || lower.indexOf("hubcloud") >= 0) {
      vgExtractVcloudStreams(rawUrl).forEach(function (s) { data.streams.push(s); });
    } else {
      var ex;
      try {
        ex = proxy.video("hubcloud", rawUrl);
      } catch (e) {
        ex = null;
      }
      if (ex && ex.source && ex.source.length > 0) {
        ex.source.forEach(function (s) { data.streams.push(s); });
      } else {
        var m = String(rawUrl).match(/(1080p|720p|480p|2160p|4K)/i);
        data.streams.push({
          url: rawUrl, name: "Direct Link", quality: m ? m[1].toUpperCase() : "HD", type: "direct"
        });
      }
    }
  });
  data.streams.reverse();
  return data;
}
