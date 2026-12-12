/// <reference lib="webworker" />
// Computes tiles from Mapterhorn elevation data in a background thread:
//  - mode 'slope': slope angle classes 30/35/40/45°
//  - mode 'risk':  avalanche check (reduction method with core zones from the avalanche bulletin)
//                  + hatched runout zones of critical slopes (src/lib/runout.ts)
//  - mode 'terrain': avalanche terrain independent of the bulletin – every open 30–60° slope as a potential release
//                  area and its runout (α 28° / 22°), like an ATES-style terrain map
//  - type 'runout-pts': runout assessment of individual points (route, tapped spot); with `terrain` the static terrain
//  - type 'forest-pts': are points inside forest (OpenStreetMap landcover via OpenFreeMap)?
// Forest (src/lib/forest.ts): too-steep slopes in forest are drawn paler, release areas in forest only feed the
// runout of large avalanches. Slopes ≥ 60° hardly hold a snowpack (constant sluffing) and are drawn as rock.

import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { judge, type RiskParams } from '../lib/risk';
import { computeRunout, alphaBeta } from '../lib/runout';
import { forestMask, decodeCover, cutCover, groundAt, COVER_DENSE, COVER_Z, COVER_SIZE, COVER_PALETTE, type LandcoverLayer } from '../lib/forest';
import { pointInGeometry } from '../lib/geo';
import { SLOPE_Z, slopeBias } from '../lib/slopeGrid';

// Elevation tiles come from the main thread (lib/demFetch.ts): one download per tile shared by all workers and MapLibre
let demSeq = 0;
const demWait = new Map<number, (b: ArrayBuffer | null) => void>();
const demBytes = (z: number, x: number, y: number) => new Promise<ArrayBuffer | null>((res) => {
  const id = ++demSeq;
  demWait.set(id, res);
  (self as unknown as Worker).postMessage({ type: 'dem-req', id, z, x, y });
});
const T = 512;

// Color classes as in common avalanche slope-angle maps
const CLASSES: [number, [number, number, number, number]][] = [
  [45, [176, 22, 141, 200]],
  [40, [232, 37, 31, 190]],
  [35, [242, 140, 0, 175]],
  [30, [240, 214, 0, 160]],
];
// Avalanche check: 2 = avoid, 1 = borderline
const RISK_COL: [number, number, number, number][] = [[0, 0, 0, 0], [245, 166, 35, 150], [214, 32, 60, 185]];
/** Too steep, but in forest (paler red) */
const FOREST_COL: [number, number, number, number] = [214, 32, 60, 80];
/** Rock (≥ 60°): hardly any snowpack, sluffs and falling ice; grey instead of a „meiden“ red */
const ROCK_COL: [number, number, number, number] = [96, 96, 108, 120];
const ROCK = 60;
// Runout zones: hatching (stripe, gap)
const RUN_COL: [number, number, number, number, number][] = [[0, 0, 0, 0, 0], [245, 166, 35, 150, 26], [214, 32, 60, 165, 38]];
// Avalanche terrain (bulletin-independent): release areas solid (paler in forest), runout hatched – one muted colour,
// so the daily avalanche check (red/orange) stays the eye-catcher on top
const TER: [number, number, number] = [52, 72, 150];
const TER_REL = [0, 38, 125]; // alpha by release class: 1 = in forest (very faint – forest is everywhere in the Prealps), 2 = open
const TER_RUN: [number, number][] = [[0, 0], [70, 0], [120, 24]]; // runout class → (stripe alpha, gap alpha)

interface RiskRegion { bbox: [number, number, number, number]; geom: GeoJSON.Geometry; params: RiskParams }
let regions: RiskRegion[] = [];

type Msg =
  | { type: 'config'; regions: RiskRegion[] }
  | { type: 'dem-res'; id: number; buf: ArrayBuffer | null }
  | { type: 'runout-pts'; id: number; pts: [number, number][]; params?: RiskParams; key?: string; terrain?: boolean; /** add the alpha-beta assessment (place info) */ ab?: boolean }
  | { type: 'forest-pts'; id: number; pts: [number, number][] }
  | { type: 'ground-pts'; id: number; pts: [number, number][] }
  | { type?: 'tile'; id: number; mode?: 'slope' | 'risk' | 'terrain' | 'cover'; z: number; x: number; y: number };

function regionAt(lon: number, lat: number): RiskRegion | null {
  for (const r of regions) {
    const b = r.bbox;
    if (lon < b[0] || lon > b[2] || lat < b[1] || lat > b[3]) continue;
    if (pointInGeometry(lon, lat, r.geom)) return r;
  }
  return null;
}

const lonOf = (gx: number, n: number) => (gx / n) * 360 - 180;
const latOf = (gy: number, n: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * gy) / n))) * 180) / Math.PI;
const mPerPx = (lat: number, z: number) => (40075016.686 * Math.cos((lat * Math.PI) / 180)) / (T * 2 ** z);

