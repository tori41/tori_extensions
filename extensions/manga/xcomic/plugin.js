// XComic plugin for Tori API (goja host).
// Ported from keiyoushi/extensions-source/src/all/xcomic (XCOMIC.kt, Dto.kt, Queries.kt, Filters.kt).
// English-only: every browse forces incTLangs=["en"], chapter editions filtered to translatedLanguage=="en".
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
// GraphQL endpoint: POST BASE_URL + "/query/" with {query, variables:{...}}.

var TITLE_BROWSE_QUERY = 'query get_title_browse($select: Title_Browse_Select) { get_title_browse_items(select: $select) { id data { title native_title romanized_title original_language translated_languages type cover_local_url cover_url comic_ids chap_last_public_at } } }';
var TITLE_BROWSE_PAGER_QUERY = 'query get_title_browse_pager($select: Title_Browse_Select) { get_title_browse_pager(select: $select) { next total } }';
var TITLE_NODE_QUERY = 'query get_title_titleNode($id: ID!) { get_title_titleNode(id: $id) { id data { id title alt_titles native_title romanized_title original_language translated_languages authors artists year type status description cover_local_url cover_local cover_url urlPath total_comics total_chapters total_follows total_reviews total_comments vote_avg vote_users vote_bay vote_val chap_last_public_at created_at updated_at is_merged merged_to comic_ids content_rating_id type_id demographic_ids genre_ids format_ids tracking_sites { anilist myanimelist mangaupdates kitsu animeplanet shikimori mangabaka } } } }';
var COMIC_NODE_QUERY = 'query get_comicNode($id: ID!) { get_comicNode(id: $id) { id data { id name subName altNames originalLanguage translatedLanguage originalStatus uploadStatus type demographics contentRating genres tags dbStatus isPublic follows reviews comments_total score_val is_hot is_new originalPubFrom { y m d } originalPubTill { y m d } originalPubZone chaps_normal dateUpload chapterNode_up_to { id data { dname datePublic } } summary { text } extraInfo { text } readDirection trackingSites { anilist myanimelist mangaupdates animeplanet kitsu } urlPath urlCover title_titleNode { id data { id title alt_titles native_title romanized_title original_language translated_languages authors artists content_rating_id type_id demographic_ids genre_ids format_ids year type status description cover_local_url cover_url urlPath total_chapters total_follows total_reviews total_comments vote_avg vote_users vote_val chap_last_public_at is_merged merged_to comic_ids tracking_sites { anilist myanimelist mangaupdates kitsu animeplanet shikimori mangabaka } } } } } }';
var CHAPTER_LIST_QUERY = 'query get_comic_chapterList_fullList($select: Select_Comic_ChapterList) { get_comic_chapterList_fullList(select: $select) { paging { next total } items { id data { id dbStatus isFinal volume serial dname title urlPath dateCreate datePublic dateModify chaNum volNum count_images is_new srcName srcTitle srcColor comments_topic comments_total views_login views_guest } } } }';
var CHAPTER_PAGES_QUERY = 'query($id: ID!) { get_chapterNode(id: $id) { id data { imageUrls } } }';
var COMIC_PROBE_QUERY = 'query get_comicNode($id: ID!) { get_comicNode(id: $id) { id data { subName dbStatus isPublic translatedLanguage chaps_normal chapterNode_up_to { data { datePublic } } } } }';

function xcHeaders() {
  return { headers: { "Content-Type": "application/json", "Accept": "application/json", "Referer": BASE_URL + "/", "Origin": BASE_URL, "X-Requested-With": "XMLHttpRequest" } };
}

function xcPost(query, variables) {
  var payload = JSON.stringify({ query: query, variables: variables });
  var body = null;
  try {
    body = http.post(BASE_URL + "/query/", payload, xcHeaders());
  } catch (e) {
    body = null;
  }
  if (!body) return null;
  try {
    return JSON.parse(body);
  } catch (e) {
    return null;
  }
}

function xcUnescape(s) {
  s = String(s || "");
  s = s.split("&amp;").join("&").split("&lt;").join("<").split("&gt;").join(">").split("&quot;").join('"').split("&#39;").join("'").split("&#x27;").join("'");
  return s;
}

function xcTitleCase(s) {
  return String(s || "").split("_").join(" ").split(" ").map(function (w) {
    if (w.length === 0) return w;
    var l = w.toLowerCase();
    return l.charAt(0).toUpperCase() + l.slice(1);
  }).join(" ");
}

function xcAbsUrl(u) {
  u = (u || "").trim();
  if (u === "") return "";
  if (u.indexOf("http://") === 0 || u.indexOf("https://") === 0) return u;
  if (u.charAt(0) !== "/") u = "/" + u;
  return BASE_URL + u;
}

function xcCover(item) {
  var c = (item && (item.cover_local_url || item.cover_url)) || "";
  return xcAbsUrl(c);
}

function xcImg(u) {
  if (!u) return "";
  return proxy.image(u, BASE_URL + "/");
}

function xcMapBrowse(items) {
  var out = [];
  var seen = {};
  for (var i = 0; i < (items || []).length; i++) {
    var it = items[i] || {};
    var id = it.id || "";
    if (id === "" || seen[id]) continue;
    seen[id] = true;
    var d = it.data || {};
    var title = d.title || d.romanized_title || d.native_title || id;
    title = xcUnescape(String(title).trim());
    if (title === "") title = String(id);
    out.push({
      title: title,
      img: xcImg(xcCover(d)),
      slug: String(id),
      source: SOURCE_ID,
      url: BASE_URL + "/title/" + String(id)
    });
  }
  return out;
}

function xcBrowseSelect(word, page, size, sortby, extra) {
  var n = parseInt(page, 10);
  if (isNaN(n) || n < 1) n = 1;
  var sel = {
    word: word || "",
    page: n,
    size: size,
    init: (n - 1) * size,
    sortby: sortby || "field_update",
    where: "browse",
    releaseYearMin: null,
    releaseYearMax: null,
    incTypes: [],
    incDemographics: [],
    incContentRatings: [],
    incOLangs: [],
    incTLangs: ["en"],
    incGenres: [],
    excGenres: [],
    incGenresMode: null,
    excGenresMode: null,
    origStatus: [],
    chapCount: null,
    ignoreGlobalGenres: false,
    ignoreGlobalULangs: false,
    ignoreGlobalBlocks: false
  };
  if (extra) {
    for (var k in extra) sel[k] = extra[k];
  }
  sel.incTLangs = ["en"];
  return sel;
}

