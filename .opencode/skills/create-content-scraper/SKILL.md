---
name: Create Content Scraper
description: Create or fix a Yomii extension plugin (plugin.js + manifest.json) for manga, novel, anime, tv, jav, hentai, douj, manhwa sources
---

# Create Content Scraper (extension-based)

Sources are JS plugins executed by the Go host (`api/plugins`, `goja` runtime).
No Go controllers, no routes, no `source/sources.go`, no Swagger edits.
Each source is `extensions/<type>/<id>/` with `manifest.json` + `plugin.js` + `icon.webp`.
Index `repo.json` is generated — never hand-edit it (entries sorted alphabetically by type, then id).

Reference implementations: `extensions/manga/mangapill/plugin.js` (read-type),
`extensions/tv/torrentio/plugin.js` (watch-type),
`extensions/manga/mangadex/plugin.js` (filter-type),
`extensions/manga/mangaball/plugin.js` (chaptersList + crawl),
`extensions/hentai/hanime/plugin.js` (proxy.video m3u8),
`extensions/tv/vegamovies/plugin.js` (proxy.video hubcloud),
`extensions/tv/netflix/plugin.js` (cookie bypass + cache).

## 1. Scaffold

```
extensions/<type>/<id>/manifest.json
extensions/<type>/<id>/plugin.js
extensions/<type>/<id>/icon.webp
```

Valid `type`: `manga anime novel manhwa douj tv hentai jav`.

`manifest.json`:

```json
{
  "id": "mangapill",
  "name": "Mangapill",
  "type": "manga",
  "lang": "en",
  "version": "1.0.0",
  "minHostVersion": 1,
  "baseUrl": "https://mangapill.com",
  "entry": "plugin.js",
  "icon": "icon.webp",
  "capabilities": ["latest", "search", "info", "read"]
}
```

Rules:

- `capabilities` must match implemented functions exactly.
- Capability `chapters` is implemented as `function chaptersList(slug)`, NOT `chapters()`.
  See `extensions/novel/bunkobon/plugin.js`, `extensions/manga/mangaball/plugin.js`.
- Function map: `latest(page)`, `search(query, page)`, `info(slug)`,
  `read(chId, slug)` for manga/manhwa/douj/novel, `watch(epId, slug)` for anime/hentai/jav/tv,
  optional `filter(query, page, params)` + `filterValues()`.
- Plain top-level `function` declarations only. No imports/modules. `export` prefixes
  and `import` lines are stripped by the host (`preprocess` in `runner.go`) — don't rely on them.
- New source: copy `extensions/manga/mangapill/`, edit manifest, implement functions,
  then `python scripts/build_repo.py` in the extensions repo and commit `repo.json`.
- Any `plugin.js` fix must bump `manifest.json` `version` + rebuild `repo.json` (host update keys off version).

## 2. Host globals (authoritative, from `api/plugins/bridge.go`)

Injected per call — never define them:

```js
BASE_URL, SOURCE_ID, SOURCE_TYPE
http.get(url, opts?) -> string          // "" on 404/403/failure after 2 retries, else body
http.post(url, body, opts?) -> string   // post(url, opts) without body also allowed
http.getJson(url, opts?) -> object|null // null on empty/unparseable
http.getBytes(url, opts?) -> number[]|null  // binary-safe (hitomi-style byte APIs)
http.getAll(urls[], opts?) -> string[]  // concurrent fan-out, order-preserving, "" per failure
http.fetch(url, opts?) -> {status, headers, body} // single attempt, never throws; status 0 on transport error
load(html) -> $(sel)
proxy.*, cache.*, cf.*, crawl.*, epub.*, utils.*, log.*
```

`opts`: `{ headers: {...}, insecure: bool, redirect: "manual", method, body }`.
`http.fetch` headers are lowercased, multi-values joined with `"\n"`.
Use `redirect: "manual"` to read `Set-Cookie` off 302s (see netflix `verify.php` flow).

### `load` / Sel API

```js
var $ = load(html);
$("div.grid div").each(function (i, el) {
  var title = el.find("a").text();
  var href = el.find("a").attr("href") || "";
});
```

Available: `length(), text(), html(), attr(name), find(sel), first(), eq(i), last(), map(fn), each(fn)`,
`next(), nextFiltered(sel), prev(), prevFiltered(sel), nextAll([sel]), prevAll([sel])`,
`parent(), parentFiltered(sel), children([sel]), closest(sel), remove()`.
Note `$(null)` returns the root selection (mangapill `info` pattern).

## 3. Proxy — images, video, torrents

### Images (required for ALL external images)

```js
proxy.image(raw)                          // referer defaults to BASE_URL + "/", source defaults to SOURCE_ID
proxy.image(raw, referer)
proxy.image(raw, referer, source, extra)  // extra = raw query string e.g. "&origin=...&User-Agent=..."
proxy.cors(raw)                           // prepends CORS_URL verbatim (multporn, imhentai hitomi listings)
```

