// Oppai plugin for Tori API (goja host).
// Ported from tori_api/controllers/hentai/oppai.go.
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Notes: latest/search/filter all POST api/search.php (url-encoded form,
// Referer header); info groups same-title episodes newest-first with
// page/limit slicing; watch builds direct + DASH URLs out of the inline
// folder/storageBase/res vars. proxy.image adds &source= (host bridge
// no-op; Go omits it).
function opForm(obj) {
  return Object.keys(obj).sort().map(function (k) {
    return utils.encode(k) + "=" + utils.encode(String(obj[k]));
  }).join("&");
}

function opAbs(u) {
  u = String(u || "").trim();
  if (u === "") return "";
  if (u.indexOf("//") === 0) return "https:" + u;
  if (u.indexOf("http://") === 0 || u.indexOf("https://") === 0) return u;
  if (u.charAt(0) === "/") return BASE_URL + u;
  return BASE_URL + "/" + u;
}

function opCleanTitle(raw) {
  return String(raw || "").trim().replace(/\s+\d+$/, "").trim();
}

function opCardTitle(el) {
  var t = (el.find("p.episode-title").first().text() || "").trim();
  if (t !== "") return opCleanTitle(t);
  t = (el.find(".title-ep").first().text() || "").trim();
  if (t !== "") return opCleanTitle(t);
  return opCleanTitle(el.attr("alt") || "");
}

function opCardImg(el) {
  var img = el.find("img.cover").first();
  if (img.length() === 0) img = el.find("img").first();
  var v = (img.attr("src") || "").trim();
  if (v !== "" && v.indexOf("data:") !== 0) return opAbs(v);
  v = (img.attr("data-src") || "").trim();
  if (v !== "" && v.indexOf("data:") !== 0) return opAbs(v);
  return "";
}

function opParseCard(el) {
  var href = (el.attr("href") || "").trim();
  if (href === "") return null;
  var abs = opAbs(href);
  if (abs === "") return null;
  var title = opCardTitle(el);
  if (title === "") return null;
  var slug = String(abs).split(BASE_URL).join("");
  if (slug === "") slug = abs;
  return {
    title: title, source: SOURCE_ID,
    img: proxy.image(opCardImg(el), BASE_URL + "/"),
    slug: slug, url: abs
  };
}

function opSearchPost(text, tags, blacklist, studios, order, page, limit) {
  var p = parseInt(page, 10);
  if (isNaN(p) || p < 1) p = 1;
  var lim = parseInt(limit, 10);
  if (isNaN(lim) || lim <= 0) lim = 36;
  var body = http.post(BASE_URL + "/api/search.php", opForm({
    text: String(text || ""), tags: String(tags || ""),
    blacklist: String(blacklist || ""), studios: String(studios || ""),
    order: String(order || ""), page: String(p), limit: String(lim)
  }), { headers: { "Referer": BASE_URL + "/", "Content-Type": "application/x-www-form-urlencoded" } });
  var out = [];
  if (!body) return out;
  var seen = {};
  load(body)("a.episode").each(function (i, el) {
    var item = opParseCard(el);
    if (item && !seen[item.url]) {
      seen[item.url] = true;
      out.push(item);
    }
  });
  return out;
}

function opEpisodesFull(title) {
  title = String(title || "").trim();
  var episodes = [];
  if (title === "") return episodes;
  var page = 1;
  for (;;) {
    var body = http.post(BASE_URL + "/api/search.php", opForm({
      text: title, tags: "", blacklist: "", studios: "",
      order: "az", page: String(page), limit: "100"
    }), { headers: { "Referer": BASE_URL + "/", "Content-Type": "application/x-www-form-urlencoded" } });
    if (!body) break;
    var count = 0;
    var lower = title.toLowerCase();
    load(body)("a.episode").each(function (i, el) {
      count++;
      var epTitle = (el.find("p.episode-title").first().text() || "").trim();
      if (epTitle.toLowerCase() !== lower) return;
      var href = (el.attr("href") || "").trim();
      if (href === "") return;
      var abs = opAbs(href);
      var slug = String(abs).split(BASE_URL).join("");
      if (slug === "") slug = abs;
      var num = (el.find("p.episode-number").first().text() || "").trim();
      if (num === "") num = (el.attr("epid") || "").trim();
      if (num === "") num = "1";
      episodes.push({
        ep: num, title: "Episode " + num, by: "", createdAt: "",
        epId: slug, url: abs
      });
    });
    if (count === 0 || count < 100) break;
    page++;
    if (page > 50) break;
  }
  episodes.sort(function (a, b) {
    var fa = parseFloat(a.ep), fb = parseFloat(b.ep);
    if (!isNaN(fa) && !isNaN(fb)) return fb - fa;
    if (a.ep < b.ep) return 1;
    if (a.ep > b.ep) return -1;
    return 0;
  });
  return episodes;
}

function opResolve(slug) {
  slug = String(slug || "").trim();
  if (slug === "") return BASE_URL;
  if (slug.indexOf("http://") === 0 || slug.indexOf("https://") === 0) return slug;
  if (slug.charAt(0) !== "/") slug = "/" + slug;
  return BASE_URL + slug;
}

function latest(page) {
  return opSearchPost("", "", "", "", "uploaded", page, 36);
}

function search(query, page) {
  return opSearchPost(String(query || "").trim(), "", "", "", "recent", page, 36);
}

function info(slug, page, limit) {
  slug = String(slug || "");
  var pg = parseInt(page, 10);
  if (isNaN(pg) || pg < 1) pg = 1;
  var lim = parseInt(limit, 10);
  if (isNaN(lim) || lim <= 0) lim = 100;
  if (lim > 500) lim = 500;
  var targetUrl = opResolve(slug);
  var data = {
    title: "", slug: slug, img: "", url: targetUrl, year: "", rating: "",
    type: "", creator: "", source: SOURCE_ID, alternativeTitle: "",
    status: "", desc: "", tags: [], episodes: [],
    totalEpisodes: 0, totalPages: 1, currentPage: pg
  };
  var body = http.get(targetUrl, { headers: { "Referer": BASE_URL + "/" } });
  if (body) {
    var doc = load(body);
    var name = (doc("#episode-title").first().text() || "").trim();
    var idx = name.indexOf(" Episode");
    if (idx >= 0) name = name.substring(0, idx).trim();
    if (name === "") {
      var h1 = (doc("h1").first().text() || "").trim();
      idx = h1.indexOf(" Episode");
      if (idx >= 0) name = h1.substring(0, idx).trim();
      else name = h1;
    }
    data.title = name;
    var desc = (doc("#episode-description").first().text() || "").trim();
    idx = desc.indexOf("Episode Overview");
    if (idx >= 0) desc = desc.substring(idx + "Episode Overview".length).trim();
    if (desc === "") desc = (doc('meta[name="description"]').attr("content") || "").trim();
    data.desc = desc;
    doc(".wrap-genres a[href*='/category/'] p").each(function (i, el) {
      var t = (el.text() || "").trim();
      if (t !== "") data.tags.push({ name: t, slug: t });
    });
    var studios = [];
    doc(".wrap-genres a[href*='/studio/'] p").each(function (i, el) {
      var t = (el.text() || "").trim();
      if (t !== "") studios.push(t);
    });
    data.creator = studios.join(", ");
    var thumb = (doc("img.cover").first().attr("src") || "").trim();
    if (thumb === "") thumb = (doc("video#episode").first().attr("poster") || "").trim();
    if (thumb === "") thumb = (doc('meta[property="og:image"]').attr("content") || "").trim();
    if (thumb !== "") data.img = proxy.image(opAbs(thumb), BASE_URL + "/");
  }
  var all = opEpisodesFull(data.title);
  if (all.length === 0) {
    all = [{ ep: "1", title: "Episode 1", by: "", createdAt: "", epId: slug, url: targetUrl }];
  }
  data.totalEpisodes = all.length;
  var totalPages = Math.floor((all.length + lim - 1) / lim);
  if (totalPages < 1) totalPages = 1;
  if (pg > totalPages) pg = totalPages;
  data.totalPages = totalPages;
  data.currentPage = pg;
  var start = (pg - 1) * lim;
  var end = start + lim;
  if (end > all.length) end = all.length;
  if (start < all.length) data.episodes = all.slice(start, end);
  return data;
}

function watch(epId, slugParam) {
  var id = String(epId || "").trim();
  if (id === "") id = String(slugParam || "").trim();
  var targetUrl = opResolve(id);
  var data = {
    title: "", slug: String(slugParam || ""), url: targetUrl, thumbnail: "",
    source: SOURCE_ID, streams: [], subtitles: []
  };
  var body = http.get(targetUrl, { headers: { "Referer": BASE_URL + "/" } });
  if (!body) return data;
  var doc = load(body);
  var name = (doc("#episode-title").first().text() || "").trim();
  var idx = name.indexOf(" Episode");
  if (idx >= 0) name = name.substring(0, idx).trim();
  if (name === "") {
    name = (doc("h1").first().text() || "").trim();
    idx = name.indexOf(" Episode");
    if (idx >= 0) name = name.substring(0, idx).trim();
  }
  data.title = name;
  var thumb = (doc("img.cover").first().attr("src") || "").trim();
  if (thumb === "") thumb = (doc("video#episode").first().attr("poster") || "").trim();
  if (thumb === "") thumb = (doc('meta[property="og:image"]').attr("content") || "").trim();
  if (thumb !== "") data.thumbnail = proxy.image(opAbs(thumb), BASE_URL + "/");
  var script = "";
  doc("script").each(function (i, el) {
    if (script !== "") return;
    var t = el.text() || "";
    if (t.indexOf("var folder") >= 0) script = t;
  });
  if (script === "") return data;
  var mf = script.match(/var\s+folder\s*=\s*["']([^"']+)["']/);
  if (!mf) return data;
  var folder = mf[1].trim();
  if (folder === "") return data;
  var storageBase = "https://oppai.stream/videos";
  var ms = script.match(/var\s+storageBase\s*=\s*["']([^"']+)["']/);
  if (ms) {
    var sb = ms[1].split("\\/").join("/").trim().replace(/\/+$/, "");
    if (sb !== "") storageBase = sb;
  }
  var res = "720-1";
  var mr = script.match(/var\s+res\s*=\s*["']([^"']+)["']/);
  if (mr) res = mr[1].trim();
  var encFolder = folder.split(" ").join("%20");
  var isMp4 = res.indexOf("-1") >= 0;
  var ext = isMp4 ? "mp4" : "webm";
  var resolution = "720p";
  if (res.indexOf("4k") === 0) resolution = "2160p";
  else if (res.indexOf("1080") === 0) resolution = "1080p";
  else if (res.indexOf("720") === 0) resolution = "720p";
  data.streams.push({
    url: storageBase + "/" + encFolder + "/ep." + ext,
    name: resolution + " (Direct)", quality: resolution, type: ext
  });
  data.streams.push({
    url: storageBase + "/" + encFolder + "/dash/manifest.mpd",
    name: resolution + " (DASH)", quality: resolution, type: "dash"
  });
  doc("track[kind=captions], track[kind=subtitles]").each(function (i, el) {
    var src = (el.attr("src") || "").trim();
    if (src === "") return;
    if (src.indexOf("//") === 0) src = "https:" + src;
    else if (src.indexOf("http://") !== 0 && src.indexOf("https://") !== 0) src = opAbs(src);
    var label = (el.attr("label") || "").trim();
    if (label === "") label = "English";
    data.subtitles.push({ name: label, url: src, lang: label });
  });
  return data;
}

function opStrList(v) {
  if (v === undefined || v === null) return [];
  if (Array.isArray(v)) {
    return v.map(function (x) { return String(x).trim(); }).filter(function (x) { return x !== ""; });
  }
  var s = String(v).trim();
  return s === "" ? [] : [s];
}

function filterValues() {
  return [{name:"Search",key:"s",placeholder:"Search titles...",type:"input"},{name:"Sort By",key:"order",placeholder:"Select order",type:"select",values:[{name:"Any",slug:"any"},{name:"A-Z",slug:"az"},{name:"Z-A",slug:"za"},{name:"Recently Released",slug:"recent"},{name:"Oldest Releases",slug:"old"},{name:"Most Views",slug:"views"},{name:"Highest Rated",slug:"rating"},{name:"Recently Uploaded",slug:"uploaded"},{name:"Randomize",slug:"random"}]},{name:"Genres (Include)",key:"genre",type:"multi-select-checkbox",values:[{name:"4k",slug:"4k"},{name:"Ahegao",slug:"ahegao"},{name:"Anal",slug:"anal"},{name:"Armpit Masturbation",slug:"armpitmasturbation"},{name:"BDSM",slug:"bdsm"},{name:"Beach",slug:"beach"},{name:"Big Boobs",slug:"bigboobs"},{name:"Black Hair",slug:"blackhair"},{name:"Blonde Hair",slug:"blondehair"},{name:"BlowJob",slug:"blowjob"},{name:"Blue Hair",slug:"bluehair"},{name:"Bondage",slug:"bondage"},{name:"BoobJob",slug:"boobjob"},{name:"Brown Hair",slug:"brownhair"},{name:"Censored",slug:"censored"},{name:"Comedy",slug:"comedy"},{name:"Cosplay",slug:"cosplay"},{name:"Cowgirl",slug:"cowgirl"},{name:"Creampie",slug:"creampie"},{name:"Dark Skin",slug:"darkskin"},{name:"Demon",slug:"demon"},{name:"Doggy",slug:"doggy"},{name:"Dominant Girl",slug:"dominantgirl"},{name:"Double Penetration",slug:"doublepenetration"},{name:"Elf",slug:"elf"},{name:"Facial",slug:"facial"},{name:"Fantasy",slug:"fantasy"},{name:"Filmed",slug:"filmed"},{name:"FootJob",slug:"footjob"},{name:"Futanari",slug:"futanari"},{name:"Gangbang",slug:"gangbang"},{name:"Girls Only",slug:"girlsonly"},{name:"Glasses",slug:"glasses"},{name:"Green Hair",slug:"greenhair"},{name:"Gyaru",slug:"gyaru"},{name:"HD",slug:"hd"},{name:"HandJob",slug:"handjob"},{name:"Harem",slug:"harem"},{name:"Horror",slug:"horror"},{name:"Incest",slug:"incest"},{name:"Inflation",slug:"inflation"},{name:"Inverted Nipples",slug:"invertednipples"},{name:"Lactation",slug:"lactation"},{name:"Loli",slug:"loli"},{name:"Maid",slug:"maid"},{name:"Masturbation",slug:"masturbation"},{name:"Milf",slug:"milf"},{name:"Mind Break",slug:"mindbreak"},{name:"Mind Control",slug:"mindcontrol"},{name:"Missionary",slug:"missionary"},{name:"Monster",slug:"monster"},{name:"NTR",slug:"ntr"},{name:"Nekomimi",slug:"nekomimi"},{name:"Nurse",slug:"nurse"},{name:"Old",slug:"old"},{name:"Orgy",slug:"orgy"},{name:"POV",slug:"pov"},{name:"Pink Hair",slug:"pinkhair"},{name:"Plot",slug:"plot"},{name:"Pregnant",slug:"pregnant"},{name:"Public Sex",slug:"publicsex"},{name:"Purple Hair",slug:"purplehair"},{name:"Rape",slug:"rape"},{name:"Red Hair",slug:"redhair"},{name:"Reverse Gangbang",slug:"reversegangbang"},{name:"Reverse Rape",slug:"reverserape"},{name:"Rimjob",slug:"rimjob"},{name:"Scat",slug:"scat"},{name:"School Girl",slug:"schoolgirl"},{name:"Short Hair",slug:"shorthair"},{name:"Shota",slug:"shota"},{name:"Small Boobs",slug:"smallboobs"},{name:"Softcore",slug:"softcore"},{name:"Succubus",slug:"succubus"},{name:"Swimsuit",slug:"swimsuit"},{name:"Teacher",slug:"teacher"},{name:"Tentacle",slug:"tentacle"},{name:"Threesome",slug:"threesome"},{name:"Toys",slug:"toys"},{name:"Trap",slug:"trap"},{name:"Tripple Penetration",slug:"tripplepenetration"},{name:"Tsundere",slug:"tsundere"},{name:"Ugly Bastard",slug:"uglybastard"},{name:"Uncensored",slug:"uncensored"},{name:"Vampire",slug:"vampire"},{name:"Vanilla",slug:"vanilla"},{name:"Virgin",slug:"virgin"},{name:"Watersports",slug:"watersports"},{name:"White Hair",slug:"whitehair"},{name:"X-Ray",slug:"x-ray"},{name:"Yaoi",slug:"yaoi"},{name:"Yuri",slug:"yuri"}]},{name:"Genres (Exclude)",key:"genre_exclude",type:"multi-select-checkbox",values:[{name:"4k",slug:"4k"},{name:"Ahegao",slug:"ahegao"},{name:"Anal",slug:"anal"},{name:"Armpit Masturbation",slug:"armpitmasturbation"},{name:"BDSM",slug:"bdsm"},{name:"Beach",slug:"beach"},{name:"Big Boobs",slug:"bigboobs"},{name:"Black Hair",slug:"blackhair"},{name:"Blonde Hair",slug:"blondehair"},{name:"BlowJob",slug:"blowjob"},{name:"Blue Hair",slug:"bluehair"},{name:"Bondage",slug:"bondage"},{name:"BoobJob",slug:"boobjob"},{name:"Brown Hair",slug:"brownhair"},{name:"Censored",slug:"censored"},{name:"Comedy",slug:"comedy"},{name:"Cosplay",slug:"cosplay"},{name:"Cowgirl",slug:"cowgirl"},{name:"Creampie",slug:"creampie"},{name:"Dark Skin",slug:"darkskin"},{name:"Demon",slug:"demon"},{name:"Doggy",slug:"doggy"},{name:"Dominant Girl",slug:"dominantgirl"},{name:"Double Penetration",slug:"doublepenetration"},{name:"Elf",slug:"elf"},{name:"Facial",slug:"facial"},{name:"Fantasy",slug:"fantasy"},{name:"Filmed",slug:"filmed"},{name:"FootJob",slug:"footjob"},{name:"Futanari",slug:"futanari"},{name:"Gangbang",slug:"gangbang"},{name:"Girls Only",slug:"girlsonly"},{name:"Glasses",slug:"glasses"},{name:"Green Hair",slug:"greenhair"},{name:"Gyaru",slug:"gyaru"},{name:"HD",slug:"hd"},{name:"HandJob",slug:"handjob"},{name:"Harem",slug:"harem"},{name:"Horror",slug:"horror"},{name:"Incest",slug:"incest"},{name:"Inflation",slug:"inflation"},{name:"Inverted Nipples",slug:"invertednipples"},{name:"Lactation",slug:"lactation"},{name:"Loli",slug:"loli"},{name:"Maid",slug:"maid"},{name:"Masturbation",slug:"masturbation"},{name:"Milf",slug:"milf"},{name:"Mind Break",slug:"mindbreak"},{name:"Mind Control",slug:"mindcontrol"},{name:"Missionary",slug:"missionary"},{name:"Monster",slug:"monster"},{name:"NTR",slug:"ntr"},{name:"Nekomimi",slug:"nekomimi"},{name:"Nurse",slug:"nurse"},{name:"Old",slug:"old"},{name:"Orgy",slug:"orgy"},{name:"POV",slug:"pov"},{name:"Pink Hair",slug:"pinkhair"},{name:"Plot",slug:"plot"},{name:"Pregnant",slug:"pregnant"},{name:"Public Sex",slug:"publicsex"},{name:"Purple Hair",slug:"purplehair"},{name:"Rape",slug:"rape"},{name:"Red Hair",slug:"redhair"},{name:"Reverse Gangbang",slug:"reversegangbang"},{name:"Reverse Rape",slug:"reverserape"},{name:"Rimjob",slug:"rimjob"},{name:"Scat",slug:"scat"},{name:"School Girl",slug:"schoolgirl"},{name:"Short Hair",slug:"shorthair"},{name:"Shota",slug:"shota"},{name:"Small Boobs",slug:"smallboobs"},{name:"Softcore",slug:"softcore"},{name:"Succubus",slug:"succubus"},{name:"Swimsuit",slug:"swimsuit"},{name:"Teacher",slug:"teacher"},{name:"Tentacle",slug:"tentacle"},{name:"Threesome",slug:"threesome"},{name:"Toys",slug:"toys"},{name:"Trap",slug:"trap"},{name:"Tripple Penetration",slug:"tripplepenetration"},{name:"Tsundere",slug:"tsundere"},{name:"Ugly Bastard",slug:"uglybastard"},{name:"Uncensored",slug:"uncensored"},{name:"Vampire",slug:"vampire"},{name:"Vanilla",slug:"vanilla"},{name:"Virgin",slug:"virgin"},{name:"Watersports",slug:"watersports"},{name:"White Hair",slug:"whitehair"},{name:"X-Ray",slug:"x-ray"},{name:"Yaoi",slug:"yaoi"},{name:"Yuri",slug:"yuri"}]},{name:"Studios",key:"studio",type:"multi-select-checkbox",values:[{name:"44\u2103 Baidoku",slug:"44\u2103 Baidoku"},{name:"AT-X",slug:"AT-X"},{name:"AXsiZ",slug:"AXsiZ"},{name:"Alice Soft",slug:"Alice Soft"},{name:"Antechinus",slug:"Antechinus"},{name:"An\u2665Tekinus",slug:"An\u2665Tekinus"},{name:"BOOTLEG",slug:"BOOTLEG"},{name:"BREAKBOTTLE",slug:"BREAKBOTTLE"},{name:"Bomb! Cute! Bomb!",slug:"Bomb! Cute! Bomb!"},{name:"Breakbottle",slug:"Breakbottle"},{name:"Bunny Walker",slug:"Bunny Walker"},{name:"ChuChu",slug:"ChuChu"},{name:"Collaboration Works",slug:"Collaboration Works"},{name:"Cotton Doll",slug:"Cotton Doll"},{name:"Digital Works",slug:"Digital Works"},{name:"Global Solutions",slug:"Global Solutions"},{name:"HiLLS",slug:"HiLLS"},{name:"Himajin Planning",slug:"Himajin Planning"},{name:"JapanAnime",slug:"JapanAnime"},{name:"Jumondou",slug:"Jumondou"},{name:"Kitty Media",slug:"Kitty Media"},{name:"Lune Pictures",slug:"Lune Pictures"},{name:"MS Pictures",slug:"MS Pictures"},{name:"Magic Bus",slug:"Magic Bus"},{name:"Magin Label",slug:"Magin Label"},{name:"Majin Petit",slug:"Majin Petit"},{name:"Majin petit",slug:"Majin petit"},{name:"Majin",slug:"Majin"},{name:"Mary Jane",slug:"Mary Jane"},{name:"Mediabank",slug:"Mediabank"},{name:"Milky Animation Label",slug:"Milky Animation Label"},{name:"Mirai Koujou",slug:"Mirai Koujou"},{name:"NBCUniversal Entertainment Japan",slug:"NBCUniversal Entertainment Japan"},{name:"Natural High",slug:"Natural High"},{name:"NewGeneration",slug:"NewGeneration"},{name:"Nippon Columbia",slug:"Nippon Columbia"},{name:"Nur",slug:"Nur"},{name:"Office Nobu",slug:"Office Nobu"},{name:"Pashima",slug:"Pashima"},{name:"Pashmina",slug:"Pashmina"},{name:"Passione",slug:"Passione"},{name:"Peak Hunt",slug:"Peak Hunt"},{name:"Pink Pineapple",slug:"Pink Pineapple"},{name:"PoRO petit",slug:"PoRO petit"},{name:"PoRO",slug:"PoRO"},{name:"Queen Bee",slug:"Queen Bee"},{name:"Rabbit Gate",slug:"Rabbit Gate"},{name:"Seven",slug:"Seven"},{name:"Shion",slug:"Shion"},{name:"Show-Ten",slug:"Show-Ten"},{name:"Shueisha",slug:"Shueisha"},{name:"Studio 1st",slug:"Studio 1st"},{name:"Studio Gokumi",slug:"Studio Gokumi"},{name:"Studio Houkiboshi",slug:"Studio Houkiboshi"},{name:"Suzuki Mirano",slug:"Suzuki Mirano"},{name:"T-Rex",slug:"T-Rex"},{name:"TEATRO Nishi Tokyo Studio",slug:"TEATRO Nishi Tokyo Studio"},{name:"TNK",slug:"TNK"},{name:"Toranoana",slug:"Toranoana"},{name:"WHITE BEAR",slug:"WHITE BEAR"},{name:"Y.O.U.C",slug:"Y.O.U.C"},{name:"YTV",slug:"YTV"},{name:"Yomiuri TV Enterprise",slug:"Yomiuri TV Enterprise"},{name:"ZIZ Entertainment",slug:"ZIZ Entertainment"},{name:"erozuki",slug:"erozuki"}]}];
}

function filter(query, page, params) {
  var p = parseInt(page, 10);
  if (isNaN(p) || p < 1) p = 1;
  params = params || {};
  var order = String(params.order || "").trim();
  if (order === "" || order === "any") order = "recent";
  return opSearchPost(
    String(query || "").trim(),
    opStrList(params.genre).join(","),
    opStrList(params.genre_exclude).join(","),
    opStrList(params.studio).join(","),
    order, p, 36
  );
}
