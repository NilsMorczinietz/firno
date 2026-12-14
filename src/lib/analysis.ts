// Track analysis: smoothing, pauses, key figures, segments for the pace model.

import { cumulativeDistance, haversine, simplifyIndices, type TrackPoint } from './geo';

/** Gradient classes (gradient = elevation difference / horizontal distance). */
export const GRADE_BINS = [
  { id: 'd3', label: 'steil bergab', short: '< −25 %', min: -Infinity, max: -0.25 },
  { id: 'd2', label: 'bergab', short: '−25…−12 %', min: -0.25, max: -0.12 },
  { id: 'd1', label: 'leicht bergab', short: '−12…−4 %', min: -0.12, max: -0.04 },
  { id: 'f', label: 'flach', short: '±4 %', min: -0.04, max: 0.04 },
  { id: 'u1', label: 'leicht bergauf', short: '4…12 %', min: 0.04, max: 0.12 },
  { id: 'u2', label: 'bergauf', short: '12…25 %', min: 0.12, max: 0.25 },
  { id: 'u3', label: 'steil bergauf', short: '> 25 %', min: 0.25, max: Infinity },
] as const;
export const NBINS = GRADE_BINS.length;

export function binOf(grade: number): number {
  for (let i = 0; i < NBINS; i++) if (grade < GRADE_BINS[i].max) return i;
  return NBINS - 1;
}

/** DIN 33466 / DAV walking time in seconds: 4 km/h horizontal, 300 m/h ascent, 500 m/h descent. */
export function dinSeconds(distM: number, upM: number, downM: number): number {
  const th = distM / 4000;
  const tv = upM / 300 + downM / 500;
  return (Math.max(th, tv) + Math.min(th, tv) / 2) * 3600;
}

/** A pause of at least this length counts as a rest (planned explicitly), shorter ones as short stops (drinking, photos, layers). */
export const REST_MIN_S = 600;

export interface Segment { d0: number; dist: number; dz: number; dur: number | null; bin: number; din: number }
export interface BinAgg { dist: number; din: number; act: number }

export interface TrackStats {
  distance: number; ascent: number; descent: number;
  minEle: number | null; maxEle: number | null;
  startTime: number | null; endTime: number | null;
  totalTime: number | null; movingTime: number | null; pauseTime: number | null;
  /** Part of pauseTime spent in rests of at least REST_MIN_S (summit rest, hut). Missing on tours imported before 12/2026. */
  restTime?: number | null;
  avgSpeed: number | null; // km/h while moving
  upRate: number | null; // vertical m/h while ascending
  downRate: number | null;
  dinTime: number; // DIN walking time in s
}

export interface Analysis {
  points: TrackPoint[];
  cum: number[];
  ele: (number | null)[]; // smoothed
  paused: Uint8Array; // 1 = point is within a pause
  stats: TrackStats;
  segments: Segment[];
  bins: BinAgg[];
  hasTime: boolean;
  hasEle: boolean;
}

/** Removes duplicates and GPS jumps. */
export function cleanPoints(points: TrackPoint[]): TrackPoint[] {
  const out: TrackPoint[] = [];
  for (const p of points) {
    const prev = out[out.length - 1];
    if (!prev) { out.push(p); continue; }
    const d = haversine(prev, p);
    if (d < 0.5 && (p.t == null || prev.t == null || p.t - prev.t < 30_000)) continue;
    if (p.t != null && prev.t != null) {
      const dt = (p.t - prev.t) / 1000;
      if (dt > 0 && d / dt > 42) continue; // > 150 km/h → outlier
    }
    out.push(p);
  }
  return out;
}