- Returns `""` for empty input — guard with `img ? proxy.image(img, ...) : ""` if the field is optional.
- Signature is `(raw, referer?, source?, extra?)`. Referer is almost always `BASE_URL + "/"`.
- Example: `img: proxy.image(imgUrl, BASE_URL + "/")`.

### Video — never extract embed pages in JS

Embed-page deobfuscation (packed JS, Hub*, Driveseed, m3u8 rewriting) lives in Go.
Scrape the page/embed URL, then wrap it:

```js
var ex = null;
try { ex = proxy.video("hubcloud", link); } catch (e) { ex = null; }
if (ex && ex.source && ex.source.length > 0) {
  ex.source.forEach(function (s) {
    data.streams.push({ url: s.url, name: s.name, quality: s.quality || s.name, type: s.type });
  });
} else {
  data.streams.push({ url: link, name: "Direct Link", quality: "HD", type: "direct" });
}
```

- `proxy.video(kind, target, referer?)` returns `{ source: [{url,name,quality,type}], subtitle: [{name,url,lang}] }`.
- `kind` (lowercased): `emturbo|javclan|maxstream|streamhihi|streamtape|megacloud|hubcloud|hubdrive|hubcdn|driveseed|m3u8`. Unknown kind throws — always try/catch.
- m3u8 variant: `proxy.video("m3u8", streamURL, { referer: PLAYER_URL })` (hanime pattern).
- Always null-check `ex && ex.source`; fall back to a direct-link entry so `watch` never returns zero streams on extractor failure.
- `proxy.m3u8(target, opts?)` / `proxy.media(target, opts?)` build `/api/m3u8-proxy` / `/api/media-proxy` URLs
  with `{referer, origin, cookie, userAgent}` opts. `proxy.driveseed(target)` returns raw
  `{name, size, streams: [{name, url}]}` for custom assembly (uhd pattern).

### Torrents — verbatim magnet fragment

```js
var target = utils.encode("magnet:?xt=urn:btih:" + infoHash) + "&idx=" + (fileIdx || 0);
data.streams.push({ url: proxy.torrent(target), name: quality, quality: name, type: "torrent" });
```

- `proxy.torrent(target)` builds `/api/torrent/stream?magnet=` + target verbatim.
  Pre-encode the magnet part yourself and append raw `&idx=`. See `extensions/tv/torrentio/plugin.js`.
- Strip `.json` suffixes and `id:` prefixes from incoming `epId` before building stream URLs (torrentio pattern).

## 4. Cloudflare / bot protection — do NOT hand-roll headers

Sessions are auto-injected per `SOURCE_ID`: stored UA replaces the default UA, stored cookie
is attached with a site-root `Referer`. Explicit per-call headers always win.

- Normal case: do nothing. Just call `http.get`/`http.fetch` — the session applies automatically.
- Custom bypass (cookie-gated `verify.php`, `checknewtv.php`): solve once, read/write explicitly:

```js
var sess = null;
try { sess = cf.session(); } catch (e) { sess = null; } // {cookie, userAgent} or null
var headers = { "User-Agent": UA, "Referer": BASE_URL + "/home" };
if (sess && sess.cookie) headers["Cookie"] = sess.cookie;
var res = http.fetch(BASE_URL + "/verify.php", { method: "POST", redirect: "manual", body: "...", headers: headers });
// parse res.headers["set-cookie"], then cache.set("cookie", found, 15 * 3600)
```

- `cf.clearance()` returns just the `cf_clearance` token (for sources whose legacy controller sent only the token).
- Only pass explicit `Cookie`/`User-Agent` when solving or refreshing; otherwise omit so auto-inject keeps working.
- `insecure: true` opts flag is only for self-signed certs.

## 5. Cache (`cache.get/set/delete`) — namespaced TTL store

Backed by `helper.DefaultStore`, namespaced `plugin:<type>/<id>:`. Default TTL 300s.

```js
var cached = null;
try { cached = cache.get("chapters:" + slug); } catch (e) { cached = null; }
if (cached) return cached;
// ... fetch ...
try { if (out.length > 0) cache.set(key, out, 300); } catch (e) {}
```

Conventions (copy the TTL that matches the data):

| What | Key | TTL |
|---|---|---|
| Chapter lists | `"chapters:" + slug` | `300` |
| API base / access keys | `"api"`, `"access-key"` | `3600`–`86400` |
| Bypass cookies | `"cookie"`, `"cookieTs"` | `15 * 3600`, check age before reuse |
| TMDB lookups | `"tmdb:" + type + ":" + title + ":" + year` | `86400` |
| One-shot crypto blobs | `"gg"`, `"decrypt-config"` | `60`–`86400` |

