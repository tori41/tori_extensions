// JavGuru plugin for Tori API (goja host).
// Ported from tori_api/controllers/jav/javguru.go.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, cf, utils, log.
//
// Notes: images ride proxy.image with the sec-ch-ua extra param (bridge
// adds &source= and encodes the referer; Go embeds it raw — documented
// no-op). Watch resolves iframe_url (base64), follows either the ?xd=
// token or the window.cfg token assembly (host-relative bases resolved
// against the iframe URL, verbatim), then reads the no-redirect Location
// header and dispatches to the host video extractors like Go.

var JG_SEC_CH_UA = '"Chromium";v="148", "Google Chrome";v="148", "Not/A)Brand";v="99"';

function jgImage(raw) {
  if (!raw) return "";
  return proxy.image(raw, BASE_URL + "/", SOURCE_ID, "&sec-ch-ua=" + utils.encode(JG_SEC_CH_UA));
}

function jgPath(href) {
  var h = String(href || "").split("#")[0].split("?")[0];
  var m = h.match(/^[a-z]+:\/\/[^\/]+(\/.*)$/i);
  return m ? m[1] : h;
}

function jgId(href) {
  var parts = jgPath(href).replace(/^\/+|\/+$/g, "").split("/");
  if (parts.length > 0 && parts[0] !== "" && /^[+-]?\d+$/.test(parts[0])) {
    return "/" + parts[0] + "/";
  }
  return "";
}

function jgSlug(href) {
  var id = jgId(href);
  if (id !== "") return id;
  return jgPath(href);
}

function jgCards(body) {
  var out = [];
  if (!body) return out;
  load(body)("div.inside-article").each(function (i, el) {
    var img = (el.find("div.imgg a img").attr("src") || "").trim();
    if (img === "") img = (el.find("img").attr("src") || "").trim();
    var title = (el.find("h2 > a").text() || "").trim();
    var href = el.find("h2 > a").attr("href") || "";
    if (title !== "" && href !== "") {
      out.push({
        title: title, source: SOURCE_ID, img: jgImage(img),
        slug: jgSlug(href), url: href
      });
    }
  });
  return out;
}

function latest(page) {
  var p = String(page || "").trim();
  if (p === "" || p === "0") p = "1";
  return jgCards(http.get(BASE_URL + "/page/" + p + "/"));
}

function search(query, page) {
  var p = String(page || "").trim();
  if (p === "" || p === "0") p = "1";
  var q = String(query || "").split(" ").join("+");
  return jgCards(http.get(BASE_URL + "/page/" + p + "/?s=" + q));
}

function info(slug) {
  slug = String(slug || "");
  var pageUrl = BASE_URL + slug;
  var data = {
    title: "", slug: slug, img: "", url: pageUrl, year: "", rating: "N/A",
    type: "", creator: "N/A", source: SOURCE_ID, alternativeTitle: "",
    status: "", desc: "", tags: [], episodes: [],
    totalEpisodes: 0, totalPages: 0, currentPage: 0
  };
  var body = http.get(pageUrl);
  if (!body) return data;
  var doc = load(body);
  data.title = doc("h1.titl").text() || "";
  var img = (doc("div.large-screenimg img").attr("src") || "").trim();
  if (img === "") img = (doc(".large-screenshot img").attr("src") || "").trim();
  data.img = jgImage(img);
  data.year = ((doc("span.thedate").text() || "").trim().replace(/Posted: /g, ""));
  var parts = [];
  doc(".infoleft li").each(function (i, s) {
    var text = (s.text() || "").trim();
    if (text === "") return;
    var lower = text.toLowerCase();
    if (lower.indexOf("code:") >= 0 || lower.indexOf("director:") >= 0 ||
        lower.indexOf("studio:") >= 0 || lower.indexOf("label:") >= 0 ||
        lower.indexOf("actor:") >= 0 || lower.indexOf("actress:") >= 0 ||
        lower.indexOf("release date:") >= 0) {
      parts.push(text);
    }
  });
  var pText = (doc("div.wp-content p").eq(0).text() || "").trim();
  if (pText !== "") { parts.push(""); parts.push(pText); }
  data.desc = parts.join("\n");
  var studio = doc(".infoleft li:contains('Studio') a").text() || "";
  if (studio === "") studio = doc("strong:contains('Studio:')").next().text() || "";
  var actor = doc(".infoleft li:contains('Actor') a, .infoleft li:contains('Actress') a").text() || "";
  if (actor === "") actor = doc("strong:contains('Actor:')").next().text() || "";
  if (studio !== "") data.creator = studio.trim();
  else if (actor !== "") data.creator = actor.trim();
  doc(".infoleft a[rel*=tag]").each(function (i, s) {
    var t = (s.text() || "").trim();
    if (t !== "") data.tags.push({ name: t, slug: t });
  });
  data.episodes.push({
    ep: "1", title: doc("h1").text() || "", by: data.creator,
    createdAt: data.year, epId: slug, url: pageUrl
  });
  return data;
}

