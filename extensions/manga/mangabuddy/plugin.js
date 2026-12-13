// Mangabuddy (MangaK) plugin for Tori API (goja host).
// Ported from tori_api/controllers/manga/mangabuddy.go
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, utils, log.
// The site is Next.js: listing/info/read pages embed __NEXT_DATA__ JSON;
// chapters + search are pure JSON APIs.

var API_URL = "https://api.mangak.io";

function mbHeaders() {
  return { headers: { Referer: BASE_URL + "/" } };
}

function mbNextData(html) {
  if (!html) return null;
  var $ = load(html);
  var raw = $("script#__NEXT_DATA__").text();
  if (!raw) return null;
  return JSON.parse(raw);
}

function mbImage(cover) {
  if (!cover) return "";
  return proxy.image(cover, BASE_URL + "/");
}

// Chapter names carry the real number ("Chapter 700.5 : Uzumaki Naruto",
// "Vol.72 Chapter 700.1 : Book Of Thunder"); the API `number` field is only
// a sort index, and there is no `chapter_number` field anywhere.
// Returns [ch, title] with no chapter number left in the title.
function mbSplitChapterName(name) {
  var t = (name || "").trim();
  var m = t.match(/^(?:(vol\.?\s*[\d.]+)\s+)?chapter\s+([\d.]+[a-z]?)\s*[:\-–—.]?\s*([\s\S]*)$/i);
  if (!m) return ["", t];
  var rest = (m[3] || "").trim().replace(/^[-–—:. ]+/, "").trim();
  var title = rest;
  if (m[1]) {
    var vol = m[1].trim();
    title = rest !== "" ? vol + " " + rest : vol;
  }
  return [m[2] || "", title];
}

function latest(page) {
  var p = page || "1";
  var html = http.get(BASE_URL + "/latest?page=" + p, mbHeaders());
  var data = mbNextData(html);
  var out = [];
  var items = (data && data.props && data.props.pageProps && data.props.pageProps.items) || [];
  for (var i = 0; i < items.length; i++) {
    var it = items[i];
    out.push({
      title: (it.name || "").trim(),
      img: mbImage(it.cover),
      slug: it.slug || "",
      source: SOURCE_ID,
      url: BASE_URL + "/" + (it.slug || "")
    });
  }
  return out;
}

function search(query, page) {
  var q = (query || "").split(" ").join("+");
  var p = page || "1";
  var body = http.get(API_URL + "/titles/search?page=" + p + "&limit=15&q=" + q, mbHeaders());
  if (!body) return [];
  var data = JSON.parse(body);
  var out = [];
  var items = (data && data.data && data.data.items) || [];
  for (var i = 0; i < items.length; i++) {
    var it = items[i];
    out.push({
      title: (it.name || "").trim(),
      img: mbImage(it.cover),
      slug: it.slug || "",
      source: SOURCE_ID,
      url: BASE_URL + "/" + (it.slug || "")
    });
  }
  return out;
}

function info(slug) {
  var pageUrl = BASE_URL + "/" + slug;
  var html = http.get(pageUrl, mbHeaders());
  var data = mbNextData(html);
  var m = (data && data.props && data.props.pageProps && data.props.pageProps.initialManga) || {};
  var out = {
    title: m.name || "",
    img: mbImage(m.cover),
    desc: m.summary || "",
    slug: slug,
    source: SOURCE_ID,
    alternativeTitle: m.altName || "",
    year: "",
    status: m.status || "",
    type: m.type || "",
    url: pageUrl,
    rating: "",
    artists: [],
    country: "",
    tags: [],
    chapters: [],
    totalChapters: 0,
    totalPages: 0,
    currentPage: 0
  };
  var genres = m.genres || [];
  for (var i = 0; i < genres.length; i++) {
    out.tags.push({ name: genres[i].name, slug: genres[i].slug });
  }
  var artists = m.artists || [];
  for (var j = 0; j < artists.length; j++) {
    out.artists.push({ name: artists[j].name, slug: artists[j].slug });
  }
  out.chapters = mbChapters(String(m.cv != null ? m.cv : ""), m.id || "");
  out.totalChapters = out.chapters.length;
  return out;
}

function mbChapters(cv, id) {
  if (!id) return [];
  var body = http.get(API_URL + "/titles/" + id + "/chapters?cv=" + cv, mbHeaders());
  if (!body) return [];
  var data = JSON.parse(body);
  var out = [];
  var list = (data && data.data && data.data.chapters) || [];
  for (var i = 0; i < list.length; i++) {
    var ch = list[i];
    var split = mbSplitChapterName(ch.name || "");
    out.push({
      ch: split[0],
      title: split[1],
      by: "",
      createdAt: mbRelativeDate(ch.updated_at || ""),
      chId: ch.url || "",
      url: ch.url || ""
    });
  }
  return out;
}

function read(chId, slug) {
  var pageUrl = BASE_URL + (chId || "");
  var html = http.get(pageUrl, mbHeaders());
  var data = mbNextData(html);
  var pp = (data && data.props && data.props.pageProps) || {};
  var manga = pp.initialManga || {};
  var chapter = pp.initialChapter || {};
  var split = mbSplitChapterName(chapter.name || "");
  var out = {
    source: SOURCE_ID,
    url: pageUrl,
    ch: split[0],
    slug: slug || "",
    title: manga.name || "",
    prev: null,
    next: null,
    read: []
  };
  var prevCh = pp.previousChapter || {};
  if (prevCh.url) {
    var ps = mbSplitChapterName(prevCh.name || "");
    out.prev = { ch: ps[0], title: ps[1], by: "", createdAt: mbRelativeDate(prevCh.date || prevCh.updated_at || ""), chId: prevCh.url, url: BASE_URL + prevCh.url };
  }
  var nextCh = pp.nextChapter || {};
  if (nextCh.url) {
    var ns = mbSplitChapterName(nextCh.name || "");
    out.next = { ch: ns[0], title: ns[1], by: "", createdAt: mbRelativeDate(nextCh.date || nextCh.updated_at || ""), chId: nextCh.url, url: BASE_URL + nextCh.url };
  }
  var images = chapter.images || [];
  for (var i = 0; i < images.length; i++) {
    out.read.push({ img: mbImage(images[i]), readId: String(i + 1) });
  }
  return out;
}

// Mirrors utils.FormatRelativeDate (Go): "x minutes ago", "yesterday", etc.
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
