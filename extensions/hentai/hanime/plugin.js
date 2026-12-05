// Hanime plugin for Tori API (goja host).
// Ported from tori_api/controllers/hentai/hanime.go.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Notes: catalog comes from guest.freeanimehentai.net/api/v11/search_hvs
// (x-signature headers, 10m shared cache); latest/search/filter paginate
// client-side (24/page). Watch seals the handshake via the host
// hanimeSeal bridge (random IV) and opens x-token via hanimeOpen, then
// runs sources through proxy.video m3u8. Relative dates are local JS.
// proxy.image adds &source= (host bridge no-op; Go omits it).
var HN_GUEST = "https://guest.freeanimehentai.net/api/v11/search_hvs";
var HN_AUTH = "https://auth.hanime.tv";
var HN_ORIGIN = "https://hanime.tv";
var HN_PLAYER = "https://player.hanime.tv";
var HN_PAGE = 24;

var HN_EP_SUFFIX = /\s(\d{1,3})$/;
var HN_PREFIX_END = /[\s\-×x]$/;
var HN_SEASON = /\s+Season\s+(\d{1,3})$/i;
var HN_EP = /\s+Ep\s+(\d{1,3})$/i;
var HN_TRAIL = /\s+(\d{1,3})$/;

function hnSig() {
  var ts = Math.floor(Date.now() / 1000);
  var input = ts + ",Xkdi29," + HN_ORIGIN + ",mn2," + ts;
  return { signature: utils.sha256(input), time: String(ts) };
}

function hnSigHeaders(extra) {
  var sig = hnSig();
  var h = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
    "Accept": "application/json",
    "Accept-Language": "en-US,en;q=0.9",
    "Origin": HN_ORIGIN,
    "Referer": BASE_URL + "/",
    "x-signature": sig.signature,
    "x-time": sig.time,
    "x-signature-version": "web2",
    "x-session-token": "",
    "x-user-license": "",
    "x-csrf-token": "",
    "x-license": ""
  };
  if (extra) for (var k in extra) h[k] = extra[k];
  return { headers: h, sig: sig };
}

function hnHits() {
  try {
    var cached = cache.get("hv11");
    if (cached && cached.length !== undefined && cached.length > 0) return cached;
  } catch (e) { /* no cache bridge */ }
  var s = hnSigHeaders();
  var body = http.get(HN_GUEST, { headers: s.headers });
  if (!body) return null;
  var parsed;
  try {
    parsed = JSON.parse(body);
  } catch (e) {
    return null;
  }
  var hits = (parsed && parsed.data) || [];
  if (!hits.length) return null;
  try {
    cache.set("hv11", hits, 600);
  } catch (e) { /* no cache bridge */ }
  return hits;
}

function hnCreated(h) {
  h = h || {};
  if (h.created_at_unix) return h.created_at_unix;
  return h.released_at_unix || 0;
}

function hnCleanTitle(title) {
  var trimmed = String(title || "").trim();
  if (trimmed.indexOf(" Ep ") >= 0) return trimmed.split(" Ep ")[0].trim();
  var m = trimmed.match(HN_EP_SUFFIX);
  if (!m) return trimmed;
  var before = trimmed.substring(0, m.index);
  var bt = before.trim();
  if (bt.length >= 6 && bt.substring(bt.length - 6).toLowerCase() === "season") return trimmed;
  if (HN_PREFIX_END.test(before.charAt(before.length - 1))) return trimmed;
  return bt;
}

function hnParseEp(rawName, seriesName, fallback) {
  if (!rawName) return fallback;
  var trimmed = String(rawName).trim();
  if (HN_SEASON.test(trimmed)) return fallback;
  var m = trimmed.match(HN_EP);
  if (m) {
    var n = parseInt(m[1], 10);
    if (!isNaN(n)) return n;
  }
  m = trimmed.match(HN_TRAIL);
  if (m) {
    var before = trimmed.substring(0, m.index).trim();
    if (before.toLowerCase() === String(seriesName).toLowerCase()) {
      var k = parseInt(m[1], 10);
      if (!isNaN(k)) return k;
    }
  }
  return fallback;
}

