// ShowBox plugin for Tori API (goja host).
// Ported from tori_api/controllers/tv/showbox.go — structurally identical
// to superstream (same backend, keys, and mTLS cert family), except stream
// URLs go through sbWrapStreamURL (media-proxy for mp4/mkv, m3u8-proxy
// for HLS, febbox referer + origin).
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Encrypted API envelope via the utils.tripleDesEncrypt bridge; the query
// APIs require mTLS, which the host presents for this plugin ID
// (plugins/mtls.go — plain clients get a 403, probed 2026-12-05).
// Watch runs the four source branches sequentially (Go raced them; stream
// order for quality ties may differ — sets agree).

var SS_TOKEN = "eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzI1NiJ9.eyJpYXQiOjE3NjY1MTI2NTQsIm5iZiI6MTc2NjUxMjY1NCwiZXhwIjoxNzk3NjE2Njc0LCJkYXRhIjp7InVpZCI6MTI0NTMxMywidG9rZW4iOiIzNGM2ZGE4YmE5Njg3MzczN2NhNTJlYjJjMGIyOGUyYSJ9fQ.7kds5BAY7lM15QXuvV8HDV1ISsXZPbcMY0Us1MFy1oA";
var SS_APP_VERSION = "11.5";
var SS_APP_VERSION_CODE = "131";
var SS_FIRST_API = "https://showboxssl.shegu.net/api/api_client/";
var SS_SECOND_API = "https://showboxapissl.stsoso.com/api/api_client/";
var SS_THIRD_API = "https://www.febbox.com";
var SS_APP_KEY = "moviebox";
var SS_APP_ID = "com.tdo.showbox";
var SS_KEY = "123d6cedf626dy54233aa1w6";
var SS_IV = "wEiphTn!";
var SS_WATCHSOMUCH = "https://watchsomuch.tv";
var SS_WS_SK = "30fb68aa-1c71-4b8c-b5d4-4ca9222cfb45";

function ssExpiry() {
  return Math.floor(Date.now() / 1000) + 60 * 60 * 12;
}

// ssB64Encode mirrors base64.StdEncoding over UTF-8 bytes.
function ssB64Encode(s) {
  var bytes = [];
  var str = String(s);
  for (var i = 0; i < str.length; i++) {
    var c = str.charCodeAt(i);
    if (c < 0x80) {
      bytes.push(c);
    } else if (c < 0x800) {
      bytes.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    } else if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
      var lo = str.charCodeAt(i + 1);
      if (lo >= 0xdc00 && lo <= 0xdfff) {
        var cp = 0x10000 + ((c - 0xd800) << 10) + (lo - 0xdc00);
        bytes.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
        i++;
      } else {
        bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
      }
    } else {
      bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    }
  }
  var alpha = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  var out = "";
  for (var j = 0; j < bytes.length; j += 3) {
    var b0 = bytes[j], b1 = (j + 1 < bytes.length) ? bytes[j + 1] : 0;
    var b2 = (j + 2 < bytes.length) ? bytes[j + 2] : 0;
    out += alpha[b0 >> 2];
    out += alpha[((b0 & 3) << 4) | (b1 >> 4)];
    out += (j + 1 < bytes.length) ? alpha[((b1 & 15) << 2) | (b2 >> 6)] : "=";
    out += (j + 2 < bytes.length) ? alpha[b2 & 63] : "=";
  }
  return out;
}

// sbWrap mirrors sbWrapStreamURL (media-proxy for mp4/mkv, m3u8-proxy
// for HLS, febbox referer + origin). os.Getenv("URL") is always set
// server-side, so the empty-base passthrough never triggers.
function sbWrap(streamURL) {
  streamURL = String(streamURL || "");
  var lower = streamURL.toLowerCase();
  var vtype = "mp4";
  if (lower.indexOf(".m3u8") >= 0) vtype = "m3u8";
  else if (lower.indexOf(".mkv") >= 0) vtype = "mkv";
  var opts = { referer: "https://www.febbox.com/", origin: "https://www.febbox.com" };
  if (vtype === "m3u8") return { url: proxy.m3u8(streamURL, opts), type: vtype };
  return { url: proxy.media(streamURL, opts), type: vtype };
}

