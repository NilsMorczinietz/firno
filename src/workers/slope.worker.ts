/// <reference lib="webworker" />
// Computes tiles from Mapterhorn elevation data in a background thread:
//  - mode 'slope': slope angle classes 30/35/40/45°
//  - mode 'risk':  avalanche check (reduction method with core zones from the avalanche bulletin)
//                  + hatched runout zones of critical slopes (src/lib/runout.ts)
//  - type 'runout-pts': runout assessment of individual points (route, tapped spot)
//  - type 'forest-pts': are points inside forest (OpenStreetMap landcover via OpenFreeMap)?
// Forest (src/lib/forest.ts): too-steep slopes in forest are drawn paler, release areas in forest only feed the
// runout of large avalanches. Slopes ≥ 60° hardly hold a snowpack (constant sluffing) and are drawn as rock.

import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { judge, type RiskParams } from '../lib/risk';
import { computeRunout } from '../lib/runout';
import { forestMask, type LandcoverLayer } from '../lib/forest';
import { pointInGeometry } from '../lib/geo';

const DEM_URL = 'https://tiles.mapterhorn.com/{z}/{x}/{y}.webp';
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

interface RiskRegion { bbox: [number, number, number, number]; geom: GeoJSON.Geometry; params: RiskParams }
let regions: RiskRegion[] = [];

type Msg =
  | { type: 'config'; regions: RiskRegion[] }
  | { type: 'runout-pts'; id: number; pts: [number, number][]; params?: RiskParams; key?: string }
  | { type: 'forest-pts'; id: number; pts: [number, number][] }
  | { type?: 'tile'; id: number; mode?: 'slope' | 'risk'; z: number; x: number; y: number };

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
const demCache = new Map<string, Promise<Float32Array | null>>();
function dem(z: number, x: number, y: number): Promise<Float32Array | null> {
  const n = 2 ** z;
  if (y < 0 || y >= n) return Promise.resolve(null);
  x = ((x % n) + n) % n;
  const key = `${z}/${x}/${y}`;
  let p = demCache.get(key);
  if (!p) {
    p = (async () => {
      const res = await fetch(DEM_URL.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y)));
      if (!res.ok) return null;
      const bmp = await createImageBitmap(await res.blob());
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const ctx = c.getContext('2d', { willReadFrequently: true })!;
      ctx.drawImage(bmp, 0, 0);
      const src = ctx.getImageData(0, 0, bmp.width, bmp.height).data;
      const h = new Float32Array(bmp.width * bmp.height);
      for (let i = 0; i < h.length; i++) h[i] = src[i * 4] * 256 + src[i * 4 + 1] + src[i * 4 + 2] / 256 - 32768;
      return h;
    })().catch(() => null);
    demCache.set(key, p);
    if (demCache.size > 24) demCache.delete(demCache.keys().next().value!);
  }
  return p;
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
/** Forest mask (size × size) of the raster tile z/x/y; vector data from zoom ≤ 14 (overzoomed below). */
async function forest(z: number, x: number, y: number, size = T): Promise<Uint8Array> {
  const zv = Math.min(z, 14), k = 2 ** (z - zv), vx = Math.floor(x / k), vy = Math.floor(y / k);
  return forestMask(await landcover(zv, vx, vy), size, z, x, y, zv, vx, vy);
}
const forestPts = new Map<string, Promise<Uint8Array>>();

// ---------- Runout zones per window (tile at zoom zr + margin) ----------
interface RunWin { zr: number; tx: number; ty: number; m: number; W: number; res: number; cls: Uint8Array; src: Int32Array; h: Float32Array; slope: Uint8Array; aspect: Uint8Array }
let runCache = new Map<string, Promise<RunWin | null>>();
/** Can the avalanche check color any slopes in this region at all? (level ≥ 2 or core zones that add a level) */
const canFlag = (p: RiskParams) => p.maxLevel >= 2 || p.core.length > 0;
/** Can this bulletin produce an effective level ≥ 3 at all? */
const canBe3 = (p: RiskParams) => p.maxLevel >= 3 || (p.maxLevel === 2 && p.core.length > 0);

