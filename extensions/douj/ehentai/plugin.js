// E-Hentai plugin for Tori API (goja host).
// Ported from tori_api/controllers/douj/ehentai.go.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Notes: every request sends Cookie "nw=1; uconfig=prn_n;" verbatim (CF
// session auto-injection only fills in what explicit headers omit). Slugs are
// "id/token" pairs. Pagination is stateful via a module-level last-id cursor
// (mirrors Go's global ehentaiLastId). Card thumbnails fall back from
// .glthumb data-src to src. Read uses slug: gallery page for #gn + #gdt page
// links, then one fetch per page (#img, nl() fallback); per-page failures are
// skipped verbatim. Go's ParentsFiltered("tr") is served by parent() (the td's
// parent is the row).

var EH_COOKIES = "nw=1; uconfig=prn_n;";
var ehLastId = "";

function ehHeaders(extra) {
  var h = { "Cookie": EH_COOKIES };
  if (extra) for (var k in extra) h[k] = extra[k];
  return { headers: h };
}

function ehGalleryId(url) {
  var parts = String(url || "").replace(/^\/+|\/+$/g, "").split("/");
  for (var i = 0; i < parts.length; i++) {
    if (parts[i] === "g" && i + 1 < parts.length) return parts[i + 1];
  }
  if (parts.length >= 2) return parts[parts.length - 2];
  return parts[parts.length - 1] || "";
}

function ehGalleryToken(url) {
  var parts = String(url || "").replace(/^\/+|\/+$/g, "").split("/");
  for (var i = 0; i < parts.length; i++) {
    if (parts[i] === "g" && i + 2 < parts.length) return parts[i + 2];
  }
  return "";
}

function ehInfoUrl(slug) {
  var parts = String(slug || "").split("/");
  var id = parts[0];
  var token = parts.length > 1 ? parts.slice(1).join("/") : "";
  if (!token) return BASE_URL + "/g/" + id + "/?nw=always";
  return BASE_URL + "/g/" + id + "/" + token + "/?nw=always";
}

function ehLatestUrl(page) {
  var p = parseInt(page, 10);
  if (isNaN(p)) p = 0;
  if (p > 1) return BASE_URL + "/?next=" + ehLastId;
  if (p === 1) return BASE_URL + "/";
  return BASE_URL;
}

function ehSearchUrl(q, page) {
  var p = parseInt(page, 10);
  if (isNaN(p)) p = 0;
  var s = String(q || "");
  var url = BASE_URL + "/?f_apply=Apply+Filter";
  if (s !== "") url += "&f_search=" + utils.encode(s);
  if (p > 1) url += "&next=" + ehLastId;
  return url;
}

function ehParseList(el) {
  var title = (el.find("a .glink").text() || "").trim();
  var href = el.find("a").attr("href") || "";
  var id = ehGalleryId(href);
  var token = ehGalleryToken(href);
  var img = "";
  var tr = el.parent();
  if (tr.length() > 0) {
    img = tr.find(".glthumb img").attr("data-src") || "";
    if (img === "") img = tr.find(".glthumb img").attr("src") || "";
  }
  if (img === "") img = el.parent().find(".glthumb img").attr("data-src") || "";
  if (img === "") img = el.parent().find(".glthumb img").attr("src") || "";
  return {
    title: title,
    img: proxy.image(img, BASE_URL + "/"),
    slug: token !== "" ? id + "/" + token : id,
    source: SOURCE_ID,
    url: href
  };
}

function ehCollect(body) {
  var out = [];
  load(body)("table.itg td.glname").each(function (i, el) {
    out.push(ehParseList(el));
  });
  if (out.length > 0) ehLastId = ehGalleryId(out[out.length - 1].url);
  return out;
}

function ehStrList(v) {
  if (v === undefined || v === null) return [];
  if (Array.isArray(v)) {
    return v.map(function (x) { return String(x); }).filter(function (x) { return x !== ""; });
  }
  var s = String(v);
  return s === "" ? [] : [s];
}

