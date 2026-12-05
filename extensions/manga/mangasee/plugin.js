// MangaSee (Weeb Central) plugin for Tori API (goja host).
// Ported from tori_api/controllers/manga/mangasee.go
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, utils, log.
// Cloudflare cookie + referer are auto-injected by the host.
// NOTE: info chapter mapping keeps Go's discarded Episode-replace quirk.

function msStrip(href) {
  return (href || "").split(BASE_URL).join("");
}

function latest(page) {
  var html = http.get(BASE_URL + "/latest-updates/" + (page || ""));
  var $ = load(html);
  var out = [];
  $("article").each(function (i, el) {
    var href = el.find("a").first().attr("href") || "";
    out.push({
      title: el.find("img").attr("alt") || "",
      img: el.find("img").attr("src") || "",
      source: SOURCE_ID,
      slug: msStrip(href),
      url: href
    });
  });
  // Go strips " cover" from the alt title.
  for (var i = 0; i < out.length; i++) out[i].title = out[i].title.split(" cover").join("");
  return out;
}

function search(query, page) {
  var n = parseInt(page, 10);
  if (isNaN(n) || n < 1) n = 1;
  var offset = n === 1 ? 0 : 32 * (n - 1);
  var html = http.get(BASE_URL + "/search/data?limit=32&offset=" + offset +
    "&text=" + utils.encode(query || "") + "&sort=Best+Match&order=Ascending&official=Any&display_mode=Full+Display");
  var $ = load(html);
  var out = [];
  $("article section a").each(function (i, el) {
    var alt = el.find("img").attr("alt") || "";
    if (alt !== "") {
      var href = el.attr("href") || "";
      out.push({
        title: alt.split(" cover").join(""),
        img: el.find("img").attr("src") || "",
        source: SOURCE_ID,
        slug: msStrip(href),
        url: href
      });
    }
  });
  return out;
}

function info(slug) {
  var url = BASE_URL + (slug || "");
  var html = http.get(url);
  var $ = load(html);
  var doc = $(null);
  var out = {
    title: doc.find("h1").first().text().trim(),
    img: doc.find("picture img").attr("src") || "",
    desc: doc.find("strong:contains('Description')").next().text(),
    slug: slug || "",
    source: SOURCE_ID,
    alternativeTitle: doc.find("strong:contains('Associated Name(s)')").next().find("li").text().trim(),
    year: doc.find("strong:contains('Released: ')").next().text(),
    status: doc.find("strong:contains('Status: ')").next().text(),
    type: doc.find("strong:contains('Type: ')").next().text(),
    url: url,
    rating: "",
    artists: [],
    country: "",
    tags: [],
    chapters: [],
    totalChapters: 0,
    totalPages: 0,
    currentPage: 0
  };
  doc.find("strong:contains('Author(s): ')").nextAll("span").find("a").each(function (i, el) {
    out.artists.push({ name: el.text(), slug: el.text() });
  });
  doc.find("strong:contains('Tags(s): ')").nextAll("span").find("a").each(function (i, el) {
    out.tags.push({ name: el.text(), slug: el.text() });
  });
  var parts = (slug || "").split("/");
  var chapterId = parts.length > 2 ? parts[2] : "";
  if (chapterId !== "") {
    var listHtml = http.get(BASE_URL + "/series/" + chapterId + "/full-chapter-list");
    if (listHtml) {
      var $l = load(listHtml);
      $l("body a").each(function (i, el) {
        var href = el.attr("href") || "";
        if (href === "#top") return;
        out.chapters.push({
          ch: el.find('[class="grow flex items-center gap-2"] span').first().text().replace(/Chapter /g, ""),
          title: "",
          by: "",
          createdAt: mbRelativeDate(el.find("time").text()),
          chId: msStrip(href),
          url: href
        });
      });
    }
  }
  out.totalChapters = out.chapters.length;
  return out;
}

function read(chId, slug) {
  var id = chId || "";
  var url = BASE_URL + id;
  var html = http.get(url);
  var $ = load(html);
  var doc = $(null);
  var scriptText = doc.find("script:contains('nextPage()')").text();
  var prevM = scriptText.match(/prevPage\(\)\s*{(?:[^{}]*|{[^}]*})*?window\.location\.href\s*=\s*"([^"]+)"/);
  var nextM = scriptText.match(/nextPage\(\)\s*{(?:[^{}]*|{[^}]*})*?window\.location\.href\s*=\s*"([^"]+)"/);
  var out = {
    source: SOURCE_ID,
    url: url,
    ch: doc.find('button[onclick="chapter_select_modal.showModal()"]').first().text().replace(/Chapter /g, "").trim(),
    slug: slug || "",
    title: doc.find('span[class="line-clamp-1 flex-1"]').first().text(),
    prev: null,
    next: null,
    read: []
  };
  if (prevM && prevM[1] !== "https://weebcentral.com/chapters/None?is_prev=True") {
    out.prev = { ch: "", title: "", by: "", createdAt: "", chId: msStrip(prevM[1].split("?is_prev=True").join("")), url: "" };
  }
  if (nextM && nextM[1] !== "https://weebcentral.com/chapters/None") {
    out.next = { ch: "", title: "", by: "", createdAt: "", chId: msStrip(nextM[1]), url: "" };
  }
  var parts = id.split("/");
  var chapterId = parts.length > 2 ? parts[2] : "";
  if (chapterId !== "") {
    var imgHtml = http.get(BASE_URL + "/chapters/" + chapterId + "/images?is_prev=True&current_page=100&reading_style=long_strip");
    if (imgHtml) {
      var $g = load(imgHtml);
      $g("img").each(function (i, el) {
        out.read.push({
          img: proxy.image(el.attr("src") || "", BASE_URL + "/"),
          readId: el.attr("alt") || ""
        });
      });
    }
  }
  return out;
}

// Mirrors utils.FormatRelativeDate (Go).
function mbRelativeDate(dateStr) {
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
