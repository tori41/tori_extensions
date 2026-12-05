// ComickFun plugin for Tori API (goja host).
// Ported from tori_api/controllers/manga/comickfun.go
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, utils, log.
// Pure JSON API (api.comick.dev). Mirrors Go quirks: info Year is
// overwritten with "Ongoing" when status == 1; chapters are first page
// only (limit 100, no pagination).

var API_URL = "https://api.comick.dev";
var SITE_URL = "https://comick.dev";
var IMG_BASE = "https://meo.comick.pictures/";

function cfStr(v) {
  return typeof v === "string" ? v : "";
}

function cfCover(covers) {
  if (covers && covers.length > 0 && covers[0].b2key) return IMG_BASE + covers[0].b2key;
  return "";
}

function latest(page) {
  var n = parseInt(page, 10);
  if (isNaN(n)) n = 0;
  var body = http.get(API_URL + "/chapter/?page=" + n + "&order=hot&type=manga&type=manhwa&type=manhua&tachiyomi=false&accept_erotic_content=true");
  if (!body) return [];
  var items = JSON.parse(body);
  var out = [];
  for (var i = 0; i < items.length; i++) {
    var comic = items[i].md_comics || {};
    out.push({
      title: comic.title,
      img: cfCover(comic.md_covers),
      slug: comic.slug,
      source: SOURCE_ID,
      url: SITE_URL + "/" + (comic.slug || "")
    });
  }
  return out;
}

function search(query, page) {
  var n = parseInt(page, 10);
  if (isNaN(n)) n = 0;
  var body = http.get(API_URL + "/v1.0/search/?page=" + n + "&limit=12&q=" + utils.encode(query || "") + "&t=false");
  if (!body) return [];
  var items = JSON.parse(body);
  var out = [];
  for (var i = 0; i < items.length; i++) {
    out.push({
      title: items[i].title,
      img: cfCover(items[i].md_covers),
      slug: items[i].slug,
      source: SOURCE_ID,
      url: SITE_URL + "/" + (items[i].slug || "")
    });
  }
  return out;
}

function info(slug) {
  slug = slug || "";
  var body = http.get(API_URL + "/comic/" + slug);
  var out = {
    title: "", img: "", desc: "", slug: slug,
    url: SITE_URL + "/comic/" + slug, source: SOURCE_ID,
    alternativeTitle: "", year: "", status: "", type: "",
    rating: "", artists: [], country: "", tags: [],
    chapters: [], totalChapters: 0, totalPages: 0, currentPage: 0
  };
  if (!body) return out;
  var data = JSON.parse(body);
  var comic = data.comic || {};
  out.title = comic.title;
  out.country = comic.country;
  out.desc = comic.desc;
  out.type = comic.iso639_1;
  out.img = cfCover(comic.md_covers);
  if (comic.year !== undefined && comic.year !== null) out.year = String(comic.year);
  if (comic.status === 1) out.year = "Ongoing";
  var artists = data.artists || [];
  for (var i = 0; i < artists.length; i++) {
    out.artists.push({ name: artists[i].name, slug: artists[i].slug });
  }
  var tags = comic.md_comic_md_genres || [];
  for (var j = 0; j < tags.length; j++) {
    var g = (tags[j] && tags[j].md_genres) || {};
    out.tags.push({ name: g.name, slug: g.slug });
  }
  var alt = [];
  (comic.md_titles || []).forEach(function (t) { alt.push(t.title); });
  out.alternativeTitle = alt.join(", ");
  var chBody = http.get(API_URL + "/v1.0/comic/" + (comic.hid || "") + "/chapters?lang=en&limit=100&page=1");
  if (chBody) {
    var chData = JSON.parse(chBody);
    var list = (chData && chData.chapters) || [];
    for (var k = 0; k < list.length; k++) {
      var c = list[k] || {};
      out.chapters.push({
        ch: cfChapterNumber(c),
        title: cfStr(c.title),
        by: cfGroupName(c),
        createdAt: String(c.updated_at || "").split("T")[0],
        chId: cfStr(c.hid),
        url: SITE_URL + "/comic/" + slug + "/" + cfStr(c.hid)
      });
    }
  }
  out.totalChapters = out.chapters.length;
  return out;
}

function cfChapterNumber(chMap) {
  var chap = cfStr(chMap.chap);
  if (chap !== "") return chap;
  return "Vol " + cfStr(chMap.vol);
}

function cfGroupName(chMap) {
  var groups = chMap.group_name;
  if (groups && groups.length > 0) return cfStr(groups[0]);
  return "";
}

function cfChapterString(chap, vol) {
  if (typeof chap === "string") return chap;
  if (typeof vol === "string") return "Vol " + vol;
  return "";
}

function cfConvertChapter(ch) {
  if (ch === null || ch === undefined) return null;
  return {
    ch: cfStr(ch.chap),
    title: "",
    by: "",
    createdAt: "",
    chId: cfStr(ch.hid),
    url: ""
  };
}

function read(chId, slug) {
  slug = slug || "";
  var id = chId || "";
  var body = http.get(API_URL + "/chapter/" + id);
  var out = {
    source: SOURCE_ID,
    url: SITE_URL + "/comic/" + slug + "/" + id,
    ch: "", slug: slug, title: "",
    prev: null, next: null, read: []
  };
  if (!body) return out;
  var data = JSON.parse(body);
  var chapter = (data && data.chapter) || {};
  var mdComics = chapter.md_comics || {};
  out.ch = cfChapterString(chapter.chap, chapter.vol);
  out.title = mdComics.title || "";
  out.prev = cfConvertChapter(data.prev);
  out.next = cfConvertChapter(data.next);
  var images = chapter.md_images || [];
  for (var i = 0; i < images.length; i++) {
    var sNum = parseInt(images[i] && images[i].s, 10);
    if (isNaN(sNum)) sNum = 0;
    out.read.push({
      img: IMG_BASE + (((images[i] && images[i].b2key) || "")),
      readId: String(sNum)
    });
  }
  return out;
}
