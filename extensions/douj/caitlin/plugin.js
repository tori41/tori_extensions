function caitlinPick(script) {
  var folder = /var IMAGE_FOLDER\s*=\s*"([^"]+)";/.exec(script);
  var serverId = /image_server_id\s*=\s*(\d+);/.exec(script);
  var list = /Image_List\s*=\s*(\[.*\]);/.exec(script);
  var servers = /IMAGE_SERVER\s*=\s*({.*});/.exec(script);
  if (!folder || !serverId || !list || !servers) return null;
  var images, srvs;
  try {
    images = JSON.parse(list[1]);
    srvs = JSON.parse(servers[1].split("\\").join(""));
  } catch (e) {
    return null;
  }
  var srv = ((srvs["1"] || [])[0]) || "";
  if (serverId[1] === "2") srv = ((srvs["2"] || [])[0]) || "";
  if (serverId[1] === "3") srv = ((srvs["3"] || [])[0]) || "";
  return { folder: folder[1], server: srv, images: images };
}

function caitlinImg(server, folder, sort, ext) {
  return "https:" + server + folder + sort + "." + ext;
}

function caitlinCards(doc) {
  var out = [];
  doc("div#gallery > div").each(function (i, el) {
    var title = (el.find("div.desc div").text() || "").trim();
    if (title === "") title = (el.find("h5").text() || "").trim();
    var href = el.find("a.apo").attr("href") || "";
    var parts = String(href).split("comic_id=");
    if (parts.length < 2) return;
    out.push({
      title: title,
      img: proxy.image("https:" + (el.find("a.apo img").attr("data-src") || "")),
      slug: parts[1],
      source: SOURCE_ID,
      url: BASE_URL + "/" + href
    });
  });
  return out;
}

function latest(page, sort, limit) {
  var p = String(page === undefined || page === null ? "" : page);
  if (p === "") p = "1";
  var body = http.get(BASE_URL + "/index.php?route=comic/list&t=1735660800&page=" + p, {
    headers: { "Cookie": "lang_filter=English" }
  });
  if (!body) return [];
  return caitlinCards(load(body));
}

function search(q, page, sort, limit) {
  var body = http.get(BASE_URL + "/index.php?route=comic/list&search_key=" + String(q === undefined || q === null ? "" : q) + "&category_id=0&t=1735660800", {
    headers: { "Cookie": "lang_filter=English" }
  });
  if (!body) return [];
  return caitlinCards(load(body));
}

function info(slug, page, limit) {
  slug = String(slug || "");
  var pageUrl = BASE_URL + "/index.php?route=comic/article&comic_id=" + slug;
  var data = {
    title: "", img: "", desc: "", slug: slug, source: SOURCE_ID,
    alternativeTitle: "", year: "", status: "", type: "", url: pageUrl,
    rating: "N/A", artists: [], country: "", tags: [], chapters: [],
    totalChapters: 0, totalPages: 0, currentPage: 0
  };
  var body = http.get(pageUrl);
  if (!body) return data;
  load(body)("body").each(function (i, el) {
    data.title = el.find("div.name h2").eq(0).text() || "";
    data.img = proxy.image("https:" + (el.find("div.carousel-inner  div.active img").attr("src") || ""));
    data.alternativeTitle = el.find("div.name div").eq(0).find("h2").text() || "";
    el.find("strong:contains('artist : ')").next().find("div a.btn-default").each(function (j, s) {
      data.artists.push({ name: (s.text() || "").trim(), slug: (s.text() || "").trim() });
    });
    el.find("strong:contains('female : ')").next().find("div a.btn-default").each(function (j, s) {
      data.tags.push({ name: (s.text() || "").trim(), slug: (s.text() || "").trim() });
    });
    el.find("strong:contains('male : ')").next().find("div a.btn-default").each(function (j, s) {
      data.tags.push({ name: (s.text() || "").trim(), slug: (s.text() || "").trim() });
    });
    data.chapters.push({
      ch: "1", title: data.title, by: "", createdAt: data.year,
      chId: data.slug, url: pageUrl + "&host_id=0"
    });
  });
  return data;
}

function read(id, slug) {
  var cid = String(id === undefined || id === null ? "" : id);
  var targetUrl = BASE_URL + "/index.php?route=comic/readOnline&comic_id=" + cid + "&host_id=0";
  var data = {
    title: "", slug: String(slug || ""), ch: "1", url: targetUrl,
    source: SOURCE_ID, prev: null, next: null, read: []
  };
  var body = http.get(targetUrl);
  if (!body) return data;
  load(body)("body").each(function (i, el) {
    data.title = (el.find("h1 span").text() || "").trim();
    var script = el.find('[language="javascript"]').text() || "";
    var picked = caitlinPick(script);
    if (!picked) return;
    (picked.images || []).forEach(function (item) {
      data.read.push({ img: proxy.image(caitlinImg(picked.server, picked.folder, item.sort, item.extension)), readId: item.sort });
    });
  });
  return data;
}
