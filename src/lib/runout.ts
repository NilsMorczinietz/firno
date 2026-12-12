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
  /** Flow direction (index into DX/DY) by which each cell was reached, per spread: α 28° and α 22° (−1 = start or not reached).
   *  Following it backwards from a cell gives the modelled avalanche path (see alphaBeta). */
  dirLikely?: Int8Array;
  dirLarge?: Int8Array;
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
  return { E, src, dir };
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
  let dirLikely: Int8Array | undefined;
  if (any & 2) { const r = spread(g, release, 2, ALPHA_LIKELY, forest); mark(r, 2); dirLikely = r.dir; }
  const large = spread(g, release, largeFrom, ALPHA_MAX);
  mark(large, 1);
  return { cls, src, slope, aspect, release, dirLikely, dirLarge: large.dir };
}

// ---------- Statistical alpha-beta model (context only) ----------
//
// Lied & Bakkehøi (1980): the extreme runout of a path follows from its geometry. β = angle from the top of the path to
// the β point (where the profile first falls below 10°), α = runout angle (top → farthest runout). Coefficients: the
// Austrian calibration shipped with AvaFrame com2AB (BFW/University of Innsbruck, EUPL-1.2; standard set):
//   α = k1·β + k2·z'' + k4 ± SD,  k1 = 1.05, k2 = −3130 m, k4 = −2.38°, SD = 1.25°
// z'' = second derivative of a quadratic fit z(s) of the whole profile. β point as in AvaFrame: the next 30 m must stay
// below 10° too (dsMin). The profile is the path of the runout model (energy-line spread) from the release cell to the
// spot, continued straight on beyond it to the valley floor. firno shows the result as context next to the α 22°/28°
// zones; it never changes them.

export const AB = { k1: 1.05, k2: -3130, k4: -2.38, sd: 1.25, beta: 10, dsMin: 30 } as const;

export interface AlphaBeta {
  /** degrees */
  alpha: number; beta: number; sd: number;
  /** horizontal distance along the path from the top (m): spot, β point, α point, α − 1 SD point (null = beyond the profile) */
  sSpot: number; sBeta: number; sAlpha: number | null; sAlphaLong: number | null;
  /** angle from the top to the spot along the path (degrees) */
  theta: number;
  /** spot lies above the β point, i.e. still in the track */
  inTrack: boolean;
}

const deg = (r: number) => (r * 180) / Math.PI;

/** Quadratic least-squares fit z = a·s² + b·s + c → returns 2a (z''). */
function curvature(s: number[], z: number[]): number {
  let n = 0, s1 = 0, s2 = 0, s3 = 0, s4 = 0, z0 = 0, z1 = 0, z2 = 0;
  for (let i = 0; i < s.length; i++) { const x = s[i], x2 = x * x; n++; s1 += x; s2 += x2; s3 += x2 * x; s4 += x2 * x2; z0 += z[i]; z1 += x * z[i]; z2 += x2 * z[i]; }
  // normal equations [s4 s3 s2; s3 s2 s1; s2 s1 n]·[a b c] = [z2 z1 z0], Cramer's rule for a
  const det = (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, k: number) => a * (e * k - f * h) - b * (d * k - f * g) + c * (d * h - e * g);
  const D = det(s4, s3, s2, s3, s2, s1, s2, s1, n);
  if (!D) return 0;
  return (2 * det(z2, s3, s2, z1, s2, s1, z0, s1, n)) / D;
}

/** Alpha-beta assessment of `spot` (cell index) along the path given by `dir` (from computeRunout). null if there is no
 *  usable path (spot in the release area, too short, no flat runout within the grid). */
export function alphaBeta(g: DemGrid, dir: Int8Array, release: Uint8Array, spot: number, maxExtension = 3000): AlphaBeta | null {
  const { h, W, H, res } = g;
  if (dir[spot] < 0) return null;
  // 1. Path back to the release cell
  const chain = [spot];
  for (let c = spot, k = 0; k < 20000; k++) {
    const d = dir[c];
    if (d < 0) break;
    c = c - DX[d] - DY[d] * W;
    chain.push(c);
  }
  chain.reverse();
  if (chain.length < 4) return null;
  const xs: number[] = [], ys: number[] = [];
  for (const c of chain) { xs.push(c % W); ys.push((c / W) | 0); }
  // 2. Continue straight on beyond the spot (direction of the last ≈ 100 m) until the terrain rises again
  const n0 = chain.length - 1, back = Math.max(0, n0 - Math.max(2, Math.round(100 / res)));
  let vx = xs[n0] - xs[back], vy = ys[n0] - ys[back];
  const vl = Math.hypot(vx, vy) || 1; vx /= vl; vy /= vl;
  let zMin = h[spot];
  for (let t = 1; t * res <= maxExtension; t++) {
    const x = Math.round(xs[n0] + vx * t), y = Math.round(ys[n0] + vy * t);
    if (x < 0 || y < 0 || x >= W || y >= H) break;
    if (x === xs[xs.length - 1] && y === ys[ys.length - 1]) continue;
    const z = h[y * W + x];
    xs.push(x); ys.push(y);
    if (z < zMin) zMin = z;
    else if (z > zMin + 10) break; // counter slope reached
  }
  // 3. Profile (s horizontal along the path, z)
  const s = [0], z = [h[chain[0]]];
  for (let i = 1; i < xs.length; i++) { s.push(s[i - 1] + Math.hypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1]) * res); z.push(h[ys[i] * W + xs[i]]); }
  // split point: where the path leaves the release area (the β point is searched below it)
  let split = chain.findIndex((c) => !release[c]);
  if (split < 0) return null;
  split = Math.max(1, split);
  // 4. β point: first point below 10° from which at least dsMin metres stay below 10°
  const flat = (i: number) => deg(Math.atan2(z[i - 1] - z[i], s[i] - s[i - 1])) <= AB.beta;
  let kb = -1;
  for (let i = split; i < s.length && kb < 0; i++) {
    if (!flat(i)) continue;
    let j = i;
    while (j + 1 < s.length && flat(j + 1) && s[j] - s[i - 1] < AB.dsMin) j++;
    if (s[j] - s[i - 1] >= AB.dsMin) kb = i;
  }
  if (kb < 0) return null;
  const beta = deg(Math.atan2(z[0] - z[kb], s[kb]));
  const alpha = AB.k1 * beta + AB.k2 * curvature(s, z) + AB.k4;
  // 5. Where the line from the top at angle a meets the terrain (first crossing below the split point)
  const reach = (a: number): number | null => {
    const t = Math.tan((a * Math.PI) / 180);
    for (let i = Math.max(1, split); i < s.length; i++) {
      const d0 = z[0] - t * s[i - 1] - z[i - 1], d1 = z[0] - t * s[i] - z[i];
      if (d0 > 0 && d1 <= 0) return s[i - 1] + ((s[i] - s[i - 1]) * d0) / (d0 - d1);
    }
    return null;
  };
  const sSpot = s[n0];
  return {
    alpha, beta, sd: AB.sd, sSpot, sBeta: s[kb], sAlpha: reach(alpha), sAlphaLong: reach(alpha - AB.sd),
    theta: deg(Math.atan2(z[0] - z[n0], sSpot)), inTrack: n0 < kb,
  };
}
