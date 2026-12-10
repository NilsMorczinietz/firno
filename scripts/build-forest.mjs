#!/usr/bin/env node
// Forest density tiles from the Meta/WRI global canopy height map v2 (10 m, CC BY 4.0) → public/data/forest/{z}/{x}/{y}.png
//
// The canopy height GeoTIFFs are in Web Mercator, 32768 px per quadkey-7 tile (9.55 m per px = zoom 13 at 512 px), so their
// pixels line up exactly with the z13 slope grid. Per output pixel (z11 tile, 1024 px = 2 × 2 canopy pixels ≈ 13 m) the
// canopy cover in a 4 × 4 canopy-pixel window (≈ 26 m) gives one of four classes:
//   3 dense forest     ≥ 50 % of the window with trees ≥ 5 m (crown cover threshold of the Swiss protection forest
//                      guideline NaiS, Frehner et al. 2005) – holds the snowpack; the only class that counts as forest
//                      for the avalanche check (release reduced, small avalanches braked)
//   2 open forest      ≥ 25 % trees ≥ 5 m – gaps, clearings, larch/sparse stands: no protection, treated as open terrain
//   1 low woody plants ≥ 50 % ≥ 2 m (dwarf pine "Latschen", green alder, young growth) – buried in winter, no protection
//   0 open
// Output: palette PNG (2 bit, exact colours, no colour management chunks), z11 for the worker, z10/z9 overviews (majority)
// for the map layer, plus index.json (list of z11 tiles; the worker falls back to OpenStreetMap forest elsewhere).
//
// Usage: npm run data:forest [-- --only=x,y]   (downloads ~4.5 GB once into node_modules/.cache/firno-chm, ~30 min)

import { mkdirSync, existsSync, writeFileSync, readFileSync, renameSync, createWriteStream, statSync } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { deflateSync, crc32 } from 'node:zlib';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fromFile } from 'geotiff';
import { pointInGeometry } from '../src/lib/geo.ts';
import { COVER_PALETTE as PALETTE, COVER_Z, COVER_SIZE } from '../src/lib/forest.ts';

const CHM_URL = 'https://dataforgood-fb-data.s3.amazonaws.com/forests/v2/global/dinov3_global_chm_v2_ml3_10m_mean/chm/{q}.tif';
const CACHE = new URL('../node_modules/.cache/firno-chm/', import.meta.url);
const OUT = new URL('../public/data/forest/', import.meta.url);
const ZQ = 7, NQ = 32768; // canopy file zoom and size
const Z = COVER_Z, S = COVER_SIZE, F = NQ / 2 ** (Z - ZQ) / S; // output tile zoom, size, canopy px per output px (2)
const WIN = 4, TREE = 5, LOW = 2, DENSE = 0.5, OPEN = 0.25, LOWSHARE = 0.5;

const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7).split(',').map(Number);
const lonOf = (gx, n) => (gx / n) * 360 - 180;
const latOf = (gy, n) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * gy) / n))) * 180) / Math.PI;
const quadkey = (x, y, z) => { let q = ''; for (let i = z; i > 0; i--) { const m = 1 << (i - 1); q += ((x & m ? 1 : 0) + (y & m ? 2 : 0)).toString(); } return q; };