// ssQueryAPI mirrors ssQueryAPI (single attempt, mTLS via host).
function ssQueryAPI(query, useAlt) {
  var encrypted = utils.tripleDesEncrypt(query, SS_KEY, SS_IV);
  if (encrypted === "") throw new Error("encrypt failed");
  var verify = utils.md5(utils.md5(SS_APP_KEY) + SS_KEY + encrypted);
  var body = JSON.stringify({ app_key: utils.md5(SS_APP_KEY), verify: verify, encrypt_data: encrypted });
  var form = "data=" + encodeURIComponent(ssB64Encode(body)) +
    "&appid=27&platform=android&version=" + SS_APP_VERSION_CODE +
    "&medium=Website&token=" + "f".repeat(32);
  var res = http.fetch(useAlt ? SS_SECOND_API : SS_FIRST_API, {
    method: "POST",
    body: form,
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "Platform": "android",
      "Accept": "charset=utf-8",
      "Cookie": "ci=168aec549ca68e",
      "User-Agent": "okhttp/3.12.6"
    }
  });
  if (!res || res.status === 0) throw new Error("api transport failed");
  return res.body || "";
}

// ssQueryAPIParsed mirrors ssQueryAPIParsed (primary, else alternative on
// transport error OR parse failure; alternative parse failure throws).
function ssQueryAPIParsed(query) {
  var data;
  try {
    data = ssQueryAPI(query, false);
  } catch (e) {
    data = ssQueryAPI(query, true);
    return JSON.parse(data);
  }
  try {
    return JSON.parse(data);
  } catch (e) {
    data = ssQueryAPI(query, true);
    return JSON.parse(data);
  }
}

function latest(page) {
  var p = (page === undefined || page === null || page === "") ? "1" : String(page);
  var out = [];
  var query = '{"childmode":"0","app_version":"' + SS_APP_VERSION + '","appid":"' + SS_APP_ID + '","module":"Home_list_type_v2","channel":"Website","page":"' + p + '","lang":"en","type":"all","pagelimit":"20","expired_date":"' + ssExpiry() + '","platform":"android"}';
  var result;
  try {
    result = ssQueryAPIParsed(query);
  } catch (e) {
    return out;
  }
  ((result && result.data) || []).forEach(function (list) {
    list = list || {};
    var name = String(list.name || "").toLowerCase();
    if (name.indexOf("latest uploaded") < 0 && name.indexOf("this week's hot") < 0) return;
    ((list.list) || []).forEach(function (post) {
      post = post || {};
      if (!post.title || !post.id) return;
      var poster = post.poster || "";
      if (poster === "") poster = post.poster_2 || "";
      out.push({
        title: post.title,
        img: poster,
        slug: JSON.stringify({ id: post.id, box_type: post.box_type }),
        source: SOURCE_ID,
        url: SS_THIRD_API + "/index/share_link?id=" + post.id + "&type=" + post.box_type
      });
    });
  });
  return out;
}

function search(query, page) {
  var out = [];
  var q = String(query || "");
  if (q === "") return out;
  if (String(page) === "2") return out;
  var query = '{"childmode":"0","app_version":"' + SS_APP_VERSION + '","module":"Search3","channel":"Website","page":"1","lang":"en","type":"all","keyword":"' + q + '","pagelimit":"15","expired_date":"' + ssExpiry() + '","platform":"android","appid":"' + SS_APP_ID + '"}';
  var result;
  try {
    result = ssQueryAPIParsed(query);
  } catch (e) {
    return out;
  }
  ((result && result.data) || []).forEach(function (item) {
    item = item || {};
    var id = item.id || 0;
    if (id === 0) id = item.mid || 0;
    if (id === 0) return;
    var poster = item.poster_org || "";
    if (poster === "") poster = item.poster || "";
    var boxType = item.box_type || 0;
    if (boxType === 0) boxType = 1;
    out.push({
      title: item.title,
      img: poster,
      slug: JSON.stringify({ id: id, box_type: boxType }),
      source: SOURCE_ID,
      url: SS_THIRD_API + "/index/share_link?id=" + id + "&type=" + boxType
    });
  });
  return out;
}

