// HDoujin plugin for Tori API (goja host).
// Ported from tori_api/controllers/douj/hdoujin.go.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log, cf.
//
// Notes: JSON APIs under https://api.hdoujin.org/books. Every request sends
// Referer/Origin headers verbatim; the Cloudflare session cookie is
// auto-injected by the bridge (explicit Cookie would win, so none is set).
// search/filter terms mirror Go url.QueryEscape (space -> "+") via
// hdQueryEscape. Read uses id-or-slug (chId) in two steps: POST detail, pick
// quality 1280>1600>0>980>780, then GET data; cf.clearance() supplies the
// ?crt= token exactly like Go's clearance lookup.

var HD_API = "https://api.hdoujin.org/books";

function hdHeaders() {
  return { headers: { "Referer": BASE_URL + "/", "Origin": BASE_URL } };
}

// Mirrors Go url.QueryEscape for the shapes we build (space -> "+").
function hdQueryEscape(s) {
  return utils.encode(String(s)).split("%20").join("+");
}

function hdImg(path, withOrigin) {
  if (withOrigin) return proxy.image(path || "", BASE_URL + "/", "hdoujin", "&origin=" + BASE_URL);
  return proxy.image(path || "", BASE_URL + "/", "hdoujin");
}

function hdEntries(body) {
  if (!body) return null;
  var parsed;
  try {
    parsed = JSON.parse(body);
  } catch (e) {
    return null;
  }
  return (parsed && parsed.entries) || [];
}

function hdCards(entries, withOrigin) {
  var out = [];
  (entries || []).forEach(function (e) {
    var slug = (e.id !== undefined && e.id !== null ? e.id : "") + "/" + (e.key || "");
    out.push({
      title: e.title || "",
      source: SOURCE_ID,
      img: hdImg(e.thumbnail && e.thumbnail.path, withOrigin),
      slug: slug,
      url: BASE_URL + "/g/" + slug
    });
  });
  return out;
}

function hdCollectTags(tags, ns) {
  var out = [];
  (tags || []).forEach(function (t) {
    if (t.namespace === ns) {
      var n = t.name || "";
      if (ns === 8) n += " \u2642";
      if (ns === 9) n += " \u2640";
      out.push(n);
    }
  });
  return out;
}

function hdDesc(d) {
  var s = "";
  var circles = hdCollectTags(d.tags, 2);
  if (circles.length > 0) s += "Circles: " + circles.join(", ") + "\n";
  var uploaders = hdCollectTags(d.tags, 7);
  if (uploaders.length > 0) s += "Uploaders: " + uploaders.join(", ") + "\n";
  var parodies = hdCollectTags(d.tags, 3);
  if (parodies.length > 0) s += "Parodies: " + parodies.join(", ") + "\n";
  var characters = hdCollectTags(d.tags, 5);
  if (characters.length > 0) s += "Characters: " + characters.join(", ") + "\n";
  var languages = hdCollectTags(d.tags, 11);
  if (languages.length > 0) s += "Languages: " + languages.join(", ") + "\n";
  s += "Pages: " + (((d.thumbnails && d.thumbnails.entries) || []).length) + "\n";
  if (d.subtitle) s += "\nAlternative Title: " + d.subtitle;
  return s;
}

function hdPickQuality(d) {
  if (!d) return null;
  var order = ["1280", "1600", "0", "980", "780"];
  for (var i = 0; i < order.length; i++) {
    var k = d[order[i]];
    if (k && k.id !== undefined && k.id !== null && k.key !== undefined && k.key !== null) {
      return { id: k.id, key: k.key, q: order[i] };
    }
  }
  return null;
}

function hdPage(p) {
  return (p === undefined || p === null || p === "") ? "1" : String(p);
}

function hdSumList(v) {
  var list = [];
  if (Array.isArray(v)) list = v;
  else if (v !== undefined && v !== null && String(v) !== "") list = [v];
  var sum = 0;
  list.forEach(function (x) {
    var n = parseInt(x, 10);
    if (!isNaN(n)) sum += n;
  });
  return sum;
}

