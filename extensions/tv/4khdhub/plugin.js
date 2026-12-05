// 4kHdHub plugin for Tori API (goja host).
// Ported from tori_api/controllers/tv/4khdhub.go
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// hubcloud/hubdrive/hubcdn links resolve through the proxy.video chain;
// everything else is a verbatim port (redirect resolver incl. ROT13).

function fkhGet(url) {
  return http.get(url, {
    headers: {
      "Accept": "application/json, text/plain, */*",
      "Referer": BASE_URL + "/"
    }
  });
}

function fkhCard(el) {
  var href = el.attr("href") || "";
  return {
    title: el.find("h3.movie-card-title").text() || "",
    img: el.find("img").attr("src") || "",
    slug: href,
    source: SOURCE_ID,
    url: BASE_URL + href
  };
}

function latest(page) {
  var out = [];
  var body = fkhGet(BASE_URL + "/page/" + String(page === undefined || page === null || page === "" ? "" : page) + "/");
  if (!body) return out;
  var doc = load(body);
  doc("a.movie-card").each(function (i, el) {
    out.push(fkhCard(el));
  });
  return out;
}

function search(query, page) {
  var q = String(query || "").split(" ").join("+");
  var p = String(page === undefined || page === null ? "" : page);
  var url = BASE_URL + "/?s=" + q;
  if (p !== "1") url = BASE_URL + "/page/" + p + "/?s=" + q;
  var out = [];
  var body = fkhGet(url);
  if (!body) return out;
  var doc = load(body);
  doc("a.movie-card").each(function (i, el) {
    out.push(fkhCard(el));
  });
  return out;
}

// fkhRot13 mirrors fourkhdhubRot13 (ASCII letters only).
function fkhRot13(s) {
  return String(s || "").replace(/[A-Za-z]/g, function (c) {
    var base = c <= "Z" ? 65 : 97;
    return String.fromCharCode(base + ((c.charCodeAt(0) - base + 13) % 26));
  });
}

// fkhRedirect mirrors fourkhdhubGetRedirectLinks: gadgetsweb nested
// base64, else the s('o')/ck() page dance (base64 -> base64 -> ROT13 ->
// base64 -> JSON), else the data+blog_url second fetch.
function fkhRedirect(urlStr) {
  urlStr = String(urlStr || "");
  if (urlStr.indexOf("gadgetsweb.xyz") >= 0 && urlStr.indexOf("?id=") >= 0) {
    var qm = urlStr.indexOf("?");
    var idParam = "";
    if (qm >= 0) {
      urlStr.substring(qm + 1).split("&").forEach(function (kv) {
        var eq = kv.indexOf("=");
        if (eq > 0 && utils.decode(kv.substring(0, eq)) === "id") {
          idParam = utils.decode(kv.substring(eq + 1));
        }
      });
    }
    if (idParam !== "") {
      var decoded = idParam;
      for (var l = 0; l < 5; l++) {
        var next = utils.base64Decode(decoded);
        if (next === "" || next === decoded) break;
        decoded = next;
        if (decoded.indexOf("http") === 0) return decoded.trim();
      }
    }
  }
  var body = http.get(urlStr);
  if (!body) return "";
  var combined = "";
  // Go matches the s('o','<b64>' prefix (the page passes a third TTL arg).
  var re = /s\('o','([A-Za-z0-9+/=]+)'|ck\('_wp_http_\d+','([^']+)'\)/g;
  var m;
  while ((m = re.exec(body)) !== null) {
    if (m[1]) combined += m[1];
    else if (m[2]) combined += m[2];
  }
  if (combined === "") return "";
  var d1 = utils.base64Decode(combined);
  if (d1 === "") return "";
  var d2 = utils.base64Decode(d1);
  if (d2 === "") return "";
  var d4 = utils.base64Decode(fkhRot13(d2));
  var result;
  try {
    result = JSON.parse(d4);
  } catch (e) {
    return "";
  }
  if (!result || typeof result !== "object") return "";
  if (typeof result.o === "string") {
    var encUrl = utils.base64Decode(result.o);
    if (encUrl !== "") return encUrl.trim();
  }
  if (typeof result.data === "string" && typeof result.blog_url === "string" && result.blog_url !== "") {
    var decData = utils.base64Decode(result.data);
    if (decData !== "") {
      var rb = http.get(result.blog_url + "?re=" + decData);
      if (rb) return rb.trim();
    }
  }
  return "";
}

