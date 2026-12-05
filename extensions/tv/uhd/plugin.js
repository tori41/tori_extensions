// UhdMovies plugin for Tori API (goja host).
// Ported from tori_api/controllers/tv/uhd.go
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// NOTE: info builds its page URL as BASE_URL + slug (verbatim Go quirk),
// so slugs that are absolute .ceo URLs yield empty skeletons on both sides.
// The Hrefli bypass is ported verbatim (form dances, manual redirect,
// first-10000-chars body scan); Driveseed assembly uses the
// proxy.driveseed bridge (info.Name -> Name, stream label -> Type).

var UHD_TMDB = "https://api.themoviedb.org/3";
var UHD_TMDB_KEY = "6c5531ab27def1ba7c317754e4a08c20";
var UHD_CINEMETA = "https://v3-cinemeta.strem.io/meta";

// uhdGoEscape mirrors url.Values.Encode escaping (QueryEscape: space -> +,
// and !'()* escaped unlike encodeURIComponent).
function uhdGoEscape(s) {
  return encodeURIComponent(String(s))
    .replace(/%20/g, "+")
    .replace(/!/g, "%21").replace(/'/g, "%27")
    .replace(/\(/g, "%28").replace(/\)/g, "%29")
    .replace(/\*/g, "%2A");
}

function uhdFormEncode(obj) {
  return Object.keys(obj).sort().map(function (k) {
    return uhdGoEscape(k) + "=" + uhdGoEscape(obj[k]);
  }).join("&");
}

function uhdExtractTitle(raw) {
  var m = String(raw || "").match(/(^.*\)\d*)/);
  return m ? m[1] : String(raw || "");
}

function uhdCleanTitle(raw) {
  var t = String(raw || "");
  t = t.replace(/\s*\([^)]*\)/g, "");
  t = t.replace(/\s*Season\s*\d*|\s*S0\d*/gi, "");
  return t.trim();
}

function uhdExtractYear(raw) {
  var m = String(raw || "").match(/\((\d{4})\)/);
  return m ? m[1] : "";
}

function uhdExtractQuality(title) {
  var m = String(title || "").match(/(1080p|720p|480p|2160p|4K)/i);
  return m ? m[1].toUpperCase() : "HD";
}

function uhdIsDriveseed(u) {
  u = String(u || "");
  return u.indexOf("driveseed.org") >= 0 || u.indexOf("driveleech.org") >= 0 ||
    u.indexOf("driveleech.pro") >= 0 || u.indexOf("driveleech.net") >= 0;
}

function uhdCard(doc, article) {
  var h1 = article.find("h1.sanket").text() || "";
  if (h1.indexOf("Download ") === 0) h1 = h1.substring(9);
  var href = article.find("div.entry-image > a").attr("href") || "";
  var poster = article.find("div.entry-image > a > img").attr("src") || "";
  if (poster === "") poster = article.find("div.entry-image > a > img").attr("data-src") || "";
  return {
    title: uhdExtractTitle(h1),
    img: poster,
    slug: href.split(BASE_URL).join(""),
    source: SOURCE_ID,
    url: href
  };
}

function latest(page) {
  var p = (page === undefined || page === null || page === "") ? "1" : String(page);
  var cat = "";
  var pageUrl = BASE_URL;
  if (cat !== "") pageUrl = BASE_URL + "/" + cat;
  if (p !== "1") pageUrl = pageUrl + "/page/" + p + "/";
  var out = [];
  var body = http.get(pageUrl);
  if (!body) return out;
  var doc = load(body);
  doc("article.gridlove-post").each(function (i, el) {
    out.push(uhdCard(doc, el));
  });
  return out;
}

function search(query, page) {
  // Go 400s on empty query (dispatch never sees it — mirror as [] via
  // the failure contract: no error channel in JS).
  if (String(query || "") === "") return null;
  var url = BASE_URL + "?s=" + utils.encode(String(query));
  var out = [];
  var body = http.get(url);
  if (!body) return out;
  var doc = load(body);
  doc("article.gridlove-post").each(function (i, el) {
    out.push(uhdCard(doc, el));
  });
  return out;
}

// uhdTmdbIds mirrors fetchTmdbIds (search -> external_ids).
function uhdTmdbIds(title, year, isSeries) {
  var result = { tmdbId: 0, imdbId: "" };
  var mediaType = isSeries ? "tv" : "movie";
  var url = UHD_TMDB + "/search/" + mediaType + "?api_key=" + UHD_TMDB_KEY + "&query=" + utils.encode(title);
  if (year !== "") url += isSeries ? "&first_air_date_year=" + year : "&year=" + year;
  var body = http.get(url);
  if (!body) return result;
  var parsed;
  try {
    parsed = JSON.parse(body);
  } catch (e) {
    return result;
  }
  var results = (parsed && parsed.results) || [];
  if (results.length === 0) return result;
  result.tmdbId = results[0].id || 0;
  var extBody = http.get(UHD_TMDB + "/" + mediaType + "/" + result.tmdbId + "/external_ids?api_key=" + UHD_TMDB_KEY);
  if (!extBody) return result;
  try {
    result.imdbId = (JSON.parse(extBody).imdb_id) || "";
  } catch (e) { /* keep */ }
  return result;
}

