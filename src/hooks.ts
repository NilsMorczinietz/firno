import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { countryAt, guessCountry, type Country } from './services/places';
import { useApp } from './store/app';
import { fitModel, predict, timeAtDistance, type Activity, type ModelTrack } from './lib/model';
import { clock } from './lib/format';
import { analyze, type Analysis } from './lib/analysis';
import type { TrackPoint } from './lib/geo';

export function modelTracks(tracks: ReturnType<typeof useApp.getState>['tracks']): ModelTrack[] {
  return tracks
    // Nur eigene Aufzeichnungen: mir freigegebene Touren anderer gehen nicht in mein Tempo-Modell ein.
    .filter((t) => t.kind === 'track' && t.bins && !t.excludeFromModel && (!t.ownerUid || t.ownerUid === useApp.getState().user?.uid))
    .map((t) => ({ id: t.id, name: t.name, condition: t.condition, activity: t.activity, bins: t.bins!, movingTime: t.stats.movingTime, pauseTime: t.stats.pauseTime }));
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

/** Aktuell angezeigte Linie: ausgewählte Tour, geteilte Tour oder Plan. */
export function useSelectedAnalysis(): Analysis | null {
  const pts = useApp((s) => s.selectedPoints ?? (s.path.startsWith('/s/') ? s.shared?.points ?? null : null));
  return useMemo(() => (pts && pts.length > 1 ? analysisOf(pts) : null), [pts]);
}

const mq = typeof window !== 'undefined' ? window.matchMedia('(max-width: 759px)') : null;
/** Handy-Layout (Bottom-Sheet) – reagiert auf Drehen/Größenänderung. */
export function useIsMobile() {
  return useSyncExternalStore((cb) => { mq?.addEventListener('change', cb); return () => mq?.removeEventListener('change', cb); }, () => !!mq?.matches, () => false);
}

/** Land an einer Koordinate (für Notrufnummern): sofort geschätzt, dann exakt nachgeladen. */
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
  /** 'gps' = echte Zeitstempel der Aufzeichnung, 'plan' = geplante Startzeit + Gehzeit-Prognose */
  source: 'gps' | 'plan';
  start: number; end: number; endLate: number | null;
  /** Uhrzeit (ms) an einer Strecke in m */
  timeAt: (d: number) => number | null;
  /** volle Stunden entlang der Strecke – für Profil und Karte */
  ticks: { d: number; label: string }[];
}

/** Uhrzeiten für die Ansicht einer gespeicherten oder geteilten Tour (nicht im Planer):
 *  Aufzeichnungen mit Zeitstempeln → echte Uhrzeiten; Pläne mit Startzeit → Startzeit + Prognose.
 *  Bei Plänen wird die Prognose auf die gespeicherte Gesamtzeit skaliert, damit alle dieselben Zeiten sehen
 *  wie die Person, die geplant hat (auch mit anderem eigenem Tempo-Modell). */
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
      return { source: 'gps', start, end, endLate: null, timeAt, ticks: hourTicks(start, end, distAt) };
    }
    if (doc.kind !== 'plan' || !doc.plan?.startTime || !a.segments.length) return null;
    const [h, m] = doc.plan.startTime.split(':').map(Number);
    const [y, mo, dd] = doc.date.split('-').map(Number);
    const start = new Date(y, mo - 1, dd, h || 0, m || 0).getTime();
    const pred = predict(model, a.segments, doc.condition, doc.plan.buffer ?? 1);
    const k = doc.plan.predicted?.total && pred.total ? doc.plan.predicted.total / pred.total : 1;
    const secAt = (d: number) => timeAtDistance(pred, d) * k;
    const totalSec = pred.total * k;
    const distAt = (t: number) => {
      const target = (t - start) / 1000;
      let lo = 0, hi = total;
      for (let i = 0; i < 28; i++) { const mid = (lo + hi) / 2; if (secAt(mid) < target) lo = mid; else hi = mid; }
      return lo;
    };
    const endLate = start + (doc.plan.predicted?.high ?? pred.high * k) * 1000;
    return { source: 'plan', start, end: start + totalSec * 1000, endLate, timeAt: (d) => start + secAt(d) * 1000, ticks: hourTicks(start, start + totalSec * 1000, distAt) };
  }, [a, doc, model]);
}
