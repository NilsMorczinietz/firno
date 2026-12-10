// Elevation model (Mapterhorn, Terrarium encoding, 512 px tiles) – query elevations and slope angle.

import { SLOPE_Z } from './slopeGrid';
import type { LatLon } from './geo';

export const DEM_URL = 'https://tiles.mapterhorn.com/{z}/{x}/{y}.webp';
export const DEM_TILE = 512;

const cache = new Map<string, Promise<Float32Array | null>>();

export function decodeTerrarium(data: Uint8ClampedArray, out?: Float32Array): Float32Array {
  const n = data.length / 4;
  const h = out ?? new Float32Array(n);
  for (let i = 0; i < n; i++) h[i] = data[i * 4] * 256 + data[i * 4 + 1] + data[i * 4 + 2] / 256 - 32768;
  return h;
}

async function loadTile(z: number, x: number, y: number): Promise<Float32Array | null> {
  const key = `${z}/${x}/${y}`;
  let p = cache.get(key);
  if (!p) {
    p = (async () => {
      const res = await fetch(DEM_URL.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y)));
      if (!res.ok) return null;
      const bmp = await createImageBitmap(await res.blob());
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const ctx = c.getContext('2d', { willReadFrequently: true })!;
      ctx.drawImage(bmp, 0, 0);
      return decodeTerrarium(ctx.getImageData(0, 0, bmp.width, bmp.height).data);
    })().catch(() => null);
    cache.set(key, p);
    if (cache.size > 200) cache.delete(cache.keys().next().value!);
  }
  return p;
}

function project(lat: number, lon: number, z: number) {
  const n = 2 ** z;
  const x = ((lon + 180) / 360) * n;
  const s = Math.sin((lat * Math.PI) / 180);
  const y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n;
  return { x, y };
}

/** Elevation (m) at a coordinate, bilinearly interpolated. */
export async function elevationAt(lat: number, lon: number, z = 13): Promise<number | null> {
  const { x, y } = project(lat, lon, z);
  const tx = Math.floor(x), ty = Math.floor(y);
  const t = await loadTile(z, tx, ty);
  if (!t) return null;
  const px = (x - tx) * DEM_TILE - 0.5, py = (y - ty) * DEM_TILE - 0.5;
  const x0 = Math.max(0, Math.min(DEM_TILE - 2, Math.floor(px))), y0 = Math.max(0, Math.min(DEM_TILE - 2, Math.floor(py)));
  const fx = Math.max(0, Math.min(1, px - x0)), fy = Math.max(0, Math.min(1, py - y0));
  const i = y0 * DEM_TILE + x0;
  const a = t[i], b = t[i + 1], c = t[i + DEM_TILE], d = t[i + DEM_TILE + 1];
  return a * (1 - fx) * (1 - fy) + b * fx * (1 - fy) + c * (1 - fx) * fy + d * fx * fy;
}

/** Slope angle (degrees) and aspect (degrees, 0 = north) using Horn's method. */
export async function slopeAt(lat: number, lon: number, z = 14): Promise<{ slope: number; aspect: number } | null> {
  const { x, y } = project(lat, lon, z);
  const tx = Math.floor(x), ty = Math.floor(y);
  const t = await loadTile(z, tx, ty);
  if (!t) return null;
  const px = Math.max(1, Math.min(DEM_TILE - 2, Math.floor((x - tx) * DEM_TILE)));
  const py = Math.max(1, Math.min(DEM_TILE - 2, Math.floor((y - ty) * DEM_TILE)));
  const res = (40075016.686 * Math.cos((lat * Math.PI) / 180)) / (DEM_TILE * 2 ** z);
  const g = (dx: number, dy: number) => t[(py + dy) * DEM_TILE + px + dx];
  const dzdx = ((g(1, -1) + 2 * g(1, 0) + g(1, 1)) - (g(-1, -1) + 2 * g(-1, 0) + g(-1, 1))) / (8 * res);
  const dzdy = ((g(-1, 1) + 2 * g(0, 1) + g(1, 1)) - (g(-1, -1) + 2 * g(0, -1) + g(1, -1))) / (8 * res);
  const slope = (Math.atan(Math.hypot(dzdx, dzdy)) * 180) / Math.PI;
  // The gradient points "downhill": aspect = direction of steepest descent
  let aspect = (Math.atan2(-dzdx, dzdy) * 180) / Math.PI; // dy increases southwards
  aspect = (aspect + 360) % 360;
  return { slope, aspect };
}

/** Steepest slope in the surroundings of a point: like the reduction methods (Munter, Stop or Go, SLF), the
 *  steepest part of the slope within ~20 m of the track counts, not the (often flattened) track bed itself.
 *  Horn slope on the z13 grid (~6 m, baseline ~13 m ≈ the "20 × 20 m" of the methods) at the point and at
 *  8 points `r` metres around it; the steepest one with its aspect. Coarse elevation models tend to flatten
 *  steep terrain, so the check also flags slopes up to 5° below the limit as borderline. */
