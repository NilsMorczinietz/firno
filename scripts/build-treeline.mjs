// Local treeline per avalanche warning region (EAWS micro-region), derived from data instead of one value per country.
// Bulletins often give "treeline" as an elevation bound; how high that is differs a lot between the Bavarian Prealps
// (~1500–1600 m) and the inner Alps (~2200–2300 m).
//
// Method: for every region, put the forest of the canopy height map (public/data/forest, classes "open forest" and
// "dense forest" = ≥ 25 % trees ≥ 5 m; build it first with `npm run data:forest`) on the Mapterhorn elevation model
// (z11, ≈ 25 m) and count forest and land cells per 50 m elevation band. Where the canopy tiles are missing, OpenStreetMap
// forest (OpenMapTiles landcover class "wood", z13) is used instead. The treeline is the first band above the band with
// the most forest where forest covers < 20 % of the land (see below). Regions with too little forest fall back to the
// neighbouring regions' median.
// → src/lib/treeline.json { regionId: metres } (+ debug stats in node_modules/.cache/firno-treeline/stats.json)
//
// Usage: npm run data:treeline   (downloads ~1–2 GB of tiles once; cached in node_modules/.cache)

import { mkdirSync, existsSync, writeFileSync, readFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { forestMask, COVER_SPARSE, COVER_SIZE, COVER_Z } from '../src/lib/forest.ts';
import { inflateSync } from 'node:zlib';
import { pointInGeometry } from '../src/lib/geo.ts';

const run = promisify(execFile);
const DEM_URL = 'https://tiles.mapterhorn.com/{z}/{x}/{y}.webp';
const DEM_CACHE = new URL('../node_modules/.cache/firno-dem/', import.meta.url); // shared with build-contours.mjs
const VT_CACHE = new URL('../node_modules/.cache/firno-treeline/', import.meta.url);
const OUT = new URL('../src/lib/treeline.json', import.meta.url);
const ZD = 11, ZV = 13, S = 128; // DEM zoom, vector zoom, pixels per vector tile
const BIN = 10, NB = 500; // 10 m bins up to 5000 m
const UA = { 'User-Agent': 'firno-build/1.0 (treeline script)' };

mkdirSync(DEM_CACHE, { recursive: true });
mkdirSync(VT_CACHE, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url, tries = 8) {
  for (let i = 0; ; i++) {
    const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(60_000) }).catch((e) => ({ ok: false, status: e.message }));
    if (r.ok) return Buffer.from(await r.arrayBuffer());
    if (r.status === 404 || r.status === 204) return null;
    if (i >= tries) throw new Error(`${url} → ${r.status}`);
    await sleep(2000 * 1.7 ** i);
  }
}

// ---------- regions ----------
const regions = JSON.parse(readFileSync(new URL('../public/data/avalanche-regions.geojson', import.meta.url), 'utf8')).features.map((f) => {
  let w = 180, s = 90, e = -180, n = -90;
  const walk = (c) => { if (typeof c[0] === 'number') { w = Math.min(w, c[0]); e = Math.max(e, c[0]); s = Math.min(s, c[1]); n = Math.max(n, c[1]); } else c.forEach(walk); };
  walk(f.geometry.coordinates);
  return { id: f.properties.id, geom: f.geometry, bbox: [w, s, e, n], forest: new Float64Array(NB), land: new Float64Array(NB) };
});
const regionAt = (lon, lat) => regions.find((r) => lon >= r.bbox[0] && lon <= r.bbox[2] && lat >= r.bbox[1] && lat <= r.bbox[3] && pointInGeometry(lon, lat, r.geom)) ?? null;

const lonOf = (gx, n) => (gx / n) * 360 - 180;
const latOf = (gy, n) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * gy) / n))) * 180) / Math.PI;
const tileX = (lon, z) => Math.floor(((lon + 180) / 360) * 2 ** z);
const tileY = (lat, z) => { const s = Math.sin((lat * Math.PI) / 180); return Math.floor((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 2 ** z); };

// ---------- data ----------
async function demTile(x, y) {
  const file = new URL(`${ZD}-${x}-${y}.webp`, DEM_CACHE);
  if (!existsSync(file)) {
    const b = await get(DEM_URL.replace('{z}', ZD).replace('{x}', x).replace('{y}', y));
    if (!b) return null;
    writeFileSync(file, b);
  }
  const { stdout } = await run('magick', [`webp:${file.pathname}`, '-depth', '8', 'rgba:-'], { encoding: 'buffer', maxBuffer: 64 << 20 });
  const h = new Float32Array(512 * 512);
  for (let i = 0; i < h.length; i++) h[i] = stdout[i * 4] * 256 + stdout[i * 4 + 1] + stdout[i * 4 + 2] / 256 - 32768;
  return h;
}

/** Class tile of the canopy height map (written by build-forest.mjs: 2-bit palette PNG, filter 0) or null. */
const COVER_DIR = new URL('../public/data/forest/', import.meta.url);
function coverTile(x, y) {
  const file = new URL(`${COVER_Z}/${x}/${y}.png`, COVER_DIR);
  if (!existsSync(file)) return null;
  const b = readFileSync(file), idat = [];
  for (let o = 8; o < b.length;) {
    const len = b.readUInt32BE(o), type = b.toString('ascii', o + 4, o + 8);
    if (type === 'IDAT') idat.push(b.subarray(o + 8, o + 8 + len));
    o += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat)), S = COVER_SIZE, stride = S / 4 + 1, out = new Uint8Array(S * S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) out[y * S + x] = (raw[y * stride + 1 + (x >> 2)] >> (6 - 2 * (x & 3))) & 3;
  return out;
}

