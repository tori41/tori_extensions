// Lnori plugin for Tori API (goja host).
// Ported from tori_api/controllers/novel/lnori.go
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
// Chapter lists are cached 5min in the host store so read() can resolve
// prev/next without refetching (mirrors the Go in-memory cache).

function lnAbs(u) {
  var s = (u === null || u === undefined) ? "" : String(u).trim();
  if (s === "") return "";
  if (s.indexOf("http://") === 0 || s.indexOf("https://") === 0) return s;
  if (s.indexOf("//") === 0) return "https:" + s;
  if (s.indexOf("/") === 0) return BASE_URL + s;
  return BASE_URL + "/" + s;
}

function latest() {
  var body = http.get(BASE_URL + "/library");
  if (!body) return [];
  var withYear = [];
  load(body)("article.card").each(function (i, el) {
    var href = el.find("a").attr("href") || "";
    withYear.push({
      item: {
        title: el.find("h2 span").text(),
        img: el.find("img").attr("src") || "",
        slug: href,
        source: SOURCE_ID,
        url: BASE_URL + href
      },
      year: el.find("span.year-badge").text()
    });
  });
  // Sort by year descending (latest first), mirroring Go's
  // slices.SortFunc — an *unstable* pdqsort. Within-year order is a
  // deterministic artifact of that algorithm, so it is replicated
  // exactly (lnPdqsort) rather than using the stable Array.sort.
  lnPdqsort(withYear, 0, withYear.length, 32 - Math.clz32(withYear.length));
  var out = [];
  for (var k = 0; k < withYear.length; k++) out.push(withYear[k].item);
  return out;
}

function lnCmpYear(a, b) {
  // Go: strings.Compare(b.year, a.year). Years are ASCII; < matches bytes.
  var x = b.year, y = a.year;
  if (x === y) return 0;
  return x < y ? -1 : 1;
}

function lnInsertion(data, a, b) {
  for (var i = a + 1; i < b; i++) {
    for (var j = i; j > a && lnCmpYear(data[j], data[j - 1]) < 0; j--) {
      var t = data[j]; data[j] = data[j - 1]; data[j - 1] = t;
    }
  }
}

function lnSiftDown(data, lo, hi, first) {
  var root = lo;
  for (;;) {
    var child = 2 * root + 1;
    if (child >= hi) break;
    if (child + 1 < hi && lnCmpYear(data[first + child], data[first + child + 1]) < 0) child++;
    if (!(lnCmpYear(data[first + root], data[first + child]) < 0)) return;
    var t = data[first + root]; data[first + root] = data[first + child]; data[first + child] = t;
    root = child;
  }
}

function lnHeapSort(data, a, b) {
  var first = a, n = b - a;
  for (var i = ((n - 1) / 2) | 0; i >= 0; i--) lnSiftDown(data, i, n, first);
  for (var k = n - 1; k >= 0; k--) {
    var t = data[first]; data[first] = data[first + k]; data[first + k] = t;
    lnSiftDown(data, 0, k, first);
  }
}

function lnOrder2(data, a, b, st) {
  if (lnCmpYear(data[b], data[a]) < 0) { st.swaps++; return [b, a]; }
  return [a, b];
}

function lnMedian(data, a, b, c, st) {
  var r = lnOrder2(data, a, b, st); a = r[0]; b = r[1];
  r = lnOrder2(data, b, c, st); b = r[0]; c = r[1];
  r = lnOrder2(data, a, b, st); a = r[0]; b = r[1];
  return b;
}

function lnChoosePivot(data, a, b, st) {
  var l = b - a;
  var i = a + (((l / 4) | 0) * 1), j = a + (((l / 4) | 0) * 2), k = a + (((l / 4) | 0) * 3);
  if (l >= 8) {
    if (l >= 50) {
      i = lnMedian(data, i - 1, i, i + 1, st);
      j = lnMedian(data, j - 1, j, j + 1, st);
      k = lnMedian(data, k - 1, k, k + 1, st);
    }
    j = lnMedian(data, i, j, k, st);
  }
  if (st.swaps === 0) return [j, 1];
  if (st.swaps === 12) return [j, 2];
  return [j, 0];
}