/** Smooths elevations over a distance window (±halfWindow metres). */
export function smoothElevation(points: TrackPoint[], cum: number[], halfWindow = 40): (number | null)[] {
  const n = points.length;
  const out: (number | null)[] = new Array(n).fill(null);
  if (!points.some((p) => p.ele != null)) return out;
  let lo = 0, hi = 0, sum = 0, cnt = 0;
  for (let i = 0; i < n; i++) {
    while (hi < n && cum[hi] <= cum[i] + halfWindow) { const e = points[hi].ele; if (e != null) { sum += e; cnt++; } hi++; }
    while (lo < n && cum[lo] < cum[i] - halfWindow) { const e = points[lo].ele; if (e != null) { sum -= e; cnt--; } lo++; }
    out[i] = cnt > 0 ? sum / cnt : points[i].ele;
  }
  return out;
}

/** Ascent and descent with hysteresis (prevents summing up noise). */
export function ascentDescent(ele: (number | null)[], threshold = 3): { up: number; down: number } {
  let up = 0, down = 0, ref: number | null = null;
  for (const e of ele) {
    if (e == null) continue;
    if (ref == null) { ref = e; continue; }
    const d = e - ref;
    if (d >= threshold) { up += d; ref = e; } else if (d <= -threshold) { down -= d; ref = e; }
  }
  return { up, down };
}

/**
 * Pauses: hardly any "effort distance" covered within `windowS` seconds.
 * Effort distance = horizontal distance + 10 × elevation change (rule of thumb from the DIN formula),
 * so that slow, steep trail-breaking in deep snow doesn't count as a pause.
 */
export function detectPauses(points: TrackPoint[], windowS = 90, radius = 15, ele?: (number | null)[]): Uint8Array {
  const n = points.length;
  const paused = new Uint8Array(n);
  if (n < 2 || points[0].t == null) return paused;
  const E = (k: number) => (ele ? ele[k] : points[k].ele);
  let j = 0;
  for (let i = 0; i < n; i++) {
    if (j < i) j = i;
    while (j < n - 1 && points[j].t! - points[i].t! < windowS * 1000) j++;
    if (points[j].t! - points[i].t! < windowS * 1000) break;
    const ei = E(i);
    let maxD = 0;
    for (let k = i + 1; k <= j; k++) {
      const ek = E(k);
      const d = haversine(points[i], points[k]) + (ei != null && ek != null ? 10 * Math.abs(ek - ei) : 0);
      if (d > maxD) { maxD = d; if (d > radius) break; }
    }
    if (maxD <= radius) for (let k = i; k <= j; k++) paused[k] = 1;
  }
  // Large recording gaps without movement also count as a pause
  for (let i = 1; i < n; i++) {
    const dt = (points[i].t! - points[i - 1].t!) / 1000;
    if (dt > 300 && haversine(points[i - 1], points[i]) / dt < 0.2) paused[i] = paused[i - 1] = 1;
  }
  return paused;
}

