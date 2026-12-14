// AllManga plugin for Tori API (goja host), ported from the Keiyoushi
// AllManga source (src/en/allanime). GraphQL endpoint api.mkissa.net.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// NOTE on read(): chapterPages is gated by the site's "aaReq" crypto
// extension. read() replicates the web app's flow (bootstrap ->
// x-aa-boot HMAC -> aaReq token, lane "k9", AES-GCM "tobeparsed"
// decrypt) using the host crypto bridge; the constants below are the
// site's current build (194) and rotate with site builds. Plain-edges
// and legacy-key decrypt paths remain as fallbacks.

var GQL_URL = "https://api.mkissa.net/api";
var IMG_BASE = "https://wp.youtube-anime.com/aln.youtube-anime.com/";
var FALLBACK_DOMAIN = "https://ytimgf.youtube-anime.com/";
var AES_KEY = "Xot36i3lK3:v1";
var URL_RE = /^https?:\/\//;

function amHeaders(extra) {
  var h = {
    "Content-Type": "application/json",
    "Referer": BASE_URL + "/",
    "Origin": BASE_URL
  };
  if (extra) {
    for (var k in extra) h[k] = extra[k];
  }
  return { headers: h };
}

function amPost(payload, extraHeaders) {
  var body;
  try {
    body = http.post(GQL_URL, JSON.stringify(payload), amHeaders(extraHeaders));
  } catch (e) {
    return null;
  }
  if (!body) return null;
  var data = null;
  try {
    data = JSON.parse(body);
  } catch (e) {
    return null;
  }
  if (data && data.errors && data.errors.length > 0) {
    try { log.error("allmanga graphql: " + data.errors[0].message); } catch (e) {}
  }
  return data;
}

function amPage(page) {
  var n = parseInt(page, 10);
  if (isNaN(n) || n < 1) n = 1;
  return n;
}

// Slugs in this source are manga IDs. Accept legacy forms too:
// "/read/<id>/<slug>/chapter-<n>-sub", "/manga/<id>/<slug>", full URLs.
function amMangaId(slug) {
  var s = String(slug || "").trim();
  if (s === "") return "";
  if (/^https?:\/\//.test(s)) {
    try { s = new URL(s).pathname; } catch (e) { /* keep raw */ }
  }
  if (s.charAt(0) === "/") {
    var parts = s.split("/").filter(function (p) { return p.length > 0; });
    // ["read", id, ...] or ["manga", id, ...]
    if (parts.length >= 2 && (parts[0] === "read" || parts[0] === "manga")) return parts[1];
    return parts[0] || "";
  }
  return s.split("/")[0];
}

function amImg(thumb) {
  var img = String(thumb || "").trim();
  if (img === "") return "";
  if (URL_RE.test(img)) return proxy.image(img, BASE_URL + "/");
  var full = IMG_BASE + img.replace(/^\/+/, "");
  if (full.indexOf("?") === -1) full += "?w=250";
  return proxy.image(full, BASE_URL + "/");
}

function amTitle(item) {
  if (item && item.englishName && item.englishName.length > 0) return item.englishName;
  return (item && item.name) || "";
}

var SEARCH_Q = "query($search: SearchInput, $size: Int, $page: Int, $translationType: VaildTranslationTypeMangaEnumType, $countryOrigin: VaildCountryOriginEnumType) { mangas(search: $search, limit: $size, page: $page, translationType: $translationType, countryOrigin: $countryOrigin) { edges { _id name thumbnail englishName } } }";

var UPDATE_Q = "query($id: String!, $showId: String!, $search: SearchInput) { manga(_id: $id, search: $search) { _id name thumbnail description authors genres tags status altNames englishName malId aniListId relatedMangas availableChaptersDetail } episodeInfos(showId: $showId, episodeNumStart: 0, episodeNumEnd: 9999) { episodeIdNum notes uploadDates } }";

function amSearchPayload(query, opts) {
  opts = opts || {};
  return {
    query: query ? String(query) : null,
    sortBy: opts.sortBy || null,
    genres: (opts.genres && opts.genres.length > 0) ? opts.genres : null,
    excludeGenres: (opts.excludeGenres && opts.excludeGenres.length > 0) ? opts.excludeGenres : null,
    isManga: true,
    allowAdult: true,
    allowUnknown: false
  };
}