function jgReverse(s) {
  return String(s || "").split("").reverse().join("");
}

function jgCfgField(script, name) {
  var m = script.match(new RegExp(name + ":\\s*'([^']+)'"));
  if (m) return m[1];
  m = script.match(new RegExp(name + ':\\s*"([^"]+)"'));
  return m ? m[1] : "";
}

function jgResolve(base, ref) {
  ref = String(ref || "");
  if (/^[a-z]+:\/\//i.test(ref)) return ref;
  if (ref.indexOf("//") === 0) return String(base).split(":")[0] + ":" + ref;
  var bi = String(base).indexOf("://");
  var slash = String(base).indexOf("/", bi + 3);
  var origin = slash >= 0 ? String(base).substring(0, slash) : String(base);
  var path = slash >= 0 ? String(base).substring(slash) : "/";
  var merged;
  if (ref.charAt(0) === "/") merged = ref;
  else merged = path.substring(0, path.lastIndexOf("/") + 1) + ref;
  var parts = merged.split("/");
  var out = [];
  for (var i = 0; i < parts.length; i++) {
    if (parts[i] === ".") continue;
    if (parts[i] === "..") { if (out.length > 1) out.pop(); continue; }
    out.push(parts[i]);
  }
  return origin + out.join("/");
}

function watch(epId, slugParam) {
  var slug = String(slugParam || "");
  if (slug === "") slug = String(epId || "");
  var targetUrl = BASE_URL + slug;
  var data = {
    title: "", slug: slug, url: targetUrl, thumbnail: "",
    source: SOURCE_ID, streams: [], subtitles: []
  };
  var body = http.get(targetUrl);
  if (!body) return data;
  var doc = load(body);
  data.title = doc("h1.titl").text() || "";
  var timg = (doc("div.large-screenimg img").attr("src") || "").trim();
  if (timg === "") timg = (doc(".large-screenshot img").attr("src") || "").trim();
  data.thumbnail = jgImage(timg);
  var frames = [];
  doc("script").each(function (i, s) {
    var text = s.text() || "";
    if (text.indexOf("iframe_url") < 0) return;
    var re = /"iframe_url":"([^"]+)"/g;
    var m;
    while ((m = re.exec(text)) !== null) {
      var dec = "";
      try { dec = utils.base64Decode(m[1]); } catch (e) { dec = ""; }
      if (dec !== "") frames.push(dec);
    }
  });
  frames.forEach(function (iframeURL) {
    var finalURL = "";
    var xm = String(iframeURL).match(/[?&]xd=([^&]*)/);
    var token = xm ? xm[1] : "";
    if (token !== "") {
      finalURL = String(iframeURL).split("?")[0] + "?xr=" + jgReverse(token);
    } else {
      var fbody = http.get(iframeURL, { headers: { "Referer": BASE_URL } });
      if (!fbody) return;
      var fdoc = load(fbody);
      var script = "";
      try { script = fdoc("script:contains('window.cfg')").text() || ""; } catch (e) { script = ""; }
      if (script === "") {
        try { script = fdoc("script:contains('cfg')").text() || ""; } catch (e) { script = ""; }
      }
      var cid = jgCfgField(script, "cid");
      var cfgBase = jgCfgField(script, "base");
      var rtype = jgCfgField(script, "rtype");
      var keys = [];
      var km = script.match(/keys:\s*\[([^\]]+)\]/);
      if (km) {
        var qm = km[1].match(/'([^']+)'/g) || km[1].match(/"([^"]+)"/g) || [];
        qm.forEach(function (q) {
          keys.push(q.substring(1, q.length - 1));
        });
      }
      if (cfgBase === "" || keys.length === 0) return;
      var cdiv = null;
      try { cdiv = fdoc("#" + cid); } catch (e) { cdiv = null; }
      var tok = "";
      if (cid !== "" && cdiv) {
        keys.forEach(function (k) {
          try { tok += cdiv.attr(k) || ""; } catch (e) { /* keep */ }
        });
      }
      if (cfgBase.indexOf("http") !== 0) cfgBase = jgResolve(iframeURL, cfgBase);
      if (rtype === "") rtype = "x";
      finalURL = cfgBase + "?" + rtype + "r=" + jgReverse(tok);
    }
    if (finalURL === "") return;
    var res = http.fetch(finalURL, {
      redirect: "manual",
      headers: { "Referer": iframeURL }
    });
    if (!res || res.status === 0) return;
    var loc = (res.headers && (res.headers["location"] || res.headers["Location"])) || "";
    if (!loc) {
      if (res.headers) {
        for (var k in res.headers) {
          if (String(k).toLowerCase() === "location") { loc = res.headers[k]; break; }
        }
      }
    }
    if (loc === "") return;
    var ex = null;
    try {
      if (loc.indexOf("javclan") >= 0 || loc.indexOf("javplaya") >= 0 ||
          loc.indexOf("streamwish") >= 0 || loc.indexOf("wishembed") >= 0) {
        ex = proxy.video("javclan", loc, { referer: "https://jav.guru/" });
      } else if (loc.indexOf("turbovid") >= 0 || loc.indexOf("emturbovid") >= 0) {
        ex = proxy.video("emturbo", loc);
      } else if (loc.indexOf("maxstream") >= 0) {
        ex = proxy.video("maxstream", loc);
      } else if (loc.indexOf("streamtape") >= 0) {
        ex = proxy.video("streamtape", loc);
      } else if (loc.indexOf("streamhihi") >= 0 || loc.indexOf("charles") >= 0 || loc.indexOf("playmogo") >= 0) {
        ex = proxy.video("streamhihi", loc);
      }
    } catch (e) { ex = null; }
    ((ex && ex.source) || []).forEach(function (v) {
      data.streams.push({
        url: v.url || "", name: v.name || "",
        quality: v.quality || "", type: v.type || ""
      });
    });
    ((ex && ex.subtitle) || []).forEach(function (st) {
      data.subtitles.push({
        name: st.name || "", url: st.url || "", lang: st.lang || ""
      });
    });
  });
  return data;
}

