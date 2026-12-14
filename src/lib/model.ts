// Personal walking-time model.
// Basis: DIN 33466 (DAV formula). From it firno learns your factor per gradient class
// (actual time / DIN time) and a surcharge per condition (snow-free, winter path, deep snow).
// Sparse data is "shrunk" towards the formula or default values (Bayesian-style smoothing).
// Pauses: short stops are a share of the walking time; rests (≥ 10 min, see REST_MIN_S) can be planned at a place
// with a fixed duration. Without planned rests the learned share of all pauses is used, so rests are covered on average.

import { NBINS, type BinAgg, type Segment } from './analysis';

export const CONDITIONS = [
  { id: 'schneefrei', label: 'Schneefrei', prior: 1.0, help: 'Trockener oder nasser Weg ohne geschlossene Schneedecke.' },
  { id: 'winterweg', label: 'Winterweg', prior: 1.2, help: 'Geräumter, gewalzter oder gut gespurter Winterweg.' },
  { id: 'tiefschnee', label: 'Tiefschnee', prior: 1.65, help: 'Unverspurter Schnee, Spurarbeit oder Schneeschuhe.' },
] as const;
export type Condition = (typeof CONDITIONS)[number]['id'];

export const ACTIVITIES = [
  { id: 'wandern', label: 'Wandern' },
  { id: 'schneeschuh', label: 'Schneeschuh' },
  { id: 'skitour', label: 'Skitour' },
] as const;
export type Activity = (typeof ACTIVITIES)[number]['id'];

export interface ModelTrack {
  id: string;
  name?: string;
  condition: Condition;
  activity: Activity;
  bins: BinAgg[];
  movingTime: number | null;
  pauseTime: number | null;
  /** pause time in rests of ≥ 10 min; undefined/null = not known (older import) */
  restTime?: number | null;
}

export interface Model {
  binFactor: number[]; // per gradient class
  binWeight: number[]; // DIN seconds of data per class
  condFactor: Record<Condition, number>;
  condCount: Record<Condition, number>;
  /** all pauses / walking time – used when no rests are planned */
  pauseRatio: number;
  /** short stops (< 10 min) / walking time – used next to planned rests */
  shortPauseRatio: number;
  /** tours the pause shares were learned from (all pauses / short stops) */
  pauseTracks: number;
  shortPauseTracks: number;
  globalFactor: number;
  sigma: number; // spread (log) for the range
  sigmaFromData: boolean;
  nTracks: number;
  activity: Activity | 'alle';
  activityFallback: boolean;
  loo: { id: string; name?: string; actual: number; predicted: number }[];
}

const K_BIN = 1500; // prior weight (DIN seconds) per class
const K_GLOBAL = 2400;
const K_COND = 3600;
/** Default pause shares without own tours, and their prior weight (in tours) */
export const PAUSE_PRIOR = 0.12;
export const SHORT_PAUSE_PRIOR = 0.06;
const K_PAUSE = 2;

