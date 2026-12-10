// Avalanche runout zones: which spots could an avalanche from a critical slope reach?
//
// Simplified alpha-angle model (α angle, "energy line") as in Flow-Py/AutoATES:
//  1. Release areas: cells with a 30–60° slope angle that are critical today according to the avalanche bulletin
//     (reduction method + core zones) – only from effective level 3, since only then, per Munter, the whole slope and its surroundings count.
//  2. Spread downhill from there. The energy line starts at the release point and drops by tan(α) per metre of
//     horizontal distance from it. As long as it lies above the terrain, the avalanche can reach the cell.
//     Downhill it follows the terrain in every direction; on flat/uphill ground it only continues straight on (±45°).
//  3. α = 28° ≈ reach of typical slab avalanches → "meiden"; α = 22° ≈ large avalanches → "Grenzbereich".
//
// Forest: the classifier (slope worker) rates release cells inside dense forest (canopy height map, OpenStreetMap
// where missing) at most as 1 – dense forest prevents regular slab releases, but large avalanches from above run
// through it. Dense forest also brakes small and medium avalanches: in the α 28° spread every metre through dense
// forest costs extra energy as if α were ≈ 5° steeper (FOREST_BRAKE; field data show slab avalanches in forest stop
// after short distances, cf. Teich et al. 2012, Flow-Py forest module). Large avalanches (α 22°) are not braked –
// they break through forest. Snowpack and avalanche size are not modelled. The result is a guide, not a hazard map.

export const ALPHA_LIKELY = 28;
export const ALPHA_MAX = 22;
const MIN_DROP = 15; // m: ignore small embankments
const REL_MIN = 30, REL_MAX = 60;
/** Extra drop of the α 28° energy line per metre through dense forest: tan(33°) − tan(28°) */
export const FOREST_BRAKE = Math.tan((33 * Math.PI) / 180) - Math.tan((ALPHA_LIKELY * Math.PI) / 180);

export interface DemGrid { h: Float32Array; W: number; H: number; res: number }
/** Rating of a potential release cell: 0 = no, 1 = borderline slope, 2 = slope to avoid (effective level ≥ 3 in each case). */
export type ReleaseClassifier = (slopeDeg: number, ele: number, aspectDeg: number, i: number) => 0 | 1 | 2;

export interface RunoutResult {
  /** 0 = not reachable, 1 = borderline (large avalanches), 2 = runout zone of a slope to be avoided today */
  cls: Uint8Array;
  /** Index of the release cell the relevant avalanche comes from (−1 = none) */
  src: Int32Array;
  slope: Float32Array;
  aspect: Float32Array;
  /** Release class per cell as given by the classifier (0 = no release cell) */
  release: Uint8Array;
}

const DX = [0, 1, 1, 1, 0, -1, -1, -1];
const DY = [-1, -1, 0, 1, 1, 1, 0, -1];

/** Slope angle (degrees) and aspect (degrees, 0 = north) per cell using Horn's method. */
export function slopeAspect(g: DemGrid): { slope: Float32Array; aspect: Float32Array } {
  const { h, W, H, res } = g;
  const slope = new Float32Array(W * H), aspect = new Float32Array(W * H);
  const r8 = 8 * res;
  for (let y = 0; y < H; y++) {
    const y0 = y > 0 ? y - 1 : y, y2 = y < H - 1 ? y + 1 : y;
    for (let x = 0; x < W; x++) {
      const x0 = x > 0 ? x - 1 : x, x2 = x < W - 1 ? x + 1 : x;
      const a = h[y0 * W + x0], b = h[y0 * W + x], c = h[y0 * W + x2];
      const d = h[y * W + x0], f = h[y * W + x2];
      const gg = h[y2 * W + x0], hh = h[y2 * W + x], ii = h[y2 * W + x2];
      const dzdx = (c + 2 * f + ii - (a + 2 * d + gg)) / r8;
      const dzdy = (gg + 2 * hh + ii - (a + 2 * b + c)) / r8;
      const i = y * W + x;
      slope[i] = (Math.atan(Math.hypot(dzdx, dzdy)) * 180) / Math.PI;
      aspect[i] = ((Math.atan2(-dzdx, dzdy) * 180) / Math.PI + 360) % 360;
    }
  }
  return { slope, aspect };
}

/** Max-heap over (energy, cell) – compact in typed arrays. */
class Heap {
  private k = new Float64Array(1024);
  private v = new Int32Array(1024);
  n = 0;
  push(key: number, val: number) {
    if (this.n === this.k.length) {
      const k = new Float64Array(this.n * 2); k.set(this.k); this.k = k;
      const v = new Int32Array(this.n * 2); v.set(this.v); this.v = v;
    }
    let i = this.n++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.k[p] >= key) break;
      this.k[i] = this.k[p]; this.v[i] = this.v[p]; i = p;
    }
    this.k[i] = key; this.v[i] = val;
  }
  /** Returns the cell; the key is then in `top`. */
  top = 0;
  pop(): number {
    const val = this.v[0];
    this.top = this.k[0];
    const lk = this.k[--this.n], lv = this.v[this.n];
    let i = 0;
    for (;;) {
      let c = 2 * i + 1;
      if (c >= this.n) break;
      if (c + 1 < this.n && this.k[c + 1] > this.k[c]) c++;
      if (this.k[c] <= lk) break;
      this.k[i] = this.k[c]; this.v[i] = this.v[c]; i = c;
    }
    this.k[i] = lk; this.v[i] = lv;
    return val;
  }
}

