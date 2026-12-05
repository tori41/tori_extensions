// HentaiNexus plugin for Tori API (goja host).
// Ported from tori_api/controllers/douj/hentainexus.go.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Notes: read uses the `id` param for the page URL and `slug` for
// data.slug. Reader images hide behind initReader("<base64>"): the payload
// is base64, XOR-masked with the hostname, then RC4-style decrypted
// (nxDecryptPayload, verbatim port); only type == "image" entries are kept
// and ride proxy.image (Go's &source= param is a documented no-op).
// Search joins spaces with "+" without full encoding, verbatim. Filter's
// `s` comes from params.s (falling back to q) since Go reads QueryParam("s").

var NX_PRIMES = [2, 3, 5, 7, 11, 13, 17, 19];

function nxB64ToBytes(s) {
  var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  var str = String(s || "").replace(/[^A-Za-z0-9+\/=]/g, "");
  var out = [];
  for (var i = 0; i + 4 <= str.length; i += 4) {
    var a = chars.indexOf(str.charAt(i));
    var b = chars.indexOf(str.charAt(i + 1));
    if (a < 0 || b < 0) break;
    var c = chars.indexOf(str.charAt(i + 2));
    var d = chars.indexOf(str.charAt(i + 3));
    var triple = (a << 18) | (b << 12) | ((c < 0 ? 0 : c) << 6) | (d < 0 ? 0 : d);
    out.push((triple >> 16) & 255);
    if (c >= 0 && str.charAt(i + 2) !== "=") out.push((triple >> 8) & 255);
    if (d >= 0 && str.charAt(i + 3) !== "=") out.push(triple & 255);
  }
  return out;
}

function nxDecryptPayload(data) {
  var decoded = nxB64ToBytes(data);
  if (decoded.length === 0) return "";
  var host = "hentainexus.com";
  var n = Math.min(host.length, decoded.length);
  for (var i = 0; i < n; i++) decoded[i] = decoded[i] ^ (host.charCodeAt(i) & 255);
  if (decoded.length < 64) return "";
  var keyStream = decoded.slice(0, 64);
  var cipher = decoded.slice(64);
  var digest = [];
  for (var d = 0; d < 256; d++) digest[d] = d;
  var primeIdx = 0;
  for (var k = 0; k < 64; k++) {
    primeIdx = primeIdx ^ keyStream[k];
    for (var r = 0; r < 8; r++) {
      if ((primeIdx & 1) !== 0) primeIdx = (primeIdx >> 1) ^ 12;
      else primeIdx = primeIdx >> 1;
    }
  }
  primeIdx = primeIdx & 7;
  var key = 0;
  for (var m = 0; m < 256; m++) {
    key = (key + digest[m] + keyStream[m % 64]) % 256;
    var tmp = digest[m];
    digest[m] = digest[key];
    digest[key] = tmp;
  }
  var q = NX_PRIMES[primeIdx];
  var kk = 0, nn = 0, pp = 0, xorKey = 0;
  var chars = [];
  for (var t = 0; t < cipher.length; t++) {
    kk = (kk + q) % 256;
    nn = (pp + digest[(nn + digest[kk]) % 256]) % 256;
    pp = (pp + kk + digest[kk]) % 256;
    var t2 = digest[kk];
    digest[kk] = digest[nn];
    digest[nn] = t2;
    xorKey = digest[(nn + digest[(kk + digest[(xorKey + pp) % 256]) % 256]) % 256];
    chars.push(String.fromCharCode(cipher[t] ^ xorKey));
  }
  return chars.join("");
}

function nxStrip(s) {
  return String(s || "").replace(/[0-9]+[kK]?|[(),]|\s+/g, "").trim();
}

function nxInt(v) {
  var s = String(v === undefined || v === null ? "" : v);
  if (!/^[+-]?[0-9]+$/.test(s)) return 0;
  return parseInt(s, 10);
}

function nxSplitState(state) {
  var tokens = [];
  var cur = "";
  var inQ = false;
  var s = String(state === undefined || state === null ? "" : state);
  for (var i = 0; i < s.length; i++) {
    var ch = s.charAt(i);
    if (ch === '"') {
      inQ = !inQ;
      cur += ch;
    } else if (ch === "," && !inQ) {
      var t = cur.trim();
      if (t !== "") tokens.push(t);
      cur = "";
    } else {
      cur += ch;
    }
  }
  var last = cur.trim();
  if (last !== "") tokens.push(last);
  return tokens;
}

function nxCombine(params) {
  var keys = ["tag", "artist", "author", "circle", "event", "parody", "magazine", "publisher"];
  var parts = [];
  keys.forEach(function (k) {
    var v = params[k];
    if (v === undefined || v === null) return;
    var state = Array.isArray(v) ? v.join(",") : String(v);
    if (state === "") return;
    nxSplitState(state).forEach(function (tok) {
      var ex = tok.charAt(0) === "-";
      var text = ex ? tok.slice(1) : tok;
      parts.push((ex ? "-" : "") + k + ":" + text);
    });
  });
  return parts.join(" ");
}