function sum(a: number[]) { return a.reduce((x, y) => x + y, 0); }
function median(a: number[]): number {
  const s = [...a].sort((x, y) => x - y), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
/** Median share, shrunk towards `prior` with the weight of K_PAUSE tours, capped at `max`. */
function shrunkShare(ratios: number[], prior: number, max: number): number {
  if (!ratios.length) return prior;
  return Math.min(max, (median(ratios) * ratios.length + prior * K_PAUSE) / (ratios.length + K_PAUSE));
}

export function fitModel(all: ModelTrack[], activity?: Activity, withLoo = true): Model {
  let tracks = all.filter((t) => t.bins.some((b) => b.act > 0));
  let usedActivity: Activity | 'alle' = 'alle';
  let activityFallback = false;
  if (activity) {
    const same = tracks.filter((t) => t.activity === activity);
    if (same.length >= 3) { tracks = same; usedActivity = activity; }
    else activityFallback = tracks.length > 0;
  }

  const condFactor = Object.fromEntries(CONDITIONS.map((c) => [c.id, c.prior])) as Record<Condition, number>;
  const condCount = Object.fromEntries(CONDITIONS.map((c) => [c.id, 0])) as Record<Condition, number>;
  for (const t of tracks) condCount[t.condition]++;

  let binFactor = new Array(NBINS).fill(1);
  let globalFactor = 1;
  const binWeight = new Array(NBINS).fill(0);

  for (let iter = 0; iter < 6; iter++) {
    // 1) global factor
    let act = 0, din = 0;
    for (const t of tracks) for (const b of t.bins) { act += b.act; din += b.din * condFactor[t.condition]; }
    globalFactor = (act + K_GLOBAL * 1) / (din + K_GLOBAL);
    // 2) class factors
    binFactor = binFactor.map((_, i) => {
      let a = 0, d = 0;
      for (const t of tracks) { a += t.bins[i].act; d += t.bins[i].din * condFactor[t.condition]; }
      binWeight[i] = d;
      return (a + K_BIN * globalFactor) / (d + K_BIN);
    });
    // 3) condition factors (reference snow-free stays close to 1)
    for (const c of CONDITIONS) {
      let a = 0, p = 0;
      for (const t of tracks) {
        if (t.condition !== c.id) continue;
        for (let i = 0; i < NBINS; i++) { a += t.bins[i].act; p += t.bins[i].din * binFactor[i]; }
      }
      condFactor[c.id] = (a + K_COND * c.prior) / (p + K_COND);
    }
  }

  // Pause shares (median per tour, tours with at least 30 min walking time)
  const timed = tracks.filter((t) => t.movingTime && t.pauseTime != null && t.movingTime > 1800);
  const pauseRatio = shrunkShare(timed.map((t) => t.pauseTime! / t.movingTime!), PAUSE_PRIOR, 0.6);
  const split = timed.filter((t) => t.restTime != null);
  const shortPauseRatio = Math.min(pauseRatio, shrunkShare(split.map((t) => Math.max(0, t.pauseTime! - t.restTime!) / t.movingTime!), SHORT_PAUSE_PRIOR, 0.3));

  const model: Model = {
    binFactor, binWeight, condFactor, condCount, pauseRatio, shortPauseRatio, pauseTracks: timed.length, shortPauseTracks: split.length, globalFactor,
    sigma: 0.15, sigmaFromData: false, nTracks: tracks.length, activity: usedActivity, activityFallback, loo: [],
  };

  // Cross-validation: predict each tour from the others
  if (withLoo && tracks.length >= 4) {
    const logs: number[] = [];
    for (const t of tracks) {
      const actual = sum(t.bins.map((b) => b.act));
      if (actual < 1200) continue;
      const m = fitModel(tracks.filter((x) => x !== t), undefined, false);
      const predicted = predictBins(m, t.bins, t.condition);
      if (predicted <= 0) continue;
      logs.push(Math.log(actual / predicted));
      model.loo.push({ id: t.id, name: t.name, actual, predicted });
    }
    if (logs.length >= 3) {
      const mean = sum(logs) / logs.length;
      const sd = Math.sqrt(sum(logs.map((l) => (l - mean) ** 2)) / (logs.length - 1));
      model.sigma = Math.max(0.05, Math.min(0.4, Math.sqrt(sd ** 2 + mean ** 2)));
      model.sigmaFromData = true;
    }
  }
  return model;
}

function predictBins(m: Model, bins: BinAgg[], cond: Condition): number {
  let s = 0;
  for (let i = 0; i < NBINS; i++) s += bins[i].din * m.binFactor[i];
  return s * m.condFactor[cond];
}

/** Rest at a distance along the route (metres) with its duration (seconds). */
export interface RestAt { d: number; sec: number; id?: string; label?: string }
/** How pauses enter a prediction. ratio: share of short stops in the walking time (null = learned automatically). */
export interface PauseOptions { ratio?: number | null; rests?: RestAt[] }

export interface Prediction {
  moving: number;
  /** all pauses = short stops + rests */
  pause: number;
  /** short stops (share of the walking time) */
  shortPause: number;
  /** planned rests (fixed durations) */
  rest: number;
  /** share used for the short stops, and whether it was learned (true) or set by hand */
  ratio: number; ratioAuto: boolean;
  total: number;
  low: number; high: number; // range (80 %) of the total time; the planned rests are fixed and not part of the spread
  din: number;
  /** Time (s since start) at the breakpoints cumDist. A rest adds a breakpoint twice (arrival, departure). */
  cumTime: number[];
  cumDist: number[];
  /** planned rests on the route, sorted, with arrival time (s since start) */
  rests: (RestAt & { arrive: number })[];
}

/** Prediction for a route (segments from analyze()). buffer: additional factor on the walking time, e.g. 1.1.
 *  Pauses: without planned rests the learned share of all pauses; with rests only the short stops plus the rests. */
export function predict(m: Model, segments: Segment[], cond: Condition, buffer = 1, pauses: PauseOptions = {}): Prediction {
  // Walking time at the segment ends
  const ends: number[] = [segments[0]?.d0 ?? 0];
  const walk: number[] = [0];
  let moving = 0, din = 0;
  for (const s of segments) {
    moving += s.din * m.binFactor[s.bin] * m.condFactor[cond] * buffer;
    din += s.din;
    ends.push(s.d0 + s.dist); walk.push(moving);
  }
  const first = ends[0], last = ends[ends.length - 1];
  const walkAt = (d: number) => {
    let lo = 0, hi = ends.length - 1;
    if (d <= first || hi === 0) return 0;
    if (d >= last) return walk[hi];
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (ends[mid] < d) lo = mid; else hi = mid; }
    return walk[lo] + ((d - ends[lo]) / (ends[hi] - ends[lo] || 1)) * (walk[hi] - walk[lo]);
  };

  const restList = (pauses.rests ?? []).filter((r) => r.sec > 0 && Number.isFinite(r.d))
    .map((r) => ({ ...r, d: Math.min(last, Math.max(first, r.d)) })).sort((x, y) => x.d - y.d);
  const ratioAuto = pauses.ratio == null;
  const ratio = Math.max(0, ratioAuto ? (restList.length ? m.shortPauseRatio : m.pauseRatio) : pauses.ratio!);

  // Breakpoints: segment ends, and every rest twice (arrival, departure) at its own distance
  const cumDist: number[] = [], cumTime: number[] = [], rests: Prediction['rests'] = [];
  let rest = 0, k = 0;
  const addRest = (r: RestAt) => {
    const arrive = walkAt(r.d) * (1 + ratio) + rest;
    cumDist.push(r.d, r.d); cumTime.push(arrive, arrive + r.sec);
    rests.push({ ...r, arrive });
    rest += r.sec;
  };
  for (let i = 0; i < ends.length; i++) {
    while (k < restList.length && restList[k].d < ends[i]) addRest(restList[k++]);
    cumDist.push(ends[i]); cumTime.push(walk[i] * (1 + ratio) + rest);
  }
  while (k < restList.length) addRest(restList[k++]);

  const shortPause = moving * ratio;
  const total = moving + shortPause + rest;
  const z = 1.2816; // 80 % interval
  const flex = total - rest;
  return {
    moving, pause: shortPause + rest, shortPause, rest, ratio, ratioAuto, total,
    low: flex * Math.exp(-z * m.sigma) + rest, high: flex * Math.exp(z * m.sigma) + rest,
    din, cumTime, cumDist, rests,
  };
}

