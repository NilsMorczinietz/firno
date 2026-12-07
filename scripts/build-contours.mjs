// Generates public/data/contours/{z}/{x}/{y}.pbf: precomputed contour lines (vector tiles) for the core area.
//
// Why: without these tiles the app computes contour lines on the device from the elevation model (maplibre-contour).
// For that it loads ~6 elevation tiles (~800 KB) per screen plus neighbors and computes in a worker – slow on weak
// phones and on mobile data. The finished lines are a fraction of that size and need no compute time.
// Quality: same computation as in the app (maplibre-contour), but from finer elevation data than there
// (z10–12 from the elevation model at the same zoom level instead of one level coarser); then only invisibly simplified.
// From zoom 14 and outside the area the app still computes them (src/map/controller.ts).
//
// Usage: npm run data:contours   (elevation data: Mapterhorn, © Mapterhorn contributors; one-time ~150 MB download,
// cached in node_modules/.cache/firno-dem). With LIMIT=<n> only n tiles per zoom level (for testing).

import { mkdirSync, existsSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import mlcontour from 'maplibre-contour';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import vtpbf from 'vt-pbf';

const BOUNDS = [9.6, 47.15, 13.2, 47.95]; // same as the hiking trails (src/map/style.ts: CORE_BOUNDS)
const DEM_URL = 'https://tiles.mapterhorn.com/{z}/{x}/{y}.webp';
const CACHE = new URL('../node_modules/.cache/firno-dem/', import.meta.url);
const OUT = new URL('../public/data/contours/', import.meta.url);
// Intervals [line, index line] per zoom level – same as in the app (controller.ts, thresholds)
const LEVELS = { 10: [200, 1000], 11: [100, 500], 12: [50, 250], 13: [20, 100] };
// Elevation model zoom = tile zoom − overzoom. 0 = full resolution (app: 1). z13 uses the z12 model (like the app).
const OVERZOOM = { 10: 0, 11: 0, 12: 0, 13: 1 };
const LIMIT = Number(process.env.LIMIT || 0);
const TOL = 2; // Simplification in tile units (4096 per tile ≈ 8 per pixel) → invisible

mkdirSync(CACHE, { recursive: true });

const lon2x = (lon, z) => Math.floor(((lon + 180) / 360) * 2 ** z);
const lat2y = (lat, z) => { const r = (lat * Math.PI) / 180; return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z); };
const tilesFor = (z) => {
  const out = [];
  for (let x = lon2x(BOUNDS[0], z); x <= lon2x(BOUNDS[2], z); x++) for (let y = lat2y(BOUNDS[3], z); y <= lat2y(BOUNDS[1], z); y++) out.push([x, y]);
  return out;
};

// ---- Load elevation tiles (with cache) and decode ----
let downloaded = 0, dlBytes = 0;
async function demWebp(z, x, y) {
  const webp = new URL(`${z}-${x}-${y}.webp`, CACHE);
  if (!existsSync(webp)) {
    for (let i = 0; ; i++) {
      const r = await fetch(DEM_URL.replace('{z}', z).replace('{x}', x).replace('{y}', y), { headers: { 'User-Agent': 'firno-build/1.0 (contour tiles)' } }).catch((e) => ({ ok: false, status: e.message }));
      if (r.ok) { const b = Buffer.from(await r.arrayBuffer()); writeFileSync(webp, b); downloaded++; dlBytes += b.length; break; }
      if (i >= 4) throw new Error(`Elevation tile ${z}/${x}/${y}: ${r.status}`);
      await new Promise((res) => setTimeout(res, 2000 * (i + 1)));
    }
  }
  return webp;
}
/** Decodes (ImageMagick) – not cached on disk (1 MB per tile); the manager keeps them in memory. */
async function demRGBA(z, x, y) {
  const webp = await demWebp(z, x, y);
  return execFileSync('magick', [`webp:${webp.pathname}`, '-depth', '8', 'rgba:-'], { maxBuffer: 64 << 20 });
}

/** Prefetch all required elevation tiles (in parallel, politely limited). */
async function prefetch(list) {
  const todo = [...new Set(list.map((t) => t.join('/')))].map((s) => s.split('/').map(Number));
  let i = 0;
  const worker = async () => { while (i < todo.length) { const [z, x, y] = todo[i++]; await demWebp(z, x, y); } };
  await Promise.all(Array.from({ length: 6 }, worker));
  return todo.length;
}

