// FreeWebNovel plugin for Tori API (goja host).
// Ported from tori_api/controllers/novel/freewebnovel.go
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
// HTML scraping via load(); chapter bodies cleaned with utils.readability
// (same go-readability pipeline as Go). Cloudflare cookie/UA auto-injected
// by the host when a session was posted for this source.

function fwAbs(u) {
  var s = (u === null || u === undefined) ? "" : String(u).trim();
  if (s === "") return "";
  if (s.indexOf("http://") === 0 || s.indexOf("https://") === 0) return s;
  if (s.indexOf("//") === 0) return "https:" + s;
  if (s.indexOf("/") === 0) return BASE_URL + s;
  return BASE_URL + "/" + s;
}

function fwMapList(doc) {
  var out = [];
  doc("div.con").each(function (i, el) {
    var img = el.find("div.pic > a > picture > img").attr("src");
    if (!img) img = el.find("div.pic > a > img").attr("src");
    var href = el.find("div.pic > a").attr("href") || "";
    out.push({
      title: el.find("h3").text(),
      img: fwAbs(img),
      slug: href,
      source: SOURCE_ID,
      url: fwAbs(href)
    });
  });
  return out;
}

function latest(page) {
  var p = String(page || "").trim();
  if (p === "") p = "1";
  var body = http.get(BASE_URL + "/sort/latest-release/" + p);
  if (!body) return [];
  return fwMapList(load(body));
}

function search(query, page) {
  // Site form is <form action="/search" method="post"><input name="keyword">.
  var body = http.post(BASE_URL + "/search", "keyword=" + utils.encode(query || ""), {
    headers: { "Content-Type": "application/x-www-form-urlencoded" }
  });
  if (!body) return [];
  return fwMapList(load(body));
}

function info(slug, page) {
  slug = slug || "";
  var n = parseInt(page, 10);
  if (isNaN(n) || n < 1) n = 1;
  var pageSize = 40;
  var out = {
    title: "", img: "", desc: "", slug: slug, source: SOURCE_ID,
    alternativeTitle: "", year: "", status: "", type: "",
    url: BASE_URL + slug, rating: "", artists: [], country: "",
    tags: [], chapters: [], totalChapters: 0, totalPages: 1, currentPage: n
  };
  var body = http.get(BASE_URL + slug);
  if (!body) return out;
  var doc = load(body);
  out.title = doc("h1.tit").text();
  out.img = fwAbs(doc("div.pic img").attr("src"));
  out.desc = doc("div.m-desc > div.txt > div").text().trim();
  out.status = doc("a[title='Latest Release Novels']").text();
  out.rating = doc("div.score > p.vot").text();
  out.type = doc("span[title='Original Language']").next().text().trim();
  doc("span[title='Author']").next().find("a").each(function (i, el) {
    var t = el.text();
    if (t !== "") out.artists.push({ name: t, slug: t });
  });
  doc("span[title='Genre']").next().find("a").each(function (i, el) {
    var t = el.text();
    if (t !== "") out.tags.push({ name: t, slug: t });
  });
  var main = doc("div.main#indexListPage");
  if (main.length() !== 0) {
    var tp = parseInt(main.attr("data-total-page"), 10);
    if (!isNaN(tp) && tp >= 1) out.totalPages = tp;
    var tc = parseInt(main.attr("data-total-chapters"), 10);
    if (!isNaN(tc) && tc >= 0) out.totalChapters = tc;
    var ps = parseInt(main.attr("data-page-size"), 10);
    if (!isNaN(ps) && ps >= 1) pageSize = ps;
  }
  if (n === 1) {
    var list = [];
    doc("div.m-newest2 > ul.ul-list5 > li > a").each(function (i, el) {
      var href = el.attr("href") || "";
      var num = fwChapterNum(el.text());
      list.push({
        ch: num,
        title: fwStripChapterTitle(el.attr("title"), num),
        by: "",
        createdAt: "",
        chId: href,
        url: fwAbs(href)
      });
    });
    list.reverse();
    out.chapters = list;
  } else {
    if (n > out.totalPages) {
      out.chapters = [];
      out.currentPage = n;
      return out;
    }
    out.currentPage = n;
    // Pages > 1 load via AJAX: {code:200, html, page, pageSize, ...}.
    var ajaxBody = http.get(BASE_URL + slug + "?ajax=chapters&page=" + n + "&pageSize=" + pageSize, {
      headers: { "X-Requested-With": "XMLHttpRequest", "Referer": BASE_URL + slug }
    });
    if (ajaxBody) {
      try {
        var ajax = JSON.parse(ajaxBody);
        if (ajax && ajax.code === 200) {
          if (ajax.totalPage >= 1) out.totalPages = ajax.totalPage;
          if (ajax.totalChapters >= 0) out.totalChapters = ajax.totalChapters;
          if (ajax.page >= 1) out.currentPage = ajax.page;
          var ajaxList = [];
          load(String(ajax.html || ""))("li a").each(function (i, el) {
            var href = el.attr("href") || "";
            var num = fwChapterNum(el.text());
            ajaxList.push({
              ch: num,
              title: fwStripChapterTitle(el.attr("title"), num),
              by: "",
              createdAt: "",
              chId: href,
              url: fwAbs(href)
            });
          });
          ajaxList.reverse();
          out.chapters = ajaxList;
        }
      } catch (e) { /* fall through with whatever was collected */ }
    }
  }
  return out;
}