function hnFormatEp(rawName, seriesName, idx) {
  var fallback = idx + 1;
  if (!rawName) return [String(fallback), ""];
  var trimmed = String(rawName).trim();
  var m = trimmed.match(HN_SEASON);
  if (m) return [m[1], "Season " + m[1] + " - Episode " + fallback];
  m = trimmed.match(HN_EP);
  if (m) return [m[1], ""];
  m = trimmed.match(HN_TRAIL);
  if (m) {
    var before = trimmed.substring(0, m.index).trim();
    if (before.toLowerCase() === String(seriesName).toLowerCase()) return [m[1], ""];
  }
  return [String(fallback), trimmed];
}

function hnDedup(hits) {
  var seen = {};
  var out = [];
  hits.forEach(function (h) {
    var key = hnCleanTitle(h.name).toLowerCase();
    if (seen[key]) return;
    seen[key] = true;
    out.push(h);
  });
  return out;
}

function hnSortNewest(hits) {
  return hits.slice().sort(function (a, b) { return hnCreated(b) - hnCreated(a); });
}

function hnToLatest(item) {
  return {
    title: hnCleanTitle(item.name),
    source: SOURCE_ID,
    img: proxy.image(item.cover_url || ""),
    slug: item.slug || "",
    url: BASE_URL + "/videos/hentai/" + (item.slug || "")
  };
}

function hnPaginate(hits, page) {
  var p = parseInt(page, 10);
  if (isNaN(p) || p < 1) p = 1;
  var from = (p - 1) * HN_PAGE;
  if (from >= hits.length) return [];
  return hits.slice(from, Math.min(from + HN_PAGE, hits.length)).map(hnToLatest);
}