let ofmTpl = null;
async function landcover(x, y) {
  const file = new URL(`${ZV}-${x}-${y}.pbf`, VT_CACHE);
  let buf;
  if (existsSync(file)) buf = readFileSync(file);
  else {
    ofmTpl ??= JSON.parse((await get('https://tiles.openfreemap.org/planet')).toString()).tiles[0];
    buf = (await get(ofmTpl.replace('{z}', ZV).replace('{x}', x).replace('{y}', y))) ?? Buffer.alloc(0);
    writeFileSync(file, buf);
  }
  if (!buf.length) return undefined;
  return new VectorTile(new PbfReader(new Uint8Array(buf))).layers.landcover;
}

// ---------- main loop: per z11 DEM tile, its 16 z13 children ----------
const W = Math.min(...regions.map((r) => r.bbox[0])), E = Math.max(...regions.map((r) => r.bbox[2]));
const Sb = Math.min(...regions.map((r) => r.bbox[1])), N = Math.max(...regions.map((r) => r.bbox[3]));
const parents = [];
for (let x = tileX(W, ZD); x <= tileX(E, ZD); x++) for (let y = tileY(N, ZD); y <= tileY(Sb, ZD); y++) {
  const n = 2 ** ZD, w = lonOf(x, n), e = lonOf(x + 1, n), no = latOf(y, n), so = latOf(y + 1, n);
  if (regions.some((r) => !(r.bbox[0] > e || r.bbox[2] < w || r.bbox[1] > no || r.bbox[3] < so))) parents.push([x, y]);
}
console.log(`${regions.length} regions, ${parents.length} DEM tiles (z${ZD}) to scan`);

const B = 16; // region lookup per 16×16 px block of a z13 tile (≈ 400 m)
let done = 0, cells = 0, chmTiles = 0;
const t0 = Date.now();
async function scan([px, py]) {
  // region per block first – skip everything outside the regions without downloading
  const k = 2 ** (ZV - ZD), nv = 2 ** ZV;
  const jobs = [];
  for (let dy = 0; dy < k; dy++) for (let dx = 0; dx < k; dx++) {
    const vx = px * k + dx, vy = py * k + dy;
    const blocks = new Array((S / B) ** 2);
    let any = false;
    for (let by = 0; by < S / B; by++) for (let bx = 0; bx < S / B; bx++) {
      const r = regionAt(lonOf(vx + ((bx + 0.5) * B) / S, nv), latOf(vy + ((by + 0.5) * B) / S, nv));
      blocks[by * (S / B) + bx] = r; if (r) any = true;
    }
    if (any) jobs.push({ vx, vy, dx, dy, blocks });
  }
  if (!jobs.length) return;
  const h = await demTile(px, py);
  if (!h) return;
  const cov = ZD === COVER_Z ? coverTile(px, py) : null;
  if (cov) {
    // canopy height map: 2 × 2 class pixels per elevation pixel → forest share 0–1
    for (const { dx, dy, blocks } of jobs) for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const r = blocks[((y / B) | 0) * (S / B) + ((x / B) | 0)];
      if (!r) continue;
      const hx = dx * S + x, hy = dy * S + y, ele = h[hy * 512 + hx];
      if (!(ele > 0)) continue;
      const bin = Math.min(NB - 1, Math.floor(ele / BIN));
      let f = 0;
      for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) f += cov[(2 * hy + j) * COVER_SIZE + 2 * hx + i] >= COVER_SPARSE ? 1 : 0;
      r.land[bin]++; r.forest[bin] += f / 4; cells++;
    }
    chmTiles++;
    return;
  }
  await Promise.all(jobs.map(async ({ vx, vy, dx, dy, blocks }) => {
    const mask = forestMask(await landcover(vx, vy), S, ZV, vx, vy, ZV, vx, vy);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const r = blocks[((y / B) | 0) * (S / B) + ((x / B) | 0)];
      if (!r) continue;
      const ele = h[(dy * S + y) * 512 + dx * S + x];
      if (!(ele > 0)) continue;
      const bin = Math.min(NB - 1, Math.floor(ele / BIN));
      r.land[bin]++;
      if (mask[y * S + x]) r.forest[bin]++;
      cells++;
    }
  }));
}
const queue = [...parents];
await Promise.all(Array.from({ length: 6 }, async () => {
  while (queue.length) {
    const p = queue.shift();
    await scan(p).catch((e) => console.log(`  tile ${p}: ${e.message}`));
    if (++done % 25 === 0) console.log(`  ${done}/${parents.length} DEM tiles, ${(cells / 1e6).toFixed(0)} M cells, ${Math.round((Date.now() - t0) / 1000)} s`);
  }
}));

