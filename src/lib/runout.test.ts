import { describe, expect, it } from 'vitest';
import { computeRunout, alphaBeta, AB, ALPHA_LIKELY, ALPHA_MAX, FOREST_BRAKE, type DemGrid } from './runout';

const tan = (d: number) => Math.tan((d * Math.PI) / 180);

/** East-facing 35° slope (x < 60) above a flat valley floor at 1000 m, 10 m grid. */
function valley(W = 200, H = 60): DemGrid {
  const res = 10;
  const h = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) h[y * W + x] = x < 60 ? 1000 + (60 - x) * res * tan(35) : 1000;
  return { h, W, H, res };
}

describe('runout zones (alpha angle)', () => {
  it('reaches from the slope into the valley floor – shorter with 28° than with 22°', () => {
    const g = valley();
    const r = computeRunout(g, (s) => (s >= 30 ? 2 : 0));
    const row = 30;
    const at = (x: number) => r.cls[row * g.W + x];
    // slope height from the topmost release cell (x = 1) down to the valley floor
    const drop = 59 * 10 * tan(35);
    const reachLikely = 10 + drop / tan(ALPHA_LIKELY); // m from x = 1
    const reachMax = 10 + drop / tan(ALPHA_MAX);
    const xLikely = Math.floor(reachLikely / 10), xMax = Math.floor(reachMax / 10);
    expect(at(65)).toBe(2); // valley path directly below the slope
    expect(at(xLikely - 2)).toBe(2);
    expect(at(xLikely + 2)).toBe(1); // large avalanches only
    expect(at(xMax - 2)).toBe(1);
    expect(at(xMax + 2)).toBe(0); // out of reach
    expect(at(190)).toBe(0);
  });

  it('dense forest in the runout brakes small and medium avalanches, not large ones', () => {
    const g = valley();
    const rel = (s: number) => (s >= 30 ? 2 : 0) as 0 | 2;
    const forest = new Uint8Array(g.W * g.H);
    for (let y = 0; y < g.H; y++) for (let x = 62; x < g.W; x++) forest[y * g.W + x] = 1; // forest from x = 62 on the valley floor
    const open = computeRunout(g, rel), wood = computeRunout(g, rel, 1, 0, forest);
    const row = 30, reach = (r: typeof open, c: number) => { let x = 0; for (let i = 0; i < g.W; i++) if (r.cls[row * g.W + i] >= c) x = i; return x; };
    const drop = 59 * 10 * tan(35), energyAt62 = drop - (62 - 1) * 10 * tan(ALPHA_LIKELY);
    // in forest the energy line drops by tan(28°) + FOREST_BRAKE per metre
    const braked = 62 + Math.floor(energyAt62 / 10 / (tan(ALPHA_LIKELY) + FOREST_BRAKE));
    expect(reach(wood, 2)).toBeLessThan(reach(open, 2));
    expect(Math.abs(reach(wood, 2) - braked)).toBeLessThanOrEqual(2);
    expect(reach(wood, 1)).toBe(reach(open, 1)); // α 22°: no braking
  });

  it('reach does not depend on the grid direction (energy line over the straight-line distance)', () => {
    // plane falling towards (2, 1)/√5 – the direction in which 8-neighbour steps overstate the distance most (≈ 8 %)
    const W = 260, H = 260, res = 10, S0 = 600, h = new Float32Array(W * H);
    const along = (x: number, y: number) => ((2 * x + y) / Math.sqrt(5)) * res;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const d = along(x, y); h[y * W + x] = 1000 + Math.max(0, S0 - d) * tan(35); }
    const r = computeRunout({ h, W, H, res }, (sl) => (sl >= 30 ? 2 : 0));
    let far = 0;
    for (let i = 0; i < W * H; i++) if (r.cls[i] === 2) far = Math.max(far, along(i % W, (i / W) | 0));
    const expected = (S0 * tan(35)) / tan(ALPHA_LIKELY); // from the corner (0, 0), the highest release cell
    expect(far).toBeGreaterThan(expected * 0.98);
    expect(far).toBeLessThan(expected + 2 * res);
  });

  it('no critical slope (e.g. level 2) means no runout zone', () => {
    const g = valley();
    const r = computeRunout(g, () => 0);
    expect(r.cls.some((v) => v > 0)).toBe(false);
  });

  it('borderline slopes only yield borderline, no avoid zone', () => {
    const g = valley();
    const r = computeRunout(g, (s) => (s >= 30 ? 1 : 0));
    expect(r.cls[30 * g.W + 65]).toBe(1);
    expect(r.cls.some((v) => v === 2)).toBe(false);
  });

  it('the avalanche does not reach behind a ridge', () => {
    // As above, but a 28° steep ridge between x = 64 and 100 (not a release area itself), crest at x = 82
    const make = (hill: boolean) => {
      const g = valley();
      if (hill) for (let y = 0; y < g.H; y++) for (let x = 64; x <= 100; x++) g.h[y * g.W + x] = 1000 + (18 - Math.abs(x - 82)) * 10 * tan(28);
      return { g, r: computeRunout(g, (s) => (s >= 30 ? 2 : 0)) };
    };
    const open = make(false), ridge = make(true);
    expect(open.r.cls[30 * open.g.W + 98]).toBe(1); // without ridge: large avalanches reach this far
    expect(ridge.r.cls[30 * ridge.g.W + 98]).toBe(0); // sheltered behind it
    expect(ridge.r.cls[30 * ridge.g.W + 66]).toBe(2); // still exposed in front of the ridge
  });

  it('is fast enough for a map window (800 × 800 cells)', () => {
    const W = 800, H = 800, res = 13;
    const h = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) h[y * W + x] = 1500 + 400 * Math.sin(x / 60) * Math.cos(y / 75) + 2 * (x % 7);
    const t0 = performance.now();
    computeRunout({ h, W, H, res }, (s) => (s >= 35 ? 2 : s >= 30 ? 1 : 0));
    expect(performance.now() - t0).toBeLessThan(4000);
  });
});