function lnReverseRange(data, a, b) {
  var i = a, j = b - 1;
  while (i < j) {
    var t = data[i]; data[i] = data[j]; data[j] = t;
    i++; j--;
  }
}

function lnPartition(data, a, b, pivot) {
  var t = data[a]; data[a] = data[pivot]; data[pivot] = t;
  var i = a + 1, j = b - 1;
  while (i <= j && lnCmpYear(data[i], data[a]) < 0) i++;
  while (i <= j && !(lnCmpYear(data[j], data[a]) < 0)) j--;
  if (i > j) {
    t = data[j]; data[j] = data[a]; data[a] = t;
    return [j, true];
  }
  t = data[i]; data[i] = data[j]; data[j] = t; i++; j--;
  for (;;) {
    while (i <= j && lnCmpYear(data[i], data[a]) < 0) i++;
    while (i <= j && !(lnCmpYear(data[j], data[a]) < 0)) j--;
    if (i > j) break;
    t = data[i]; data[i] = data[j]; data[j] = t; i++; j--;
  }
  t = data[j]; data[j] = data[a]; data[a] = t;
  return [j, false];
}

function lnPartitionEqual(data, a, b, pivot) {
  var t = data[a]; data[a] = data[pivot]; data[pivot] = t;
  var i = a + 1, j = b - 1;
  for (;;) {
    while (i <= j && !(lnCmpYear(data[a], data[i]) < 0)) i++;
    while (i <= j && lnCmpYear(data[a], data[j]) < 0) j--;
    if (i > j) break;
    t = data[i]; data[i] = data[j]; data[j] = t; i++; j--;
  }
  return i;
}

function lnPartialInsertion(data, a, b) {
  for (var s = 0; s < 5; s++) {
    var i = a + 1;
    while (i < b && !(lnCmpYear(data[i], data[i - 1]) < 0)) i++;
    if (i === b) return true;
    if (b - a < 50) return false;
    var t = data[i]; data[i] = data[i - 1]; data[i - 1] = t;
    if (i - a >= 2) {
      // NOTE: Go checks j >= 1 (not j > a) — replicated verbatim.
      for (var j = i - 1; j >= 1; j--) {
        if (!(lnCmpYear(data[j], data[j - 1]) < 0)) break;
        t = data[j]; data[j] = data[j - 1]; data[j - 1] = t;
      }
    }
    if (b - i >= 2) {
      for (var k = i + 1; k < b; k++) {
        if (!(lnCmpYear(data[k], data[k - 1]) < 0)) break;
        t = data[k]; data[k] = data[k - 1]; data[k - 1] = t;
      }
    }
  }
  return false;
}

function lnBreakPatterns(data, a, b) {
  var length = b - a;
  if (length >= 8) {
    // Exact uint64 xorshift via 32-bit halves (only low bits are used).
    var hi = 0, lo = length >>> 0;
    var mid2 = a + (((length / 4) | 0) * 2);
    for (var idx = mid2 - 1; idx <= mid2 + 1; idx++) {
      // One xorshift64 Next(): s ^= s<<13; s ^= s>>7; s ^= s<<17
      // (32-bit halves; only the low bits feed `other` below).
      var s1h = (hi ^ (((hi << 13) | (lo >>> 19)) >>> 0)) >>> 0;
      var s1l = (lo ^ ((lo << 13) >>> 0)) >>> 0;
      var s2h = (s1h ^ (s1h >>> 7)) >>> 0;
      var s2l = (s1l ^ (((s1l >>> 7) | ((s1h & 127) << 25)) >>> 0)) >>> 0;
      nhi = (s2h ^ (((s2h << 17) | (s2l >>> 15)) >>> 0)) >>> 0;
      nlo = (s2l ^ ((s2l << 17) >>> 0)) >>> 0;
      hi = nhi; lo = nlo;
      var mod = 1 << (32 - Math.clz32(length));
      var other = lo & (mod - 1);
      if (other >= length) other -= length;
      var tt = data[idx]; data[idx] = data[a + other]; data[a + other] = tt;
    }
  }
}

