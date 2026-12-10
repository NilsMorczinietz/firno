// "Lawinen-Check": limit slope angle according to the elementary reduction method (W. Munter),
// raised by one level in the aspects/elevation bands that the avalanche bulletin names as the
// core zone of the avalanche problems. Pure functions – run in the worker and in the UI.

import type { RegionBulletin } from '../services/avalanche';
import { treelineFor } from './treeline';

export const ASPECTS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;
export const ASPECT_DE: Record<string, string> = { N: 'N', NE: 'NO', E: 'O', SE: 'SO', S: 'S', SW: 'SW', W: 'W', NW: 'NW' };

/** Steepest permitted slope angle per danger level (degrees). Level 1: no general limit. */
export const LIMIT = [90, 90, 40, 35, 30, 25];
/** EAWS level 1 ("low"): releases are possible "in isolated cases on extremely steep slopes" – extremely steep means
 *  steeper than 40°. The reduction method sets no limit, so these slopes are flagged as borderline, never as "avoid". */
export const EXTREME = 40;

/** Avalanche problems whose core zone tightens the limit (gliding snow/cornices hardly depend on slope angle). */
const CORE_PROBLEMS = new Set(['new_snow', 'wind_slab', 'persistent_weak_layers', 'wet_snow']);

export interface RiskBand { level: number; lo: number; hi: number }
export interface RiskCore { mask: number; lo: number; hi: number; type: string }
/** Compact, serialisable parameters of a region (for the worker). */
export interface RiskParams { bands: RiskBand[]; core: RiskCore[]; maxLevel: number }