function xcBrowse(word, page, sortby, extra) {
  var sel = xcBrowseSelect(word, page, 24, sortby, extra);
  var data = xcPost(TITLE_BROWSE_QUERY, { select: sel });
  var items = (data && data.data && data.data.get_title_browse_items) || [];
  return xcMapBrowse(items);
}

function latest(page) {
  return xcBrowse("", page, "field_update", null);
}

function search(query, page) {
  var q = (query || "").trim();
  var m = q.match(/^id\s*:?\s*([A-Za-z0-9_-]+(?::[A-Za-z0-9_-]+)?)\s*$/i);
  if (m) {
    var found = xcResolveIdLookup(m[1]);
    if (found) return [found];
    return [];
  }
  return xcBrowse(q, page, "field_score", null);
}

function xcFetchTitleNode(id) {
  if (!id) return null;
  var ck = "title:" + String(id);
  try {
    var hit = cache.get(ck);
    if (hit && typeof hit === "object" && hit.id) return hit;
  } catch (e) {}
  var data = xcPost(TITLE_NODE_QUERY, { id: String(id) });
  if (!data) return null;
  var wrapper = (data.data && data.data.get_title_titleNode) || null;
  if (!wrapper) return null;
  var tn = wrapper.data || null;
  try { if (tn && tn.id) cache.set(ck, tn, 600); } catch (e) {}
  return tn;
}

function xcFetchResolvedTitleNode(id) {
  var t = xcFetchTitleNode(id);
  if (!t) return null;
  if (t.is_merged && t.merged_to && t.merged_to !== id) {
    var m = xcFetchTitleNode(t.merged_to);
    if (m) return m;
  }
  return t;
}

function xcFetchComicProbe(comicId) {
  var ck = "probe:" + String(comicId);
  try {
    var hit = cache.get(ck);
    if (hit && typeof hit === "object") return hit;
  } catch (e) {}
  var data = xcPost(COMIC_PROBE_QUERY, { id: String(comicId) });
  if (!data) return null;
  var w = (data.data && data.data.get_comicNode) || null;
  if (!w) return null;
  var p = w.data || null;
  try { if (p) cache.set(ck, p, 3600); } catch (e) {}
  return p;
}

function xcProbeLive(p) {
  if (!p) return false;
  if (p.isPublic === false) return false;
  if (p.dbStatus && p.dbStatus !== "normal") return false;
  return true;
}

function xcFetchComicNode(comicId) {
  var data = xcPost(COMIC_NODE_QUERY, { id: String(comicId) });
  if (!data) return null;
  var w = (data.data && data.data.get_comicNode) || null;
  if (!w) return null;
  return w.data || null;
}

function xcNormalizeLabel(s) {
  if (s === undefined || s === null) return null;
  var t = xcUnescape(String(s)).replace(/\s+/g, " ").trim();
  if (t === "") return null;
  return t;
}

function xcResolveIdLookup(id) {
  var parts = String(id).split(":");
  var i;
  for (i = 0; i < parts.length; i++) {
    var t = xcFetchResolvedTitleNode(parts[i]);
    if (t && t.id) {
      var d = { title: t.title || t.romanized_title || t.native_title || t.id, cover_local_url: t.cover_local_url, cover_url: t.cover_url };
      return { title: xcUnescape(String(d.title || t.id)), img: xcImg(xcCover(d)), slug: String(t.id), source: SOURCE_ID, url: BASE_URL + "/title/" + String(t.id) };
    }
  }
  for (i = 0; i < parts.length; i++) {
    var c = null;
    try { c = xcFetchComicNode(parts[i]); } catch (e) { c = null; }
    if (c && c.title_titleNode && c.title_titleNode.data && c.title_titleNode.data.id) {
      var pid = c.title_titleNode.data.id;
      var pt = xcFetchResolvedTitleNode(pid) || c.title_titleNode.data;
      var dd = { title: pt.title || pt.id, cover_local_url: pt.cover_local_url, cover_url: pt.cover_url };
      return { title: xcUnescape(String(dd.title || pid)), img: xcImg(xcCover(dd)), slug: String(pid), source: SOURCE_ID, url: BASE_URL + "/title/" + String(pid) };
    }
  }
  return null;
}

function xcParseStatus(status, uploadStatus) {
  var s = (status || "").toLowerCase();
  if (s === "") {
    s = (uploadStatus || "").toLowerCase();
    if (s === "") return "";
  }
  if (s.indexOf("pending") !== -1) return "Unknown";
  if (s.indexOf("releasing") !== -1 || s.indexOf("ongoing") !== -1) return "Ongoing";
  if (s.indexOf("cancel") !== -1) return "Cancelled";
  if (s.indexOf("hiatus") !== -1) return "Hiatus";
  if (s.indexOf("complete") !== -1) {
    var u = (uploadStatus || "").toLowerCase();
    if (u.indexOf("ongoing") !== -1) return "Publishing finished";
    return "Completed";
  }
  if (s.indexOf("unknown") !== -1 || s.indexOf("upcoming") !== -1) return s.charAt(0).toUpperCase() + s.slice(1);
  return status || "";
}

function xcCleanChapterTitle(numStr, display, title) {
  var t = "";
  if (display) t += String(display).trim();
  if (title) t += (t !== "" ? ": " : "") + String(title).trim();
  t = t.replace(/\s+/g, " ").trim();
  if (t === "") return "";
  if (numStr !== "") {
    var low = t.toLowerCase();
    var prefs = ["chapter " + numStr.toLowerCase(), "ch " + numStr.toLowerCase(), "ch." + numStr.toLowerCase()];
    for (var i = 0; i < prefs.length; i++) {
      if (low.indexOf(prefs[i]) === 0) {
        t = t.substring(prefs[i].length).replace(/^[-–—:. ]+/, "").trim();
        break;
      }
    }
  }
  return t;
}