function ssLinkJSON(linkData) {
  var o = { id: linkData.id, type: linkData.type };
  if (linkData.season) o.season = linkData.season;
  if (linkData.episode) o.episode = linkData.episode;
  o.mediaId = linkData.mediaId || 0;
  if (linkData.imdbId) o.imdbId = linkData.imdbId;
  return JSON.stringify(o);
}

function info(slug, page, limit) {
  slug = String(slug || "").split('\\"').join('"');
  var data = {
    title: "", slug: slug, img: "", url: "", year: "", rating: "N/A",
    type: "", creator: "", source: SOURCE_ID, alternativeTitle: "",
    status: "", desc: "", tags: [], episodes: [],
    totalEpisodes: 0, totalPages: 0, currentPage: 0
  };
  var loadData = null;
  try {
    loadData = JSON.parse(slug);
  } catch (e) {
    return null;
  }
  // Go 400s only on JSON syntax errors; missing fields become zeros.
  if (!loadData || typeof loadData !== "object" || Array.isArray(loadData)) return null;
  var loadId = loadData.id || 0;
  var boxType = loadData.box_type || 0;
  if (boxType === 1) {
    var query = '{"childmode":"0","uid":"","app_version":"' + SS_APP_VERSION + '","appid":"' + SS_APP_ID + '","module":"Movie_detail","channel":"Website","mid":"' + loadId + '","lang":"en","expired_date":"' + ssExpiry() + '","platform":"android","oss":"","group":""}';
    var result;
    try {
      result = ssQueryAPIParsed(query);
    } catch (e) {
      return data;
    }
    var movie = (result && result.data) || {};
    data.title = movie.title || "";
    data.desc = movie.description || "";
    data.year = String(movie.year || 0);
    data.creator = movie.director || "";
    data.type = "movie";
    data.img = movie.poster_org || movie.poster || "";
    if (movie.imdb_rating) data.rating = movie.imdb_rating;
    String(movie.cats || "").split(",").forEach(function (c) {
      c = c.trim();
      if (c !== "") data.tags.push({ name: c, slug: c });
    });
    var linkData = { id: movie.id, type: 1, mediaId: movie.id, imdbId: movie.imdb_id };
    data.episodes.push({
      ep: "1", title: "", by: "", createdAt: "",
      epId: ssLinkJSON(linkData),
      url: SS_THIRD_API + "/index/share_link?id=" + movie.id + "&type=1"
    });
  } else {
    var squery = '{"childmode":"0","uid":"","app_version":"' + SS_APP_VERSION + '","appid":"' + SS_APP_ID + '","module":"TV_detail_1","display_all":"1","channel":"Website","lang":"en","expired_date":"' + ssExpiry() + '","platform":"android","tid":"' + loadId + '"}';
    var sresult;
    try {
      sresult = ssQueryAPIParsed(squery);
    } catch (e) {
      return data;
    }
    var series = (sresult && sresult.data) || {};
    data.title = series.title || "";
    data.desc = series.description || "";
    data.year = String(series.year || 0);
    data.creator = series.director || "";
    data.type = "tv";
    data.img = series.poster_org || series.poster || "";
    if (series.imdb_rating) data.rating = series.imdb_rating;
    String(series.cats || "").split(",").forEach(function (c) {
      c = c.trim();
      if (c !== "") data.tags.push({ name: c, slug: c });
    });
    ((series.season || [])).forEach(function (seasonNum) {
      var epQuery = '{"childmode":"0","uid":"","app_version":"' + SS_APP_VERSION + '","appid":"' + SS_APP_ID + '","module":"TV_episode","display_all":"1","season":"' + seasonNum + '","channel":"Website","lang":"en","expired_date":"' + ssExpiry() + '","platform":"android","tid":"' + loadId + '"}';
      var seasonResult;
      try {
        seasonResult = ssQueryAPIParsed(epQuery);
      } catch (e) {
        return;
      }
      ((seasonResult && seasonResult.data) || []).forEach(function (ep) {
        ep = ep || {};
        var ld = { id: ep.tid, type: 2, season: ep.season, episode: ep.episode, mediaId: series.id, imdbId: series.imdb_id };
        if (!ld.id) ld.id = ep.id;
        var thumb = ep.thumbs_original || ep.thumbs_bak || ep.thumbs_min || ep.thumbs || "";
        data.episodes.push({
          ep: "S" + ep.season + ":E" + ep.episode, title: ep.title || "", by: "", createdAt: ep.released || "",
          epId: ssLinkJSON(ld),
          url: SS_THIRD_API + "/index/share_link?id=" + series.id + "&type=2"
        });
      });
    });
    data.episodes.reverse();
  }
  return data;
}