- Always wrap in try/catch (best-effort). Never let cache errors fail the handler.
- Validate shape on read (`hit && typeof hit === "object"`); only cache non-empty results.
- 25s per-call timeout: use `crawl.chain` or `http.getAll` for fan-out, never sequential loops over 100s of URLs.

`crawl.chain({starts:[ids], prefix, suffix?, prev?, next?, limit?})` follows prev/next JSON
chains in Go workers (mangaball: `prefix: API_URL + "/chapter-detail?chapter_id="`,
`prev: "data.chapter.prev_chapter"`, `next: "data.chapter.next_chapter"`). Returns parsed JSON bodies.

## 6. Return shapes & data rules

Use `SOURCE_ID` for every `source` field. Slugs are site-relative hrefs verbatim.

- `latest/search/filter` → `[{title, img, slug, source, url}]`, `url = BASE_URL + slug`.
- `info` (comics/novels) → `{title, img, desc, ..., chapters: [{ch, title, chId, url, ...}], totalChapters, totalPages, currentPage}`.
  Video → `{title, ..., episodes: [{ep, epId, url}], }`.
- `read(chId, slug)` → `{title, ch, slug, source, url, prev, next, read: [{img, readId}]}`.
  `title` is ALWAYS mandatory (never `""`): use the manga title from `info`/detail lookup as
  the primary value, chapter title only as fallback, slug-humanized text (`"my-slug"` →
  `"My Slug"`) or `"Chapter " + chId` as last resort. Same rule for
  `watch(epId, slug)` → `title` (never `""`). Set it before any early return, including the
  `chId === ""` / `epId === ""` path.
- `watch(epId, slug)` → `{title, slug, url, thumbnail, source, streams: [{url, name, quality, type}], subtitles: [{name, url, lang}]}`.
- `Chapters`/`Episodes` MUST be descending (newest first). Order first, then slice for pagination
  (`?page` default 1, `?limit` default 100 cap 500). `read` still loads the full list for `prev`/`next`.
- `Ch` holds only the number, `Title` only the stripped name (no `Chapter N`, volume markers, MTL prefixes).
- Image fields always go through `proxy.image`.

## 7. How to test

There is no in-repo test runner — testing goes through the `tori_api` host.
Run these steps from the extensions repo root (`D:\anime\HH\yomii\extensions`):

**Step 1 — syntax + manifest check (fast, no server):**

```bash
node --check extensions/<type>/<id>/plugin.js
python scripts/build_repo.py
```

- `node --check` catches syntax errors before touching the server.
- `build_repo.py` regenerates `repo.json` (sorted by type, then id) — the plugin won't load
  without a matching `manifest.json`, and `capabilities` must match the functions you implemented.

**Step 2 — start the host against this repo:**

```bash
# from the api repo (D:\anime\HH\yomii\api):
PLUGINS_DIR=D:\anime\HH\yomii\extensions\extensions go run ./cmd/api
```

Then reload plugins (required after every `plugin.js`/`manifest.json` edit):

```bash
curl -X POST http://localhost:42069/api/extensions/reload
```

**Step 3 — exercise every function you implemented** (Swagger UI at `/docs`, or curl):

```bash
BASE=http://localhost:42069/api/plugin/<type>/<id>
curl "$BASE/latest?page=1"
curl "$BASE/search?s=naruto&page=1"
curl "$BASE/info?slug=<slug-from-latest>"
# read-type:  curl "$BASE/read?chId=<chId-from-info>&slug=<slug>"
# watch-type: curl "$BASE/watch?epId=<epId-from-info>&slug=<slug>"
# filter-type: curl "$BASE/filter/values" then "$BASE/filter?page=1&<key>=<value>"
```

**What to verify per endpoint:**

- `latest`/`search`/`filter` return a non-empty array; every item has `title, img, slug, source, url`;
  every `img` goes through `/api/image-proxy` (never a raw upstream URL).
- `info` returns `title, img, desc` plus `chapters` (read-type, newest first) or
  `episodes` (watch-type) — confirm descending order, not the site's raw order.
- `read` returns `read: [{img, readId}]` with proxied images, plus working `prev`/`next`.
- `watch` returns at least one stream; stream `url`s point at `/api/torrent/stream`,
  `/api/m3u8-proxy`, `/api/media-proxy`, or an extractor host — never an empty array.
- Empty body from `http.get` means upstream 4xx/5xx (host returns `""`, never throws) —
  return what was collected, don't throw.

**Debugging:**

- `log.info(...)` / `log.error(...)` in `plugin.js` print to the host server log as
  `[plugin <id>] ...` — check the terminal running `go run ./cmd/api`.
- JS exceptions surface as HTTP 502s; each call has a 25s timeout, so fan-out with
  `http.getAll` / `crawl.chain` instead of sequential loops over 100s of URLs.