// hnRelative mirrors utils.FormatRelativeDate (Go): "x minutes ago",
// "yesterday", etc. Hanime passes RFC3339 strings (Date.parse covers).
function hnRelative(dateStr) {
  if (!dateStr) return "";
  var t = Date.parse(dateStr);
  if (isNaN(t)) return String(dateStr);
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

function hnNormSlug(slug) {
  var s = String(slug || "");
  if (s.indexOf("id=") >= 0) s = s.split("id=")[1].split("&")[0];
  return s.split("?")[0];
}

function latest(page) {
  var hits = hnHits();
  if (!hits) return [];
  return hnPaginate(hnDedup(hnSortNewest(hits)), page);
}

function search(query, page) {
  var hits = hnHits();
  if (!hits) return [];
  var q = String(query || "").toLowerCase().trim();
  var filtered = hits;
  if (q !== "") {
    filtered = hits.filter(function (hit) {
      if (String(hit.name || "").toLowerCase().indexOf(q) >= 0) return true;
      if (String(hit.brand || "").toLowerCase().indexOf(q) >= 0) return true;
      for (var i = 0; i < (hit.tags || []).length; i++) {
        if (String(hit.tags[i] || "").toLowerCase().indexOf(q) >= 0) return true;
      }
      return false;
    });
  }
  return hnPaginate(hnDedup(hnSortNewest(filtered)), page);
}

function info(slug) {
  slug = hnNormSlug(slug);
  var hits = hnHits();
  var hit = null;
  (hits || []).forEach(function (h) {
    if (!hit && h.slug === slug) hit = h;
  });
  if (!hit) return null;
  var seriesName = hnCleanTitle(hit.name);
  var year = "";
  if (hit.released_at) {
    year = String(hit.released_at).split("T")[0];
    if (year.length > 4) year = year.substring(0, 4);
  } else if (hit.released_at_unix) {
    year = String(new Date(hit.released_at_unix * 1000).getUTCFullYear());
  }
  var cover = hit.cover_url || hit.poster_url || "";
  var data = {
    title: seriesName, slug: hit.slug, img: cover ? proxy.image(cover) : "",
    url: BASE_URL + "/videos/hentai/" + hit.slug, year: year,
    rating: String(Math.trunc(Number(hit.rating) || 0)),
    type: "", creator: hit.brand || "", source: SOURCE_ID, alternativeTitle: "",
    status: "N/A", desc: "", tags: [], episodes: [],
    totalEpisodes: 0, totalPages: 0, currentPage: 0
  };
  try {
    data.desc = utils.cleanTextAdvanced(hit.description || "");
  } catch (e) { data.desc = hit.description || ""; }
  (hit.tags || []).forEach(function (t) {
    data.tags.push({ name: t, slug: t });
  });
  var series = (hits || []).filter(function (h) {
    return hnCleanTitle(h.name) === seriesName;
  });
  if (series.length === 0) series = [hit];
  series = hnSortNewest(series);
  series.forEach(function (h, idx) {
    var ft = hnFormatEp(h.name, seriesName, idx);
    var created = "";
    if (hnCreated(h) !== 0) {
      created = hnRelative(new Date(hnCreated(h) * 1000).toISOString());
    }
    data.episodes.push({
      ep: ft[0], title: ft[1], by: h.brand || "", createdAt: created,
      url: BASE_URL + "/videos/hentai/" + h.slug, epId: h.slug
    });
  });
  return data;
}

function hnStrList(v) {
  if (v === undefined || v === null) return [];
  if (Array.isArray(v)) {
    return v.map(function (x) { return String(x); }).filter(function (x) { return x !== ""; });
  }
  var s = String(v);
  return s === "" ? [] : [s];
}

// Deterministic day-seeded shuffle (Go filter random mode). The LCG is
// exact 64-bit (BigInt); negative draws are clamped to range — Go would
// index out of range and 500 (latent upstream bug), JS keeps serving.
function hnShuffleDay(arr) {
  var out = arr.slice();
  var seed = Math.floor(Date.now() / 1000 / 86400);
  var M = 18446744073709551616n;
  var rng = (BigInt(seed) * 2654435761n + 1n) % M;
  function draw(i) {
    rng = (rng * 6364136223846793005n + 1442695040888963407n) % M;
    var signed = rng >> 33n;
    if (signed >= 9223372036854775808n) signed -= M;
    var mod = BigInt(i + 1);
    var m = signed % mod;
    if (m < 0n) m += mod;
    return Number(m);
  }
  for (var i = out.length - 1; i > 0; i--) {
    var j = draw(i);
    var tmp = out[i]; out[i] = out[j]; out[j] = tmp;
  }
  return out;
}

function filterValues() {
  return [{name:"Search",key:"s",placeholder:"Search hanime...",type:"input"},{name:"Tags",key:"tags",type:"multi-select-checkbox",values:[{name:"3D",slug:"3D"},{name:"AHEGAO",slug:"AHEGAO"},{name:"ANAL",slug:"ANAL"},{name:"BDSM",slug:"BDSM"},{name:"BIG BOOBS",slug:"BIG BOOBS"},{name:"BLOW JOB",slug:"BLOW JOB"},{name:"BONDAGE",slug:"BONDAGE"},{name:"BOOB JOB",slug:"BOOB JOB"},{name:"CENSORED",slug:"CENSORED"},{name:"COMEDY",slug:"COMEDY"},{name:"COSPLAY",slug:"COSPLAY"},{name:"CREAMPIE",slug:"CREAMPIE"},{name:"DARK SKIN",slug:"DARK SKIN"},{name:"FACIAL",slug:"FACIAL"},{name:"FANTASY",slug:"FANTASY"},{name:"FILMED",slug:"FILMED"},{name:"FOOT JOB",slug:"FOOT JOB"},{name:"FUTANARI",slug:"FUTANARI"},{name:"GANGBANG",slug:"GANGBANG"},{name:"GLASSES",slug:"GLASSES"},{name:"HAND JOB",slug:"HAND JOB"},{name:"HAREM",slug:"HAREM"},{name:"HD",slug:"HD"},{name:"HORROR",slug:"HORROR"},{name:"INCEST",slug:"INCEST"},{name:"INFLATION",slug:"INFLATION"},{name:"LACTATION",slug:"LACTATION"},{name:"LOLI",slug:"LOLI"},{name:"MAID",slug:"MAID"},{name:"MASTURBATION",slug:"MASTURBATION"},{name:"MILF",slug:"MILF"},{name:"MIND BREAK",slug:"MIND BREAK"},{name:"MIND CONTROL",slug:"MIND CONTROL"},{name:"MONSTER",slug:"MONSTER"},{name:"NEKOMIMI",slug:"NEKOMIMI"},{name:"NTR",slug:"NTR"},{name:"NURSE",slug:"NURSE"},{name:"ORGY",slug:"ORGY"},{name:"PLOT",slug:"PLOT"},{name:"POV",slug:"POV"},{name:"PREGNANT",slug:"PREGNANT"},{name:"PUBLIC SEX",slug:"PUBLIC SEX"},{name:"RAPE",slug:"RAPE"},{name:"REVERSE RAPE",slug:"REVERSE RAPE"},{name:"RIMJOB",slug:"RIMJOB"},{name:"SCAT",slug:"SCAT"},{name:"SCHOOL GIRL",slug:"SCHOOL GIRL"},{name:"SHOTA",slug:"SHOTA"},{name:"SOFTCORE",slug:"SOFTCORE"},{name:"SWIMSUIT",slug:"SWIMSUIT"},{name:"TEACHER",slug:"TEACHER"},{name:"TENTACLE",slug:"TENTACLE"},{name:"THREESOME",slug:"THREESOME"},{name:"TOYS",slug:"TOYS"},{name:"TRAP",slug:"TRAP"},{name:"TSUNDERE",slug:"TSUNDERE"},{name:"UGLY BASTARD",slug:"UGLY BASTARD"},{name:"UNCENSORED",slug:"UNCENSORED"},{name:"VANILLA",slug:"VANILLA"},{name:"VIRGIN",slug:"VIRGIN"},{name:"WATERSPORTS",slug:"WATERSPORTS"},{name:"X-RAY",slug:"X-RAY"},{name:"YAOI",slug:"YAOI"},{name:"YURI",slug:"YURI"}]},{name:"Blacklisted Tags",key:"blacklist",type:"multi-select-checkbox",values:[{name:"3D",slug:"3D"},{name:"AHEGAO",slug:"AHEGAO"},{name:"ANAL",slug:"ANAL"},{name:"BDSM",slug:"BDSM"},{name:"BIG BOOBS",slug:"BIG BOOBS"},{name:"BLOW JOB",slug:"BLOW JOB"},{name:"BONDAGE",slug:"BONDAGE"},{name:"BOOB JOB",slug:"BOOB JOB"},{name:"CENSORED",slug:"CENSORED"},{name:"COMEDY",slug:"COMEDY"},{name:"COSPLAY",slug:"COSPLAY"},{name:"CREAMPIE",slug:"CREAMPIE"},{name:"DARK SKIN",slug:"DARK SKIN"},{name:"FACIAL",slug:"FACIAL"},{name:"FANTASY",slug:"FANTASY"},{name:"FILMED",slug:"FILMED"},{name:"FOOT JOB",slug:"FOOT JOB"},{name:"FUTANARI",slug:"FUTANARI"},{name:"GANGBANG",slug:"GANGBANG"},{name:"GLASSES",slug:"GLASSES"},{name:"HAND JOB",slug:"HAND JOB"},{name:"HAREM",slug:"HAREM"},{name:"HD",slug:"HD"},{name:"HORROR",slug:"HORROR"},{name:"INCEST",slug:"INCEST"},{name:"INFLATION",slug:"INFLATION"},{name:"LACTATION",slug:"LACTATION"},{name:"LOLI",slug:"LOLI"},{name:"MAID",slug:"MAID"},{name:"MASTURBATION",slug:"MASTURBATION"},{name:"MILF",slug:"MILF"},{name:"MIND BREAK",slug:"MIND BREAK"},{name:"MIND CONTROL",slug:"MIND CONTROL"},{name:"MONSTER",slug:"MONSTER"},{name:"NEKOMIMI",slug:"NEKOMIMI"},{name:"NTR",slug:"NTR"},{name:"NURSE",slug:"NURSE"},{name:"ORGY",slug:"ORGY"},{name:"PLOT",slug:"PLOT"},{name:"POV",slug:"POV"},{name:"PREGNANT",slug:"PREGNANT"},{name:"PUBLIC SEX",slug:"PUBLIC SEX"},{name:"RAPE",slug:"RAPE"},{name:"REVERSE RAPE",slug:"REVERSE RAPE"},{name:"RIMJOB",slug:"RIMJOB"},{name:"SCAT",slug:"SCAT"},{name:"SCHOOL GIRL",slug:"SCHOOL GIRL"},{name:"SHOTA",slug:"SHOTA"},{name:"SOFTCORE",slug:"SOFTCORE"},{name:"SWIMSUIT",slug:"SWIMSUIT"},{name:"TEACHER",slug:"TEACHER"},{name:"TENTACLE",slug:"TENTACLE"},{name:"THREESOME",slug:"THREESOME"},{name:"TOYS",slug:"TOYS"},{name:"TRAP",slug:"TRAP"},{name:"TSUNDERE",slug:"TSUNDERE"},{name:"UGLY BASTARD",slug:"UGLY BASTARD"},{name:"UNCENSORED",slug:"UNCENSORED"},{name:"VANILLA",slug:"VANILLA"},{name:"VIRGIN",slug:"VIRGIN"},{name:"WATERSPORTS",slug:"WATERSPORTS"},{name:"X-RAY",slug:"X-RAY"},{name:"YAOI",slug:"YAOI"},{name:"YURI",slug:"YURI"}]},{name:"Brands",key:"brands",type:"multi-select-checkbox",values:[{name:"37C-Binetsu",slug:"37c-binetsu"},{name:"Adult Source Media",slug:"adult-source-media"},{name:"Ajia-Do",slug:"ajia-do"},{name:"Almond Collective",slug:"almond-collective"},{name:"Alpha Polis",slug:"alpha-polis"},{name:"Ameliatie",slug:"ameliatie"},{name:"Amour",slug:"amour"},{name:"Animac",slug:"animac"},{name:"Antechinus",slug:"antechinus"},{name:"APPP",slug:"appp"},{name:"Arms",slug:"arms"},{name:"Bishop",slug:"bishop"},{name:"Blue Eyes",slug:"blue-eyes"},{name:"BOMB! CUTE! BOMB!",slug:"bomb-cute-bomb"},{name:"Bootleg",slug:"bootleg"},{name:"BreakBottle",slug:"breakbottle"},{name:"BugBug",slug:"bugbug"},{name:"Bunnywalker",slug:"bunnywalker"},{name:"Celeb",slug:"celeb"},{name:"Central Park Media",slug:"central-park-media"},{name:"ChiChinoya",slug:"chichinoya"},{name:"Chocolat",slug:"chocolat"},{name:"ChuChu",slug:"chuchu"},{name:"Circle Tribute",slug:"circle-tribute"},{name:"CoCoans",slug:"cocoans"},{name:"Collaboration Works",slug:"collaboration-works"},{name:"Comet",slug:"comet"},{name:"Comic Media",slug:"comic-media"},{name:"Cosmos",slug:"cosmos"},{name:"Cranberry",slug:"cranberry"},{name:"Crimson",slug:"crimson"},{name:"D3",slug:"d3"},{name:"Daiei",slug:"daiei"},{name:"demodemon",slug:"demodemon"},{name:"Digital Works",slug:"digital-works"},{name:"Discovery",slug:"discovery"},{name:"Dollhouse",slug:"dollhouse"},{name:"EBIMARU-DO",slug:"ebimaru-do"},{name:"Echo",slug:"echo"},{name:"ECOLONUN",slug:"ecolonun"},{name:"Edge",slug:"edge"},{name:"Erozuki",slug:"erozuki"},{name:"evee",slug:"evee"},{name:"FINAL FUCK 7",slug:"final-fuck-7"},{name:"Five Ways",slug:"five-ways"},{name:"Friends Media Station",slug:"friends-media-station"},{name:"Front Line",slug:"front-line"},{name:"fruit",slug:"fruit"},{name:"Godoy",slug:"godoy"},{name:"GOLD BEAR",slug:"gold-bear"},{name:"gomasioken",slug:"gomasioken"},{name:"Green Bunny",slug:"green-bunny"},{name:"Groover",slug:"groover"},{name:"Hoods Entertainment",slug:"hoods-entertainment"},{name:"Hot Bear",slug:"hot-bear"},{name:"Hykobo",slug:"hykobo"},{name:"IRONBELL",slug:"ironbell"},{name:"Ivory Tower",slug:"ivory-tower"},{name:"J.C.",slug:"j-c"},{name:"Jellyfish",slug:"jellyfish"},{name:"Jewel",slug:"jewel"},{name:"Jumondo",slug:"jumondo"},{name:"kate_sai",slug:"kate_sai"},{name:"KENZsoft",slug:"kenzsoft"},{name:"King Bee",slug:"king-bee"},{name:"Kitty Media",slug:"kitty-media"},{name:"Knack",slug:"knack"},{name:"Kuril",slug:"kuril"},{name:"L.",slug:"l"},{name:"Lemon Heart",slug:"lemon-heart"},{name:"Lilix",slug:"lilix"},{name:"Lune Pictures",slug:"lune-pictures"},{name:"Magic Bus",slug:"magic-bus"},{name:"Magin Label",slug:"magin-label"},{name:"Majin Petit",slug:"majin-petit"},{name:"Marigold",slug:"marigold"},{name:"Mary Jane",slug:"mary-jane"},{name:"MediaBank",slug:"mediabank"},{name:"Media Blasters",slug:"media-blasters"},{name:"Metro Notes",slug:"metro-notes"},{name:"Milky",slug:"milky"},{name:"MiMiA Cute",slug:"mimia-cute"},{name:"Moon Rock",slug:"moon-rock"},{name:"Moonstone Cherry",slug:"moonstone-cherry"},{name:"Mousou Senka",slug:"mousou-senka"},{name:"MS Pictures",slug:"ms-pictures"},{name:"Muse",slug:"muse"},{name:"N43",slug:"n43"},{name:"Nihikime no Dozeu",slug:"nihikime-no-dozeu"},{name:"Nikkatsu Video",slug:"nikkatsu-video"},{name:"nur",slug:"nur"},{name:"NuTech Digital",slug:"nutech-digital"},{name:"Obtain Future",slug:"obtain-future"},{name:"Otodeli",slug:"otodeli"},{name:"@ OZ",slug:"oz"},{name:"Pashmina",slug:"pashmina"},{name:"Passione",slug:"passione"},{name:"Peach Pie",slug:"peach-pie"},{name:"Pinkbell",slug:"pinkbell"},{name:"Pink Pineapple",slug:"pink-pineapple"},{name:"Pix",slug:"pix"},{name:"Pixy Soft",slug:"pixy-soft"},{name:"Pocomo Premium",slug:"pocomo-premium"},{name:"PoRO",slug:"poro"},{name:"Project No.9",slug:"project-no-9"},{name:"Pumpkin Pie",slug:"pumpkin-pie"},{name:"Queen Bee",slug:"queen-bee"},{name:"Rabbit Gate",slug:"rabbit-gate"},{name:"sakamotoJ",slug:"sakamotoj"},{name:"Sakura Purin",slug:"sakura-purin"},{name:"SANDWICHWORKS",slug:"sandwichworks"},{name:"Schoolzone",slug:"schoolzone"},{name:"seismic",slug:"seismic"},{name:"SELFISH",slug:"selfish"},{name:"Seven",slug:"seven"},{name:"Shadow Prod. Co.",slug:"shadow-prod-co"},{name:"Shelf",slug:"shelf"},{name:"Shinyusha",slug:"shinyusha"},{name:"ShoSai",slug:"shosai"},{name:"Showten",slug:"showten"},{name:"SoftCell",slug:"softcell"},{name:"Soft on Demand",slug:"soft-on-demand"},{name:"SPEED",slug:"speed"},{name:"STARGATE3D",slug:"stargate3d"},{name:"Studio 9 Maiami",slug:"studio-9-maiami"},{name:"Studio Akai Shohosen",slug:"studio-akai-shohosen"},{name:"Studio Deen",slug:"studio-deen"},{name:"Studio Fantasia",slug:"studio-fantasia"},{name:"Studio FOW",slug:"studio-fow"},{name:"studio GGB",slug:"studio-ggb"},{name:"Studio Houkiboshi",slug:"studio-houkiboshi"},{name:"Studio Zealot",slug:"studio-zealot"},{name:"Suiseisha",slug:"suiseisha"},{name:"Suzuki Mirano",slug:"suzuki-mirano"},{name:"SYLD",slug:"syld"},{name:"TDK Core",slug:"tdk-core"},{name:"t japan",slug:"t-japan"},{name:"TNK",slug:"tnk"},{name:"TOHO",slug:"toho"},{name:"Toranoana",slug:"toranoana"},{name:"T-Rex",slug:"t-rex"},{name:"Triangle",slug:"triangle"},{name:"Trimax",slug:"trimax"},{name:"TYS Work",slug:"tys-work"},{name:"U-Jin",slug:"u-jin"},{name:"Umemaro-3D",slug:"umemaro-3d"},{name:"Union Cho",slug:"union-cho"},{name:"Valkyria",slug:"valkyria"},{name:"Vanilla",slug:"vanilla"},{name:"White Bear",slug:"white-bear"},{name:"X City",slug:"x-city"},{name:"yosino",slug:"yosino"},{name:"Y.O.U.C.",slug:"y-o-u-c"},{name:"ZIZ",slug:"ziz"}]},{name:"─────────────────",key:"",type:"separator"},{name:"Censored Filter",key:"censored",type:"select",placeholder:"Select censored filter",values:[{name:"All",slug:"all"},{name:"Uncensored Only",slug:"uncensored"},{name:"Censored Only",slug:"censored"}]},{name:"Tags Mode",key:"tags_mode",type:"select",placeholder:"Select tags mode",values:[{name:"AND",slug:"AND"},{name:"OR",slug:"OR"}]},{name:"Sort By",key:"order_by",type:"select",placeholder:"Select sort",values:[{name:"Uploads",slug:"created_at_unix"},{name:"Views",slug:"views"},{name:"Likes",slug:"likes"},{name:"Release",slug:"released_at_unix"},{name:"Alphabetical",slug:"title_sortable"},{name:"Random",slug:"random"}]},{name:"Ordering",key:"ordering",type:"select",placeholder:"Select ordering",values:[{name:"Descending",slug:"desc"},{name:"Ascending",slug:"asc"}]}];
}

function filter(query, page, params) {
  var p = parseInt(page, 10);
  if (isNaN(p) || p < 1) p = 1;
  params = params || {};
  var q = String(query || "").toLowerCase().trim();
  var censored = String(params.censored || "");
  var tagsMode = String(params.tags_mode || "");
  var orderBy = String(params.order_by || "");
  var ordering = String(params.ordering || "");
  var includedTags = hnStrList(params.tags);
  var blacklistedTags = hnStrList(params.blacklist);
  var brands = hnStrList(params.brands);
  if (tagsMode === "") tagsMode = "OR";
  if (orderBy === "") orderBy = "likes";
  if (ordering === "") ordering = "desc";
  var hits = hnHits();
  if (!hits) return [];
  var filtered = hits.filter(function (hit) {
    if (q !== "") {
      var ok = String(hit.name || "").toLowerCase().indexOf(q) >= 0 ||
        String(hit.brand || "").toLowerCase().indexOf(q) >= 0;
      if (!ok) {
        for (var i = 0; i < (hit.tags || []).length; i++) {
          if (String(hit.tags[i] || "").toLowerCase().indexOf(q) >= 0) { ok = true; break; }
        }
      }
      if (!ok) return false;
    }
    if (censored === "uncensored") {
      if (hit.is_censored) return false;
    } else if (censored === "censored") {
      if (!hit.is_censored) return false;
    }
    if (brands.length > 0) {
      var bm = false;
      var lb = String(hit.brand || "").toLowerCase();
      for (var bi = 0; bi < brands.length; bi++) {
        if (String(brands[bi]).toLowerCase() === lb) { bm = true; break; }
      }
      if (!bm) return false;
    }
    if (includedTags.length > 0) {
      var isAnd = tagsMode.toUpperCase() === "AND";
      var tm = false;
      for (var ti = 0; ti < includedTags.length; ti++) {
        var lt = String(includedTags[ti]).toLowerCase();
        var found = false;
        for (var gi = 0; gi < (hit.tags || []).length; gi++) {
          if (String(hit.tags[gi] || "").toLowerCase() === lt) { found = true; break; }
        }
        if (isAnd && !found) { tm = false; break; }
        if (found) tm = true;
      }
      if (!tm) return false;
    }
    if (blacklistedTags.length > 0) {
      for (var xi = 0; xi < blacklistedTags.length; xi++) {
        var lx = String(blacklistedTags[xi]).toLowerCase();
        for (var yi = 0; yi < (hit.tags || []).length; yi++) {
          if (String(hit.tags[yi] || "").toLowerCase() === lx) return false;
        }
      }
    }
    return true;
  });
  if (orderBy === "random") {
    filtered = hnShuffleDay(filtered);
    filtered = hnDedup(filtered);
    if (ordering === "asc") filtered = filtered.reverse();
  } else {
    filtered = filtered.slice().sort(function (a, b) {
      var less;
      switch (orderBy) {
        case "views": less = (b.views || 0) - (a.views || 0); break;
        case "created_at_unix":
        case "published_at_unix": less = hnCreated(b) - hnCreated(a); break;
        case "released_at_unix": less = (b.released_at_unix || 0) - (a.released_at_unix || 0); break;
        case "title_sortable":
          less = String(b.name || "").toLowerCase() > String(a.name || "").toLowerCase() ? 1 :
            (String(b.name || "").toLowerCase() < String(a.name || "").toLowerCase() ? -1 : 0);
          break;
        default: less = (b.likes || 0) - (a.likes || 0);
      }
      if (ordering === "asc") return less > 0 ? -1 : (less < 0 ? 1 : 0);
      return less;
    });
    filtered = hnDedup(filtered);
  }
  var from = (p - 1) * HN_PAGE;
  if (from >= filtered.length) return [];
  return filtered.slice(from, Math.min(from + HN_PAGE, filtered.length)).map(hnToLatest);
}

function watch(epId, slugParam) {
  var id = String(epId || "");
  if (id === "") id = String(slugParam || "");
  if (id.indexOf("id=") >= 0) id = id.split("id=")[1].split("&")[0];
  id = id.split("?")[0];
  var data = {
    title: "", slug: id, url: BASE_URL + "/videos/hentai/" + id, thumbnail: "",
    source: SOURCE_ID, streams: [], subtitles: []
  };
  var hits = null;
  try { hits = hnHits(); } catch (e) { hits = null; }
  var hit = null;
  (hits || []).forEach(function (h) {
    if (!hit && h.slug === id) hit = h;
  });
  if (hit) {
    data.title = hnCleanTitle(hit.name);
    var poster = hit.poster_url || hit.cover_url || "";
    if (poster) data.thumbnail = proxy.image(poster);
  }
  http.get(BASE_URL + "/videos/hentai/" + id);
  var s = hnSigHeaders();
  var payload = JSON.stringify({
    timestamp_unix: parseInt(s.sig.time, 10),
    directive: "htv_player_handshake",
    slug: id
  });
  var token = "";
  try { token = utils.hanimeSeal(payload); } catch (e) { token = ""; }
  if (token === "") return data;
  var res = http.fetch(HN_AUTH + "/api/v11/handshake", {
    method: "POST",
    body: JSON.stringify({ token: token }),
    headers: {
      "Accept": "application/json",
      "Content-Type": "application/json",
      "Origin": HN_ORIGIN,
      "Referer": BASE_URL + "/",
      "x-signature": s.sig.signature,
      "x-time": s.sig.time,
      "x-signature-version": "web2",
      "x-csrf-token": "null"
    }
  });
  if (!res || res.status === 0) return data;
  var xToken = (res.headers && (res.headers["x-token"] || res.headers["X-Token"])) || "";
  if (!xToken) {
    if (res.headers) {
      for (var k in res.headers) {
        if (String(k).toLowerCase() === "x-token") { xToken = res.headers[k]; break; }
      }
    }
  }
  if (!xToken) return data;
  var opened = "";
  try { opened = utils.hanimeOpen(xToken); } catch (e) { opened = ""; }
  if (!opened) return data;
  var hs;
  try { hs = JSON.parse(opened); } catch (e) { return data; }
  ((hs && hs.sources) || []).forEach(function (src) {
    if (!src || src.kind !== "normal" || !String(src.src || "").trim()) return;
    var streamURL = src.src;
    if (streamURL.indexOf("http") !== 0) streamURL = BASE_URL.replace(/\/+$/, "") + streamURL;
    var label = src.label || "";
    if (!label) label = src.height ? (src.height + "p") : "HLS";
    var quality = src.height ? (src.height + "p") : label;
    var ex = null;
    try { ex = proxy.video("m3u8", streamURL, { referer: HN_PLAYER + "/" }); } catch (e) { ex = null; }
    if (ex && ex.source && ex.source.length > 0) {
      ex.source.forEach(function (v) {
        data.streams.push({
          url: v.url || "", name: v.name || label,
          quality: v.quality || "", type: v.type || ""
        });
      });
      return;
    }
    data.streams.push({ url: streamURL, name: label, quality: quality, type: src.type || "" });
  });
  return data;
}