// ---------- Elevation model tiles (cached) ----------
// Stored as 0.1 m steps above −1000 m in a Uint16Array (half the memory of Float32; ±0.05 m is far below the model's
// accuracy), so more tiles fit – the z13 slope grid needs neighbour tiles for seamless edges.
const demCache = new Map<string, Promise<Uint16Array | null>>();
const DEM_CACHE = 48;
function demRaw(z: number, x: number, y: number): Promise<Uint16Array | null> {
  const n = 2 ** z;
  if (y < 0 || y >= n) return Promise.resolve(null);
  x = ((x % n) + n) % n;
  const key = `${z}/${x}/${y}`;
  let p = demCache.get(key);
  if (p) { demCache.delete(key); demCache.set(key, p); return p; }
  p = (async () => {
    const buf = await demBytes(z, x, y);
    if (!buf) return null;
    const bmp = await createImageBitmap(new Blob([buf], { type: 'image/webp' }));
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(bmp, 0, 0);
    const src = ctx.getImageData(0, 0, bmp.width, bmp.height).data;
    const h = new Uint16Array(bmp.width * bmp.height);
    for (let i = 0; i < h.length; i++) h[i] = Math.max(0, Math.min(65535, Math.round((src[i * 4] * 256 + src[i * 4 + 1] + src[i * 4 + 2] / 256 - 32768 + 1000) * 10)));
    return h;
  })().catch(() => null);
  demCache.set(key, p);
  if (demCache.size > DEM_CACHE) demCache.delete(demCache.keys().next().value!);
  return p;
}
const deci = (v: number) => v / 10 - 1000;
/** Elevation tile in metres. */
async function dem(z: number, x: number, y: number): Promise<Float32Array | null> {
  const r = await demRaw(z, x, y);
  if (!r) return null;
  const h = new Float32Array(r.length);
  for (let i = 0; i < r.length; i++) h[i] = deci(r[i]);
  return h;
}

/** Elevations (m) of the global pixel window [gx0, gx0 + w) × [gy0, gy0 + h) at zoom z, across tile borders. The outer
 *  `border` pixels may come from missing tiles (edge of the data) and are then replicated from the inside; if a tile of
 *  the inner part is missing, null. */
async function demWindow(z: number, gx0: number, gy0: number, w: number, h: number, border: number): Promise<Float32Array | null> {
  const tx0 = Math.floor(gx0 / T), tx1 = Math.floor((gx0 + w - 1) / T), ty0 = Math.floor(gy0 / T), ty1 = Math.floor((gy0 + h - 1) / T);
  const nx = tx1 - tx0 + 1;
  const tiles = await Promise.all(Array.from({ length: nx * (ty1 - ty0 + 1) }, (_, k) => demRaw(z, tx0 + (k % nx), ty0 + Math.floor(k / nx))));
  const ix0 = gx0 + border, ix1 = gx0 + w - 1 - border, iy0 = gy0 + border, iy1 = gy0 + h - 1 - border;
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let gx = gx0 + x, gy = gy0 + y;
      let t = tiles[(Math.floor(gy / T) - ty0) * nx + Math.floor(gx / T) - tx0];
      if (!t) {
        gx = Math.max(ix0, Math.min(ix1, gx)); gy = Math.max(iy0, Math.min(iy1, gy));
        t = tiles[(Math.floor(gy / T) - ty0) * nx + Math.floor(gx / T) - tx0];
        if (!t) return null;
      }
      out[y * w + x] = deci(t[(gy - Math.floor(gy / T) * T) * T + gx - Math.floor(gx / T) * T]);
    }
  }
  return out;
}

/** Horn gradient (dz/dx east, dz/dy south) of the interior of a w × h window → (w − 2) × (h − 2). */
function hornGrid(win: Float32Array, w: number, h: number, res: number): { gx: Float32Array; gy: Float32Array } {
  const W = w - 2, H = h - 2, r8 = 8 * res;
  const gx = new Float32Array(W * H), gy = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    const a0 = y * w, a1 = (y + 1) * w, a2 = (y + 2) * w;
    for (let x = 0; x < W; x++) {
      const a = win[a0 + x], b = win[a0 + x + 1], c = win[a0 + x + 2], d = win[a1 + x], f = win[a1 + x + 2], g = win[a2 + x], hh = win[a2 + x + 1], i = win[a2 + x + 2];
      gx[y * W + x] = (c + 2 * f + i - (a + 2 * d + g)) / r8;
      gy[y * W + x] = (g + 2 * hh + i - (a + 2 * b + c)) / r8;
    }
  }
  return { gx, gy };
}

const DEG = 180 / Math.PI;
/** Slope (°, z13-equivalent), aspect (°, 0 = north) and elevation (m) for every pixel of the display tile z/x/y.
 *  Zoom 13–14 are computed on the z13 reference grid (src/lib/slopeGrid.ts), the same as the route check; z14
 *  interpolates it. The overview zooms 11–12 use their own grid plus the calibrated offset. Neighbour tiles are read,
 *  so there are no seams at tile edges. */
