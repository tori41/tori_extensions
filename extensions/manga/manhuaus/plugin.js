// ManhuaUs plugin for Tori API (goja host).
// Ported from tori_api/controllers/manga/manhuaus.go
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cf, utils, log.
// Cloudflare: the Go controllers send only the cf_clearance token (not the
// full cookie) plus a slash-less Referer — mirrored here via explicit
// headers (explicit wins over the host auto-inject).

var AJAX_URL = BASE_URL + "/wp-admin/admin-ajax.php";

function muHeaders() {
  var clearance = "";
  try { clearance = cf.clearance(); } catch (e) { clearance = ""; }
  if (clearance !== "") {
    return { headers: { "Cookie": clearance, "Referer": BASE_URL } };
  }
  return undefined;
}

function muAbs(u) {
  u = (u || "").trim();
  if (u === "") return "";
  if (/^https?:\/\//i.test(u)) return u;
  if (u.indexOf("//") === 0) return "https:" + u;
  if (u.charAt(0) === "/") return BASE_URL + u;
  return BASE_URL + "/" + u;
}

function muStrip(href) {
  return (href || "").split(BASE_URL).join("");
}

function muCards(html) {
  var $ = load(html);
  var out = [];
  $("div.c-tabs-item__content").each(function (i, el) {
    var href = el.find("h3.h4 a").attr("href") || "";
    out.push({
      title: el.find("h3.h4 a").text(),
      source: SOURCE_ID,
      img: proxy.image(el.find("img.img-responsive").attr("data-src") || "", BASE_URL + "/"),
      slug: muStrip(href),
      url: href
    });
  });
  return out;
}

var MU_FORM_BASE = "action=madara_load_more&template=madara-core/content/content-search" +
  "&vars[meta_query][0][relation]=AND&vars[meta_query][relation]=AND" +
  "&vars[post_type]=wp-manga&vars[post_status]=publish";

function latest(page) {
  var n = parseInt(page, 10);
  if (isNaN(n)) n = 0;
  var form = MU_FORM_BASE +
    "&page=" + (n - 1) +
    "&vars[s]=&vars[orderby]=meta_value_num&vars[paged]=1&vars[template]=search" +
    "&vars[meta_key]=_latest_update&vars[order]=desc&vars[manga_archives_item_layout]=big_thumbnail";
  var html = http.post(AJAX_URL, form, {
    headers: { "Content-Type": "application/x-www-form-urlencoded" }
  });
  if (!html) return [];
  return muCards(html);
}

function search(query, page) {
  var n = parseInt(page, 10);
  if (isNaN(n)) n = 0;
  var form = MU_FORM_BASE +
    "&page=" + (n - 1) +
    "&vars[s]=" + utils.encode(query || "") + "&vars[orderby]=&vars[paged]=1&vars[template]=search" +
    "&vars[manga_archives_item_layout]=big_thumbnail";
  var html = http.post(AJAX_URL, form, {
    headers: { "Content-Type": "application/x-www-form-urlencoded" }
  });
  if (!html) return [];
  return muCards(html);
}

function info(slug) {
  var url = BASE_URL + (slug || "");
  var html = http.get(url, muHeaders());
  var $ = load(html);
  var doc = $(null);
  var imgRaw = doc.find("div.summary_image a img").attr("data-src") || "";
  var out = {
    title: doc.find(".post-title h1").text().trim(),
    img: proxy.image(muAbs(imgRaw), BASE_URL + "/"),
    desc: doc.find("div.summary__content p").text().trim(),
    slug: slug || "",
    source: SOURCE_ID,
    alternativeTitle: doc.find("h5:contains('Alternative')").parent().next().text().trim(),
    year: "",
    status: doc.find("h5:contains('Status')").parent().next().text().trim(),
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
  doc.find("div.genres-content a").each(function (i, el) {
    var t = el.text().trim();
    out.tags.push({ name: t, slug: t });
  });
  doc.find("li.wp-manga-chapter").each(function (i, el) {
    var href = el.find("a").attr("href") || "";
    out.chapters.push({
      ch: el.find("a").text().replace(/Chapter/g, "").trim(),
      title: "",
      by: "",
      createdAt: el.find("i").text(),
      chId: muStrip(href),
      url: href
    });
  });
  out.totalChapters = out.chapters.length;
  return out;
}

function read(chId, slug) {
  var id = chId || "";
  var url = BASE_URL + id;
  var html = http.get(url, muHeaders());
  var $ = load(html);
  var doc = $(null);
  var out = {
    source: SOURCE_ID,
    url: url,
    ch: doc.find("ol.breadcrumb li").eq(2).text().replace(/Chapter/g, "").trim(),
    slug: slug || "",
    title: doc.find("ol.breadcrumb li").eq(1).text().trim(),
    prev: null,
    next: null,
    read: []
  };
  var prev = doc.find("a.prev_page").first().attr("href") || "";
  if (prev.length !== 0) out.prev = { ch: "", title: "", by: "", createdAt: "", chId: muStrip(prev), url: "" };
  var next = doc.find("a.next_page").first().attr("href") || "";
  if (next.length !== 0) out.next = { ch: "", title: "", by: "", createdAt: "", chId: muStrip(next), url: "" };
  doc.find("div.page-break img").each(function (i, el) {
    out.read.push({
      img: proxy.image((el.attr("data-src") || "").trim(), BASE_URL + "/"),
      readId: el.attr("id") || ""
    });
  });
  return out;
}
