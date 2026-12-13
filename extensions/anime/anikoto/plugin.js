// Anikoto plugin for Tori API (goja host).
// Ported from github.com/KSHITIJ8473/raghav AniKoto CloudStream source
// (AnikotoProvider + MegaPlayResolver + AnikotoExtractors).
// Host globals: BASE_URL, SOURCE_ID, http, load, proxy, cache, utils, log.
//
// Watch pipeline (matches Kotlin):
//   info epId = "anikoto|<pageUrl>|<serverIds>|sub|dub" (SUB/DUB split from
//   data-sub/data-dub on a[data-ids]); legacy epIds
//   ("<slug>/ep-N|mal|ts|ids|title") are still accepted.
//   resolveServers URL-encodes the base64 server blobs (else the API 500s),
//   /ajax/server?get= embed URLs get a /sub<->/dub swap per audioType, then
//   resolveEmbedInline handles "#base64" hash m3u8 links (with the
//   vibeplayer/vault -> bigdreamsmalldih mirror rewrites) and megaplay-clone
//   embeds (vidwish/vidtube/megaplay): data-id/data-realid id extraction,
//   getSourcesNew -> getSources, plain sources.{file,array} or AES-CBC
//   "enc" decrypt (seeds scraped from lib/newclient.min.js, pinned
//   fallbacks), tracks[] subtitles, HMAC-signed URLs with variant expansion.

var AK_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
var AK_FB_URL = "https://cloudstreampluginhelper-default-rtdb.firebaseio.com/.json";
var AK_MP_FALLBACK_KEY = "i?LMTAx0Q6,:}50U";
var AK_MP_FALLBACK_IV = "W0;27ToaUpl_P%'c";
var AK_TOKEN_KEY = "MpCdnT0k3n!9f2K#xQ7vL5mR8wN1pY4s";
var AK_TOKEN_TTL = 7 * 24 * 60 * 60;

// ---------------------------------------------------------------------------
// Site base (domain rotates via Firebase RTDB, cached 5 min like Kotlin).
// ---------------------------------------------------------------------------
function akSite() {
  var cached = null;
  try { cached = cache.get("domain"); } catch (e) { cached = null; }
  if (typeof cached === "string" && cached !== "") return cached;
  var site = BASE_URL;
  try {
    var fb = http.getJson(AK_FB_URL);
    if (fb && typeof fb.anikoto === "string" && fb.anikoto !== "") {
      site = fb.anikoto.replace(/\/+$/, "");
    }
  } catch (e) { /* keep default */ }
  try { cache.set("domain", site, 300); } catch (e) {}
  return site;
}

function akHeaders(slug, site) {
  var h = {
    "Referer": site + "/",
    "X-Requested-With": "XMLHttpRequest",
    "Accept": "application/json, text/javascript, */*; q=0.01",
    "Accept-Language": "en-US,en;q=0.9"
  };
  if (slug) h["Referer"] = site + "/watch/" + slug + "/ep-1";
  return h;
}

// ---------------------------------------------------------------------------
// base64 helpers (plain arrays, no host dependency).
// ---------------------------------------------------------------------------
var AK_B64_ALPHA = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function akB64ToBytes(s) {
  s = String(s || "").replace(/-/g, "+").replace(/_/g, "/").replace(/\s+/g, "");
  while (s.length % 4 !== 0) s += "=";
  var out = [];
  var i = 0;
  while (i < s.length) {
    var c0 = AK_B64_ALPHA.indexOf(s.charAt(i++));
    var c1 = AK_B64_ALPHA.indexOf(s.charAt(i++));
    var c2 = AK_B64_ALPHA.indexOf(s.charAt(i++));
    var c3 = AK_B64_ALPHA.indexOf(s.charAt(i++));
    if (c0 < 0 || c1 < 0) break;
    var b0 = (c0 << 2) | (c1 >> 4);
    out.push(b0);
    if (c2 >= 0) {
      out.push(((c1 & 15) << 4) | (c2 >> 2));
      if (c3 >= 0) out.push(((c2 & 3) << 6) | c3);
    }
  }
  return out;
}

function akB64EncodeBytes(bytes) {
  var s = "";
  for (var i = 0; i < bytes.length; i += 3) {
    var b0 = bytes[i], b1 = (i + 1 < bytes.length) ? bytes[i + 1] : 0;
    var b2 = (i + 2 < bytes.length) ? bytes[i + 2] : 0;
    s += AK_B64_ALPHA[b0 >> 2];
    s += AK_B64_ALPHA[((b0 & 3) << 4) | (b1 >> 4)];
    s += (i + 1 < bytes.length) ? AK_B64_ALPHA[((b1 & 15) << 2) | (b2 >> 6)] : "=";
    s += (i + 2 < bytes.length) ? AK_B64_ALPHA[b2 & 63] : "=";
  }
  return s;
}

function akB64UrlEncodeBytes(bytes) {
  return akB64EncodeBytes(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function akStrToBytes(s) {
  s = String(s || "");
  var out = [];
  for (var i = 0; i < s.length; i++) {
    var c = s.charCodeAt(i);
    if (c < 0x80) { out.push(c); }
    else if (c < 0x800) { out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f)); }
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      var lo = s.charCodeAt(i + 1);
      if (lo >= 0xdc00 && lo <= 0xdfff) {
        var cp = 0x10000 + ((c - 0xd800) << 10) + (lo - 0xdc00);
        out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
        i++;
      } else { out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f)); }
    } else { out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f)); }
  }
  return out;
}

function akBytesToStr(bytes) {
  var s = "";
  for (var i = 0; i < bytes.length;) {
    var b = bytes[i++];
    if (b < 0x80) { s += String.fromCharCode(b); }
    else if ((b & 0xe0) === 0xc0 && i < bytes.length) {
      s += String.fromCharCode(((b & 0x1f) << 6) | (bytes[i++] & 0x3f));
    } else if ((b & 0xf0) === 0xe0 && i + 1 < bytes.length) {
      s += String.fromCharCode(((b & 0x0f) << 12) | ((bytes[i] & 0x3f) << 6) | (bytes[i + 1] & 0x3f));
      i += 2;
    } else if ((b & 0xf8) === 0xf0 && i + 2 < bytes.length) {
      var cp = ((b & 0x07) << 18) | ((bytes[i] & 0x3f) << 12) | ((bytes[i + 1] & 0x3f) << 6) | (bytes[i + 2] & 0x3f);
      cp -= 0x10000;
      s += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
      i += 3;
    } else { s += "?"; }
  }
  return s;
}

// ---------------------------------------------------------------------------
// SHA-256 + HMAC-SHA256 (FIPS 180-4, plain arrays for goja).
// ---------------------------------------------------------------------------
var AK_SHA_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
];