export function analyze(raw: TrackPoint[], segLen = 100): Analysis {
  const points = cleanPoints(raw);
  const cum = cumulativeDistance(points);
  const hasTime = points.length > 1 && points[0].t != null && points[points.length - 1].t != null;
  const hasEle = points.some((p) => p.ele != null);
  const ele = smoothElevation(points, cum);
  const paused = hasTime ? detectPauses(points, 90, 15, ele) : new Uint8Array(points.length);

  // Moving time per point interval
  const moveDt = new Float64Array(points.length);
  let moving = 0, pause = 0, rest = 0, block = 0;
  if (hasTime) {
    for (let i = 1; i < points.length; i++) {
      const dt = (points[i].t! - points[i - 1].t!) / 1000;
      if (paused[i] && paused[i - 1]) { pause += dt; block += dt; }
      else {
        moveDt[i] = dt; moving += dt;
        if (block >= REST_MIN_S) rest += block;
        block = 0;
      }
    }
    if (block >= REST_MIN_S) rest += block;
  }

  // Segments
  const segments: Segment[] = [];
  const bins: BinAgg[] = Array.from({ length: NBINS }, () => ({ dist: 0, din: 0, act: 0 }));
  let s0 = 0, segDur = 0;
  for (let i = 1; i < points.length; i++) {
    segDur += moveDt[i];
    const dist = cum[i] - cum[s0];
    if (dist >= segLen || i === points.length - 1) {
      if (dist < 20) break;
      const dz = ele[i] != null && ele[s0] != null ? ele[i]! - ele[s0]! : 0;
      const grade = dz / dist;
      const bin = binOf(grade);
      const din = dinSeconds(dist, Math.max(0, dz), Math.max(0, -dz));
      const dur = hasTime ? segDur : null;
      segments.push({ d0: cum[s0], dist, dz, dur, bin, din });
      // Segments with implausible speed (lift, driving down by car) are kept out of the model
      const plausible = dur != null && dur > 0 && dist / dur < 4.5 && dist / dur > 0.08;
      if (plausible) { bins[bin].dist += dist; bins[bin].din += din; bins[bin].act += dur!; }
      s0 = i; segDur = 0;
    }
  }

  const { up, down } = ascentDescent(ele);
  const eles = ele.filter((e): e is number => e != null);
  let upTime = 0, upM = 0, downTime = 0, downM = 0;
  for (const s of segments) {
    if (s.dur == null) continue;
    if (s.dz / s.dist > 0.05) { upTime += s.dur; upM += s.dz; }
    else if (s.dz / s.dist < -0.05) { downTime += s.dur; downM -= s.dz; }
  }
  const distance = cum[cum.length - 1] ?? 0;
  const stats: TrackStats = {
    distance,
    ascent: up,
    descent: down,
    minEle: eles.length ? Math.min(...eles) : null,
    maxEle: eles.length ? Math.max(...eles) : null,
    startTime: hasTime ? points[0].t : null,
    endTime: hasTime ? points[points.length - 1].t : null,
    totalTime: hasTime ? (points[points.length - 1].t! - points[0].t!) / 1000 : null,
    movingTime: hasTime ? moving : null,
    pauseTime: hasTime ? pause : null,
    restTime: hasTime ? rest : null,
    avgSpeed: hasTime && moving > 0 ? distance / moving * 3.6 : null,
    upRate: upTime > 600 ? (upM / upTime) * 3600 : null,
    downRate: downTime > 600 ? (downM / downTime) * 3600 : null,
    dinTime: dinSeconds(distance, up, down),
  };
  return { points, cum, ele, paused, stats, segments, bins, hasTime, hasEle };
}

/** Reduces the point count for storage (tolerance 2 m, max. ~20 000 points). */
export function reduceForStorage(points: TrackPoint[], maxPoints = 20000): TrackPoint[] {
  let tol = 1.5;
  let idx = simplifyIndices(points, tol);
  while (idx.length > maxPoints) { tol *= 1.6; idx = simplifyIndices(points, tol); }
  const keep = new Set(idx);
  // Keep where the way type changes (src/lib/ways.ts), else a straight road that turns into a track would be merged
  for (let i = 1; i < points.length; i++) if (points[i].w !== points[i - 1].w && points[i].w != null) keep.add(i - 1);
  // Preserve temporal resolution: keep points more than 60 s apart
  let lastT = points[0]?.t ?? null;
  for (let i = 0; i < points.length; i++) {
    const t = points[i].t;
    if (keep.has(i)) { lastT = t; continue; }
    if (t != null && lastT != null && t - lastT > 60_000 && keep.size < maxPoints) { keep.add(i); lastT = t; }
  }
  return [...keep].sort((a, b) => a - b).map((i) => points[i]);
}

/** Small preview line for lists and the overview map. */
export function previewLine(points: TrackPoint[], target = 250): [number, number][] {
  let tol = 10;
  let idx = simplifyIndices(points, tol);
  while (idx.length > target && tol < 2000) { tol *= 1.5; idx = simplifyIndices(points, tol); }
  return idx.map((i) => [Math.round(points[i].lon * 1e5) / 1e5, Math.round(points[i].lat * 1e5) / 1e5]);
}
