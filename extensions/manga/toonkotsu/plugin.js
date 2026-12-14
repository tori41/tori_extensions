// Toonkotsu plugin for Tori API (goja host).
// Ported from keiyoushi/extensions-source en/toonkotsu (Toonkotsu.kt, Dto.kt,
// Filters.kt). Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache,
// utils, log. Cloudflare sessions are auto-injected by the host.
// Browse/detail/reader pages are Next.js RSC flight streams (RSC: 1 header +
// bare `_rsc` query param, mirroring upstream fetchRsc) decoded here with a
// balanced-brace object scan (noveldex pattern). Chapters/tags are plain JSON
// XHR endpoints. Reader images are /api/page/{chId}/data/{n}; tall pages come
// back as SVG slices upstream (Android stitches them in an interceptor) and
// are passed through proxy.image as-is.
// Defaults mirror upstream preferences: English covers preferred, spoiler
// tags hidden, rating=safe,suggestive unless a rating filter is chosen,
// chapter list = one entry per group.

function tkEscapeReg(s) {
  return String(s || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function tkStrParam(v) {
  if (v === undefined || v === null) return "";
  return String(v);
}

function tkAsArray(v) {
  if (v === undefined || v === null) return [];
  if (Array.isArray(v)) return v.map(String);
  return [String(v)];
}

// List-or-scalar tolerant accessor: live payloads sometimes encode list
// fields as a bare string or a lang-keyed object instead of an array.
function tkList(v) {
  if (v === undefined || v === null) return [];
  if (Array.isArray(v)) return v;
  if (typeof v === "string" || typeof v === "number") return [v];
  if (typeof v === "object") {
    var out = [];
    for (var k in v) out.push(v[k]);
    return out;
  }
  return [];
}

function tkEntryName(entry) {
  if (entry === null || entry === undefined) return "";
  if (typeof entry === "object") {
    return String(entry.name || entry.title || entry.en || "");
  }
  return String(entry);
}

function tkTrimSlash(s) {
  return String(s || "").replace(/^\/+|\/+$/g, "");
}

// ---------------------------------------------------------------------------
// RSC fetching / flight-object extraction (noveldex pattern)

function tkFetchRsc(url) {
  var sep = url.indexOf("?") >= 0 ? "&" : "?";
  var full = url + sep + "_rsc";
  var body = http.get(full, {
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      "Referer": BASE_URL + "/",
      "RSC": "1",
      "Accept": "*/*"
    }
  });
  return body || "";
}

// Returns the {..} or [..] substring starting at start, respecting string
// literals and backslash escapes.
function tkExtractBalanced(text, start) {
  if (start < 0 || start >= text.length) return "";
  var open = text[start], close = "";
  if (open === "{") close = "}";
  else if (open === "[") close = "]";
  else return "";
  var depth = 0, inString = false, escaped = false;
  for (var i = start; i < text.length; i++) {
    var ch = text[i];
    if (escaped) { escaped = false; continue; }
    if (ch === "\\") { escaped = true; continue; }
    if (ch === '"') { inString = !inString; continue; }
    if (inString) continue;
    if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) return text.substring(start, i + 1);
    }
  }
  return "";
}

// Scans every balanced JSON object in a flight stream and returns, per
// handler key, the first parsed object whose raw text contains all handler
// tokens and whose parsed shape passes handler.test. Handlers:
// [{key, tokens: [...], test: fn(obj) -> bool}]. Missing keys map to null.
function tkScanRsc(text, handlers) {
  var found = {};
  var remaining = handlers.length;
  var i = 0;
  while (i < text.length && remaining > 0) {
    var s = text.indexOf("{", i);
    if (s < 0) break;
    var raw = tkExtractBalanced(text, s);
    if (raw === "") { i = s + 1; continue; }
    var candidates = [];
    for (var h = 0; h < handlers.length; h++) {
      var hd = handlers[h];
      if (hd.key in found) continue;
      var ok = true;
      for (var t = 0; t < hd.tokens.length; t++) {
        if (raw.indexOf(hd.tokens[t]) < 0) { ok = false; break; }
      }
      if (ok) candidates.push(hd);
    }
    if (candidates.length > 0) {
      var obj = null;
      try { obj = JSON.parse(raw); } catch (e) { obj = null; }
      if (obj && typeof obj === "object" && !Array.isArray(obj)) {
        for (var c = 0; c < candidates.length; c++) {
          var hit = false;
          try { hit = candidates[c].test(obj); } catch (e) { hit = false; }
          if (hit) { found[candidates[c].key] = obj; remaining--; }
        }
      }
    }
    i = s + 1;
  }
  return found;
}