function jgSlugify(text) {
  return String(text || "").toLowerCase().trim()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

function jgFirst(v) {
  if (v === undefined || v === null) return "";
  if (Array.isArray(v)) return v.length > 0 ? String(v[0]) : "";
  return String(v);
}

function filterValues() {
  return [
    {
      name: "Categories", key: "category", type: "select",
      values: [
        { name: "Any", slug: "0" },
        { name: "1080p", slug: "1080p" },
        { name: "4K", slug: "4k" },
        { name: "Amateur", slug: "amateur" },
        { name: "Blog", slug: "blog" },
        { name: "Decensored", slug: "decensored" },
        { name: "English subbed JAV", slug: "english-subbed" },
        { name: "FC2", slug: "fc2" },
        { name: "HD", slug: "hd" },
        { name: "Idol", slug: "idol" },
        { name: "JAV", slug: "jav" },
        { name: "LEGACY", slug: "legacy" },
        { name: "UNCENSORED", slug: "jav-uncensored" },
        { name: "VR AV", slug: "vr-av" }
      ]
    },
    { name: "Tags (comma-separated, e.g. anal, big-tits)", key: "tags", placeholder: "e.g. anal, big-tits", type: "input" },
    { name: "Actress", key: "actress", placeholder: "e.g. Miku Abeno", type: "input" },
    { name: "Actor", key: "actor", placeholder: "e.g. Kenji", type: "input" },
    { name: "Studio", key: "studio", placeholder: "e.g. S-Cute", type: "input" },
    { name: "Maker", key: "maker", placeholder: "e.g. Idea Pocket", type: "input" }
  ];
}

function filter(query, page, params) {
  var p = String(page || "").trim();
  if (p === "" || p === "0") p = "1";
  var pageInt = parseInt(p, 10);
  if (isNaN(pageInt)) pageInt = 0;
  params = params || {};
  var tagsInput = jgFirst(params.tags);
  var category = jgFirst(params.category);
  var actress = jgFirst(params.actress);
  var actor = jgFirst(params.actor);
  var studio = jgFirst(params.studio);
  var maker = jgFirst(params.maker);
  var targetURL = "";
  if (tagsInput !== "") {
    var slugs = [];
    tagsInput.split(",").forEach(function (t) {
      var s = jgSlugify(t);
      if (s !== "") slugs.push(s);
    });
    if (slugs.length > 0) {
      targetURL = BASE_URL + "/tag/" + slugs.join("+") + "/";
      if (pageInt > 1) targetURL += "page/" + pageInt + "/";
    }
  }
  if (targetURL === "" && category !== "" && category !== "0" && category !== "any") {
    targetURL = BASE_URL + "/category/" + category + "/";
    if (pageInt > 1) targetURL += "page/" + pageInt + "/";
  }
  if (targetURL === "" && actress !== "") {
    targetURL = BASE_URL + "/actress/" + jgSlugify(actress) + "/";
    if (pageInt > 1) targetURL += "page/" + pageInt + "/";
  }
  if (targetURL === "" && actor !== "") {
    targetURL = BASE_URL + "/actor/" + jgSlugify(actor) + "/";
    if (pageInt > 1) targetURL += "page/" + pageInt + "/";
  }
  if (targetURL === "" && studio !== "") {
    targetURL = BASE_URL + "/studio/" + jgSlugify(studio) + "/";
    if (pageInt > 1) targetURL += "page/" + pageInt + "/";
  }
  if (targetURL === "" && maker !== "") {
    targetURL = BASE_URL + "/maker/" + jgSlugify(maker) + "/";
    if (pageInt > 1) targetURL += "page/" + pageInt + "/";
  }
  if (targetURL === "") targetURL = BASE_URL + "/page/" + pageInt + "/";
  var body = http.get(targetURL);
  var out = [];
  if (!body) return out;
  load(body)("div.inside-article").each(function (i, el) {
    if ((el.text() || "").indexOf("nothing found") >= 0) return;
    var img = (el.find("div.imgg a img").attr("src") || "").trim();
    if (img === "") img = (el.find("img").attr("src") || "").trim();
    var title = (el.find("h2 > a").text() || "").trim();
    if (title === "") title = (el.find("h2").text() || "").trim();
    var href = el.find("h2 > a").attr("href") || "";
    if (href === "") href = el.find("a").attr("href") || "";
    if (title !== "" && href !== "") {
      out.push({
        title: title, source: SOURCE_ID, img: jgImage(img),
        slug: jgSlug(href), url: href
      });
    }
  });
  return out;
}