describe('alpha-beta model', () => {
  const g = valley(400, 60);
  const r = computeRunout(g, (sl) => (sl >= 30 ? 2 : 0));
  const row = 30, cell = (x: number) => row * g.W + x;

  it('derives β from the 10° point and α from the Austrian regression', () => {
    const ab = alphaBeta(g, r.dirLarge!, r.release, cell(100))!;
    expect(ab).not.toBeNull();
    // β point at the foot of the 35° slope
    expect(ab.sBeta).toBeGreaterThan(550);
    expect(ab.sBeta).toBeLessThan(640);
    expect(ab.beta).toBeGreaterThan(33);
    expect(ab.beta).toBeLessThan(35.5);
    // concave profile → z'' > 0 → α below the plain regression line
    expect(ab.alpha).toBeLessThan(AB.k1 * ab.beta + AB.k4);
    expect(ab.alpha).toBeGreaterThan(15);
    // the α point is where the line from the top at α meets the valley floor
    const top = g.h[cell(1)], drop = top - 1000;
    expect(ab.sAlpha!).toBeCloseTo(drop / Math.tan((ab.alpha * Math.PI) / 180), -1);
    expect(ab.sAlphaLong!).toBeGreaterThan(ab.sAlpha!);
    expect(ab.inTrack).toBe(false);
    // consistent verdict: the spot is reached exactly when its angle from the top is at least α
    expect(ab.theta >= ab.alpha).toBe(ab.sSpot <= ab.sAlpha!);
  });

  it('flags spots above the β point and skips spots inside the release area', () => {
    expect(alphaBeta(g, r.dirLarge!, r.release, cell(30))).toBeNull();
    expect(alphaBeta(g, r.dirLarge!, r.release, cell(2))).toBeNull();
  });
});