// ssShareGet mirrors the Cookie/UA/Referer GETs of the share flows.
function ssShareGet(url) {
  var res = http.fetch(url, {
    headers: {
      "Cookie": "ui=" + SS_TOKEN,
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
      "Referer": SS_THIRD_API + "/"
    }
  });
  if (!res || res.status === 0) return "";
  return res.body || "";
}

// ssShareKey mirrors the link || shareLink-basename extraction.
function ssShareKey(link, shareLink) {
  if (link) return link;
  var key = shareLink || "";
  var idx = key.lastIndexOf("/");
  if (idx >= 0) key = key.substring(idx + 1);
  return key;
}

// ssFileIDs mirrors ssGetSSFileIDs (root + season-folder matching).
function ssFileIDs(linkData) {
  var shareBody = ssShareGet(SS_THIRD_API + "/mbp/to_share_page?box_type=" + linkData.type + "&mid=" + (linkData.mediaId || 0) + "&json=1");
  if (!shareBody || shareBody.charAt(0) === "<") throw new Error("no share page");
  var shareResp;
  try {
    shareResp = JSON.parse(shareBody);
  } catch (e) {
    throw new Error("share parse failed");
  }
  var shareKey = ssShareKey((shareResp.data && shareResp.data.link) || "", (shareResp.data && shareResp.data.share_link) || "");
  if (!shareKey) throw new Error("no share key");
  var listBody = ssShareGet(SS_THIRD_API + "/file/file_share_list?share_key=" + shareKey);
  if (!listBody || listBody.charAt(0) === "<") throw new Error("no file list");
  var listResp;
  try {
    listResp = JSON.parse(listBody);
  } catch (e) {
    throw new Error("file list parse failed");
  }
  var files = ((listResp.data && listResp.data.file_list) || []).slice();
  function epMatch(filename, season, episode) {
    var lower = String(filename || "").toLowerCase();
    // Zero-padded variants (Go Sprintf %02d).
    function p2(n) { return (n < 10 ? "0" : "") + n; }
    var all = ["s" + p2(season) + "e" + p2(episode), "s" + season + "e" + episode,
      season + "x" + p2(episode), season + "x" + episode];
    for (var i = 0; i < all.length; i++) {
      if (lower.indexOf(all[i]) >= 0) return true;
    }
    return false;
  }
  var fids = [];
  if (!linkData.season) {
    return { fids: files, shareKey: shareKey };
  }
  files.forEach(function (f) {
    if (!f.is_dir && epMatch(f.file_name, linkData.season, linkData.episode)) fids.push(f);
  });
  var reSeason = new RegExp("season\\s+0?" + linkData.season + "\\b", "i");
  var parentId = 0;
  files.forEach(function (f) {
    if (f.is_dir && reSeason.test(f.file_name || "")) parentId = f.fid;
  });
  if (parentId) {
    var sBody = ssShareGet(SS_THIRD_API + "/file/file_share_list?share_key=" + shareKey + "&parent_id=" + parentId + "&page=1");
    if (sBody && sBody.charAt(0) !== "<") {
      var sResp = null;
      try {
        sResp = JSON.parse(sBody);
      } catch (e) {
        sResp = null;
      }
      if (sResp) {
        ((sResp.data && sResp.data.file_list) || []).forEach(function (f) {
          if (epMatch(f.file_name, linkData.season, linkData.episode)) {
            fids.push(f);
            return;
          }
          var lower = String(f.file_name || "").toLowerCase();
          if (lower.indexOf("season") >= 0) return;
          var reEp = new RegExp("(?:^|[^\\d])e(?:pisode)?[\\.\\s]*0?" + linkData.episode + "\\b", "i");
          if (reEp.test(f.file_name || "")) fids.push(f);
        });
      }
    }
  }
  return { fids: fids, shareKey: shareKey };
}

