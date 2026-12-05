// Eahentai plugin for Tori API (goja host).
// Ported from tori_api/controllers/douj/eahentai.go.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Notes: pure JSON API (https://eahentai.com/api); slugs are album IDs.
// Images are raw i.eahentai.com concatenations (Go embeds them unproxied).
// filter reads raw s/order params (Go does not encode them); search encodes s
// Mirrors Go url.QueryEscape for query words (space -> "+").
function eaQueryEscape(s) {
  return utils.encode(String(s)).split("%20").join("+");
}

var EA_API = "https://eahentai.com/api";
var EA_IMG = "https://i.eahentai.com/file/ea-gallery/";

function eahDaysIn(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function eahRelative(dateStr) {
  if (!dateStr) return "";
  var s = String(dateStr).trim();
  var t;
  if (/^\d+$/.test(s)) {
    var n = parseInt(s, 10);
    t = s.length === 13 ? n : n * 1000;
  } else {
    var dm = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (dm) {
      // Go tries US MM/DD/YYYY first (as UTC), then European DD/MM/YYYY.
      var a = parseInt(dm[1], 10), b = parseInt(dm[2], 10), yr = parseInt(dm[3], 10);
      if (a >= 1 && a <= 12 && b >= 1 && b <= eahDaysIn(yr, a)) t = Date.UTC(yr, a - 1, b);
      else if (b >= 1 && b <= 12 && a >= 1 && a <= eahDaysIn(yr, b)) t = Date.UTC(yr, b - 1, a);
      else return s;
    } else if (s.indexOf("/") >= 0) {
      return s; // Go has no other slash layouts — verbatim
    } else {
      t = Date.parse(s);
      if (!isNaN(t)) {
        // TZ-less datetimes: Go parses as UTC, Date.parse as local.
        var m2 = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?\s*([Zz]|[+-]\d{2}:?\d{2})?$/);
        if (m2 && !m2[7]) {
          t = Date.UTC(parseInt(m2[1], 10), parseInt(m2[2], 10) - 1, parseInt(m2[3], 10),
            parseInt(m2[4], 10), parseInt(m2[5], 10), parseInt(m2[6] || "0", 10));
        }
      } else return s;
    }
    if (isNaN(t)) return s;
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

function eahLatestUrl(page) {
  var p = parseInt(page, 10);
  if (isNaN(p)) p = 0;
  return EA_API + "/image/popular/?page=" + (p - 1) + "&take=14&orderby=views_daily";
}

function eahSearchUrl(q, page) {
  var p = parseInt(page, 10);
  if (isNaN(p)) p = 0;
  return EA_API + "/image/search/?type=gallery&q=" + eaQueryEscape(q) + "&take=14&page=" + (p - 1) + "&orderby=views_alltime";
}

function eahCards(items) {
  var out = [];
  (items || []).forEach(function (item) {
    var id = (item.albumID !== undefined && item.albumID !== null) ? String(item.albumID) : "";
    out.push({
      title: item.title || "",
      img: EA_IMG + (item.thumbnailUri || ""),
      source: SOURCE_ID,
      slug: id,
      url: BASE_URL + "/a/" + id
    });
  });
  return out;
}

function latest(page, sort, limit) {
  var body = http.get(eahLatestUrl(page));
  if (!body) return null;
  var arr;
  try {
    arr = JSON.parse(body);
  } catch (e) {
    return null;
  }
  return eahCards(arr);
}

function search(q, page, sort, limit) {
  var body = http.get(eahSearchUrl(q, page));
  if (!body) return null;
  var parsed;
  try {
    parsed = JSON.parse(body);
  } catch (e) {
    return null;
  }
  return eahCards(parsed && parsed.items);
}

function info(slug, page, limit) {
  slug = String(slug || "");
  var body = http.get(EA_API + "/image/album/" + slug);
  if (!body) return null;
  var arr;
  try {
    arr = JSON.parse(body);
  } catch (e) {
    return null;
  }
  if (!arr || !arr.length) return null;
  var a = arr[0];
  var data = {
    title: a.title || "",
    img: EA_IMG + (a.thumbnailUri || ""),
    desc: "",
    slug: slug,
    source: SOURCE_ID,
    alternativeTitle: "",
    year: eahRelative(a.addDt || ""),
    status: "",
    type: a.albumType || "",
    url: BASE_URL + "/a/" + slug,
    rating: "",
    artists: [],
    country: "",
    tags: [],
    chapters: [],
    totalChapters: 0,
    totalPages: 0,
    currentPage: 0
  };
  String(a.author || "").split("|").forEach(function (t) {
    data.artists.push({ name: t, slug: t });
  });
  String(a.tags || "").split("|").forEach(function (t) {
    data.tags.push({ name: t, slug: t });
  });
  data.chapters.push({
    ch: "1", title: "", by: "", createdAt: data.year,
    chId: slug, url: BASE_URL + "/a/" + slug
  });
  return data;
}

function read(id, slug) {
  slug = String(slug || "");
  var body = http.get(EA_API + "/image/album/" + slug);
  if (!body) return null;
  var arr;
  try {
    arr = JSON.parse(body);
  } catch (e) {
    return null;
  }
  if (!arr || !arr.length) return null;
  var a = arr[0];
  var data = {
    title: a.title || "",
    slug: slug,
    ch: "1",
    source: SOURCE_ID,
    url: BASE_URL + "/a/" + slug,
    prev: null,
    next: null,
    read: []
  };
  ((a && a.images) || []).forEach(function (im) {
    data.read.push({
      img: EA_IMG + (im.imageUri || ""),
      readId: im.title || ""
    });
  });
  return data;
}

function filter(q, page, params) {
  params = params || {};
  var p = parseInt(page, 10);
  if (isNaN(p)) p = 0;
  var s = (params.s !== undefined && params.s !== null && String(params.s) !== "") ? String(params.s) : String(q || "");
  var order = (params.order !== undefined && params.order !== null) ? String(params.order) : "";
  var body = http.get(EA_API + "/image/search/?type=gallery&q=" + s + "&take=14&page=" + (p - 1) + "&orderby=" + order);
  if (!body) return null;
  var parsed;
  try {
    parsed = JSON.parse(body);
  } catch (e) {
    return null;
  }
  return eahCards(parsed && parsed.items);
}
