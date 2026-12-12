// Offline areas: load map tiles (OpenFreeMap), terrain model (Mapterhorn), trails/contour lines, forest density and fonts for an
// extent into a dedicated cache. The service worker (scripts/sw.template.js) then serves them without a network.
import { CORE_BOUNDS, DEM_TILES } from '../map/style';

export type BBox = [number, number, number, number]; // w, s, e, n
export interface OfflineArea { id: string; name: string; bbox: BBox; date: string; count: number; bytes: number; failed: number }
export interface AreaPlan { urls: string[]; estBytes: number; ofmVersion: string | null }

const CACHE = 'firno-offline-v1';
const KEY = 'firno.offline.areas';
const META = (id: string) => `/__offline/area-${id}.json`;
const OFM_META = '/__offline/ofm-versions.json';
/** Upper limit per area (≈ 40 × 40 km with all layers) */
export const MAX_TILES = 6000;
const FONTS = ['Noto Sans Regular', 'Noto Sans Bold'];
const GLYPH_RANGES = [0, 256, 512, 768, 8192];
/** typical tile sizes (measured in the Alps): low zoom levels are large, high ones small */
const OFM_SIZE = (z: number) => (z <= 8 ? 350_000 : z <= 10 ? 150_000 : z <= 12 ? 65_000 : 30_000);

export const offlineSupported = () => typeof caches !== 'undefined' && typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
/** The service worker controls the page (only the case after the app's first load). */
export const offlineReady = () => offlineSupported() && !!navigator.serviceWorker.controller;

export function listAreas(): OfflineArea[] {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '[]') as OfflineArea[]; } catch { return []; }
}
function storeAreas(a: OfflineArea[]) {
  localStorage.setItem(KEY, JSON.stringify(a));
  window.dispatchEvent(new Event('firno:offline-areas'));
}

const clampLat = (lat: number) => Math.max(-85, Math.min(85, lat));
function tileX(lon: number, z: number) { return Math.floor(((lon + 180) / 360) * 2 ** z); }
function tileY(lat: number, z: number) {
  const s = Math.sin((clampLat(lat) * Math.PI) / 180);
  return Math.floor((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 2 ** z);
}
function tilesFor(b: BBox, z0: number, z1: number, keep: (z: number, x: number, y: number) => boolean = () => true): [number, number, number][] {
  const out: [number, number, number][] = [];
  for (let z = z0; z <= z1; z++) {
    const x0 = tileX(b[0], z), x1 = tileX(b[2], z), y0 = tileY(b[3], z), y1 = tileY(b[1], z);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) if (keep(z, x, y)) out.push([z, x, y]);
  }
  return out;
}
const fill = (tpl: string, [z, x, y]: [number, number, number]) => tpl.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
const intersects = (a: BBox, b: BBox) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
function tileBox(z: number, x: number, y: number): BBox {
  const n = 2 ** z;
  const lon = (tx: number) => (tx / n) * 360 - 180;
  const lat = (ty: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * ty) / n))) * 180) / Math.PI;
  return [lon(x), lat(y + 1), lon(x + 1), lat(y)];
}
const insideCore = (z: number, x: number, y: number) => {
  const t = tileBox(z, x, y), c = CORE_BOUNDS;
  return t[0] >= c[0] && t[2] <= c[2] && t[1] >= c[1] && t[3] <= c[3];
};

/** Extent around a route (margin in km). */
export function bboxAround(pts: { lat: number; lon: number }[], marginKm = 1.5): BBox {
  let w = 180, s = 90, e = -180, n = -90;
  for (const p of pts) { w = Math.min(w, p.lon); e = Math.max(e, p.lon); s = Math.min(s, p.lat); n = Math.max(n, p.lat); }
  const dLat = marginKm / 111, dLon = marginKm / (111 * Math.cos((((s + n) / 2) * Math.PI) / 180));
  return [w - dLon, s - dLat, e + dLon, n + dLat];
}

