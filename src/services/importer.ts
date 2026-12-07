// GPX-Dateien einlesen und als Touren speichern.
import { parseGpx, GpxError } from '../lib/gpx';
import { analyze, previewLine, reduceForStorage } from '../lib/analysis';
import { encodeTrack } from '../lib/codec';
import { bboxOf, haversine, cumulativeDistance, nearestAlong, type TrackPoint } from '../lib/geo';
import { localDateString } from '../lib/sun';
import { createTrack, type TrackDoc, type Marker } from './db';
import { useApp, type ImportItem } from '../store/app';
import type { Activity, Condition } from '../lib/model';

const MAX_SIZE = 25 * 1024 * 1024;

/** Bedingung grob aus dem Datum schätzen (Nutzer:in kann ändern). */
function guessCondition(date: string): Condition {
  const m = Number(date.slice(5, 7));
  return m === 12 || m <= 3 ? 'winterweg' : m === 4 || m === 11 ? 'winterweg' : 'schneefrei';
}

export async function parseFiles(files: File[]): Promise<ImportItem[]> {
  const s = useApp.getState();
  const existing = s.tracks.filter((t) => t.stats.startTime);
  const out: ImportItem[] = [];
  for (const f of files) {
    const id = `${f.name}-${f.size}-${f.lastModified}`;
    const base: ImportItem = { id, fileName: f.name, name: f.name.replace(/\.gpx$/i, ''), date: localDateString(), points: [], isRoute: false, kind: 'track', hasTime: false, condition: s.profile?.settings.defaultCondition ?? 'winterweg', activity: s.profile?.settings.defaultActivity ?? 'wandern', waypoints: [] };
    if (!/\.gpx$/i.test(f.name) && f.type !== 'application/gpx+xml') { out.push({ ...base, error: 'Keine GPX-Datei. Bitte .gpx-Dateien wählen (z. B. Export aus komoot).' }); continue; }
    if (f.size > MAX_SIZE) { out.push({ ...base, error: 'Die Datei ist größer als 25 MB.' }); continue; }
    try {
      const g = parseGpx(await f.text(), f.name);
      const date = g.points[0].t ? localDateString(new Date(g.points[0].t)) : localDateString();
      const hasTime = g.points.some((p) => p.t != null);
      const item: ImportItem = { ...base, name: g.name, date, points: g.points, isRoute: g.isRoute, kind: g.isRoute ? 'plan' : 'track', hasTime, condition: guessCondition(date), waypoints: g.waypoints };
      if (!g.isRoute) {
        const dup = existing.find((t) => Math.abs((t.stats.startTime ?? 0) - g.points[0].t!) < 60_000 && haversine(t.start, g.points[0]) < 200);
        if (dup) item.warn = `Sieht aus wie die bereits gespeicherte Tour „${dup.name}“.`;
      }
      if (!g.points.some((p) => p.ele != null)) item.warn = (item.warn ? `${item.warn} ` : '') + 'Keine Höhendaten – Höhen werden aus dem Geländemodell ergänzt.';
      out.push(item);
    } catch (e) {
      out.push({ ...base, error: e instanceof GpxError ? e.message : 'Die Datei konnte nicht gelesen werden.' });
    }
  }
  return out;
}

export function buildMeta(name: string, points: TrackPoint[], opts: { kind: 'track' | 'plan'; date: string; condition: Condition; activity: Activity; source: string; markers?: Marker[] }) {
  const a = analyze(points);
  const reduced = reduceForStorage(a.points);
  const cum = cumulativeDistance(reduced);
  const markers = (opts.markers ?? []).map((m) => ({ ...m, d: Math.round(nearestAlong(reduced, cum, m).d) }));
  const preview = previewLine(reduced).map(([lon, lat]) => ({ lat, lon, ele: null, t: null }));
  const meta: Omit<TrackDoc, 'id' | 'createdAt' | 'updatedAt'> = {
    kind: opts.kind, name: name.trim().slice(0, 120) || 'Tour', date: opts.date, condition: opts.condition, activity: opts.activity,
    stats: a.stats, bins: opts.kind === 'track' && a.hasTime ? a.bins : null,
    preview: encodeTrack(preview), bbox: bboxOf(reduced), start: { lat: reduced[0].lat, lon: reduced[0].lon },
    markers, notes: '', shareId: null, source: opts.source, pointCount: reduced.length,
    conditions: opts.kind === 'track' ? { status: 'pending' } : undefined,
  };
  return { meta, reduced, analysis: a };
}

export async function saveImports(items: ImportItem[], onProgress: (done: number) => void): Promise<{ saved: string[]; failed: { name: string; error: string }[] }> {
  const uid = useApp.getState().user?.uid;
  if (!uid) throw new Error('Bitte zuerst anmelden, um Touren zu speichern.');
  const saved: string[] = [];
  const failed: { name: string; error: string }[] = [];
  let i = 0;
  for (const it of items) {
    try {
      const markers: Marker[] = it.waypoints.slice(0, 100).map((w, k) => ({ id: `w${k}`, lat: w.lat, lon: w.lon, ele: w.ele, d: 0, type: 'hinweis', note: w.desc ? `${w.name}: ${w.desc}` : w.name, createdAt: Date.now() }));
      const { meta, reduced } = buildMeta(it.name, it.points, { kind: it.kind, date: it.date, condition: it.condition, activity: it.activity, source: it.fileName, markers });
      saved.push(await createTrack(uid, meta, reduced));
    } catch (e) {
      failed.push({ name: it.name, error: (e as Error).message });
    }
    onProgress(++i);
  }
  return { saved, failed };
}
