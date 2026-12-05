// Hentai One plugin for Tori API (goja host).
// Ported from tori_api/controllers/douj/hentaione.go.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Notes: latest/search/filter share the article-card loop. Info strips
// trailing counts from artist/tag names with /[0-9]+[kK]?/g (verbatim) and
// encodes the reader href via utils.encode for the read id. Read parses the
// Next.js flight payload (\"slides\":[...] ,\"startingPage\":) exactly like
// Go's split/replace/unmarshal chain; readIds are 1-based (verbatim).
// Filter resolves a lowercase tag name to its slug via HENTAIONE_FILTER
// values (verbatim, input compared raw) and drops &type= for "recent".
// Titles strip the "【Hentai Manga】 >> Hentai-One" suffix (verbatim).

function hoPage(p) {
  return (p === undefined || p === null) ? "" : String(p);
}

var HO_CARD_SEL = 'a[class="group mx-auto w-full max-w-[300px] overflow-hidden rounded-lg transition-opacity duration-300 ease-in-out hover:opacity-70"]';
var HO_TITLE_SEL = 'div[class="line-clamp-2 h-10 text-sm transition-colors duration-300 group-hover:text-accent"]';

function hoCards(body) {
  var out = [];
  if (!body) return out;
  load(body)(HO_CARD_SEL).each(function (i, el) {
    var href = el.attr("href") || "";
    out.push({
      title: (el.find(HO_TITLE_SEL).text() || "").trim(),
      source: SOURCE_ID,
      img: proxy.image(el.find("img").attr("src") || ""),
      slug: href,
      url: href.indexOf("http") === 0 ? href : BASE_URL + href
    });
  });
  return out;
}

function hoStripCounts(s) {
  return String(s || "").replace(/[0-9]+[kK]?/g, "");
}

function hoResolveTag(tags) {
  tags = String(tags || "");
  if (tags === "") return "";
  var values = null;
  for (var i = 0; i < HENTAIONE_FILTER_VALUES.length; i++) {
    if (HENTAIONE_FILTER_VALUES[i].key === "tags") {
      values = HENTAIONE_FILTER_VALUES[i].values;
      break;
    }
  }
  if (values) {
    for (var j = 0; j < values.length; j++) {
      if (String(values[j].name).toLowerCase() === tags) {
        tags = values[j].slug;
        break;
      }
    }
  }
  return tags;
}

function hoFilterUrl(tags, sort, page) {
  var t = hoResolveTag(tags);
  var s = (sort === undefined || sort === null) ? "" : String(sort);
  if (s === "recent") return BASE_URL + "/tags/" + t + "?page=" + hoPage(page);
  return BASE_URL + "/tags/" + t + "?page=" + hoPage(page) + "&type=" + s;
}

function hoParseSlides(scriptText) {
  var parts = String(scriptText || "").split('\\"slides\\":');
  if (parts.length < 2) return null;
  var content = parts[1].split(',\\"startingPage\\":')[0];
  content = content.split('\\"').join('"');
  var images;
  try {
    images = JSON.parse(content);
  } catch (e) {
    return null;
  }
  var out = [];
  for (var i = 0; i < images.length; i++) {
    out.push({ img: proxy.image((images[i] && images[i].src) || ""), readId: String(i + 1) });
  }
  return out;
}

function latest(page) {
  return hoCards(http.get(BASE_URL + "?page=" + hoPage(page)));
}

function search(query, page) {
  var q = (query === undefined || query === null) ? "" : String(query);
  return hoCards(http.get(BASE_URL + "/articles/search?keyword=" + utils.encode(q) + "&page=" + hoPage(page)));
}