// ---------- regions → tiles ----------
const regions = JSON.parse(readFileSync(new URL('../public/data/avalanche-regions.geojson', import.meta.url), 'utf8')).features.map((f) => {
  const c = JSON.stringify(f.geometry.coordinates).match(/-?\d+\.?\d*/g).map(Number);
  const xs = c.filter((_, i) => i % 2 === 0), ys = c.filter((_, i) => i % 2 === 1);
  return { id: f.properties.id, geom: f.geometry, bbox: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
});
const regionAt = (lon, lat) => regions.find((r) => lon >= r.bbox[0] && lon <= r.bbox[2] && lat >= r.bbox[1] && lat <= r.bbox[3] && pointInGeometry(lon, lat, r.geom)) ?? null;
const inRegion = (lon, lat) => regions.some((r) => lon >= r.bbox[0] && lon <= r.bbox[2] && lat >= r.bbox[1] && lat <= r.bbox[3] && pointInGeometry(lon, lat, r.geom));
/** z11 tiles within ≈ 5 km of a warning region (runout windows reach 4 km beyond the tile). */
function targetTiles() {
  const n = 2 ** Z, B = 0.06, out = [];
  const W = Math.min(...regions.map((r) => r.bbox[0])) - B, E = Math.max(...regions.map((r) => r.bbox[2])) + B;
  const Sb = Math.min(...regions.map((r) => r.bbox[1])) - B, N = Math.max(...regions.map((r) => r.bbox[3])) + B;
  for (let x = Math.floor(((W + 180) / 360) * n); x <= Math.floor(((E + 180) / 360) * n); x++) {
    for (let y = 0; y < n; y++) {
      const no = latOf(y, n), so = latOf(y + 1, n);
      if (so > N || no < Sb) continue;
      const w = lonOf(x, n), e = lonOf(x + 1, n);
      let hit = false;
      for (let i = 0; i <= 8 && !hit; i++) for (let j = 0; j <= 8 && !hit; j++) hit = inRegion(w - B + ((e - w + 2 * B) * i) / 8, so - B + ((no - so + 2 * B) * j) / 8);
      if (hit) out.push([x, y]);
    }
  }
  return out;
}

// ---------- canopy files ----------
mkdirSync(CACHE, { recursive: true });
const files = new Map();
async function download(q) {
  const dest = new URL(`${q}.tif`, CACHE);
  if (existsSync(dest)) return dest;
  const part = new URL(`${q}.tif.part`, CACHE);
  for (let t = 1; ; t++) {
    try {
      const r = await fetch(CHM_URL.replace('{q}', q));
      if (r.status === 404 || r.status === 403) return null; // ocean / outside the data set
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      await pipeline(Readable.fromWeb(r.body), createWriteStream(part));
      renameSync(part, dest);
      console.log(`  downloaded ${q}.tif (${Math.round(statSync(dest).size / 1e6)} MB)`);
      return dest;
    } catch (e) {
      if (t >= 6) throw e;
      console.log(`  ${q}: ${e.message} – retry`);
      await new Promise((res) => setTimeout(res, 5000 * t));
    }
  }
}
function canopyFile(qx, qy) {
  const key = `${qx}/${qy}`;
  if (!files.has(key)) files.set(key, (async () => {
    const path = await download(quadkey(qx, qy, ZQ));
    return path ? (await fromFile(path.pathname)).getImage(0) : null;
  })());
  return files.get(key);
}
/** Canopy heights (m, 0 for no data) of the global canopy-pixel window [gx0, gx0 + w) × [gy0, gy0 + h). */
async function canopy(gx0, gy0, w, h) {
  const out = new Uint8Array(w * h);
  const qx0 = Math.floor(gx0 / NQ), qx1 = Math.floor((gx0 + w - 1) / NQ), qy0 = Math.floor(gy0 / NQ), qy1 = Math.floor((gy0 + h - 1) / NQ);
  for (let qy = qy0; qy <= qy1; qy++) for (let qx = qx0; qx <= qx1; qx++) {
    const im = await canopyFile(qx, qy);
    if (!im) continue;
    const x0 = Math.max(gx0, qx * NQ), x1 = Math.min(gx0 + w, (qx + 1) * NQ), y0 = Math.max(gy0, qy * NQ), y1 = Math.min(gy0 + h, (qy + 1) * NQ);
    const [d] = await im.readRasters({ window: [x0 - qx * NQ, y0 - qy * NQ, x1 - qx * NQ, y1 - qy * NQ] });
    const ww = x1 - x0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const v = d[(y - y0) * ww + x - x0];
      out[(y - gy0) * w + x - gx0] = v === 255 ? 0 : v;
    }
  }
  return out;
}

