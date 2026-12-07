/* firno Service Worker – wird beim Build aus scripts/sw.template.js erzeugt (vite.config.ts, Plugin „firno-sw“).
 *
 * Strategien
 *  - App-Seiten (Navigation): Netz zuerst, offline die gespeicherte Startseite.
 *  - /assets/*: unveränderlich (Hash im Namen) → aus dem Speicher.
 *  - /data/* und /brouter/*: Speicher sofort, im Hintergrund aktualisieren.
 *  - Kartenkacheln (OpenFreeMap, Mapterhorn, Overlays): aus dem Speicher, sonst Netz (Laufzeit-Cache mit Obergrenze).
 *  - Übrige Daten-Dienste (Lawinenberichte, Wetter, Warnungen …): Netz zuerst, offline die letzte Antwort.
 *  - Firebase/Google, BRouter-Routing und Anfragen mit cache:'no-store' laufen unverändert durch.
 *  - Offline gespeicherte Gebiete liegen in einem eigenen Cache (firno-offline-v1), den nur die App selbst leert.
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
    // einzeln laden, damit eine fehlende Datei nicht die ganze Installation scheitern lässt
    await Promise.all(PRECACHE.map((u) => c.add(new Request(u, { cache: 'reload' })).catch(() => {})));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    // ältere App-Versionen nach und nach entfernen; die vorige bleibt für noch offene Tabs erhalten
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
    if (url.pathname.startsWith('/data/') || url.pathname.startsWith('/brouter/')) { e.respondWith(staleWhileRevalidate(req, DATA, e)); return; }
    e.respondWith(cacheFirst(req, SHELL));
    return;
  }
  if (PASS_HOSTS.test(url.hostname)) return;
  if (TILE_HOSTS.test(url.hostname)) {
    // TileJSON (ohne Dateiendung) ändert sich mit jeder neuen Kartenversion → Netz zuerst
    if (url.hostname === 'tiles.openfreemap.org' && url.pathname === '/planet') { e.respondWith(networkFirst(req, DATA)); return; }
    e.respondWith(tile(req, url));
    return;
  }
  e.respondWith(networkFirst(req, API));
});

async function navigate(req) {
  try {
    const res = await withTimeout(fetch(req), 6000);
    if (res.ok) caches.open(SHELL).then((c) => c.put('/', res.clone())).catch(() => {});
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
    // Offline und OpenFreeMap hat inzwischen eine neue Kartenversion: Kachel aus einer gespeicherten Version nehmen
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

async function networkFirst(req, name) {
  try {
    const res = await fetch(req);
    if (res.ok && (res.type === 'cors' || res.type === 'basic')) {
      const c = await caches.open(name);
      await c.put(req, res.clone());
      if (name === API && ++puts % 50 === 0) trim(API, API_LIMIT);
    }
    return res;
  } catch (err) {
    const hit = await caches.match(req, { ignoreVary: true });
    if (hit) return hit;
    throw err;
  }
}

async function trim(name, max) {
  const c = await caches.open(name);
  const keys = await c.keys();
  if (keys.length <= max) return;
  // älteste Einträge zuerst (Einfügereihenfolge)
  await Promise.all(keys.slice(0, keys.length - max).map((k) => c.delete(k)));
}

function withTimeout(p, ms) {
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
}