function info(slug) {
  slug = String(slug || "");
  var pageUrl = BASE_URL + slug;
  var data = {
    title: "", img: "", desc: "", slug: slug, source: SOURCE_ID,
    alternativeTitle: "", year: "", status: "", type: "", url: pageUrl,
    rating: "N/A", artists: [], country: "", tags: [], chapters: [],
    totalChapters: 0, totalPages: 0, currentPage: 0
  };
  var body = http.get(pageUrl);
  if (!body) return data;
  load(body)("body").each(function (i, el) {
    data.title = el.find("h1").text();
    data.img = proxy.image(el.find('img[class="h-full w-full rounded-lg object-cover transition-opacity duration-200 group-hover:opacity-60"]').attr("src") || "");
    data.desc = "\nAlternative Title:\n" + data.title;
    data.desc += "\n\nLanguage: " + el.find("h3:contains('Language')").next().text();
    data.desc += "\nCategory: " + el.find("h3:contains('Category')").next().text();
    el.find("h3:contains('Artists:')").next().each(function (j, s) {
      var name = hoStripCounts(s.text());
      data.artists.push({ name: name, slug: name });
    });
    el.find("h3:contains('Tags:')").nextAll().each(function (j, s) {
      var tname = hoStripCounts(s.text());
      data.tags.push({ name: tname, slug: tname });
    });
    var href = el.find('div[class="mt-2 flex gap-2"] > a').attr("href") || "";
    data.chapters.push({
      ch: "1", title: "", by: "", createdAt: "",
      chId: utils.encode(href), url: BASE_URL + href
    });
  });
  return data;
}

function filter(q, page, params) {
  void q;
  var tags = (params && params.tags !== undefined && params.tags !== null) ? String(params.tags) : "";
  var sort = (params && params.sort !== undefined && params.sort !== null) ? String(params.sort) : "";
  return hoCards(http.get(hoFilterUrl(tags, sort, page)));
}

function filterValues() {
  return HENTAIONE_FILTER_VALUES;
}

function read(id, slug) {
  var raw = "";
  try {
    raw = utils.decode(String(id || ""));
  } catch (e) {
    raw = "";
  }
  var pageUrl = BASE_URL + raw;
  var data = {
    title: "", slug: String(slug || ""), ch: "1", url: pageUrl,
    source: SOURCE_ID, prev: null, next: null, read: []
  };
  var body = http.get(pageUrl);
  if (!body) return data;
  var doc = load(body);
  data.title = (doc("title").text() || "").split("【Hentai Manga】 >> Hentai-One").join("");
  var slides = hoParseSlides(doc("script:contains('slides')").text());
  if (slides === null) return data; // Go ignores unmarshal errors, keeps 200
  slides.forEach(function (s) {
    data.read.push({ img: proxy.image(s.img), readId: s.readId });
  });
  return data;
}