// ---------- elevation caps ----------
// The canopy model sometimes sees "trees" on glaciers, debris and shaded cliffs (up to 10–15 % of the 3100–3400 m bands
// in the Ötztal and Ortler areas). False dense forest there would hide avalanche terrain, so the classes are capped by
// the regional treeline (src/lib/treeline.json, itself derived from these tiles with a band method that ignores such
// noise): dense forest at most 250 m above it (higher → open forest, no protection), trees at most 450 m above it,
// low woody plants at most 700 m above it.
const TREELINE = JSON.parse(readFileSync(new URL('../src/lib/treeline.json', import.meta.url), 'utf8'));
const CAP_DENSE = 250, CAP_TREES = 450, CAP_LOW = 700, TL_DEFAULT = 2100;
const DEM_URL = 'https://tiles.mapterhorn.com/{z}/{x}/{y}.webp';
const DEM_CACHE = new URL('../node_modules/.cache/firno-dem/', import.meta.url); // shared with build-treeline/contours
mkdirSync(DEM_CACHE, { recursive: true });
const run = promisify(execFile);
/** z11 elevation tile (512², m) or null. */
async function demTile(x, y) {
  const file = new URL(`${Z}-${x}-${y}.webp`, DEM_CACHE);
  if (!existsSync(file)) {
    for (let t = 1; ; t++) {
      const r = await fetch(DEM_URL.replace('{z}', Z).replace('{x}', x).replace('{y}', y)).catch((e) => ({ ok: false, status: e.message }));
      if (r.ok) { writeFileSync(file, Buffer.from(await r.arrayBuffer())); break; }
      if (r.status === 404 || t >= 6) return null;
      await new Promise((res) => setTimeout(res, 3000 * t));
    }
  }
  const { stdout } = await run('magick', [`webp:${file.pathname}`, '-depth', '8', 'rgba:-'], { encoding: 'buffer', maxBuffer: 64 << 20 });
  const h = new Float32Array(512 * 512);
  for (let i = 0; i < h.length; i++) h[i] = stdout[i * 4] * 256 + stdout[i * 4 + 1] + stdout[i * 4 + 2] / 256 - 32768;
  return h;
}
let capped = 0;
/** Applies the elevation caps to the classes of the z11 tile x/y in place. */
async function capByTreeline(cls, x, y) {
  const h = await demTile(x, y);
  if (!h) return;
  const n = 2 ** Z, B = 16, nb = 512 / B; // treeline per 16 × 16 elevation pixels (≈ 400 m)
  const tl = new Float32Array(nb * nb);
  let fallback = Infinity;
  for (let by = 0; by < nb; by++) for (let bx = 0; bx < nb; bx++) {
    const r = regionAt(lonOf(x + ((bx + 0.5) * B) / 512, n), latOf(y + ((by + 0.5) * B) / 512, n));
    const v = r && TREELINE[r.id];
    tl[by * nb + bx] = v || NaN;
    if (v) fallback = Math.min(fallback, v);
  }
  if (!Number.isFinite(fallback)) fallback = TL_DEFAULT;
  const k = S / 512; // class pixels per elevation pixel (2)
  for (let py = 0; py < S; py++) for (let px = 0; px < S; px++) {
    const i = py * S + px, c = cls[i];
    if (!c) continue;
    const hx = (px / k) | 0, hy = (py / k) | 0, t = tl[((hy / B) | 0) * nb + ((hx / B) | 0)] || fallback, above = h[hy * 512 + hx] - t;
    const nc = above > CAP_LOW ? 0 : above > CAP_TREES ? (c === 1 ? 1 : 0) : above > CAP_DENSE && c === 3 ? 2 : c;
    if (nc !== c) { cls[i] = nc; capped++; }
  }
}

// ---------- classification ----------
/** Class per output pixel of the z11 tile x/y. */
async function classify(x, y) {
  const r = (WIN - F) / 2; // border in canopy pixels (1)
  const N = S * F, W = N + 2 * r;
  const h = await canopy(x * N - r, y * N - r, W, W);
  // integral images of "tree" and "low woody" pixels
  const tree = new Int32Array((W + 1) * (W + 1)), low = new Int32Array((W + 1) * (W + 1));
  for (let j = 0; j < W; j++) {
    let st = 0, sl = 0;
    for (let i = 0; i < W; i++) {
      const v = h[j * W + i];
      st += v >= TREE ? 1 : 0; sl += v >= LOW ? 1 : 0;
      tree[(j + 1) * (W + 1) + i + 1] = tree[j * (W + 1) + i + 1] + st;
      low[(j + 1) * (W + 1) + i + 1] = low[j * (W + 1) + i + 1] + sl;
    }
  }
  const sum = (a, i0, j0) => a[(j0 + WIN) * (W + 1) + i0 + WIN] - a[j0 * (W + 1) + i0 + WIN] - a[(j0 + WIN) * (W + 1) + i0] + a[j0 * (W + 1) + i0];
  const cls = new Uint8Array(S * S), A = WIN * WIN;
  for (let py = 0; py < S; py++) for (let px = 0; px < S; px++) {
    const i0 = px * F, j0 = py * F; // window starts r pixels before the output pixel (border offset already in h)
    const t = sum(tree, i0, j0) / A;
    const c = t >= DENSE ? 3 : t >= OPEN ? 2 : sum(low, i0, j0) / A >= LOWSHARE ? 1 : 0;
    cls[py * S + px] = c;
  }
  await capByTreeline(cls, x, y);
  return cls;
}
/** Majority of 2 × 2 children (ties → denser class), for the overview zooms. */
function downsample(tiles, size) {
  const out = new Uint8Array(size * size);
  for (let qy = 0; qy < 2; qy++) for (let qx = 0; qx < 2; qx++) {
    const t = tiles[qy * 2 + qx];
    if (!t) continue;
    const half = size / 2;
    for (let y = 0; y < half; y++) for (let x = 0; x < half; x++) {
      const cnt = [0, 0, 0, 0];
      for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) cnt[t[(2 * y + j) * size + 2 * x + i]]++;
      let best = 0;
      for (let c = 1; c < 4; c++) if (cnt[c] >= cnt[best]) best = c;
      out[(qy * half + y) * size + qx * half + x] = best;
    }
  }
  return out;
}