/** Spreads the energy line from all release cells with code ≥ minCode. Returns the energy height per cell (−∞ = not reached) and the source. */
function spread(g: DemGrid, release: Uint8Array, minCode: number, alphaDeg: number, brake?: Uint8Array) {
  const { h, W, H, res } = g;
  const N = W * H;
  const E = new Float64Array(N).fill(-Infinity); // 64-bit like the heap keys (otherwise rounding errors when comparing)
  const src = new Int32Array(N).fill(-1);
  const dir = new Int8Array(N).fill(-1);
  // forest braking accumulated along the path (m of energy height)
  const loss = brake ? new Float64Array(N) : null;
  const t = Math.tan((alphaDeg * Math.PI) / 180), rt = res * t;
  const extra = [res * FOREST_BRAKE, res * Math.SQRT2 * FOREST_BRAKE];
  const heap = new Heap();
  for (let i = 0; i < N; i++) if (release[i] >= minCode) { E[i] = h[i]; src[i] = i; heap.push(h[i], i); }
  while (heap.n) {
    const i = heap.pop();
    const e = heap.top;
    if (e < E[i]) continue;
    const x = i % W, y = (i / W) | 0, zi = h[i], di = dir[i], si = src[i], sx = si % W, sy = (si / W) | 0, hs = h[si];
    for (let k = 0; k < 8; k++) {
      const nx = x + DX[k], ny = y + DY[k];
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const n = ny * W + nx;
      // energy line from the release cell over the horizontal straight-line distance (the classic α-angle geometry;
      // summing 8-neighbour steps would overstate the travel length by up to 8 % and shorten the reach)
      const ln = loss ? loss[i] + (brake![n] ? extra[k & 1] : 0) : 0;
      const dx = nx - sx, dy = ny - sy, en = hs - Math.sqrt(dx * dx + dy * dy) * rt - ln;
      if (en <= h[n] || en <= E[n]) continue;
      // Downhill in every direction; flat or uphill (opposite slope) only onwards in the flow direction
      if (h[n] >= zi) { if (di < 0) continue; const dd = Math.abs(k - di); if (Math.min(dd, 8 - dd) > 1) continue; }
      E[n] = en; src[n] = si; dir[n] = k;
      if (loss) loss[n] = ln;
      heap.push(en, n);
    }
  }
  return { E, src };
}

/** `slopeBias`: degrees added to the slopes of this grid (calibration to the z13 reference, see slopeGrid.ts).
 *  `largeFrom`: lowest release class that also feeds the runout of large avalanches (α 22°) – 1 by default; the
 *  bulletin-independent terrain map uses 2, so steep forest only shows as such and does not hatch whole valleys.
 *  `forest`: dense-forest mask (1 = dense forest) – brakes the α 28° runout (FOREST_BRAKE). */
export function computeRunout(g: DemGrid, classify: ReleaseClassifier, largeFrom: 1 | 2 = 1, slopeBias = 0, forest?: Uint8Array): RunoutResult {
  const { h, W, H } = g;
  const N = W * H;
  const { slope, aspect } = slopeAspect(g);
  // coarse grids flatten steep terrain: shift to the z13 reference scale (src/lib/slopeGrid.ts)
  if (slopeBias) for (let i = 0; i < N; i++) if (slope[i] > 5) slope[i] += slopeBias;
  // Determine release cells; isolated steep pixels (embankments, measurement noise) don't count
  const steep = new Uint8Array(N);
  for (let i = 0; i < N; i++) steep[i] = slope[i] >= REL_MIN && slope[i] <= REL_MAX ? 1 : 0;
  const release = new Uint8Array(N);
  let any = 0;
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const i = y * W + x;
    if (!steep[i]) continue;
    let nb = 0;
    for (let k = 0; k < 8; k++) nb += steep[i + DY[k] * W + DX[k]];
    if (nb < 3) continue;
    const c = classify(slope[i], h[i], aspect[i], i);
    if (c) { release[i] = c; any |= c; }
  }
  const cls = new Uint8Array(N);
  const src = new Int32Array(N).fill(-1);
  if (!any) return { cls, src, slope, aspect, release };
  const mark = (r: { E: Float64Array; src: Int32Array }, value: 1 | 2) => {
    for (let i = 0; i < N; i++) {
      if (cls[i] >= value || r.src[i] < 0) continue;
      if (h[r.src[i]] - h[i] < MIN_DROP && r.src[i] !== i) continue;
      cls[i] = value; src[i] = r.src[i];
    }
  };
  if (any & 2) mark(spread(g, release, 2, ALPHA_LIKELY, forest), 2);
  mark(spread(g, release, largeFrom, ALPHA_MAX), 1);
  return { cls, src, slope, aspect, release };
}
