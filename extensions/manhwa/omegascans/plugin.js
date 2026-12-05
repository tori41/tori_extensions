// OmegaScans plugin for Tori API (goja host).
// Ported from tori_api/controllers/manhwa/omegascans.go.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Notes: latest/search are pure JSON APIs (api.omegascans.org); slugs are
// "seriesSlug/id" pairs — info/read split on "/". Chapter dates use local
// relative-date formatting (mirrors utils.FormatRelativeDate). ReadId is
// the 0-based loop index (verbatim, unlike the 1-based manga norm).

var OMEGA_API = "https://api.omegascans.org";

function omRelative(dateStr) {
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

function omCards(body) {
  var out = [];
  if (!body) return out;
  var parsed;
  try {
    parsed = JSON.parse(body);
  } catch (e) {
    return out;
  }
  ((parsed && parsed.data) || []).forEach(function (item) {
    out.push({
      title: item.title || "",
      img: item.thumbnail || "",
      source: SOURCE_ID,
      slug: (item.series_slug || "") + "/" + (item.id || ""),
      url: BASE_URL + "/series/" + (item.series_slug || "")
    });
  });
  return out;
}

function latest(page) {
  var p = (page === undefined || page === null || page === "") ? "" : String(page);
  var body = http.get(OMEGA_API + "/query?visibility=Public&series_type=All&order=desc&orderBy=day_views&page=" + p + "&perPage=12&adult=true");
  return omCards(body);
}

function search(query, page) {
  var p = (page === undefined || page === null || page === "") ? "" : String(page);
  var body = http.get(OMEGA_API + "/query?page=" + p + "&perPage=12&adult=true&query_string=" + utils.encode(String(query || "")));
  return omCards(body);
}

function info(slug) {
  slug = String(slug || "");
  var series = slug.split("/")[0];
  var seriesId = slug.split("/")[1] || "";
  var pageUrl = BASE_URL + "/series/" + series;
  var data = {
    title: "", img: "", desc: "", slug: series, source: SOURCE_ID,
    alternativeTitle: "", year: "", status: "", type: "", url: pageUrl,
    rating: "N/A", artists: [], country: "", tags: [], chapters: [],
    totalChapters: 0, totalPages: 0, currentPage: 0
  };
  var body = http.get(pageUrl);
  if (!body) return data;
  var doc = load(body);
  data.title = doc("div > h1").text() || "";
  var rawImg = doc('[class="p-1 bg-background rounded overflow-hidden"] > img').attr("src") || "";
  try {
    data.img = utils.decode(rawImg.replace("/_next/image?url=", "").split("&w=")[0]);
  } catch (e) {
    data.img = rawImg;
  }
  data.desc = (doc('[class="text-muted-foreground"]  > div > p').text() || "").trim();
  data.status = (doc("span:contains('Ongoing')").text() || "").trim();
  if (data.status === "") data.status = (doc("span:contains('Completed')").text() || "").trim();
  data.year = doc("span:contains('Release year')").next().text() || "";
  data.alternativeTitle = (doc('[class="text-muted-foreground text-base"]').text() || "").trim();
  doc("span:contains('Author')").nextAll("span").each(function (i, s) {
    data.artists.push({ name: s.text() || "", slug: s.text() || "" });
  });
  var tagSel = "span:contains('" + data.status + "')";
  doc(tagSel).nextAll("span").each(function (i, s) {
    data.tags.push({ name: s.text() || "", slug: s.text() || "" });
  });
  var total = (doc("span:contains('Total chapters')").next().text() || "").trim();
  var cbody = http.get(OMEGA_API + "/chapter/query?page=1&perPage=" + total + "&series_id=" + seriesId);
  if (!cbody) return data;
  var parsed;
  try {
    parsed = JSON.parse(cbody);
  } catch (e) {
    return data;
  }
  ((parsed && parsed.data) || []).forEach(function (item) {
    data.chapters.push({
      ch: item.chapter_name || "",
      title: item.chapter_title || "",
      by: "",
      createdAt: omRelative(item.created_at || ""),
      chId: item.chapter_slug || "",
      url: BASE_URL + "/series/" + series + "/" + (item.chapter_slug || "")
    });
  });
  return data;
}

function read(id, slug) {
  var series = String(slug || "").split("/")[0];
  var targetUrl = BASE_URL + "/series/" + series + "/" + String(id || "");
  var data = {
    title: "", slug: series, ch: "", url: targetUrl,
    source: SOURCE_ID, prev: null, next: null, read: []
  };
  var body = http.get(targetUrl);
  if (!body) return data;
  var doc = load(body);
  data.title = (doc("h1").eq(0).text() || "").trim();
  data.ch = ((doc("h2").eq(0).text() || "").replace(/Chapter /g, "")).trim();
  var prev = "";
  var next = "";
  try {
    prev = doc("button:contains('Previous')").closest("a").attr("href") || "";
    next = doc("button:contains('Next')").closest("a").attr("href") || "";
  } catch (e) { prev = ""; next = ""; }
  var pfx = "/series/" + series + "/";
  if (prev !== "") data.prev = { ch: "", title: "", by: "", createdAt: "", chId: String(prev).split(pfx).join(""), url: "" };
  if (next !== "") data.next = { ch: "", title: "", by: "", createdAt: "", chId: String(next).split(pfx).join(""), url: "" };
  doc("div.justify-center > img").each(function (i, s) {
    if ((s.attr("src") || "") === "/icon.png") return;
    var img = (s.attr("data-src") || "").trim();
    if (img === "") img = (s.attr("src") || "").trim();
    data.read.push({ img: img, readId: String(i) });
    idx++;
  });
  return data;
}