function ssInternal(linkData) {
  var streams = [], subs = [];
  var query;
  if (linkData.type === 1) {
    query = '{"childmode":"0","uid":"","app_version":"' + SS_APP_VERSION + '","appid":"' + SS_APP_ID + '","module":"Movie_downloadurl_v3","channel":"Website","mid":"' + linkData.id + '","lang":"","expired_date":"' + ssExpiry() + '","platform":"android","oss":"1","uid":"' + SS_TOKEN + '","open_udid":"59e139fd173d9045a2b5fc13b40dfd87","group":""}';
  } else {
    query = '{"childmode":"0","app_version":"' + SS_APP_VERSION + '","module":"TV_downloadurl_v3","channel":"Website","episode":"' + linkData.episode + '","expired_date":"' + ssExpiry() + '","platform":"android","tid":"' + linkData.id + '","oss":"1","uid":"' + SS_TOKEN + '","open_udid":"59e139fd173d9045a2b5fc13b40dfd87","appid":"' + SS_APP_ID + '","season":"' + linkData.season + '","lang":"en","group":""}';
  }
  var result;
  try {
    result = ssQueryAPIParsed(query);
  } catch (e) {
    return { streams: streams, subs: subs };
  }
  var data = {};
  if (typeof result.raw_data === "string" && result.raw_data.charAt(0) === "{") {
    try {
      data = JSON.parse(result.raw_data);
    } catch (e) {
      data = {};
    }
  } else if (result.data && typeof result.data === "object") {
    data = result.data;
  }
  if (result.code !== 0) return { streams: streams, subs: subs };
  (data.list || []).forEach(function (link) {
    link = link || {};
    if (!link.path) return;
    var quality = link.quality || "";
    if (quality === "") quality = "720p";
    if (quality.charAt(quality.length - 1) !== "p" && quality.toLowerCase() !== "4k") quality += "p";
    var wrapped = sbWrap(String(link.path).split("\\/").join("/"));
    streams.push({
      url: wrapped.url,
      name: "⌜ SuperStream ⌟ Internal [" + (link.size || "") + "]",
      quality: quality,
      type: wrapped.type
    });
  });
  var fid = 0;
  (data.list || []).forEach(function (link) {
    if (!fid && link && link.fid) fid = link.fid;
  });
  if (fid) {
    var subQuery;
    if (linkData.type === 1) {
      subQuery = '{"childmode":"0","fid":"' + fid + '","uid":"","app_version":"' + SS_APP_VERSION + '","appid":"' + SS_APP_ID + '","module":"Movie_srt_list_v2","channel":"Website","mid":"' + linkData.id + '","lang":"en","uid":"' + SS_TOKEN + '","open_udid":"59e139fd173d9045a2b5fc13b40dfd87","expired_date":"' + ssExpiry() + '","platform":"android"}';
    } else {
      subQuery = '{"childmode":"0","fid":"' + fid + '","app_version":"' + SS_APP_VERSION + '","module":"TV_srt_list_v2","channel":"Website","episode":"' + linkData.episode + '","expired_date":"' + ssExpiry() + '","platform":"android","tid":"' + linkData.id + '","uid":"' + SS_TOKEN + '","open_udid":"59e139fd173d9045a2b5fc13b40dfd87","appid":"' + SS_APP_ID + '","season":"' + linkData.season + '","lang":"en","group":""}';
    }
    var subResult;
    try {
      subResult = ssQueryAPIParsed(subQuery);
    } catch (e) {
      return { streams: streams, subs: subs };
    }
    var subData = {};
    if (typeof subResult.raw_data === "string" && subResult.raw_data.charAt(0) === "{") {
      try {
        subData = JSON.parse(subResult.raw_data);
      } catch (e) {
        subData = {};
      }
    } else if (subResult.data && typeof subResult.data === "object") {
      subData = subResult.data;
    }
    ((subData.list || [])).forEach(function (subList) {
      subList = subList || {};
      var best = null;
      ((subList.subtitles || [])).forEach(function (s) {
        s = s || {};
        if (!best || (s.support_total || 0) > (best.support_total || 0)) best = s;
      });
      if (best && best.file_path) {
        var lang = best.language || best.lang || "";
        subs.push({ name: lang, url: best.file_path, lang: lang });
      }
    });
  }
  return { streams: streams, subs: subs };
}

