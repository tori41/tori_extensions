// AllPornComics plugin for Tori API (goja host).
// Ported from tori_api/controllers/manhwa/allporncomics.go.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Notes: latest POSTs the madara_load_more admin-ajax form with page-1
// (verbatim template); images ride proxy.image without encode (Go embeds
// the raw src; bridge encodes + adds &source= — documented no-op). Info
// chapter dates use local relative-date formatting (mirrors
// utils.FormatRelativeDate).

function apcDaysIn(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function apcRelative(dateStr) {
  if (!dateStr) return "";
  var s = String(dateStr).trim();
  var t;
  if (/^\d+$/.test(s)) {
    var n = parseInt(s, 10);
    t = s.length === 13 ? n : n * 1000;
  } else {
    var dm = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (dm) {
      // Go tries US MM/DD/YYYY first (as UTC), then European DD/MM/YYYY.
      var a = parseInt(dm[1], 10), b = parseInt(dm[2], 10), yr = parseInt(dm[3], 10);
      if (a >= 1 && a <= 12 && b >= 1 && b <= apcDaysIn(yr, a)) t = Date.UTC(yr, a - 1, b);
      else if (b >= 1 && b <= 12 && a >= 1 && a <= apcDaysIn(yr, b)) t = Date.UTC(yr, b - 1, a);
      else return s;
    } else if (s.indexOf("/") >= 0) {
      return s; // Go has no other slash layouts — verbatim
    } else {
      t = Date.parse(s);
      if (!isNaN(t)) {
        // TZ-less datetimes: Go parses as UTC, Date.parse as local.
        var m2 = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?\s*([Zz]|[+-]\d{2}:?\d{2})?$/);
        if (m2 && !m2[7]) {
          t = Date.UTC(parseInt(m2[1], 10), parseInt(m2[2], 10) - 1, parseInt(m2[3], 10),
            parseInt(m2[4], 10), parseInt(m2[5], 10), parseInt(m2[6] || "0", 10));
        }
      } else return s;
    }
    if (isNaN(t)) return s;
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

function latest(page) {
  var p = parseInt(page, 10);
  if (isNaN(p)) p = 1;
  var payload = "action=madara_load_more&page=" + (p - 1) +
    "&template=madara-core%2Fcontent%2Fcontent-archive&vars[orderby]=meta_value_num&vars[paged]=1&vars[timerange]=&vars[posts_per_page]=24&vars[tax_query][relation]=OR&vars[meta_query][0][relation]=AND&vars[meta_query][relation]=AND&vars[post_type]=wp-manga&vars[post_status]=publish&vars[meta_key]=_latest_update&vars[order]=desc&vars[sidebar]=full&vars[manga_archives_item_layout]=big_thumbnail&vars[manga_archives_item_columns]=6";
  var body = http.post(BASE_URL + "/wp-admin/admin-ajax.php", payload, {
    headers: { "Content-Type": "application/x-www-form-urlencoded" }
  });
  var out = [];
  if (!body) return out;
  load(body)("div.page-item-detail").each(function (i, el) {
    var href = el.find("div.item-thumb > a").attr("href") || "";
    out.push({
      title: (el.find("h3.h5 > a").eq(1).text() || "").trim(),
      source: SOURCE_ID,
      img: proxy.image(el.find("div.item-thumb > a > img").attr("src") || ""),
      slug: String(href).split(BASE_URL).join(""),
      url: href
    });
  });
  return out;
}

function search(query, page) {
  var p = (page === undefined || page === null || page === "") ? "" : String(page);
  var q = String(query || "").split(" ").join("+");
  var body = http.get(BASE_URL + "/page/" + p + "/?s=" + q + "&post_type=wp-manga");
  var out = [];
  if (!body) return out;
  load(body)("div.c-tabs-item__content").each(function (i, el) {
    var href = el.find("div.tab-thumb > a").attr("href") || "";
    out.push({
      title: (el.find("h3.h4 > a").text() || "").trim(),
      source: SOURCE_ID,
      img: proxy.image(el.find("div.tab-thumb > a > img").attr("src") || ""),
      slug: String(href).split(BASE_URL).join(""),
      url: href
    });
  });
  return out;
}

function info(slug) {
  slug = String(slug || "");
  var pageUrl = BASE_URL + slug;
  var data = {
    title: "", img: "", desc: "", slug: slug, source: SOURCE_ID,
    alternativeTitle: "", year: "", status: "", type: "", url: pageUrl,
    rating: "N/A", artists: [], country: "", tags: [], chapters: [],
    totalChapters: 0, totalPages: 0, currentPage: 0
  };
  var body = http.get(pageUrl);
  if (!body) return data;
  load(body)("body").each(function (i, el) {
    data.title = (el.find("h1").text() || "").trim();
    data.img = proxy.image(el.find("div.summary_image a img").attr("src") || "");
    data.desc = (el.find("blockquote").text() || "").trim();
    data.year = (el.find("h5:contains('Release')").parent().next().text() || "").trim();
    data.status = (el.find("h5:contains('Status')").parent().next().text() || "").trim();
    data.type = (el.find("h5:contains('Type')").parent().next().text() || "").trim();
    el.find("h5:contains('Author(s)')").parent().next().find("div a").each(function (j, s) {
      data.artists.push({ name: s.text() || "", slug: s.text() || "" });
    });
    el.find("h5:contains('Genre(s)')").parent().next().find("div a").each(function (j, s) {
      data.tags.push({ name: s.text() || "", slug: s.text() || "" });
    });
    el.find("li.wp-manga-chapter").each(function (j, s) {
      var href = s.find("a").attr("href") || "";
      var date = "";
      try { date = s.find("span i").first().text() || ""; } catch (e) { date = ""; }
      data.chapters.push({
        ch: ((s.find("a").text() || "").replace(/Chapter /g, "")).trim(),
        title: "", by: "", createdAt: apcRelative(date),
        chId: String(href).split(BASE_URL).join(""),
        url: href
      });
    });
  });
  return data;
}

function read(id, slug) {
  var targetUrl = BASE_URL + String(id || "");
  var data = {
    title: "", slug: String(slug || ""), ch: "", url: targetUrl,
    source: SOURCE_ID, prev: null, next: null, read: []
  };
  var body = http.get(targetUrl);
  if (!body) return data;
  load(body)("body").each(function (i, el) {
    data.title = (el.find("ol.breadcrumb li").eq(1).text() || "").trim();
    data.ch = ((el.find("ol.breadcrumb li").eq(2).text() || "").replace(/Chapter /g, "")).trim();
    var prev = el.find("div.nav-previous a").attr("href") || "";
    var next = el.find("div.nav-next a").attr("href") || "";
    if (prev !== "") data.prev = { ch: "", title: "", by: "", createdAt: "", chId: String(prev).split(BASE_URL).join(""), url: "" };
    if (next !== "") data.next = { ch: "", title: "", by: "", createdAt: "", chId: String(next).split(BASE_URL).join(""), url: "" };
    el.find("div.page-break img").each(function (j, s) {
      var img = (s.attr("data-lazy-src") || "").trim();
      if (img === "") img = (s.attr("src") || "").trim();
      data.read.push({ img: proxy.image(img), readId: String(j + 1) });
    });
  });
  return data;
}