/** `ov`: fixed bulletin parameters for the whole window (route check for a planned day) instead of the configured regions. */
function runoutWindow(zr: number, tx: number, ty: number, ov?: { key: string; params: RiskParams }): Promise<RunWin | null> {
  const key = `${ov ? ov.key + '|' : ''}${zr}/${tx}/${ty}`;
  let p = runCache.get(key);
  if (p) { runCache.delete(key); runCache.set(key, p); return p; } // move most recently used to the back
  p = (async (): Promise<RunWin | null> => {
    const n = 2 ** zr;
    const res = mPerPx(latOf(ty + 0.5, n), zr);
    const m = Math.min(T - 1, Math.ceil(2500 / res)); // margin: reach of large avalanches
    // Only compute if the window contains a region with a possible level ≥ 3
    const w0 = lonOf(tx - m / T, n), e0 = lonOf(tx + 1 + m / T, n), n0 = latOf(ty - m / T, n), s0 = latOf(ty + 1 + m / T, n);
    if (ov ? !canBe3(ov.params) : !regions.some((r) => canBe3(r.params) && !(r.bbox[0] > e0 || r.bbox[2] < w0 || r.bbox[1] > n0 || r.bbox[3] < s0))) return null;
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
    for (let by = 0; by < bw && !ov; by++) {
      const lat = latOf(ty + ((by + 0.5) * B - m) / T, n);
      for (let bx = 0; bx < bw; bx++) blockRegion[by * bw + bx] = regionAt(lonOf(tx + ((bx + 0.5) * B - m) / T, n), lat);
    }
    const r = computeRunout({ h, W, H: W, res }, (s, ele, asp, i) => {
      const params = ov ? ov.params : blockRegion[(((i / W) | 0) / B | 0) * bw + ((i % W) / B | 0)]?.params;
      if (!params) return 0;
      const v = judge(params, s, ele, asp);
      // released in forest: only large avalanches are expected (no regular slab release)
      return v.level >= 3 && v.cls ? (wood[i] ? 1 : (v.cls as 1 | 2)) : 0;
    });
    // store compactly: slope/aspect as integers only
    const slope = new Uint8Array(W * W), aspect = new Uint8Array(W * W);
    for (let i = 0; i < W * W; i++) { slope[i] = Math.round(r.slope[i]); aspect[i] = Math.round(r.aspect[i] / 2) % 180; }
    return { zr, tx, ty, m, W, res, cls: r.cls, src: r.src, h, slope, aspect };
  })().catch(() => null);
  runCache.set(key, p);
  if (runCache.size > 4) runCache.delete(runCache.keys().next().value!);
  return p;
}

/** Zoom at which runout zones are computed (z12 ≈ 13 m grid). */
const runZoom = (z: number) => Math.min(z, 12);

let emptyBlob: Promise<Blob> | null = null;
/** 1 × 1 px transparent (a fresh ArrayBuffer each time, since it is transferred to the main thread) */
const emptyPng = async () => (await (emptyBlob ??= new OffscreenCanvas(1, 1).convertToBlob({ type: 'image/png' }))).arrayBuffer();