/** Elevation bound of a bulletin entry in metres; "treeline" = local treeline of the region (src/lib/treeline.ts). */
function bound(v: string | undefined, region: string, provider: string, fallback: number): number {
  if (v == null || v === '') return fallback;
  if (v === 'treeline') return treelineFor(region, provider);
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function aspectIndex(deg: number): number {
  return Math.round((((deg % 360) + 360) % 360) / 45) % 8;
}

export type Period = 'earlier' | 'later';
/** Does the bulletin rate morning and afternoon differently (typical for spring: wet snow in the afternoon)? */
export const hasPeriods = (b: Pick<RegionBulletin, 'ratings' | 'problems'>): boolean =>
  b.ratings.some((r) => r.period === 'earlier' || r.period === 'later') || b.problems.some((p) => p.period === 'earlier' || p.period === 'later');
/** Morning ("earlier") or afternoon ("later") of the bulletin for a point in time – the warning services split at noon. */
export const periodAt = (t: number): Period => (new Date(t).getHours() < 12 ? 'earlier' : 'later');

/** Bulletin → parameters. Without `period` morning and afternoon are merged conservatively (the higher value in each
 *  case); with `period` only the ratings and problems valid all day or in that part of the day count. */
export function riskParams(b: RegionBulletin, period?: Period): RiskParams {
  const inPeriod = (x: { period?: string }) => !period || !x.period || x.period === 'all_day' || x.period === period;
  const ratings = b.ratings.filter((r) => r.level > 0 && inPeriod(r));
  const bands: RiskBand[] = (ratings.length ? ratings : b.ratings.filter((r) => r.level > 0)).map((r) => ({
    level: r.level, lo: bound(r.elevation?.lower, b.regionId, b.provider, -1e4), hi: bound(r.elevation?.upper, b.regionId, b.provider, 1e4),
  }));
  const maxLevel = period && ratings.length ? Math.max(...ratings.map((r) => r.level)) : b.maxLevel;
  const core: RiskCore[] = b.problems.filter((p) => CORE_PROBLEMS.has(p.type) && inPeriod(p)).map((p) => {
    let mask = 0;
    for (const a of p.aspects) { const i = ASPECTS.indexOf(a as (typeof ASPECTS)[number]); if (i >= 0) mask |= 1 << i; }
    if (!p.aspects.length) mask = 255;
    return { mask, lo: bound(p.elevation?.lower, b.regionId, b.provider, -1e4), hi: bound(p.elevation?.upper, b.regionId, b.provider, 1e4), type: p.type };
  });
  return { bands, core, maxLevel };
}

/** Danger level at an elevation (without core zone). */
export function levelAt(p: RiskParams, ele: number): number {
  let lvl = 0;
  for (const r of p.bands) if (ele >= r.lo && ele < r.hi && r.level > lvl) lvl = r.level;
  return lvl || p.maxLevel;
}

/** Is the point in a core zone? Returns the first matching problem. */
export function coreAt(p: RiskParams, ele: number, aspect: number): RiskCore | null {
  const bit = 1 << aspectIndex(aspect);
  for (const c of p.core) if (c.mask & bit && ele >= c.lo && ele < c.hi) return c;
  return null;
}

export interface RiskVerdict { level: number; core: RiskCore | null; limit: number; cls: 0 | 1 | 2 }

/** Rating of a point: cls 2 = avoid according to the method, 1 = borderline (up to 5° below), 0 = not critical. */
export function judge(p: RiskParams, slope: number, ele: number, aspect: number): RiskVerdict {
  const base = levelAt(p, ele);
  const core = slope >= 20 ? coreAt(p, ele, aspect) : null;
  const level = Math.min(5, base + (core ? 1 : 0));
  if (level <= 1) return { level, core, limit: EXTREME, cls: level === 1 && slope >= EXTREME ? 1 : 0 };
  const limit = LIMIT[level] ?? 90;
  const cls = slope >= limit ? 2 : slope >= limit - 5 ? 1 : 0;
  return { level, core, limit, cls };
}

/** Short text for the core zone, e.g. "Triebschnee · N, NO, O · ab 2000 m". */
export function coreText(c: RiskCore, label: (t: string) => string): string {
  const asp = c.mask === 255 ? 'alle Expositionen' : ASPECTS.filter((_, i) => c.mask & (1 << i)).map((a) => ASPECT_DE[a]).join(', ');
  const ele = c.lo > -1e4 && c.hi < 1e4 ? `${c.lo}–${c.hi} m` : c.lo > -1e4 ? `ab ${c.lo} m` : c.hi < 1e4 ? `bis ${c.hi} m` : 'alle Höhen';
  return `${label(c.type)} · ${asp} · ${ele}`;
}

export interface RiskSpan {
  from: number; to: number; cls: 1 | 2; maxSlope: number; aspect: number; ele: number; limit: number; level: number; core: boolean;
  /** Too steep only inside forest (OpenStreetMap): shown as borderline (cls 1), reported separately. */
  forest: boolean;
  path: { lat: number; lon: number }[];
}

type RouteSample = { d: number; slope: number; aspect: number; lat: number; lon: number; ele: number | null };

/** Sections of a route that should be avoided according to the method (cls 2) or are borderline (cls 1). Gaps ≤ gap m
 *  are merged. `p` may differ per sample (morning/afternoon bulletin by passage time). Samples in forest (`forest(i)`)
 *  that would be too steep count as borderline: dense forest anchors the snowpack, but it is no guarantee. */
export function riskSpans(samples: RouteSample[], p: RiskParams | ((i: number) => RiskParams), gap = 60, forest: (i: number) => boolean = () => false): RiskSpan[] {
  const pAt = typeof p === 'function' ? p : () => p;
  const out: RiskSpan[] = [];
  let cur: RiskSpan | null = null;
  let prev: RouteSample | null = null;
  let tail: { lat: number; lon: number } | null = null; // first point after the section (so that single-point sections also show up as a line)
  const close = () => { if (cur) { if (tail) cur.path.push(tail); out.push(cur); } cur = null; tail = null; };
  samples.forEach((s, i) => {
    const v = s.ele == null ? null : judge(pAt(i), s.slope, s.ele, s.aspect);
    if (!v || !v.cls) {
      if (cur && !tail) tail = { lat: s.lat, lon: s.lon };
      if (cur && s.d - cur.to > gap) close();
      prev = s;
      return;
    }
    // level 1: extremely steep spots inside forest are not flagged (see the map)
    if (v.level <= 1 && forest(i)) { if (cur && !tail) tail = { lat: s.lat, lon: s.lon }; if (cur && s.d - cur.to > gap) close(); prev = s; return; }
    const wood = v.cls === 2 && forest(i);
    const cls = (wood ? 1 : v.cls) as 1 | 2;
    if (cur && s.d - cur.to <= gap && (cur.cls === cls || cls === 2 || cur.cls === 2)) {
      cur.to = s.d; tail = null; cur.path.push({ lat: s.lat, lon: s.lon });
      if (cls === 2) cur.cls = 2;
      if (wood) cur.forest = true;
      if (s.slope > cur.maxSlope) Object.assign(cur, { maxSlope: s.slope, aspect: s.aspect, ele: s.ele!, limit: v.limit, level: v.level, core: !!v.core });
    } else {
      close();
      cur = { from: s.d, to: s.d, cls, maxSlope: s.slope, aspect: s.aspect, ele: s.ele!, limit: v.limit, level: v.level, core: !!v.core, forest: wood, path: prev ? [{ lat: prev.lat, lon: prev.lon }, { lat: s.lat, lon: s.lon }] : [{ lat: s.lat, lon: s.lon }] };
    }
    prev = s;
  });
  close();
  for (const sp of out) if (sp.cls === 2) sp.forest = false; // open terrain decides
  return out;
}

/** Route samples (slope ≥ `minSlope`) inside the aspects and elevations the bulletin names for an avalanche problem. */
export function problemHits(samples: RouteSample[], prob: { aspects: string[]; elevation?: { lower?: string; upper?: string } }, provider: string, minSlope = 30, region = ''): { n: number; first: number | null; maxSlope: number } {
  let mask = 0;
  for (const a of prob.aspects) { const k = ASPECTS.indexOf(a as (typeof ASPECTS)[number]); if (k >= 0) mask |= 1 << k; }
  if (!prob.aspects.length) mask = 255;
  const lo = bound(prob.elevation?.lower, region, provider, -1e4), hi = bound(prob.elevation?.upper, region, provider, 1e4);
  let n = 0, first: number | null = null, maxSlope = 0;
  for (const s of samples) {
    if (s.slope < minSlope || s.ele == null || s.ele < lo || s.ele >= hi || !(mask & (1 << aspectIndex(s.aspect)))) continue;
    n++; first ??= s.d; maxSlope = Math.max(maxSlope, s.slope);
  }
  return { n, first, maxSlope };
}

/** Runout hit of a route point (from the worker): class and the relevant release slope. */
export interface RunoutInfo { cls: 1 | 2; slope: number; aspect: number; ele: number; dist: number; drop: number; /** release cell */ lat?: number; lon?: number }
export interface RunoutSpan { from: number; to: number; cls: 1 | 2; worst: RunoutInfo; path: { lat: number; lon: number }[] }

/** Route sections in the runout zone of critical slopes. `skip` hides points that already count as too steep themselves. */
export function runoutSpans(samples: { d: number; lat: number; lon: number }[], hits: (RunoutInfo | null)[], skip: (i: number) => boolean = () => false, gap = 60): RunoutSpan[] {
  const out: RunoutSpan[] = [];
  let cur: RunoutSpan | null = null;
  samples.forEach((s, i) => {
    const h = skip(i) ? null : hits[i];
    if (!h) {
      if (cur && s.d - cur.to > gap) { out.push(cur); cur = null; }
      return;
    }
    if (cur && s.d - cur.to <= gap) {
      cur.to = s.d; cur.path.push({ lat: s.lat, lon: s.lon });
      if (h.cls > cur.cls || (h.cls === cur.cls && h.slope > cur.worst.slope)) { cur.cls = Math.max(cur.cls, h.cls) as 1 | 2; cur.worst = h; }
    } else {
      if (cur) out.push(cur);
      const prev = samples[i - 1];
      cur = { from: s.d, to: s.d, cls: h.cls, worst: h, path: prev ? [{ lat: prev.lat, lon: prev.lon }, { lat: s.lat, lon: s.lon }] : [{ lat: s.lat, lon: s.lon }] };
    }
  });
  if (cur) out.push(cur);
  // Append the end point so that short sections also show up as a line
  for (const sp of out) {
    const j = samples.findIndex((s) => s.d > sp.to);
    if (j >= 0) sp.path.push({ lat: samples[j].lat, lon: samples[j].lon });
  }
  return out;
}

/** Highest danger level (1–4) at which the route itself stays within the reduction-method slope limits – for days
 *  without a bulletin. Core zones are unknown then; in them one level less applies. `steepest` = steepest sample. */
export function suitableLevel(samples: { slope: number }[]): { level: number; steepest: number } {
  const steepest = samples.reduce((m, s) => Math.max(m, s.slope), 0);
  let level = 1;
  for (let l = 2; l <= 4; l++) if (steepest < LIMIT[l] - 0.5) level = l; else break;
  return { level, steepest };
}

/** Uniform parameters for a hypothetical danger level (all elevations, no core zones). */
export const levelParams = (level: number): RiskParams => ({ bands: [{ level, lo: -1e4, hi: 1e4 }], core: [], maxLevel: level });