interface Field { s: Float32Array; asp: Float32Array; h: Float32Array }
async function slopeField(z: number, x: number, y: number): Promise<Field | null> {
  const s = new Float32Array(T * T), asp = new Float32Array(T * T), hh = new Float32Array(T * T);
  const put = (i: number, dzdx: number, dzdy: number, e: number, bias: number) => {
    const sl = Math.atan(Math.hypot(dzdx, dzdy)) * DEG;
    s[i] = sl > 5 ? sl + bias : sl; asp[i] = (Math.atan2(-dzdx, dzdy) * DEG + 360) % 360; hh[i] = e;
  };
  if (z >= SLOPE_Z + 1) {
    // magnified: z13 gradient interpolated bilinearly (smooth class borders)
    const k = 2 ** (z - SLOPE_Z), n = T / k;
    const zx = Math.floor(x / k), zy = Math.floor(y / k), ox = (x - zx * k) * n, oy = (y - zy * k) * n;
    const gx0 = zx * T + ox, gy0 = zy * T + oy;
    const res = mPerPx(latOf(zy + 0.5, 2 ** SLOPE_Z), SLOPE_Z);
    const W = n + 4, win = await demWindow(SLOPE_Z, gx0 - 2, gy0 - 2, W, W, 2);
    if (!win) return null;
    const g = hornGrid(win, W, W, res), G = W - 2; // gradient grid covers gx0 − 1 … gx0 + n
    for (let py = 0; py < T; py++) {
      const v = (py + 0.5) / k - 0.5 + 1, y0 = Math.max(0, Math.min(G - 2, Math.floor(v))), ay = Math.max(0, Math.min(1, v - y0));
      for (let px = 0; px < T; px++) {
        const u = (px + 0.5) / k - 0.5 + 1, x0 = Math.max(0, Math.min(G - 2, Math.floor(u))), ax = Math.max(0, Math.min(1, u - x0));
        const i = y0 * G + x0;
        const bl = (a: Float32Array, j: number, stride: number) => a[j] * (1 - ax) * (1 - ay) + a[j + 1] * ax * (1 - ay) + a[j + stride] * (1 - ax) * ay + a[j + stride + 1] * ax * ay;
        // elevation from the window (offset 1 more than the gradient grid)
        const e = bl(win, (y0 + 1) * W + x0 + 1, W);
        put(py * T + px, bl(g.gx, i, G), bl(g.gy, i, G), e, 0);
      }
    }
  } else {
    // z13 itself (bias 0) or the overview grids z11/z12 (own grid + calibrated bias – averaging z13 would need four
    // times the elevation data for the overview)
    const res = mPerPx(latOf(y + 0.5, 2 ** z), z), bias = slopeBias(z);
    const W = T + 2, win = await demWindow(z, x * T - 1, y * T - 1, W, W, 1);
    if (!win) return null;
    const g = hornGrid(win, W, W, res);
    for (let i = 0; i < T * T; i++) put(i, g.gx[i], g.gy[i], win[(((i / T) | 0) + 1) * W + (i % T) + 1], bias);
  }
  return { s, asp, h: hh };
}

// ---------- Forest from the OpenFreeMap vector tiles (cached) ----------
const OFM_TILEJSON = 'https://tiles.openfreemap.org/planet';
let ofmTemplate: Promise<string | null> | null = null;
const vtCache = new Map<string, Promise<LandcoverLayer | undefined>>();
/** Landcover layer of the vector tile z/x/y (z ≤ 14); undefined if unavailable – forest is then simply ignored. */
function landcover(z: number, x: number, y: number): Promise<LandcoverLayer | undefined> {
  const n = 2 ** z;
  if (y < 0 || y >= n) return Promise.resolve(undefined);
  x = ((x % n) + n) % n;
  const key = `${z}/${x}/${y}`;
  let p = vtCache.get(key);
  if (!p) {
    p = (async () => {
      ofmTemplate ??= fetch(OFM_TILEJSON).then((r) => (r.ok ? r.json() : null)).then((j) => (j?.tiles?.[0] as string) ?? null).catch(() => null);
      const tpl = await ofmTemplate;
      if (!tpl) { ofmTemplate = null; return undefined; }
      const res = await fetch(tpl.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y)));
      if (!res.ok) return undefined;
      return new VectorTile(new PbfReader(new Uint8Array(await res.arrayBuffer()))).layers.landcover as LandcoverLayer | undefined;
    })().catch(() => undefined);
    vtCache.set(key, p);
    if (vtCache.size > 48) vtCache.delete(vtCache.keys().next().value!);
  }
  return p;
}
/** OpenStreetMap forest mask (size × size) of the raster tile z/x/y; vector data from zoom ≤ 14 (overzoomed below). */
async function osmForest(z: number, x: number, y: number, size = T): Promise<Uint8Array> {
  const zv = Math.min(z, 14), k = 2 ** (z - zv), vx = Math.floor(x / k), vy = Math.floor(y / k);
  return forestMask(await landcover(zv, vx, vy), size, z, x, y, zv, vx, vy);
}

