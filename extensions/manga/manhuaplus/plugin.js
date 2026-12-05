// ManhuaPlus plugin for Tori API (goja host).
// Ported from tori_api/controllers/manga/manhuaplus.go
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, utils, log.
// NOTE: Go panics (index out of range) when the CHAPTER_ID script is
// missing; the plugin guards and returns an empty page list instead.

function mpAbs(u) {
  u = (u || "").trim();
  if (u === "") return "";
  if (/^https?:\/\//i.test(u)) return u;
  if (u.indexOf("//") === 0) return "https:" + u;
  if (u.charAt(0) === "/") return BASE_URL + u;
  return BASE_URL + "/" + u;
}

function mpStrip(href) {
  return (href || "").split(BASE_URL).join("");
}

function mpCards(html) {
  var $ = load(html);
  var out = [];
  $("div.gtc-f141a div").each(function (i, el) {
    var title = el.find("a.clamp").attr("title") || "";
    title = title.trim();
    var img = el.find("img").attr("data-src") || "";
    if (title.length !== 0 && img.length !== 0) {
      var href = el.find("a.clamp").attr("href") || "";
      out.push({
        title: title,
        img: mpAbs(img),
        source: SOURCE_ID,
        slug: mpStrip(href),
        url: href
      });
    }
  });
  return out;
}

function latest(page) {
  return mpCards(http.get(BASE_URL + "/all-manga/" + (page || "") + "/?sort=last_update&status=0"));
}

function search(query, page) {
  var url = BASE_URL + "/search/" + (page || "") + "/?keyword=" + utils.encode(query || "");
  return mpCards(http.get(url));
}

function info(slug) {
  var url = BASE_URL + (slug || "");
  var html = http.get(url);
  var $ = load(html);
  var doc = $(null);
  var out = {
    title: doc.find("header h1").first().text().trim(),
    img: mpAbs(doc.find("figure a img").attr("src") || ""),
    desc: doc.find("div#syn-target").text().trim(),
    slug: slug || "",
    source: SOURCE_ID,
    alternativeTitle: doc.find("header p").first().text().trim(),
    year: doc.find("div:contains('Created')").children("span").text().trim(),
    status: doc.find("div:contains('Status')").children("span").text().trim(),
    type: "",
    url: url,
    rating: "",
    artists: [],
    country: "",
    tags: [],
    chapters: [],
    totalChapters: 0,
    totalPages: 0,
    currentPage: 0
  };
  doc.find("div:contains('Authors')").children("span").each(function (i, el) {
    var name = el.text().trim();
    out.artists.push({ name: name, slug: name });
  });
  doc.find("ul#myUL li").each(function (i, el) {
    var href = el.find("a").attr("href") || "";
    out.chapters.push({
      ch: el.find("a").text().replace(/Chapter/g, "").trim(),
      title: "",
      by: "",
      createdAt: el.find("time").text(),
      chId: mpStrip(href),
      url: href
    });
  });
  out.totalChapters = out.chapters.length;
  return out;
}

function read(chId, slug) {
  var id = chId || "";
  var url = BASE_URL + id;
  var html = http.get(url);
  var $ = load(html);
  var doc = $(null);
  var out = {
    source: SOURCE_ID,
    url: url,
    ch: doc.find("ol li").eq(2).text().replace(/Chapter /g, "").trim(),
    slug: slug || "",
    title: doc.find("h1 a").text().trim(),
    prev: null,
    next: null,
    read: []
  };
  var chapters = [];
  doc.find("select.nPL_select").first().find("option").each(function (i, el) {
    chapters.push({
      ch: el.text().replace(/Chapter/g, "").trim(),
      chId: mpStrip(el.attr("value") || "")
    });
  });
  for (var i = 0; i < chapters.length; i++) {
    if (chapters[i].chId === id) {
      if (i + 1 < chapters.length) out.prev = { ch: "", title: "", by: "", createdAt: "", chId: chapters[i + 1].chId, url: "" };
      if (i - 1 >= 0) out.next = { ch: "", title: "", by: "", createdAt: "", chId: chapters[i - 1].chId, url: "" };
      break;
    }
  }
  var script = doc.find("script:contains('CHAPTER_ID')").text();
  var m = script.match(/const CHAPTER_ID\s*=\s*(\d+)/);
  if (m) {
    var ajaxUrl = BASE_URL + "/ajax/image/list/chap/" + m[1];
    var body = http.get(ajaxUrl, { headers: { "X-Requested-With": "XMLHttpRequest" } });
    try {
      var payload = JSON.parse(body);
      var $frag = load(payload.html || "");
      $frag("img").each(function (j, img) {
        out.read.push({ img: img.attr("src") || "", readId: String(j + 1) });
      });
    } catch (e) {
      log.error("manhuaplus ajax parse: " + e);
    }
  }
  return out;
}