function ssExternal(linkData) {
  var streams = [];
  var got;
  try {
    got = ssFileIDs(linkData);
  } catch (e) {
    return streams;
  }
  got.fids.forEach(function (file, idx) {
    var qBody = ssShareGet(SS_THIRD_API + "/console/video_quality_list?fid=" + file.fid + "&share_key=" + got.shareKey);
    if (!qBody) return;
    var qResp;
    try {
      qResp = JSON.parse(qBody);
    } catch (e) {
      return;
    }
    if (!qResp || !qResp.html) return;
    var doc = load(qResp.html);
    doc("div.file_quality").each(function (i, s) {
      var videoURL = s.attr("data-url") || "";
      if (videoURL === "") return;
      var qualityStr = s.attr("data-quality") || "";
      var sizeText = s.find(".size").text() || "";
      if (qualityStr === "" || qualityStr.toLowerCase() === "org") {
        var m = videoURL.match(/(\d{3,4}p)/i);
        qualityStr = m ? m[1] : "1080p";
      }
      var wrapped = sbWrap(videoURL);
      streams.push({
        url: wrapped.url,
        quality: qualityStr,
        name: "External [Server " + (idx + 1) + "] " + sizeText,
        type: wrapped.type
      });
    });
  });
  return streams;
}

function ssExternalM3u8(linkData) {
  var streams = [];
  var got;
  try {
    got = ssFileIDs(linkData);
  } catch (e) {
    return streams;
  }
  got.fids.forEach(function (file, idx) {
    var pBody = http.post(SS_THIRD_API + "/file/player",
      "fid=" + file.fid + "&share_key=" + got.shareKey, {
        headers: {
          "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
          "Cookie": "ui=" + SS_TOKEN,
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
        }
      });
    if (!pBody) return;
    var doc = load(pBody);
    var sourcesJSON = "";
    doc("script").each(function (i, s) {
      var txt = s.text() || "";
      if (txt.indexOf("var sources") >= 0) sourcesJSON = txt;
    });
    if (sourcesJSON === "") return;
    var m = sourcesJSON.match(/var\s+sources\s*=\s*(\[.*?\]);/);
    if (!m) return;
    var arr;
    try {
      arr = JSON.parse(m[1]);
    } catch (e) {
      return;
    }
    for (var k = 0; k < (arr || []).length; k++) {
      var obj = arr[k] || {};
      if (!obj.file) continue;
      var lowerLabel = String(obj.label || "").toLowerCase();
      if (lowerLabel.indexOf("auto") >= 0 || lowerLabel.indexOf("original") >= 0 || !obj.label) {
        var wrapped = sbWrap(obj.file);
        streams.push({
          url: wrapped.url,
          name: "⌜ SuperStream ⌟ External HLS [Auto] [Server " + (idx + 1) + "]",
          quality: "Auto",
          type: wrapped.type
        });
        break;
      }
    }
  });
  return streams;
}

