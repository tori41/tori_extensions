// MangaDex plugin for Tori API (goja host).
// Ported from tori_api/controllers/manga/mangadex.go
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
// Every request carries the Tachiyomi identification headers (UA, Referer,
// Origin, Extra) the API edge filter requires; cover/page images are
// proxied with the same headers forwarded. Chapters come from the paged
// /feed endpoint (limit 500); reads fall back across scanlation duplicates.

var API_URL = "https://api.mangadex.org";
var CDN_URL = "https://uploads.mangadex.org";
var TACHI_UA = "Tachiyomi Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Mobile Safari/537.36";
var TACHI_EXTRA = "Android/13 Tachiyomi/1.5.0 MangaDex/1.4.0 Keiyoushi";

function mdHeaders() {
  return {
    headers: {
      "User-Agent": TACHI_UA,
      "Referer": BASE_URL + "/",
      "Origin": BASE_URL,
      "Extra": TACHI_EXTRA
    }
  };
}

function mdImage(imgUrl) {
  return proxy.image(imgUrl || "", BASE_URL + "/", "mangadex",
    "&origin=" + BASE_URL +
    "&User-Agent=" + utils.encode(TACHI_UA) +
    "&Extra=" + utils.encode(TACHI_EXTRA));
}

function mdGet(url) {
  var body = http.get(url, mdHeaders());
  if (!body) return null;
  try {
    return JSON.parse(body);
  } catch (e) {
    return null;
  }
}

function mdTitle(title, altTitles) {
  title = title || {};
  if (title.en) return title.en;
  if (title["ja-ro"]) return title["ja-ro"];
  for (var i = 0; i < (altTitles || []).length; i++) {
    if (altTitles[i].en) return altTitles[i].en;
  }
  for (var j = 0; j < (altTitles || []).length; j++) {
    if (altTitles[j]["ja-ro"]) return altTitles[j]["ja-ro"];
  }
  return "";
}

function mdMapLatest(el) {
  var out = [];
  var rels = el.relationships || [];
  for (var i = 0; i < rels.length; i++) {
    if (rels[i].type === "cover_art") {
      var fn = (rels[i].attributes && rels[i].attributes.fileName) || "";
      out.push({
        title: mdTitle(el.attributes.title, el.attributes.altTitles),
        img: mdImage(CDN_URL + "/covers/" + el.id + "/" + fn),
        slug: el.id,
        source: SOURCE_ID,
        url: BASE_URL + "/title/" + el.id
      });
    }
  }
  return out;
}

function mdMapList(items) {
  var out = [];
  for (var i = 0; i < items.length; i++) {
    var mapped = mdMapLatest(items[i]);
    for (var j = 0; j < mapped.length; j++) out.push(mapped[j]);
  }
  return out;
}

function latest(page) {
  var n = parseInt(page, 10);
  if (isNaN(n)) n = 0;
  var data = mdGet(API_URL + "/chapter?limit=100&offset=" + (100 * (n - 1)) +
    "&contentRating[]=suggestive&contentRating[]=erotica&contentRating[]=pornographic&contentRating[]=safe" +
    "&translatedLanguage[]=en&order[publishAt]=desc&includeFutureUpdates=0&includeFuturePublishAt=0&includeEmptyPages=0");
  if (!data) return [];
  var mangaSet = {};
  ((data.data) || []).forEach(function (chapter) {
    ((chapter.relationships) || []).forEach(function (rel) {
      if (rel.type === "manga") mangaSet[rel.id] = true;
    });
  });
  var ids = Object.keys(mangaSet);
  if (ids.length === 0) return [];
  var parts = ["includes[]=cover_art", "limit=" + ids.length,
    "contentRating[]=safe", "contentRating[]=suggestive",
    "contentRating[]=erotica", "contentRating[]=pornographic"];
  ids.forEach(function (id) { parts.push("ids[]=" + id); });
  var detail = mdGet(API_URL + "/manga?" + parts.join("&"));
  if (!detail) return [];
  return mdMapList(detail.data || []);
}

function search(query, page) {
  var n = parseInt(page, 10);
  if (isNaN(n)) n = 0;
  var data = mdGet(API_URL + "/manga?title=" + utils.encode(query || "") + "&limit=20&offset=" + (20 * (n - 1)) +
    "&includedTagsMode=AND&excludedTagsMode=OR&contentRating[]=safe&contentRating[]=suggestive&contentRating[]=erotica&contentRating[]=pornographic" +
    "&order[followedCount]=desc&includes[]=cover_art");
  if (!data) return [];
  return mdMapList(data.data || []);
}

