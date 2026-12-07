// Naisho plugin for Tori API (goja host).
// Ported from keiyoushi/extensions-source src/all/naisho (Naisho.kt/Dto.kt/Filters.kt).
// English-only port: every list query is forced to lang=gb, no Language filter.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, utils, log.
//
// Notes: lists are Livewire-driven. The /g page only carries a wire:snapshot
// + x-init __lazyLoad token; items come from POSTing to script[data-update-uri]
// with {_token, components:[{snapshot, updates:{}, calls:[...]}]}. Pagination
// is a stateful chain (openGrid -> loadMore) replayed inside each call.
// The host creates a fresh HTTP client per request (no cookie jar), so the
// session cookies from the GET are forwarded explicitly as a Cookie header.
// Details (/g/<slug>) and reader (/g/<slug>/1) pages are plain HTML.

var NA_TAG_RE = /^-?(artist|character|cosplayer|female|group|language|location|male|mixed|other|parody|reclass|temp):.+/;

function naHtmlDecode(s) {
  return String(s || "")
    .split("&#039;").join("'").split("&#x27;").join("'").split("&#39;").join("'")
    .split("&quot;").join('"').split("&amp;").join("&")
    .split("&lt;").join("<").split("&gt;").join(">");
}

function naAbsUrl(href, pageUrl) {
  href = String(href || "").trim();
  if (href === "") return "";
  if (/^https?:\/\//i.test(href)) return href;
  if (href.indexOf("//") === 0) return "https:" + href;
  if (href.charAt(0) === "/") return BASE_URL + href;
  var m = String(pageUrl || "").match(/^(https?:\/\/[^\/]+)/);
  var origin = m ? m[1] : BASE_URL;
  return origin + "/" + href;
}

function naSlugTitle(slug) {
  var parts = String(slug || "").split("/");
  var seg = "";
  for (var i = parts.length - 1; i >= 0; i--) {
    if (parts[i] !== "") { seg = parts[i]; break; }
  }
  seg = seg.replace(/[-_]+/g, " ").trim();
  if (seg === "") return "";
  var words = seg.split(/\s+/);
  for (var j = 0; j < words.length; j++) {
    if (words[j].length > 0) words[j] = words[j].charAt(0).toUpperCase() + words[j].slice(1);
  }
  return words.join(" ");
}

function naSplit(v) {
  var out = [];
  if (v === undefined || v === null) return out;
  var arr = Array.isArray(v) ? v : String(v).split(",");
  for (var i = 0; i < arr.length; i++) {
    var s = String(arr[i]).trim();
    if (s !== "") out.push(s);
  }
  return out;
}

function naCookies(headers) {
  var raw = "";
  if (headers) {
    for (var k in headers) {
      if (String(k).toLowerCase() === "set-cookie" && headers[k]) { raw = String(headers[k]); break; }
    }
  }
  if (raw === "") return "";
  var parts = raw.split("\n");
  var out = [];
  for (var i = 0; i < parts.length; i++) {
    var seg = parts[i].split(";")[0].trim();
    if (seg !== "" && seg.indexOf("=") > 0) out.push(seg);
  }
  return out.join("; ");
}

function naPostGrid(update, token, cookie, pageUrl, snapshot, method, params) {
  var payload = JSON.stringify({
    _token: token,
    components: [{ snapshot: snapshot, updates: {}, calls: [{ method: method, params: params, metadata: { island: null } }] }]
  });
  var headers = {
    "Content-Type": "application/json",
    "Accept": "application/json, text/html",
    "X-Requested-With": "XMLHttpRequest",
    "X-Livewire": "1",
    "Referer": pageUrl,
    "Origin": BASE_URL
  };
  if (cookie !== "") headers["Cookie"] = cookie;
  var body = "";
  try {
    body = http.post(update, payload, { headers: headers });
  } catch (e) {
    return null;
  }
  if (!body) return null;
  var parsed = null;
  try { parsed = JSON.parse(body); } catch (e) { return null; }
  var comps = (parsed && parsed.components) || [];
  if (comps.length === 0) return null;
  return comps[0];
}

function naGridResult(comp) {
  if (!comp || !comp.effects) return null;
  var dispatches = comp.effects.dispatches || [];
  var posts = null;
  for (var i = 0; i < dispatches.length; i++) {
    if (dispatches[i] && dispatches[i].name === "posts-loaded") {
      posts = (dispatches[i].params && dispatches[i].params.items) || [];
      break;
    }
  }
  if (posts === null) {
    var msg = "";
    for (var j = 0; j < dispatches.length; j++) {
      if (dispatches[j] && dispatches[j].name === "toast" && dispatches[j].params) {
        try { msg = String(dispatches[j].params.message || ""); } catch (e) { msg = ""; }
      }
    }
    try { log.info("[naisho] grid call without posts-loaded: " + msg); } catch (e) {}
    return null;
  }
  var hasMore = false;
  try {
    var snap = JSON.parse(comp.snapshot || "{}");
    hasMore = !!((snap.data || {}).hasMore);
  } catch (e) { hasMore = false; }
  return { snapshot: comp.snapshot || "", posts: posts, hasMore: hasMore };
}

function naOpenGrid(pageUrl) {
  var res = null;
  try { res = http.fetch(pageUrl); } catch (e) { res = null; }
  if (!res || !res.body) {
    var b = "";
    try { b = http.get(pageUrl); } catch (e2) { b = ""; }
    if (!b) return null;
    res = { status: 200, headers: {}, body: b };
  }
  var body = res.body || "";
  var cookie = naCookies(res.headers || {});
  var update = "", token = "", snapRaw = "", xinit = "";
  var tagMatch = body.match(/<[^>]*wire:name="post-grid"[^>]*>/);
  if (tagMatch) {
    var tag = tagMatch[0];
    var sm = tag.match(/wire:snapshot="([^"]*)"/);
    if (sm) snapRaw = naHtmlDecode(sm[1]);
    var xm = tag.match(/x-init="([^"]*)"/);
    if (xm) xinit = naHtmlDecode(xm[1]);
  }
  var um = body.match(/<script[^>]*data-update-uri="([^"]+)"/);
  if (um) update = um[1];
  var cm = body.match(/<script[^>]*data-csrf="([^"]+)"/);
  if (cm) token = cm[1];
  if (update === "" || token === "" || snapRaw === "" || xinit === "") {
    try {
      var doc = load(body);
      if (update === "") {
        doc("script[data-update-uri]").each(function (i, el) {
          if (update === "") update = el.attr("data-update-uri") || "";
          if (token === "") token = el.attr("data-csrf") || "";
        });
      }
      if (snapRaw === "") {
        doc("div").each(function (i, el) {
          if (snapRaw !== "") return;
          var nm = "";
          try { nm = el.attr("wire:name") || ""; } catch (e) { nm = ""; }
          if (nm === "post-grid") {
            try { snapRaw = naHtmlDecode(el.attr("wire:snapshot") || ""); } catch (e) { snapRaw = ""; }
            try { xinit = naHtmlDecode(el.attr("x-init") || ""); } catch (e) { xinit = ""; }
          }
        });
      }
    } catch (e) { return null; }
  }
  if (update === "" || token === "" || snapRaw === "" || xinit === "") return null;
  update = naAbsUrl(update, pageUrl);
  var lazy = "";
  var lm = xinit.match(/__lazyLoad\('([^']+)'\)/);
  if (lm) {
    lazy = lm[1];
  } else {
    var lm2 = xinit.match(/__lazyLoad\((?:&#0?39;|')([^'&]+)/);
    if (lm2) lazy = naHtmlDecode(lm2[1]);
  }
  if (lazy === "") return null;
  var comp = naPostGrid(update, token, cookie, pageUrl, snapRaw, "__lazyLoad", [lazy]);
  if (!comp) return null;
  var r = naGridResult(comp);
  if (!r) return null;
  return { update: update, token: token, cookie: cookie, snapshot: r.snapshot, posts: r.posts, hasMore: r.hasMore, page: 1 };
}

function naLoadMore(state, pageUrl) {
  var comp = naPostGrid(state.update, state.token, state.cookie, pageUrl, state.snapshot, "loadMore", []);
  if (!comp) return null;
  var r = naGridResult(comp);
  if (!r) return null;
  return { update: state.update, token: state.token, cookie: state.cookie, snapshot: r.snapshot, posts: r.posts, hasMore: r.hasMore, page: state.page + 1 };
}

function naMapPost(p) {
  var slug = String((p && p.slug) || "");
  var name = (p && p.name) || "";
  var cover = (p && p.cover) || "";
  return {
    title: String(name),
    img: proxy.image(cover, BASE_URL + "/"),
    slug: "/g/" + slug,
    source: SOURCE_ID,
    url: BASE_URL + "/g/" + slug
  };
}

function naGrid(pageUrl, page) {
  var n = parseInt(page, 10);
  if (isNaN(n) || n < 1) n = 1;
  var state = naOpenGrid(pageUrl);
  if (!state) return [];
  while (state.page < n) {
    if (!state.hasMore) return [];
    var next = naLoadMore(state, pageUrl);
    if (!next) return [];
    state = next;
  }
  var out = [];
  for (var i = 0; i < state.posts.length; i++) out.push(naMapPost(state.posts[i]));
  return out;
}

function naGridUrl(searchText, cats, tags) {
  var parts = ["lang=gb"];
  var t = String(searchText || "").trim();
  if (t !== "") {
    if (NA_TAG_RE.test(t)) {
      tags.push(t);
    } else {
      parts.push("search=" + utils.encode(t));
    }
  }
  for (var i = 0; i < cats.length; i++) {
    parts.push("cats[" + i + "]=" + utils.encode(String(cats[i])));
  }
  for (var j = 0; j < tags.length; j++) {
    var tg = String(tags[j]).trim();
    if (tg === "") continue;
    var ex = tg.charAt(0) === "-" ? "1" : "0";
    var nm = ex === "1" ? tg.slice(1).trim() : tg;
    if (nm === "") continue;
    parts.push("tags[" + j + "][name]=" + utils.encode(nm));
    parts.push("tags[" + j + "][excluded]=" + ex);
  }
  return BASE_URL + "/g?" + parts.join("&");
}

function latest(page) {
  return naGrid(BASE_URL + "/g?lang=gb", page);
}

function search(query, page) {
  return naGrid(naGridUrl(query, [], []), page);
}

var NA_CATS = [
  "Doujinshi", "Manga", "Artist CG", "Game CG", "Western",
  "Non-H", "Image Set", "Cosplay", "Misc", "Asian Porn"
];

function filterValues() {
  var cats = [];
  for (var i = 0; i < NA_CATS.length; i++) {
    cats.push({ name: NA_CATS[i], slug: String(i + 1) });
  }
  return [
    {
      name: "Categories",
      key: "cats",
      type: "multi-select-checkbox",
      values: cats
    },
    {
      name: "Tags (namespace:name, comma separated, - prefix excludes)",
      key: "tags",
      placeholder: "female:glasses, -male:yaoi",
      type: "input"
    }
  ];
}

function filter(q, page, params) {
  params = params || {};
  var cats = naSplit(params.cats);
  var tags = naSplit(params.tags);
  return naGrid(naGridUrl(q, cats, tags), page);
}

function naNormInfoSlug(slug) {
  slug = String(slug || "").trim();
  if (slug === "") return "";
  if (slug.indexOf("/g/") !== 0) {
    slug = slug.replace(/^\/+/, "");
    if (slug.indexOf("g/") === 0) slug = "/" + slug;
    else slug = "/g/" + slug;
  }
  return slug.replace(/\/+$/, "");
}

function info(slug) {
  slug = naNormInfoSlug(slug);
  var pageUrl = BASE_URL + slug;
  var fallback = naSlugTitle(slug);
  if (fallback === "") fallback = "Naisho";
  var data = {
    title: fallback, img: "", desc: "", slug: slug, source: SOURCE_ID,
    alternativeTitle: "", year: "", status: "Completed", type: "", url: pageUrl,
    rating: "N/A", artists: [], country: "", tags: [], chapters: [],
    totalChapters: 0, totalPages: 0, currentPage: 0
  };
  if (slug === "") return data;
  var body = "";
  try { body = http.get(pageUrl); } catch (e) { body = ""; }
  if (!body) return data;
  var doc = null;
  try { doc = load(body); } catch (e) { return data; }
  try {
    doc("article header h1").each(function (i, el) {
      if (i === 0) {
        var t = (el.text() || "").trim();
        if (t !== "") data.title = t;
      }
    });
    doc("article header span").each(function (i, el) {
      if (i === 0) {
        var t = (el.text() || "").trim();
        if (t !== "" && t !== data.title) data.alternativeTitle = t;
      }
    });
    doc("article section img").each(function (i, el) {
      if (i === 0) data.img = proxy.image(el.attr("src") || "", BASE_URL + "/");
    });
    var rows = {};
    var order = [];
    doc("article div.flex-wrap").each(function (i, el) {
      var label = "";
      try { label = (el.find("span").first().text() || "").trim(); } catch (e) { label = ""; }
      if (label === "") return;
      var vals = [];
      try {
        el.find("button").each(function (j, b) {
          var v = (b.text() || "").trim();
          if (v !== "") vals.push(v);
        });
      } catch (e) {}
      if (vals.length === 0) return;
      if (!rows[label]) { rows[label] = []; order.push(label); }
      for (var k = 0; k < vals.length; k++) rows[label].push(vals[k]);
    });
    var groups = { Artist: [], Group: [], Category: [], Language: [] };
    for (var ri = 0; ri < order.length; ri++) {
      var key = order[ri];
      if (groups[key] !== undefined) groups[key] = rows[key];
    }
    var genre = [];
    for (var gi = 0; gi < order.length; gi++) {
      var ns = order[gi];
      if (ns === "Category" || ns === "Language") continue;
      for (var vi = 0; vi < rows[ns].length; vi++) {
        genre.push(String(ns).toLowerCase() + ":" + rows[ns][vi]);
      }
    }
    for (var ti = 0; ti < genre.length; ti++) {
      data.tags.push({ name: genre[ti], slug: genre[ti] });
    }
    var names = groups["Artist"].length > 0 ? groups["Artist"] : groups["Group"];
    for (var ai = 0; ai < names.length; ai++) {
      data.artists.push({ name: names[ai], slug: names[ai] });
    }
    if (groups["Group"].length > 0 && groups["Artist"].length > 0) {
      for (var gi2 = 0; gi2 < groups["Group"].length; gi2++) {
        data.artists.push({ name: groups["Group"][gi2], slug: groups["Group"][gi2] });
      }
    }
    var langs = groups["Language"];
    if (langs.length > 0) data.country = langs.join(", ");
    var date = "";
    try {
      date = doc("article time").first().attr("datetime") || "";
      if (date === "") date = (doc("article time").first().text() || "").trim();
    } catch (e) { date = ""; }
    data.year = String(date || "").trim();
    var pages = "";
    if (rows["Pages"] && rows["Pages"].length > 0) {
      pages = rows["Pages"][0];
    } else {
      try {
        doc("article span").each(function (i, el) {
          if (pages !== "") return;
          var t = (el.text() || "").trim();
          if (t === "Pages") {
            try { pages = (el.next().text() || "").trim(); } catch (e) { pages = ""; }
          }
        });
      } catch (e) {}
    }
    var desc = "";
    if (groups["Category"].length > 0) desc += "Category: " + groups["Category"].join(", ");
    if (langs.length > 0) desc += (desc !== "" ? "\n" : "") + "Language: " + langs.join(", ");
    if (pages !== "") desc += (desc !== "" ? "\n" : "") + "Pages: " + pages;
    if (data.year !== "") desc += (desc !== "" ? "\n" : "") + "Date: " + data.year;
    if (data.alternativeTitle !== "") desc += (desc !== "" ? "\n\n" : "") + "Alternative Title:\n" + data.alternativeTitle;
    data.desc = desc;
    var chId = slug + "/1";
    data.chapters.push({
      ch: "1", title: "", by: "",
      createdAt: data.year, chId: chId, url: BASE_URL + chId
    });
    data.totalChapters = 1;
  } catch (e) {
    try { log.info("[naisho] info parse: " + String((e && e.message) || e)); } catch (e2) {}
  }
  return data;
}

function naReadUrl(chId, slug) {
  var c = String(chId === undefined || chId === null ? "" : chId);
  if (c.indexOf("/g/") === 0) return BASE_URL + c;
  if (/^https?:\/\//i.test(c)) return c;
  var s = naNormInfoSlug(slug);
  if (s === "") {
    if (c === "") return BASE_URL + "/g";
    return BASE_URL + (c.charAt(0) === "/" ? c : "/g/" + c.replace(/^\/+/, ""));
  }
  if (c === "" || c === "1") return BASE_URL + s + "/1";
  return BASE_URL + s + "/" + c.replace(/^\/+/, "");
}

function read(chId, slug) {
  slug = naNormInfoSlug(slug);
  var pageUrl = naReadUrl(chId, slug);
  var fallback = naSlugTitle(slug);
  if (fallback === "") {
    fallback = String(chId || "").trim() !== "" ? "Chapter " + String(chId).trim() : "Naisho";
  }
  var data = {
    title: fallback, slug: slug, ch: "1", url: pageUrl,
    source: SOURCE_ID, prev: null, next: null, read: []
  };
  var body = "";
  try { body = http.get(pageUrl); } catch (e) { body = ""; }
  if (!body) return data;
  try {
    var tm = body.match(/<title>([\s\S]*?)<\/title>/i);
    if (tm) {
      var t = naHtmlDecode(tm[1]).replace(/<[^>]*>/g, "").trim()
        .replace(/^Read\s+/i, "").replace(/\s*[-|–—]\s*Naisho\s*$/i, "").trim();
      if (t !== "") data.title = t;
    }
  } catch (e) {}
  var inner = "";
  try {
    var pm = body.match(/pages:\s*JSON\.parse\('([^']*)'\)/);
    if (pm) inner = pm[1];
  } catch (e) { inner = ""; }
  if (inner === "") return data;
  var pages = null;
  try {
    var step1 = JSON.parse('"' + inner + '"');
    pages = JSON.parse(step1);
  } catch (e1) {
    try {
      pages = JSON.parse(inner.split("\\u0022").join('"').split("\\/").join("/"));
    } catch (e2) { pages = null; }
  }
  if (!pages || !Array.isArray(pages)) return data;
  for (var i = 0; i < pages.length; i++) {
    var src = (pages[i] && pages[i].src) || "";
    if (src === "") continue;
    data.read.push({ img: proxy.image(src, BASE_URL + "/"), readId: String(i + 1) });
  }
  return data;
}