function uhdCinemeta(imdbId, isSeries) {
  if (!imdbId) return null;
  var body = http.get(UHD_CINEMETA + "/" + (isSeries ? "series" : "movie") + "/" + imdbId + ".json");
  if (!body) return null;
  try {
    var parsed = JSON.parse(body);
    return (parsed && parsed.meta) || null;
  } catch (e) {
    return null;
  }
}

// uhdBypass mirrors bypassHrefli (GET form -> POST -> POST -> ?go= token
// cookie + manual redirect -> meta refresh -> first-10000-chars scan).
function uhdBypass(inputUrl) {
  inputUrl = String(inputUrl || "");
  var m = inputUrl.match(/^([a-z]+:\/\/[^\/]+)/i);
  var host = m ? m[1] : "";
  var formBody = http.get(inputUrl);
  if (!formBody) return "";
  var doc = load(formBody);
  var form = doc("form#landing");
  var formUrl = form.attr("action") || "";
  var formData = {};
  var hasData = false;
  form.find("input").each(function (i, el) {
    var name = el.attr("name") || "";
    if (name !== "") {
      formData[name] = el.attr("value") || "";
      hasData = true;
    }
  });
  if (formUrl === "" || !hasData) return "";
  var formBody2 = http.post(formUrl, uhdFormEncode(formData), {
    headers: { "Content-Type": "application/x-www-form-urlencoded" }
  });
  if (!formBody2) return "";
  var doc2 = load(formBody2);
  var form2 = doc2("form#landing");
  var formUrl2 = form2.attr("action") || "";
  var formData2 = {};
  var hasData2 = false;
  form2.find("input").each(function (i, el) {
    var name = el.attr("name") || "";
    if (name !== "") {
      formData2[name] = el.attr("value") || "";
      hasData2 = true;
    }
  });
  if (formUrl2 === "" || !hasData2) return "";
  var post2 = http.post(formUrl2, uhdFormEncode(formData2), {
    headers: { "Content-Type": "application/x-www-form-urlencoded" }
  });
  if (!post2) return "";
  var skToken = "";
  var gm = post2.match(/\?go=([^"'\s]+)/);
  if (gm) skToken = gm[1];
  var wpHttp2 = "";
  var doc3 = load(post2);
  doc3("form#landing input").each(function (i, el) {
    if ((el.attr("name") || "") === "_wp_http2") wpHttp2 = el.attr("value") || "";
  });
  for (var k in formData2) {
    if (k === "_wp_http2") wpHttp2 = formData2[k];
  }
  if (skToken === "") return "";
  var goRes = http.fetch(host + "?go=" + skToken, {
    redirect: "manual",
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
      "Cookie": skToken + "=" + wpHttp2
    }
  });
  if (!goRes || !goRes.body) return "";
  var driveUrl = "";
  load(goRes.body)("meta[http-equiv='refresh']").each(function (i, el) {
    var content = el.attr("content") || "";
    if (content.indexOf("url=") >= 0) {
      var parts = content.split("url=");
      if (parts.length > 1) driveUrl = parts[1].trim();
    }
  });
  if (driveUrl === "") return "";
  var driveBody = http.get(driveUrl, {
    headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36" }
  });
  if (!driveBody) return driveUrl;
  var scan = driveBody.substring(0, 10000);
  var rm = scan.match(/replace\s*\(\s*["']([^"']+)["']\s*\)/);
  if (rm) {
    var path = rm[1];
    if (path === "/404") return "";
    if (path.indexOf("http") === 0) return path;
    var dm = driveUrl.match(/^([a-z]+:)\/\/([^\/]+)/i);
    if (!dm) return "";
    return dm[1] + "//" + dm[2] + path;
  }
  return driveUrl;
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
  if (!body) return data;
  var doc = load(body);
  var h1 = doc("div.gridlove-content div.entry-header h1.entry-title").text() || "";
  if (h1.indexOf("Download ") === 0) h1 = h1.substring(9);
  var title = uhdCleanTitle(h1);
  var poster = doc("div.entry-content p img").attr("src") || "";
  if (poster === "") poster = doc("div.entry-content p img").attr("data-src") || "";
  var year = uhdExtractYear(h1);
  var trailer = doc("p iframe").attr("src") || "";
  doc("div.entry-category > a.gridlove-cat").each(function (i, el) {
    data.tags.push({ name: el.text() || "", slug: el.text() || "" });
  });
  data.title = title;
  data.img = poster;
  data.year = year;
  var isTv = h1.toLowerCase().indexOf("season") >= 0 || h1.indexOf("S0") >= 0 || h1.toLowerCase().indexOf("episode") >= 0;
  var ids = uhdTmdbIds(title, year, isTv);
  if (ids.imdbId !== "") {
    var meta = uhdCinemeta(ids.imdbId, isTv);
    if (meta) {
      if (typeof meta.background === "string" && meta.background !== "") data.desc = meta.background;
      if (typeof meta.description === "string" && meta.description !== "") data.desc = meta.description;
    }
  }
  if (trailer !== "") data.alternativeTitle = trailer;
  if (isTv) {
    var epMap = {};
    var currentSeason = 1;
    var seasonRe = /(?:Season\s*|S)(\d+)/i;
    var sm0 = h1.match(seasonRe);
    if (sm0) {
      var s0 = parseInt(sm0[1], 10);
      if (!isNaN(s0)) currentSeason = s0;
    }
    var epRe = /^Episode\s*(\d+)$/i;
    // Per entry-content scope (header positions are sibling-relative).
    doc("div.entry-content").each(function (ci, content) {
      var headerPos = {};
      content.children("h1,h2,h3,h4,h5,h6,pre").each(function (hi, hel) {
        headerPos[hel.prevAll().length()] = hel.text() || "";
      });
      content.children().each(function (i, child) {
        if (headerPos[i] !== undefined) {
          var hm = headerPos[i].match(seasonRe);
          if (hm) {
            var hv = parseInt(hm[1], 10);
            if (!isNaN(hv)) currentSeason = hv;
          }
          return;
        }
        var links = [];
        var selfHref = child.attr("href") || "";
        if (selfHref !== "") {
          links.push({ text: child.text() || "", href: selfHref });
        } else {
          child.find("a").each(function (j, a) {
            links.push({ text: a.text() || "", href: a.attr("href") || "" });
          });
        }
        links.forEach(function (lk) {
          var href = lk.href;
          if (href === "" || href.indexOf("uhdmovies") >= 0) return;
          if (href.indexOf("unblockedgames") < 0 && href.indexOf("driveseed") < 0 && href.indexOf("driveleech") < 0) return;
          var em = lk.text.trim().match(epRe);
          if (!em) return;
          var epNum = parseInt(em[1], 10);
          if (isNaN(epNum)) return;
          var key = "S" + currentSeason + ":E" + epNum;
          epMap[key] = epMap[key] || [];
          if (epMap[key].indexOf(href) < 0) epMap[key].push(href);
        });
      });
    });
    Object.keys(epMap).forEach(function (key) {
      var urls = epMap[key];
      data.episodes.push({ ep: key, title: "", by: "", createdAt: "", epId: urls.join(","), url: urls[0] });
    });
    data.episodes.sort(function (a, b) {
      function k(ep) {
        var mm = String(ep || "").match(/^S(\d+):E(\d+)$/);
        return mm ? [parseInt(mm[1], 10), parseInt(mm[2], 10)] : [0, 0];
      }
      var ka = k(a.ep), kb = k(b.ep);
      if (ka[0] !== kb[0]) return kb[0] - ka[0];
      return kb[1] - ka[1];
    });
  } else {
    var movieUrls = [];
    var movieTitle = "Movie";
    doc("div.entry-content > p").each(function (i, el) {
      var html = "";
      try {
        html = el.html() || "";
      } catch (e) {
        html = "";
      }
      if (!/\[.*\]/.test(html)) return;
      var next = el.next();
      var href = next.find("a.maxbutton-1").attr("href") || "";
      if (href !== "" && movieUrls.indexOf(href) < 0) movieUrls.push(href);
    });
    if (movieUrls.length > 0) {
      data.episodes.push({
        ep: "1", title: movieTitle, by: "", createdAt: "",
        epId: movieUrls.join(","), url: movieUrls[0]
      });
    }
  }
  return data;
}

function watch(epId, slugParam) {
  epId = String(epId || "");
  // Go 400s on missing id (dispatch covers).
  var slug = String(slugParam || "");
  var data = {
    title: "", slug: slug, url: epId, thumbnail: "",
    source: SOURCE_ID, streams: [], subtitles: []
  };
  epId.split(",").forEach(function (part) {
    var singleUrl = part.trim();
    if (singleUrl === "") return;
    var finalLink = singleUrl;
    if (singleUrl.indexOf("unblockedgames") >= 0) {
      var resolved = uhdBypass(singleUrl);
      if (resolved !== "") {
        finalLink = resolved;
      } else {
        return;
      }
    }
    if (uhdIsDriveseed(finalLink)) {
      var vi;
      try {
        vi = proxy.driveseed(finalLink);
      } catch (e) {
        return;
      }
      if (!vi || !(vi.streams || []).length) return;
      if (data.title === "") data.title = vi.name || "";
      (vi.streams || []).forEach(function (stream) {
        var quality = uhdExtractQuality(vi.name || "");
        if (vi.size) quality = quality + " | " + vi.size;
        data.streams.push({
          url: stream.url, name: vi.name || "", quality: quality, type: stream.name || ""
        });
      });
    } else if (finalLink !== "") {
      data.streams.push({
        url: finalLink, name: "Direct Link",
        quality: uhdExtractQuality(singleUrl), type: "direct"
      });
    }
  });
  return data;
}