// ---------- Forest density from the canopy height map (public/data/forest, scripts/build-forest.mjs) ----------
let coverIndex: Promise<Set<string>> | null = null;
const coverCache = new Map<string, Promise<Uint8Array | null>>();
/** Class tile (COVER_SIZE², classes 0–3) at zoom COVER_Z; null outside the processed area or on errors. */
function coverTile(x: number, y: number): Promise<Uint8Array | null> {
  coverIndex ??= fetch('/data/forest/index.json').then((r) => (r.ok ? r.json() : null)).then((j: { tiles?: string[] } | null) => new Set(j?.tiles ?? []))
    .catch(() => { coverIndex = null; return new Set<string>(); });
  const key = `${x}/${y}`;
  let p = coverCache.get(key);
  if (p) { coverCache.delete(key); coverCache.set(key, p); return p; }
  p = (async () => {
    if (!(await coverIndex!).has(key)) return null;
    const res = await fetch(`/data/forest/${COVER_Z}/${x}/${y}.png`);
    if (!res.ok || !res.headers.get('content-type')?.startsWith('image/')) return null;
    const bmp = await createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(bmp, 0, 0);
    return bmp.width === COVER_SIZE ? decodeCover(ctx.getImageData(0, 0, COVER_SIZE, COVER_SIZE).data) : null;
  })().catch(() => null);
  coverCache.set(key, p);
  if (coverCache.size > 12) coverCache.delete(coverCache.keys().next().value!);
  return p;
}
/** Forest classes (size²) of the raster tile z/x/y from the canopy height map; null if not available there (z < 11, outside). */
async function cover(z: number, x: number, y: number, size = T): Promise<Uint8Array | null> {
  if (z < COVER_Z) return null;
  const k = 2 ** (z - COVER_Z), cx = Math.floor(x / k), cy = Math.floor(y / k), sub = COVER_SIZE / k;
  const t = await coverTile(cx, cy);
  return t && cutCover(t, COVER_SIZE, (x - cx * k) * sub, (y - cy * k) * sub, sub, size);
}
/** Dense-forest mask (size²) of the raster tile z/x/y: canopy height map, OpenStreetMap forest where it is missing. */
async function forest(z: number, x: number, y: number, size = T): Promise<Uint8Array> {
  const c = await cover(z, x, y, size);
  if (!c) return osmForest(z, x, y, size);
  const m = new Uint8Array(size * size);
  for (let i = 0; i < m.length; i++) m[i] = c[i] === COVER_DENSE ? 1 : 0;
  return m;
}
/** Catmull-Rom weights of the 4 neighbours (−1, 0, 1, 2) at fraction t. */
function crWeights(t: number, w: Float32Array) {
  const t2 = t * t, t3 = t2 * t;
  w[0] = (-t3 + 2 * t2 - t) / 2; w[1] = (3 * t3 - 5 * t2 + 2) / 2; w[2] = (-3 * t3 + 4 * t2 + t) / 2; w[3] = (t3 - t2) / 2;
}
/** Forest display tile for z > COVER_Z: the z11 class tile magnified with a Catmull-Rom weight per class (each output pixel
 *  takes the class with the largest weight) – smooth, crisp edges instead of blurred 13 m pixels; the curve passes through
 *  the pixel centres, so single pixels (small clearings, lone stands) stay. Edges of the class tile clamp. */
async function coverImage(z: number, x: number, y: number, canvas: OffscreenCanvas): Promise<ArrayBuffer> {
  const k = 2 ** (z - COVER_Z), cx = Math.floor(x / k), cy = Math.floor(y / k);
  const t = z > COVER_Z ? await coverTile(cx, cy) : null;
  if (!t) return emptyPng();
  const S = COVER_SIZE, s = S / k / T, ox = (x - cx * k) * (S / k), oy = (y - cy * k) * (S / k);
  const o = new Uint8ClampedArray(T * T * 4), wt = [0, 0, 0, 0], wx = new Float32Array(4), wy = new Float32Array(4);
  const cl = (v: number) => (v < 0 ? 0 : v > S - 1 ? S - 1 : v);
  let any = false;
  for (let py = 0; py < T; py++) {
    const fy = oy + (py + 0.5) * s - 0.5, y0 = Math.floor(fy);
    crWeights(fy - y0, wy);
    const rows = [cl(y0 - 1) * S, cl(y0) * S, cl(y0 + 1) * S, cl(y0 + 2) * S];
    for (let px = 0; px < T; px++) {
      const fx = ox + (px + 0.5) * s - 0.5, x0 = Math.floor(fx);
      crWeights(fx - x0, wx);
      const cols = [cl(x0 - 1), cl(x0), cl(x0 + 1), cl(x0 + 2)];
      wt[0] = wt[1] = wt[2] = wt[3] = 0;
      for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) wt[t[rows[j] + cols[i]]] += wy[j] * wx[i];
      let c = 0;
      for (let j = 1; j < 4; j++) if (wt[j] > wt[c]) c = j;
      if (!c) continue;
      const q = (py * T + px) * 4, col = COVER_PALETTE[c];
      o[q] = col[0]; o[q + 1] = col[1]; o[q + 2] = col[2]; o[q + 3] = col[3];
      any = true;
    }
  }
  if (!any) return emptyPng();
  canvas.getContext('2d')!.putImageData(new ImageData(o, T, T), 0, 0);
  return (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer();
}
const forestPts = new Map<string, Promise<{ cls: Uint8Array | null; osm: Uint8Array | null }>>();