// ---------- palette PNG (2 bit) ----------
function png(cls, size) {
  const stride = Math.ceil(size / 4) + 1, raw = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y++) {
    raw[y * stride] = 0;
    for (let x = 0; x < size; x++) raw[y * stride + 1 + (x >> 2)] |= cls[y * size + x] << (6 - 2 * (x & 3));
  }
  const chunk = (type, data) => {
    const b = Buffer.alloc(12 + data.length);
    b.writeUInt32BE(data.length, 0); b.write(type, 4, 'ascii'); data.copy(b, 8);
    b.writeUInt32BE(crc32(b.subarray(4, 8 + data.length)), 8 + data.length);
    return b;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 2; ihdr[9] = 3; // 2 bit, palette
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr),
    chunk('PLTE', Buffer.from(PALETTE.flatMap((c) => c.slice(0, 3)))), chunk('tRNS', Buffer.from(PALETTE.map((c) => c[3]))),
    chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}
function write(z, x, y, cls, size) {
  const dir = new URL(`${z}/${x}/`, OUT);
  mkdirSync(dir, { recursive: true });
  writeFileSync(new URL(`${y}.png`, dir), png(cls, size));
}

// ---------- main ----------
const tiles = only ? [only] : targetTiles();
console.log(`${tiles.length} z${Z} tiles`);
const t0 = Date.now();
const done = new Map();
let bytes = 0, k = 0;
for (const [x, y] of tiles) {
  const cls = await classify(x, y);
  k++;
  // every tile is written, also all-open ones (glaciers): a missing file would be answered with index.html (SPA rewrite)
  write(Z, x, y, cls, S); done.set(`${x}/${y}`, cls); bytes += statSync(new URL(`${Z}/${x}/${y}.png`, OUT)).size;
  if (k % 25 === 0 || k === tiles.length) console.log(`  ${k}/${tiles.length} · ${Math.round(bytes / 1e6)} MB · ${(capped / 1e6).toFixed(2)} M px capped · ${Math.round((Date.now() - t0) / 1000)} s`);
}
if (!only) {
  // overviews for the map layer
  let level = done;
  for (let z = Z - 1; z >= 9; z--) {
    const parents = new Map();
    for (const key of level.keys()) { const [x, y] = key.split('/').map(Number); parents.set(`${x >> 1}/${y >> 1}`, true); }
    const next = new Map();
    for (const key of parents.keys()) {
      const [x, y] = key.split('/').map(Number);
      const cls = downsample([0, 1, 2, 3].map((q) => level.get(`${2 * x + (q & 1)}/${2 * y + (q >> 1)}`)), S);
      write(z, x, y, cls, S); next.set(key, cls);
    }
    console.log(`  z${z}: ${next.size} tiles`);
    level = next;
  }
  writeFileSync(new URL('index.json', OUT), JSON.stringify({
    source: 'Meta & World Resources Institute, Global Canopy Height Map v2 (CC BY 4.0), processed by firno',
    zoom: Z, size: S, classes: ['open', 'low woody plants', 'open forest', 'dense forest'], palette: PALETTE,
    tiles: [...done.keys()].sort(),
  }));
  console.log(`Wrote ${done.size} tiles → public/data/forest (${Math.round((Date.now() - t0) / 60000)} min)`);
}