/** Expected time (s since start) at distance d (metres). At a rest point this is the arrival time. */
export function timeAtDistance(p: Prediction, d: number): number {
  const { cumDist, cumTime } = p;
  if (d <= cumDist[0]) return 0;
  for (let i = 1; i < cumDist.length; i++) {
    if (d <= cumDist[i]) {
      const f = (d - cumDist[i - 1]) / (cumDist[i] - cumDist[i - 1] || 1);
      return cumTime[i - 1] + f * (cumTime[i] - cumTime[i - 1]);
    }
  }
  return cumTime[cumTime.length - 1];
}

/** Time at distance with the walking part (walking time and short stops) scaled to a different total, rests kept fixed –
 *  so a plan viewed with someone else's pace model shows the planner's times. */
export function scaledTimeAt(p: Prediction, total: number): (d: number) => number {
  const k = p.total - p.rest > 0 ? Math.max(0, total - p.rest) / (p.total - p.rest) : 1;
  return (d) => {
    let before = 0;
    for (const r of p.rests) if (r.d < d) before += r.sec;
    return (timeAtDistance(p, d) - before) * k + before;
  };
}

/** Personal speed relative to the DIN formula (1.2 = 20 % faster). */
export function relativeSpeed(m: Model): number[] {
  return m.binFactor.map((f) => 1 / f);
}