function xcMapChapter(cid, d, comicId, editionLabel) {
  var num = null;
  if (d.chaNum !== undefined && d.chaNum !== null) num = d.chaNum;
  else if (d.serial !== undefined && d.serial !== null) num = d.serial;
  var numStr = "";
  if (num !== null && num !== undefined) {
    numStr = String(num);
    if (numStr.match(/\.0+$/)) numStr = numStr.replace(/\.0+$/, "");
  }
  var display = d.dname || "";
  var t = d.title || "";
  var uploader = xcNormalizeLabel(d.srcName) || "";
  var label = xcNormalizeLabel(editionLabel) || uploader || "";
  var ts = d.dateModify || d.dateCreate || d.datePublic || 0;
  var numVal = parseFloat(numStr);
  if (isNaN(numVal)) numVal = -1;
  return {
    ch: numStr,
    title: xcCleanChapterTitle(numStr, display, t),
    by: label,
    createdAt: mbRelativeDate(ts),
    chId: String(cid),
    url: BASE_URL + "/chapter/" + String(cid),
    _num: numVal,
    _comic: String(comicId),
    _path: d.urlPath || ""
  };
}

function xcFetchChapterPage(comicId, pageNum, pageSize, editionLabel) {
  var sel = { comic_id: String(comicId), page: pageNum, size: pageSize, sortby: "chapter_desc" };
  var data = xcPost(CHAPTER_LIST_QUERY, { select: sel });
  if (!data) return { chapters: [], total: null, hasNext: false };
  var resp = (data.data && data.data.get_comic_chapterList_fullList) || null;
  if (!resp) return { chapters: [], total: null, hasNext: false };
  var items = resp.items || [];
  var paging = resp.paging || {};
  var out = [];
  for (var i = 0; i < items.length; i++) {
    var it = items[i] || {};
    if (!it.id) continue;
    out.push(xcMapChapter(it.id, it.data || {}, comicId, editionLabel));
  }
  var hasNext = false;
  if (paging.next !== undefined && paging.next !== null) hasNext = (paging.next !== 0);
  var total = (paging.total !== undefined && paging.total !== null) ? paging.total : null;
  return { chapters: out, total: total, hasNext: hasNext };
}

function xcFetchComicChapters(comicId, editionLabel) {
  var pageSize = 1000;
  var first = xcFetchChapterPage(comicId, 1, pageSize, editionLabel);
  var all = first.chapters.slice();
  var total = first.total;
  if (first.hasNext) {
    var maxPages = 4;
    if (total && total > pageSize) {
      maxPages = Math.min(4, Math.ceil(total / pageSize));
    }
    for (var p = 2; p <= maxPages; p++) {
      var pg = xcFetchChapterPage(comicId, p, pageSize, editionLabel);
      for (var i = 0; i < pg.chapters.length; i++) all.push(pg.chapters[i]);
      if (!pg.hasNext) break;
      if (pg.chapters.length === 0) break;
    }
  }
  return all;
}

function xcDisambiguate(chapters) {
  var byLabel = {};
  for (var i = 0; i < chapters.length; i++) {
    var l = (chapters[i].by || "").toLowerCase();
    if (l === "") continue;
    if (!byLabel[l]) byLabel[l] = {};
    byLabel[l][chapters[i]._comic] = true;
  }
  for (var j = 0; j < chapters.length; j++) {
    var lab = chapters[j].by || "";
    if (lab === "") continue;
    var comics = byLabel[lab.toLowerCase()] || {};
    var count = 0;
    for (var k in comics) count++;
    if (count > 1) chapters[j].by = lab + " [" + chapters[j]._comic + "]";
  }
  return chapters;
}

function xcSortChaptersDesc(chapters) {
  chapters.sort(function (a, b) {
    if (a._num !== b._num) return b._num - a._num;
    if (a.ch < b.ch) return 1;
    if (a.ch > b.ch) return -1;
    return 0;
  });
  return chapters;
}

function xcStripInternal(chapters) {
  var out = [];
  for (var i = 0; i < chapters.length; i++) {
    out.push({ ch: chapters[i].ch, title: chapters[i].title, by: chapters[i].by, createdAt: chapters[i].createdAt, chId: chapters[i].chId, url: chapters[i].url });
  }
  return out;
}

function xcResolveTitleId(slug) {
  slug = String(slug || "");
  if (slug === "") return null;
  var cands = slug.split(":");
  var i;
  for (i = 0; i < cands.length; i++) {
    if (cands[i] === "") continue;
    var t = null;
    try { t = xcFetchResolvedTitleNode(cands[i]); } catch (e) { t = null; }
    if (t && t.id) return t;
  }
  for (i = 0; i < cands.length; i++) {
    if (cands[i] === "") continue;
    var c = null;
    try { c = xcFetchComicNode(cands[i]); } catch (e) { c = null; }
    if (c && c.title_titleNode && c.title_titleNode.data && c.title_titleNode.data.id) {
      var pid = c.title_titleNode.data.id;
      var pt = null;
      try { pt = xcFetchResolvedTitleNode(pid); } catch (e) { pt = null; }
      if (pt) return pt;
      return c.title_titleNode.data;
    }
  }
  return null;
}

function xcGetEditions(titleNode) {
  var ids = (titleNode && titleNode.comic_ids) || [];
  var out = [];
  // Bounded probing: titles can have 80+ comic_ids (one per language/edition).
  // Probing all sequentially exceeds the 25s host timeout, so probe in order
  // and stop after 3 English editions or 20 probes. English editions tend to
  // cluster early. Cache makes repeat info()/read() calls cheap.
  var maxProbes = Math.min(ids.length, 20);
  var target = 3;
  var probed = 0;
  for (var i = 0; i < ids.length && probed < maxProbes; i++) {
    var cid = ids[i];
    if (!cid) continue;
    probed++;
    var probe = null;
    try { probe = xcFetchComicProbe(cid); } catch (e) { probe = null; }
    if (!probe) continue;
    if (!xcProbeLive(probe)) continue;
    if (probe.translatedLanguage && probe.translatedLanguage !== "en") continue;
    var label = xcNormalizeLabel(probe.subName) || "";
    var cnt = (probe.chaps_normal !== undefined && probe.chaps_normal !== null) ? probe.chaps_normal : -1;
    out.push({ comicId: String(cid), label: label, count: cnt });
    if (out.length >= target) break;
  }
  out.sort(function (a, b) { return a.comicId < b.comicId ? -1 : (a.comicId > b.comicId ? 1 : 0); });
  return out;
}