function amMapEdges(edges) {
  var out = [];
  edges = edges || [];
  for (var i = 0; i < edges.length; i++) {
    var e = edges[i];
    if (!e || !e._id) continue;
    out.push({
      title: amTitle(e),
      img: amImg(e.thumbnail),
      slug: e._id,
      source: SOURCE_ID,
      url: BASE_URL + "/manga/" + e._id
    });
  }
  return out;
}

function amSearch(page, query, opts) {
  var data = amPost({
    query: SEARCH_Q,
    variables: {
      search: amSearchPayload(query, opts),
      size: 20,
      page: amPage(page),
      translationType: "sub",
      countryOrigin: (opts && opts.countryOrigin) || "ALL"
    }
  });
  return amMapEdges(data && data.data && data.data.mangas && data.data.mangas.edges);
}

function latest(page) {
  return amSearch(page, "", {});
}

function search(query, page) {
  return amSearch(page, query || "", {});
}

function asArray(v) {
  if (v === undefined || v === null) return [];
  if (Array.isArray(v)) return v.map(String).filter(function (s) { return s.length > 0; });
  var s = String(v);
  return s.length > 0 ? [s] : [];
}

function strParam(v) {
  if (v === undefined || v === null) return "";
  return String(v);
}

function filter(query, page, params) {
  params = params || {};
  var q = (query || "").trim();
  if (q === "" && params.s !== undefined && params.s !== null) q = String(params.s).trim();
  var sort = strParam(params.sortBy);
  if (sort === "0") sort = "";
  return amSearch(page, q, {
    sortBy: sort,
    genres: asArray(params.includedGenres),
    excludeGenres: asArray(params.excludedGenres),
    countryOrigin: strParam(params.countryOrigin) || "ALL"
  });
}

function amParseStatus(status) {
  if (!status) return "";
  var s = String(status).toLowerCase();
  if (s.indexOf("releasing") !== -1) return "Ongoing";
  if (s.indexOf("finished") !== -1) return "Completed";
  return "";
}

function amCleanDesc(manga) {
  var parts = [];
  var desc = "";
  try { desc = utils.cleanTextAdvanced(manga.description || ""); } catch (e) { desc = String(manga.description || ""); }
  desc = String(desc || "").trim();
  if (desc.length > 0) parts.push(desc);
  if (manga.malId) parts.push("[MyAnimeList](https://myanimelist.net/manga/" + manga.malId + ")");
  if (manga.aniListId) parts.push("[AniList](https://anilist.co/manga/" + manga.aniListId + ")");
  var alts = (manga.altNames || []).filter(function (t) { return t && String(t).trim().length > 0; });
  if (alts.length > 0) {
    parts.push("Alternative Titles:\n" + alts.map(function (t) { return "- " + t; }).join("\n"));
  }
  return parts.join("\n\n").trim();
}

function amChapterTitle(notes) {
  // Upstream only appends notes that don't already contain a number.
  if (!notes) return "";
  var t = String(notes);
  if (/\d/.test(t)) return "";
  return t;
}

function amBuildChapters(manga, episodeInfos, mangaId) {
  var byNum = {};
  (episodeInfos || []).forEach(function (ep) {
    if (ep && ep.episodeIdNum !== undefined && ep.episodeIdNum !== null) {
      byNum[String(ep.episodeIdNum)] = ep;
    }
  });

  function makeChapter(numStr, ep) {
    var sub = (ep && ep.uploadDates && ep.uploadDates.sub) || "";
    return {
      ch: numStr,
      title: amChapterTitle(ep && ep.notes),
      chId: numStr,
      createdAt: mbRelativeDate(sub),
      url: BASE_URL + "/manga/" + mangaId + "/chapter-" + numStr + "-sub"
    };
  }

  var subList = manga && manga.availableChaptersDetail && manga.availableChaptersDetail.sub;
  var out = [];
  if (subList && subList.length > 0) {
    // availableChaptersDetail.sub is already newest-first (verified live).
    for (var i = 0; i < subList.length; i++) {
      var num = String(subList[i]);
      out.push(makeChapter(num, byNum[num]));
    }
    return out;
  }

  // Fallback: episodeInfos only, numeric descending.
  var list = (episodeInfos || []).slice();
  list.sort(function (a, b) {
    var fa = parseFloat(a.episodeIdNum), fb = parseFloat(b.episodeIdNum);
    if (!isNaN(fa) && !isNaN(fb)) return fb - fa;
    return 0;
  });
  list.forEach(function (ep) {
    if (ep.episodeIdNum === undefined || ep.episodeIdNum === null) return;
    out.push(makeChapter(String(ep.episodeIdNum), ep));
  });
  return out;
}

