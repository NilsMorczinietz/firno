/* firno service worker – generated at build time from scripts/sw.template.js (vite.config.ts, plugin "firno-sw").
 *
 * Strategies
 *  - App pages (navigation): network first, offline the cached start page.
 *  - /assets/*: immutable (hash in the name) → from cache.
 *  - /data/* and /brouter/*: cache immediately, update in the background.
 *  - Map tiles (OpenFreeMap, Mapterhorn, overlays): from cache, otherwise network (runtime cache with a cap).
 *  - Other data services (avalanche bulletins, weather, warnings …): network first, offline the last response.
 *  - Firebase/Google, BRouter routing and requests with cache:'no-store' pass through untouched.
 *  - Areas saved for offline use live in their own cache (firno-offline-v1), which only the app itself clears.
 */
const VERSION = '__VERSION__';
const PRECACHE = __PRECACHE__;
const SHELL = `firno-shell-${VERSION}`;
const TILES = 'firno-tiles-v1';
const DATA = 'firno-data-v1';
const API = 'firno-api-v1';
const OFFLINE = 'firno-offline-v1';
const TILE_LIMIT = 6000;
const API_LIMIT = 400;

const TILE_HOSTS = /^(tiles\.openfreemap\.org|tiles\.mapterhorn\.com|tile\.waymarkedtrails\.org|tiles\.opensnowmap\.org|wmts\.geo\.admin\.ch|mapsneu\.wien\.gv\.at|geoservices\.bayern\.de|tiles\.maps\.eox\.at)$/;
const PASS_HOSTS = /(^|\.)(googleapis\.com|gstatic\.com|firebaseio\.com|firebaseapp\.com|google\.com|brouter\.de|gibs\.earthdata\.nasa\.gov)$/;
const OFM_TILE = /^https:\/\/tiles\.openfreemap\.org\/planet\/[^/]+\/(\d+\/\d+\/\d+\.pbf)$/;

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(SHELL);
    // load one by one so a missing file doesn't fail the whole installation. Hashed /assets/ are immutable:
    // take them from the HTTP cache (the page has just loaded most of them) instead of downloading them again.
    await Promise.all(PRECACHE.map((u) => c.add(new Request(u, { cache: u.startsWith('/assets/') ? 'default' : 'reload' })).catch(() => {})));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    // remove older app versions gradually; the previous one is kept for tabs that are still open
    const shells = (await caches.keys()).filter((k) => k.startsWith('firno-shell-') && k !== SHELL);
    await Promise.all(shells.slice(0, -1).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (e) => {
  if (e.data === 'skip-waiting') self.skipWaiting();
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || req.cache === 'no-store' || req.headers.has('range')) return;
  const url = new URL(req.url);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return;

  if (url.origin === self.location.origin) {
    if (url.pathname === '/sw.js' || url.pathname.startsWith('/__/')) return;
    if (req.mode === 'navigate') { e.respondWith(navigate(req)); return; }
    if (url.pathname.startsWith('/assets/')) { e.respondWith(cacheFirst(req, SHELL)); return; }
    if (/^\/data\/(trails|contours)\//.test(url.pathname)) { e.respondWith(tile(req, url)); return; }
    // data indexes list which files exist → always check for a newer build first, so fresh data shows up right after a deploy
    if (/^\/data\/.*\/index\.json$/.test(url.pathname)) { e.respondWith(networkFirst(req, DATA, 4000)); return; }
    if (url.pathname.startsWith('/data/') || url.pathname.startsWith('/brouter/')) { e.respondWith(staleWhileRevalidate(req, DATA, e)); return; }
    e.respondWith(cacheFirst(req, SHELL));
    return;
  }
  if (PASS_HOSTS.test(url.hostname)) return;
  if (TILE_HOSTS.test(url.hostname)) {
    // TileJSON (no file extension) changes with every new map version → network first
    if (url.hostname === 'tiles.openfreemap.org' && url.pathname === '/planet') { e.respondWith(networkFirst(req, DATA)); return; }
    e.respondWith(tile(req, url));
    return;
  }
  e.respondWith(networkFirst(req, API));
});

async function navigate(req) {
  try {
    const res = await withTimeout(fetch(req), 6000);
    // Only the app's own routes are the offline shell – not share pages (/s/…), which carry the share's meta tags
    if (res.ok && !new URL(req.url).pathname.startsWith('/s/')) caches.open(SHELL).then((c) => c.put('/', res.clone())).catch(() => {});
    return res;
  } catch {
    return (await caches.match('/', { ignoreSearch: true })) ?? Response.error();
  }
}

async function cacheFirst(req, name) {
  const hit = await caches.match(req, { ignoreVary: true });
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) caches.open(name).then((c) => c.put(req, res.clone())).catch(() => {});
  return res;
}

async function staleWhileRevalidate(req, name, e) {
  const hit = await caches.match(req, { ignoreVary: true });
  const net = fetch(req).then((res) => {
    if (res.ok) return caches.open(name).then((c) => c.put(req, res.clone())).then(() => res);
    return res;
  });
  if (hit) { e.waitUntil(net.catch(() => {})); return hit; }
  return net;
}

let puts = 0;
async function tile(req, url) {
  const hit = await caches.match(req, { ignoreVary: true });
  if (hit) return hit;
  try {
    const res = await fetch(req);
    if (res.ok && (res.type === 'cors' || res.type === 'basic')) {
      const c = await caches.open(TILES);
      await c.put(req, res.clone());
      if (++puts % 100 === 0) trim(TILES, TILE_LIMIT);
    }
    return res;
  } catch (err) {
    // Offline and OpenFreeMap has since released a new map version: take the tile from a cached version
    const m = OFM_TILE.exec(url.href);
    if (m) {
      const alt = await ofmFallback(m[1]);
      if (alt) return alt;
    }
    throw err;
  }
}

async function ofmFallback(zxy) {
  const meta = await caches.match('/__offline/ofm-versions.json');
  const versions = meta ? await meta.json().catch(() => []) : [];
  for (const v of versions) {
    const hit = await caches.match(`https://tiles.openfreemap.org/planet/${v}/${zxy}`, { ignoreVary: true });
    if (hit) return hit;
  }
  return null;
}

async function networkFirst(req, name, wait = 0) {
  const net = fetch(req).then(async (res) => {
    if (res.ok && (res.type === 'cors' || res.type === 'basic')) {
      const c = await caches.open(name);
      await c.put(req, res.clone());
      if (name === API && ++puts % 50 === 0) trim(API, API_LIMIT);
    }
    return res;
  });
  const fallback = async (err) => {
    const hit = await caches.match(req, { ignoreVary: true });
    if (hit) return hit;
    throw err;
  };
  if (!wait) return net.catch(fallback);
  // with `wait`: answer from the cache if the network is slower than that (weak signal in the mountains)
  const slow = new Promise((resolve) => setTimeout(resolve, wait)).then(() => caches.match(req, { ignoreVary: true }));
  return Promise.race([net, slow.then((hit) => hit ?? net)]).catch(fallback);
}

async function trim(name, max) {
  const c = await caches.open(name);
  const keys = await c.keys();
  if (keys.length <= max) return;
  // oldest entries first (insertion order)
  await Promise.all(keys.slice(0, keys.length - max).map((k) => c.delete(k)));
}

function withTimeout(p, ms) {
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
}