function xcGetAllChapters(titleNode) {
  var editions = xcGetEditions(titleNode);
  return xcFetchChaptersForEditions(editions);
}

function xcFetchChaptersForEditions(editions) {
  var all = [];
  var use = (editions || []).slice();
  use.sort(function (a, b) { return (b.count || -1) - (a.count || -1); });
  if (use.length > 3) use = use.slice(0, 3);
  for (var i = 0; i < use.length; i++) {
    var list = [];
    try { list = xcFetchComicChapters(use[i].comicId, use[i].label); } catch (e) { list = []; }
    for (var j = 0; j < list.length; j++) all.push(list[j]);
  }
  all = xcDisambiguate(all);
  all = xcSortChaptersDesc(all);
  return { editions: editions, chapters: all };
}

function xcCachedChapters(slug, titleNode, preEditions) {
  var key = "chapters:" + slug;
  var cached = null;
  try { cached = cache.get(key); } catch (e) { cached = null; }
  if (cached && typeof cached.length === "number" && cached.length > 0) return cached;
  var res = null;
  if (preEditions) {
    try { res = xcFetchChaptersForEditions(preEditions); } catch (e) { res = null; }
  }
  if (!res) {
    try { res = xcGetAllChapters(titleNode); } catch (e) { res = null; }
  }
  var stripped = res ? xcStripInternal(res.chapters) : [];
  try { if (stripped.length > 0) cache.set(key, stripped, 300); } catch (e) {}
  return stripped;
}

function xcPickBestComic(editions, titleNode) {
  var best = null;
  var bestCount = -2;
  for (var i = 0; i < editions.length; i++) {
    if ((editions[i].count || -1) > bestCount) {
      bestCount = editions[i].count || -1;
      best = editions[i];
    }
  }
  var comic = null;
  if (best) {
    try { comic = xcFetchComicNode(best.comicId); } catch (e) { comic = null; }
  }
  if (!comic) {
    var ids = (titleNode && titleNode.comic_ids) || [];
    for (var j = 0; j < ids.length; j++) {
      try { comic = xcFetchComicNode(ids[j]); } catch (e) { comic = null; }
      if (comic) break;
    }
  }
  return comic;
}

function xcBuildDesc(titleNode, comic, uploaders) {
  var parts = [];
  var meta = [];
  var orig = titleNode.original_language || (comic && comic.originalLanguage) || "";
  if (orig !== "") meta.push("**Original**: " + orig);
  var tl = (titleNode.translated_languages || []).filter(function (x) { return !!x; });
  if (tl.length === 0 && comic && comic.translatedLanguage) tl = [comic.translatedLanguage];
  if (tl.length > 0) meta.push("**Translated**: " + tl.join(", "));
  if (titleNode.year && titleNode.year > 0) meta.push("**Released**: " + titleNode.year);
  if (titleNode.chap_last_public_at && titleNode.chap_last_public_at > 0) {
    var d = new Date(titleNode.chap_last_public_at);
    meta.push("**Updated**: " + d.getUTCFullYear() + "-" + ("0" + (d.getUTCMonth() + 1)).slice(-2) + "-" + ("0" + d.getUTCDate()).slice(-2));
  }
  if (meta.length > 0) parts.push(meta.join("\n"));
  var stats = [];
  var score = titleNode.vote_val || titleNode.vote_avg || (comic && comic.score_val) || 0;
  if (score > 0) stats.push("**Score**: " + Number(score).toFixed(1));
  if (titleNode.vote_users > 0) stats.push("**Votes**: " + titleNode.vote_users);
  if (titleNode.total_follows > 0) stats.push("**Follows**: " + titleNode.total_follows);
  if (titleNode.total_reviews > 0) stats.push("**Reviews**: " + titleNode.total_reviews);
  var chCount = titleNode.total_chapters || (comic && comic.chaps_normal) || 0;
  if (chCount > 0) stats.push("**Chapters**: " + chCount);
  if (stats.length > 0) parts.push("**Statistics**\n" + stats.join(" · "));
  var descText = (titleNode.description && String(titleNode.description).trim() !== "") ? String(titleNode.description) : ((comic && comic.summary && comic.summary.text) || "");
  if (descText !== "") parts.push("**Description**\n" + xcUnescape(descText));
  if (uploaders && uploaders.length > 0) {
    var seen = {};
    var uniq = [];
    for (var i = 0; i < uploaders.length; i++) {
      if (!uploaders[i] || seen[uploaders[i]]) continue;
      seen[uploaders[i]] = true;
      uniq.push(uploaders[i]);
    }
    if (uniq.length > 0) parts.push("**Uploaders**: " + uniq.join(", "));
  }
  var tags = (comic && comic.tags) || [];
  if (tags.length > 0) parts.push("**Tags**: " + tags.join(", "));
  var alts = [];
  if (titleNode.native_title) alts.push(String(titleNode.native_title).trim());
  if (titleNode.romanized_title) alts.push(String(titleNode.romanized_title).trim());
  (titleNode.alt_titles || []).forEach(function (a) { if (a) alts.push(String(a).trim()); });
  var disp = xcUnescape(String(titleNode.title || ""));
  var uniqAlts = [];
  var seenA = {};
  for (var j = 0; j < alts.length; j++) {
    var a2 = xcUnescape(alts[j]);
    if (a2 === "" || a2 === disp || seenA[a2]) continue;
    seenA[a2] = true;
    uniqAlts.push(a2);
  }
  if (uniqAlts.length > 0) parts.push("**Alternative Titles**:\n" + uniqAlts.map(function (x) { return "- " + x; }).join("\n"));
  var extra = (comic && comic.extraInfo && comic.extraInfo.text) || "";
  if (extra !== "") parts.push("**Extra Info**:\n" + xcUnescape(extra));
  return parts.join("\n\n");
}