const manager = new mlcontour.LocalDemManager({
  demUrlPattern: '{z}/{x}/{y}', cacheSize: 160, encoding: 'terrarium', maxzoom: 14, timeoutMs: 120000,
  getTile: async (url) => {
    const [z, x, y] = url.split('/').map(Number);
    return { data: new Blob([await demRGBA(z, x, y)]) };
  },
  decodeImage: async (blob) => {
    const buf = new Uint8ClampedArray(await blob.arrayBuffer());
    const size = Math.round(Math.sqrt(buf.length / 4));
    return mlcontour.decodeParsedImage(size, size, 'terrarium', buf);
  },
});

// ---- Simplify lines (Douglas-Peucker) and re-encode ----
function simplify(pts, tol) {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = pts[a], [bx, by] = pts[b];
    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
    let max = 0, idx = -1;
    for (let i = a + 1; i < b; i++) {
      let t = len2 ? ((pts[i][0] - ax) * dx + (pts[i][1] - ay) * dy) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      const px = ax + t * dx - pts[i][0], py = ay + t * dy - pts[i][1];
      const d = px * px + py * py;
      if (d > max) { max = d; idx = i; }
    }
    if (idx >= 0 && max > tol * tol) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

function recode(buf) {
  if (!buf.byteLength) return null;
  const vt = new VectorTile(new PbfReader(new Uint8Array(buf)));
  const layer = vt.layers.contours;
  if (!layer || !layer.length) return null;
  const features = [];
  for (let i = 0; i < layer.length; i++) {
    const f = layer.feature(i);
    const geometry = f.loadGeometry().map((ring) => simplify(ring.map((p) => [p.x, p.y]), TOL)).filter((r) => r.length >= 2);
    if (geometry.length) features.push({ type: 2, geometry, tags: f.properties });
  }
  if (!features.length) return null;
  return Buffer.from(vtpbf.fromGeojsonVt({ contours: { features } }, { version: 2, extent: 4096 }));
}

// ---- Generate ----
if (!LIMIT) rmSync(OUT, { recursive: true, force: true });
let files = 0, bytes = 0, rawBytes = 0, empty = 0, biggest = 0;
const t0 = Date.now();
for (const z of [10, 11, 12, 13]) {
  let tiles = tilesFor(z);
  if (LIMIT) { // Sample: tiles from the center of the Allgäu (Oberstdorf)
    const cx = lon2x(10.28, z), cy = lat2y(47.40, z);
    tiles = tiles.sort((a, b) => Math.hypot(a[0] - cx, a[1] - cy) - Math.hypot(b[0] - cx, b[1] - cy)).slice(0, LIMIT);
  }
  // Required elevation tiles: under each tile plus neighbors
  const dz = z - OVERZOOM[z], need = [];
  for (const [x, y] of tiles) for (let ix = -1; ix <= 1; ix++) for (let iy = -1; iy <= 1; iy++) need.push([dz, (x + ix) >> (z - dz), (y + iy) >> (z - dz)]);
  const n = await prefetch(need);
  console.log(`z${z}: ${tiles.length} tiles, ${n} elevation tiles (z${dz}) – newly downloaded so far ${downloaded} (${Math.round(dlBytes / 1048576)} MB)`);
  const [minor, major] = LEVELS[z];
  for (const [x, y] of tiles) {
    const ct = await manager.fetchContourTile(z, x, y, { levels: [minor, major], overzoom: OVERZOOM[z], elevationKey: 'ele', levelKey: 'level', contourLayer: 'contours', extent: 4096, buffer: 1 }, new AbortController());
    rawBytes += ct.arrayBuffer.byteLength;
    const out = recode(ct.arrayBuffer);
    mkdirSync(new URL(`${z}/${x}/`, OUT), { recursive: true });
    // Write empty tiles (e.g. flat land) anyway – otherwise hosting (SPA rewrite) serves index.html
    writeFileSync(new URL(`${z}/${x}/${y}.pbf`, OUT), out ?? new Uint8Array(0));
    if (!out) empty++;
    files++; bytes += out?.length ?? 0; biggest = Math.max(biggest, out?.length ?? 0);
  }
}
writeFileSync(new URL('meta.json', OUT), JSON.stringify({ generated: new Date().toISOString(), minzoom: 10, maxzoom: 13, bounds: BOUNDS, levels: LEVELS, overzoom: OVERZOOM }));
console.log(`Done in ${Math.round((Date.now() - t0) / 1000)} s: ${files} tiles (${empty} empty), ${Math.round(bytes / 1048576)} MB (before simplification ${Math.round(rawBytes / 1048576)} MB), largest ${Math.round(biggest / 1024)} KB`);
