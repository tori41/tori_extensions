var NH_API = BASE_URL + "/api";
var NH_IMG = "https://i.9hentai.so";

function nhBody(searchText, page, sort, included) {
  return '{"search":{"text":' + searchText + ',"page":' + page + ',"sort":' + sort + ',"pages":{"range":[0,2000]},"tag":{"text":"","type":1,"tags":[],"items":{"included":' + included + ',"excluded":[]}}}}';
}

function nhServerCards(parsed) {
  var out = [];
  ((parsed && parsed.results) || []).forEach(function (el) {
    out.push({
      title: el.title || "",
      img: (el.image_server || "") + el.id + "/cover-small.jpg",
      slug: String(el.id),
      source: SOURCE_ID,
      url: BASE_URL + "/g/" + el.id
    });
  });
  return out;
}

function nhPost(path, body) {
  var res = "";
  try {
    res = http.post(NH_API + path, body, { headers: { "Content-Type": "application/json" } });
  } catch (e) {
    return null;
  }
  if (!res) return null;
  try {
    return JSON.parse(res);
  } catch (e) {
    return null;
  }
}

function nineTagId(name) {
  var list = filterValues();
  for (var i = 0; i < list.length; i++) {
    if (list[i].key !== "tags") continue;
    var vals = list[i].values || [];
    for (var j = 0; j < vals.length; j++) {
      if (String(vals[j].name).toLowerCase() === String(name).toLowerCase()) return vals[j];
    }
  }
  return null;
}

function latest(page, sort, limit) {
  var p = parseInt(page, 10);
  if (isNaN(p)) p = 0;
  var parsed = nhPost("/getBook", nhBody('""', p - 1, 0, "[]"));
  if (!parsed) return [];
  return nhServerCards(parsed);
}

function search(q, page, sort, limit) {
  var p = parseInt(page, 10);
  if (isNaN(p)) p = 0;
  var s = (q === undefined || q === null) ? "" : String(q);
  var parsed = nhPost("/getBook", nhBody(s, p - 1, 0, "[]"));
  if (!parsed) return [];
  return nhServerCards(parsed);
}

function info(slug, page, limit) {
  slug = String(slug || "");
  var pageUrl = BASE_URL + "/g/" + slug;
  var data = {
    title: "", img: "", desc: "", slug: slug, source: SOURCE_ID,
    alternativeTitle: "", year: "", status: "", type: "", url: pageUrl,
    rating: "N/A", artists: [], country: "", tags: [], chapters: [],
    totalChapters: 0, totalPages: 0, currentPage: 0
  };
  var body = http.get(pageUrl);
  if (!body) return data;
  load(body)("body").each(function (i, el) {
    data.title = el.find("div#info h1").text() || "";
    data.alternativeTitle = el.find("div#info h2").text() || "";
    data.img = proxy.image("https:" + (el.find("div#cover a v-lazy-image").attr("src") || ""));
    data.year = (el.find("time").text() || "").trim();
    var lang = el.find("div.tag-container:contains('Language:')").find("a.tag").first().text() || "";
    var cat = el.find("div.tag-container:contains('Category:')").find("a.tag").first().text() || "";
    data.desc = "\nAlternative Title:\n" + data.title + "\n" + data.alternativeTitle;
    data.desc += "\n\nLanguage: " + lang;
    data.desc += "\nCategory: " + cat;
    data.desc += "\nUploaded: " + data.year;
    el.find("div.tag-container:contains('Artist:')").find("a.tag").each(function (j, s) {
      data.artists.push({ name: s.text() || "", slug: s.text() || "" });
    });
    el.find("div.tag-container:contains('Tag:')").find("a.tag").each(function (j, s) {
      data.tags.push({ name: s.text() || "", slug: s.text() || "" });
    });
    data.chapters.push({
      ch: "1", title: "", by: "", createdAt: data.year,
      chId: data.slug, url: pageUrl
    });
  });
  return data;
}