function info(slug) {
  slug = slug || "";
  var out = {
    title: "", img: "", desc: "", slug: slug, source: SOURCE_ID,
    alternativeTitle: "", year: "", status: "", type: "",
    url: BASE_URL + "/title/" + slug, rating: "", artists: [], country: "",
    tags: [], chapters: [], totalChapters: 0, totalPages: 0, currentPage: 0
  };
  var data = mdGet(API_URL + "/manga/" + slug + "?includes[]=manga&includes[]=cover_art&includes[]=author&includes[]=artist&includes[]=tag&includes[]=creator");
  if (!data) return out;
  var info = (data.data) || {};
  var attr = info.attributes || {};
  out.title = mdTitle(attr.title, attr.altTitles);
  out.desc = (attr.description && attr.description.en) || "";
  var rels = info.relationships || [];
  for (var i = 0; i < rels.length; i++) {
    if (rels[i].type === "cover_art") {
      var fn = (rels[i].attributes && rels[i].attributes.fileName) || "";
      out.img = mdImage(CDN_URL + "/covers/" + slug + "/" + fn);
    }
  }
  var altTitles = [];
  (attr.altTitles || []).forEach(function (m) {
    for (var k in m) {
      if (m[k]) altTitles.push(m[k]);
    }
  });
  out.alternativeTitle = altTitles.join(", ");
  out.status = attr.status || "";
  out.country = attr.originalLanguage || "";
  out.year = (typeof attr.year === "number") ? String(attr.year) : "0";
  rels.forEach(function (rel) {
    if ((rel.type === "artist" || rel.type === "author") && rel.attributes && rel.attributes.name) {
      out.artists.push({ name: rel.attributes.name, slug: rel.attributes.name });
    }
  });
  (attr.tags || []).forEach(function (t) {
    out.tags.push({ name: (t.attributes && t.attributes.name && t.attributes.name.en) || "", slug: t.id || "" });
  });
  var chapters = mdChapters(slug);
  chapters.sort(function (a, b) {
    var fa = parseFloat(a.ch), fb = parseFloat(b.ch);
    if (!isNaN(fa) && !isNaN(fb)) return fb - fa;
    if (a.ch < b.ch) return 1;
    if (a.ch > b.ch) return -1;
    return 0;
  });
  out.chapters = chapters;
  out.totalChapters = chapters.length;
  return out;
}

function mdChapters(slug) {
  var out = [];
  var offset = 0;
  for (;;) {
    var data = mdGet(API_URL + "/manga/" + slug + "/feed?limit=500&offset=" + offset +
      "&translatedLanguage[]=en&contentRating[]=safe&contentRating[]=suggestive&contentRating[]=erotica&contentRating[]=pornographic" +
      "&includeFutureUpdates=1&order[volume]=desc&order[chapter]=desc&includeFuturePublishAt=0&includeEmptyPages=0&includes[]=scanlation_group&includes[]=user");
    if (!data) break;
    var items = (data.data) || [];
    if (items.length === 0) break;
    for (var i = 0; i < items.length; i++) {
      var a = items[i].attributes || {};
      if (a.externalUrl && a.pages === 0) continue;
      var by = "";
      ((items[i].relationships) || []).forEach(function (rel) {
        if (rel.type === "scanlation_group" && rel.attributes) by = rel.attributes.name || "";
      });
      out.push({
        ch: a.chapter || "",
        title: a.title || "",
        createdAt: mbRelativeDate(a.createdAt || ""),
        chId: items[i].id,
        by: by,
        url: BASE_URL + "/chapter/" + items[i].id
      });
    }
    if (items.length < 500) break;
    offset += 500;
  }
  return out;
}

function filterValues() {
  return MD_FILTER_VALUES;
}