function nxCards(body) {
  var out = [];
  if (!body) return out;
  var doc = load(body);
  doc("div.is-one-fifth-fullhd a").each(function (i, el) {
    var href = el.attr("href") || "";
    out.push({
      title: (el.find("p.card-header-title").text() || "").trim(),
      img: el.find("figure.image img").attr("src") || "",
      slug: href,
      source: SOURCE_ID,
      url: BASE_URL + href
    });
  });
  return out;
}

function latest(page, sort, limit) {
  var p = (page === undefined || page === null) ? "" : String(page);
  return nxCards(http.get(BASE_URL + "/page/" + p));
}

function search(q, page, sort, limit) {
  var p = (page === undefined || page === null) ? "" : String(page);
  return nxCards(http.get(BASE_URL + "/page/" + p + "?q=" + String(q === undefined || q === null ? "" : q).split(" ").join("+")));
}

function info(slug, page, limit) {
  slug = String(slug === undefined || slug === null ? "" : slug);
  var pageUrl = BASE_URL + slug;
  var data = {
    title: "", img: "", desc: "", slug: slug, source: SOURCE_ID,
    alternativeTitle: "", year: "", status: "", type: "", url: pageUrl,
    rating: "N/A", artists: [], country: "", tags: [], chapters: [],
    totalChapters: 0, totalPages: 0, currentPage: 0
  };
  var body = http.get(pageUrl);
  if (!body) return data;
  var doc = load(body);
  doc("body").each(function (i, el) {
    data.title = el.find("h1.title").text() || "";
    data.img = el.find("figure.image img").attr("src") || "";
    data.desc = (el.find("td:contains('Description')").next().text() || "").trim();
    data.year = (el.find("td:contains('Published')").next().text() || "").trim();
    el.find("td:contains('Artist')").next().children().each(function (j, s) {
      var n = nxStrip(s.text() || "");
      data.artists.push({ name: n, slug: n });
    });
    el.find("span.tag a").each(function (j, s) {
      var t = nxStrip(s.text() || "");
      data.tags.push({ name: t, slug: t });
    });
    data.chapters.push({
      ch: "1",
      title: "",
      by: "",
      createdAt: data.year,
      chId: slug.split("view").join("read"),
      url: pageUrl
    });
  });
  return data;
}

function read(id, slug) {
  var rid = String(id === undefined || id === null ? "" : id);
  var pageUrl = BASE_URL + rid;
  var data = {
    source: SOURCE_ID, url: pageUrl, ch: "1",
    slug: String(slug === undefined || slug === null ? "" : slug),
    title: "", prev: null, next: null, read: []
  };
  var body = http.get(pageUrl);
  if (!body) return data;
  var doc = load(body);
  doc("html").each(function (i, el) {
    data.title = String(el.find("title").text() || "").split(" :: HentaiNexus").join("");
    var script = el.find("script:contains('initReader')").text() || "";
    var mi = script.indexOf('initReader("');
    if (mi < 0) return;
    var rest = script.slice(mi + 12);
    var mj = rest.indexOf('",');
    if (mj < 0) return;
    var plain = "";
    try {
      plain = nxDecryptPayload(rest.slice(0, mj));
    } catch (e) {
      plain = "";
    }
    if (!plain) return;
    var images = null;
    try {
      images = JSON.parse(plain);
    } catch (e) {
      return;
    }
    (images || []).forEach(function (item) {
      if (!item || item.type !== "image") return;
      var u = item.image || item.image_fallback || "";
      if (u === "") return;
      data.read.push({
        img: proxy.image(u),
        readId: item.label === undefined || item.label === null ? "" : String(item.label)
      });
    });
  });
  return data;
}

var NX_FILTER_VALUES = [
  { name: "Search", key: "s", placeholder: "Search galleries...", type: "input" },
  { name: "Tags", key: "tag", placeholder: "Separate with commas, prefix - to exclude, wrap multi-word in \" \"", type: "input" },
  { name: "Artists", key: "artist", placeholder: "e.g. artist_name, -excluded_artist", type: "input" },
  { name: "Authors", key: "author", placeholder: "e.g. author_name", type: "input" },
  { name: "Circles", key: "circle", placeholder: "e.g. circle_name", type: "input" },
  { name: "Events", key: "event", placeholder: "e.g. event_name", type: "input" },
  { name: "Parodies", key: "parody", placeholder: "e.g. parody_name", type: "input" },
  { name: "Magazines", key: "magazine", placeholder: "e.g. magazine_name", type: "input" },
  { name: "Publishers", key: "publisher", placeholder: "e.g. publisher_name", type: "input" },
  { name: "─────────────────", key: "", type: "separator" },
  { name: "Offset results by # pages", key: "offset_page", placeholder: "e.g. 2", type: "input" }
];

function filterValues() {
  return NX_FILTER_VALUES;
}

function filter(q, page, params) {
  params = params || {};
  var p = nxInt(page);
  var s = params.s === undefined || params.s === null ? String(q === undefined || q === null ? "" : q) : String(params.s);
  var combined = nxCombine(params);
  var full = (combined + " " + s).trim();
  var actual = p + nxInt(params.offset_page);
  return nxCards(http.get(BASE_URL + "/page/" + actual + "?q=" + utils.encode(full)));
}
