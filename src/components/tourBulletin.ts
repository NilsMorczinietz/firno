// Which avalanche bulletin applies to a planned tour day?
//  - 'valid':    a bulletin valid on the tour day (today's, tomorrow's from 5 pm, or from the archive for past days)
//  - 'estimate': the tour day is 1–3 days after the newest bulletin → the newest one as a rough guide, with its trend
//  - 'none':     further ahead – no bulletin; the planner shows which danger level the route suits and how often
//                that level occurred around this date in past winters (dangerClimate)

import { useEffect, useMemo, useState } from 'react';
import { loadAvalancheReport, bulletinFor, providerOf, dangerClimate, type AvalancheReport, type RegionBulletin, type DangerClimate } from '../services/avalanche';

export type BulletinMode = 'valid' | 'estimate' | 'none';
export interface TourBulletin {
  mode: BulletinMode; bulletins: RegionBulletin[]; loading: boolean; daysAhead: number;
  /** Bulletin per route region ID (each section of the route is judged with the bulletin of its own region) */
  byRegion: Map<string, RegionBulletin>;
}

const DAY = 86400_000;
const NONE: Map<string, RegionBulletin> = new Map();
const localDay = (t: number) => new Date(t).toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' });

/** Does the bulletin cover the tour (its start time, at the latest 10:00 of the tour day)? */
export function coversTour(b: RegionBulletin, tourStart: number): boolean {
  const from = Date.parse(b.validFrom), to = Date.parse(b.validTo);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return false;
  const d = new Date(tourStart); d.setHours(10, 0, 0, 0);
  const t = Math.min(Math.max(tourStart, d.getTime() - 4 * 3600_000), d.getTime());
  return t >= from - 3600_000 && t < to;
}

export function useTourBulletin(regionIds: string[], date: string, tourStart: number, report: AvalancheReport | null): TourBulletin {
  const key = regionIds.join(',');
  const currentMap = useMemo(() => byId(regionIds, (id) => bulletinFor(report, id)), [key, report]); // eslint-disable-line react-hooks/exhaustive-deps
  const current = useMemo(() => uniq([...currentMap.values()]), [currentMap]);
  const today = localDay(Date.now());
  const daysAhead = Math.round((Date.parse(date) - Date.parse(today)) / DAY);
  const currentOk = current.length > 0 && current.every((b) => coversTour(b, tourStart));
  // Another day than the loaded report: today/tomorrow (if published) or a past day from the archive
  const fetchable = !currentOk && regionIds.length > 0 && (daysAhead < 0 ? date >= '2021-11-01' : daysAhead <= 1);
  const [other, setOther] = useState<{ date: string; key: string; list: RegionBulletin[]; map: Map<string, RegionBulletin> } | null>(null);
  useEffect(() => {
    if (!fetchable || (other && other.date === date && other.key === key)) return;
    let alive = true;
    const provs = [...new Set(regionIds.map(providerOf))];
    loadAvalancheReport(date, provs).then((r) => { if (!alive) return; const map = byId(regionIds, (id) => bulletinFor(r, id)); setOther({ date, key, list: uniq([...map.values()]), map }); })
      .catch(() => alive && setOther({ date, key, list: [], map: new Map() }));
    return () => { alive = false; };
  }, [fetchable, date, key]); // eslint-disable-line react-hooks/exhaustive-deps

  if (currentOk) return { mode: 'valid', bulletins: current, loading: false, daysAhead, byRegion: currentMap };
  if (fetchable) {
    const got = other && other.date === date && other.key === key ? other : null;
    if (!got) return { mode: 'none', bulletins: [], loading: true, daysAhead, byRegion: NONE };
    if (got.list.length && got.list.every((b) => coversTour(b, tourStart))) return { mode: 'valid', bulletins: got.list, loading: false, daysAhead, byRegion: got.map };
  }
  // Tour day after the newest bulletin: up to 3 days as an estimate
  const newest = current.length ? Math.max(...current.map((b) => Date.parse(b.validTo))) : NaN;
  if (current.length && daysAhead >= 0 && Number.isFinite(newest) && tourStart - newest <= 3 * DAY) return { mode: 'estimate', bulletins: current, loading: false, daysAhead, byRegion: currentMap };
  return { mode: 'none', bulletins: [], loading: false, daysAhead, byRegion: NONE };
}

function byId(ids: string[], get: (id: string) => RegionBulletin | null): Map<string, RegionBulletin> {
  const m = new Map<string, RegionBulletin>();
  for (const id of ids) { const b = get(id); if (b) m.set(id, b); }
  return m;
}

function uniq(list: (RegionBulletin | null)[]): RegionBulletin[] {
  return [...new Map(list.filter((b): b is RegionBulletin => !!b).map((b) => [b.regionId, b])).values()];
}

/** Danger levels around the tour date in past winters – only loaded when there is no bulletin for the day. */
export function useDangerClimate(regionIds: string[], date: string, eleRange: [number, number] | null, enabled: boolean): DangerClimate | null | undefined {
  const key = `${regionIds.join(',')}|${date.slice(5)}|${eleRange?.map((x) => Math.round(x / 100)).join('-')}`;
  const [res, setRes] = useState<{ key: string; v: DangerClimate | null } | null>(null);
  useEffect(() => {
    if (!enabled || !regionIds.length || !eleRange || res?.key === key) return;
    let alive = true;
    dangerClimate(regionIds, date, eleRange).then((v) => alive && setRes({ key, v })).catch(() => alive && setRes({ key, v: null }));
    return () => { alive = false; };
  }, [enabled, key]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!enabled) return null;
  return res?.key === key ? res.v : undefined; // undefined = loading
}