const ROCK = 60;
export async function slopeAround(lat: number, lon: number, r = 20): Promise<{ slope: number; aspect: number } | null> {
  const dLat = r / 111_320, dLon = r / (111_320 * Math.cos((lat * Math.PI) / 180));
  const pts: [number, number][] = [[lat, lon]];
  for (let k = 0; k < 8; k++) { const a = (k * Math.PI) / 4; pts.push([lat + Math.cos(a) * dLat, lon + Math.sin(a) * dLon]); }
  const res = await Promise.all(pts.map(([la, lo]) => slopeAt(la, lo, SLOPE_Z)));
  // Rock faces above ~60° hold little snow and are not release slopes (cf. runout.ts: release 30–60°) – the
  // steepest snow slope counts; only if everything around is rock, the point itself.
  let best: { slope: number; aspect: number } | null = null;
  for (const x of res) if (x && x.slope <= ROCK && (!best || x.slope > best.slope)) best = x;
  return best ?? res[0];
}

/** Elevations for many points (for routes without elevation data). */
export async function elevationsFor(points: LatLon[], z = 13): Promise<(number | null)[]> {
  return Promise.all(points.map((p) => elevationAt(p.lat, p.lon, z)));
}

export interface SlopeSample { d: number; slope: number; aspect: number; lat: number; lon: number; ele: number | null }
export interface SlopeStats { samples: SlopeSample[]; over30: number; over35: number; over40: number; max: number }

/** Slope angle (and aspect, elevation) along a line at fixed intervals. The slope is that of the terrain around
 *  the track (steepest within ~20 m, see slopeAround) – this is what matters for avalanches. */
export async function slopeAlong(points: (LatLon & { ele?: number | null })[], cum: number[], step = 25): Promise<SlopeStats> {
  const total = cum[cum.length - 1] ?? 0;
  const samples: SlopeSample[] = [];
  let j = 0;
  const tasks: Promise<void>[] = [];
  for (let d = 0; d <= total; d += step) {
    while (j < cum.length - 2 && cum[j + 1] < d) j++;
    const f = Math.max(0, Math.min(1, (d - cum[j]) / ((cum[j + 1] ?? cum[j]) - cum[j] || 1)));
    const a = points[j], b = points[j + 1] ?? a;
    const lat = a.lat + (b.lat - a.lat) * f, lon = a.lon + (b.lon - a.lon) * f;
    const ele = a.ele != null && b.ele != null ? a.ele + (b.ele - a.ele) * f : a.ele ?? b.ele ?? null;
    const idx = samples.length;
    samples.push({ d, slope: 0, aspect: 0, lat, lon, ele });
    tasks.push(slopeAround(lat, lon).then((r) => { samples[idx].slope = r?.slope ?? 0; samples[idx].aspect = r?.aspect ?? 0; }));
  }
  await Promise.all(tasks);
  // missing elevations from the terrain model
  const miss = samples.filter((x) => x.ele == null);
  if (miss.length) await Promise.all(miss.map(async (x) => { x.ele = await elevationAt(x.lat, x.lon); }));
  const share = (deg: number) => (samples.length ? samples.filter((s) => s.slope >= deg).length / samples.length : 0);
  return { samples, over30: share(30), over35: share(35), over40: share(40), max: samples.reduce((m, s) => Math.max(m, s.slope), 0) };
}

export function aspectName(deg: number): string {
  return ['N', 'NO', 'O', 'SO', 'S', 'SW', 'W', 'NW'][Math.round(deg / 45) % 8];
}

/** Terrain horizon around a point: elevation angle (degrees) of the surrounding terrain per azimuth – where the
 *  sun is lower than this, the point lies in the shadow of a ridge. Azimuths 45°–315° (everything the sun can
 *  reach in the Alps), distances 30 m – ~10 km on a logarithmic scale; near terrain from z12 (~13 m),
 *  far terrain from z10 (~50 m), earth curvature and refraction included. */
export interface Horizon { lat: number; lon: number; az0: number; step: number; h: Float32Array }
const R_EFF = 6_371_000 / 0.87; // effective earth radius with standard refraction

export async function horizonAt(lat: number, lon: number, ele0: number, az0 = 45, az1 = 315, step = 10): Promise<Horizon> {
  const n = Math.round((az1 - az0) / step) + 1;
  const h = new Float32Array(n);
  const kLat = 111_320, kLon = 111_320 * Math.cos((lat * Math.PI) / 180);
  const dists: number[] = [];
  for (let d = 30; d <= 10_000; d *= 1.14) dists.push(d);
  await Promise.all(Array.from({ length: n }, async (_, i) => {
    const az = ((az0 + i * step) * Math.PI) / 180;
    const sa = Math.sin(az), ca = Math.cos(az);
    const e = await Promise.all(dists.map((d) => elevationAt(lat + (ca * d) / kLat, lon + (sa * d) / kLon, d < 1500 ? 12 : 10)));
    let best = 0;
    e.forEach((z, k) => {
      if (z == null) return;
      const d = dists[k];
      const ang = (Math.atan2(z - (ele0 + 2) - (d * d) / (2 * R_EFF), d) * 180) / Math.PI;
      if (ang > best) best = ang;
    });
    h[i] = best;
  }));
  return { lat, lon, az0, step, h };
}

/** Horizons for points along a route, about every `spacing` metres (for the snow model). */
export async function horizonsAlong(samples: { d: number; lat: number; lon: number; ele: number | null }[], spacing = 500): Promise<Horizon[]> {
  const pick: typeof samples = [];
  for (const s of samples) if (s.ele != null && (!pick.length || s.d - pick[pick.length - 1].d >= spacing)) pick.push(s);
  return Promise.all(pick.map((s) => horizonAt(s.lat, s.lon, s.ele!)));
}