function info(slug, page, limit) {
  slug = String(slug || "");
  var p = parseInt(page, 10);
  if (!(p >= 1)) p = 1;
  var l = parseInt(limit, 10);
  if (!(l >= 1)) l = 100;
  if (l > 500) l = 500;
  var out = {
    title: "", img: "", desc: "", slug: slug, source: SOURCE_ID,
    alternativeTitle: "", year: "", status: "", type: "",
    url: BASE_URL + "/title/" + slug, rating: "", artists: [], country: "",
    tags: [], chapters: [], totalChapters: 0, totalPages: 0, currentPage: 0
  };
  if (slug === "") return out;
  var titleNode = null;
  try { titleNode = xcResolveTitleId(slug); } catch (e) { titleNode = null; }
  if (!titleNode) return out;
  var canon = titleNode.id || slug;
  out.slug = slug;
  out.url = BASE_URL + "/title/" + canon;
  var editions = [];
  try { editions = xcGetEditions(titleNode); } catch (e) { editions = []; }
  var comic = null;
  try { comic = xcPickBestComic(editions, titleNode); } catch (e) { comic = null; }
  var full = [];
  try { full = xcCachedChapters(canon, titleNode, editions); } catch (e) { full = []; }
  var uploaders = [];
  for (var ui = 0; ui < full.length; ui++) {
    if (full[ui].by && uploaders.indexOf(full[ui].by) === -1) uploaders.push(full[ui].by);
  }
  var dispTitle = xcUnescape(String(titleNode.title || (comic && comic.name) || canon));
  out.title = dispTitle;
  var coverSrc = { cover_local_url: titleNode.cover_local_url, cover_url: titleNode.cover_url };
  if ((!coverSrc.cover_local_url && !coverSrc.cover_url) && comic) coverSrc = { cover_local_url: "", cover_url: comic.urlCover || "" };
  out.img = xcImg(xcAbsUrl(xcCover(coverSrc)));
  out.desc = xcBuildDesc(titleNode, comic, uploaders);
  var alts = [];
  if (titleNode.native_title) alts.push(String(titleNode.native_title));
  if (titleNode.romanized_title) alts.push(String(titleNode.romanized_title));
  (titleNode.alt_titles || []).forEach(function (a) { if (a) alts.push(String(a)); });
  out.alternativeTitle = alts.join(", ");
  if (titleNode.year && titleNode.year > 0) out.year = String(titleNode.year);
  var origStatus = (comic && (comic.originalStatus || comic.uploadStatus)) || "";
  out.status = xcParseStatus(titleNode.status, origStatus);
  out.type = String(titleNode.type || (comic && comic.type) || "");
  out.country = String(titleNode.original_language || (comic && comic.originalLanguage) || "");
  var score = titleNode.vote_val || titleNode.vote_avg || (comic && comic.score_val) || 0;
  if (score > 0) out.rating = String(Number(score).toFixed(1));
  var seenA2 = {};
  (titleNode.authors || []).forEach(function (a) {
    if (!a || seenA2["a:" + a]) return;
    seenA2["a:" + a] = true;
    out.artists.push({ name: String(a), slug: String(a) });
  });
  (titleNode.artists || []).forEach(function (a) {
    if (!a || seenA2["a:" + a]) return;
    seenA2["a:" + a] = true;
    out.artists.push({ name: String(a), slug: String(a) });
  });
  var tagSet = {};
  function pushTag(v) {
    v = String(v || "").trim();
    if (v === "" || tagSet[v.toLowerCase()]) return;
    tagSet[v.toLowerCase()] = true;
    out.tags.push({ name: xcTitleCase(v), slug: v });
  }
  if (titleNode.type) pushTag(titleNode.type);
  else if (titleNode.type_id) pushTag(titleNode.type_id);
  if (comic && comic.type) pushTag(comic.type);
  (titleNode.demographic_ids || []).forEach(pushTag);
  if (comic && comic.demographics) (comic.demographics || []).forEach(pushTag);
  if (titleNode.content_rating_id) pushTag(titleNode.content_rating_id);
  if (comic && comic.contentRating) pushTag(comic.contentRating);
  (titleNode.genre_ids || []).forEach(pushTag);
  (titleNode.format_ids || []).forEach(pushTag);
  if (comic && comic.genres) (comic.genres || []).forEach(pushTag);
  var all = full.slice();
  out.totalChapters = all.length;
  if (all.length === 0) return out;
  var totalPages = Math.ceil(all.length / l);
  if (p > totalPages) p = totalPages;
  out.chapters = all.slice((p - 1) * l, (p - 1) * l + l);
  out.totalPages = totalPages;
  out.currentPage = p;
  return out;
}

function xcHumanizeSlug(s) {
  s = String(s || "").split(":")[0];
  s = s.replace(/^\/+|\/+$/g, "").split("/").pop() || "";
  var w = s.replace(/[_+]+/g, " ").replace(/-+/g, " ").replace(/\s+/g, " ").trim();
  if (w === "") return "";
  return w.split(" ").map(function (p) { return p.charAt(0).toUpperCase() + p.slice(1); }).join(" ");
}

