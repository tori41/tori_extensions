// MangaTaro plugin for Tori API (goja host).
// Ported from tori_api/controllers/manga/mangataro.go
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, utils, log.

var LOAD_URL = BASE_URL + "/wp-json/manga/v1/load";

function mtPost(payload) {
  var body = http.post(LOAD_URL, payload, {
    headers: { "Content-Type": "application/json" }
  });
  if (!body) return [];
  return JSON.parse(body);
}

function mtMapItem(el) {
  return {
    title: el.title,
    img: el.cover,
    slug: (el.url || "").split(BASE_URL).join(""),
    source: SOURCE_ID,
    url: el.url
  };
}

function latest(page) {
  var n = parseInt(page, 10);
  if (isNaN(n)) n = 0;
  var items = mtPost('{"page":' + n + ',"search":"","years":"[]","genres":"[]","types":"[]","statuses":"[]","sort":"post_desc","genreMatchMode":"any"}');
  var out = [];
  for (var i = 0; i < items.length; i++) out.push(mtMapItem(items[i]));
  return out;
}

function search(query, page) {
  var n = parseInt(page, 10);
  if (isNaN(n)) n = 0;
  var q = (query || "").replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  var items = mtPost('{"page":' + n + ',"search":"' + q + '","years":"[]","genres":"[]","types":"[]","statuses":"[]","sort":"post_desc","genreMatchMode":"any"}');
  var out = [];
  for (var i = 0; i < items.length; i++) out.push(mtMapItem(items[i]));
  return out;
}

function mtHourly() {
  var d = new Date();
  function p(x, w) { var s = String(x); while (s.length < (w || 2)) s = "0" + s; return s; }
  return "" + d.getUTCFullYear() + p(d.getUTCMonth() + 1) + p(d.getUTCDate()) + p(d.getUTCHours());
}

function mtChapters(mangaId) {
  var out = [];
  if (!mangaId) return out;
  var ts = Math.floor(Date.now() / 1000);
  var token = utils.md5(ts + "mng_ch_" + mtHourly()).substring(0, 16);
  for (var offset = 0; ; offset += 500) {
    var body = http.get(BASE_URL + "/auth/manga-chapters?manga_id=" + mangaId +
      "&offset=" + offset + "&limit=500&order=DESC&_t=" + token + "&_ts=" + ts);
    if (!body) break;
    var resp = JSON.parse(body);
    var list = (resp && resp.chapters) || [];
    if (list.length === 0) break;
    for (var i = 0; i < list.length; i++) {
      var item = list[i];
      var href = item.url || "";
      out.push({
        ch: item.chapter || "",
        title: "",
        by: "",
        createdAt: item.date || "",
        chId: href.split(BASE_URL).join(""),
        url: href
      });
    }
  }
  return out;
}

function info(slug) {
  var url = BASE_URL + (slug || "");
  var html = http.get(url);
  var $ = load(html);
  var doc = $(null);
  var out = {
    title: doc.find("h1").first().text().trim(),
    img: doc.find('img[class="w-full h-auto aspect-[2/3] object-cover"]').attr("src") || "",
    desc: doc.find("div#description-content-tab").text().trim(),
    slug: slug || "",
    source: SOURCE_ID,
    alternativeTitle: doc.find("h1").next().text().trim(),
    year: doc.find('span[class="flex items-center gap-1"]').eq(1).text().trim(),
    status: doc.find('span[class="flex items-center gap-1 capitalize"]').first().text().trim(),
    type: doc.find('span[class="flex items-center gap-1"]').first().text().trim(),
    url: url,
    rating: doc.find('span[class="ml-1 font-semibold text-neutral-100"]').first().text().trim(),
    artists: [],
    country: "",
    tags: [],
    chapters: [],
    totalChapters: 0,
    totalPages: 0,
    currentPage: 0
  };
  doc.find('div[class="flex flex-wrap gap-1.5 sm:gap-2"] a').each(function (i, el) {
    var t = el.text().trim();
    out.tags.push({ name: t, slug: t });
  });
  var mangaId = doc.find("body").attr("data-manga-id") || "";
  out.chapters = mtChapters(mangaId);
  out.totalChapters = out.chapters.length;
  return out;
}

function read(chId, slug) {
  var id = chId || "";
  var chapterId = id;
  if (id.charAt(0) === "/") {
    var paths = id.replace(/^\/+|\/+$/g, "").split("/");
    var lastSeg = paths[paths.length - 1] || "";
    var idx = lastSeg.lastIndexOf("-");
    if (idx !== -1) chapterId = lastSeg.substring(idx + 1);
  } else {
    id = "/" + id;
  }
  var url = BASE_URL + id;
  var html = http.get(url);
  var $ = load(html);
  var doc = $(null);
  var out = {
    source: SOURCE_ID,
    url: url,
    ch: doc.find("option[selected]").first().text(),
    slug: slug || "",
    title: doc.find('span[class="text-neutral-300 group-hover:text-orange-400 transition-colors duration-300 font-medium truncate text-sm sm:text-base hidden md:inline-block"]').text(),
    prev: null,
    next: null,
    read: []
  };
  var prev = doc.find('a[title="Previous Chapter"]').attr("href") || "";
  if (prev.length !== 0) out.prev = { ch: "", title: "", by: "", createdAt: "", chId: prev.split(BASE_URL).join(""), url: "" };
  var next = doc.find('a[title="Next Chapter"]').attr("href") || "";
  if (next.length !== 0) out.next = { ch: "", title: "", by: "", createdAt: "", chId: next.split(BASE_URL).join(""), url: "" };
  var imgBody = http.get(BASE_URL + "/auth/chapter-content?chapter_id=" + chapterId);
  if (imgBody) {
    var pages = JSON.parse(imgBody);
    var images = (pages && pages.images) || [];
    for (var i = 0; i < images.length; i++) {
      out.read.push({ img: images[i], readId: String(i + 1) });
    }
  }
  return out;
}
