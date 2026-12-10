// Forest and surface for the avalanche check.
//  - Forest density: canopy height map tiles (below, scripts/build-forest.mjs); OpenStreetMap landcover (class "wood" in
//    the OpenMapTiles vector tiles of OpenFreeMap) only where those tiles are missing. In dense forest slab avalanches
//    rarely release (trees anchor the snowpack and break up the slab), so a slope that is too steep by the reduction
//    method is shown paler and reported separately, release areas only count for large avalanches (AutoATES / Flow-Py),
//    and small avalanches are braked in the runout. Forest never makes a slope "unkritisch".
//  - Surface (meadow, rock, scree, scrub, glacier) from the OpenStreetMap landcover subclasses: gliding snow on smooth
//    ground, location info.

/** Even-odd scanline fill of one (multi)polygon given as rings in pixel coordinates; sets covered pixel centres to 1. */
export function fillRings(mask: Uint8Array, W: number, H: number, rings: [number, number][][]): void {
  let y0 = Infinity, y1 = -Infinity;
  for (const r of rings) for (const p of r) { if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; }
  const rStart = Math.max(0, Math.floor(y0)), rEnd = Math.min(H - 1, Math.ceil(y1));
  const xs: number[] = [];
  for (let row = rStart; row <= rEnd; row++) {
    const yc = row + 0.5;
    xs.length = 0;
    for (const r of rings) {
      for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
        const [xa, ya] = r[j], [xb, yb] = r[i];
        if ((ya <= yc && yb > yc) || (yb <= yc && ya > yc)) xs.push(xa + ((yc - ya) * (xb - xa)) / (yb - ya));
      }
    }
    if (xs.length < 2) continue;
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const from = Math.max(0, Math.ceil(xs[k] - 0.5)), to = Math.min(W - 1, Math.floor(xs[k + 1] - 0.5));
      for (let x = from; x <= to; x++) mask[row * W + x] = 1;
    }
  }
}

/** The part of a vector tile layer that is needed here (structurally compatible with @mapbox/vector-tile). */
export interface LandcoverLayer {
  length: number;
  extent: number;
  feature(i: number): { type: number; properties: Record<string, unknown>; loadGeometry(): { x: number; y: number }[][] };
}

/** Forest mask (size × size) for the raster tile z/x/y from the landcover layer of the vector tile zv/vx/vy (zv ≤ z;
 *  deeper raster zooms use a section of the coarser vector tile). */
export function forestMask(layer: LandcoverLayer | undefined, size: number, z: number, x: number, y: number, zv: number, vx: number, vy: number): Uint8Array {
  const mask = new Uint8Array(size * size);
  if (!layer) return mask;
  const k = 2 ** (z - zv), offX = x - vx * k, offY = y - vy * k, ext = layer.extent || 4096;
  for (let i = 0; i < layer.length; i++) {
    const f = layer.feature(i);
    if (f.type !== 3 || f.properties.class !== 'wood') continue;
    const rings = f.loadGeometry().map((r) => r.map((p) => [((p.x / ext) * k - offX) * size, ((p.y / ext) * k - offY) * size] as [number, number]));
    fillRings(mask, size, size, rings);
  }
  return mask;
}

// ---------- Forest density from the canopy height map (public/data/forest, scripts/build-forest.mjs) ----------
// Meta & WRI Global Canopy Height Map v2 (10 m) → 4 classes per ≈ 13 m pixel. Only dense forest counts as forest
// for the avalanche check; open forest, clearings, dwarf pine and young growth are treated as open terrain.

export const COVER_OPEN = 0, COVER_LOW = 1, COVER_SPARSE = 2, COVER_DENSE = 3;
/** Zoom and pixel size of the class tiles */
export const COVER_Z = 11, COVER_SIZE = 1024;
export type CoverClass = 0 | 1 | 2 | 3;
/** RGBA per class in the PNG palette: open fully transparent, the others opaque with distinct red channels. */
export const COVER_PALETTE: readonly (readonly [number, number, number, number])[] = [[0, 0, 0, 0], [176, 168, 72, 255], [104, 170, 96, 255], [28, 104, 58, 255]];

