# AGENTS.md

Data-only repo: JS source plugins executed by the Go host in `tori_api` (`goja` runtime). No app code, no build/test/lint/CI in this repo — don't add any.

Skill: `create-content-scraper` (`.opencode/skills/create-content-scraper/SKILL.md`) covers plugin authoring, proxies, cache, and testing — load it before writing or fixing a scraper.

## Layout

- `extensions/<type>/<id>/manifest.json`, `plugin.js`, `icon.webp`
- Types: `anime douj hentai jav manga manhwa novel tv` (97 plugins)
- `repo.json` is the generated index — never hand-edit it
- `scripts/build_repo.py` is the only script

## Plugin contract

- `plugin.js` defines plain top-level functions, no imports/exports/modules:
  `latest(page)`, `search(query, page)`, `info(slug)`, `read(chId, slug)` (manga/manhwa/douj/novel) or `watch(epId, ...)` (anime/hentai/jav/tv), plus optional `filter(query, page, params)` / `filterValues()`.
- `manifest.json` needs `id, type, name, lang, version, baseUrl, entry ("plugin.js"), icon ("icon.webp"), capabilities`. `capabilities` must match the functions actually implemented.
- Gotcha: the `chapters` capability is implemented as `function chaptersList(slug)` (see `extensions/manga/mangaball/plugin.js`, `extensions/novel/bunkobon/plugin.js`), not `chapters()`.
- Host injects `BASE_URL, SOURCE_ID, SOURCE_TYPE, http, load, proxy, utils, log`. `http.get` throws on HTTP >= 400. Beyond the README list, plugins also use `http.fetch/post`, `http.getJson`, `proxy.image|torrent|video`, `cache`, `crawl` — copy usage from an existing plugin of the same type instead of guessing.
- Return shapes must use `tori_api/model` JSON keys (`title,img,slug,source,url`, etc.). Wrap images as `proxy.image(img, BASE_URL + "/")`. Model for reference implementations: `extensions/manga/mangapill/plugin.js` (read-type), `extensions/tv/torrentio/plugin.js` (watch-type), `extensions/manga/mangadex/plugin.js` (filter-type).

## Workflows

- After any `manifest.json` add/edit (or new plugin dir): `python scripts/build_repo.py`, commit `repo.json` with it (entries are sorted alphabetically by type, then id).
- After any `plugin.js` fix: bump `manifest.json` `version` and regenerate `repo.json` — the host update mechanism keys off the version.
- New source: copy `extensions/manga/mangapill/` to `extensions/<type>/<newid>/`, edit manifest (`id,type,name,baseUrl,capabilities`), implement functions, rebuild `repo.json`.
- There is no in-repo test runner. Local verification needs the `tori_api` host: `PLUGINS_DIR=<this repo>/extensions`, then `POST /api/extensions/reload`, exercise via Swagger (`GET /api/plugin/manga/mangapill/latest?page=1`).