function read(chId, slug) {
  var id = String(chId || "");
  slug = String(slug || "");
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
  if (id === "") {
    out.title = xcHumanizeSlug(slug) || slug || "Unknown";
    return out;
  }
  var data = null;
  try { data = xcPost(CHAPTER_PAGES_QUERY, { id: id }); } catch (e) { data = null; }
  var node = (data && data.data && data.data.get_chapterNode) || null;
  var imgs = (node && node.data && node.data.imageUrls) || [];
  for (var i = 0; i < imgs.length; i++) {
    var u = xcAbsUrl(imgs[i] || "");
    if (u === "") continue;
    out.read.push({ img: xcImg(u), readId: String(i + 1) });
  }
  // Title is mandatory: manga title first, chapter title second, slug fallback last.
  // On chapters-cache miss we do a bounded re-fetch (same helpers as info) so
  // cold reads still resolve ch + prev/next instead of returning empty.
  var mangaTitle = "";
  var chapterTitle = "";
  var chapters = [];
  if (slug !== "") {
    try {
      var tn0 = xcResolveTitleId(slug);
      if (tn0) mangaTitle = xcUnescape(String(tn0.title || tn0.romanized_title || tn0.native_title || ""));
      var ckey = "chapters:" + slug;
      var hit = null;
      try { hit = cache.get(ckey); } catch (e) { hit = null; }
      if (hit && typeof hit.length === "number" && hit.length > 0) {
        chapters = hit;
      } else if (tn0) {
        var canon = tn0.id || slug;
        try { hit = cache.get("chapters:" + canon); } catch (e) { hit = null; }
        if (hit && typeof hit.length === "number" && hit.length > 0) {
          chapters = hit;
        } else {
          var eds = [];
          try { eds = xcGetEditions(tn0); } catch (e) { eds = []; }
          var fetched = null;
          try { fetched = xcFetchChaptersForEditions(eds); } catch (e) { fetched = null; }
          if (fetched && fetched.chapters && fetched.chapters.length > 0) {
            chapters = xcStripInternal(fetched.chapters);
            try { cache.set("chapters:" + canon, chapters, 300); } catch (e) {}
            try { if (canon !== slug) cache.set(ckey, chapters, 300); } catch (e) {}
          }
        }
      }
      out.slug = slug;
    } catch (e) { chapters = []; }
  }
  for (var j = 0; j < chapters.length; j++) {
    if (chapters[j].chId === id) {
      out.ch = chapters[j].ch || "";
      if (chapters[j].title) chapterTitle = chapters[j].title;
      if (j > 0) {
        var nx = chapters[j - 1];
        out.next = { ch: nx.ch, title: nx.title, by: nx.by, createdAt: nx.createdAt, chId: nx.chId, url: nx.url };
      }
      if (j < chapters.length - 1) {
        var pv = chapters[j + 1];
        out.prev = { ch: pv.ch, title: pv.title, by: pv.by, createdAt: pv.createdAt, chId: pv.chId, url: pv.url };
      }
      break;
    }
  }
  if (out.ch === "" && chapterTitle !== "" && chapterTitle.match(/^\d+(\.\d+)?$/)) {
    out.ch = chapterTitle;
  }
  out.title = mangaTitle || chapterTitle || xcHumanizeSlug(slug) || ("Chapter " + id);
  return out;
}

function asArray(v) {
  if (v === undefined || v === null) return [];
  if (Object.prototype.toString.call(v) === "[object Array]") {
    var o = [];
    for (var i = 0; i < v.length; i++) o.push(String(v[i]));
    return o.filter(function (x) { return x !== ""; });
  }
  var s = String(v);
  if (s === "") return [];
  return [s];
}

function strParam(v) {
  if (v === undefined || v === null) return "";
  return String(v);
}

var XC_SORT_OPTIONS = [
  ["Rating Score", "field_score"],
  ["Latest Update", "field_update"],
  ["Recently Added", "field_create"],
  ["Name A-Z", "field_name_asc"],
  ["Name Z-A", "field_name_desc"],
  ["Most Follows", "field_follow"],
  ["Most Reviews", "field_review"],
  ["Most Comments", "field_comment"],
  ["Most Chapters", "field_chapter"]
];

var XC_ORIG_STATUS = [
  ["Releasing", "releasing"],
  ["Completed", "completed"],
  ["Hiatus", "hiatus"],
  ["Cancelled", "cancelled"],
  ["Upcoming", "upcoming"],
  ["Unknown", "unknown"]
];

var XC_FORMAT_OPTIONS = [
  ["1-Koma", "1_koma"],
  ["2-Koma", "2_koma"],
  ["3-Koma", "3_koma"],
  ["4-Koma", "4_koma"],
  ["Adaptation", "adaptation"],
  ["Anthology", "anthology"],
  ["Artbook", "artbook"],
  ["Award Winning", "award_winning"],
  ["Doujinshi", "doujinshi"],
  ["Fan Colored", "fan_colored"],
  ["Fanbook", "fanbook"],
  ["Fanwork", "fanwork"],
  ["Full Color", "full_color"],
  ["Guidebook", "guidebook"],
  ["Illustbook", "illustbook"],
  ["Illustration Book", "illustration_book"],
  ["Japanese Novel", "japanese_novel"],
  ["Light Novel", "light_novel"],
  ["Long Strip", "long_strip"],
  ["Longstrip", "longstrip"],
  ["Novels", "novels"],
  ["Official Colored", "official_colored"],
  ["Oneshot", "oneshot"],
  ["Original Doujinshi", "original_doujinshi"],
  ["Partially Colored", "partially_colored"],
  ["Partially Colored Webtoon", "partially_colored_webtoon"],
  ["Web Comic", "web_comic"],
  ["Web Novel", "web_novel"],
  ["Webtoon", "webtoon"]
];

var XC_LANGUAGES = [
  ["English", "en"],
  ["French", "fr"],
  ["Portuguese", "pt"],
  ["Korean", "ko"],
  ["Japanese", "ja"],
  ["Indonesian", "id"],
  ["Chinese", "zh"],
  ["Chinese (Traditional)", "zh_hk"],
  ["Afrikaans", "af"],
  ["Albanian", "sq"],
  ["Arabic", "ar"],
  ["Azerbaijani", "az"],
  ["Basque", "eu"],
  ["Belarusian", "be"],
  ["Bengali", "bn"],
  ["Bulgarian", "bg"],
  ["Burmese", "my"],
  ["Cambodian", "km"],
  ["Catalan", "ca"],
  ["Cebuano", "ceb"],
  ["Croatian", "hr"],
  ["Chuvash", "cv"],
  ["Czech", "cs"],
  ["Danish", "da"],
  ["Dutch", "nl"],
  ["Esperanto", "eo"],
  ["Estonian", "et"],
  ["Filipino", "fil"],
  ["Finnish", "fi"],
  ["Galician", "gl"],
  ["Georgian", "ka"],
  ["German", "de"],
  ["Greek", "el"],
  ["Gujarati", "gu"],
  ["Hebrew", "he"],
  ["Hindi", "hi"],
  ["Hungarian", "hu"],
  ["Icelandic", "is"],
  ["Irish", "ga"],
  ["Italian", "it"],
  ["Javanese", "jv"],
  ["Kazakh", "kk"],
  ["Latin", "la"],
  ["Latvian", "lv"],
  ["Lithuanian", "lt"],
  ["Malay", "ms"],
  ["Malayalam", "ml"],
  ["Marathi", "mr"],
  ["Moldavian", "mo"],
  ["Mongolian", "mn"],
  ["Nepali", "ne"],
  ["Norwegian", "no"],
  ["Persian", "fa"],
  ["Polish", "pl"],
  ["Portuguese (BR)", "pt_br"],
  ["Romanian", "ro"],
  ["Russian", "ru"],
  ["Serbian", "sr"],
  ["Serbo-Croatian", "sh"],
  ["Sinhalese", "si"],
  ["Slovak", "sk"],
  ["Slovenian", "sl"],
  ["Spanish", "es"],
  ["Spanish (LA)", "es_419"],
  ["Swati", "ss"],
  ["Swedish", "sv"],
  ["Tamil", "ta"],
  ["Telugu", "te"],
  ["Thai", "th"],
  ["Turkish", "tr"],
  ["Ukrainian", "uk"],
  ["Urdu", "ur"],
  ["Uzbek", "uz"],
  ["Vietnamese", "vi"],
  ["Zulu", "zu"],
  ["Other", "_t"]
];