function amCacheGet(key) {
  try {
    var v = cache.get(key);
    return v === undefined ? null : v;
  } catch (e) {
    return null;
  }
}

function amCacheSet(key, value, ttl) {
  try { cache.set(key, value, ttl); } catch (e) {}
}

function amFetchUpdate(id) {
  var payload = {
    query: UPDATE_Q,
    variables: {
      id: id,
      showId: "manga@" + id,
      search: { fromSearch: true, allowAdult: true }
    }
  };
  var data = null;
  // Upstream retries rate-limited detail fetches; goja has no sleep, so
  // retry immediately a bounded number of times.
  for (var attempt = 0; attempt < 3; attempt++) {
    data = amPost(payload);
    if (data && data.data && data.data.manga) break;
    var msg = data && data.errors && data.errors[0] ? String(data.errors[0].message || "") : "";
    if (msg.indexOf("Too many") === -1 && attempt > 0) break;
  }
  return data;
}

function amChapters(id) {
  if (!id) return [];
  var key = "chapters:" + id;
  var cached = amCacheGet(key);
  if (cached && Array.isArray(cached)) return cached;
  var data = amFetchUpdate(id);
  if (!data || !data.data || !data.data.manga) return [];
  var out = amBuildChapters(data.data.manga, data.data.episodeInfos || [], id);
  if (out.length > 0) amCacheSet(key, out, 300);
  return out;
}

function amMangaTitle(id) {
  if (!id) return "";
  var cached = amCacheGet("title:" + id);
  if (cached && typeof cached === "string" && cached.length > 0) return cached;
  var data = amPost({
    query: "query($id: String!) { manga(_id: $id) { _id name englishName } }",
    variables: { id: id }
  });
  var manga = data && data.data && data.data.manga;
  var title = manga ? amTitle(manga) : "";
  if (title.length > 0) amCacheSet("title:" + id, title, 300);
  return title;
}

function humanizeSlug(slug) {
  return String(slug || "")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b\w/g, function (c) { return c.toUpperCase(); });
}

function info(slug) {
  var id = amMangaId(slug);
  var out = {
    title: "", img: "", desc: "", slug: id,
    url: BASE_URL + "/manga/" + id, source: SOURCE_ID,
    alternativeTitle: "", year: "", status: "", type: "",
    rating: "", artists: [], country: "",
    tags: [], chapters: [], totalChapters: 0, totalPages: 0, currentPage: 0
  };
  if (!id) return out;
  var data = amFetchUpdate(id);
  var manga = data && data.data && data.data.manga;
  if (!manga) return out;

  out.title = amTitle(manga);
  if (out.title.length > 0) amCacheSet("title:" + id, out.title, 300);
  out.img = amImg(manga.thumbnail);
  out.desc = amCleanDesc(manga);
  out.status = amParseStatus(manga.status);
  out.alternativeTitle = (manga.altNames || []).join(", ");

  (manga.authors || []).forEach(function (a) {
    var name = String(a || "").trim();
    if (name.length > 0) out.artists.push({ name: name, slug: name });
  });

  var seen = {};
  (manga.genres || []).concat(manga.tags || []).forEach(function (g) {
    var name = String(g || "").trim();
    if (name.length === 0 || seen[name]) return;
    seen[name] = true;
    out.tags.push({ name: name, slug: name });
  });

  out.chapters = amBuildChapters(manga, (data.data && data.data.episodeInfos) || [], manga._id || id);
  out.totalChapters = out.chapters.length;
  if (out.chapters.length > 0) amCacheSet("chapters:" + id, out.chapters, 300);
  return out;
}

