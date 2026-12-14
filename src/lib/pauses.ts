// Planned pauses of a tour: the share of short stops (learned or set by hand) and rests at a place with a fixed duration.
// Rests are stored by what they refer to (highest point, a marker, a distance), not as a distance alone, so they stay
// in place when the route is edited; resolveRests() puts them on the current route.

import type { Analysis } from './analysis';
import { nearestAlong } from './geo';
import { predict, type Condition, type Model, type PauseOptions, type Prediction, type RestAt } from './model';
import { MARKER_TYPES, type Marker } from '../services/db';

export type PlanRest =
  | { id: string; at: 'top'; min: number }
  | { id: string; at: 'marker'; markerId: string; min: number }
  | { id: string; at: 'km'; d: number; min: number };

/** The pause settings of a plan (planner state, saved plan, share). */
export interface PlanPauses { buffer?: number; pauseRatio?: number | null; rests?: PlanRest[] }

/** Choices for the share of short stops (null = learned automatically). */
export const PAUSE_RATIOS: (number | null)[] = [null, 0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3];
/** Choices for the duration of a rest, in minutes. */
export const REST_MINUTES = [10, 15, 20, 30, 45, 60, 90, 120];
/** A marker further from the route than this does not place a rest. */
const MAX_MARKER_OFFSET = 300;

export interface ResolvedRest { id: string; d: number; sec: number; label: string }

/** Index of the highest point (null without elevation data). */
export function highestIndex(a: Pick<Analysis, 'ele'>): number | null {
  let bi: number | null = null;
  a.ele.forEach((e, i) => { if (e != null && (bi == null || e > a.ele[bi]!)) bi = i; });
  return bi;
}

export function markerLabel(m: Marker): string {
  const note = m.note.trim().split('\n')[0];
  return note ? (note.length > 40 ? `${note.slice(0, 39)}…` : note) : MARKER_TYPES[m.type]?.label ?? 'Markierung';
}

/** Puts the planned rests on the route. Rests whose place no longer exists (deleted marker, no elevation) are left out. */
export function resolveRests(rests: PlanRest[] | undefined, a: Pick<Analysis, 'points' | 'cum' | 'ele'>, markers: Marker[] = []): ResolvedRest[] {
  const out: ResolvedRest[] = [];
  const length = a.cum[a.cum.length - 1] ?? 0;
  for (const r of rests ?? []) {
    const sec = Math.max(0, r.min) * 60;
    if (r.at === 'top') {
      const i = highestIndex(a);
      if (i != null) out.push({ id: r.id, d: a.cum[i], sec, label: 'Höchster Punkt' });
    } else if (r.at === 'marker') {
      const m = markers.find((x) => x.id === r.markerId);
      if (!m) continue;
      const near = nearestAlong(a.points, a.cum, m);
      if (near.dist <= MAX_MARKER_OFFSET) out.push({ id: r.id, d: near.d, sec, label: markerLabel(m) });
    } else {
      out.push({ id: r.id, d: Math.min(length, Math.max(0, r.d)), sec, label: `bei km ${(r.d / 1000).toLocaleString('de-DE', { maximumFractionDigits: 1 })}` });
    }
  }
  return out.sort((x, y) => x.d - y.d);
}

export function pauseOptions(p: PlanPauses | undefined, a: Pick<Analysis, 'points' | 'cum' | 'ele'>, markers?: Marker[]): PauseOptions {
  return { ratio: p?.pauseRatio ?? null, rests: resolveRests(p?.rests, a, markers) };
}

/** Prediction for a plan with its buffer and pauses – the one entry point for planner, plan view, profile and export. */
export function predictPlan(m: Model, a: Analysis, cond: Condition, p: PlanPauses | undefined, markers?: Marker[]): Prediction {
  return predict(m, a.segments, cond, p?.buffer ?? 1, pauseOptions(p, a, markers));
}

/** Rests as elevation-profile markers. */
export function restMarkers(rests: RestAt[], color: string): { d: number; color: string; label: string }[] {
  return rests.map((r) => ({ d: r.d, color, label: `Rast ${Math.round(r.sec / 60)} min${r.label ? ` · ${r.label}` : ''}` }));
}

export const newRestId = () => Math.random().toString(36).slice(2, 10);