function read(chId, slug) {
  var data = {
    slug: slug || "",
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
  data.title = doc("h1.tit").text();
  // Go: strings.Replace(text, "Chapter ", "", 1) — first occurrence only.
  data.ch = String(doc("span.chapter").text()).replace("Chapter ", "");
  var prevHref = doc("a[title='Read Privious Chapter']").attr("href");
  if (prevHref) {
    data.prev = { ch: "", title: "", by: "", createdAt: "", chId: prevHref, url: "" };
  }
  var nextHref = doc("a[title='Read Next chapter']").attr("href");
  if (nextHref) {
    data.next = { ch: "", title: "", by: "", createdAt: "", chId: nextHref, url: "" };
  }
  var articleHtml = doc("div#article").html();
  if (articleHtml) data.read.content = utils.readability(articleHtml);
  return data;
}

// fwChapterNum extracts just the number from "Chapter 12" link text.
function fwChapterNum(s) {
  var t = String(s || "").trim();
  if (t.toLowerCase().indexOf("chapter") === 0) t = t.substring("chapter".length).trim();
  var fields = t.split(/\s+/);
  if (fields.length > 0 && fields[0] !== "") return fields[0].replace(/^[:：\-–—.,|·]+|[:：\-–—.,|·]+$/g, "");
  return t.replace(/^[:：\-–—.,|·]+|[:：\-–—.,|·]+$/g, "");
}

// fwStripChapterTitle removes a leading "Chapter {num}" prefix so
// Title never duplicates the Ch number.
function fwStripChapterTitle(title, num) {
  var t = String(title || "").trim();
  if (t === "") return "";
  num = String(num || "").trim();
  var lower = t.toLowerCase();
  if (num !== "") {
    var prefixes = ["chapter " + num.toLowerCase(), "chapter" + num.toLowerCase()];
    for (var i = 0; i < prefixes.length; i++) {
      if (lower.indexOf(prefixes[i]) === 0) {
        var rest = t.substring(prefixes[i].length).trim();
        return rest.replace(/^[:：\-–—.|·]+/, "").trim();
      }
    }
  }
  if (lower.indexOf("chapter") === 0) {
    var rest2 = t.substring("chapter".length).trim();
    var k = 0;
    while (k < rest2.length && ((rest2[k] >= "0" && rest2[k] <= "9") || rest2[k] === "." || rest2[k] === " " || rest2[k] === "-")) k++;
    if (k > 0) {
      return rest2.substring(k).trim().replace(/^[:：\-–—.|·]+/, "").trim();
    }
  }
  return t;
}
