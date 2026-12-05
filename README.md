# Yomii Extensions

Keiyoushi-style source repo for Tori API. Each source is a JS plugin executed by the Go host (`tori_api/plugins`, `goja` runtime).

No API / desktop / Android rebuild needed to add or fix a source — bump `manifest.json` version and run `POST /api/extensions/update`.

## Layout

```
extensions/
  <type>/<id>/
    manifest.json
    plugin.js
    icon.webp
repo.json            # generated index (like Keiyoushi index.pb)
scripts/build_repo.py
```

## Plugin API (goja host globals)

```js
BASE_URL, SOURCE_ID, SOURCE_TYPE
http.get(url, opts?) -> string (throws on HTTP >= 400)
http.post(url, body, opts?) -> string
http.getJson(url, opts?) -> object
load(html) -> Doc { find(sel): Sel, text(): string }
Sel: length(), first(), eq(i), text(), attr(name), find(sel), each(fn)
proxy.image(url, referer) -> string  // wraps /api/image-proxy
utils.encode(s), utils.decode(s), utils.base64Decode(s)
log.info(...), log.error(...)
```

Top-level functions (define without modules; `export` prefix is stripped by host):

```js
function latest(page) { return [...] }        // -> Latest[]
function search(query, page) { return [...] } // -> Latest[]
function info(slug) { return {...} }          // -> MangaInfo / WatchInfo
function read(chId, slug) { return {...} }    // -> Read / ReadNovel
function watch(epId) { return {...} }         // -> Streaming (anime/tv/hentai/jav)
function filterValues() { return {...} }      // optional
function filter(query, page, params) { ... }  // optional
```

Return shapes must match `tori_api/model` JSON keys (`title,img,slug,source,url`, etc.).

## Dev loop (no desktop update)

1. Edit `extensions/<type>/<id>/plugin.js`, bump `manifest.json` `version`.
2. `python scripts/build_repo.py` to regenerate `repo.json`.
3. Point API at this repo for local dev:
   `PLUGINS_DIR=D:\anime\HH\yomii\extensions\extensions`
   then `POST /api/extensions/reload`.
4. Test via Swagger `/docs`:
   `GET /api/plugin/manga/mangapill/latest?page=1`

## Adding a new source

1. Copy `extensions/manga/mangapill/` to `extensions/<type>/<newid>/`.
2. Edit `manifest.json` (`id,type,name,version,baseUrl,capabilities`).
3. Implement `latest/search/info/read` (or `watch` for video types).
4. Rebuild `repo.json`, open PR.