function akSha256(bytes) {
  var ml = bytes.length;
  var bitLenHi = Math.floor(ml / 0x20000000), bitLenLo = (ml << 3) >>> 0;
  var msg = bytes.slice();
  msg.push(0x80);
  while ((msg.length % 64) !== 56) msg.push(0);
  // 64-bit length: hi then lo, big-endian
  msg.push((bitLenHi >>> 24) & 0xff, (bitLenHi >>> 16) & 0xff, (bitLenHi >>> 8) & 0xff, bitLenHi & 0xff);
  msg.push((bitLenLo >>> 24) & 0xff, (bitLenLo >>> 16) & 0xff, (bitLenLo >>> 8) & 0xff, bitLenLo & 0xff);
  var h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  var h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  function rotr(x, n) { return ((x >>> n) | (x << (32 - n))) >>> 0; }
  for (var off = 0; off < msg.length; off += 64) {
    var w = [];
    for (var i = 0; i < 16; i++) {
      w[i] = (((msg[off + i * 4] << 24) | (msg[off + i * 4 + 1] << 16) | (msg[off + i * 4 + 2] << 8) | msg[off + i * 4 + 3]) >>> 0);
    }
    for (var t = 16; t < 64; t++) {
      var s0 = (rotr(w[t - 15], 7) ^ rotr(w[t - 15], 18) ^ (w[t - 15] >>> 3)) >>> 0;
      var s1 = (rotr(w[t - 2], 17) ^ rotr(w[t - 2], 19) ^ (w[t - 2] >>> 10)) >>> 0;
      w[t] = (w[t - 16] + s0 + w[t - 7] + s1) >>> 0;
    }
    var a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (var k = 0; k < 64; k++) {
      var S1 = (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) >>> 0;
      var ch = ((e & f) ^ (~e & g)) >>> 0;
      var t1 = (h + S1 + ch + AK_SHA_K[k] + w[k]) >>> 0;
      var S0 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) >>> 0;
      var maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      var t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }
  var out = [];
  [h0, h1, h2, h3, h4, h5, h6, h7].forEach(function (x) {
    out.push((x >>> 24) & 0xff, (x >>> 16) & 0xff, (x >>> 8) & 0xff, x & 0xff);
  });
  return out;
}

function akHmacSha256(keyBytes, msgBytes) {
  var key = keyBytes.slice();
  if (key.length > 64) key = akSha256(key);
  while (key.length < 64) key.push(0);
  var ipad = [], opad = [];
  for (var i = 0; i < 64; i++) { ipad.push(key[i] ^ 0x36); opad.push(key[i] ^ 0x5c); }
  return akSha256(opad.concat(akSha256(ipad.concat(msgBytes))));
}

// ---------------------------------------------------------------------------
// AES decrypt (Rijndael, 128/192/256-bit keys) + CBC with PKCS7 strip.
// ---------------------------------------------------------------------------
var AK_SBOX = [
  0x63,0x7c,0x77,0x7b,0xf2,0x6b,0x6f,0xc5,0x30,0x01,0x67,0x2b,0xfe,0xd7,0xab,0x76,
  0xca,0x82,0xc9,0x7d,0xfa,0x59,0x47,0xf0,0xad,0xd4,0xa2,0xaf,0x9c,0xa4,0x72,0xc0,
  0xb7,0xfd,0x93,0x26,0x36,0x3f,0xf7,0xcc,0x34,0xa5,0xe5,0xf1,0x71,0xd8,0x31,0x15,
  0x04,0xc7,0x23,0xc3,0x18,0x96,0x05,0x9a,0x07,0x12,0x80,0xe2,0xeb,0x27,0xb2,0x75,
  0x09,0x83,0x2c,0x1a,0x1b,0x6e,0x5a,0xa0,0x52,0x3b,0xd6,0xb3,0x29,0xe3,0x2f,0x84,
  0x53,0xd1,0x00,0xed,0x20,0xfc,0xb1,0x5b,0x6a,0xcb,0xbe,0x39,0x4a,0x4c,0x58,0xcf,
  0xd0,0xef,0xaa,0xfb,0x43,0x4d,0x33,0x85,0x45,0xf9,0x02,0x7f,0x50,0x3c,0x9f,0xa8,
  0x51,0xa3,0x40,0x8f,0x92,0x9d,0x38,0xf5,0xbc,0xb6,0xda,0x21,0x10,0xff,0xf3,0xd2,
  0xcd,0x0c,0x13,0xec,0x5f,0x97,0x44,0x17,0xc4,0xa7,0x7e,0x3d,0x64,0x5d,0x19,0x73,
  0x60,0x81,0x4f,0xdc,0x22,0x2a,0x90,0x88,0x46,0xee,0xb8,0x14,0xde,0x5e,0x0b,0xdb,
  0xe0,0x32,0x3a,0x0a,0x49,0x06,0x24,0x5c,0xc2,0xd3,0xac,0x62,0x91,0x95,0xe4,0x79,
  0xe7,0xc8,0x37,0x6d,0x8d,0xd5,0x4e,0xa9,0x6c,0x56,0xf4,0xea,0x65,0x7a,0xae,0x08,
  0xba,0x78,0x25,0x2e,0x1c,0xa6,0xb4,0xc6,0xe8,0xdd,0x74,0x1f,0x4b,0xbd,0x8b,0x8a,
  0x70,0x3e,0xb5,0x66,0x48,0x03,0xf6,0x0e,0x61,0x35,0x57,0xb9,0x86,0xc1,0x1d,0x9e,
  0xe1,0xf8,0x98,0x11,0x69,0xd9,0x8e,0x94,0x9b,0x1e,0x87,0xe9,0xce,0x55,0x28,0xdf,
  0x8c,0xa1,0x89,0x0d,0xbf,0xe6,0x42,0x68,0x41,0x99,0x2d,0x0f,0xb0,0x54,0xbb,0x16
];
var AK_INV_SBOX = [
  0x52,0x09,0x6a,0xd5,0x30,0x36,0xa5,0x38,0xbf,0x40,0xa3,0x9e,0x81,0xf3,0xd7,0xfb,
  0x7c,0xe3,0x39,0x82,0x9b,0x2f,0xff,0x87,0x34,0x8e,0x43,0x44,0xc4,0xde,0xe9,0xcb,
  0x54,0x7b,0x94,0x32,0xa6,0xc2,0x23,0x3d,0xee,0x4c,0x95,0x0b,0x42,0xfa,0xc3,0x4e,
  0x08,0x2e,0xa1,0x66,0x28,0xd9,0x24,0xb2,0x76,0x5b,0xa2,0x49,0x6d,0x8b,0xd1,0x25,
  0x72,0xf8,0xf6,0x64,0x86,0x68,0x98,0x16,0xd4,0xa4,0x5c,0xcc,0x5d,0x65,0xb6,0x92,
  0x6c,0x70,0x48,0x50,0xfd,0xed,0xb9,0xda,0x5e,0x15,0x46,0x57,0xa7,0x8d,0x9d,0x84,
  0x90,0xd8,0xab,0x00,0x8c,0xbc,0xd3,0x0a,0xf7,0xe4,0x58,0x05,0xb8,0xb3,0x45,0x06,
  0xd0,0x2c,0x1e,0x8f,0xca,0x3f,0x0f,0x02,0xc1,0xaf,0xbd,0x03,0x01,0x13,0x8a,0x6b,
  0x3a,0x91,0x11,0x41,0x4f,0x67,0xdc,0xea,0x97,0xf2,0xcf,0xce,0xf0,0xb4,0xe6,0x73,
  0x96,0xac,0x74,0x22,0xe7,0xad,0x35,0x85,0xe2,0xf9,0x37,0xe8,0x1c,0x75,0xdf,0x6e,
  0x47,0xf1,0x1a,0x71,0x1d,0x29,0xc5,0x89,0x6f,0xb7,0x62,0x0e,0xaa,0x18,0xbe,0x1b,
  0xfc,0x56,0x3e,0x4b,0xc6,0xd2,0x79,0x20,0x9a,0xdb,0xc0,0xfe,0x78,0xcd,0x5a,0xf4,
  0x1f,0xdd,0xa8,0x33,0x88,0x07,0xc7,0x31,0xb1,0x12,0x10,0x59,0x27,0x80,0xec,0x5f,
  0x60,0x51,0x7f,0xa9,0x19,0xb5,0x4a,0x0d,0x2d,0xe5,0x7a,0x9f,0x93,0xc9,0x9c,0xef,
  0xa0,0xe0,0x3b,0x4d,0xae,0x2a,0xf5,0xb0,0xc8,0xeb,0xbb,0x3c,0x83,0x53,0x99,0x61,
  0x17,0x2b,0x04,0x7e,0xba,0x77,0xd6,0x26,0xe1,0x69,0x14,0x63,0x55,0x21,0x0c,0x7d
];
var AK_RCON = [0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36];

