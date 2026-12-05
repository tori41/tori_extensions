var CIN_API = "https://same.yui.pw/api/v6";

function cinDaysIn(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function cinRelative(dateStr) {
  if (dateStr === undefined || dateStr === null) return "";
  var s = String(dateStr).trim();
  if (s === "") return "";
  var t;
  if (/^\d+$/.test(s)) {
    var n = parseInt(s, 10);
    t = s.length === 13 ? n : n * 1000;
  } else {
    var dm = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (dm) {
      var a = parseInt(dm[1], 10), b = parseInt(dm[2], 10), yr = parseInt(dm[3], 10);
      if (a >= 1 && a <= 12 && b >= 1 && b <= cinDaysIn(yr, a)) t = Date.UTC(yr, a - 1, b);
      else if (b >= 1 && b <= 12 && a >= 1 && a <= cinDaysIn(yr, b)) t = Date.UTC(yr, b - 1, a);
      else return s;
    } else if (s.indexOf("/") >= 0) {
      return s;
    } else {
      t = Date.parse(s);
      if (!isNaN(t)) {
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

function cinCards(parsed) {
  var out = [];
  ((parsed && parsed.result) || []).forEach(function (item) {
    var title = (item.title && item.title.pretty) || "";
    var cover = (item.cover && item.cover.t) || "";
    out.push({
      title: title,
      img: cover,
      slug: String(item.id),
      source: SOURCE_ID,
      url: BASE_URL + "/v/" + item.id
    });
  });
  return out;
}

function cinNextData(body) {
  if (!body) return null;
  var txt = "";
  try {
    txt = load(body)('script[id="__NEXT_DATA__"]').text() || "";
  } catch (e) {
    return null;
  }
  if (!txt) return null;
  try {
    return JSON.parse(txt);
  } catch (e) {
    return null;
  }
}

function cinData(parsed) {
  if (parsed && parsed.props && parsed.props.pageProps && parsed.props.pageProps.data) return parsed.props.pageProps.data;
  return null;
}

function cinStr(v) {
  return (v === undefined || v === null) ? "" : String(v);
}

function cinFilterUrl(page, sort, tags) {
  var p = cinStr(page);
  var s = cinStr(sort);
  if (!tags) return CIN_API + "/search/-/" + p + "/" + s;
  var parts = String(tags).split(",");
  var out = [];
  for (var i = 0; i < parts.length; i++) out.push('tags:"' + parts[i].trim() + '"');
  return CIN_API + "/search/" + out.join(" ") + "/" + p + "/" + s;
}

function latest(page, sort, limit) {
  var p = String(page === undefined || page === null ? "" : page);
  if (p === "") p = "1";
  var body = http.get(CIN_API + "/search/english/" + p + "/popular-today");
  if (!body) return [];
  var parsed;
  try {
    parsed = JSON.parse(body);
  } catch (e) {
    return [];
  }
  return cinCards(parsed);
}

function search(q, page, sort, limit) {
  var p = String(page === undefined || page === null ? "" : page);
  if (p === "") p = "1";
  var body = http.get(CIN_API + "/search/" + cinStr(q) + "/" + p + "/popular-today");
  if (!body) return [];
  var parsed;
  try {
    parsed = JSON.parse(body);
  } catch (e) {
    return [];
  }
  return cinCards(parsed);
}

function info(slug, page, limit) {
  slug = String(slug || "");
  var pageUrl = BASE_URL + "/v/" + slug;
  var data = {
    title: "", img: "", desc: "", slug: slug, source: SOURCE_ID,
    alternativeTitle: "", year: "", status: "", type: "", url: pageUrl,
    rating: "N/A", artists: [], country: "", tags: [], chapters: [],
    totalChapters: 0, totalPages: 0, currentPage: 0
  };
  var d = cinData(cinNextData(http.get(pageUrl)));
  if (!d) return data;
  var title = (d.title && d.title.pretty) || "";
  var up = cinRelative(cinStr(d.upload_time));
  data.title = title;
  data.img = ((d.images && d.images.cover) || {}).t || "";
  data.desc = "Language: " + (d.lang || "");
  data.desc += "\nPages: " + cinStr(d.num_pages);
  data.desc += "\nUploaded: " + up;
  data.desc += "\n\nAlternative Title:\n" + ((d.title && d.title.japanese) || "");
  data.desc += "\n" + ((d.title && d.title.english) || "");
  data.desc += "\n" + title;
  data.year = up;
  ((d.tags) || []).forEach(function (tag) {
    data.tags.push({ name: tag.name || "", slug: tag.type || "" });
  });
  data.chapters.push({
    ch: "1", title: "", by: "", createdAt: up,
    chId: cinStr(d.id), url: pageUrl
  });
  return data;
}

function read(id, slug) {
  slug = String(slug || "");
  var pageUrl = BASE_URL + "/v/" + slug;
  var data = {
    title: "", slug: slug, ch: "1", url: pageUrl,
    source: SOURCE_ID, prev: null, next: null, read: []
  };
  var d = cinData(cinNextData(http.get(pageUrl, { insecure: true })));
  if (!d) return data;
  data.title = ((d.title && d.title.pretty) || "");
  var pages = ((d.images && d.images.pages) || []);
  for (var i = 0; i < pages.length; i++) {
    data.read.push({ img: proxy.image(pages[i].t || "", BASE_URL), readId: String(i + 1) });
  }
  return data;
}

function filterValues() {
  return [
    {
      "name": "Sort",
      "key": "sort",
      "placeholder": "Select Sort",
      "type": "select",
      "values": [
        { "name": "Today", "slug": "popular-today" },
        { "name": "Weekly", "slug": "popular-weekly" },
        { "name": "All Time", "slug": "popular" }
      ]
    },
    {
      "name": "Tags",
      "key": "tags",
      "placeholder": "milf,vanilla",
      "type": "input"
    }
  ];
}

function filter(q, page, params) {
  params = params || {};
  var url = cinFilterUrl(page, params.sort, params.tags);
  var body = http.get(url);
  if (!body) return [];
  var parsed;
  try {
    parsed = JSON.parse(body);
  } catch (e) {
    return [];
  }
  return cinCards(parsed);
}
