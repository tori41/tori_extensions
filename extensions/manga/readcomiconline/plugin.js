// ReadComicOnline plugin for Tori API (goja host).
// Ported from tori_api/controllers/manga/readcomiconline.go
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
// The site encrypts page images: the decryptor JS is fetched from the
// Keiyoushi config (cached 24h via the cache bridge) and executed with the
// page's scripts as input — the same flow the Go controller ran in goja.

var CONFIG_URL = "https://raw.githubusercontent.com/keiyoushi/extensions-source/refs/heads/main/src/en/readcomiconline/config.json";
var DESKTOP_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function rcHeaders() {
  return { headers: { "User-Agent": DESKTOP_UA, "Referer": BASE_URL + "/" } };
}

function rcAbs(rawUrl) {
  var u = (rawUrl || "").trim();
  if (u === "") return "";
  if (/^https?:\/\//i.test(u)) return u;
  if (u.charAt(0) === "/") return BASE_URL + u;
  return BASE_URL + "/" + u;
}

function latest(page) {
  var html = http.get(BASE_URL + "/ComicList/LatestUpdate?page=" + (page || ""), rcHeaders());
  var $ = load(html);
  var out = [];
  $(".list-comic > .item > a:first-child").each(function (i, el) {
    var href = el.attr("href") || "";
    out.push({
      title: el.text().trim(),
      img: rcAbs(el.find("img").attr("src") || ""),
      slug: href,
      source: SOURCE_ID,
      url: BASE_URL + href
    });
  });
  return out;
}

function search(query, page) {
  var html = http.get(BASE_URL + "/AdvanceSearch?comicName=" + utils.encode(query || "") + "&page=" + (page || ""), rcHeaders());
  var $ = load(html);
  var out = [];
  $(".list-comic > .item > a:first-child").each(function (i, el) {
    var href = el.attr("href") || "";
    out.push({
      title: el.text().trim(),
      img: rcAbs(el.find("img").attr("src") || ""),
      slug: href,
      source: SOURCE_ID,
      url: BASE_URL + href
    });
  });
  return out;
}

function info(slug) {
  slug = slug || "";
  var html = http.get(BASE_URL + slug, rcHeaders());
  var $ = load(html);
  var doc = $(null);
  var out = {
    title: doc.find("a.bigChar").text().trim(),
    img: rcAbs(doc.find(".rightBox img").first().attr("src") || ""),
    desc: "",
    slug: slug,
    source: SOURCE_ID,
    alternativeTitle: "",
    year: "",
    status: "",
    type: "",
    url: BASE_URL + slug,
    rating: "",
    artists: [],
    country: "",
    tags: [],
    chapters: [],
    totalChapters: 0,
    totalPages: 0,
    currentPage: 0
  };
  var lines = doc.find("div.barContent").text().split("\n");
  var descLines = [];
  var inSummary = false;
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i].trim();
    if (line === "" || line === "information") continue;
    if (line.indexOf("Genres:") === 0) {
      var genres = line.substring(7).split(",");
      for (var g = 0; g < genres.length; g++) {
        var name = genres[g].trim();
        if (name !== "") out.tags.push({ name: name, slug: name });
      }
    } else if (line.indexOf("Publisher:") === 0) {
      out.alternativeTitle = line.substring(10).trim();
    } else if (line.indexOf("Artist:") === 0) {
      var artist = line.substring(7).trim();
      if (artist !== "") {
        var parts = artist.split(",");
        for (var a = 0; a < parts.length; a++) {
          var an = parts[a].trim();
          if (an !== "") out.artists.push({ name: an, slug: an });
        }
      }
    } else if (line.indexOf("Publication date:") === 0) {
      out.year = line.substring(17).trim();
    } else if (line.indexOf("Status:") === 0) {
      var status = line.substring(7).trim();
      if (status.indexOf("Ongoing") !== -1) out.status = "Ongoing";
      else if (status.indexOf("Completed") !== -1) out.status = "Completed";
      else out.status = status;
    } else if (line.indexOf("Views:") === 0) {
      out.rating = line.substring(6).trim().replace(/ +$/, "");
    } else if (line.indexOf("Summary:") === 0) {
      inSummary = true;
      var summaryText = line.substring(8).trim();
      if (summaryText !== "") descLines.push(summaryText);
    } else {
      if (inSummary) {
        if (line.indexOf("var ") === 0) inSummary = false;
        else descLines.push(line);
      }
    }
  }
  if (descLines.length > 0) out.desc = descLines.join("\n");
  doc.find("table.listing tr").each(function (i, el) {
    if (i === 0) return;
    var href = el.find("a").attr("href") || "";
    if (href === "") return;
    var date = el.find("td:eq(1)").text().trim();
    if (date === "") date = el.find("td").last().text().trim();
    out.chapters.push({
      ch: el.find("a").text().trim().split(out.title + " Issue #").join(""),
      chId: utils.encode(href),
      url: BASE_URL + href,
      createdAt: rcRelativeDate(date)
    });
  });
  out.totalChapters = out.chapters.length;
  return out;
}

function rcConfig() {
  var cached = cache.get("decrypt-config");
  if (cached) return cached;
  var body = http.get(CONFIG_URL);
  if (!body) return null;
  try {
    var cfg = JSON.parse(body);
    cache.set("decrypt-config", cfg, 86400);
    return cfg;
  } catch (e) {
    return null;
  }
}

function read(chId, slug) {
  var id = utils.decode(chId || "");
  var url = BASE_URL + id + "?s=&quality=hq&readType=1";
  var out = {
    source: SOURCE_ID,
    url: url,
    ch: "",
    slug: slug || "",
    title: "",
    prev: null,
    next: null,
    read: []
  };
  var html = http.get(url, rcHeaders());
  var $ = load(html);
  var doc = $(null);
  var title = doc.find("#navsubbar p a").text().trim()
    .split("Comic\n").join("").split("information").join("").split("\n").join("").trim();
  out.title = title;
  out.ch = doc.find(".selectEpisode option[selected]").first().text().trim();
  var next = doc.find("img.btnNext").parent().attr("href") || "";
  if (next !== "") out.next = { ch: "", title: "", by: "", createdAt: "", chId: next, url: "" };
  var prev = doc.find("img.btnPrevious").parent().attr("href") || "";
  if (prev !== "") out.prev = { ch: "", title: "", by: "", createdAt: "", chId: prev, url: "" };
  var scripts = [];
  doc.find("script").each(function (i, el) {
    var t = el.text().trim();
    if (t !== "") scripts.push(t);
  });
  var combined = scripts.join("\n");
  if (combined === "") return out;
  var cfg = rcConfig();
  if (!cfg || !cfg.imageDecryptEval) return out;
  try {
    var decrypt = new Function("_encryptedString", "_useServer2", cfg.imageDecryptEval);
    var imageUrls = JSON.parse(decrypt(combined, false));
    for (var i = 0; i < imageUrls.length; i++) {
      out.read.push({ img: imageUrls[i], readId: String(i + 1) });
    }
  } catch (e) {
    log.error("readcomiconline decrypt: " + e);
  }
  return out;
}

// Mirrors utils.FormatRelativeDate (Go).
function rcRelativeDate(dateStr) {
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
