/* 오프라인 지원
 * - 앱 파일·데이터: 인터넷 되면 최신으로, 안 되면 저장본으로 (network-first)
 * - 지도 라이브러리: 저장본 우선 (cache-first)
 * - 지도 배경 타일: 한 번 본 곳은 저장해 두고 오프라인에서도 보여줌
 * 내용을 고치면 아래 VERSION 숫자를 올려주세요.
 */
const VERSION = "v6";
const APP_CACHE = `app-${VERSION}`;
const LIB_CACHE = "lib-v1";
const TILE_CACHE = "tiles-v1";
const TILE_MAX = 1500;
const PHOTO_CACHE = "photos-v1";   // 한 번 본 위키미디어 사진
const PHOTO_MAX = 400;
const WIKI_CACHE = "wiki-api-v1";  // 사진 목록 (오프라인 대비)

const APP_FILES = [
  "./", "index.html", "css/app.css", "js/app.js", "js/photos.js", "js/gate.js", "js/speech.js",
  "data/trip.enc.json", "data/places.js", "data/phrases.js",
  "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png",
];
const LIBS = [
  "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css",
  "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js",
];

self.addEventListener("install", e => {
  e.waitUntil((async () => {
    await (await caches.open(APP_CACHE)).addAll(APP_FILES);
    const lib = await caches.open(LIB_CACHE);
    await Promise.all(LIBS.map(u => lib.add(new Request(u, { mode: "cors" })).catch(() => {})));
    self.skipWaiting();
  })());
});

self.addEventListener("activate", e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) {
      if (k.startsWith("app-") && k !== APP_CACHE) await caches.delete(k);
    }
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  if (url.origin === location.origin) {
    e.respondWith(networkFirst(req));
  } else if (url.hostname === "unpkg.com" || url.hostname === "cdn.jsdelivr.net") {
    e.respondWith(cacheFirst(req, LIB_CACHE));
  } else if (url.hostname === "tile.openstreetmap.org") {
    e.respondWith(tile(req, TILE_CACHE, TILE_MAX));
  } else if (url.hostname === "upload.wikimedia.org") {
    e.respondWith(tile(req, PHOTO_CACHE, PHOTO_MAX));
  } else if (url.hostname === "en.wikipedia.org" && url.pathname === "/w/api.php") {
    e.respondWith(apiNetworkFirst(req));
  }
});

async function apiNetworkFirst(req) {
  const cache = await caches.open(WIKI_CACHE);
  try {
    const res = await fetch(req);
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch {
    return (await cache.match(req)) || new Response(JSON.stringify({}), { status: 503, headers: { "Content-Type": "application/json" } });
  }
}

async function networkFirst(req) {
  const cache = await caches.open(APP_CACHE);
  try {
    // no-cache: 브라우저 캐시 대신 서버에 최신인지 꼭 물어봐요 (수정 사항 바로 반영)
    const res = await fetch(req, { cache: "no-cache" });
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch {
    return (await cache.match(req, { ignoreSearch: true })) || (await cache.match("index.html"));
  }
}

async function cacheFirst(req, name) {
  const cache = await caches.open(name);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) cache.put(req, res.clone());
  return res;
}

// 한 번 받은 그림(지도 조각·사진)은 저장해 두고 다시 쓰기
async function tile(req, name, max) {
  const cache = await caches.open(name);
  const hit = await cache.match(req);
  if (hit) return hit;
  try {
    const res = await fetch(req);
    if (res.ok || res.type === "opaque") {
      await cache.put(req, res.clone());
      trim(cache, max);
    }
    return res;
  } catch {
    return new Response("", { status: 504 });
  }
}

async function trim(cache, max) {
  const keys = await cache.keys();
  if (keys.length > max) {
    for (const k of keys.slice(0, keys.length - max)) await cache.delete(k);
  }
}