self.onmessage = async (e: MessageEvent<Msg>) => {
  const m = e.data;
  if (m.type === 'config') { regions = m.regions; runCache = new Map(); return; }
  if (m.type === 'runout-pts') {
    const out = await Promise.all(m.pts.map(async ([lat, lon]) => {
      const zr = 12, n = 2 ** zr;
      const gx = ((lon + 180) / 360) * n;
      const s = Math.sin((lat * Math.PI) / 180);
      const gy = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n;
      const w = await runoutWindow(zr, Math.floor(gx), Math.floor(gy), m.params && m.key ? { key: m.key, params: m.params } : undefined);
      if (!w) return null;
      const px = Math.floor((gx - w.tx) * T) + w.m, py = Math.floor((gy - w.ty) * T) + w.m;
      const i = py * w.W + px;
      const c = w.cls[i];
      if (!c) return null;
      const si = w.src[i], sx = si % w.W, sy = (si / w.W) | 0;
      // Release cell in geographic coordinates (inverse of the pixel lookup above)
      const X = w.tx + (sx - w.m + 0.5) / T, Y = w.ty + (sy - w.m + 0.5) / T;
      const srcLat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * Y) / n))) * 180) / Math.PI, srcLon = (X / n) * 360 - 180;
      return { cls: c, slope: w.slope[si], aspect: w.aspect[si] * 2, ele: Math.round(w.h[si]), dist: Math.round(Math.hypot(sx - px, sy - py) * w.res), drop: Math.round(w.h[si] - w.h[i]), lat: srcLat, lon: srcLon };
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
      if (!p) { p = forest(z, tx, ty, S); forestPts.set(key, p); if (forestPts.size > 64) forestPts.delete(forestPts.keys().next().value!); }
      const mask = await p;
      return mask[Math.min(S - 1, Math.floor((gy - ty) * S)) * S + Math.min(S - 1, Math.floor((gx - tx) * S))] === 1;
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
    if (mode === 'risk') {
      const lon0 = lonOf(x, n), lon1 = lonOf(x + 1, n), lat0 = latOf(y + 1, n), lat1 = latOf(y, n);
      const pad = 0.04; // ~3 km: runout zones extend across the region boundary
      // only regions where the check can color anything at all (level 1 without core zones: limit 90° → never)
      if (!regions.some((r) => canFlag(r.params) && !(r.bbox[0] > lon1 + pad || r.bbox[2] < lon0 - pad || r.bbox[1] > lat1 + pad || r.bbox[3] < lat0 - pad))) {
        const buf = await emptyPng();
        (self as unknown as Worker).postMessage({ id, buf }, [buf]);
        return;
      }
      const zr = runZoom(z);
      run = await runoutWindow(zr, x >> (z - zr), y >> (z - zr));
    }
    const [h, wood] = await Promise.all([dem(z, x, y), mode === 'risk' ? forest(z, x, y) : null]);
    if (!h) throw new Error('Elevation data missing');
    const W = T, H = T;
    const ctx = out0.getContext('2d')!;
    const lat = latOf(y + 0.5, n);
    const res8 = 8 * mPerPx(lat, z);
    const out = ctx.createImageData(W, H);
    const o = out.data;
    const tan = CLASSES.map(([deg]) => Math.tan((deg * Math.PI) / 180));
    const tan20 = Math.tan((20 * Math.PI) / 180);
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
      const y0 = py > 0 ? py - 1 : py, y2 = py < H - 1 ? py + 1 : py;
      for (let px = 0; px < W; px++) {
        const x0 = px > 0 ? px - 1 : px, x2 = px < W - 1 ? px + 1 : px;
        const a = h[y0 * W + x0], b = h[y0 * W + px], cc = h[y0 * W + x2];
        const d = h[py * W + x0], f = h[py * W + x2];
        const g = h[y2 * W + x0], hh = h[y2 * W + px], ii = h[y2 * W + x2];
        const dzdx = (cc + 2 * f + ii - (a + 2 * d + g)) / res8;
        const dzdy = (g + 2 * hh + ii - (a + 2 * b + cc)) / res8;
        const s = Math.hypot(dzdx, dzdy);
        const q = (py * W + px) * 4;
        if (mode === 'risk') {
          if (s >= tan20) {
            const r = blockRegion[((py / BLOCK) | 0) * bw + ((px / BLOCK) | 0)];
            if (r) {
              const deg = (Math.atan(s) * 180) / Math.PI;
              const asp = (Math.atan2(-dzdx, dzdy) * 180) / Math.PI;
              const v = judge(r.params, deg, h[py * W + px], asp);
              if (v.cls) {
                const col = deg >= ROCK ? ROCK_COL : v.cls === 2 && wood?.[py * W + px] ? FOREST_COL : RISK_COL[v.cls];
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
          if (s >= tan[ci]) {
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