// fkhTitleFromSlug mirrors fourkhdhubExtractTitleFromSlug.
function fkhTitleFromSlug(slug) {
  var s = String(slug || "").replace(/^\/+|\/+$/g, "");
  s = s.replace(/-(series|movie)-\d+.*$/, "");
  s = s.split("-").join(" ");
  return s.split(/\s+/).filter(function (w) {
    return w.length > 0;
  }).map(function (w) {
    return w.charAt(0).toUpperCase() + w.substring(1);
  }).join(" ");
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
  var body = fkhGet(pageUrl);
  if (!body) return data;
  var doc = load(body);
  data.title = doc("h1.page-title").text() || "";
  data.img = doc("div.poster-image img").attr("src") || "";
  data.desc = (doc("div.content-section p").text() || "").trim();
  data.year = doc("span:contains(\"Last Air:\")").next().text() || "";
  doc("span.badge-outline a").each(function (i, el) {
    data.tags.push({ name: el.text() || "", slug: el.text() || "" });
  });
  var epMap = {};
  doc("div.episodes-list div.season-item").each(function (i, seasonEl) {
    var seasonText = seasonEl.find("div.episode-number").text() || "";
    var sm = seasonText.match(/S?([1-9][0-9]*)/);
    if (!sm) return;
    var season = parseInt(sm[1], 10);
    if (isNaN(season)) return;
    seasonEl.find("div.episode-download-item").each(function (j, item) {
      var epText = item.find("div.episode-file-info span.badge-psa").text() || "";
      var em = epText.match(/Episode-0*([1-9][0-9]*)/);
      if (!em) return;
      var episode = parseInt(em[1], 10);
      if (isNaN(episode)) return;
      var hrefs = [];
      item.find("a").each(function (k, a) {
        var href = a.attr("href") || "";
        if (href !== "") hrefs.push(href);
      });
      if (hrefs.length > 0) {
        var key = "S" + season + "E" + episode;
        epMap[key] = (epMap[key] || []).concat(hrefs);
      }
    });
  });
  if (Object.keys(epMap).length === 0) {
    doc("div.download-item").each(function (i, item) {
      var hrefs = [];
      item.find("a").each(function (j, a) {
        var href = a.attr("href") || "";
        if (href !== "") hrefs.push(href);
      });
      if (hrefs.length > 0) {
        epMap.Movie = (epMap.Movie || []).concat(hrefs);
      }
    });
  }
  Object.keys(epMap).forEach(function (key) {
    var hrefs = epMap[key];
    if (key === "Movie") {
      data.episodes.push({
        ep: "1", title: "", by: "", createdAt: "",
        epId: utils.encode(hrefs.join(",")), url: pageUrl
      });
      return;
    }
    var pm = key.match(/^S(\d+)E(\d+)$/);
    var sn = pm ? parseInt(pm[1], 10) : 0, en = pm ? parseInt(pm[2], 10) : 0;
    data.episodes.push({
      ep: "S" + sn + ":E" + en, title: "", by: "", createdAt: "",
      epId: utils.encode(hrefs.join(",")), url: pageUrl
    });
  });
  // Descending: higher season first, then higher episode (Sscanf-zeroes last).
  function epKey(ep) {
    var m = String(ep || "").match(/^S(\d+):E(\d+)$/);
    return m ? [parseInt(m[1], 10), parseInt(m[2], 10)] : [0, 0];
  }
  data.episodes.sort(function (a, b) {
    var ka = epKey(a.ep), kb = epKey(b.ep);
    if (ka[0] !== kb[0]) return kb[0] - ka[0];
    return kb[1] - ka[1];
  });
  return data;
}

function watch(epId, slugParam) {
  epId = String(epId || "");
  // Go 400s on missing id (dispatch covers); invalid decodes yield [].
  var slug = String(slugParam || "");
  var data = {
    title: fkhTitleFromSlug(slug), slug: slug, url: BASE_URL + slug,
    thumbnail: "", source: SOURCE_ID, streams: [], subtitles: []
  };
  var decoded = utils.decode(epId);
  if (decoded === "") return data;
  var linkRe = /https?:\/\/[^\s'",\]\[]+/g;
  var rawLinks = decoded.match(linkRe) || [];
  rawLinks.forEach(function (rawLink) {
    var resolved = rawLink;
    if (rawLink.toLowerCase().indexOf("id=") >= 0) {
      var redir = fkhRedirect(rawLink);
      if (redir !== "") resolved = redir;
    }
    if (resolved === "") return;
    var lower = resolved.toLowerCase();
    if (lower.indexOf("hubcloud") >= 0 || lower.indexOf("hubdrive") >= 0 || lower.indexOf("hubcdn") >= 0) {
      var kind = lower.indexOf("hubcloud") >= 0 ? "hubcloud" : (lower.indexOf("hubdrive") >= 0 ? "hubdrive" : "hubcdn");
      var ex;
      try {
        ex = proxy.video(kind, resolved);
      } catch (e) {
        return;
      }
      ((ex && ex.source) || []).forEach(function (s) { data.streams.push(s); });
      ((ex && ex.subtitle) || []).forEach(function (s) { data.subtitles.push(s); });
    } else {
      data.streams.push({ url: resolved, name: "4khdhub", quality: "Unknown", type: "" });
    }
  });
  return data;
}