function amParseChapterNum(chId) {
  var s = String(chId || "");
  if (s.charAt(0) === "/") {
    // Legacy: /read/<mangaId>/<mangaSlug>/chapter-<num>-sub
    var m = s.match(/chapter-([^/-]+)/);
    if (m) return { num: m[1], titlePart: "" };
    return { num: "", titlePart: "" };
  }
  // New format: "<num>". Legacy format: "<num>/<raw title>".
  var parts = s.split("/");
  return {
    num: parts[0] || "",
    titlePart: parts.length > 1 ? parts.slice(1).join("/") : ""
  };
}

// ---- aaReq crypto (site build 194; constants rotate with site builds) ----
//
// MAINTENANCE GUIDE — refreshing aaReq constants after a site build rotation
// (symptoms: read() returns 0 pages, host log shows "aaReq bootstrap
// failed", or GraphQL errors AA_CRYPTO_STALE / AA_CRYPTO_EXPIRED /
// AA_CRYPTO_BUILD_MISMATCH / unknown_build_id from the bootstrap call):
//
// 1. Fetch https://mkissa.to/manga/<any-id> HTML. It lists entry chunks
//    under https://cdn.mkissa.net/all/mk/_app/immutable/entry/.
// 2. In app.<hash>.js the __vite__mapDeps list names ~145 chunk/node
//    files. Download them all (browser UA + Referer mkissa.to; CDN 403s
//    bare python) and grep for "aaReq" — one ~1 MB chunk contains the
//    whole crypto module (filenames/offsets change every build, e.g.
//    chunks/_fndRr3w.js in build 194; do not trust remembered offsets).
// 3. Easiest extraction: slice the crypto module out of that chunk
//    (from the nu-table rotation IIFE before `const dd=` through the
//    zT decrypt function) and execute it in Node with stubs:
//    window=globalThis, location={href,hostname,origin} for mkissa.to,
//    Cn="https://api.mkissa.net/api", rT=()=>false, hy=async x =>
//    new TextDecoder().decode(x). NOTE: the chunk's anti-tamper code
//    replaces console.log with a no-op — print via process.stdout.write.
//    Then log: dd (buildId), vm (4 seed fragments), _l() (config:
//    saltMul/saltAdd/fragMul/fragAdd/bootPrefix/join/parts/envXor),
//    sT (epoch window), oT (epoch grace), u0 (ts bucket), plus lane
//    constants near Pr=vy() ("k7"=episode, "k9"=chapterPages, "k2"=music).
// 4. Verify the decoded formulas before porting (all confirmed for 194):
//      dT[l]  = buildId.charCodeAt(l % len) ^ (((l*saltMul)+saltAdd)&255)
//      mask[l*8+f] = frag[l][f] ^ dT[l*8+f] ^ (((l*fragMul)+(f*fragAdd))&255)
//      boot   = HMAC_SHA256(mask, bootPrefix+buildId)          (raw bytes)
//      token  = hex(HMAC_SHA256(boot, lane/group/epoch/buildId/host))
//               group="mkissa" for mkissa.to, host = www-stripped host
//      key    = partB[i] ^ mask[i%32]  (bootstrap response, i<32)
//      iv     = sha256("epoch:buildId:queryHash:ts:lane")[0:12],
//               ts = floor(now/300000)*300000
//      aaReq  = base64([0x01][iv][AES-256-GCM(key,iv,payload) ct+tag])
//               payload JSON key order: v,ts,epoch,buildId,qh,k
//      epoch candidates: floor(now/window), and that minus 1 inside
//               the grace window at window start (try grace first).
// 5. Sanity-check end-to-end in Node (bootstrap -> UT({queryHash,
//    contentLane:"k9"}) -> POST chapterPages with extensions
//    {k:"k9",aaReq} + x-build-id header -> decrypt data.tobeparsed
//    with layout [0x01][iv12][ct][tag16]) before touching the plugin.
//    The GraphQL selection must include manga{...countryOfOrigin...}
//    or the server 500s with "setting 'countryOfOrigin'".
// 6. Update AM_BUILD_ID, AM_VM, AM_SALT_*, AM_FRAG_*, AM_BOOT_PREFIX,
//    AM_EPOCH_WINDOW/GRACE, AM_TS_WINDOW below (+ CHAPTER_Q if the
//    site changed its selection), clear the aaKey cache, bump
//    manifest version, run scripts/build_repo.py, retest read() via host.
var AM_BUILD_ID = "194";
var AM_VM = ["NKe0NQ0FK68=", "3Lk7k/fAQC8=", "444mAPtxkZ0=", "FQ4enDwLmf8="];
var AM_SALT_MUL = 178, AM_SALT_ADD = 186, AM_FRAG_MUL = 102, AM_FRAG_ADD = 196;
var AM_BOOT_PREFIX = "5QBMvTG:";
var AM_EPOCH_WINDOW = 315360000000, AM_EPOCH_GRACE = 86400000, AM_TS_WINDOW = 300000;
var AM_LANE = "k9";