console.log(`${chmTiles} tiles from the canopy height map, the rest from OpenStreetMap forest`);

// ---------- statistics ----------
const pct = (hist, p) => {
  const tot = hist.reduce((a, b) => a + b, 0);
  if (!tot) return null;
  let acc = 0;
  for (let i = 0; i < NB; i++) { acc += hist[i]; if (acc >= tot * p) return (i + 0.5) * BIN; }
  return null;
};
const stats = {};
for (const r of regions) {
  const forestCells = r.forest.reduce((a, b) => a + b, 0), land = r.land.reduce((a, b) => a + b, 0);
  // 50 m bands: forest share among all land cells
  const bands = [];
  for (let b = 0; b < NB; b += 5) {
    let f = 0, l = 0;
    for (let i = b; i < b + 5; i++) { f += r.forest[i]; l += r.land[i]; }
    if (l) bands.push([b * BIN, l, +(f / l).toFixed(3)]);
  }
  stats[r.id] = { forestCells, land, p90: pct(r.forest, 0.9), p95: pct(r.forest, 0.95), p98: pct(r.forest, 0.98), landP50: pct(r.land, 0.5), landMax: pct(r.land, 0.999), bands };
}
writeFileSync(new URL('stats.json', VT_CACHE), JSON.stringify(stats, null, 1));

// Treeline = lower edge of the first 50 m band above the band with the most forest where forest covers < 20 % of the
// land (bands with < 1000 cells ≈ 0.6 km² are skipped as noise). The percentile of forest elevations alone fails in
// low ranges whose summits barely reach the treeline. Regions whose terrain never gets above the forest get the
// median of related regions (same id prefix), but at least the top of their own band with ≥ 10 % forest.
const SHARE = 0.2, MIN_LAND = 1000;
const out = {}, how = {};
for (const r of regions) {
  const bands = stats[r.id].bands.filter((b) => b[1] >= MIN_LAND);
  if (!bands.length) continue;
  let top = 0;
  for (let i = 1; i < bands.length; i++) if (bands[i][2] > bands[top][2]) top = i;
  const cut = bands.slice(top).find((b) => b[2] < SHARE);
  if (cut && bands[top][2] >= 0.3) { out[r.id] = Math.min(2400, Math.max(1300, cut[0])); how[r.id] = 'bands'; }
}
for (const r of regions) {
  if (out[r.id]) continue;
  for (let cut = r.id.length; cut > 2 && !out[r.id]; cut--) {
    const pre = r.id.slice(0, cut), vals = Object.entries(out).filter(([k]) => k.startsWith(pre)).map(([, v]) => v).sort((a, b) => a - b);
    if (vals.length) { out[r.id] = vals[vals.length >> 1]; how[r.id] = `median ${pre}*`; }
  }
  // never below the region's own forest: upper edge of the highest band where forest still covers ≥ 10 % (a percentile
  // of forest elevations would react to the canopy model's scattered false positives on rock and ice)
  const own = stats[r.id].bands.filter((x) => x[1] >= MIN_LAND && x[2] >= 0.1).pop();
  if (out[r.id] && own && own[0] + 50 > out[r.id]) out[r.id] = Math.min(2400, own[0] + 50);
}
console.log('Fallbacks:', Object.entries(how).filter(([, v]) => v !== 'bands').map(([k, v]) => `${k} (${v})`).join(', '));
const sorted = Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
writeFileSync(OUT, JSON.stringify(sorted, null, 0).replace(/,"/g, ',\n"') + '\n');
console.log(`Wrote ${Object.keys(sorted).length} regions → src/lib/treeline.json`);
for (const id of ['DE-BY-42', 'DE-BY-60', 'DE-BY-11', 'AT-07-04-01', 'AT-07-21', 'CH-4231', 'CH-7111', 'IT-32-BZ-05-01']) console.log(' ', id, sorted[id], stats[id] && { p90: stats[id].p90, p95: stats[id].p95, p98: stats[id].p98 });