function read(id, slug) {
  var data = {
    title: "", slug: String(slug || ""), ch: "1", url: NH_API + "/getBookByID",
    source: SOURCE_ID, prev: null, next: null, read: []
  };
  var cid = (id === undefined || id === null) ? "" : String(id);
  var parsed = nhPost("/getBookByID", '{"id":' + cid + "}");
  if (!parsed || !parsed.results) return data;
  var r = parsed.results;
  data.title = r.title || "";
  var total = parseInt(r.total_page, 10);
  if (isNaN(total)) total = 0;
  for (var i = 1; i <= total; i++) {
    data.read.push({ img: NH_IMG + "/images/" + r.id + "/" + i + ".jpg", readId: String(i) });
  }
  return data;
}

function filter(q, page, params) {
  params = params || {};
  var sort = (params.sort === undefined || params.sort === null || params.sort === "") ? "0" : String(params.sort);
  var p = parseInt(page, 10);
  if (isNaN(p)) p = 0;
  var tags = (params.tags === undefined || params.tags === null || params.tags === "") ? "[]" : String(params.tags);
  if (tags !== "[]") {
    var hit = nineTagId(tags);
    if (hit) tags = '[{"id":' + hit.id + ',"name":"' + hit.name + '"}]';
  }
  var parsed = nhPost("/getBook", nhBody('""', p - 1, sort, tags));
  if (!parsed) return [];
  var out = [];
  ((parsed.results) || []).forEach(function (el) {
    out.push({
      title: el.title || "",
      img: NH_IMG + "/images/" + el.id + "/cover-small.jpg",
      slug: String(el.id),
      source: SOURCE_ID,
      url: BASE_URL + "/g/" + el.id
    });
  });
  return out;
}