function tkBrowseHandler() {
  return {
    key: "browse",
    tokens: ['"filters"', '"result"'],
    test: function (o) { return "filters" in o && "result" in o; }
  };
}

function tkMangaPageHandler() {
  return {
    key: "mangaPage",
    tokens: ['"manga"', '"collections"', '"groups"'],
    test: function (o) { return "manga" in o && "collections" in o && "groups" in o; }
  };
}

// ---------------------------------------------------------------------------
// Manga card mapping (Dto.kt MangaDto)

function tkCoverFile(item, editionsOverride) {
  var editions = null;
  if (editionsOverride && typeof editionsOverride === "object") editions = editionsOverride;
  else if (editionsOverride === null && item.editions && typeof item.editions === "object") editions = item.editions;
  var english = null, original = null;
  if (editions) {
    if (editions.e !== null && editions.e !== undefined && String(editions.e) !== "") english = "ed-e-" + editions.e + ".webp";
    if (editions.o !== null && editions.o !== undefined && String(editions.o) !== "") original = "ed-o-" + editions.o + ".webp";
  }
  // English covers preferred (upstream default), else original, else cover.
  return english || original || (item.cover ? String(item.cover) : "");
}

function tkCoverUrl(id, file) {
  if (!file) return "";
  var f = String(file).trim();
  if (f === "") return "";
  if (/^https?:\/\//i.test(f)) return f;
  return BASE_URL + "/api/cover/" + id + "/" + f.replace(/^\/+/, "");
}

function tkCardGenres(item) {
  var out = [];
  var seen = {};
  function push(name) {
    name = String(name || "").trim();
    if (name === "") return;
    var k = name.toLowerCase();
    if (seen[k]) return;
    seen[k] = true;
    out.push(name);
  }
  var demo = item.demographic ? String(item.demographic).trim() : "";
  if (demo !== "") push(demo.charAt(0).toUpperCase() + demo.slice(1));
  tkList(item.tagNames).forEach(function (t) { push(tkEntryName(t)); });
  return out;
}

function tkMapListItem(item) {
  var id = String(item.id || "");
  return {
    title: item.title || "",
    img: proxy.image(tkCoverUrl(id, tkCoverFile(item, null)), BASE_URL + "/"),
    slug: id,
    source: SOURCE_ID,
    url: BASE_URL + "/manga/" + id
  };
}

function tkParseStatus(s) {
  switch (String(s || "").toLowerCase().trim()) {
    case "ongoing": return "Ongoing";
    case "completed": return "Completed";
    case "hiatus": return "Hiatus";
    case "cancelled": return "Cancelled";
    default: return "Unknown";
  }
}

// The live card carries originalLanguage (ja/ko/zh/en); map it to the host
// type/country fields when present.
function tkOriginFields(item) {
  var o = String(item.originalLanguage || item.origin || item.type || "").toLowerCase().trim();
  if (o === "ja") return { type: "Manga", country: "Japan" };
  if (o === "ko") return { type: "Manhwa", country: "South Korea" };
  if (o === "zh") return { type: "Manhua", country: "China" };
  if (o === "en") return { type: "Comics", country: "" };
  return { type: "", country: "" };
}

// ---------------------------------------------------------------------------
// Browse (latest / search / filter share one endpoint)

function tkAddPart(parts, key, value) {
  if (value === undefined || value === null || String(value) === "") return;
  parts.push(utils.encode(key) + "=" + utils.encode(String(value)));
}

function tkAddCsv(parts, key, values) {
  var clean = [];
  (values || []).forEach(function (v) {
    v = String(v).trim();
    if (v !== "" && v !== "0") clean.push(v);
  });
  if (clean.length > 0) parts.push(utils.encode(key) + "=" + utils.encode(clean.join(",")));
}

function tkFetchBrowseOnce(parts, page) {
  var q = parts.slice();
  if (page > 1) q.push("page=" + (page - 1)); // site pages count from 0
  var url = BASE_URL + "/browse" + (q.length > 0 ? "?" + q.join("&") : "");
  var text = tkFetchRsc(url);
  if (text.trim() === "") return null;
  var found = tkScanRsc(text, [tkBrowseHandler()]);
  var browse = found.browse;
  if (!browse || !browse.result) return null;
  var items = browse.result.items || [];
  var out = [];
  for (var i = 0; i < items.length; i++) {
    var item = items[i] || {};
    if (!item.id || !item.title) continue;
    out.push(tkMapListItem(item));
  }
  return out;
}

function tkBrowse(page, parts) {
  var n = parseInt(page, 10);
  if (isNaN(n) || n < 1) n = 1;
  var out = tkFetchBrowseOnce(parts, n);
  if (out === null) {
    // A slow catalogue query comes back empty upstream and is ready on a
    // later request; retry once (no sleep primitive in the plugin sandbox).
    try { log.info("toonkotsu browse empty, retrying"); } catch (e) {}
    out = tkFetchBrowseOnce(parts, n);
  }
  return out || [];
}

function tkRatingDefault(parts, params) {
  var ratings = tkAsArray(params ? params.rating : null);
  var clean = ratings.filter(function (r) { return String(r).trim() !== ""; });
  if (clean.length === 0) parts.push("rating=" + utils.encode("safe,suggestive"));
}

function latest(page) {
  var parts = [];
  parts.push("sort=updated");
  tkRatingDefault(parts, null);
  return tkBrowse(page, parts);
}

function search(query, page) {
  var parts = [];
  var q = String(query || "").trim();
  if (q !== "") tkAddPart(parts, "q", q);
  tkRatingDefault(parts, null);
  return tkBrowse(page, parts);
}

// ---------------------------------------------------------------------------
// Slug handling

function tkSlugId(slug) {
  var s = String(slug || "").trim();
  if (s.indexOf(BASE_URL) === 0) s = s.substring(BASE_URL.length);
  s = s.replace(/^\/+/, "");
  var parts = s.split("/");
  if (parts[0] === "manga" && parts.length > 1) return parts[1];
  if (parts[0] === "read" && parts.length > 1) return String(parts[1]).split("~")[0];
  return s;
}

// Legacy "/title/<old id>" slugs redirect to "/manga/<new id>" (upstream
// resolveOldId via HEAD). Follow the redirect target manually.
function tkResolveSlugId(slug) {
  var s = String(slug || "").trim();
  if (s.indexOf(BASE_URL) === 0) s = s.substring(BASE_URL.length);
  var t = s.replace(/^\/+/, "");
  var parts = t.split("/");
  if (parts[0] === "title" && parts.length > 1 && parts[1] !== "") {
    var oldId = parts[1];
    try {
      var res = http.fetch(BASE_URL + "/title/" + utils.encode(oldId), {
        redirect: "manual",
        headers: { "Referer": BASE_URL + "/" }
      });
      var loc = res && res.headers ? String(res.headers["location"] || "") : "";
      var m = loc.match(/\/manga\/([^/?#]+)/);
      if (m) return decodeURIComponent(m[1]);
    } catch (e) { /* fall through to the raw segment */ }
    return oldId;
  }
  return tkSlugId(s);
}

// ---------------------------------------------------------------------------
// Chapters (plain JSON: GET /api/chapters/{id})

function tkSplitChapterTitle(numberStr, rawTitle, volStr, numbersReset) {
  var n = String(numberStr || "").trim();
  var t = String(rawTitle || "").trim();
  if (n !== "") {
    var re = new RegExp("^(?:chapter|ch|episode|ep)\\.?\\s*" + tkEscapeReg(n) + "\\b\\s*[-–—:.]*\\s*", "i");
    t = t.replace(re, "").trim().replace(/^[-–—:. ]+/, "").trim();
    if (t === n) t = "";
  }
  if (n === "" && t === "") t = "Oneshot";
  // When numbering restarts per volume, keep the volume on the title so
  // same-number chapters from different volumes stay distinguishable.
  if (numbersReset === true && volStr !== "" && n !== "") {
    t = t !== "" ? "Vol. " + volStr + " " + t : "Vol. " + volStr;
  }
  return [n, t];
}

function tkMapChapter(item, numbersReset) {
  var id = String(item.id || "").trim();
  if (id === "") return null;
  var numberStr = (item.number === null || item.number === undefined) ? "" : String(item.number);
  var volStr = "";
  if (item.volume !== null && item.volume !== undefined && item.volume !== "") {
    volStr = (typeof item.volume === "object")
      ? String(item.volume.content === undefined || item.volume.content === null ? "" : item.volume.content)
      : String(item.volume);
  }
  var split = tkSplitChapterTitle(numberStr, typeof item.title === "string" ? item.title : "", volStr, numbersReset);
  var by = tkList(item.groups).map(function (g) { return tkEntryName(g).trim(); }).filter(function (g) { return g !== ""; }).join(", ");
  return {
    ch: split[0],
    title: split[1],
    by: by,
    createdAt: tkRelativeDate(typeof item.date === "string" ? item.date : ""),
    chId: id,
    url: BASE_URL + "/read/" + id
  };
}

function tkFetchChaptersRaw(id) {
  var body = http.get(BASE_URL + "/api/chapters/" + utils.encode(id), {
    headers: { "Referer": BASE_URL + "/manga/" + id }
  });
  if (!body) return null;
  var data = null;
  try { data = JSON.parse(body); } catch (e) { return null; }
  if (!data || !Array.isArray(data.chapters)) return null;
  var out = [];
  for (var i = 0; i < data.chapters.length; i++) {
    var mapped = tkMapChapter(data.chapters[i] || {}, data.numbersReset === true);
    if (mapped) out.push(mapped);
  }
  // Upstream reverses the API order; sorting numerically would break
  // volume-reset numbering, so keep reversed API order (host wants desc).
  out.reverse();
  return out;
}

function tkChaptersFull(id) {
  id = String(id || "").trim();
  if (id === "") return [];
  var key = "chapters:" + id;
  try {
    var cached = cache.get(key);
    if (cached && Array.isArray(cached)) return cached;
  } catch (e) {}
  var out = tkFetchChaptersRaw(id);
  if (!out) return [];
  if (out.length > 0) {
    try { cache.set(key, out, 300); } catch (e) {}
  }
  return out;
}

// Fallback page count from the chapters API (`pages` memo upstream) when the
// reader RSC payload cannot be scanned.
function tkChapterPages(id, chId) {
  var body = http.get(BASE_URL + "/api/chapters/" + utils.encode(id), {
    headers: { "Referer": BASE_URL + "/manga/" + id }
  });
  if (!body) return 0;
  var data = null;
  try { data = JSON.parse(body); } catch (e) { return 0; }
  var items = (data && data.chapters) || [];
  for (var i = 0; i < items.length; i++) {
    if (String(items[i].id || "") === String(chId)) {
      var p = parseInt(items[i].pages, 10);
      return isNaN(p) ? 0 : p;
    }
  }
  return 0;
}

function chaptersList(slug) {
  var id = tkSlugId(slug);
  if (id === "") return [];
  return tkChaptersFull(id);
}

// ---------------------------------------------------------------------------
// Info (series page RSC: card + synopsis + tags + LD+JSON + covers + trackers)

// Tracker buttons: a node with a label whose children[3] is the link element.
function tkFindLinks(el, out) {
  if (Array.isArray(el)) {
    for (var i = 0; i < el.length; i++) tkFindLinks(el[i], out);
    return;
  }
  if (!el || typeof el !== "object") return;
  var href = null;
  if (Array.isArray(el.children) && el.children.length > 3) {
    var kid = el.children[3];
    if (kid && typeof kid === "object" && typeof kid.href === "string") href = kid.href;
  }
  if (typeof el.label === "string" && href) {
    out.push({ name: el.label, url: href });
    return;
  }
  for (var k in el) tkFindLinks(el[k], out);
}

function tkFetchMangaPageParts(id) {
  var text = tkFetchRsc(BASE_URL + "/manga/" + utils.encode(id));
  if (text.trim() === "") return null;
  var handlers = [
    tkMangaPageHandler(),
    {
      key: "description",
      tokens: ['"text"'],
      test: function (o) {
        var keys = Object.keys(o);
        return keys.length === 1 && keys[0] === "text" && typeof o.text === "string";
      }
    },
    {
      key: "tagList",
      tokens: ['"tags"', '"spoiler"'],
      test: function (o) {
        return Array.isArray(o.tags) && o.tags.length > 0 &&
          o.tags[0] && typeof o.tags[0] === "object" && ("spoiler" in o.tags[0]);
      }
    },
    {
      key: "ldJson",
      tokens: ['"dangerouslySetInnerHTML"', '"application/ld+json"'],
      test: function (o) {
        return o.type === "application/ld+json" && o.dangerouslySetInnerHTML &&
          typeof o.dangerouslySetInnerHTML.__html === "string";
      }
    },
    {
      key: "trackers",
      tokens: ['"data-links"'],
      test: function (o) { return o["data-links"] === "trackers"; }
    },
    {
      key: "cover",
      tokens: ['"mangaId"', '"editions"'],
      test: function (o) {
        return String(o.mangaId || "") === String(id) && o.editions && typeof o.editions === "object";
      }
    }
  ];
  var found = tkScanRsc(text, handlers);
  found.__text = text; // internal: fallback source for flight-referenced fields
  return found;
}

// The card copy used as mangaPage props references some array fields by
// flight path ("$a2:props:...:manga:authors") instead of inlining them; the
// defining copy elsewhere in the same stream inlines them. Find the inline
// `"field":[...]` (or string) occurrence whose nearest preceding `"id"` is
// this manga's, so related-title cards are not picked up by mistake.
function tkInlineListField(text, id, field) {
  if (!text || !id) return null;
  var needle = '"' + field + '":';
  var idNeedle = '"id":"' + id + '"';
  var idx = 0;
  while (idx < text.length) {
    var pos = text.indexOf(needle, idx);
    if (pos < 0) return null;
    idx = pos + 1;
    var valStart = pos + needle.length;
    while (valStart < text.length && (text[valStart] === " " || text[valStart] === "\t")) valStart++;
    var value = null;
    if (text[valStart] === "[") {
      var raw = tkExtractBalanced(text, valStart);
      if (raw === "") continue;
      try { value = JSON.parse(raw); } catch (e) { continue; }
      if (!Array.isArray(value)) continue;
    } else if (text[valStart] === '"') {
      var end = valStart + 1;
      while (end < text.length) {
        if (text[end] === "\\") { end += 2; continue; }
        if (text[end] === '"') break;
        end++;
      }
      if (end >= text.length) continue;
      try { value = JSON.parse(text.substring(valStart, end + 1)); } catch (e) { continue; }
      if (typeof value !== "string" || value.charAt(0) === "$") continue;
      value = [value];
    } else {
      continue;
    }
    var idPos = text.lastIndexOf(idNeedle, pos);
    if (idPos < 0 || pos - idPos > 6000) continue;
    var nextId = text.indexOf('"id":"', idPos + 1);
    if (nextId >= 0 && nextId < pos) continue; // belongs to a later card
    return value;
  }
  return null;
}

function tkIsFlightRef(v) {
  return typeof v === "string" && v.charAt(0) === "$";
}

function info(slug, page, limit) {
  var id = tkResolveSlugId(slug);
  var p = parseInt(page, 10);
  if (!(p >= 1)) p = 1;
  var l = parseInt(limit, 10);
  if (!(l >= 1)) l = 100;
  if (l > 500) l = 500;
  var out = {
    title: "", img: "", desc: "", slug: id, source: SOURCE_ID,
    alternativeTitle: "", year: "", status: "", type: "",
    url: BASE_URL + "/manga/" + id, rating: "", artists: [], country: "",
    tags: [], chapters: [], totalChapters: 0, totalPages: 1, currentPage: 1
  };
  if (id === "") return out;
  var parts = tkFetchMangaPageParts(id);
  if (!parts || !parts.mangaPage || !parts.mangaPage.manga) {
    try { log.error("toonkotsu info: manga page payload not found for " + id); } catch (e) {}
    return out;
  }
  var card = parts.mangaPage.manga;
  var coverEditions = parts.cover ? parts.cover.editions : null;
  out.title = card.title || "";
  out.img = proxy.image(tkCoverUrl(id, tkCoverFile(card, coverEditions)), BASE_URL + "/");
  out.status = tkParseStatus(card.status);
  out.year = (card.year === null || card.year === undefined || card.year === "") ? "" : String(card.year);
  out.rating = (card.rating === null || card.rating === undefined || card.rating === "") ? "" : String(card.rating);
  var origin = tkOriginFields(card);
  out.type = origin.type;
  out.country = origin.country;

  var altTitles = [];
  [card.altTitle, card.native].forEach(function (a) {
    a = String(a || "").trim();
    if (a !== "") altTitles.push(a);
  });
  if (parts.ldJson) {
    try {
      var ld = JSON.parse(parts.ldJson.dangerouslySetInnerHTML.__html);
      tkList(ld.alternateName).forEach(function (a) {
        a = String(a || "").trim();
        if (a !== "" && altTitles.indexOf(a) < 0) altTitles.push(a);
      });
    } catch (e) { /* alt names are best-effort */ }
  }
  out.alternativeTitle = altTitles.join(", ");

  var desc = parts.description ? String(parts.description.text || "") : "";
  if (parts.trackers) {
    var links = [];
    tkFindLinks(parts.trackers, links);
    if (links.length > 0) {
      if (desc !== "") desc += "\n\n";
      desc += "Links:\n" + links.map(function (x) { return "- " + x.name + ": " + x.url; }).join("\n");
    }
  }
  out.desc = desc;

  var seenArtists = {};
  function addArtist(entry) {
    var name = tkEntryName(entry).trim();
    if (name === "" || tkIsFlightRef(name) || seenArtists[name.toLowerCase()]) return;
    seenArtists[name.toLowerCase()] = true;
    out.artists.push({ name: name, slug: name });
  }
  var authorEntries = tkList(card.authors);
  if (authorEntries.length === 0 || authorEntries.some(tkIsFlightRef)) {
    var inlineAuthors = parts.__text ? tkInlineListField(parts.__text, id, "authors") : null;
    if (inlineAuthors) authorEntries = inlineAuthors;
  }
  var artistEntries = tkList(card.artists);
  if (artistEntries.length === 0 || artistEntries.some(tkIsFlightRef)) {
    var inlineArtists = parts.__text ? tkInlineListField(parts.__text, id, "artists") : null;
    if (inlineArtists) artistEntries = inlineArtists;
  }
  authorEntries.forEach(addArtist);
  artistEntries.forEach(addArtist);

  var seenTags = {};
  function addTag(entry) {
    var name = tkEntryName(entry).trim();
    if (name === "" || seenTags[name.toLowerCase()]) return;
    seenTags[name.toLowerCase()] = true;
    out.tags.push({ name: name, slug: name });
  }
  tkCardGenres(card).forEach(addTag);
  if (parts.tagList) {
    // Spoiler tags hidden by default (upstream preference default).
    (parts.tagList.tags || []).forEach(function (t) {
      if (t && !t.spoiler) addTag(t.name);
    });
  }

  var all = tkChaptersFull(id);
  out.totalChapters = all.length;
  if (all.length === 0) return out;
  var totalPages = Math.ceil(all.length / l);
  if (p > totalPages) p = totalPages;
  out.chapters = all.slice((p - 1) * l, (p - 1) * l + l);
  out.totalPages = totalPages;
  out.currentPage = p;
  return out;
}

// ---------------------------------------------------------------------------
// Read

function tkMangaTitle(id) {
  if (!id) return "";
  var key = "title:" + id;
  try {
    var cached = cache.get(key);
    if (typeof cached === "string" && cached !== "") return cached;
  } catch (e) {}
  var text = tkFetchRsc(BASE_URL + "/manga/" + utils.encode(id));
  if (text.trim() === "") return "";
  var found = tkScanRsc(text, [tkMangaPageHandler()]);
  var title = found.mangaPage && found.mangaPage.manga ? String(found.mangaPage.manga.title || "").trim() : "";
  if (title !== "") {
    try { cache.set(key, title, 3600); } catch (e) {}
  }
  return title;
}

function tkReaderPageCount(chId) {
  var text = tkFetchRsc(BASE_URL + "/read/" + utils.encode(chId));
  if (text.trim() === "") return 0;
  var found = tkScanRsc(text, [{
    key: "reader",
    tokens: ['"pages"', '"id"'],
    test: function (o) { return String(o.id || "") === String(chId) && "pages" in o; }
  }]);
  if (found.reader) {
    var p = parseInt(found.reader.pages, 10);
    return isNaN(p) ? 0 : p;
  }
  return 0;
}

function tkChapterKey(entry) {
  return (entry.ch || "") + "|" + (entry.title || "");
}

// Nearest entry in direction step (-1 = newer/next, +1 = older/prev) with a
// different chapter key, preferring the same scanlation group.
function tkFindNeighbor(chapters, j, step) {
  var cur = chapters[j];
  var k;
  if (cur.by && cur.by.trim() !== "") {
    for (k = j + step; k >= 0 && k < chapters.length; k += step) {
      if (tkChapterKey(chapters[k]) !== tkChapterKey(cur) &&
          String(chapters[k].by || "").trim().toLowerCase() === cur.by.trim().toLowerCase()) return chapters[k];
    }
  }
  for (k = j + step; k >= 0 && k < chapters.length; k += step) {
    if (tkChapterKey(chapters[k]) !== tkChapterKey(cur)) return chapters[k];
  }
  return null;
}

function tkHumanizeSlug(s) {
  var t = String(s || "").replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
  if (t === "") return "";
  return t.split(" ").map(function (w) {
    return w.length > 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w;
  }).join(" ");
}

function read(chId, slug) {
  var chapterId = String(chId || "").trim();
  var mangaId = tkSlugId(slug);
  var out = {
    source: SOURCE_ID,
    url: BASE_URL + "/read/" + chapterId,
    ch: "",
    slug: mangaId,
    title: "",
    prev: null,
    next: null,
    read: []
  };
  var chapters = mangaId !== "" ? tkChaptersFull(mangaId) : [];
  var idx = -1;
  for (var j = 0; j < chapters.length; j++) {
    if (chapters[j].chId === chapterId) { idx = j; break; }
  }
  if (idx >= 0) {
    out.ch = chapters[idx].ch || "";
    out.prev = tkFindNeighbor(chapters, idx, 1);
    out.next = tkFindNeighbor(chapters, idx, -1);
  }

  // Title is mandatory: series title first, then chapter title, then a
  // humanized slug / chapter label as last resort.
  out.title = tkMangaTitle(mangaId);
  if (out.title === "" && idx >= 0) out.title = chapters[idx].title || "";
  if (out.title === "") out.title = tkHumanizeSlug(mangaId);
  if (out.title === "" && out.ch !== "") out.title = "Chapter " + out.ch;
  if (out.title === "" && chapterId !== "") out.title = "Chapter " + chapterId;
  if (out.title === "") out.title = "Unknown";

  if (chapterId === "") return out;

  var pages = tkReaderPageCount(chapterId);
  if (pages <= 0 && mangaId !== "") pages = tkChapterPages(mangaId, chapterId);
  for (var i = 0; i < pages; i++) {
    out.read.push({
      img: proxy.image(BASE_URL + "/api/page/" + chapterId + "/data/" + i, BASE_URL + "/"),
      readId: String(i + 1)
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Filters (Filters.kt)

function tkTagGroupName(raw) {
  var g = String(raw || "").toLowerCase();
  if (g.indexOf("genre") >= 0) return "Genres";
  if (g.indexOf("format") >= 0) return "Format";
  if (g.indexOf("theme") >= 0) return "Themes";
  if (g.indexOf("content") >= 0) return "Content tags";
  var fallback = String(raw || "").trim();
  return fallback !== "" ? fallback : "Tags";
}

// Live tag buckets from GET /api/tags: [{group, entries:[{name,slug}]}],
// cached a day; [] on any failure so filterValues degrades to core filters.
function tkTagBuckets() {
  try {
    var cached = cache.get("tagbuckets");
    if (cached && Array.isArray(cached)) return cached;
  } catch (e) {}
  var data = null;
  try { data = http.getJson(BASE_URL + "/api/tags", { headers: { "Referer": BASE_URL + "/" } }); } catch (e) { data = null; }
  if (!data || !Array.isArray(data.tags)) {
    var body = http.get(BASE_URL + "/api/tags", { headers: { "Referer": BASE_URL + "/" } });
    if (body) {
      try { data = JSON.parse(body); } catch (e) { data = null; }
    }
  }
  if (!data || !Array.isArray(data.tags)) return [];
  var buckets = [];
  data.tags.forEach(function (t) {
    if (!t || !t.id || !t.name) return;
    var groupName = tkTagGroupName(t.group);
    var bucket = null;
    for (var i = 0; i < buckets.length; i++) {
      if (buckets[i].group === groupName) { bucket = buckets[i]; break; }
    }
    if (!bucket) {
      bucket = { group: groupName, entries: [] };
      buckets.push(bucket);
    }
    bucket.entries.push({ name: String(t.name), slug: String(t.id) });
  });
  if (buckets.length > 0) {
    try { cache.set("tagbuckets", buckets, 86400); } catch (e) {}
  }
  return buckets;
}

var TK_FILTER_CORE = [
  {
    "name": "Search",
    "key": "s",
    "placeholder": "Search by title...",
    "type": "input"
  },
  {
    "name": "Sort",
    "key": "sort",
    "placeholder": "Select sort order",
    "type": "select",
    "values": [
      {"name": "Best Match", "slug": "0"},
      {"name": "Most Read", "slug": "follows:desc"},
      {"name": "Least Read", "slug": "follows:asc"},
      {"name": "Top Rated", "slug": "rating:desc"},
      {"name": "Lowest Rated", "slug": "rating:asc"},
      {"name": "Latest Chapter", "slug": "updated:desc"},
      {"name": "Oldest Chapter Update", "slug": "updated:asc"},
      {"name": "Recently Added", "slug": "added:desc"},
      {"name": "Oldest Added", "slug": "added:asc"},
      {"name": "A-Z", "slug": "title:asc"},
      {"name": "Z-A", "slug": "title:desc"},
      {"name": "Newest Year", "slug": "year:desc"},
      {"name": "Oldest Year", "slug": "year:asc"}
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
    "name": "Demographic",
    "key": "demographic",
    "type": "multi-select-checkbox",
    "values": [
      {"name": "Shounen", "slug": "shounen"},
      {"name": "Shoujo", "slug": "shoujo"},
      {"name": "Seinen", "slug": "seinen"},
      {"name": "Josei", "slug": "josei"},
      {"name": "None", "slug": "none"}
    ]
  },
  {
    "name": "Type",
    "key": "origin",
    "type": "multi-select-checkbox",
    "values": [
      {"name": "Manga", "slug": "ja"},
      {"name": "Manhwa", "slug": "ko"},
      {"name": "Manhua", "slug": "zh"},
      {"name": "Comics", "slug": "en"}
    ]
  },
  {
    "name": "Content Rating",
    "key": "rating",
    "type": "multi-select-checkbox",
    "values": [
      {"name": "Safe", "slug": "safe"},
      {"name": "Suggestive", "slug": "suggestive"},
      {"name": "Erotica", "slug": "erotica"},
      {"name": "Pornographic", "slug": "pornographic"}
    ]
  },
  {
    "name": "Included Tags Match",
    "key": "mode",
    "placeholder": "Select mode",
    "type": "select",
    "values": [
      {"name": "All", "slug": "0"},
      {"name": "Any", "slug": "any"}
    ]
  },
  {
    "name": "Year From",
    "key": "from",
    "placeholder": "e.g. 2020",
    "type": "input"
  },
  {
    "name": "Year To",
    "key": "to",
    "placeholder": "e.g. 2024",
    "type": "input"
  },
  {
    "name": "Chapters",
    "key": "ch",
    "placeholder": "Select chapter count",
    "type": "select",
    "values": [
      {"name": "Any", "slug": "0"},
      {"name": "Up to 30", "slug": "-30"},
      {"name": "30 to 100", "slug": "30-100"},
      {"name": "100 to 200", "slug": "100-200"},
      {"name": "200 or more", "slug": "200-"}
    ]
  }
];

function filterValues() {
  var out = TK_FILTER_CORE.slice();
  var buckets = tkTagBuckets();
  if (buckets.length > 0) {
    out.push({
      "name": "─────────────────────",
      "key": "",
      "type": "separator"
    });
    buckets.forEach(function (b) {
      out.push({
        "name": "Included - " + b.group,
        "key": "tags",
        "type": "multi-select-checkbox",
        "values": b.entries
      });
    });
    buckets.forEach(function (b) {
      out.push({
        "name": "Excluded - " + b.group,
        "key": "without",
        "type": "multi-select-checkbox",
        "values": b.entries
      });
    });
  }
  return out;
}

function filter(query, page, params) {
  params = params || {};
  var parts = [];
  var s = String(query || "").trim();
  if (s === "") s = tkStrParam(params.s).trim();
  if (s !== "") tkAddPart(parts, "q", s);

  var sort = tkStrParam(params.sort).trim();
  if (sort !== "" && sort !== "0") {
    var sp = sort.split(":");
    var sortName = sp[0];
    var dir = sp.length > 1 ? sp[1] : "desc";
    // Best match descending is the site default and is omitted upstream.
    if (!(sortName === "relevance" && dir !== "asc")) tkAddPart(parts, "sort", sortName);
    if (dir === "asc") tkAddPart(parts, "dir", "asc");
  }

  tkAddCsv(parts, "status", tkAsArray(params.status));
  tkAddCsv(parts, "demographic", tkAsArray(params.demographic));
  tkAddCsv(parts, "origin", tkAsArray(params.origin));
  tkAddCsv(parts, "rating", tkAsArray(params.rating));
  tkRatingDefault(parts, params);
  tkAddCsv(parts, "tags", tkAsArray(params.tags));
  tkAddCsv(parts, "without", tkAsArray(params.without));
  if (tkStrParam(params.mode).trim() === "any") tkAddPart(parts, "mode", "any");

  var from = tkStrParam(params.from).trim();
  if (/^\d+$/.test(from)) tkAddPart(parts, "from", from);
  var to = tkStrParam(params.to).trim();
  if (/^\d+$/.test(to)) tkAddPart(parts, "to", to);

  var ch = tkStrParam(params.ch).trim();
  if (ch !== "" && ch !== "0") tkAddPart(parts, "ch", ch);

  return tkBrowse(page, parts);
}

// ---------------------------------------------------------------------------
// Mirrors utils.FormatRelativeDate (Go), as in mangaball/mangadotnet.
function tkRelativeDate(dateStr) {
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