function filter(query, page, params) {
  var n = parseInt(page, 10);
  if (isNaN(n) || n < 1) n = 1;
  params = params || {};
  var parts = ["limit=20", "offset=" + (20 * (n - 1)), "includes[]=cover_art"];
  var s = (query || "").trim();
  if (s === "" && params.s !== undefined && params.s !== null) s = String(params.s).trim();
  if (s !== "") parts.push("title=" + utils.encode(s));
  var ratings = asArray(params.contentRating);
  if (ratings.length === 0) ratings = ["safe", "suggestive"];
  ratings.forEach(function (r) { parts.push("contentRating[]=" + utils.encode(r)); });
  asArray(params.originalLanguage).forEach(function (l) {
    parts.push("originalLanguage[]=" + utils.encode(l));
    if (l === "zh") parts.push("originalLanguage[]=zh-hk");
  });
  asArray(params.publicationDemographic).forEach(function (d) { parts.push("publicationDemographic[]=" + utils.encode(d)); });
  asArray(params.status).forEach(function (st) { parts.push("status[]=" + utils.encode(st)); });
  var sort = strParam(params.sort);
  if (sort !== "" && sort !== "0") {
    var sp = sort.split(":");
    if (sp.length === 2) parts.push("order[" + sp[0] + "]=" + sp[1]);
  }
  var inc = asArray(params.includedTags);
  if (inc.length > 0) {
    parts.push("includedTagsMode=" + (strParam(params.includedTagsMode) || "AND"));
    inc.forEach(function (t) { parts.push("includedTags[]=" + utils.encode(t)); });
  }
  var exc = asArray(params.excludedTags);
  if (exc.length > 0) {
    parts.push("excludedTagsMode=" + (strParam(params.excludedTagsMode) || "OR"));
    exc.forEach(function (t) { parts.push("excludedTags[]=" + utils.encode(t)); });
  }
  if (params.hasAvailableChapters === "1") {
    parts.push("hasAvailableChapters=true");
    parts.push("availableTranslatedLanguage[]=en");
  }
  var data = mdGet(API_URL + "/manga?" + parts.join("&"));
  if (!data) return [];
  return mdMapList(data.data || []);
}

function asArray(v) {
  if (v === undefined || v === null) return [];
  if (Array.isArray(v)) return v.map(String);
  return [String(v)];
}

function strParam(v) {
  if (v === undefined || v === null) return "";
  return String(v);
}