function xcFilterValueSet() {
  var s = {};
  for (var i = 0; i < XC_FORMAT_OPTIONS.length; i++) s[XC_FORMAT_OPTIONS[i][1]] = true;
  return s;
}

function xcTryDynamicFilters() {
  var html = null;
  try { html = http.get(BASE_URL + "/search"); } catch (e) { html = null; }
  if (!html) return null;
  var $ = null;
  try { $ = load(html); } catch (e) { return null; }
  var groups = null;
  try { groups = $("details.group"); } catch (e) { return null; }
  if (!groups || groups.length() === 0) return null;
  var map = { genres: [], types: [], demographics: [], contentRatings: [] };
  var formatSet = xcFilterValueSet();
  var formats = [];
  groups.each(function (gi, g) {
    var summary = "";
    try { summary = g.find("summary").text().toLowerCase(); } catch (e) { summary = ""; }
    var cat = null;
    if (summary.indexOf("genre") !== -1) cat = "genres";
    else if (summary.indexOf("type") !== -1) cat = "types";
    else if (summary.indexOf("demographic") !== -1) cat = "demographics";
    else if (summary.indexOf("content rating") !== -1) cat = "contentRatings";
    else return;
    if (cat === "genres") {
      var seen = {};
      try {
        g.find("div").each(function (di, dv) {
          var v = "";
          try { v = dv.attr(":") || ""; } catch (e) { v = ""; }
          v = String(v).trim();
          if (v === "" || seen[v]) return;
          var nm = "";
          try { nm = dv.find("span").text().trim(); } catch (e) { nm = ""; }
          if (nm === "") return;
          if (!/^[a-z0-9][a-z0-9_]*$/.test(v)) return;
          seen[v] = true;
          if (formatSet[v]) formats.push({ name: nm, slug: v });
          else map.genres.push({ name: nm, slug: v });
        });
      } catch (e) {}
    } else {
      try {
        g.find("label[data-value]").each(function (li, lb) {
          var v = "";
          try { v = lb.attr("data-value") || ""; } catch (e) { v = ""; }
          v = String(v).trim();
          if (v === "") return;
          if (!/^[a-z0-9][a-z0-9_]*$/.test(v)) return;
          var nm = "";
          try { nm = lb.find("span").text().trim(); } catch (e) { nm = ""; }
          if (nm === "") return;
          if (cat === "types") map.types.push({ name: nm, slug: v });
          else if (cat === "demographics") map.demographics.push({ name: nm, slug: v });
          else map.contentRatings.push({ name: nm, slug: v });
        });
      } catch (e) {}
    }
  });
  var seenG = {};
  map.genres = map.genres.filter(function (x) { if (seenG[x.slug]) return false; seenG[x.slug] = true; return true; });
  if (map.genres.length === 0 && map.types.length === 0 && map.demographics.length === 0 && map.contentRatings.length === 0) return null;
  return { map: map, formats: formats };
}

function xcStaticFilterValues() {
  var vals = [];
  vals.push({ name: "Search", key: "s", placeholder: "Search by title...", type: "input" });
  vals.push({
    name: "Sort", key: "sort", type: "select",
    values: XC_SORT_OPTIONS.map(function (x) { return { name: x[0], slug: x[1] }; })
  });
  vals.push({ name: "Year (e.g. 2015 or 1901-2027)", key: "year", placeholder: "Year or range", type: "input" });
  vals.push({ name: "Min Chapters", key: "chapMin", placeholder: "Min chapter count", type: "input" });
  vals.push({ name: "Max Chapters", key: "chapMax", placeholder: "Max chapter count", type: "input" });
  vals.push({
    name: "Original Status", key: "origStatus", type: "multi-select-checkbox",
    values: XC_ORIG_STATUS.map(function (x) { return { name: x[0], slug: x[1] }; })
  });
  vals.push({
    name: "Original Language", key: "incOLangs", type: "multi-select-checkbox",
    values: XC_LANGUAGES.map(function (x) { return { name: x[0], slug: x[1] }; })
  });
  vals.push({ name: "────────────────", key: "", type: "separator" });
  vals.push({
    name: "Include Formats", key: "incFormats", type: "multi-select-checkbox",
    values: XC_FORMAT_OPTIONS.map(function (x) { return { name: x[0], slug: x[1] }; })
  });
  vals.push({
    name: "Exclude Formats", key: "excFormats", type: "multi-select-checkbox",
    values: XC_FORMAT_OPTIONS.map(function (x) { return { name: x[0], slug: x[1] }; })
  });
  vals.push({
    name: "Include Mode", key: "incGenresMode", type: "select",
    values: [{ name: "AND (all)", slug: "and" }, { name: "OR (any)", slug: "or" }]
  });
  vals.push({
    name: "Exclude Mode", key: "excGenresMode", type: "select",
    values: [{ name: "AND (all)", slug: "and" }, { name: "OR (any)", slug: "or" }]
  });
  return vals;
}