function akGfMul(a, b) {
  var p = 0;
  for (var i = 0; i < 8; i++) {
    if (b & 1) p ^= a;
    var hi = a & 0x80;
    a = (a << 1) & 0xff;
    if (hi) a ^= 0x1b;
    b >>= 1;
  }
  return p;
}

function akAesKeyExpand(key) {
  var nk = key.length / 4, nr = nk + 6, nb = 4;
  var w = [];
  for (var i = 0; i < key.length; i++) w[i] = key[i];
  for (var k = key.length; k < nb * (nr + 1) * 4; k++) {
    var t0 = w[k - 4], t1 = w[k - 3], t2 = w[k - 2], t3 = w[k - 1];
    if (k / 4 % nk === 0) {
      var u0 = AK_SBOX[t1] ^ AK_RCON[(k / (4 * nk)) - 1];
      var u1 = AK_SBOX[t2], u2 = AK_SBOX[t3], u3 = AK_SBOX[t0];
      t0 = u0; t1 = u1; t2 = u2; t3 = u3;
    } else if (nk > 6 && (k / 4 % nk) === 4) {
      t0 = AK_SBOX[t0]; t1 = AK_SBOX[t1]; t2 = AK_SBOX[t2]; t3 = AK_SBOX[t3];
    }
    w[k] = (w[k - key.length] ^ t0) & 0xff; k++;
    w[k] = (w[k - key.length] ^ t1) & 0xff; k++;
    w[k] = (w[k - key.length] ^ t2) & 0xff; k++;
    w[k] = (w[k - key.length] ^ t3) & 0xff;
  }
  return { w: w, nr: nr };
}

function akAesDecryptBlock(block, ks) {
  var s = block.slice();
  function addKey(round) {
    for (var c = 0; c < 4; c++) {
      for (var r = 0; r < 4; r++) s[r + 4 * c] ^= ks.w[(round * 4 + c) * 4 + r];
    }
  }
  addKey(ks.nr);
  for (var round = ks.nr - 1; round >= 1; round--) {
    var t;
    t = s[1]; s[1] = s[13]; s[13] = s[9]; s[9] = s[5]; s[5] = t;
    t = s[2]; s[2] = s[10]; s[10] = t; t = s[6]; s[6] = s[14]; s[14] = t;
    t = s[3]; s[3] = s[7]; s[7] = s[11]; s[11] = s[15]; s[15] = t;
    for (var i = 0; i < 16; i++) s[i] = AK_INV_SBOX[s[i]];
    addKey(round);
    for (var c2 = 0; c2 < 4; c2++) {
      var a0 = s[c2 * 4], a1 = s[c2 * 4 + 1], a2 = s[c2 * 4 + 2], a3 = s[c2 * 4 + 3];
      s[c2 * 4] = akGfMul(a0, 0x0e) ^ akGfMul(a1, 0x0b) ^ akGfMul(a2, 0x0d) ^ akGfMul(a3, 0x09);
      s[c2 * 4 + 1] = akGfMul(a0, 0x09) ^ akGfMul(a1, 0x0e) ^ akGfMul(a2, 0x0b) ^ akGfMul(a3, 0x0d);
      s[c2 * 4 + 2] = akGfMul(a0, 0x0d) ^ akGfMul(a1, 0x09) ^ akGfMul(a2, 0x0e) ^ akGfMul(a3, 0x0b);
      s[c2 * 4 + 3] = akGfMul(a0, 0x0b) ^ akGfMul(a1, 0x0d) ^ akGfMul(a2, 0x09) ^ akGfMul(a3, 0x0e);
    }
  }
  var u;
  u = s[1]; s[1] = s[13]; s[13] = s[9]; s[9] = s[5]; s[5] = u;
  u = s[2]; s[2] = s[10]; s[10] = u; u = s[6]; s[6] = s[14]; s[14] = u;
  u = s[3]; s[3] = s[7]; s[7] = s[11]; s[11] = s[15]; s[15] = u;
  for (var j = 0; j < 16; j++) s[j] = AK_INV_SBOX[s[j]];
  addKey(0);
  return s;
}

function akAesCbcDecrypt(keyBytes, ivBytes, cipherBytes) {
  if (!keyBytes || (keyBytes.length !== 16 && keyBytes.length !== 24 && keyBytes.length !== 32)) return null;
  if (!ivBytes || ivBytes.length !== 16 || !cipherBytes || cipherBytes.length % 16 !== 0 || cipherBytes.length === 0) return null;
  var ks;
  try { ks = akAesKeyExpand(keyBytes); } catch (e) { return null; }
  var out = [], prev = ivBytes.slice();
  for (var off = 0; off < cipherBytes.length; off += 16) {
    var blk = akAesDecryptBlock(cipherBytes.slice(off, off + 16), ks);
    for (var i = 0; i < 16; i++) out.push(blk[i] ^ prev[i]);
    prev = cipherBytes.slice(off, off + 16);
  }
  if (out.length === 0) return null;
  var pad = out[out.length - 1];
  if (pad < 1 || pad > 16 || pad > out.length) return null;
  for (var p = 0; p < pad; p++) { if (out[out.length - 1 - p] !== pad) return null; }
  return out.slice(0, out.length - pad);
}

// ---------------------------------------------------------------------------
// MegaPlay helpers (mirrors MegaPlayResolver / MegaPlayCipher).
// ---------------------------------------------------------------------------
function akMpSeedBytes(seed, len) {
  var raw = akStrToBytes(seed);
  var out = [];
  for (var i = 0; i < len; i++) out.push(i < raw.length ? (raw[i] & 0xff) : 0);
  return out;
}

function akMpKeySeeds(baseUrl) {
  var cached = null;
  try { cached = cache.get("mp-keys"); } catch (e) { cached = null; }
  if (cached && typeof cached === "object" && cached.k && cached.v) {
    return [{ k: cached.k, v: cached.v }, { k: AK_MP_FALLBACK_KEY, v: AK_MP_FALLBACK_IV }];
  }
  var dyn = null;
  try {
    var js = http.get(baseUrl + "/lib/newclient.min.js", { headers: { "Referer": baseUrl + "/" } });
    if (js) {
      var m = js.match(/[A-Za-z]\w*="([^"]{16})",[A-Za-z]\w*="([^"]{16})"/);
      if (m) {
        dyn = { k: m[1], v: m[2] };
        try { cache.set("mp-keys", dyn, 3600); } catch (e) {}
      }
    }
  } catch (e) { dyn = null; }
  var out = [];
  if (dyn) out.push(dyn);
  out.push({ k: AK_MP_FALLBACK_KEY, v: AK_MP_FALLBACK_IV });
  return out;
}