function latest(page, sort, limit) {
  var body = http.get(HD_API + "?lang=2&page=" + hdPage(page), hdHeaders());
  var entries = hdEntries(body);
  if (entries === null) return null;
  return hdCards(entries, true);
}

function search(q, page, sort, limit) {
  var terms = hdQueryEscape('title:"' + String(q || "") + '"');
  var body = http.get(HD_API + "?page=" + hdPage(page) + "&s=" + terms, hdHeaders());
  var entries = hdEntries(body);
  if (entries === null) return null;
  return hdCards(entries, false);
}

function info(slug, page, limit) {
  slug = String(slug || "");
  var body = http.get(HD_API + "/detail/" + slug, hdHeaders());
  if (!body) return null;
  var d;
  try {
    d = JSON.parse(body);
  } catch (e) {
    return null;
  }
  if (!d) return null;
  var thumbs = d.thumbnails || {};
  var data = {
    title: d.title || "",
    img: hdImg((thumbs.base || "") + ((thumbs.main && thumbs.main.path) || ""), true),
    desc: hdDesc(d),
    slug: slug,
    source: SOURCE_ID,
    alternativeTitle: "",
    year: "",
    status: "Completed",
    type: "",
    url: BASE_URL + "/g/" + slug,
    rating: "",
    artists: [],
    country: "",
    tags: [],
    chapters: [],
    totalChapters: 0,
    totalPages: 0,
    currentPage: 0
  };
  (d.tags || []).forEach(function (t) {
    if (t.namespace === 1) data.artists.push({ name: t.name || "", slug: t.name || "" });
    else data.tags.push({ name: t.name || "", slug: t.name || "" });
  });
  if (String(slug).split("/").length >= 2) {
    data.chapters.push({
      ch: "1", title: "", by: "", createdAt: "",
      chId: d.id + "/" + d.key,
      url: BASE_URL + "/g/" + d.id + "/" + d.key
    });
  }
  return data;
}

function read(id, slug) {
  slug = String(slug || "");
  var chId = (id === undefined || id === null || id === "") ? slug : String(id);
  var data = {
    title: "", slug: slug, ch: "1", source: SOURCE_ID,
    url: BASE_URL + "/g/" + slug, prev: null, next: null, read: []
  };
  var parts = chId.split("/");
  if (parts.length < 2) return data;
  var clearance = "";
  try {
    clearance = cf.clearance() || "";
  } catch (e) {
    clearance = "";
  }
  var detailUrl = HD_API + "/detail/" + parts[0] + "/" + parts[1];
  if (clearance !== "") detailUrl += "?crt=" + utils.encode(clearance);
  var dbody = http.post(detailUrl, hdHeaders());
  if (!dbody) return null;
  var dd;
  try {
    dd = JSON.parse(dbody);
  } catch (e) {
    return null;
  }
  var pick = hdPickQuality(dd && dd.data);
  if (!pick) return data;
  var dataUrl = HD_API + "/data/" + parts[0] + "/" + parts[1] + "/" + pick.id + "/" + pick.key + "/" + pick.q;
  if (clearance !== "") dataUrl += "?crt=" + utils.encode(clearance);
  var ibody = http.get(dataUrl, hdHeaders());
  if (!ibody) return data;
  var imgs;
  try {
    imgs = JSON.parse(ibody);
  } catch (e) {
    return data;
  }
  var entries = (imgs && imgs.entries) || [];
  if (!entries.length) return data;
  var base = imgs.base || "";
  entries.forEach(function (e, i) {
    data.read.push({
      img: hdImg(base + (e.path || "") + "?w=" + pick.q, true),
      readId: String(i + 1)
    });
  });
  return data;
}

function hdStrList(v) {
  if (v === undefined || v === null) return [];
  if (Array.isArray(v)) {
    return v.map(function (x) { return String(x).trim(); }).filter(function (x) { return x !== ""; });
  }
  var s = String(v).trim();
  return s === "" ? [] : [s];
}