function filterValues() {
  var dyn = null;
  try { dyn = xcTryDynamicFilters(); } catch (e) { dyn = null; }
  if (!dyn) return xcStaticFilterValues();
  var vals = [];
  vals.push({ name: "Search", key: "s", placeholder: "Search by title...", type: "input" });
  vals.push({
    name: "Sort", key: "sort", type: "select",
    values: XC_SORT_OPTIONS.map(function (x) { return { name: x[0], slug: x[1] }; })
  });
  if (dyn.map.contentRatings.length > 0) {
    vals.push({ name: "Content Rating", key: "contentRating", type: "multi-select-checkbox", values: dyn.map.contentRatings });
  }
  if (dyn.map.types.length > 0) {
    vals.push({ name: "Types", key: "types", type: "multi-select-checkbox", values: dyn.map.types });
  }
  vals.push({ name: "────────────────", key: "", type: "separator" });
  if (dyn.map.demographics.length > 0) {
    vals.push({ name: "Demographics", key: "demographics", type: "multi-select-checkbox", values: dyn.map.demographics });
  }
  if (dyn.map.genres.length > 0) {
    vals.push({ name: "Include Genres", key: "incGenres", type: "multi-select-checkbox", values: dyn.map.genres });
    vals.push({ name: "Exclude Genres", key: "excGenres", type: "multi-select-checkbox", values: dyn.map.genres });
  }
  var fmt = (dyn.formats.length > 0) ? dyn.formats : XC_FORMAT_OPTIONS.map(function (x) { return { name: x[0], slug: x[1] }; });
  vals.push({ name: "Include Formats", key: "incFormats", type: "multi-select-checkbox", values: fmt });
  vals.push({ name: "Exclude Formats", key: "excFormats", type: "multi-select-checkbox", values: fmt });
  vals.push({
    name: "Include Mode", key: "incGenresMode", type: "select",
    values: [{ name: "AND (all)", slug: "and" }, { name: "OR (any)", slug: "or" }]
  });
  vals.push({
    name: "Exclude Mode", key: "excGenresMode", type: "select",
    values: [{ name: "AND (all)", slug: "and" }, { name: "OR (any)", slug: "or" }]
  });
  vals.push({ name: "────────────────", key: "", type: "separator" });
  vals.push({
    name: "Original Status", key: "origStatus", type: "multi-select-checkbox",
    values: XC_ORIG_STATUS.map(function (x) { return { name: x[0], slug: x[1] }; })
  });
  vals.push({
    name: "Original Language", key: "incOLangs", type: "multi-select-checkbox",
    values: XC_LANGUAGES.map(function (x) { return { name: x[0], slug: x[1] }; })
  });
  vals.push({ name: "Year (e.g. 2015 or 1901-2027)", key: "year", placeholder: "Year or range", type: "input" });
  vals.push({ name: "Min Chapters", key: "chapMin", placeholder: "Min chapter count", type: "input" });
  vals.push({ name: "Max Chapters", key: "chapMax", placeholder: "Max chapter count", type: "input" });
  return vals;
}

function filter(query, page, params) {
  params = params || {};
  var n = parseInt(page, 10);
  if (isNaN(n) || n < 1) n = 1;
  var q = (query || "").trim();
  if (q === "" && params.s !== undefined && params.s !== null) q = String(params.s).trim();
  var sort = strParam(params.sort);
  var validSort = false;
  for (var si = 0; si < XC_SORT_OPTIONS.length; si++) {
    if (XC_SORT_OPTIONS[si][1] === sort) { validSort = true; break; }
  }
  if (!validSort) sort = "field_score";
  var incG = asArray(params.incGenres).concat(asArray(params.incFormats));
  var excG = asArray(params.excGenres).concat(asArray(params.excFormats));
  var incMode = strParam(params.incGenresMode);
  if (incMode !== "and" && incMode !== "or") incMode = "";
  var excMode = strParam(params.excGenresMode);
  if (excMode !== "and" && excMode !== "or") excMode = "";
  var yearMin = null;
  var yearMax = null;
  var yv = strParam(params.year).trim();
  if (yv !== "") {
    if (yv.indexOf("-") !== -1) {
      var a = parseInt(yv.split("-")[0].trim(), 10);
      var b = parseInt(yv.split("-")[1].trim(), 10);
      if (!isNaN(a)) yearMin = a;
      if (!isNaN(b)) yearMax = b;
    } else {
      var y = parseInt(yv, 10);
      if (!isNaN(y)) { yearMin = y; yearMax = y; }
    }
  }
  var chapMin = parseInt(strParam(params.chapMin).trim(), 10);
  var chapMax = parseInt(strParam(params.chapMax).trim(), 10);
  var chapCount = null;
  var hasMin = !isNaN(chapMin);
  var hasMax = !isNaN(chapMax);
  if (hasMin && hasMax) chapCount = Math.max(1, chapMin) + "-" + Math.max(1, chapMax);
  else if (hasMin) chapCount = String(Math.max(1, chapMin));
  else if (hasMax) chapCount = "1-" + Math.max(1, chapMax);
  var extra = {
    sortby: sort,
    word: q,
    page: n,
    size: 24,
    init: (n - 1) * 24,
    incTypes: asArray(params.types),
    incDemographics: asArray(params.demographics),
    incContentRatings: asArray(params.contentRating),
    incOLangs: asArray(params.incOLangs),
    incTLangs: ["en"],
    incGenres: incG,
    excGenres: excG,
    origStatus: asArray(params.origStatus),
    releaseYearMin: yearMin,
    releaseYearMax: yearMax,
    chapCount: chapCount
  };
  if (incMode !== "") extra.incGenresMode = incMode;
  if (excMode !== "") extra.excGenresMode = excMode;
  return xcBrowse(q, n, sort, extra);
}

// Mirrors utils.FormatRelativeDate (Go).
function mbRelativeDate(dateStr) {
  if (dateStr === undefined || dateStr === null || dateStr === "") return "";
  var t;
  if (/^\d+$/.test(String(dateStr))) {
    var n = parseInt(String(dateStr), 10);
    t = String(dateStr).length === 13 ? n : n * 1000;
  } else {
    t = Date.parse(dateStr);
    if (isNaN(t)) return String(dateStr);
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