/** RGBA of a decoded class tile → class per pixel (palette: transparent, then red channel 176 / 104 / 28). */
export function decodeCover(rgba: Uint8ClampedArray | Uint8Array): Uint8Array {
  const out = new Uint8Array(rgba.length / 4);
  for (let i = 0; i < out.length; i++) {
    const r = rgba[i * 4], a = rgba[i * 4 + 3];
    out[i] = a < 128 ? COVER_OPEN : r >= 140 ? COVER_LOW : r >= 66 ? COVER_SPARSE : COVER_DENSE;
  }
  return out;
}

/** Cuts the square [x0, x0 + sub) × [y0, y0 + sub) out of a class tile (S × S) and resamples it to size × size.
 *  Enlarging: nearest neighbour. Shrinking: per block the value at the lower quartile – a block only counts as dense
 *  forest if at least three quarters of it are (conservative: a clearing is not averaged away). */
export function cutCover(src: Uint8Array, S: number, x0: number, y0: number, sub: number, size: number): Uint8Array {
  const out = new Uint8Array(size * size);
  if (sub <= size) {
    const k = sub / size;
    for (let y = 0; y < size; y++) {
      const row = (y0 + Math.floor(y * k)) * S + x0;
      for (let x = 0; x < size; x++) out[y * size + x] = src[row + Math.floor(x * k)];
    }
    return out;
  }
  const f = Math.round(sub / size), n = f * f, rank = Math.floor(n / 4), cnt = [0, 0, 0, 0];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      cnt[0] = cnt[1] = cnt[2] = cnt[3] = 0;
      for (let j = 0; j < f; j++) { const row = (y0 + y * f + j) * S + x0 + x * f; for (let i = 0; i < f; i++) cnt[src[row + i]]++; }
      let c = 0, acc = cnt[0];
      while (acc <= rank && c < 3) acc += cnt[++c];
      out[y * size + x] = c;
    }
  }
  return out;
}

// ---------- Surface from OpenStreetMap landcover (OpenMapTiles class/subclass) ----------

/** Surface at a spot: matters for gliding snow (smooth meadows and rock slabs) and for the anchoring of thin snowpacks. */
export type Ground = 'glacier' | 'rock' | 'scree' | 'scrub' | 'meadow' | 'wetland' | 'forest';
const GROUND: Record<string, Ground> = {
  'ice/glacier': 'glacier', 'rock/bare_rock': 'rock', 'rock/scree': 'scree', 'sand/sand': 'scree',
  'grass/scrub': 'scrub', 'grass/heath': 'scrub', 'grass/meadow': 'meadow', 'grass/grassland': 'meadow', 'grass/grass': 'meadow',
  'grass/fell': 'meadow', 'farmland/farmland': 'meadow', 'wetland/wetland': 'wetland', 'wood/forest': 'forest', 'wood/wood': 'forest',
};
/** On overlapping areas the more specific surface wins (glacier over rock over scrub over meadow …). */
const GROUND_RANK: Ground[] = ['glacier', 'rock', 'scree', 'scrub', 'wetland', 'meadow', 'forest'];
/** Surfaces on which the whole snowpack can glide (gliding snow): smooth grass and rock slabs. */
export const SMOOTH_GROUND: ReadonlySet<Ground> = new Set<Ground>(['meadow', 'rock']);

/** Surface at (fx, fy) ∈ [0, 1)² of the vector tile's landcover layer; null if nothing is mapped there. */
export function groundAt(layer: LandcoverLayer | undefined, fx: number, fy: number): Ground | null {
  if (!layer) return null;
  const ext = layer.extent || 4096, px = fx * ext, py = fy * ext;
  let best: Ground | null = null;
  for (let i = 0; i < layer.length; i++) {
    const f = layer.feature(i);
    if (f.type !== 3) continue;
    const g = GROUND[`${f.properties.class}/${f.properties.subclass}`];
    if (!g || (best && GROUND_RANK.indexOf(g) >= GROUND_RANK.indexOf(best))) continue;
    // even-odd over all rings (outer rings and holes)
    let inside = false;
    for (const r of f.loadGeometry()) {
      for (let a = 0, b = r.length - 1; a < r.length; b = a++) {
        if ((r[a].y > py) !== (r[b].y > py) && px < ((r[b].x - r[a].x) * (py - r[a].y)) / (r[b].y - r[a].y) + r[a].x) inside = !inside;
      }
    }
    if (inside) best = g;
  }
  return best;
}