function latest(page, sort, limit) {
  var body = http.get(ehLatestUrl(page), ehHeaders());
  if (!body) return null;
  return ehCollect(body);
}

function search(q, page, sort, limit) {
  var body = http.get(ehSearchUrl(q, page), ehHeaders());
  if (!body) return null;
  return ehCollect(body);
}

function info(slug, page, limit) {
  slug = String(slug || "");
  var url = ehInfoUrl(slug);
  var body = http.get(url, ehHeaders());
  if (!body) return null;
  var data = {
    title: "", img: "", desc: "", slug: slug, source: SOURCE_ID,
    alternativeTitle: "", year: "", status: "", type: "", url: url,
    rating: "", artists: [], country: "", tags: [], chapters: [],
    totalChapters: 0, totalPages: 0, currentPage: 0
  };
  load(body)("body").each(function (i, el) {
    data.title = (el.find("#gn").text() || "").trim();
    data.alternativeTitle = (el.find("#gj").text() || "").trim();
    var style = el.find("#gd1 div").attr("style") || "";
    if (style !== "") {
      var m = style.match(/url\(['"]?(.+?)['"]?\)/);
      if (m) data.img = proxy.image(m[1], BASE_URL + "/");
    }
    el.find("#gdd tr").each(function (j, s) {
      var label = (s.find(".gdt1").text() || "").trim();
      if (label.slice(-1) === ":") label = label.slice(0, -1);
      var value = (s.find(".gdt2").text() || "").trim();
      var low = label.toLowerCase();
      if (low === "posted") {
        data.year = value;
      } else if (low === "language") {
        var tr = value.slice(-2) === "TR";
        var lang = tr ? value.slice(0, -2) : value;
        data.desc += "Language: " + lang.trim() + "\n";
        if (tr) data.desc += "Translated\n";
      } else if (low === "length") {
        var pm = value.match(/(\d+) pages/);
        if (pm) data.desc += "Pages: " + pm[1] + "\n";
      } else if (low === "favorited") {
        var t = value;
        if (t.slice(-5) === "times") t = t.slice(0, -5);
        data.desc += "Favorites: " + t.trim() + "\n";
      }
    });
    var ratingText = (el.find("#rating_label").text() || "").trim();
    if (ratingText.indexOf("Average:") === 0) ratingText = ratingText.slice("Average:".length);
    data.rating = ratingText.trim();
    var uploader = (el.find("#gdn").text() || "").trim();
    if (uploader !== "") data.desc = "Uploader: " + uploader + "\n" + data.desc;
    var genre = (el.find("#gdc div").text() || "").trim();
    if (genre !== "") {
      data.type = genre;
      data.desc += "Category: " + genre + "\n";
    }
    el.find("#taglist tr").each(function (j, s) {
      var ns = (s.find(".tc").text() || "").trim();
      if (ns.slice(-1) === ":") ns = ns.slice(0, -1);
      s.find("div").each(function (k, tag) {
        var tagName = (tag.text() || "").trim();
        if (tagName === "") return;
        if (ns === "artist" || ns === "Artist") {
          data.artists.push({ name: tagName, slug: tagName.toLowerCase() });
        }
        data.tags.push({ name: tagName, slug: tagName.toLowerCase() });
      });
    });
    var parts = slug.split("/");
    data.chapters.push({
      ch: "1", title: "", by: "", createdAt: data.year,
      chId: parts[0], url: url
    });
  });
  return data;
}

function read(id, slug) {
  slug = String(slug || "");
  var pageUrl = ehInfoUrl(slug);
  var body = http.get(pageUrl, ehHeaders());
  if (!body) return null;
  var data = {
    title: "", slug: slug, ch: "1", source: SOURCE_ID,
    url: pageUrl, prev: null, next: null, read: []
  };
  var doc = load(body);
  data.title = (doc("#gn").text() || "").trim();
  var links = [];
  doc("#gdt a").each(function (i, s) {
    var href = s.attr("href") || "";
    if (href !== "") links.push(href);
  });
  for (var i = 0; i < links.length; i++) {
    var b2 = http.get(links[i], ehHeaders({ "Referer": pageUrl }));
    if (!b2) continue;
    var d2 = load(b2);
    var src = d2("#img").attr("src") || "";
    if (src === "") {
      var oc = d2("#loadfail").attr("onclick") || "";
      if (oc !== "") {
        var m = oc.match(/nl\('(.+?)'\)/);
        if (m) src = links[i] + "?nl=" + m[1];
      }
    }
    if (src === "") continue;
    data.read.push({
      img: proxy.image(src, BASE_URL + "/"),
      readId: String(i + 1)
    });
  }
  return data;
}

function filterValues() {
  return [{"name":"Search","key":"s","placeholder":"Search galleries...","type":"input"},{"name":"Genres","key":"genre","type":"multi-select-checkbox","values":[{"name":"D\u014djinshi","slug":"doujinshi"},{"name":"Manga","slug":"manga"},{"name":"Artist CG","slug":"artistcg"},{"name":"Game CG","slug":"gamecg"},{"name":"Western","slug":"western"},{"name":"Non-H","slug":"non-h"},{"name":"Image Set","slug":"imageset"},{"name":"Cosplay","slug":"cosplay"},{"name":"Asian Porn","slug":"asianporn"},{"name":"Misc","slug":"misc"}]},{"name":"Minimum Rating","key":"rating","placeholder":"Select rating","type":"select","values":[{"name":"Any","slug":"0"},{"name":"2 stars","slug":"2"},{"name":"3 stars","slug":"3"},{"name":"4 stars","slug":"4"},{"name":"5 stars","slug":"5"}]},{"name":"Min Pages","key":"min_pages","placeholder":"e.g. 10","type":"input"},{"name":"Max Pages","key":"max_pages","placeholder":"e.g. 100","type":"input"},{"name":"Advanced Options","key":"adv","type":"multi-select-checkbox","values":[{"name":"Search Gallery Name","slug":"sname"},{"name":"Search Gallery Tags","slug":"stags"},{"name":"Search Gallery Description","slug":"sdesc"},{"name":"Only With Torrents","slug":"sto"},{"name":"Show Expunged","slug":"sh"}]},{"name":"Tags","key":"tags","placeholder":"e.g. tag, male:tag, female:tag","type":"input"}];
}

function filter(q, page, params) {
  params = params || {};
  var p = parseInt(page, 10);
  if (isNaN(p)) p = 0;
  var s = (params.s !== undefined && params.s !== null) ? String(params.s) : String(q || "");
  var url = BASE_URL + "/?f_apply=Apply+Filter";
  if (s !== "") url += "&f_search=" + utils.encode(s);
  ehStrList(params.genre).forEach(function (g) {
    url += "&f_" + g + "=on";
  });
  ehStrList(params.adv).forEach(function (a) {
    url += "&f_" + a + "=on";
  });
  var tags = (params.tags !== undefined && params.tags !== null) ? String(params.tags) : "";
  if (tags !== "") {
    if (s !== "") url += "+" + utils.encode(tags);
    else url += "&f_search=" + utils.encode(tags);
  }
  var rating = (params.rating !== undefined && params.rating !== null) ? String(params.rating) : "";
  if (rating !== "" && rating !== "0") url += "&f_srdd=" + rating + "&f_sr=on";
  var minP = (params.min_pages !== undefined && params.min_pages !== null) ? String(params.min_pages) : "";
  var maxP = (params.max_pages !== undefined && params.max_pages !== null) ? String(params.max_pages) : "";
  if (minP !== "") url += "&f_spf=" + minP;
  if (maxP !== "") url += "&f_spt=" + maxP;
  if (p > 1 && (minP !== "" || maxP !== "")) url += "&next=" + ehLastId;
  var body = http.get(url, ehHeaders());
  if (!body) return null;
  return ehCollect(body);
}