function lnPdqsort(data, a, b, limit) {
  var wasBalanced = true, wasPartitioned = true;
  for (;;) {
    var length = b - a;
    if (length <= 12) { lnInsertion(data, a, b); return; }
    if (limit === 0) { lnHeapSort(data, a, b); return; }
    if (!wasBalanced) { lnBreakPatterns(data, a, b); limit--; }
    var st = { swaps: 0 };
    var pr = lnChoosePivot(data, a, b, st);
    var pivot = pr[0], hint = pr[1];
    if (hint === 2) {
      lnReverseRange(data, a, b);
      pivot = (b - 1) - (pivot - a);
      hint = 1;
    }
    if (wasBalanced && wasPartitioned && hint === 1) {
      if (lnPartialInsertion(data, a, b)) return;
    }
    if (a > 0 && !(lnCmpYear(data[a - 1], data[pivot]) < 0)) {
      a = lnPartitionEqual(data, a, b, pivot);
      continue;
    }
    var qr = lnPartition(data, a, b, pivot);
    var mid = qr[0];
    wasPartitioned = qr[1];
    var leftLen = mid - a, rightLen = b - mid;
    var threshold = (length / 8) | 0;
    if (leftLen < rightLen) {
      wasBalanced = leftLen >= threshold;
      lnPdqsort(data, a, mid, limit);
      a = mid + 1;
    } else {
      wasBalanced = rightLen >= threshold;
      lnPdqsort(data, mid + 1, b, limit);
      b = mid;
    }
  }
}

function search(query) {
  var q = String(query || "").toLowerCase();
  var body = http.get(BASE_URL + "/library");
  if (!body) return [];
  var out = [];
  load(body)("article.card").each(function (i, el) {
    var title = el.find("h2 span").text();
    if (q === "" || title.toLowerCase().indexOf(q) !== -1) {
      var href = el.find("a").attr("href") || "";
      out.push({
        title: title,
        img: el.find("img").attr("src") || "",
        slug: href,
        source: SOURCE_ID,
        url: BASE_URL + href
      });
    }
  });
  return out;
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
  out.title = doc("h1.s-title").text();
  out.img = doc("figure.cover-wrap > img").attr("src") || "";
  out.desc = doc("p.description").text().trim();
  var author = doc("p.author").text();
  out.artists.push({ name: author, slug: author });
  doc("nav.tags-box a").each(function (i, el) {
    var t = el.text();
    out.tags.push({ name: t, slug: t });
  });
  var list = [];
  doc("article.card").each(function (i, el) {
    var href = el.find("h3 a").attr("href") || "";
    list.push({
      ch: el.find("h3 a").text() + el.find('p[class="card-sub"]').text(),
      title: "",
      by: "",
      createdAt: "",
      chId: href,
      url: BASE_URL + href
    });
  });
  list.reverse();
  out.chapters = list;
  if (list.length > 0) cache.set("chapters:" + slug, list, 300);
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
  if (body) {
    var doc = load(body);
    var titleText = doc("h1#book-title").text();
    var titleParts = String(titleText).split(", ");
    data.title = titleParts[0].trim();
    if (titleParts.length > 1) data.ch = titleParts[1].trim();
    var html = doc("article.content-body").html();
    if (html) data.read.content = utils.readability(html);
  }
  // Chapters are stored newest-first; i+1 is prev (older), i-1 is next.
  var cached = cache.get("chapters:" + slug);
  if (cached) {
    for (var i = 0; i < cached.length; i++) {
      if (cached[i].chId === (chId || "")) {
        if (i < cached.length - 1) {
          data.prev = { ch: cached[i + 1].ch, chId: cached[i + 1].chId, url: cached[i + 1].url };
        }
        if (i > 0) {
          data.next = { ch: cached[i - 1].ch, chId: cached[i - 1].chId, url: cached[i - 1].url };
        }
        break;
      }
    }
  }
  return data;
}