// ---------- Runout zones per window (tile at zoom zr + margin) ----------
interface RunWin { zr: number; tx: number; ty: number; m: number; W: number; res: number; cls: Uint8Array; src: Int32Array; h: Float32Array; slope: Uint8Array; aspect: Uint8Array; rel: Uint8Array; dirLikely?: Int8Array; dirLarge?: Int8Array }
let runCache = new Map<string, Promise<RunWin | null>>();
/** Bulletin-independent terrain windows (own cache, survives new bulletins) */
const terCache = new Map<string, Promise<RunWin | null>>();
/** Can the avalanche check color any slopes in this region at all? (from level 1: extremely steep slopes > 40°) */
const canFlag = (p: RiskParams) => p.maxLevel >= 1;
/** Can this bulletin produce an effective level ≥ 3 at all? */
const canBe3 = (p: RiskParams) => p.maxLevel >= 3;

/** `ov`: fixed bulletin parameters for the whole window (route check for a planned day) instead of the configured regions.
 *  `terrain`: bulletin-independent – every open 30–60° slope releases (class 2), in forest only large avalanches (1). */
function runoutWindow(zr: number, tx: number, ty: number, ov?: { key: string; params: RiskParams }, terrain = false): Promise<RunWin | null> {
  const cache = terrain ? terCache : runCache;
  const key = `${ov ? ov.key + '|' : ''}${zr}/${tx}/${ty}`;
  let p = cache.get(key);
  if (p) { cache.delete(key); cache.set(key, p); return p; } // move most recently used to the back
  p = (async (): Promise<RunWin | null> => {
    const n = 2 ** zr;
    const res = mPerPx(latOf(ty + 0.5, n), zr);
    // margin: reach of large avalanches – a 1500 m face reaches ~3.7 km at α 22°
    const m = Math.min(T - 1, Math.ceil(4000 / res));
    // Only compute if the window contains a region with a possible level ≥ 3
    const w0 = lonOf(tx - m / T, n), e0 = lonOf(tx + 1 + m / T, n), n0 = latOf(ty - m / T, n), s0 = latOf(ty + 1 + m / T, n);
    if (!terrain && (ov ? !canBe3(ov.params) : !regions.some((r) => canBe3(r.params) && !(r.bbox[0] > e0 || r.bbox[2] < w0 || r.bbox[1] > n0 || r.bbox[3] < s0)))) return null;
    const W = T + 2 * m;
    const h = new Float32Array(W * W);
    const near = [-1, 0, 1].flatMap((dy) => [-1, 0, 1].map((dx) => [tx + dx, ty + dy]));
    const [tiles, woods] = await Promise.all([Promise.all(near.map(([x, y]) => dem(zr, x, y))), Promise.all(near.map(([x, y]) => forest(zr, x, y)))]);
    const center = tiles[4];
    if (!center) return null;
    const wood = new Uint8Array(W * W);
    for (let wy = 0; wy < W; wy++) {
      const gy = wy - m, ky = gy < 0 ? 0 : gy >= T ? 2 : 1, ly = gy - (ky - 1) * T;
      for (let wx = 0; wx < W; wx++) {
        const gx = wx - m, kx = gx < 0 ? 0 : gx >= T ? 2 : 1, lx = gx - (kx - 1) * T;
        const t = tiles[ky * 3 + kx];
        h[wy * W + wx] = t ? t[ly * T + lx] : center[Math.min(T - 1, Math.max(0, gy)) * T + Math.min(T - 1, Math.max(0, gx))];
        wood[wy * W + wx] = woods[ky * 3 + kx][ly * T + lx];
      }
    }
    // Region per 16×16 block
    const B = 16, bw = Math.ceil(W / B);
    const blockRegion: (RiskRegion | null)[] = new Array(bw * bw);
    for (let by = 0; by < bw && !ov && !terrain; by++) {
      const lat = latOf(ty + ((by + 0.5) * B - m) / T, n);
      for (let bx = 0; bx < bw; bx++) blockRegion[by * bw + bx] = regionAt(lonOf(tx + ((bx + 0.5) * B - m) / T, n), lat);
    }
    // Slopes just outside every warning region (across a border without bulletin data) can still send avalanches into
    // the covered area: up to ≈ 2 km away they take the nearest region of the window (only for the runout – the map
    // does not rate them).
    if (!ov && !terrain) fillNearest(blockRegion, bw, Math.round(2000 / (B * res)));
    const r = computeRunout({ h, W, H: W, res }, terrain ? (_s, _e, _a, i) => (wood[i] ? 1 : 2) : (s, ele, asp, i) => {
      const params = ov ? ov.params : blockRegion[(((i / W) | 0) / B | 0) * bw + ((i % W) / B | 0)]?.params;
      if (!params) return 0;
      const v = judge(params, s, ele, asp);
      // released in forest: only large avalanches are expected (no regular slab release)
      return v.level >= 3 && v.cls ? (wood[i] ? 1 : (v.cls as 1 | 2)) : 0;
    }, terrain ? 2 : 1, slopeBias(zr), wood);
    // store compactly: slope/aspect as integers only
    const slope = new Uint8Array(W * W), aspect = new Uint8Array(W * W);
    for (let i = 0; i < W * W; i++) { slope[i] = Math.round(r.slope[i]); aspect[i] = Math.round(r.aspect[i] / 2) % 180; }
    return { zr, tx, ty, m, W, res, cls: r.cls, src: r.src, h, slope, aspect, rel: r.release, dirLikely: r.dirLikely, dirLarge: r.dirLarge };
  })().catch(() => null);
  cache.set(key, p);
  if (cache.size > (terrain ? 3 : 4)) cache.delete(cache.keys().next().value!);
  return p;
}