/** Which files belong to an area? (with a size estimate) */
export async function planArea(b: BBox, opts: { trailsOverlay?: boolean } = {}): Promise<AreaPlan> {
  const urls: string[] = [];
  let est = 0;
  const add = (list: string[], each: number) => { urls.push(...list); est += list.length * each; };
  // Base map: the version is in the TileJSON
  let ofmVersion: string | null = null;
  try {
    const tj = (await (await fetch('https://tiles.openfreemap.org/planet')).json()) as { tiles: string[]; maxzoom?: number };
    const tpl = tj.tiles[0];
    ofmVersion = /\/planet\/([^/]+)\//.exec(tpl)?.[1] ?? null;
    urls.push('https://tiles.openfreemap.org/planet');
    for (const t of tilesFor(b, 0, Math.min(14, tj.maxzoom ?? 14))) add([fill(tpl, t)], OFM_SIZE(t[0]));
  } catch { /* continue without the base map – it will then be missing offline */ }
  // Terrain model (relief, 3D, contour lines, slope angle, "Lawinen-Check")
  for (const t of tilesFor(b, 6, 14)) add([fill(DEM_TILES[0], t)], t[0] <= 9 ? 240_000 : t[0] <= 11 ? 150_000 : 130_000);
  // own trails and precomputed contour lines in the core area
  if (intersects(b, CORE_BOUNDS)) {
    add(tilesFor(b, 8, 13).map((t) => fill(`${location.origin}/data/trails/{z}/{x}/{y}.pbf`, t)), 15_000);
    add(tilesFor(b, 10, 13).map((t) => fill(`${location.origin}/data/contours/{z}/{x}/{y}.pbf`, t)), 60_000);
    add(tilesFor(b, 11, 13).map((t) => fill(`${location.origin}/data/via-ferrata/{z}/{x}/{y}.pbf`, t)), 1_500);
    add(tilesFor(b, 10, 13).map((t) => fill(`${location.origin}/data/pistes/{z}/{x}/{y}.pbf`, t)), 4_000);
  }
  // Forest density (canopy height map) for the forest layer and the avalanche check: index + the z9–11 tiles that exist
  try {
    const idx = (await (await fetch('/data/forest/index.json')).json()) as { zoom: number; tiles: string[] };
    const have = new Set<string>();
    for (const t of idx.tiles) {
      const [x, y] = t.split('/').map(Number);
      for (let z = idx.zoom; z >= 9; z--) have.add(`${z}/${x >> (idx.zoom - z)}/${y >> (idx.zoom - z)}`);
    }
    urls.push(`${location.origin}/data/forest/index.json`);
    add(tilesFor(b, 9, idx.zoom, (z, x, y) => have.has(`${z}/${x}/${y}`)).map((t) => fill(`${location.origin}/data/forest/{z}/{x}/{y}.png`, t)), 80_000);
  } catch { /* without them the check falls back to OpenStreetMap forest */ }
  // Hiking trail overlay outside the core area
  if (opts.trailsOverlay) add(tilesFor(b, 8, 15, (z, x, y) => !insideCore(z, x, y)).map((t) => fill('https://tile.waymarkedtrails.org/hiking/{z}/{x}/{y}.png', t)), 12_000);
  // Fonts for labels
  for (const f of FONTS) for (const r of GLYPH_RANGES) urls.push(`https://tiles.openfreemap.org/fonts/${encodeURIComponent(f)}/${r}-${r + 255}.pbf`);
  est += FONTS.length * GLYPH_RANGES.length * 60_000;
  return { urls: [...new Set(urls)], estBytes: est, ofmVersion };
}

export interface Progress { done: number; total: number; bytes: number; failed: number }

/** Download an area. Files that are already present are skipped. */
export async function saveArea(name: string, b: BBox, plan: AreaPlan, onProgress: (p: Progress) => void, signal?: AbortSignal): Promise<OfflineArea> {
  await navigator.storage?.persist?.().catch(() => false);
  const cache = await caches.open(CACHE);
  const p: Progress = { done: 0, total: plan.urls.length, bytes: 0, failed: 0 };
  let i = 0;
  const worker = async () => {
    while (i < plan.urls.length) {
      if (signal?.aborted) return;
      const url = plan.urls[i++];
      try {
        const hit = await cache.match(url, { ignoreVary: true });
        if (hit) { p.bytes += Number(hit.headers.get('content-length') ?? 0); }
        else {
          // cache:'no-store' → bypasses the service worker (otherwise the tile ends up twice in the runtime cache)
          const res = await fetch(url, { mode: 'cors', cache: 'no-store', signal });
          if (res.ok) {
            const blob = await res.blob();
            const headers = new Headers(res.headers);
            headers.set('content-length', String(blob.size));
            await cache.put(url, new Response(blob, { status: 200, headers }));
            p.bytes += blob.size;
          } else if (res.status !== 404 && res.status !== 204) p.failed++; // 404 = no data (e.g. outside the core area)
        }
      } catch { if (!signal?.aborted) p.failed++; }
      p.done++;
      if (p.done % 8 === 0 || p.done === p.total) onProgress({ ...p });
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  if (signal?.aborted) throw new DOMException('Abgebrochen', 'AbortError');

  const id = Date.now().toString(36);
  await cache.put(META(id), new Response(JSON.stringify(plan.urls), { headers: { 'content-type': 'application/json' } }));
  if (plan.ofmVersion) {
    const prev = await cache.match(OFM_META).then((r) => r?.json() as Promise<string[]> | undefined).catch(() => undefined) ?? [];
    const versions = [plan.ofmVersion, ...prev.filter((v) => v !== plan.ofmVersion)];
    await cache.put(OFM_META, new Response(JSON.stringify(versions), { headers: { 'content-type': 'application/json' } }));
  }
  const area: OfflineArea = { id, name, bbox: b, date: new Date().toISOString(), count: p.done - p.failed, bytes: p.bytes, failed: p.failed };
  storeAreas([area, ...listAreas()]);
  return area;
}

/** Delete an area – files that also belong to another area are kept. */
export async function deleteArea(id: string) {
  const cache = await caches.open(CACHE);
  const rest = listAreas().filter((a) => a.id !== id);
  const urlsOf = async (aid: string) => ((await (await cache.match(META(aid)))?.json().catch(() => [])) ?? []) as string[];
  const keep = new Set((await Promise.all(rest.map((a) => urlsOf(a.id)))).flat());
  const mine = await urlsOf(id);
  await Promise.all(mine.filter((u) => !keep.has(u)).map((u) => cache.delete(u)));
  await cache.delete(META(id));
  storeAreas(rest);
}

export async function storageEstimate(): Promise<{ usage: number; quota: number } | null> {
  const e = await navigator.storage?.estimate?.().catch(() => null);
  return e && e.quota ? { usage: e.usage ?? 0, quota: e.quota } : null;
}