var CHAPTER_Q = "query($id: String!, $translationType: VaildTranslationTypeMangaEnumType!, $chapterNum: String!) { chapterPages(mangaId: $id, translationType: $translationType, chapterString: $chapterNum) { edges { streamerId sourceName chapterString pictureUrls pictureUrlsProcessed pictureUrlHead notes uploadDate sourceUrl priority versionFix } pageInfo { total } manga { _id name englishName thumbnail description authors genres status altNames averageScore rating countryOfOrigin tags type availableChaptersDetail } } }";

function amB64Bytes(b64) {
  var out = [];
  var n = crypto.len(b64);
  if (!n || n < 0) return out;
  for (var i = 0; i < n; i++) out.push(crypto.byteAt(b64, i));
  return out;
}

function amHexBytes(hex) {
  var out = [];
  for (var i = 0; i + 1 < hex.length; i += 2) out.push(parseInt(hex.substr(i, 2), 16));
  return out;
}

function amDT(buildId) {
  var s = [];
  for (var l = 0; l < 32; l++) {
    var code = buildId.charCodeAt(l % buildId.length) || 0;
    s.push((code ^ (((l * AM_SALT_MUL) + AM_SALT_ADD) & 255)) & 255);
  }
  return s;
}

function amMask() {
  var salt = amDT(AM_BUILD_ID);
  var mask = [];
  for (var i = 0; i < 32; i++) mask.push(0);
  for (var l = 0; l < AM_VM.length; l++) {
    var frag = amB64Bytes(AM_VM[l]);
    var d = l * 8;
    for (var f = 0; f < frag.length && d + f < 32; f++) {
      mask[d + f] = (frag[f] ^ salt[d + f] ^ (((l * AM_FRAG_MUL) + (f * AM_FRAG_ADD)) & 255)) & 255;
    }
  }
  return mask;
}