/** Fills null cells of a square grid (side w) with the value of the nearest non-null cell (breadth-first, 4-neighbours),
 *  at most `steps` cells away. */
function fillNearest<V>(grid: (V | null | undefined)[], w: number, steps: number) {
  let front: number[] = [];
  for (let i = 0; i < grid.length; i++) if (grid[i]) front.push(i);
  if (!front.length || front.length === grid.length) return;
  for (let k = 0; k < steps && front.length; k++) {
    const next: number[] = [];
    for (const i of front) {
      const x = i % w, y = (i / w) | 0;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < w - 1 ? i + w : -1]) {
        if (j >= 0 && !grid[j]) { grid[j] = grid[i]; next.push(j); }
      }
    }
    front = next;
  }
}

/** Zoom at which runout zones are computed (z12 ≈ 13 m grid). */
const runZoom = (z: number) => Math.min(z, 12);

let emptyBlob: Promise<Blob> | null = null;
/** 1 × 1 px transparent (a fresh ArrayBuffer each time, since it is transferred to the main thread) */
const emptyPng = async () => (await (emptyBlob ??= new OffscreenCanvas(1, 1).convertToBlob({ type: 'image/png' }))).arrayBuffer();

self.onmessage = async (e: MessageEvent<Msg>) => {
  const m = e.data;
  if (m.type === 'dem-res') { demWait.get(m.id)?.(m.buf); demWait.delete(m.id); return; }
  if (m.type === 'config') { regions = m.regions; runCache = new Map(); return; }
  if (m.type === 'runout-pts') {
    const out = await Promise.all(m.pts.map(async ([lat, lon]) => {
      const zr = 12, n = 2 ** zr;
      const gx = ((lon + 180) / 360) * n;
      const s = Math.sin((lat * Math.PI) / 180);
      const gy = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n;
      const w = await runoutWindow(zr, Math.floor(gx), Math.floor(gy), m.params && m.key ? { key: m.key, params: m.params } : undefined, !!m.terrain);
      if (!w) return null;
      const px = Math.floor((gx - w.tx) * T) + w.m, py = Math.floor((gy - w.ty) * T) + w.m;
      const i = py * w.W + px;
      const c = w.cls[i];
      if (m.terrain && w.rel[i]) return { cls: w.rel[i], rel: w.rel[i], slope: w.slope[i], aspect: w.aspect[i] * 2, ele: Math.round(w.h[i]), dist: 0, drop: 0 };
      if (!c) return null;
      const si = w.src[i], sx = si % w.W, sy = (si / w.W) | 0;
      // Release cell in geographic coordinates (inverse of the pixel lookup above)
      const X = w.tx + (sx - w.m + 0.5) / T, Y = w.ty + (sy - w.m + 0.5) / T;
      const srcLat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * Y) / n))) * 180) / Math.PI, srcLon = (X / n) * 360 - 180;
      // statistical alpha-beta reach along the same path (context only)
      const dir = c === 2 ? w.dirLikely : w.dirLarge;
      const ab = m.ab && dir ? alphaBeta({ h: w.h, W: w.W, H: w.W, res: w.res }, dir, w.rel, i) : null;
      return { cls: c, slope: w.slope[si], aspect: w.aspect[si] * 2, ele: Math.round(w.h[si]), dist: Math.round(Math.hypot(sx - px, sy - py) * w.res), drop: Math.round(w.h[si] - w.h[i]), lat: srcLat, lon: srcLon, ...(ab ? { ab } : {}) };
    }));
    (self as unknown as Worker).postMessage({ id: m.id, data: out });
    return;
  }
  if (m.type === 'forest-pts') {
    const out = await Promise.all(m.pts.map(async ([lat, lon]) => {
      const z = 14, n = 2 ** z, S = 256;
      const gx = ((lon + 180) / 360) * n;
      const s = Math.sin((lat * Math.PI) / 180);
      const gy = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n;
      const tx = Math.floor(gx), ty = Math.floor(gy), key = `${tx}/${ty}`;
      let p = forestPts.get(key);
      if (!p) {
        p = cover(z, tx, ty, S).then(async (cls) => ({ cls, osm: cls ? null : await osmForest(z, tx, ty, S) }));
        forestPts.set(key, p); if (forestPts.size > 64) forestPts.delete(forestPts.keys().next().value!);
      }
      const t = await p, i = Math.min(S - 1, Math.floor((gy - ty) * S)) * S + Math.min(S - 1, Math.floor((gx - tx) * S));
      // [class 0–3, source]: canopy height map, or OpenStreetMap (forest → 3, else 0)
      return t.cls ? [t.cls[i], 0] : [t.osm![i] ? COVER_DENSE : 0, 1];
    }));
    (self as unknown as Worker).postMessage({ id: m.id, data: out });
    return;
  }
  if (m.type === 'ground-pts') {
    const out = await Promise.all(m.pts.map(async ([lat, lon]) => {
      const z = 14, n = 2 ** z;
      const gx = ((lon + 180) / 360) * n;
      const s = Math.sin((lat * Math.PI) / 180);
      const gy = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n;
      const tx = Math.floor(gx), ty = Math.floor(gy);
      return groundAt(await landcover(z, tx, ty), gx - tx, gy - ty);
    }));
    (self as unknown as Worker).postMessage({ id: m.id, data: out });
    return;
  }
  const { id, z, x, y } = m;
  const mode = m.mode ?? 'slope';
  try {
    const n = 2 ** z;
    const out0 = new OffscreenCanvas(T, T);
    // Avalanche check without a bulletin nearby: empty tile, no download
    let run: RunWin | null = null;
    if (mode === 'cover') {
      const buf = await coverImage(z, x, y, out0);
      (self as unknown as Worker).postMessage({ id, buf }, [buf]);
      return;
    }
    if (mode === 'terrain') {
      const zr = runZoom(z), k = 2 ** (zr - z);
      const w = await runoutWindow(zr, x >> (z - zr), y >> (z - zr), undefined, true);
      const o = new Uint8ClampedArray(T * T * 4);
      let any = false;
      if (w) {
        // bilinear share of a class in the window (smooth edges when magnified)
        const share = (arr: Uint8Array, fx: number, fy: number, lvl: number) => {
          const x0 = Math.max(0, Math.min(w.W - 2, Math.floor(fx))), y0 = Math.max(0, Math.min(w.W - 2, Math.floor(fy)));
          const ax = Math.max(0, Math.min(1, fx - x0)), ay = Math.max(0, Math.min(1, fy - y0)), i = y0 * w.W + x0;
          const v = (j: number) => (arr[j] >= lvl ? 1 : 0);
          return v(i) * (1 - ax) * (1 - ay) + v(i + 1) * ax * (1 - ay) + v(i + w.W) * (1 - ax) * ay + v(i + w.W + 1) * ax * ay;
        };
        for (let py = 0; py < T; py++) for (let px = 0; px < T; px++) {
          const fx = ((x * T + px + 0.5) * k - w.tx * T) + w.m - 0.5, fy = ((y * T + py + 0.5) * k - w.ty * T) + w.m - 0.5;
          const q = (py * T + px) * 4;
          const rel = share(w.rel, fx, fy, 2) >= 0.5 ? 2 : share(w.rel, fx, fy, 1) >= 0.5 ? 1 : 0;
          let a = TER_REL[rel];
          if (!a) {
            const c = share(w.cls, fx, fy, 2) >= 0.5 ? 2 : share(w.cls, fx, fy, 1) >= 0.5 ? 1 : 0;
            if (c) a = ((x * T + px) + (y * T + py)) % (c === 2 ? 11 : 9) < (c === 2 ? 4 : 2) ? TER_RUN[c][0] : TER_RUN[c][1];
          }
          if (a) { o[q] = TER[0]; o[q + 1] = TER[1]; o[q + 2] = TER[2]; o[q + 3] = a; any = true; }
        }
      }
      let buf: ArrayBuffer;
      if (!any) buf = await emptyPng();
      else {
        const ctx = out0.getContext('2d')!;
        ctx.putImageData(new ImageData(o, T, T), 0, 0);
        buf = await (await out0.convertToBlob({ type: 'image/png' })).arrayBuffer();
      }
      (self as unknown as Worker).postMessage({ id, buf }, [buf]);
      return;
    }
    if (mode === 'risk') {
      const lon0 = lonOf(x, n), lon1 = lonOf(x + 1, n), lat0 = latOf(y + 1, n), lat1 = latOf(y, n);
      const pad = 0.04; // ~3 km: runout zones extend across the region boundary
      // only regions with a bulletin
      if (!regions.some((r) => canFlag(r.params) && !(r.bbox[0] > lon1 + pad || r.bbox[2] < lon0 - pad || r.bbox[1] > lat1 + pad || r.bbox[3] < lat0 - pad))) {
        const buf = await emptyPng();
        (self as unknown as Worker).postMessage({ id, buf }, [buf]);
        return;
      }
      const zr = runZoom(z);
      run = await runoutWindow(zr, x >> (z - zr), y >> (z - zr));
    }
    const [fld, wood] = await Promise.all([slopeField(z, x, y), mode === 'risk' ? forest(z, x, y) : null]);
    if (!fld) throw new Error('Elevation data missing');
    const W = T, H = T;
    const ctx = out0.getContext('2d')!;
    const out = ctx.createImageData(W, H);
    const o = out.data;
    // Region per 8×8 block (direct slope assessment)
    const BLOCK = 8, bw = Math.ceil(W / BLOCK);
    let blockRegion: (RiskRegion | null)[] = [];
    if (mode === 'risk') {
      blockRegion = new Array(bw * bw);
      for (let by = 0; by < bw; by++) {
        const blat = latOf(y + ((by + 0.5) * BLOCK) / H, n);
        for (let bx = 0; bx < bw; bx++) blockRegion[by * bw + bx] = regionAt(lonOf(x + ((bx + 0.5) * BLOCK) / W, n), blat);
      }
    }
    // Sample the runout mask bilinearly (smooth edges even at strong magnification)
    const k = run ? 2 ** (run.zr - z) : 0;
    const runAt = (px: number, py: number, level: 1 | 2): number => {
      const w = run!;
      const fx = ((x * T + px + 0.5) * k - w.tx * T) + w.m - 0.5, fy = ((y * T + py + 0.5) * k - w.ty * T) + w.m - 0.5;
      const x0 = Math.max(0, Math.min(w.W - 2, Math.floor(fx))), y0 = Math.max(0, Math.min(w.W - 2, Math.floor(fy)));
      const ax = Math.max(0, Math.min(1, fx - x0)), ay = Math.max(0, Math.min(1, fy - y0));
      const i = y0 * w.W + x0, c = w.cls;
      const v = (j: number) => (c[j] >= level ? 1 : 0);
      return v(i) * (1 - ax) * (1 - ay) + v(i + 1) * ax * (1 - ay) + v(i + w.W) * (1 - ax) * ay + v(i + w.W + 1) * ax * ay;
    };
    for (let py = 0; py < H; py++) {
      for (let px = 0; px < W; px++) {
        const i = py * W + px, deg = fld.s[i];
        const q = i * 4;
        if (mode === 'risk') {
          if (deg >= 20) {
            const r = blockRegion[((py / BLOCK) | 0) * bw + ((px / BLOCK) | 0)];
            if (r) {
              const v = judge(r.params, deg, fld.h[i], fld.asp[i]);
              // level 1 (extremely steep > 40°): not in forest – steep gullies in dense forest would speckle whole ranges
              if (v.cls && !(v.level <= 1 && wood?.[i])) {
                const col = deg >= ROCK ? ROCK_COL : v.cls === 2 && wood?.[i] ? FOREST_COL : RISK_COL[v.cls];
                o[q] = col[0]; o[q + 1] = col[1]; o[q + 2] = col[2]; o[q + 3] = col[3]; continue;
              }
            }
          }
          if (run) {
            const lvl = runAt(px, py, 2) >= 0.5 ? 2 : runAt(px, py, 1) >= 0.5 ? 1 : 0;
            if (lvl) {
              const col = RUN_COL[lvl];
              const stripe = ((x * T + px) + (y * T + py)) % 11 < 4; // 45° hatching, seamless across tiles
              o[q] = col[0]; o[q + 1] = col[1]; o[q + 2] = col[2]; o[q + 3] = stripe ? col[3] : col[4];
            }
          }
          continue;
        }
        for (let ci = 0; ci < CLASSES.length; ci++) {
          if (deg >= CLASSES[ci][0]) {
            const col = CLASSES[ci][1];
            o[q] = col[0]; o[q + 1] = col[1]; o[q + 2] = col[2]; o[q + 3] = col[3];
            break;
          }
        }
      }
    }
    // Fully transparent (common: valley floors, level 1): tiny tile instead of a 512×512 PNG – saves encoding here,
    // decoding on the main thread and GPU memory
    let any = false;
    for (let i = 3; i < o.length; i += 4) if (o[i]) { any = true; break; }
    let buf: ArrayBuffer;
    if (!any) buf = await emptyPng();
    else {
      ctx.putImageData(out, 0, 0);
      buf = await (await out0.convertToBlob({ type: 'image/png' })).arrayBuffer();
    }
    (self as unknown as Worker).postMessage({ id, buf }, [buf]);
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, error: String(err) });
  }
};