function read(chId, slug) {
  var id = chId || "";
  slug = slug || "";
  var out = {
    source: SOURCE_ID,
    url: BASE_URL + "/chapter/" + id,
    ch: "",
    slug: slug,
    title: "",
    prev: null,
    next: null,
    read: []
  };
  var info = mdGet(API_URL + "/chapter/" + id + "?includes[]=scanlation_group&includes[]=manga");
  if (info && info.data) {
    out.title = ((info.data.attributes || {}).title) || "";
    out.ch = ((info.data.attributes || {}).chapter) || "";
    if (out.title === "") {
      ((info.data.relationships) || []).forEach(function (rel) {
        if (rel.type === "manga" && rel.attributes && rel.attributes.title) {
          if (!out.title && rel.attributes.title.en) out.title = rel.attributes.title.en;
          if (!out.title && rel.attributes.title["ja-ro"]) out.title = rel.attributes.title["ja-ro"];
        }
      });
    }
  }
  var agg = mdGet(API_URL + "/manga/" + slug + "/aggregate?translatedLanguage[]=en");
  var chapters = [];
  if (agg) {
    var vols = (agg.volumes) || {};
    for (var v in vols) {
      var chs = (vols[v] && vols[v].chapters) || {};
      for (var k in chs) {
        chapters.push({ chapter: chs[k].chapter, id: chs[k].id, others: chs[k].others || [] });
      }
    }
    chapters.sort(function (a, b) {
      var fa = parseFloat(a.chapter), fb = parseFloat(b.chapter);
      var aNaN = isNaN(fa), bNaN = isNaN(fb);
      if (!aNaN && !bNaN) return fb - fa;
      if (a.chapter < b.chapter) return 1;
      if (a.chapter > b.chapter) return -1;
      return 0;
    });
  }
  var tryIds = [id];
  var cur = null;
  for (var i = 0; i < chapters.length; i++) {
    if (chapters[i].id === id) { cur = chapters[i]; break; }
  }
  if (cur) tryIds = tryIds.concat(cur.others || []);
  for (var t = 0; t < tryIds.length; t++) {
    var srv = mdGet(API_URL + "/at-home/server/" + tryIds[t] + "?forcePort443=false");
    if (srv && srv.chapter && srv.chapter.data && srv.chapter.data.length > 0) {
      var imgs = srv.chapter.data;
      for (var p = 0; p < imgs.length; p++) {
        out.read.push({
          img: mdImage(srv.baseUrl + "/data/" + srv.chapter.hash + "/" + imgs[p]),
          readId: imgs[p]
        });
      }
      break;
    }
  }
  for (var j = 0; j < chapters.length; j++) {
    if (chapters[j].id === id) {
      if (j > 0) out.next = { ch: "", title: "", by: "", createdAt: "", chId: chapters[j - 1].id, url: "" };
      if (j < chapters.length - 1) out.prev = { ch: "", title: "", by: "", createdAt: "", chId: chapters[j + 1].id, url: "" };
      break;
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

var MD_FILTER_VALUES = [
  {
    "name": "Search",
    "key": "s",
    "placeholder": "Search by title...",
    "type": "input"
  },
  {
    "name": "Content Rating",
    "key": "contentRating",
    "type": "multi-select-checkbox",
    "values": [
      {"name": "Safe", "slug": "safe"},
      {"name": "Suggestive", "slug": "suggestive"},
      {"name": "Erotica", "slug": "erotica"},
      {"name": "Pornographic", "slug": "pornographic"}
    ]
  },
  {
    "name": "Original Language",
    "key": "originalLanguage",
    "type": "multi-select-checkbox",
    "values": [
      {"name": "Japanese", "slug": "ja"},
      {"name": "Chinese", "slug": "zh"},
      {"name": "Korean", "slug": "ko"}
    ]
  },
  {
    "name": "Publication Demographic",
    "key": "publicationDemographic",
    "type": "multi-select-checkbox",
    "values": [
      {"name": "None", "slug": "none"},
      {"name": "Shounen", "slug": "shounen"},
      {"name": "Shoujo", "slug": "shoujo"},
      {"name": "Seinen", "slug": "seinen"},
      {"name": "Josei", "slug": "josei"}
    ]
  },
  {
    "name": "Status",
    "key": "status",
    "type": "multi-select-checkbox",
    "values": [
      {"name": "Ongoing", "slug": "ongoing"},
      {"name": "Completed", "slug": "completed"},
      {"name": "Hiatus", "slug": "hiatus"},
      {"name": "Cancelled", "slug": "cancelled"}
    ]
  },
  {
    "name": "Sort",
    "key": "sort",
    "placeholder": "Select sort order",
    "type": "select",
    "values": [
      {"name": "Relevance", "slug": "0"},
      {"name": "Most Followed", "slug": "followedCount:desc"},
      {"name": "Least Followed", "slug": "followedCount:asc"},
      {"name": "Title A-Z", "slug": "title:asc"},
      {"name": "Title Z-A", "slug": "title:desc"},
      {"name": "Latest Uploaded Chapter", "slug": "latestUploadedChapter:desc"},
      {"name": "Newest", "slug": "createdAt:desc"},
      {"name": "Recently Updated", "slug": "updatedAt:desc"},
      {"name": "Newest Year", "slug": "year:desc"},
      {"name": "Oldest Year", "slug": "year:asc"},
      {"name": "Highest Rated", "slug": "rating:desc"},
      {"name": "Lowest Rated", "slug": "rating:asc"}
    ]
  },
  {
    "name": "Included Tags Mode",
    "key": "includedTagsMode",
    "placeholder": "Select mode",
    "type": "select",
    "values": [
      {"name": "AND (all)", "slug": "AND"},
      {"name": "OR (any)", "slug": "OR"}
    ]
  },
  {
    "name": "Excluded Tags Mode",
    "key": "excludedTagsMode",
    "placeholder": "Select mode",
    "type": "select",
    "values": [
      {"name": "AND (all)", "slug": "AND"},
      {"name": "OR (any)", "slug": "OR"}
    ]
  },
  {
    "name": "Has Available Chapters",
    "key": "hasAvailableChapters",
    "placeholder": "Select option",
    "type": "select",
    "values": [
      {"name": "Any", "slug": "0"},
      {"name": "Yes (English)", "slug": "1"}
    ]
  },
  {
    "name": "\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500",
    "key": "",
    "type": "separator"
  },
  {
    "name": "Included - Content",
    "key": "includedTags",
    "type": "multi-select-checkbox",
    "values": [
      {"name": "Gore", "slug": "b29d6a3d-1569-4e7a-8caf-7557bc92cd5d"},
      {"name": "Sexual Violence", "slug": "97893a4c-12af-4dac-b6be-0dffb353568e"}
    ]
  },
  {
    "name": "Included - Format",
    "key": "includedTags",
    "type": "multi-select-checkbox",
    "values": [
      {"name": "4-Koma", "slug": "b11fda93-8f1d-4bef-b2ed-8803d3733170"},
      {"name": "Adaptation", "slug": "f4122d1c-3b44-44d0-9936-ff7502c39ad3"},
      {"name": "Anthology", "slug": "51d83883-4103-437c-b4b1-731cb73d786c"},
      {"name": "Award Winning", "slug": "0a39b5a1-b235-4886-a747-1d05d216532d"},
      {"name": "Doujinshi", "slug": "b13b2a48-c720-44a9-9c77-39c9979373fb"},
      {"name": "Fan Colored", "slug": "7b2ce280-79ef-4c09-9b58-12b7c23a9b78"},
      {"name": "Full Color", "slug": "f5ba408b-0e7a-484d-8d49-4e9125ac96de"},
      {"name": "Long Strip", "slug": "3e2b8dae-350e-4ab8-a8ce-016e844b9f0d"},
      {"name": "Official Colored", "slug": "320831a8-4026-470b-94f6-8353740e6f04"},
      {"name": "Oneshot", "slug": "0234a31e-a729-4e28-9d6a-3f87c4966b9e"},
      {"name": "User Created", "slug": "891cf039-b895-47f0-9229-bef4c96eccd4"},
      {"name": "Web Comic", "slug": "e197df38-d0e7-43b5-9b09-2842d0c326dd"}
    ]
  },
  {
    "name": "Included - Genre",
    "key": "includedTags",
    "type": "multi-select-checkbox",
    "values": [
      {"name": "Action", "slug": "391b0423-d847-456f-aff0-8b0cfc03066b"},
      {"name": "Adventure", "slug": "87cc87cd-a395-47af-b27a-93258283bbc6"},
      {"name": "Boys' Love", "slug": "5920b825-4181-4a17-beeb-9918b0ff7a30"},
      {"name": "Comedy", "slug": "4d32cc48-9f00-4cca-9b5a-a839f0764984"},
      {"name": "Crime", "slug": "5ca48985-9a9d-4bd8-be29-80dc0303db72"},
      {"name": "Drama", "slug": "b9af3a63-f058-46de-a9a0-e0c13906197a"},
      {"name": "Fantasy", "slug": "cdc58593-87dd-415e-bbc0-2ec27bf404cc"},
      {"name": "Girls' Love", "slug": "a3c67850-4684-404e-9b7f-c69850ee5da6"},
      {"name": "Historical", "slug": "33771934-028e-4cb3-8744-691e866a923e"},
      {"name": "Horror", "slug": "cdad7e68-1419-41dd-bdce-27753074a640"},
      {"name": "Isekai", "slug": "ace04997-f6bd-436e-b261-779182193d3d"},
      {"name": "Magical Girls", "slug": "81c836c9-914a-4eca-981a-560dad663e73"},
      {"name": "Mecha", "slug": "50880a9d-5440-4732-9afb-8f457127e836"},
      {"name": "Medical", "slug": "c8cbe35b-1b2b-4a3f-9c37-db84c4514856"},
      {"name": "Mystery", "slug": "ee968100-4191-4968-93d3-f82d72be7e46"},
      {"name": "Philosophical", "slug": "b1e97889-25b4-4258-b28b-cd7f4d28ea9b"},
      {"name": "Romance", "slug": "423e2eae-a7a2-4a8b-ac03-a8351462d71d"},
      {"name": "Sci-Fi", "slug": "256c8bd9-4904-4360-bf4f-508a76d67183"},
      {"name": "Slice of Life", "slug": "e5301a23-ebd9-49dd-a0cb-2add944c7fe9"},
      {"name": "Sports", "slug": "69964a64-2f90-4d33-beeb-f3ed2875eb4c"},
      {"name": "Superhero", "slug": "7064a261-a137-4d3a-8848-2d385de3a99c"},
      {"name": "Thriller", "slug": "07251805-a27e-4d59-b488-f0bfbec15168"},
      {"name": "Tragedy", "slug": "f8f62932-27da-4fe4-8ee1-6779a8c5edba"},
      {"name": "Wuxia", "slug": "acc803a4-c95a-4c22-86fc-eb6b582d82a2"}
    ]
  },
  {
    "name": "Included - Theme",
    "key": "includedTags",
    "type": "multi-select-checkbox",
    "values": [
      {"name": "Aliens", "slug": "e64f6742-c834-471d-8d72-dd51fc02b835"},
      {"name": "Animals", "slug": "3de8c75d-8ee3-48ff-98ee-e20a65c86451"},
      {"name": "Cooking", "slug": "ea2bc92d-1c26-4930-9b7c-d5c0dc1b6869"},
      {"name": "Crossdressing", "slug": "9ab53f92-3eed-4e9b-903a-917c86035ee3"},
      {"name": "Delinquents", "slug": "da2d50ca-3018-4cc0-ac7a-6b7d472a29ea"},
      {"name": "Demons", "slug": "39730448-9a5f-48a2-85b0-a70db87b1233"},
      {"name": "Gender Swap", "slug": "2bd2e8d0-f146-434a-9b51-fc9ff2c5fe6a"},
      {"name": "Ghosts", "slug": "3bb26d85-09d5-4d2e-880c-c34b974339e9"},
      {"name": "Gyaru", "slug": "fad12b5e-68ba-460e-b933-9ae8318f5b65"},
      {"name": "Harem", "slug": "aafb99c1-7f60-43fa-b75f-fc9502ce29c7"},
      {"name": "Incest", "slug": "5bd0e105-4481-44ca-b6e7-7544da56b1a3"},
      {"name": "Loli", "slug": "2d1f5d56-a1e5-4d0d-a961-2193588b08ec"},
      {"name": "Mafia", "slug": "85daba54-a71c-4554-8a28-9901a8b0afad"},
      {"name": "Magic", "slug": "a1f53773-c69a-4ce5-8cab-fffcd90b1565"},
      {"name": "Martial Arts", "slug": "799c202e-7daa-44eb-9cf7-8a3c0441531e"},
      {"name": "Military", "slug": "ac72833b-c4e9-4878-b9db-6c8a4a99444a"},
      {"name": "Monster Girls", "slug": "dd1f77c5-dea9-4e2b-97ae-224af09caf99"},
      {"name": "Monsters", "slug": "36fd93ea-e8b8-445e-b836-358f02b3d33d"},
      {"name": "Music", "slug": "f42fbf9e-188a-447b-9fdc-f19dc1e4d685"},
      {"name": "Ninja", "slug": "489dd859-9b61-4c37-af75-5b18e88daafc"},
      {"name": "Office Workers", "slug": "92d6d951-ca5e-429c-ac78-451071cbf064"},
      {"name": "Police", "slug": "df33b754-73a3-4c54-80e6-1a74a8058539"},
      {"name": "Post-Apocalyptic", "slug": "9467335a-1b83-4497-9231-765337a00b96"},
      {"name": "Psychological", "slug": "3b60b75c-a2d7-4860-ab56-05f391bb889c"},
      {"name": "Reincarnation", "slug": "0bc90acb-ccc1-44ca-a34a-b9f3a73259d0"},
      {"name": "Reverse Harem", "slug": "65761a2a-415e-47f3-bef2-a9dababba7a6"},
      {"name": "Samurai", "slug": "81183756-1453-4c81-aa9e-f6e1b63be016"},
      {"name": "School Life", "slug": "caaa44eb-cd40-4177-b930-79d3ef2afe87"},
      {"name": "Shota", "slug": "ddefd648-5140-4e5f-ba18-4eca4071d19b"},
      {"name": "Supernatural", "slug": "eabc5b4c-6aff-42f3-b657-3e90cbd00b75"},
      {"name": "Survival", "slug": "5fff9cde-849c-4d78-aab0-0d52b2ee1d25"},
      {"name": "Time Travel", "slug": "292e862b-2d17-4062-90a2-0356caa4ae27"},
      {"name": "Traditional Games", "slug": "31932a7e-5b8e-49a6-9f12-2afa39dc544c"},
      {"name": "Vampires", "slug": "d7d1730f-6eb0-4ba6-9437-602cac38664c"},
      {"name": "Video Games", "slug": "9438db5a-7e2a-4ac0-b39e-e0d95a34b8a8"},
      {"name": "Villainess", "slug": "d14322ac-4d6f-4e9b-afd9-629d5f4d8a41"},
      {"name": "Virtual Reality", "slug": "8c86611e-fab7-4986-9dec-d1a2f44acdd5"},
      {"name": "Zombies", "slug": "631ef465-9aba-4afb-b0fc-ea10efe274a8"}
    ]
  },
  {
    "name": "Excluded - Content",
    "key": "excludedTags",
    "type": "multi-select-checkbox",
    "values": [
      {"name": "Gore", "slug": "b29d6a3d-1569-4e7a-8caf-7557bc92cd5d"},
      {"name": "Sexual Violence", "slug": "97893a4c-12af-4dac-b6be-0dffb353568e"}
    ]
  },
  {
    "name": "Excluded - Format",
    "key": "excludedTags",
    "type": "multi-select-checkbox",
    "values": [
      {"name": "4-Koma", "slug": "b11fda93-8f1d-4bef-b2ed-8803d3733170"},
      {"name": "Adaptation", "slug": "f4122d1c-3b44-44d0-9936-ff7502c39ad3"},
      {"name": "Anthology", "slug": "51d83883-4103-437c-b4b1-731cb73d786c"},
      {"name": "Award Winning", "slug": "0a39b5a1-b235-4886-a747-1d05d216532d"},
      {"name": "Doujinshi", "slug": "b13b2a48-c720-44a9-9c77-39c9979373fb"},
      {"name": "Fan Colored", "slug": "7b2ce280-79ef-4c09-9b58-12b7c23a9b78"},
      {"name": "Full Color", "slug": "f5ba408b-0e7a-484d-8d49-4e9125ac96de"},
      {"name": "Long Strip", "slug": "3e2b8dae-350e-4ab8-a8ce-016e844b9f0d"},
      {"name": "Official Colored", "slug": "320831a8-4026-470b-94f6-8353740e6f04"},
      {"name": "Oneshot", "slug": "0234a31e-a729-4e28-9d6a-3f87c4966b9e"},
      {"name": "User Created", "slug": "891cf039-b895-47f0-9229-bef4c96eccd4"},
      {"name": "Web Comic", "slug": "e197df38-d0e7-43b5-9b09-2842d0c326dd"}
    ]
  },
  {
    "name": "Excluded - Genre",
    "key": "excludedTags",
    "type": "multi-select-checkbox",
    "values": [
      {"name": "Action", "slug": "391b0423-d847-456f-aff0-8b0cfc03066b"},
      {"name": "Adventure", "slug": "87cc87cd-a395-47af-b27a-93258283bbc6"},
      {"name": "Boys' Love", "slug": "5920b825-4181-4a17-beeb-9918b0ff7a30"},
      {"name": "Comedy", "slug": "4d32cc48-9f00-4cca-9b5a-a839f0764984"},
      {"name": "Crime", "slug": "5ca48985-9a9d-4bd8-be29-80dc0303db72"},
      {"name": "Drama", "slug": "b9af3a63-f058-46de-a9a0-e0c13906197a"},
      {"name": "Fantasy", "slug": "cdc58593-87dd-415e-bbc0-2ec27bf404cc"},
      {"name": "Girls' Love", "slug": "a3c67850-4684-404e-9b7f-c69850ee5da6"},
      {"name": "Historical", "slug": "33771934-028e-4cb3-8744-691e866a923e"},
      {"name": "Horror", "slug": "cdad7e68-1419-41dd-bdce-27753074a640"},
      {"name": "Isekai", "slug": "ace04997-f6bd-436e-b261-779182193d3d"},
      {"name": "Magical Girls", "slug": "81c836c9-914a-4eca-981a-560dad663e73"},
      {"name": "Mecha", "slug": "50880a9d-5440-4732-9afb-8f457127e836"},
      {"name": "Medical", "slug": "c8cbe35b-1b2b-4a3f-9c37-db84c4514856"},
      {"name": "Mystery", "slug": "ee968100-4191-4968-93d3-f82d72be7e46"},
      {"name": "Philosophical", "slug": "b1e97889-25b4-4258-b28b-cd7f4d28ea9b"},
      {"name": "Romance", "slug": "423e2eae-a7a2-4a8b-ac03-a8351462d71d"},
      {"name": "Sci-Fi", "slug": "256c8bd9-4904-4360-bf4f-508a76d67183"},
      {"name": "Slice of Life", "slug": "e5301a23-ebd9-49dd-a0cb-2add944c7fe9"},
      {"name": "Sports", "slug": "69964a64-2f90-4d33-beeb-f3ed2875eb4c"},
      {"name": "Superhero", "slug": "7064a261-a137-4d3a-8848-2d385de3a99c"},
      {"name": "Thriller", "slug": "07251805-a27e-4d59-b488-f0bfbec15168"},
      {"name": "Tragedy", "slug": "f8f62932-27da-4fe4-8ee1-6779a8c5edba"},
      {"name": "Wuxia", "slug": "acc803a4-c95a-4c22-86fc-eb6b582d82a2"}
    ]
  },
  {
    "name": "Excluded - Theme",
    "key": "excludedTags",
    "type": "multi-select-checkbox",
    "values": [
      {"name": "Aliens", "slug": "e64f6742-c834-471d-8d72-dd51fc02b835"},
      {"name": "Animals", "slug": "3de8c75d-8ee3-48ff-98ee-e20a65c86451"},
      {"name": "Cooking", "slug": "ea2bc92d-1c26-4930-9b7c-d5c0dc1b6869"},
      {"name": "Crossdressing", "slug": "9ab53f92-3eed-4e9b-903a-917c86035ee3"},
      {"name": "Delinquents", "slug": "da2d50ca-3018-4cc0-ac7a-6b7d472a29ea"},
      {"name": "Demons", "slug": "39730448-9a5f-48a2-85b0-a70db87b1233"},
      {"name": "Gender Swap", "slug": "2bd2e8d0-f146-434a-9b51-fc9ff2c5fe6a"},
      {"name": "Ghosts", "slug": "3bb26d85-09d5-4d2e-880c-c34b974339e9"},
      {"name": "Gyaru", "slug": "fad12b5e-68ba-460e-b933-9ae8318f5b65"},
      {"name": "Harem", "slug": "aafb99c1-7f60-43fa-b75f-fc9502ce29c7"},
      {"name": "Incest", "slug": "5bd0e105-4481-44ca-b6e7-7544da56b1a3"},
      {"name": "Loli", "slug": "2d1f5d56-a1e5-4d0d-a961-2193588b08ec"},
      {"name": "Mafia", "slug": "85daba54-a71c-4554-8a28-9901a8b0afad"},
      {"name": "Magic", "slug": "a1f53773-c69a-4ce5-8cab-fffcd90b1565"},
      {"name": "Martial Arts", "slug": "799c202e-7daa-44eb-9cf7-8a3c0441531e"},
      {"name": "Military", "slug": "ac72833b-c4e9-4878-b9db-6c8a4a99444a"},
      {"name": "Monster Girls", "slug": "dd1f77c5-dea9-4e2b-97ae-224af09caf99"},
      {"name": "Monsters", "slug": "36fd93ea-e8b8-445e-b836-358f02b3d33d"},
      {"name": "Music", "slug": "f42fbf9e-188a-447b-9fdc-f19dc1e4d685"},
      {"name": "Ninja", "slug": "489dd859-9b61-4c37-af75-5b18e88daafc"},
      {"name": "Office Workers", "slug": "92d6d951-ca5e-429c-ac78-451071cbf064"},
      {"name": "Police", "slug": "df33b754-73a3-4c54-80e6-1a74a8058539"},
      {"name": "Post-Apocalyptic", "slug": "9467335a-1b83-4497-9231-765337a00b96"},
      {"name": "Psychological", "slug": "3b60b75c-a2d7-4860-ab56-05f391bb889c"},
      {"name": "Reincarnation", "slug": "0bc90acb-ccc1-44ca-a34a-b9f3a73259d0"},
      {"name": "Reverse Harem", "slug": "65761a2a-415e-47f3-bef2-a9dababba7a6"},
      {"name": "Samurai", "slug": "81183756-1453-4c81-aa9e-f6e1b63be016"},
      {"name": "School Life", "slug": "caaa44eb-cd40-4177-b930-79d3ef2afe87"},
      {"name": "Shota", "slug": "ddefd648-5140-4e5f-ba18-4eca4071d19b"},
      {"name": "Supernatural", "slug": "eabc5b4c-6aff-42f3-b657-3e90cbd00b75"},
      {"name": "Survival", "slug": "5fff9cde-849c-4d78-aab0-0d52b2ee1d25"},
      {"name": "Time Travel", "slug": "292e862b-2d17-4062-90a2-0356caa4ae27"},
      {"name": "Traditional Games", "slug": "31932a7e-5b8e-49a6-9f12-2afa39dc544c"},
      {"name": "Vampires", "slug": "d7d1730f-6eb0-4ba6-9437-602cac38664c"},
      {"name": "Video Games", "slug": "9438db5a-7e2a-4ac0-b39e-e0d95a34b8a8"},
      {"name": "Villainess", "slug": "d14322ac-4d6f-4e9b-afd9-629d5f4d8a41"},
      {"name": "Virtual Reality", "slug": "8c86611e-fab7-4986-9dec-d1a2f44acdd5"},
      {"name": "Zombies", "slug": "631ef465-9aba-4afb-b0fc-ea10efe274a8"}
    ]
  }
];