var HENTAIONE_FILTER_VALUES = [
  {
    name: "Sort",
    key: "sort",
    placeholder: "Select Sort",
    type: "select",
    values: [
      { name: "Recent", slug: "recent" },
      { name: "Popular", slug: "popular" }
    ]
  },
  {
    name: "Tags",
    key: "tags",
    placeholder: "milf",
    type: "input",
    values: [
      { name: "sole female", slug: "5744" },
      { name: "big breasts", slug: "186" },
      { name: "sole male", slug: "5745" },
      { name: "nakadashi", slug: "4170" },
      { name: "anal", slug: "69" },
      { name: "group", slug: "1564" },
      { name: "stockings", slug: "5830" },
      { name: "blowjob", slug: "215" },
      { name: "loli", slug: "3358" },
      { name: "mosaic censorship", slug: "3986" },
      { name: "schoolgirl uniform", slug: "5409" },
      { name: "glasses", slug: "1476" },
      { name: "ahegao", slug: "30" },
      { name: "rape", slug: "5056" },
      { name: "full color", slug: "1227" },
      { name: "shota", slug: "5632" },
      { name: "bondage", slug: "230" },
      { name: "yaoi", slug: "7020" },
      { name: "multi-work series", slug: "4058" },
      { name: "dark skin", slug: "718" },
      { name: "x-ray", slug: "6918" },
      { name: "incest", slug: "2224" },
      { name: "milf", slug: "3721" },
      { name: "males only", slug: "3474" },
      { name: "paizuri", slug: "4776" },
      { name: "variant set", slug: "6780" },
      { name: "sex toys", slug: "5457" },
      { name: "twintails", slug: "6560" },
      { name: "defloration", slug: "747" },
      { name: "netorare", slug: "4324" },
      { name: "double penetration", slug: "866" },
      { name: "impregnation", slug: "2215" },
      { name: "ponytail", slug: "4938" },
      { name: "big penis", slug: "191" },
      { name: "collar", slug: "568" },
      { name: "hairy", slug: "1650" },
      { name: "uncensored", slug: "6637" },
      { name: "futanari", slug: "1271" },
      { name: "swimsuit", slug: "6011" },
      { name: "femdom", slug: "1079" },
      { name: "kemonomimi", slug: "2729" },
      { name: "ffm threesome", slug: "1083" },
      { name: "anal intercourse", slug: "71" },
      { name: "big ass", slug: "184" },
      { name: "muscle", slug: "4095" },
      { name: "dilf", slug: "796" },
      { name: "yuri", slug: "7240" },
      { name: "tankoubon", slug: "6166" },
      { name: "sweating", slug: "6007" },
      { name: "cheating", slug: "360" },
      { name: "gloves", slug: "1480" },
      { name: "bbm", slug: "163" },
      { name: "full censorship", slug: "1226" },
      { name: "pregnant", slug: "4959" },
      { name: "pantyhose", slug: "4786" },
      { name: "lactation", slug: "3260" },
      { name: "digital", slug: "11504" },
      { name: "bikini", slug: "194" },
      { name: "sister", slug: "5694" },
      { name: "mind break", slug: "3765" },
      { name: "masturbation", slug: "3548" },
      { name: "tentacles", slug: "6253" },
      { name: "mind control", slug: "3766" },
      { name: "kissing", slug: "2872" },
      { name: "unusual pupils", slug: "6664" },
      { name: "mmf threesome", slug: "3870" },
      { name: "handjob", slug: "1732" },
      { name: "huge breasts", slug: "2068" },
      { name: "tomgirl", slug: "6370" },
      { name: "crossdressing", slug: "625" },
      { name: "exhibitionism", slug: "1041" },
      { name: "schoolboy uniform", slug: "5407" },
      { name: "very long hair", slug: "6788" },
      { name: "urination", slug: "6704" },
      { name: "beauty mark", slug: "175" },
      { name: "mother", slug: "3993" },
      { name: "furry", slug: "1256" },
      { name: "story arc", slug: "5835" },
      { name: "teacher", slug: "6209" },
      { name: "condom", slug: "581" },
      { name: "fingering", slug: "1094" },
      { name: "lingerie", slug: "3335" },
      { name: "harem", slug: "1757" },
      { name: "maid", slug: "3437" },
      { name: "females only", slug: "1078" },
      { name: "bukkake", slug: "242" },
      { name: "tail", slug: "6063" },
      { name: "horns", slug: "2027" },
      { name: "gender change", slug: "1385" },
      { name: "no penetration", slug: "4441" },
      { name: "piercing", slug: "4863" },
      { name: "cunnilingus", slug: "637" },
      { name: "footjob", slug: "1128" },
      { name: "big areolae", slug: "183" },
      { name: "gag", slug: "1314" },
      { name: "stomach deformation", slug: "5834" },
      { name: "catgirl", slug: "321" },
      { name: "prostitution", slug: "4973" },
      { name: "drugs", slug: "898" },
      { name: "rough translation", slug: "7497" },
      { name: "filming", slug: "1092" },
      { name: "small breasts", slug: "5716" },
      { name: "elf", slug: "968" },
      { name: "bunny girl", slug: "248" },
      { name: "garter belt", slug: "1346" },
      { name: "blindfold", slug: "212" },
      { name: "demon girl", slug: "759" },
      { name: "extraneous ads", slug: "8057" },
      { name: "bbw", slug: "165" },
      { name: "inflation", slug: "2233" },
      { name: "virginity", slug: "6802" },
      { name: "tanlines", slug: "6167" },
      { name: "scat", slug: "5403" },
      { name: "gyaru", slug: "1604" },
      { name: "blackmail", slug: "207" },
      { name: "rimjob", slug: "5139" },
      { name: "bald", slug: "149" },
      { name: "first person perspective", slug: "1096" },
      { name: "already uploaded", slug: "8311" },
      { name: "squirting", slug: "5810" },
      { name: "monster", slug: "3957" },
      { name: "sole dickgirl", slug: "5743" },
      { name: "deepthroat", slug: "743" },
      { name: "sleeping", slug: "5707" },
      { name: "kimono", slug: "2786" },
      { name: "halo", slug: "8421" },
      { name: "eye-covering bang", slug: "1047" },
      { name: "bestiality", slug: "181" },
      { name: "vtuber", slug: "6815" },
      { name: "monster girl", slug: "3958" },
      { name: "replaced", slug: "5120" },
      { name: "breast feeding", slug: "236" },
      { name: "bloomers", slug: "214" },
      { name: "leotard", slug: "3303" },
      { name: "thigh high boots", slug: "6295" },
      { name: "vaginal birth", slug: "7841" },
      { name: "inseki", slug: "2251" },
      { name: "inverted nipples", slug: "2266" },
      { name: "slave", slug: "5706" },
      { name: "tomboy", slug: "6369" },
      { name: "corruption", slug: "588" },
      { name: "blowjob face", slug: "216" },
      { name: "nipple stimulation", slug: "7579" },
      { name: "big nipples", slug: "190" },
      { name: "sample", slug: "5329" },
      { name: "humiliation", slug: "2078" },
      { name: "crotch tattoo", slug: "626" },
      { name: "bodysuit", slug: "225" },
      { name: "school swimsuit", slug: "5405" },
      { name: "hair buns", slug: "1646" },
      { name: "business suit", slug: "259" },
      { name: "wings", slug: "6896" },
      { name: "enema", slug: "986" },
      { name: "hairy armpits", slug: "1651" },
      { name: "daughter", slug: "731" },
      { name: "breast expansion", slug: "235" },
      { name: "snuff", slug: "5730" },
      { name: "urethra insertion", slug: "6701" },
      { name: "fox girl", slug: "1136" },
      { name: "cervix penetration", slug: "330" },
      { name: "guro", slug: "1586" },
      { name: "shemale", slug: "5478" },
      { name: "latex", slug: "3279" },
      { name: "smell", slug: "5719" },
      { name: "magical girl", slug: "3423" },
      { name: "shibari", slug: "5483" },
      { name: "focus anal", slug: "1118" },
      { name: "tall girl", slug: "6136" },
      { name: "dick growth", slug: "785" },
      { name: "prostate massage", slug: "4972" },
      { name: "strap-on", slug: "5838" },
      { name: "spanking", slug: "5787" },
      { name: "hidden sex", slug: "1859" },
      { name: "transformation", slug: "6458" },
      { name: "dickgirl on dickgirl", slug: "786" },
      { name: "leg lock", slug: "3294" },
      { name: "drunk", slug: "899" },
      { name: "old man", slug: "4601" },
      { name: "gokkun", slug: "1501" },
      { name: "bdsm", slug: "166" },
      { name: "bisexual", slug: "200" },
      { name: "gaping", slug: "1341" },
      { name: "ryona", slug: "5222" },
      { name: "apron", slug: "100" },
      { name: "facial hair", slug: "1057" },
      { name: "body writing", slug: "223" },
      { name: "dickgirl on male", slug: "787" },
      { name: "exposed clothing", slug: "1043" },
      { name: "incomplete", slug: "2226" },
      { name: "military", slug: "3724" },
      { name: "nurse", slug: "4507" },
      { name: "torture", slug: "6424" },
      { name: "huge penis", slug: "2069" },
      { name: "leash", slug: "3290" },
      { name: "cumflation", slug: "636" },
      { name: "chikan", slug: "402" },
      { name: "tiara", slug: "6302" },
      { name: "pixie cut", slug: "4902" },
      { name: "facesitting", slug: "1056" },
      { name: "oppai loli", slug: "4670" }
    ]
  }
];