function akMpDecryptEnc(enc, keySeed, ivSeed) {
  try {
    var cipherBytes = akB64ToBytes(String(enc).replace(/-/g, "+").replace(/_/g, "/"));
    if (cipherBytes.length === 0 || cipherBytes.length % 16 !== 0) return null;
    var plain = akAesCbcDecrypt(akMpSeedBytes(keySeed, 32), akMpSeedBytes(ivSeed, 16), cipherBytes);
    if (!plain) return null;
    return akBytesToStr(plain);
  } catch (e) { return null; }
}

function akMpResolveEnc(enc, baseUrl) {
  var seeds = akMpKeySeeds(baseUrl);
  for (var i = 0; i < seeds.length; i++) {
    var plain = akMpDecryptEnc(enc, seeds[i].k, seeds[i].v);
    if (!plain) continue;
    var m = plain.match(/"file"\s*:\s*"([^"]+)"/);
    if (m) return m[1];
  }
  return null;
}

function akSignUrl(url) {
  var m = String(url || "").match(/\/([a-fA-F0-9]{32})\/([a-fA-F0-9]{32})\//);
  if (!m) return url;
  var expires = Math.floor(Date.now() / 1000) + AK_TOKEN_TTL;
  var payload = expires + "|" + m[1].toLowerCase() + "/" + m[2].toLowerCase();
  var sig = akHmacSha256(akStrToBytes(AK_TOKEN_KEY), akStrToBytes(payload));
  var token = akB64UrlEncodeBytes(akStrToBytes(payload)) + "." + akB64UrlEncodeBytes(sig);
  return url + (url.indexOf("?") >= 0 ? "&" : "?") + "token=" + token;
}

function akProxyPlayerHost(url) {
  var u = String(url || "");
  var reps = [
    ["vibeplayer.site", "nanobyte.bigdreamsmalldih.site"],
    ["vault-01.uwucdn.top", "uwu1.bigdreamsmalldih.site"],
    ["vault-02.uwucdn.top", "uwu2.bigdreamsmalldih.site"],
    ["vault-03.uwucdn.top", "uwu3.bigdreamsmalldih.site"],
    ["vault-04.uwucdn.top", "uwu4.bigdreamsmalldih.site"],
    ["vault-05.uwucdn.top", "uwu5.bigdreamsmalldih.site"],
    ["vault-06.uwucdn.top", "uwu6.bigdreamsmalldih.site"],
    ["vault-07.uwucdn.top", "uwu7.bigdreamsmalldih.site"],
    ["vault-08.uwucdn.top", "uwu8.bigdreamsmalldih.site"],
    ["vault-09.uwucdn.top", "uwu9.bigdreamsmalldih.site"],
    ["vault-10.uwucdn.top", "uwu10.bigdreamsmalldih.site"],
    ["vault-11.uwucdn.top", "uwu11.bigdreamsmalldih.site"],
    ["vault-12.uwucdn.top", "uwu12.bigdreamsmalldih.site"],
    ["vault-13.uwucdn.top", "uwu13.bigdreamsmalldih.site"],
    ["vault-14.uwucdn.top", "uwu14.bigdreamsmalldih.site"],
    ["vault-15.uwucdn.top", "uwu15.bigdreamsmalldih.site"],
    ["vault-16.uwucdn.top", "uwu16.bigdreamsmalldih.site"],
    ["vault-99.uwucdn.top", "uwu17.bigdreamsmalldih.site"],
    ["vault-10.owocdn.top", "10.bigdreamsmalldih.site"],
    ["vault-11.owocdn.top", "11.bigdreamsmalldih.site"],
    ["vault-12.owocdn.top", "12.bigdreamsmalldih.site"],
    ["vault-13.owocdn.top", "13.bigdreamsmalldih.site"],
    ["vault-14.owocdn.top", "14.bigdreamsmalldih.site"],
    ["vault-15.owocdn.top", "15.bigdreamsmalldih.site"],
    ["vault-16.owocdn.top", "16.bigdreamsmalldih.site"],
    ["vault-99.owocdn.top", "99.bigdreamsmalldih.site"]
  ];
  for (var i = 0; i < reps.length; i++) u = u.split(reps[i][0]).join(reps[i][1]);
  return u;
}

function akHashM3u8(url) {
  var s = String(url || "");
  var h = s.indexOf("#");
  if (h < 0) return null;
  var enc = s.substring(h + 1);
  var h2 = enc.indexOf("#");
  if (h2 >= 0) enc = enc.substring(0, h2);
  if (enc === "") return null;
  try {
    var decoded = akBytesToStr(akB64ToBytes(enc));
    decoded = akProxyPlayerHost(decoded);
    if (decoded.indexOf("http") === 0 && decoded.indexOf(".m3u8") >= 0) return decoded;
  } catch (e) { /* fall through */ }
  return null;
}

function akParseVariants(masterUrl, masterText) {
  var out = [];
  var q = masterUrl.indexOf("?");
  var noQuery = q >= 0 ? masterUrl.substring(0, q) : masterUrl;
  var base = noQuery.substring(0, noQuery.lastIndexOf("/") + 1);
  var lines = String(masterText || "").split("\n");
  var i = 0;
  while (i < lines.length) {
    var line = lines[i].replace(/^\s+|\s+$/g, "");
    if (line.indexOf("#EXT-X-STREAM-INF:") === 0) {
      var quality = null;
      var rm = line.match(/RESOLUTION=\d+x(\d+)/);
      if (rm) quality = parseInt(rm[1], 10);
      var j = i + 1;
      while (j < lines.length && (lines[j].replace(/^\s+|\s+$/g, "") === "" || lines[j].charAt(0) === "#")) j++;
      if (j < lines.length) {
        var uri = lines[j].replace(/^\s+|\s+$/g, "");
        if (uri !== "") {
          out.push({ url: uri.indexOf("http") === 0 ? uri : base + uri, quality: quality });
        }
        i = j;
      }
    }
    i++;
  }
  return out;
}

function akWithTypeParam(url, audioType) {
  if (audioType !== "sub" && audioType !== "dub") return url;
  return url + (url.indexOf("?") >= 0 ? "&" : "?") + "t=" + audioType;
}

// CDN hotlink check requires the referer to be the embed/API host ROOT
// (deep embed-page referers 403 on nexabloom/nekotube/crystaldrift).
function akRootReferer(url, fallback) {
  var m = String(url || "").match(/^https?:\/\/[^\/]+/);
  if (m) return m[0] + "/";
  if (fallback) return fallback;
  return akSite() + "/";
}

// akResolveMegaPlay mirrors MegaPlayResolver.resolveStream + emitLinks.
// Returns {m3u8, subtitles[], audioType, cdnReferer} or null. cdnReferer is
// the API host root the CDN accepts as Referer (deep URLs 403).
function akResolveMegaPlay(embedUrl, referer) {
  var mHost = String(embedUrl || "").match(/^https?:\/\/([^\/]+)/);
  if (!mHost) return null;
  var host = mHost[1];
  var pageHeaders = { "User-Agent": AK_UA, "Referer": referer || ("https://" + host + "/") };
  var pageHtml = "";
  try { pageHtml = http.get(embedUrl, { headers: pageHeaders }); } catch (e) { return null; }
  if (!pageHtml) return null;
  var streamId = null;
  var mid = pageHtml.match(/data-id=["'](\d+)/) || pageHtml.match(/data-realid=["'](\d+)/);
  if (mid) { streamId = mid[1]; }
  if (!streamId) {
    var mu = String(embedUrl).match(/\/stream\/s-\d+\/(\d+)\//);
    if (mu) streamId = mu[1];
  }
  if (!streamId) return null;
  var audioType = "sub";
  var am = String(embedUrl).match(/\/(dub|sub)(?:[\/?#]|$)/);
  if (am) { audioType = am[1]; }
  else {
    var tm = pageHtml.match(/type\s*:\s*['"](dub|sub)['"]/);
    if (tm) audioType = tm[1];
  }
  var altHost = null;
  var dm = pageHtml.match(/data-domain=["']([^"']+)["']/);
  if (dm && dm[1] !== host) altHost = dm[1];
  var hosts = [host];
  if (altHost) hosts.push(altHost);
  var m3u8 = null, subtitles = [], cdnBase = null;
  for (var hi = 0; hi < hosts.length && !m3u8; hi++) {
    var base = "https://" + hosts[hi];
    var ajaxHeaders = {
      "User-Agent": AK_UA, "Accept": "*/*",
      "X-Requested-With": "XMLHttpRequest",
      "Origin": base, "Referer": embedUrl
    };
    var endpoints = ["getSourcesNew", "getSources"];
    for (var ei = 0; ei < endpoints.length && !m3u8; ei++) {
      var root = null;
      try {
        var txt = http.get(base + "/stream/" + endpoints[ei] + "?id=" + streamId + "&type=" + audioType, { headers: ajaxHeaders });
        if (txt) root = JSON.parse(txt);
      } catch (e) { root = null; }
      if (!root || typeof root !== "object") continue;
      var plain = null;
      var src = root.sources;
      if (src) {
        if (typeof src === "object" && !Array.isArray(src) && typeof src.file === "string") plain = src.file;
        else if (Array.isArray(src) && src.length > 0 && src[0] && typeof src[0].file === "string") plain = src[0].file;
      }
      if (plain && plain !== "") { m3u8 = plain; }
      else if (root.enc && typeof root.enc === "string" && root.enc !== "") {
        m3u8 = akMpResolveEnc(root.enc, base);
      }
      if (m3u8) {
        cdnBase = base;
        var tracks = root.tracks;
        if (tracks && tracks.length !== undefined) {
          for (var ti = 0; ti < tracks.length; ti++) {
            var t = tracks[ti] || {};
            if ((t.kind === "captions" || t.kind === "subtitles") && t.file) {
              subtitles.push({ name: t.label || "English", url: t.file, lang: t.label || "English" });
            }
          }
        }
      }
    }
  }
  if (!m3u8) return null;
  return { m3u8: m3u8, subtitles: subtitles, audioType: audioType, cdnReferer: cdnBase ? cdnBase + "/" : akRootReferer(embedUrl, null) };
}

// ---------------------------------------------------------------------------
// Legacy RC4 vrf (old episode-list endpoint fallback).
// ---------------------------------------------------------------------------
function akRC4(key, input) {
  var s = [];
  for (var i = 0; i < 256; i++) s[i] = i;
  var a = 0, kb = [];
  for (var k = 0; k < key.length; k++) kb[k] = key.charCodeAt(k) & 0xff;
  for (var n = 0; n < 256; n++) {
    a = (s[n] + a + kb[n % kb.length]) % 256;
    var t = s[n]; s[n] = s[a]; s[a] = t;
  }
  var ib = [];
  for (var c = 0; c < input.length; c++) ib[c] = input.charCodeAt(c) & 0xff;
  var out = [], n2 = 0, a2 = 0;
  for (var r = 0; r < ib.length; r++) {
    n2 = (n2 + 1) % 256;
    a2 = (s[n2] + a2) % 256;
    var t2 = s[n2]; s[n2] = s[a2]; s[a2] = t2;
    out[r] = ib[r] ^ s[(s[n2] + s[a2]) % 256];
  }
  return out;
}

function akEncodeVrf(animeId) {
  return akB64EncodeBytes(akRC4("simple-hash", String(animeId)));
}

// ---------------------------------------------------------------------------
// Listing.
// ---------------------------------------------------------------------------
function akParseItem(el, site) {
  var nameLink = el.find("a.name.d-title");
  if (nameLink.length() === 0) nameLink = el.find("a[href*=\"/watch/\"]");
  if (nameLink.length() === 0) nameLink = el.find("div.ani.poster.tip > a");
  var href = nameLink.attr("href") || "";
  var slug = "";
  var cut = href.indexOf("/watch/");
  if (cut >= 0) {
    slug = href.substring(cut + 7);
    var ep = slug.indexOf("/ep-");
    if (ep >= 0) slug = slug.substring(0, ep);
    slug = slug.replace(/\/+$/, "");
  } else if (href !== "" && href.charAt(0) !== "#") {
    slug = href.replace(/^\/+/, "").replace(/\/+$/, "");
  }
  var title = (nameLink.text() || "").trim();
  if (title === "") title = nameLink.attr("data-jp") || "";
  if (title === "") title = nameLink.attr("title") || "";
  var poster = el.find("div.ani.poster.tip img").attr("src") || "";
  if (poster === "" || poster.indexOf("data:") === 0) poster = el.find("div.ani.poster.tip img").attr("data-src") || "";
  if (poster === "" || poster.indexOf("data:") === 0) poster = (el.find("img").attr("data-src") || "").trim();
  if (poster === "" || poster.indexOf("data:") === 0) poster = (el.find("img").attr("src") || "").trim();
  if (poster.indexOf("data:") === 0) poster = "";
  return {
    title: title,
    img: poster ? proxy.image(poster, site + "/") : "",
    slug: slug,
    source: SOURCE_ID,
    url: slug ? site + "/watch/" + slug : ""
  };
}

function akList(url) {
  var site = akSite();
  var out = [];
  var body = "";
  try { body = http.get(url, { headers: { "Referer": site + "/" } }); } catch (e) { return out; }
  if (!body) return out;
  var doc = load(body);
  var items = doc("div#list-items > div.item");
  if (items.length() === 0) items = doc("div.ani.items > div.item");
  if (items.length() === 0) items = doc("#list-items .item");
  items.each(function (i, el) {
    var it = akParseItem(el, site);
    if (it.slug !== "" && it.title !== "") out.push(it);
  });
  return out;
}

function latest(page) {
  var site = akSite();
  var p = String(page || "1");
  return akList(site + "/latest-updated?page=" + utils.encode(p));
}

function search(query, page) {
  var site = akSite();
  var p = String(page || "1");
  return akList(site + "/filter?keyword=" + utils.encode(String(query || "")) + "&page=" + utils.encode(p));
}

// ---------------------------------------------------------------------------
// Episodes + servers.
// ---------------------------------------------------------------------------
// New-format episodes (Kotlin): a[data-ids] with data-num / data-sub /
// data-dub, emitted newest-first with SUB before DUB per episode number.
function akParseEpisodes(html, slug, site) {
  var eps = [];
  var doc = load(html || "");
  var rows = doc("a[data-ids]");
  if (rows.length() === 0) return eps;
  var pageUrl = site + "/watch/" + slug;
  var collected = [];
  rows.each(function (i, s) {
    var ids = s.attr("data-ids") || "";
    var num = s.attr("data-num") || "";
    if (ids === "" || num === "") return;
    var hasSub = s.attr("data-sub") === "1";
    var hasDub = s.attr("data-dub") === "1";
    var dTitle = "";
    try { dTitle = (s.find(".d-title").text() || "").trim(); } catch (e) { dTitle = ""; }
    var epName = dTitle;
    if (!epName) {
      try { epName = ((s.parent() && s.parent().attr("title")) || "").trim(); } catch (e) { epName = ""; }
    }
    if (!epName) epName = (s.attr("data-jp") || "").trim();
    if (!epName) epName = "Episode " + num;
    collected.push({ num: num, ids: ids, hasSub: hasSub, hasDub: hasDub, name: epName });
  });
  collected.reverse();
  collected.forEach(function (c) {
    function mk(audio) {
      return {
        ep: c.num,
        title: c.name + (audio === "dub" ? " (Dub)" : ""),
        by: "",
        createdAt: "",
        url: site + "/watch/" + slug + "/ep-" + c.num,
        epId: "anikoto|" + pageUrl + "|" + c.ids + "|" + audio
      };
    }
    if (c.hasSub || !c.hasDub) eps.push(mk("sub"));
    if (c.hasDub) eps.push(mk("dub"));
  });
  return eps;
}

// Legacy episodes (old Go controller shape) for the ?vrf= fallback path.
function akParseEpisodesLegacy(html, slug, site) {
  var eps = [];
  var doc = load(html || "");
  doc("ul.ep-range a, .ep-range a").each(function (i, s) {
    var num = s.attr("data-num") || "";
    if (num === "") return;
    var malId = s.attr("data-mal") || "";
    var ts = s.attr("data-timestamp") || "";
    var ids = s.attr("data-ids") || "";
    var epTitle = s.attr("title") || "";
    var clean = epTitle.split("|").join("│");
    eps.push({
      ep: num,
      title: epTitle,
      by: "",
      createdAt: "",
      url: site + "/watch/" + slug + "/ep-" + num,
      epId: slug + "/ep-" + num + "|" + malId + "|" + ts + "|" + ids + "|" + clean
    });
  });
  return eps;
}

function akParseServerList(html) {
  var tasks = [];
  var doc = load(html || "");
  doc("div.servers > div.type").each(function (i, t) {
    var dt = t.attr("data-type") || "";
    var label = dt;
    if (dt === "dub") label = "DUB";
    else if (dt === "sub") label = "SUB";
    else if (dt === "hsub") label = "HSUB";
    t.find("li").each(function (j, li) {
      var linkId = li.attr("data-link-id") || "";
      var name = (li.text() || "").trim();
      if (linkId === "") return;
      tasks.push({ label: label + " - " + (name === "" ? "Server" : name), token: linkId, audioType: dt });
    });
  });
  return tasks;
}

function akJsonResultString(json) {
  try {
    var obj = JSON.parse(json);
    if (!obj || obj.status !== 200 || !obj.result) return "";
    return typeof obj.result === "string" ? obj.result : "";
  } catch (e) { return ""; }
}

function info(slug, page, limit) {
  var site = akSite();
  slug = String(slug || "");
  var data = {
    title: "", slug: slug, img: "", url: site + "/watch/" + slug + "/ep-1",
    year: "", rating: "N/A", type: "", creator: "", source: SOURCE_ID,
    alternativeTitle: "", status: "", desc: "", tags: [], episodes: [],
    totalEpisodes: 0, totalPages: 0, currentPage: 0
  };
  if (slug === "") return data;
  var body = "";
  try { body = http.get(site + "/watch/" + slug + "/ep-1", { headers: { "Referer": site + "/" } }); } catch (e) { return data; }
  if (!body) return data;
  var doc = load(body);
  data.title = (doc("#w-info h1.title.d-title").text() || doc("#w-info h1.title").text() || doc("h1.title").text() || "").trim();
  var img = doc("#w-info .poster img").attr("data-src") || doc("#w-info .poster img").attr("src") || "";
  if (img !== "") data.img = proxy.image(img, site + "/");
  data.desc = (doc("#w-info .synopsis .content").text() || doc("#w-info .synopsis").text() || "").trim();
  data.status = doc("#w-info .bmeta a[href*=\"/status/\"]").text() || "";
  doc("#w-info .bmeta .meta > div").each(function (i, el) {
    if ((el.text() || "").toLowerCase().indexOf("studios") < 0) return;
    if (data.creator === "") data.creator = el.find("a").text() || "";
  });
  doc("#w-info .bmeta a[href*=\"/genre/\"]").each(function (i, el) {
    data.tags.push({ name: (el.text() || "").trim(), slug: (el.attr("href") || "").trim() });
  });
  var animeId = doc("#watch-main").attr("data-id") || "";
  if (animeId === "") {
    try { animeId = doc("[data-id]").attr("data-id") || ""; } catch (e) { animeId = ""; }
  }
  if (animeId === "") {
    var dm = body.match(/data-id=["'](\d+)["']/);
    if (dm) animeId = dm[1];
  }
  var eps = [];
  if (animeId !== "") {
    var epBody = "";
    try {
      epBody = http.get(site + "/ajax/episode/list/" + animeId, { headers: akHeaders(slug, site) });
    } catch (e) { epBody = ""; }
    var html = epBody ? akJsonResultString(epBody) : "";
    if (html !== "") eps = akParseEpisodes(html, slug, site);
    if (eps.length === 0) {
      var vrf = akEncodeVrf(animeId);
      var legacyBody = "";
      try {
        legacyBody = http.get(
          site + "/ajax/episode/list/" + animeId + "?vrf=" + utils.encode(vrf) + "&style=default",
          { headers: akHeaders(slug, site) }
        );
      } catch (e) { legacyBody = ""; }
      if (legacyBody) {
        try {
          var resp = JSON.parse(legacyBody);
          if (resp && resp.status === 200 && resp.result) {
            var leg = akParseEpisodes(resp.result, slug, site);
            eps = leg.length > 0 ? leg : akParseEpisodesLegacy(resp.result, slug, site);
          }
        } catch (e) { /* keep empty */ }
      }
    }
  }
  data.episodes = eps;
  data.totalEpisodes = eps.length;
  return data;
}

// ---------------------------------------------------------------------------
// Watch.
// ---------------------------------------------------------------------------
function akHumanizeSlug(slug) {
  var s = String(slug || "").replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
  if (s === "") return "Anime";
  return s.split(" ").map(function (w) {
    return w.length > 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w;
  }).join(" ");
}

function akPushStreams(data, m3u8, subtitles, referer, label, audioType, cdnReferer) {
  var cdnRef = cdnReferer || akRootReferer(referer, null);
  (subtitles || []).forEach(function (sub) {
    if (!sub || !sub.url) return;
    var exists = false;
    for (var i = 0; i < data.subtitles.length; i++) {
      if (data.subtitles[i].url === sub.url) { exists = true; break; }
    }
    if (!exists) data.subtitles.push({ name: sub.name || sub.lang || "English", url: sub.url, lang: sub.lang || sub.name || "English" });
  });
  var signed = "";
  try { signed = akSignUrl(m3u8); } catch (e) { signed = m3u8; }
  var playHeaders = { "User-Agent": AK_UA, "Referer": cdnRef };
  var masterText = "";
  try { masterText = http.get(signed, { headers: playHeaders }); } catch (e) { masterText = ""; }
  var hasAudioRendition = masterText !== "" && /#EXT-X-MEDIA:TYPE=AUDIO[^\r\n]*URI="/.test(masterText);
  if (hasAudioRendition) {
    var variants = akParseVariants(m3u8, masterText);
    var best = 0;
    variants.forEach(function (v) { if (v.quality && v.quality > best) best = v.quality; });
    var single = "";
    try { single = akSignUrl(akWithTypeParam(m3u8, audioType)); } catch (e) { single = m3u8; }
    var url = single;
    try { url = proxy.m3u8(single, { referer: cdnRef }); } catch (e) { url = single; }
    data.streams.push({ url: url, name: label, quality: best > 0 ? String(best) + "p" : "Auto", type: "m3u8" });
    return;
  }
  var vars = masterText !== "" ? akParseVariants(m3u8, masterText) : [];
  if (vars.length > 0) {
    vars.forEach(function (v) {
      var su = "";
      try { su = akSignUrl(v.url); } catch (e) { su = v.url; }
      var pu = su;
      try { pu = proxy.m3u8(su, { referer: cdnRef }); } catch (e) { pu = su; }
      data.streams.push({
        url: pu, name: label,
        quality: v.quality ? String(v.quality) + "p" : "Auto", type: "m3u8"
      });
    });
    return;
  }
  var fallback = signed;
  try { fallback = proxy.m3u8(signed, { referer: cdnRef }); } catch (e) { fallback = signed; }
  data.streams.push({ url: fallback, name: label, quality: "Auto", type: "m3u8" });
}

// akResolveEmbed mirrors AnikotoProvider.resolveEmbedInline: hash#m3u8 fast
// path, megaplay-clone API path, generic extractor fallback. Returns true
// when at least one stream was pushed.
function akResolveEmbed(embedUrl, referer, audioType, label, data) {
  var url = String(embedUrl || "");
  if (url.indexOf("//") === 0) url = "https:" + url;
  else if (url.charAt(0) === "/") {
    var mSite = String(referer || "").match(/^https?:\/\/[^\/]+/);
    url = (mSite ? mSite[0] : akSite()) + url;
  }
  if (url === "") return false;
  var hashed = akHashM3u8(url);
  if (hashed) {
    var hu = hashed;
    var hRef = akRootReferer(url, referer);
    try { hu = proxy.m3u8(hashed, { referer: hRef }); } catch (e) { hu = hashed; }
    data.streams.push({ url: hu, name: label, quality: "Auto", type: "m3u8" });
    return true;
  }
  var domain = "";
  var dm = url.match(/^https?:\/\/([^\/]+)/);
  if (dm) domain = dm[1].toLowerCase();
  var isMega = domain.indexOf("megaplay") >= 0 || domain.indexOf("vidwish") >= 0 || domain.indexOf("vidtube") >= 0;
  if (isMega) {
    var res = akResolveMegaPlay(url, referer);
    if (res && res.m3u8) {
      akPushStreams(data, res.m3u8, res.subtitles, url, label, res.audioType || audioType, res.cdnReferer);
      return true;
    }
    return false;
  }
  var ex = null;
  try { ex = proxy.video("m3u8", url, { referer: referer || url }); } catch (e) { ex = null; }
  if (ex && ex.source && ex.source.length > 0) {
    ex.source.forEach(function (s) {
      data.streams.push({ url: s.url || "", name: label, quality: s.quality || "Auto", type: s.type || "m3u8" });
    });
    var subs = ex.subtitle || ex.subtitles || [];
    subs.forEach(function (sub) {
      if (!sub || !sub.url) return;
      data.subtitles.push({ name: sub.name || sub.lang || "English", url: sub.url, lang: sub.lang || sub.name || "English" });
    });
    return true;
  }
  return false;
}

function akCollectServers(site, slug, serverIds, audioType) {
  var tasks = [];
  if (!serverIds) return tasks;
  var listBody = "";
  try {
    listBody = http.get(site + "/ajax/server/list?servers=" + utils.encode(serverIds), { headers: akHeaders(slug, site) });
  } catch (e) { return tasks; }
  var html = listBody ? akJsonResultString(listBody) : "";
  if (html === "") return tasks;
  var all = akParseServerList(html);
  var wanted = audioType === "dub" ? ["dub"] : ["sub", "hsub"];
  var filtered = [];
  var seen = {};
  all.forEach(function (t) {
    if (wanted.indexOf(t.audioType) < 0) return;
    if (seen[t.token]) return;
    seen[t.token] = true;
    filtered.push(t);
  });
  if (filtered.length === 0) {
    all.forEach(function (t) {
      if (seen[t.token]) return;
      seen[t.token] = true;
      filtered.push(t);
    });
  }
  return filtered;
}

function watch(epId, slugParam) {
  var site = akSite();
  epId = String(epId === undefined || epId === null ? "" : epId);
  var slug = String(slugParam || "");
  var data = {
    title: "", slug: slug, url: site + "/watch/" + slug,
    thumbnail: "", source: SOURCE_ID, streams: [], subtitles: []
  };
  if (epId === "") {
    data.title = akHumanizeSlug(slug);
    return data;
  }
  var serverIds = "", audioType = "sub", pageUrl = "", epNum = "";
  var isNew = epId.indexOf("anikoto|") === 0;
  if (isNew) {
    var parts = epId.split("|");
    if (parts.length < 4) return null;
    pageUrl = parts[1];
    serverIds = parts[2];
    audioType = (parts[3] || "sub").toLowerCase() === "dub" ? "dub" : "sub";
    var sm = pageUrl.match(/\/watch\/([^\/]+)/);
    if (sm) {
      if (slug === "") slug = sm[1];
    } else if (slug === "") {
      slug = pageUrl;
    }
    var em = pageUrl.match(/ep-(\d+)/);
    if (em) epNum = em[1];
    data.slug = slug;
    data.url = site + "/watch/" + slug + (epNum !== "" ? "/ep-" + epNum : "");
    data.title = akHumanizeSlug(slug) + (epNum !== "" ? " Episode " + epNum : "");
  } else {
    // Legacy epId: "<slug>/ep-N|malId|ts|ids|title".
    var lparts = epId.split("|");
    if (lparts.length < 4) return null;
    var urlPart = lparts[0];
    serverIds = lparts[3];
    var epTitle = "";
    if (lparts.length > 4) epTitle = lparts.slice(4).join("|").split("│").join("|");
    if (slug === "") {
      slug = urlPart;
      var cut = urlPart.indexOf("/ep-");
      if (cut >= 0) slug = urlPart.substring(0, cut);
    }
    var nm = urlPart.match(/ep-(\d+)/);
    if (nm) epNum = nm[1];
    data.slug = slug;
    data.url = site + "/watch/" + slug;
    data.title = epTitle !== "" ? epTitle : akHumanizeSlug(slug) + (epNum !== "" ? " Episode " + epNum : "");
    audioType = "sub";
  }
  if (serverIds === "") {
    // Last resort (Kotlin loadLinks retry): re-list episodes for this anime
    // page and pick the matching episode number.
    if (epNum !== "") {
      var retryBody = "";
      try { retryBody = http.get(site + "/watch/" + slug + "/ep-1", { headers: { "Referer": site + "/" } }); } catch (e) { retryBody = ""; }
      if (retryBody) {
        var rdoc = load(retryBody);
        var animeId = rdoc("#watch-main").attr("data-id") || "";
        if (animeId !== "") {
          var rb = "";
          try { rb = http.get(site + "/ajax/episode/list/" + animeId, { headers: akHeaders(slug, site) }); } catch (e) { rb = ""; }
          var rh = rb ? akJsonResultString(rb) : "";
          if (rh !== "") {
            var reps = akParseEpisodes(rh, slug, site);
            for (var ri = 0; ri < reps.length; ri++) {
              if (String(reps[ri].ep) === String(epNum) && reps[ri].epId.indexOf("|" + audioType) >= 0) {
                var rp = reps[ri].epId.split("|");
                if (rp.length >= 4) serverIds = rp[2];
                break;
              }
            }
          }
        }
      }
    }
    if (serverIds === "") return data;
  }
  var referer = pageUrl !== "" ? pageUrl : (site + "/watch/" + slug + (epNum !== "" ? "/ep-" + epNum : ""));
  var tasks = akCollectServers(site, slug, serverIds, audioType);
  if (audioType === "sub" && tasks.length === 0) tasks = akCollectServers(site, slug, serverIds, "dub");
  tasks.forEach(function (task) {
    var srvBody = "";
    try {
      srvBody = http.get(site + "/ajax/server?get=" + utils.encode(task.token), { headers: akHeaders(slug, site) });
    } catch (e) { return; }
    if (!srvBody) return;
    var srv = null;
    try { srv = JSON.parse(srvBody); } catch (e) { return; }
    if (!srv || srv.status !== 200 || !srv.result || !srv.result.url) return;
    var embedUrl = String(srv.result.url);
    if (audioType === "dub" && embedUrl.indexOf("/sub") >= 0) embedUrl = embedUrl.split("/sub").join("/dub");
    else if (audioType === "sub" && embedUrl.indexOf("/dub") >= 0) embedUrl = embedUrl.split("/dub").join("/sub");
    var label = "AniKoto " + task.label;
    try { akResolveEmbed(embedUrl, referer, audioType, label, data); } catch (e) { /* keep */ }
  });
  function qnum(q) {
    var n = parseInt(String(q || "").replace(/p$/, ""), 10);
    return isNaN(n) ? 0 : n;
  }
  try { data.streams.sort(function (a, b) { return qnum(b.quality) - qnum(a.quality); }); } catch (e) {}
  return data;
}

function filterValues() {
  return FILTER_VALUES;
}

function filter(query, page, params) {
  params = params || {};
  var p = String(page || "1");
  var site = akSite();
  var url = site + "/filter?page=" + utils.encode(p);
  function first(v) {
    if (v === undefined || v === null) return "";
    if (Array.isArray(v)) return v.length > 0 ? String(v[0]) : "";
    return String(v);
  }
  function all(v) {
    if (v === undefined || v === null) return [];
    if (Array.isArray(v)) return v;
    return [String(v)];
  }
  var q = String(query || "").trim();
  if (q === "") q = first(params.s).trim();
  if (q !== "") url += "&keyword=" + utils.encode(q);
  var sort = first(params.sort).trim();
  if (sort !== "" && sort !== "default") url += "&sort=" + sort;
  all(params.genre).forEach(function (g) {
    if (String(g).trim() !== "") url += "&genre[]=" + g;
  });
  all(params.term_type).forEach(function (t) {
    if (String(t).trim() !== "") url += "&term_type[]=" + t;
  });
  all(params.status).forEach(function (s) {
    if (String(s).trim() !== "") url += "&status[]=" + s;
  });
  all(params.language).forEach(function (l) {
    if (String(l).trim() !== "") url += "&language[]=" + l;
  });
  return akList(url);
}

var FILTER_VALUES = [
  { name: "Search", key: "s", placeholder: "Search anime...", type: "input" },
  {
    name: "Sort", key: "sort", placeholder: "Select sort order", type: "select",
    values: [
      { name: "Default", slug: "default" },
      { name: "Latest Updated", slug: "latest-updated" },
      { name: "Latest Added", slug: "latest-added" },
      { name: "Score", slug: "score" },
      { name: "Name A-Z", slug: "name-az" },
      { name: "Release Date", slug: "release-date" },
      { name: "Most Viewed", slug: "most-viewed" },
      { name: "Number of Episodes", slug: "number_of_episodes" }
    ]
  },
  {
    name: "Genres", key: "genre", type: "multi-select-checkbox",
    values: [
      { name: "Action", slug: "1" },
      { name: "Adventure", slug: "2" },
      { name: "Cars", slug: "538" },
      { name: "Comedy", slug: "8" },
      { name: "Dementia", slug: "453" },
      { name: "Demons", slug: "119" },
      { name: "Drama", slug: "62" },
      { name: "Ecchi", slug: "214" },
      { name: "Fantasy", slug: "3" },
      { name: "Game", slug: "180" },
      { name: "Harem", slug: "215" },
      { name: "Historical", slug: "70" },
      { name: "Horror", slug: "222" },
      { name: "Isekai", slug: "74" },
      { name: "Josei", slug: "404" },
      { name: "Kids", slug: "46" },
      { name: "Magic", slug: "203" },
      { name: "Mahou Shoujo", slug: "2310" },
      { name: "Martial Arts", slug: "114" },
      { name: "Mecha", slug: "123" },
      { name: "Military", slug: "125" },
      { name: "Music", slug: "242" },
      { name: "Mystery", slug: "57" },
      { name: "Parody", slug: "162" },
      { name: "Police", slug: "136" },
      { name: "Psychological", slug: "73" },
      { name: "Romance", slug: "28" },
      { name: "Samurai", slug: "163" },
      { name: "School", slug: "14" },
      { name: "Sci-Fi", slug: "12" },
      { name: "Seinen", slug: "50" },
      { name: "Shoujo", slug: "252" },
      { name: "Shoujo Ai", slug: "235" },
      { name: "Shounen", slug: "15" },
      { name: "Shounen Ai", slug: "233" },
      { name: "Slice of Life", slug: "35" },
      { name: "Space", slug: "124" },
      { name: "Sports", slug: "29" },
      { name: "Super Power", slug: "16" },
      { name: "Supernatural", slug: "9" },
      { name: "Suspense", slug: "2316" },
      { name: "Thriller", slug: "54" },
      { name: "Vampire", slug: "58" }
    ]
  },
  {
    name: "Type", key: "term_type", type: "multi-select-checkbox",
    values: [
      { name: "TV", slug: "TV" },
      { name: "Movie", slug: "Movie" },
      { name: "OVA", slug: "OVA" },
      { name: "ONA", slug: "ONA" },
      { name: "Special", slug: "Special" },
      { name: "Music", slug: "Music" }
    ]
  },
  {
    name: "Status", key: "status", type: "multi-select-checkbox",
    values: [
      { name: "Finished Airing", slug: "finished-airing" },
      { name: "Currently Airing", slug: "currently-airing" },
      { name: "Not Yet Aired", slug: "not-yet-aired" }
    ]
  },
  {
    name: "Language", key: "language", type: "multi-select-checkbox",
    values: [
      { name: "Sub", slug: "sub" },
      { name: "Dub", slug: "dub" }
    ]
  }
];
