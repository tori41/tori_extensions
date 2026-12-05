// Wuxia.Click plugin for Tori API (goja host).
// Ported from tori_api/controllers/novel/wuxia.go
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
// NOTE: upstream is now a client-side-rendered app — the Mantine SSR
// selectors below match nothing, so lists/info/read come back as the same
// empty skeletons the Go controller returns. Verbatim parity, no revival.

var NO_IMAGE = "https://wuxiaworldeu.b-cdn.net/original/noimagefound.jpg?quality=80&aspect_ratio=3%3A4";

function wxAbs(u) {
  var s = (u === null || u === undefined) ? "" : String(u).trim();
  if (s === "") return "";
  if (s.indexOf("http://") === 0 || s.indexOf("https://") === 0) return s;
  if (s.indexOf("//") === 0) return "https:" + s;
  if (s.indexOf("/") === 0) return BASE_URL + s;
  return BASE_URL + "/" + s;
}

function wxMapList(doc) {
  var out = [];
  doc("div.mantine-c2tp9s div a").each(function (i, el) {
    var href = el.attr("href") || "";
    out.push({
      title: el.find("div.mantine-pdrfb7").text(),
      img: el.find("img").attr("src") || "",
      slug: href,
      source: SOURCE_ID,
      url: wxAbs(href)
    });
  });
  return out;
}

function latest(page) {
  var p = (page === undefined || page === null) ? "" : String(page);
  var body = http.get(BASE_URL + "/search?page=" + p + "&order_by=-weekly_views");
  if (!body) return [];
  return wxMapList(load(body));
}

function search(query, page) {
  var p = (page === undefined || page === null) ? "" : String(page);
  var body = http.get(BASE_URL + "/search/" + (query || "") + "?page" + p + "&order_by=");
  if (!body) return [];
  return wxMapList(load(body));
}

function info(slug) {
  slug = slug || "";
  var out = {
    title: "", img: "", desc: "", slug: slug, source: SOURCE_ID,
    alternativeTitle: "", year: "", status: "", type: "",
    url: BASE_URL + slug, rating: "N/A", artists: [], country: "",
    tags: [], chapters: [], totalChapters: 0, totalPages: 0, currentPage: 0
  };
  var body = http.get(BASE_URL + slug);
  if (!body) return out;
  var doc = load(body);
  var html = load(body);
  out.title = html(".mantine-lqk3v2 > h5.mantine-Text-root").text();
  var img = html("img.mantine-Image-image").eq(0).attr("src");
  out.img = img || NO_IMAGE;
  out.desc = html("div.mantine-Spoiler-content > div > div.mantine-Text-root").text().trim();
  out.status = html("div.mantine-Group-root > div.mantine-Text-root:first").text();
  var author = html("h5.mantine-Title-root").next().eq(0).text();
  out.artists.push({ name: author, slug: author });
  html("div.mantine-bl3g33 > div > a").each(function (i, el) {
    var t = el.find("span").text();
    out.tags.push({ name: t, slug: t });
  });
  var countText = String(html("div.mantine-19n0k2t").eq(0).text()).split(" Chapters").join("");
  var count = parseInt(countText, 10);
  if (!isNaN(count)) {
    for (var ch = count; ch >= 1; ch--) {
      out.chapters.push({
        ch: String(ch),
        title: "",
        by: author,
        createdAt: "",
        chId: slug + "-" + ch,
        url: BASE_URL + "/chapter" + slug + "-" + ch
      });
    }
  }
  return out;
}

function read(chId, slug) {
  slug = slug || "";
  var data = {
    slug: slug,
    source: SOURCE_ID,
    url: BASE_URL + (chId || ""),
    ch: "",
    title: "",
    prev: null,
    next: null,
    read: { url: "", title: "", description: "", content: "" }
  };
  var body = http.get(BASE_URL + (chId || ""));
  if (!body) return data;
  var doc = load(body);
  data.title = doc("div.mantine-1kb7wvo").text().trim();
  data.ch = doc("h1").text();
  var prev = doc("button#previousChapter").closest("a").attr("href") || "";
  if (prev !== slug) data.prev = { ch: "", title: "", by: "", createdAt: "", chId: prev, url: "" };
  var next = doc("button#nextChapter").closest("a").attr("href") || "";
  if (next !== slug) data.next = { ch: "", title: "", by: "", createdAt: "", chId: next, url: "" };
  // Go: NextFiltered("div") — first following sibling div. nextAll+first
  // agrees wherever the immediate next sibling is the content div.
  var html = doc("div.mantine-k3ov3c").nextAll("div").first().html();
  if (html) data.read.content = utils.readability(html);
  return data;
}
