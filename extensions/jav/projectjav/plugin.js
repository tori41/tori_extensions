// ProjectJav plugin for Tori API (goja host).
// Ported from tori_api/controllers/jav/projectjav.go.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Notes: titles are Unicode title-cased like Go's cases.Title (word
// boundaries include space/hyphen/paren/quote). Images ride proxy.image
// (bridge encodes + adds &source=; Go embeds raw — documented no-op).
// Watch returns torrent entries via proxy.torrent (verbatim magnet
// fragment, like Go); row dates use local relative-date formatting.

function pjTitle(s) {
  return String(s || "").toLowerCase().replace(/(^|[\s\-_\/\(\["])([a-z\u00c0-\u024f])/g, function (m, p1, p2) {
    return p1 + p2.toUpperCase();
  });
}

function pjRelative(dateStr) {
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

function pjCards(body) {
  var out = [];
  if (!body) return out;
  load(body)("div.movie-list > div.video-item").each(function (i, el) {
    var href = el.find("div.name a").attr("href") || "";
    out.push({
      title: pjTitle(el.find("div.name a span").text() || ""),
      source: SOURCE_ID,
      img: proxy.image(el.find("img").attr("data-src") || "", BASE_URL),
      slug: href,
      url: BASE_URL + href
    });
  });
  return out;
}

function latest(page) {
  var p = (page === undefined || page === null || page === "") ? "" : String(page);
  return pjCards(http.get(BASE_URL + "/?page=" + p));
}

function search(query, page) {
  var p = (page === undefined || page === null || page === "") ? "" : String(page);
  return pjCards(http.get(BASE_URL + "/?searchterm=" + utils.encode(String(query || "")) + "&page=" + p));
}

function info(slug) {
  slug = String(slug || "");
  var pageUrl = BASE_URL + slug;
  var data = {
    title: "", slug: slug, img: "", url: pageUrl, year: "", rating: "N/A",
    type: "", creator: "N/A", source: SOURCE_ID, alternativeTitle: "",
    status: "", desc: "", tags: [], episodes: [],
    totalEpisodes: 0, totalPages: 0, currentPage: 0
  };
  var body = http.get(pageUrl);
  if (!body) return data;
  var doc = load(body);
  data.title = pjTitle(doc("h1").text() || "");
  data.img = proxy.image(doc('div[class="col-md-6 col-12 text-right"] img').attr("src") || "", BASE_URL);
  var details = {};
  doc("div.row").each(function (i, row) {
    var key = (row.find(".col-3").text() || "").trim();
    // Go clones .col-9 and removes children: direct text only.
    var val = "";
    try {
      var c9 = row.find(".col-9");
      val = c9.text() || "";
      c9.children().each(function (k, ch) {
        var ct = ch.text() || "";
        if (ct !== "") val = val.replace(ct, "");
      });
      val = val.trim();
    } catch (e) { val = ""; }
    if (key !== "" && val !== "") details[key] = val;
  });
  data.year = details["Date added"] || "";
  data.creator = details["Publisher"] || "";
  data.desc = data.title + "\n\nDetail:\n" +
    "Code: " + (details["Code"] || "") + "\n" +
    "Date added: " + (details["Date added"] || "") + "\n" +
    "Publisher: " + (details["Publisher"] || "") + "\n" +
    "Views: " + (details["Views"] || "") + "\n";
  doc("div.badge-info a").each(function (i, s) {
    var t = (s.text() || "").trim();
    data.tags.push({ name: t, slug: t });
  });
  data.episodes.push({
    ep: "1", title: "", by: data.creator, createdAt: data.year,
    epId: slug, url: pageUrl
  });
  return data;
}

function watch(epId, slugParam) {
  var slug = String(slugParam || "");
  if (slug === "") slug = String(epId || "");
  var targetUrl = BASE_URL + slug;
  var data = {
    title: "", slug: slug, url: targetUrl, thumbnail: "",
    source: SOURCE_ID, streams: [], subtitles: []
  };
  var body = http.get(targetUrl);
  if (!body) return data;
  var doc = load(body);
  data.title = pjTitle(doc("h1").text() || "");
  data.thumbnail = proxy.image(doc('div[class="col-md-6 col-12 text-right"] img').attr("src") || "", BASE_URL);
  doc("div.table-responsive table tbody tr").each(function (i, s) {
    function cell(n) {
      try { return (s.find("td").eq(n).text() || "").trim(); } catch (e) { return ""; }
    }
    var magnet = "";
    try { magnet = s.find("a").eq(1).attr("href") || ""; } catch (e) { magnet = ""; }
    data.streams.push({
      url: proxy.torrent(magnet),
      name: (cell(0) + " " + cell(2) + " | " + cell(3) + " " + cell(4) + " | " + pjRelative(cell(5))).trim(),
      quality: cell(2),
      type: "torrent"
    });
  });
  return data;
}