function filterValues() {
  return [
    {
      "name": "Sort",
      "key": "sort",
      "placeholder": "Select Sort",
      "type": "select",
      "values": [
        {
          "name": "Newest",
          "slug": "0"
        },
        {
          "name": "Popular Right Now",
          "slug": "1"
        },
        {
          "name": "Most Fapped",
          "slug": "2"
        },
        {
          "name": "Most Viewed",
          "slug": "3"
        },
        {
          "name": "By Title",
          "slug": "4"
        }
      ]
    },
    {
      "name": "Tags",
      "key": "tags",
      "placeholder": "milf",
      "type": "input",
      "values": [
        {
          "id": "42",
          "name": "Big Breasts"
        },
        {
          "id": "25",
          "name": "Sole Female"
        },
        {
          "id": "23",
          "name": "Sole Male"
        },
        {
          "id": "12",
          "name": "Nakadashi"
        },
        {
          "id": "30",
          "name": "Anal"
        },
        {
          "id": "52",
          "name": "Blowjob"
        },
        {
          "id": "57",
          "name": "Stockings"
        },
        {
          "id": "54",
          "name": "Lolicon"
        },
        {
          "id": "24",
          "name": "Schoolgirl Uniform"
        },
        {
          "id": "43",
          "name": "Rape"
        },
        {
          "id": "53",
          "name": "Glasses"
        },
        {
          "id": "32159",
          "name": "Other"
        },
        {
          "id": "32161",
          "name": "Mixed"
        },
        {
          "id": "214",
          "name": "Ahegao"
        },
        {
          "id": "66",
          "name": "Shotacon"
        },
        {
          "id": "283",
          "name": "Yaoi"
        },
        {
          "id": "15871",
          "name": "Full Color"
        },
        {
          "id": "144",
          "name": "X-ray"
        },
        {
          "id": "686",
          "name": "Males Only"
        },
        {
          "id": "205",
          "name": "Milf"
        },
        {
          "id": "67",
          "name": "Defloration"
        },
        {
          "id": "15863",
          "name": "Multi-work Series"
        },
        {
          "id": "107",
          "name": "Bondage"
        },
        {
          "id": "203",
          "name": "Incest"
        },
        {
          "id": "51",
          "name": "Dark Skin"
        },
        {
          "id": "15867",
          "name": "Mosaic Censorship"
        },
        {
          "id": "127",
          "name": "Big Penis"
        },
        {
          "id": "183",
          "name": "Paizuri"
        },
        {
          "id": "240",
          "name": "Femdom"
        },
        {
          "id": "105",
          "name": "Netorare"
        },
        {
          "id": "220",
          "name": "Impregnation"
        },
        {
          "id": "133",
          "name": "Double Penetration"
        },
        {
          "id": "109",
          "name": "Sex Toys"
        },
        {
          "id": "15862",
          "name": "Uncensored"
        },
        {
          "id": "211",
          "name": "Cheating"
        },
        {
          "id": "114",
          "name": "Mind Break"
        },
        {
          "id": "119",
          "name": "Muscle"
        },
        {
          "id": "175",
          "name": "Big Ass"
        },
        {
          "id": "79",
          "name": "Futanari"
        },
        {
          "id": "696",
          "name": "Sweating"
        },
        {
          "id": "336",
          "name": "Hairy"
        },
        {
          "id": "231",
          "name": "Collar"
        },
        {
          "id": "14",
          "name": "Yuri"
        },
        {
          "id": "111",
          "name": "Dilf"
        },
        {
          "id": "69",
          "name": "Swimsuit"
        },
        {
          "id": "115",
          "name": "Twintails"
        },
        {
          "id": "138",
          "name": "Sister"
        },
        {
          "id": "760",
          "name": "Ponytail"
        },
        {
          "id": "724",
          "name": "Kissing"
        },
        {
          "id": "65",
          "name": "Bbm"
        },
        {
          "id": "90",
          "name": "Masturbation"
        },
        {
          "id": "116",
          "name": "Mind Control"
        },
        {
          "id": "134",
          "name": "Exhibitionism"
        },
        {
          "id": "30970",
          "name": "Anal Intercourse"
        },
        {
          "id": "80",
          "name": "Kemonomimi"
        },
        {
          "id": "22",
          "name": "Schoolboy Uniform"
        },
        {
          "id": "128",
          "name": "Crossdressing"
        },
        {
          "id": "129",
          "name": "Tomgirl"
        },
        {
          "id": "201",
          "name": "Bikini"
        },
        {
          "id": "206",
          "name": "Mother"
        },
        {
          "id": "202",
          "name": "Huge Breasts"
        },
        {
          "id": "563",
          "name": "Furry"
        },
        {
          "id": "36988",
          "name": "Rough Translation"
        },
        {
          "id": "15866",
          "name": "Full Censorship"
        },
        {
          "id": "15865",
          "name": "Ffm Threesome"
        },
        {
          "id": "112",
          "name": "Teacher"
        },
        {
          "id": "135",
          "name": "Pantyhose"
        },
        {
          "id": "1517",
          "name": "Unusual Pupils"
        },
        {
          "id": "204",
          "name": "Lactation"
        },
        {
          "id": "101",
          "name": "Females Only"
        },
        {
          "id": "352",
          "name": "Handjob"
        },
        {
          "id": "196",
          "name": "Tentacles"
        },
        {
          "id": "11",
          "name": "Fingering"
        },
        {
          "id": "108",
          "name": "Drugs"
        },
        {
          "id": "179",
          "name": "Condom"
        },
        {
          "id": "143",
          "name": "Urination"
        },
        {
          "id": "931",
          "name": "Prostitution"
        },
        {
          "id": "270",
          "name": "Harem"
        },
        {
          "id": "268",
          "name": "Pregnant"
        },
        {
          "id": "560",
          "name": "Cunnilingus"
        },
        {
          "id": "32",
          "name": "Small Breasts"
        },
        {
          "id": "213",
          "name": "Virginity"
        },
        {
          "id": "744",
          "name": "Beauty Mark"
        },
        {
          "id": "695",
          "name": "Group"
        },
        {
          "id": "24999",
          "name": "Gloves"
        },
        {
          "id": "782",
          "name": "Lingerie"
        },
        {
          "id": "528",
          "name": "Filming"
        },
        {
          "id": "1712",
          "name": "Horns"
        },
        {
          "id": "15864",
          "name": "Story Arc"
        },
        {
          "id": "55",
          "name": "Maid"
        },
        {
          "id": "225",
          "name": "Stomach Deformation"
        },
        {
          "id": "104",
          "name": "Blackmail"
        },
        {
          "id": "860",
          "name": "Bbw"
        },
        {
          "id": "15870",
          "name": "Tankoubon"
        },
        {
          "id": "768",
          "name": "Big Areolae"
        },
        {
          "id": "15869",
          "name": "Mmf Threesome"
        },
        {
          "id": "78",
          "name": "Demon Girl"
        },
        {
          "id": "24996",
          "name": "Tail"
        },
        {
          "id": "355",
          "name": "Footjob"
        },
        {
          "id": "131",
          "name": "Bukkake"
        },
        {
          "id": "223",
          "name": "Rimjob"
        },
        {
          "id": "748",
          "name": "Elf"
        },
        {
          "id": "216",
          "name": "Deepthroat"
        },
        {
          "id": "77",
          "name": "Catgirl"
        },
        {
          "id": "267",
          "name": "Gender Bender"
        },
        {
          "id": "28335",
          "name": "Very Long Hair"
        },
        {
          "id": "602",
          "name": "Bald"
        },
        {
          "id": "299",
          "name": "Piercing"
        },
        {
          "id": "786",
          "name": "Squirting"
        },
        {
          "id": "81",
          "name": "Sole Dickgirl"
        },
        {
          "id": "221",
          "name": "Inflation"
        },
        {
          "id": "241",
          "name": "Gag"
        },
        {
          "id": "316",
          "name": "Garter Belt"
        },
        {
          "id": "1658",
          "name": "Gyaru"
        },
        {
          "id": "153",
          "name": "Sleeping"
        },
        {
          "id": "76",
          "name": "Bunny Girl"
        },
        {
          "id": "1004",
          "name": "Blindfold"
        },
        {
          "id": "303",
          "name": "Tanlines"
        },
        {
          "id": "300",
          "name": "Slave"
        },
        {
          "id": "273",
          "name": "Scat"
        },
        {
          "id": "237",
          "name": "Monster"
        },
        {
          "id": "32270",
          "name": "Gender Change"
        },
        {
          "id": "689",
          "name": "Kimono"
        },
        {
          "id": "13",
          "name": "Tomboy"
        },
        {
          "id": "285",
          "name": "Monster Girl"
        },
        {
          "id": "753",
          "name": "Humiliation"
        },
        {
          "id": "253",
          "name": "Corruption"
        },
        {
          "id": "195",
          "name": "Transformation"
        },
        {
          "id": "275",
          "name": "Daughter"
        },
        {
          "id": "254",
          "name": "Snuff"
        },
        {
          "id": "922",
          "name": "Tall Girl"
        },
        {
          "id": "246",
          "name": "Breast Feeding"
        },
        {
          "id": "585",
          "name": "Business Suit"
        },
        {
          "id": "149",
          "name": "Dick Growth"
        },
        {
          "id": "230",
          "name": "Bestiality"
        },
        {
          "id": "1254",
          "name": "Smell"
        },
        {
          "id": "242",
          "name": "Inverted Nipples"
        },
        {
          "id": "769",
          "name": "Thigh High Boots"
        },
        {
          "id": "294",
          "name": "Prostate Massage"
        },
        {
          "id": "775",
          "name": "Drunk"
        },
        {
          "id": "30981",
          "name": "Eye-covering Bang"
        },
        {
          "id": "958",
          "name": "Leotard"
        },
        {
          "id": "150",
          "name": "Dickgirl On Dickgirl"
        },
        {
          "id": "1647",
          "name": "Leg Lock"
        },
        {
          "id": "121",
          "name": "Bisexual"
        },
        {
          "id": "33157",
          "name": "Nipple Stimulation"
        },
        {
          "id": "35",
          "name": "Bodysuit"
        },
        {
          "id": "852",
          "name": "Crotch Tattoo"
        },
        {
          "id": "239",
          "name": "Cervix Penetration"
        },
        {
          "id": "24988",
          "name": "No Penetration"
        },
        {
          "id": "194",
          "name": "Breast Expansion"
        },
        {
          "id": "2274",
          "name": "Blowjob Face"
        },
        {
          "id": "106",
          "name": "Bloomers"
        },
        {
          "id": "1094",
          "name": "Fox Girl"
        },
        {
          "id": "266",
          "name": "Dickgirl On Male"
        },
        {
          "id": "75",
          "name": "Latex"
        },
        {
          "id": "147",
          "name": "Bdsm"
        },
        {
          "id": "404",
          "name": "Wings"
        },
        {
          "id": "14331",
          "name": "Halo"
        },
        {
          "id": "16007",
          "name": "Webtoon"
        },
        {
          "id": "458",
          "name": "Shemale"
        },
        {
          "id": "1252",
          "name": "Inseki"
        },
        {
          "id": "861",
          "name": "Big Nipples"
        },
        {
          "id": "334",
          "name": "Old Man"
        },
        {
          "id": "227",
          "name": "Urethra Insertion"
        },
        {
          "id": "537",
          "name": "Gokkun"
        },
        {
          "id": "139",
          "name": "Strap-on"
        },
        {
          "id": "811",
          "name": "Military"
        },
        {
          "id": "238",
          "name": "Vore"
        },
        {
          "id": "34",
          "name": "Guro"
        },
        {
          "id": "68",
          "name": "School Swimsuit"
        },
        {
          "id": "640",
          "name": "Magical Girl"
        },
        {
          "id": "125",
          "name": "Hidden Sex"
        },
        {
          "id": "1013",
          "name": "Oppai Loli"
        },
        {
          "id": "337",
          "name": "Hairy Armpits"
        },
        {
          "id": "538",
          "name": "Possession"
        },
        {
          "id": "562",
          "name": "Catboy"
        },
        {
          "id": "457",
          "name": "Orgasm Denial"
        },
        {
          "id": "224",
          "name": "Ryona"
        },
        {
          "id": "176",
          "name": "Facesitting"
        },
        {
          "id": "297",
          "name": "Enema"
        },
        {
          "id": "124",
          "name": "Voyeurism"
        },
        {
          "id": "1334",
          "name": "Oyakodon"
        },
        {
          "id": "282",
          "name": "Huge Penis"
        },
        {
          "id": "209",
          "name": "Apron"
        },
        {
          "id": "455",
          "name": "Feminization"
        },
        {
          "id": "1706",
          "name": "Giantess"
        },
        {
          "id": "24991",
          "name": "Facial Hair"
        },
        {
          "id": "533",
          "name": "Chikan"
        },
        {
          "id": "24987",
          "name": "Hair Buns"
        },
        {
          "id": "15868",
          "name": "Incomplete"
        },
        {
          "id": "233",
          "name": "Tribadism"
        },
        {
          "id": "30975",
          "name": "Multiple Orgasms"
        },
        {
          "id": "1095",
          "name": "Human On Furry"
        },
        {
          "id": "752",
          "name": "Torture"
        },
        {
          "id": "527",
          "name": "Cosplaying"
        },
        {
          "id": "321",
          "name": "Shibari"
        },
        {
          "id": "118",
          "name": "Masked Face"
        },
        {
          "id": "429",
          "name": "Smegma"
        },
        {
          "id": "641",
          "name": "Tiara"
        }
      ]
    }
  ];
}
