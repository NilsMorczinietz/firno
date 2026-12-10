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
// Canopy pixels without data (value 255: rectangular gaps in the source) and patches filled with a constant 8–10 m (see
// maskFlatFill) are filled from OpenStreetMap
// forest (z13 vector tiles, same pixel grid) – otherwise they would show up as forest edges along straight lines.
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
import { COVER_PALETTE as PALETTE, COVER_Z, COVER_SIZE, forestMask } from '../src/lib/forest.ts';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';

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
/** Canopy heights (m) of the global canopy-pixel window [gx0, gx0 + w) × [gy0, gy0 + h). The canopy map has
 *  rectangular gaps without data (255, e.g. up to 10 % around the Inn valley at Brannenburg): there OpenStreetMap forest
 *  fills in (forest → OSM_TREE, else 0), as in the app outside the tiles – otherwise the gaps show as straight-edged holes. */
async function canopy(gx0, gy0, w, h) {
  const out = new Uint8Array(w * h).fill(NODATA);
  const qx0 = Math.floor(gx0 / NQ), qx1 = Math.floor((gx0 + w - 1) / NQ), qy0 = Math.floor(gy0 / NQ), qy1 = Math.floor((gy0 + h - 1) / NQ);
  for (let qy = qy0; qy <= qy1; qy++) for (let qx = qx0; qx <= qx1; qx++) {
    const im = await canopyFile(qx, qy);
    if (!im) continue;
    const x0 = Math.max(gx0, qx * NQ), x1 = Math.min(gx0 + w, (qx + 1) * NQ), y0 = Math.max(gy0, qy * NQ), y1 = Math.min(gy0 + h, (qy + 1) * NQ);
    const [d] = await im.readRasters({ window: [x0 - qx * NQ, y0 - qy * NQ, x1 - qx * NQ, y1 - qy * NQ] });
    const ww = x1 - x0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const v = d[(y - y0) * ww + x - x0];
      out[(y - gy0) * w + x - gx0] = v;
    }
  }
  maskFlatFill(out, w, h);
  let gaps = 0;
  for (let i = 0; i < out.length; i++) if (out[i] === NODATA) gaps++;
  if (gaps) {
    nodata += gaps;
    // canopy pixels are z13 pixels at 512 px per tile → OpenStreetMap forest of the z13 vector tiles, rasterised 1:1
    const vx0 = Math.floor(gx0 / 512), vx1 = Math.floor((gx0 + w - 1) / 512), vy0 = Math.floor(gy0 / 512), vy1 = Math.floor((gy0 + h - 1) / 512);
    for (let vy = vy0; vy <= vy1; vy++) for (let vx = vx0; vx <= vx1; vx++) {
      const x0 = Math.max(gx0, vx * 512), x1 = Math.min(gx0 + w, (vx + 1) * 512), y0 = Math.max(gy0, vy * 512), y1 = Math.min(gy0 + h, (vy + 1) * 512);
      let need = false;
      for (let y = y0; y < y1 && !need; y++) for (let x = x0; x < x1; x++) if (out[(y - gy0) * w + x - gx0] === NODATA) { need = true; break; }
      if (!need) continue;
      const mask = forestMask(await landcover(vx, vy), 512, 13, vx, vy, 13, vx, vy);
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        const i = (y - gy0) * w + x - gx0;
        if (out[i] === NODATA) out[i] = mask[(y - vy * 512) * 512 + x - vx * 512] ? OSM_TREE : 0;
      }
    }
  }
  return out;
}

/** The canopy map also has patches filled with a constant height of 8–10 m (e.g. ≈ 600 m squares near Eisenerz): real
 *  forest is never that uniform – of all 16 × 16-pixel blocks with a height range ≤ 1 m and trees, > 99 % have 8–10 m.
 *  Next to them: streaked strips (each column or row constant over 150 m, alternating 10 / 5 / 0 m).
 *  Such blocks, and 8–10 m or 0 m pixels up to two blocks around them (ragged rim and a zero seam around the patch),
 *  become NODATA → OpenStreetMap. */