function amHostParts() {
  var host = String(BASE_URL || "").replace(/^https?:\/\//, "").split("/")[0].replace(/^www\./, "");
  return { host: host, group: host === "mkissa.to" ? "mkissa" : "mkissa" };
}

function amBootToken(epoch, lane) {
  var maskB64 = crypto.fromBytes(amMask());
  var gHex = crypto.hmac("sha256", maskB64, crypto.utf8ToB64(AM_BOOT_PREFIX + AM_BUILD_ID), "b64", "b64");
  if (!gHex) return "";
  var hp = amHostParts();
  var msg = lane + "/" + hp.group + "/" + epoch + "/" + AM_BUILD_ID + "/" + hp.host;
  return crypto.hmac("sha256", gHex, crypto.utf8ToB64(msg), "hex", "b64");
}

function amEpochCandidates() {
  var now = Date.now();
  var cur = Math.floor(now / AM_EPOCH_WINDOW);
  var grace = (now - cur * AM_EPOCH_WINDOW < AM_EPOCH_GRACE && cur > 0) ? cur - 1 : cur;
  return grace === cur ? [cur] : [grace, cur];
}

function amBootstrapKey(lane, force) {
  var origin = GQL_URL.replace(/\/api\/?$/, "");
  var candidates = amEpochCandidates();
  var lastErr = "";
  for (var ci = 0; ci < candidates.length; ci++) {
    var epoch = candidates[ci];
    var cacheKey = "aaKey:" + lane + ":" + epoch + ":" + AM_BUILD_ID;
    if (force) {
      try { cache.delete(cacheKey); } catch (e) {}
    } else {
      var cached = amCacheGet(cacheKey);
      if (cached && typeof cached === "string" && cached.length > 0) {
        return { keyB64: cached, epoch: epoch };
      }
    }
    var token = amBootToken(epoch, lane);
    if (!token) { lastErr = "boot token failed"; continue; }
    var url = origin + "/client-crypto/v1/bootstrap?buildId=" + AM_BUILD_ID + "&k=" + lane;
    var body = null;
    try {
      body = http.get(url, { headers: {
        "x-build-id": AM_BUILD_ID,
        "x-aa-boot": token,
        "Origin": BASE_URL,
        "Referer": BASE_URL + "/"
      }});
    } catch (e) { body = null; }
    if (!body) { lastErr = "bootstrap http failed"; continue; }
    var boot = null;
    try { boot = JSON.parse(body); } catch (e) { boot = null; }
    if (!boot || !boot.partB) { lastErr = "bootstrap_empty"; continue; }
    if (boot.k && boot.k !== lane) { lastErr = "bootstrap_lane_mismatch"; continue; }
    var mask = amMask();
    var partB = amB64Bytes(boot.partB);
    if (partB.length < 32) { lastErr = "invalid_part_b"; continue; }
    var key = [];
    for (var i = 0; i < 32; i++) key.push((partB[i] ^ mask[i % 32]) & 255);
    var keyB64 = crypto.fromBytes(key);
    var epochUsed = (typeof boot.epoch === "number") ? boot.epoch : epoch;
    amCacheSet(cacheKey, keyB64, 3600);
    return { keyB64: keyB64, epoch: epochUsed };
  }
  try { log.error("allmanga aaReq bootstrap failed: " + lastErr); } catch (e) {}
  return null;
}

function amAaReq(queryHash, lane, keyInfo) {
  try {
    var ts = Math.floor(Date.now() / AM_TS_WINDOW) * AM_TS_WINDOW;
    var ivHex = crypto.sha256(keyInfo.epoch + ":" + AM_BUILD_ID + ":" + queryHash + ":" + ts + ":" + lane);
    if (!ivHex) return "";
    var ivBytes = amHexBytes(ivHex).slice(0, 12);
    var payload = '{"v":1,"ts":' + ts + ',"epoch":' + keyInfo.epoch +
      ',"buildId":"' + AM_BUILD_ID + '","qh":"' + queryHash + '","k":"' + lane + '"}';
    var enc = crypto.aesGcmEncrypt({
      key: keyInfo.keyB64,
      iv: crypto.fromBytes(ivBytes),
      plain: crypto.utf8ToB64(payload),
      plainEnc: "b64"
    });
    if (!enc || !enc.data) return "";
    return crypto.concat(crypto.fromBytes([1]), crypto.fromBytes(ivBytes), enc.data);
  } catch (e) {
    return "";
  }
}

function amDecryptTobeparsed(blobB64, keyB64) {
  try {
    var len = crypto.len(blobB64);
    if (!len || len < 29) return "";
    if (crypto.byteAt(blobB64, 0) !== 1) return "";
    var ivB64 = crypto.slice(blobB64, 1, 13);
    var ctB64 = crypto.slice(blobB64, 13, len - 16);
    var tagB64 = crypto.slice(blobB64, len - 16, len);
    var ctTagB64 = crypto.concat(ctB64, tagB64);
    var plainB64 = crypto.aesGcmDecrypt(keyB64, ivB64, ctTagB64);
    if (!plainB64) return "";
    return crypto.b64ToUtf8(plainB64);
  } catch (e) {
    return "";
  }
}

function amParseEdgesJson(text) {
  if (!text) return [];
  try {
    var dec = JSON.parse(text);
    if (dec && dec.chapterPages && dec.chapterPages.edges) return dec.chapterPages.edges;
    if (dec && dec.edges) return dec.edges;
  } catch (e) { /* fall through */ }
  return [];
}

function amFetchChapterPages(id, num) {
  for (var attempt = 0; attempt < 2; attempt++) {
    var keyInfo = amBootstrapKey(AM_LANE, attempt > 0);
    if (!keyInfo) return [];
    var qh = "";
    try { qh = crypto.sha256(CHAPTER_Q); } catch (e) { qh = ""; }
    if (!qh) return [];
    var token = amAaReq(qh, AM_LANE, keyInfo);
    if (!token) return [];
    var data = amPost({
      query: CHAPTER_Q,
      variables: { id: id, translationType: "sub", chapterNum: num },
      extensions: { k: AM_LANE, aaReq: token }
    }, { "x-build-id": AM_BUILD_ID });
    if (data && data.data && data.data.tobeparsed) {
      var edges = amParseEdgesJson(amDecryptTobeparsed(data.data.tobeparsed, keyInfo.keyB64));
      if (edges.length > 0) return edges;
      // Legacy-key fallback for older response blobs.
      try {
        if (typeof utils.aesGcmDecrypt === "function") {
          edges = amParseEdgesJson(utils.aesGcmDecrypt(data.data.tobeparsed, AES_KEY));
          if (edges.length > 0) return edges;
        }
      } catch (e) {}
      return [];
    }
    if (data && data.data && data.data.chapterPages && data.data.chapterPages.edges) {
      return data.data.chapterPages.edges;
    }
    var msg = data && data.errors && data.errors[0] ? String(data.errors[0].message || "") : "";
    if (msg.indexOf("AA_CRYPTO") !== -1 && attempt === 0) continue;
    return [];
  }
  return [];
}

function amChapterEdges(data) {
  if (!data || !data.data) return [];
  if (data.data.tobeparsed) {
    var plain = null;
    try {
      if (typeof utils.aesGcmDecrypt === "function") {
        plain = utils.aesGcmDecrypt(data.data.tobeparsed, AES_KEY);
      }
    } catch (e) { plain = null; }
    if (plain) {
      try {
        var dec = JSON.parse(plain);
        if (dec && dec.chapterPages && dec.chapterPages.edges) return dec.chapterPages.edges;
        if (dec && dec.edges) return dec.edges;
      } catch (e) { /* fall through */ }
    }
    return [];
  }
  if (data.data.chapterPages && data.data.chapterPages.edges) {
    return data.data.chapterPages.edges;
  }
  return [];
}

function read(chId, slug) {
  var id = amMangaId(slug);
  var parsed = amParseChapterNum(chId);
  var num = parsed.num;
  var legacyTitle = "";
  try { legacyTitle = utils.decode(parsed.titlePart || ""); } catch (e) { legacyTitle = parsed.titlePart || ""; }

  var out = {
    source: SOURCE_ID,
    url: BASE_URL + "/manga/" + id + "/chapter-" + num + "-sub",
    ch: num,
    slug: id,
    title: "",
    prev: null,
    next: null,
    read: []
  };

  var chapters = amChapters(id);
  var chapterTitle = "";
  var idx = -1;
  for (var i = 0; i < chapters.length; i++) {
    if (chapters[i].chId === num) { idx = i; break; }
  }
  if (idx === -1 && num !== "") {
    var target = parseFloat(num);
    if (!isNaN(target)) {
      for (var j = 0; j < chapters.length; j++) {
        if (parseFloat(chapters[j].ch) === target) { idx = j; break; }
      }
    }
  }
  if (idx >= 0) {
    chapterTitle = chapters[idx].title || "";
    out.ch = chapters[idx].ch;
    if (idx + 1 < chapters.length) {
      var p = chapters[idx + 1];
      out.prev = { ch: p.ch, title: p.title, by: "", createdAt: p.createdAt, chId: p.chId, url: p.url };
    }
    if (idx - 1 >= 0) {
      var nx = chapters[idx - 1];
      out.next = { ch: nx.ch, title: nx.title, by: "", createdAt: nx.createdAt, chId: nx.chId, url: nx.url };
    }
  }

  // Title is mandatory: manga title > chapter title > legacy title >
  // "Chapter <n>" > humanized slug. Set before any early return.
  var mangaTitle = amMangaTitle(id);
  out.title = mangaTitle || chapterTitle || legacyTitle ||
    (num ? "Chapter " + num : "") || humanizeSlug(id) || "Untitled";

  if (!num) return out;

  var edges = amFetchChapterPages(id, num);
  if (edges.length === 0) {
    // Legacy direct path (plain edges / legacy-key tobeparsed).
    var data = amPost({
      query: "query($id: String!, $translationType: VaildTranslationTypeMangaEnumType!, $chapterNum: String!) { chapterPages(mangaId: $id, translationType: $translationType, chapterString: $chapterNum) { edges { pictureUrls pictureUrlHead } } }",
      variables: { id: id, translationType: "sub", chapterNum: num }
    });
    edges = amChapterEdges(data);
  }
  if (edges.length === 0) return out;

  var selected = null;
  for (var e = 0; e < edges.length; e++) {
    var first = edges[e].pictureUrls && edges[e].pictureUrls[0];
    var fullUrl = first && URL_RE.test(first.url || "");
    if (fullUrl || (edges[e].pictureUrlHead || "").length > 0) {
      selected = edges[e];
      break;
    }
  }
  if (!selected) selected = edges[0];

  var domain = FALLBACK_DOMAIN;
  var head = String(selected.pictureUrlHead || "").trim();
  if (head.length > 0) {
    if (head.indexOf("//") === 0) domain = "https:" + head;
    else if (URL_RE.test(head)) domain = head;
    else domain = "https://" + head;
    domain = domain.replace(/\/+$/, "") + "/";
  }

  var urls = selected.pictureUrls || [];
  for (var k = 0; k < urls.length; k++) {
    var u = urls[k] && urls[k].url;
    if (!u) continue;
    var imageUrl = URL_RE.test(u) ? u : domain + String(u).replace(/^\/+/, "");
    var readId = (urls[k].num !== undefined && urls[k].num !== null && String(urls[k].num).length > 0)
      ? String(urls[k].num) : String(k);
    out.read.push({ img: proxy.image(imageUrl, BASE_URL + "/"), readId: readId });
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

var AM_GENRES = [
  "4 Koma", "Action", "Adult", "Adventure", "Cars", "Comedy", "Cooking",
  "Crossdressing", "Dementia", "Demons", "Doujinshi", "Drama", "Ecchi",
  "Fantasy", "Game", "Gender Bender", "Gyaru", "Harem", "Historical",
  "Horror", "Isekai", "Josei", "Kids", "Loli", "Magic", "Manhua", "Manhwa",
  "Martial Arts", "Mature", "Mecha", "Medical", "Military", "Monster Girls",
  "Music", "Mystery", "One Shot", "Parody", "Police", "Post Apocalyptic",
  "Psychological", "Reincarnation", "Reverse Harem", "Romance", "Samurai",
  "School", "Sci-Fi", "Seinen", "Shota", "Shoujo", "Shoujo Ai", "Shounen",
  "Shounen Ai", "Slice of Life", "Smut", "Space", "Sports", "Super Power",
  "Supernatural", "Suspense", "Thriller", "Tragedy", "Unknown", "Vampire",
  "Webtoons", "Yaoi", "Youkai", "Yuri", "Zombies"
];

function amGenreValues() {
  return AM_GENRES.map(function (g) { return { name: g, slug: g }; });
}

function filterValues() {
  return [
    {
      "name": "Search",
      "key": "s",
      "placeholder": "Search by title...",
      "type": "input"
    },
    {
      "name": "Sort",
      "key": "sortBy",
      "placeholder": "Select sort order",
      "type": "select",
      "values": [
        {"name": "Update", "slug": "0"},
        {"name": "Name Ascending", "slug": "Name_ASC"},
        {"name": "Name Descending", "slug": "Name_DESC"}
      ]
    },
    {
      "name": "Countries",
      "key": "countryOrigin",
      "placeholder": "Select country",
      "type": "select",
      "values": [
        {"name": "All", "slug": "ALL"},
        {"name": "Japan", "slug": "JP"},
        {"name": "China", "slug": "CN"},
        {"name": "Korea", "slug": "KR"}
      ]
    },
    {
      "name": "Included Genres",
      "key": "includedGenres",
      "type": "multi-select-checkbox",
      "values": amGenreValues()
    },
    {
      "name": "Excluded Genres",
      "key": "excludedGenres",
      "type": "multi-select-checkbox",
      "values": amGenreValues()
    }
  ];
}
