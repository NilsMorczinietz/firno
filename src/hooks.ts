import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { countryAt, guessCountry, type Country } from './services/places';
import { useApp } from './store/app';
import { fitModel, scaledTimeAt, type Activity, type ModelTrack, type RestAt } from './lib/model';
import { predictPlan } from './lib/pauses';
import { clock } from './lib/format';
import { analyze, type Analysis } from './lib/analysis';
import type { TrackPoint } from './lib/geo';
import { forecastAt, type Forecast } from './services/weather';

export function modelTracks(tracks: ReturnType<typeof useApp.getState>['tracks']): ModelTrack[] {
  return tracks
    // Own recordings only: other people's tours shared with me do not feed into my pace model.
    .filter((t) => t.kind === 'track' && t.bins && !t.excludeFromModel && (!t.ownerUid || t.ownerUid === useApp.getState().user?.uid))
    .map((t) => ({ id: t.id, name: t.name, condition: t.condition, activity: t.activity, bins: t.bins!, movingTime: t.stats.movingTime, pauseTime: t.stats.pauseTime, restTime: t.stats.restTime }));
}

export function useModel(activity?: Activity) {
  const tracks = useApp((s) => s.tracks);
  return useMemo(() => fitModel(modelTracks(tracks), activity), [tracks, activity]);
}

const cache = new WeakMap<TrackPoint[], Analysis>();
export function analysisOf(points: TrackPoint[]): Analysis {
  let a = cache.get(points);
  if (!a) { a = analyze(points); cache.set(points, a); }
  return a;
}

/** Currently displayed line: selected tour, shared tour or plan. */
export function useSelectedAnalysis(): Analysis | null {
  const pts = useApp((s) => s.selectedPoints ?? (s.path.startsWith('/s/') ? s.shared?.points ?? null : null));
  return useMemo(() => (pts && pts.length > 1 ? analysisOf(pts) : null), [pts]);
}

const mq = typeof window !== 'undefined' ? window.matchMedia('(max-width: 759px)') : null;
/** Mobile layout (bottom sheet) – reacts to rotation/resizing. */
export function useIsMobile() {
  return useSyncExternalStore((cb) => { mq?.addEventListener('change', cb); return () => mq?.removeEventListener('change', cb); }, () => !!mq?.matches, () => false);
}

/** Country at a coordinate (for emergency numbers): estimated immediately, then loaded exactly. */
export function useCountry(lat: number | undefined, lon: number | undefined) {
  const [c, setC] = useState<Country>(lat != null && lon != null ? guessCountry(lat, lon) : 'DE');
  useEffect(() => {
    if (lat == null || lon == null) return;
    let alive = true;
    setC(guessCountry(lat, lon));
    countryAt(lat, lon).then((x) => alive && setC(x));
    return () => { alive = false; };
  }, [lat, lon]);
  return c;
}

export interface ViewTiming {
  /** 'gps' = real timestamps of the recording, 'plan' = planned start time + walking-time forecast */
  source: 'gps' | 'plan';
  start: number; end: number; endLate: number | null;
  /** Clock time (ms) at a distance in m */
  timeAt: (d: number) => number | null;
  /** full hours along the route – for profile and map */
  ticks: { d: number; label: string }[];
  /** planned rests (plans only) */
  rests: RestAt[];
}

/** Clock times for viewing a saved or shared tour (not in the planner):
 *  recordings with timestamps → real clock times; plans with a start time → start time + forecast.
 *  For plans the walking part of the forecast is scaled to the stored total time (planned rests stay as they are),
 *  so everyone sees the same times as the person who planned it (even with a different pace model of their own). */
export function useViewTiming(): ViewTiming | null {
  const a = useSelectedAnalysis();
  const doc = useApp((s) => (s.path.startsWith('/s/') ? s.shared?.share ?? null : s.tracks.find((t) => t.id === s.selectedId) ?? null));
  const model = useModel(doc?.activity);
  return useMemo(() => {
    if (!a || !doc) return null;
    const total = a.cum[a.cum.length - 1];
    const hourTicks = (start: number, end: number, at: (t: number) => number) => {
      const out: { d: number; label: string }[] = [];
      const first = new Date(start); first.setMinutes(0, 0, 0); first.setHours(first.getHours() + 1);
      for (let t = first.getTime(); t < end; t += 3600_000) out.push({ d: at(t), label: clock(t) });
      return out;
    };
    if (a.hasTime) {
      const pts = a.points;
      const start = pts.find((q) => q.t != null)?.t ?? null, end = [...pts].reverse().find((q) => q.t != null)?.t ?? null;
      if (start == null || end == null || end <= start) return null;
      const timeAt = (d: number) => {
        let lo = 0, hi = a.cum.length - 1;
        while (hi - lo > 1) { const m = (lo + hi) >> 1; if (a.cum[m] < d) lo = m; else hi = m; }
        return pts[hi].t;
      };
      const distAt = (t: number) => { const i = pts.findIndex((q) => q.t != null && q.t >= t); return i < 0 ? total : a.cum[i]; };
      return { source: 'gps', start, end, endLate: null, timeAt, ticks: hourTicks(start, end, distAt), rests: [] };
    }
    if (doc.kind !== 'plan' || !doc.plan?.startTime || !a.segments.length) return null;
    const [h, m] = doc.plan.startTime.split(':').map(Number);
    const [y, mo, dd] = doc.date.split('-').map(Number);
    const start = new Date(y, mo - 1, dd, h || 0, m || 0).getTime();
    const pred = predictPlan(model, a, doc.condition, doc.plan, doc.markers);
    const totalSec = doc.plan.predicted?.total || pred.total;
    const secAt = scaledTimeAt(pred, totalSec);
    const distAt = (t: number) => {
      const target = (t - start) / 1000;
      let lo = 0, hi = total;
      for (let i = 0; i < 28; i++) { const mid = (lo + hi) / 2; if (secAt(mid) < target) lo = mid; else hi = mid; }
      return lo;
    };
    const endLate = start + (doc.plan.predicted?.high ?? pred.high) * 1000;
    return { source: 'plan', start, end: start + totalSec * 1000, endLate, timeAt: (d) => start + secAt(d) * 1000, ticks: hourTicks(start, start + totalSec * 1000, distAt), rests: pred.rests };
  }, [a, doc, model]);
}

/** Weather forecast at the highest point of a route (same request as the plan checks → served from the cache). */
export function useSummitForecast(a: Analysis | null): Forecast | null {
  const top = useMemo(() => {
    if (!a) return null;
    let bi = 0; a.ele.forEach((e, i) => { if (e != null && e > (a.ele[bi] ?? -1e9)) bi = i; });
    return { ele: a.ele[bi], lat: a.points[bi].lat, lon: a.points[bi].lon };
  }, [a]);
  const [fc, setFc] = useState<Forecast | null>(null);
  useEffect(() => {
    setFc(null);
    if (!top) return;
    let alive = true;
    const t = setTimeout(() => { forecastAt(top.lat, top.lon, top.ele).then((f) => alive && setFc(f)).catch(() => {}); }, 700);
    return () => { alive = false; clearTimeout(t); };
  }, [top]);
  return fc;
}