function maskFlatFill(v, w, h) {
  const B = 16, nbx = Math.ceil(w / B), nby = Math.ceil(h / B), flat = new Uint8Array(nbx * nby);
  let any = false;
  for (let by = 0; by < nby; by++) for (let bx = 0; bx < nbx; bx++) {
    const x0 = bx * B, x1 = Math.min(w, x0 + B), y0 = by * B, y1 = Math.min(h, y0 + B);
    let mn = 255, mx = 0, cols = true, rows = true;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const c = v[y * w + x]; if (c < mn) mn = c; if (c > mx) mx = c; }
    if (mx === NODATA || mx < 3 || x1 - x0 < B || y1 - y0 < B) continue;
    // streaks: every column (or every row) constant over the block although the block varies – smeared mosaic seams
    for (let x = x0; x < x1 && cols; x++) { let a = 255, b = 0; for (let y = y0; y < y1; y++) { const c = v[y * w + x]; if (c < a) a = c; if (c > b) b = c; } cols = b - a <= 1; }
    for (let y = y0; y < y1 && rows; y++) { let a = 255, b = 0; for (let x = x0; x < x1; x++) { const c = v[y * w + x]; if (c < a) a = c; if (c > b) b = c; } rows = b - a <= 1; }
    if ((mn >= FLAT_MIN && mx <= FLAT_MAX && mx - mn <= 1) || (cols !== rows)) { flat[by * nbx + bx] = 1; any = true; }
  }
  if (!any) return;
  for (let by = 0; by < nby; by++) for (let bx = 0; bx < nbx; bx++) {
    let near = false;
    for (let j = -RIM; j <= RIM && !near; j++) for (let i = -RIM; i <= RIM; i++) if (flat[(Math.min(nby - 1, Math.max(0, by + j))) * nbx + Math.min(nbx - 1, Math.max(0, bx + i))]) { near = true; break; }
    if (!near) continue;
    const all = flat[by * nbx + bx];
    for (let y = by * B; y < Math.min(h, by * B + B); y++) for (let x = bx * B; x < Math.min(w, bx * B + B); x++) {
      const c = v[y * w + x];
      if (all || c === 0 || (c >= FLAT_MIN && c <= FLAT_MAX)) { v[y * w + x] = NODATA; flatPx++; }
    }
  }
}
const FLAT_MIN = 8, FLAT_MAX = 10, RIM = 2;
let flatPx = 0;

// OpenStreetMap landcover (z13 vector tiles, shared cache with build-treeline.mjs)
const NODATA = 255;
/** Marker "tree from OpenStreetMap" (counts as a tree ≥ 5 m; such pixels are capped at the treeline itself, see capByTreeline). */
const OSM_TREE = 254;
let nodata = 0, ofmTpl = null;
const VT_CACHE = new URL('../node_modules/.cache/firno-treeline/', import.meta.url);
mkdirSync(VT_CACHE, { recursive: true });
async function landcover(x, y) {
  const file = new URL(`13-${x}-${y}.pbf`, VT_CACHE);
  let buf = existsSync(file) ? readFileSync(file) : null;
  for (let t = 1; !buf; t++) {
    ofmTpl ??= (await (await fetch('https://tiles.openfreemap.org/planet')).json()).tiles[0];
    const r = await fetch(ofmTpl.replace('{z}', 13).replace('{x}', x).replace('{y}', y)).catch(() => null);
    if (r?.ok) { buf = Buffer.from(await r.arrayBuffer()); writeFileSync(file, buf); }
    else if (r?.status === 404) { buf = Buffer.alloc(0); writeFileSync(file, buf); }
    else if (t >= 6) throw new Error(`landcover 13/${x}/${y}: ${r?.status}`);
    else await new Promise((res) => setTimeout(res, 3000 * t));
  }
  return buf.length ? new VectorTile(new PbfReader(new Uint8Array(buf))).layers.landcover : undefined;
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
async function capByTreeline(cls, osm, x, y) {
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
    // OpenStreetMap forest polygons are coarse and often drawn far uphill: no forest from them above the treeline (keeps the
    // treeline estimate of build-treeline.mjs, which reads these tiles, a fixed point of the measured canopy)
    const nc = osm[i] && above > 0 ? 0 : above > CAP_LOW ? 0 : above > CAP_TREES ? (c === 1 ? 1 : 0) : above > CAP_DENSE && c === 3 ? 2 : c;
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
  const cls = new Uint8Array(S * S), osm = new Uint8Array(S * S), A = WIN * WIN;
  for (let py = 0; py < S; py++) for (let px = 0; px < S; px++) {
    const i0 = px * F, j0 = py * F; // window starts r pixels before the output pixel (border offset already in h)
    const t = sum(tree, i0, j0) / A;
    const c = t >= DENSE ? 3 : t >= OPEN ? 2 : sum(low, i0, j0) / A >= LOWSHARE ? 1 : 0;
    cls[py * S + px] = c;
    // own pixel (F × F canopy pixels in the middle of the window) filled from OpenStreetMap forest?
    for (let j = 0; j < F && c; j++) for (let i = 0; i < F; i++) if (h[(j0 + r + j) * W + i0 + r + i] === OSM_TREE) osm[py * S + px] = 1;
  }
  await capByTreeline(cls, osm, x, y);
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
  if (k % 25 === 0 || k === tiles.length) console.log(`  ${k}/${tiles.length} · ${Math.round(bytes / 1e6)} MB · ${(capped / 1e6).toFixed(2)} M px capped · ${(nodata / 1e6).toFixed(1)} M canopy px without data (OSM; ${(flatPx / 1e6).toFixed(1)} M of them constant fill/streaks) · ${Math.round((Date.now() - t0) / 1000)} s`);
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