function ssWatchsomuch(linkData) {
  var subs = [];
  if (!linkData.imdbId) return subs;
  var imdbNum = String(linkData.imdbId).replace(/^tt/, "");
  var form = "index=0&mid=" + imdbNum + "&wsk=" + SS_WS_SK;
  var tBody = http.post(SS_WATCHSOMUCH + "/Watch/ajMovieTorrents.aspx", form, {
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "X-Requested-With": "XMLHttpRequest"
    }
  });
  if (!tBody) return subs;
  var tResp;
  try {
    tResp = JSON.parse(tBody);
  } catch (e) {
    return subs;
  }
  var torrents = ((tResp.movie || {}).torrents) || [];
  var epsID = 0;
  if (linkData.type === 1) {
    if (torrents.length > 0) epsID = torrents[0].id || 0;
  } else {
    for (var i = 0; i < torrents.length; i++) {
      if (torrents[i].season === linkData.season && torrents[i].episode === linkData.episode) {
        epsID = torrents[i].id || 0;
        break;
      }
    }
  }
  if (!epsID) return subs;
  function p2(n) { return (n < 10 ? "0" : "") + n; }
  var seasonSlug = linkData.season > 0 ? p2(linkData.season) : "";
  var episodeSlug = linkData.episode > 0 ? p2(linkData.episode) : "";
  var subURL;
  if (linkData.type === 1) {
    subURL = SS_WATCHSOMUCH + "/Watch/ajMovieSubtitles.aspx?mid=" + imdbNum + "&tid=" + epsID + "&part=";
  } else {
    subURL = SS_WATCHSOMUCH + "/Watch/ajMovieSubtitles.aspx?mid=" + imdbNum + "&tid=" + epsID + "&part=S" + seasonSlug + "E" + episodeSlug;
  }
  var sBody = http.get(subURL);
  if (!sBody) return subs;
  var sResp;
  try {
    sResp = JSON.parse(sBody);
  } catch (e) {
    return subs;
  }
  ((sResp && sResp.subtitles) || []).forEach(function (sub) {
    sub = sub || {};
    if (!sub.url || String(sub.label || "").indexOf("English") < 0) return;
    var full = sub.url;
    if (full.indexOf("http") !== 0) {
      if (full.indexOf("//") === 0) full = "https:" + full;
      else full = SS_WATCHSOMUCH + full;
    }
    var label = String(sub.label || "").replace(/<[^>]*>/g, " ").split(/\s+/).filter(function (w) {
      return w.length > 0;
    }).join(" ");
    subs.push({ name: label, url: full, lang: label });
  });
  return subs;
}

function watch(epId, slugParam) {
  epId = String(epId || "");
  // Dispatch 400s on missing id; Go 400s on bad id JSON — null here.
  var slug = String(slugParam || "").split('\\"').join('"');
  var linkData;
  try {
    linkData = JSON.parse(epId.split('\\"').join('"'));
  } catch (e) {
    return null;
  }
  // Go 400s only on JSON syntax errors; missing fields become zeros.
  if (!linkData || typeof linkData !== "object" || Array.isArray(linkData)) return null;
  linkData.id = linkData.id || 0;
  linkData.type = linkData.type || 0;
  linkData.season = linkData.season || 0;
  linkData.episode = linkData.episode || 0;
  var data = {
    title: "S" + (linkData.season || 0) + ":E" + (linkData.episode || 0),
    slug: slug, url: "", thumbnail: "", source: SOURCE_ID,
    streams: [], subtitles: []
  };
  var internal = ssInternal(linkData);
  internal.streams.forEach(function (s) { data.streams.push(s); });
  internal.subs.forEach(function (s) { data.subtitles.push(s); });
  ssExternal(linkData).forEach(function (s) { data.streams.push(s); });
  ssExternalM3u8(linkData).forEach(function (s) { data.streams.push(s); });
  ssWatchsomuch(linkData).forEach(function (s) { data.subtitles.push(s); });
  function qnum(q) {
    var m = String(q || "").match(/^(\d+)/);
    return m ? parseInt(m[1], 10) : 0;
  }
  data.streams.sort(function (a, b) { return qnum(b.quality) - qnum(a.quality); });
  return data;
}