function filterValues() {
  return [{"name":"Search","key":"s","placeholder":"Search galleries...","type":"input"},{"name":"Sort by","key":"sort","type":"select","values":[{"name":"Date","slug":"0"},{"name":"Title","slug":"2"},{"name":"Pages","slug":"3"},{"name":"Views","slug":"8"},{"name":"Favourites","slug":"9"},{"name":"Popular This Week","slug":"popular"}]},{"name":"Categories","key":"cat","type":"multi-select-checkbox","values":[{"name":"Manga","slug":"2"},{"name":"Doujinshi","slug":"4"},{"name":"Illustration","slug":"8"}]},{"name":"\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500","key":"","type":"separator"},{"name":"Tags","key":"tag","placeholder":"Separate with commas (,)","type":"input"},{"name":"Male Tags","key":"male","placeholder":"Separate with commas (,)","type":"input"},{"name":"Female Tags","key":"female","placeholder":"Separate with commas (,)","type":"input"},{"name":"Mixed Tags","key":"mixed","placeholder":"Separate with commas (,)","type":"input"},{"name":"Other Tags","key":"other","placeholder":"Separate with commas (,)","type":"input"},{"name":"\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500","key":"","type":"separator"},{"name":"Artists","key":"artist","placeholder":"Separate with commas (,)","type":"input"},{"name":"Parodies","key":"parody","placeholder":"Separate with commas (,)","type":"input"},{"name":"Characters","key":"character","placeholder":"Separate with commas (,)","type":"input"},{"name":"\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500","key":"","type":"separator"},{"name":"Uploader","key":"reason","placeholder":"Separate with commas (,)","type":"input"},{"name":"Circles","key":"circle","placeholder":"Separate with commas (,)","type":"input"},{"name":"Languages","key":"lang","type":"multi-select-checkbox","values":[{"name":"English","slug":"2"},{"name":"Japanese","slug":"4"},{"name":"Chinese","slug":"8"},{"name":"Korean","slug":"16"}]},{"name":"\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500","key":"","type":"separator"},{"name":"Other Languages","key":"language","placeholder":"e.g. spanish, french, portuguese","type":"input"},{"name":"\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500","key":"","type":"separator"},{"name":"Pages","key":"pages","placeholder":"e.g. >20","type":"input"}];
}

function filter(q, page, params) {
  params = params || {};
  var terms = [];
  var sort = (params.sort !== undefined && params.sort !== null) ? String(params.sort) : "";
  var sortParam = "";
  if (sort === "popular") sortParam = "8";
  else if (sort === "2" || sort === "3" || sort === "8" || sort === "9") sortParam = sort;
  var langVal = hdSumList(params.lang);
  var catVal = hdSumList(params.cat);
  var keys = ["tag", "male", "female", "mixed", "other", "artist", "parody", "character", "reason", "circle", "language", "pages"];
  keys.forEach(function (key) {
    var val = params[key];
    if (val === undefined || val === null || String(val) === "") return;
    var filtered = [];
    String(val).split(",").forEach(function (t) {
      t = t.trim();
      if (t !== "") filtered.push(t);
    });
    if (!filtered.length) return;
    var joined = filtered.join(",");
    if (key === "pages") terms.push("pages:" + joined);
    else terms.push(key + ':"' + joined + '"');
  });
  var sq = (params.s !== undefined && params.s !== null && String(params.s) !== "") ? String(params.s) : String(q || "");
  if (sq !== "") terms.push('title:"' + sq + '"');
  var apiUrl = HD_API + "?page=" + hdPage(page);
  if (sortParam !== "") apiUrl += "&sort=" + sortParam;
  if (langVal > 0) apiUrl += "&lang=" + langVal;
  if (catVal > 0) apiUrl += "&cat=" + catVal;
  if (terms.length > 0) apiUrl += "&s=" + hdQueryEscape(terms.join(" "));
  var body = http.get(apiUrl, hdHeaders());
  var entries = hdEntries(body);
  if (entries === null) return null;
  return hdCards(entries, false);
}
