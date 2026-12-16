// Safety check for a planned tour: daylight, avalanche situation on the tour day (or the outlook from past winters),
// slope angle and runout zones, new snow, wind slab, wet snow and firn, via ferratas, protected areas and weather.
// Used by the planner (editable, with actions) and by the read-only detail view of a saved plan.

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Footprints, Fence, CloudRain, Sun, Sunrise, Sunset, Moon, ShieldAlert, TriangleAlert, CircleCheck, Wind, CloudSnow, Snowflake, MapPin, Trees, Clock } from 'lucide-react';
import { useApp, toast } from '../store/app';
import type { Analysis } from '../lib/analysis';
import { timeAtDistance, CONDITIONS, type Condition, type Prediction } from '../lib/model';
import { haversine } from '../lib/geo';
import { sunTimes } from '../lib/sun';
import { covers, hourIndex, driftBefore, snowBefore, nightBefore, meltFreeze, softAlong, firnWindows, tempAt, nearestHorizon, type FirnWindow } from '../lib/snow';
import { slopeAlong, horizonsAlong, elevationsFor, type SlopeStats, type Horizon } from '../lib/dem';
import { avalancheAlong, relativeHeight, avTitle, type AvHit } from '../lib/avalancheData';
import { avFeaturesAlong } from '../services/avalancheData';
import { dur, clock, meters, temp, num, dateLong } from '../lib/format';
import { regionAt, regionsAt, levelForRange, DANGER, PROBLEMS, type RegionBulletin } from '../services/avalanche';
import { useTourBulletin, useDangerClimate } from './tourBulletin';
import { treelineFor } from '../lib/treeline';
import { SMOOTH_GROUND, type Ground } from '../lib/forest';
import { riskParams, riskSpans, runoutSpans, judge, suitableLevel, EXTREME, hasPeriods, periodAt, problemHits, glideSpots, ASPECTS, ASPECT_DE, aspectIndex, type RunoutInfo, type RiskParams } from '../lib/risk';
import { forecastAt, alertsAt, windDirName, weatherClimate, type WeatherClimate, type Forecast, type Alert as WxAlert, type AlertSource } from '../services/weather';
import { updateTrack, ownerOf, type TrackDoc, type Marker } from '../services/db';
import { setRouteRisk, runoutAt, coverAt, groundAt, protectedAreasAlong, viaFerrataAlong, type Cover } from '../map/controller';
import { friendlyError } from '../lib/net';
import { dangerOutlook, snowOutlook, type SnowOutlook } from '../lib/outlook';
import { bearing, facing } from '../lib/lookAt';
export { dangerOutlook };
import { Alert, DangerBadge, Spinner } from './ui';

/** `pin`: stays visible even when it is fine (important info such as the firn window); spinner lines are always shown. */
/** `info`: neutral fact (e.g. danger level 1) – not a green „all clear“. */
export type Check = { kind: 'ok' | 'info' | 'warn' | 'danger'; text: string; /** Details behind the „?“ */ more?: string; icon: ReactNode; pin?: boolean; action?: { label: string; icon?: ReactNode; onClick: () => void }; action2?: { label: string; icon?: ReactNode; onClick: () => void } };
/** A critical section of the route (too steep for the day's danger level, runout zone, via ferrata …). */
export type Span = { from: number; to: number; path: { lat: number; lon: number }[]; note?: string };

export interface SafetyInput {
  a: Analysis | null;
  pred: Prediction | null;
  date: string;
  startTime: string;
  condition: Condition;
  /** Planner only: take over a suggested start time */
  setStart?: (hhmm: string) => void;
  /** Planner only: action that reroutes around critical sections */
  avoid?: (list: Span[]) => Check['action'];
  /** Planner only: suggest the winter routing */
  winterHint?: Check['action'];
  /** Planner only: take over a suggested condition (from the snow depth) */
  setCondition?: (c: Condition) => void;
  /** Saved tour: critical sections can be stored as danger markers */
  track?: TrackDoc | null;
}

/** What each avalanche problem means on the route (EAWS problem descriptions, SLF/LWD advice), short. */
const PROBLEM_ADVICE: Record<string, string> = {
  new_snow: 'Während und 1–3 Tage nach Schneefall schon durch eine Person auslösbar. Steilhänge dieser Lagen meiden, bis sich der Neuschnee gesetzt hat.',
  wind_slab: 'Frische Triebschneepakete hinter Graten, in Rinnen und Mulden meiden. Oft kissenförmig, hell, hohl klingend, brechen bei Belastung. Meist nach 2–3 Tagen stabiler.',
  persistent_weak_layers: 'Schwachschicht tief in der Altschneedecke: schwer erkennbar, Fernauslösungen und große Lawinen möglich, oft an schneearmen Stellen und Übergängen von wenig zu viel Schnee. „Wumm“ und Risse sind Alarmzeichen. Hält oft wochenlang an, defensiv bleiben, große Abstände.',
  wet_snow: 'Mit Erwärmung und Sonne im Tagesverlauf; nach klarer, kalter Nacht vormittags meist günstig. Früh starten, früh zurück. Tiefes Einsinken (über den Schuh) und Schneebälle, die den Hang hinabrollen, sind Alarmzeichen.',
  gliding_snow: 'Die ganze Schneedecke gleitet auf glattem Grund (Gras, Platten), zu jeder Tageszeit, kaum vorhersagbar. Nicht unter Gleitschneerissen („Fischmäulern“) aufhalten, zügig queren.',
  cornices: 'Wechten brechen oft weit hinter der Abbruchkante und können Lawinen auslösen. Abstand zur Gratkante halten.',
};

function useWeatherClimate(pt: { lat: number; lon: number; ele: number | null } | null, date: string): WeatherClimate | null {
  const key = pt && pt.ele != null ? `${pt.lat.toFixed(2)},${pt.lon.toFixed(2)},${Math.round(pt.ele / 50)}|${date.slice(5)}` : '';
  const [res, setRes] = useState<{ key: string; v: WeatherClimate | null } | null>(null);
  useEffect(() => {
    if (!key || res?.key === key) return;
    let alive = true;
    const t = setTimeout(() => weatherClimate(pt!.lat, pt!.lon, pt!.ele!, date).then((v) => alive && setRes({ key, v })).catch(() => alive && setRes({ key, v: null })), 400);
    return () => { alive = false; clearTimeout(t); };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return key && res?.key === key ? res.v : null;
}

/** Store critical sections as danger markers on a saved tour (owner or co-editor), skipping spots already marked. */
function markAction(t: TrackDoc | null | undefined, uid: string | undefined, list: Span[]): Check['action'] {
  if (!t || !uid || !list.length) return undefined;
  const spots = list.map((x) => {
    const m = x.path[Math.floor(x.path.length / 2)] ?? x.path[0];
    return m ? { lat: m.lat, lon: m.lon, d: (x.from + x.to) / 2, note: x.note ?? 'Kritische Stelle (Lawinen-Check)' } : null;
  }).filter((x): x is NonNullable<typeof x> => !!x)
    .filter((x) => !t.markers.some((m) => m.type === 'gefahr' && haversine(m, x) < 80));
  if (!spots.length) return undefined;
  return {
    label: spots.length === 1 ? 'Markieren' : `${spots.length} markieren`, icon: <MapPin size={14} />,
    onClick: () => {
      const now = Date.now();
      const add: Marker[] = spots.map((x, k) => ({ id: `${now.toString(36)}${k}`, lat: x.lat, lon: x.lon, ele: null, d: x.d, type: 'gefahr', note: x.note.slice(0, 300), createdAt: now }));
      updateTrack(ownerOf(t, uid), t.id, { markers: [...t.markers, ...add].slice(0, 200) })
        .then(() => toast({ kind: 'success', text: add.length === 1 ? 'Gefahrenstelle markiert.' : `${add.length} Gefahrenstellen markiert.` }))
        .catch((e) => toast({ kind: 'error', text: friendlyError(e, 'Nicht gespeichert.') }));
    },
  };
}

export function useSafetyCheck(i: SafetyInput) {
  const { a, pred } = i;
  const uid = useApp((st) => st.user?.uid);
  const start = useMemo(() => { const [h, m] = i.startTime.split(':').map(Number); const [y, mo, d] = i.date.split('-').map(Number); return new Date(y, mo - 1, d, h || 0, m || 0).getTime(); }, [i.date, i.startTime]);
  const sun = a ? sunTimes(a.points[0].lat, a.points[0].lon, i.date) : null;
  const arrival = pred ? start + pred.total * 1000 : null;
  const arrivalLate = pred ? start + pred.high * 1000 : null;
  const top = useMemo(() => {
    if (!a) return null;
    let bi = 0; a.ele.forEach((e, i) => { if (e != null && e > (a.ele[bi] ?? -1e9)) bi = i; });
    return { d: a.cum[bi], ele: a.ele[bi], lat: a.points[bi].lat, lon: a.points[bi].lon };
  }, [a]);

  // Extra data (slope angle, avalanche, weather) – loaded with a delay
  const [slopes, setSlopes] = useState<SlopeStats | null>(null);
  const [region, setRegion] = useState<{ id: string; name: string } | null>(null);
  const [fc, setFc] = useState<Forecast | null>(null);
  const [alerts, setAlerts] = useState<WxAlert[] | null>(null);
  const [alertSrc, setAlertSrc] = useState<AlertSource | null>(null);
  const [alertFail, setAlertFail] = useState(false);
  const [extraErr, setExtraErr] = useState<string | null>(null);
  useEffect(() => {
    setSlopes(null); setRegion(null); setFc(null); setAlerts(null); setAlertFail(false); setExtraErr(null);
    if (!a || a.points.length < 2) return;
    let alive = true;
    const t = setTimeout(async () => {
      const first = a.points[0];
      regionAt(first.lat, first.lon).then((r) => alive && setRegion(r)).catch(() => {});
      alertsAt(first.lat, first.lon).then((r) => { if (alive) { setAlerts(r.alerts); setAlertSrc(r.source); } }).catch(() => { if (alive) { setAlerts(null); setAlertSrc(null); setAlertFail(true); } });
      if (top) forecastAt(top.lat, top.lon, top.ele).then((f) => alive && setFc(f)).catch((e) => alive && setExtraErr(friendlyError(e)));
      slopeAlong(a.points, a.cum).then((r) => alive && setSlopes(r)).catch(() => {});
    }, 600);
    return () => { alive = false; clearTimeout(t); };
  }, [a, top]);

  // Warning region of every route sample (each section is judged with the bulletin of its own region) and protected
  // areas along the whole route
  const [sampleRegions, setSampleRegions] = useState<(string | null)[] | null>(null);
  const [routeRegions, setRouteRegions] = useState<{ id: string; name: string }[]>([]);
  const [protectedHits, setProtectedHits] = useState<{ name: string; from: number; to: number }[]>([]);
  const [vfHits, setVfHits] = useState<ReturnType<typeof viaFerrataAlong>>([]);
  useEffect(() => {
    setSampleRegions(null); setRouteRegions([]); setProtectedHits([]); setVfHits([]);
    if (!slopes) return;
    let alive = true;
    const smp = slopes.samples;
    regionsAt(smp).then((rs) => {
      if (!alive) return;
      const seen = new Map<string, { id: string; name: string }>();
      for (const r of rs) if (r && !seen.has(r.id)) seen.set(r.id, r);
      setSampleRegions(rs.map((r) => r?.id ?? null));
      setRouteRegions([...seen.values()]);
    }).catch(() => {});
    setProtectedHits(protectedAreasAlong(smp));
    setVfHits(viaFerrataAlong(smp));
    return () => { alive = false; };
  }, [slopes]);

  // Dense forest along the route (canopy height map, OpenStreetMap outside): too-steep spots there are reported separately
  const [cover, setCover] = useState<(Cover | null)[] | null>(null);
  useEffect(() => {
    setCover(null);
    if (!slopes || i.condition === 'schneefrei') return;
    let alive = true;
    const timeout = new Promise<null>((r) => setTimeout(() => r(null), 15000));
    Promise.race([coverAt(slopes.samples), timeout]).then((f) => alive && setCover(f ?? [])).catch(() => alive && setCover([]));
    return () => { alive = false; };
  }, [slopes, i.condition]);
  const forest = useMemo(() => cover && cover.map((c) => (c ? c.cls === 3 : null)), [cover]);

  // Avalanche structures and known avalanche paths along the route (static data, loaded for the route itself – not
  // only what the map shows). dz = structure elevation minus route elevation at the closest point.
  const [avHits, setAvHits] = useState<(AvHit & { dz: number | null })[] | null>(null);
  const [avFailed, setAvFailed] = useState(false);
  useEffect(() => {
    setAvHits(null); setAvFailed(false);
    if (!slopes || i.condition === 'schneefrei') return;
    let alive = true;
    const smp = slopes.samples;
    avFeaturesAlong(smp).then(async (r) => {
      const hits = avalancheAlong(smp, r.features);
      const eles = hits.length ? await elevationsFor(hits.map((h) => h.at)).catch(() => hits.map(() => null)) : [];
      if (!alive) return;
      setAvHits(hits.map((h, k) => ({ ...h, dz: eles[k] != null && h.near.ele != null ? eles[k]! - h.near.ele : null })));
      setAvFailed(r.failed > 0);
    }).catch(() => { if (alive) { setAvHits([]); setAvFailed(true); } });
    return () => { alive = false; };
  }, [slopes, i.condition]);

  const report = useApp((st) => st.avalanche);
  // Bulletin for the tour day (not simply today's): see tourBulletin.ts. The highest level of all warning regions
  // the route touches is what counts.
  const regionIds = useMemo(() => (routeRegions.length ? routeRegions.map((r) => r.id) : region ? [region.id] : []), [routeRegions, region]);
  const tb = useTourBulletin(regionIds, i.date, start, report);
  const routeBulletins = tb.bulletins;
  const bulletin = routeBulletins.length ? routeBulletins.reduce((m, b) => (b.maxLevel > m.maxLevel ? b : m)) : null;
  // Surface along the route (OpenStreetMap) – only needed when a bulletin names gliding snow
  const glide = routeBulletins.some((b) => b.problems.some((p) => p.type === 'gliding_snow'));
  const [ground, setGround] = useState<(Ground | null)[] | null>(null);
  useEffect(() => {
    setGround(null);
    if (!slopes || !glide || i.condition === 'schneefrei') return;
    let alive = true;
    const timeout = new Promise<null>((r) => setTimeout(() => r(null), 15000));
    Promise.race([groundAt(slopes.samples), timeout]).then((g) => alive && setGround(g ?? [])).catch(() => alive && setGround([]));
    return () => { alive = false; };
  }, [slopes, glide, i.condition]);
  const eleRange = useMemo<[number, number] | null>(() => (a && a.stats.minEle != null && a.stats.maxEle != null ? [a.stats.minEle, a.stats.maxEle] : null), [a]);
  const climate = useDangerClimate(regionIds, i.date, eleRange, !!slopes && tb.mode === 'none' && !tb.loading && tb.daysAhead > 0);
  const day = fc?.days.find((d) => d.date === i.date) ?? null;
  // Beyond the forecast: how was the weather around this date in past years?
  const farAhead = !!fc && !day && tb.daysAhead > 0;
  const low = useMemo(() => (a && a.ele[0] != null ? { lat: a.points[0].lat, lon: a.points[0].lon, ele: a.ele[0] } : null), [a]);
  const climateWx = useWeatherClimate(farAhead ? top : null, i.date);
  // Snow at the start only matters if it is clearly lower than the highest point
  const climateLow = useWeatherClimate(farAhead && low && top?.ele != null && top.ele - low.ele! >= 300 ? low : null, i.date);
  const snowTop = climateWx ? snowOutlook(climateWx) : null, snowLow = climateLow ? snowOutlook(climateLow) : null;
  // Without a bulletin (days ahead): judge the slopes at the level usual around this date, so critical spots still show
  const usual = !bulletin && climate ? dangerOutlook(climate).typical : null;
  const params = useMemo(() => (bulletin && bulletin.maxLevel > 0 ? riskParams(bulletin)
    : usual ? { bands: [{ level: usual, lo: -1e4, hi: 1e4 }], core: [], maxLevel: usual } : null), [bulletin, usual]);
  // Bulletin per route sample: the one of the sample's warning region; samples outside all regions (or whose region
  // has no bulletin) use the highest-rated bulletin of the route.
  const sampleBulletins = useMemo(() => {
    if (!slopes || !bulletin) return null;
    return slopes.samples.map((_, k) => {
      const id = sampleRegions?.[k];
      const b = id ? tb.byRegion.get(id) : undefined;
      return b && b.maxLevel > 0 ? b : bulletin;
    });
  }, [slopes, bulletin, sampleRegions, tb.byRegion]);
  // Morning/afternoon: many bulletins (esp. in spring) rate the afternoon higher. Each slope is judged with the part
  // of the day in which the route passes it (walking time forecast).
  const periods = useMemo(() => {
    if (!sampleBulletins || !sampleBulletins.some(hasPeriods) || !pred || !slopes) return null;
    return { per: slopes.samples.map((q) => periodAt(start + timeAtDistance(pred, q.d) * 1000)) };
  }, [sampleBulletins, pred, slopes, start]);
  // Parameters per bulletin and part of the day (computed once per bulletin, not per sample)
  const paramsOf = useMemo(() => {
    const cache = new Map<RegionBulletin, { all: RiskParams; earlier: RiskParams; later: RiskParams; split: boolean }>();
    return (b: RegionBulletin) => {
      let c = cache.get(b);
      if (!c) { const split = hasPeriods(b); c = { all: riskParams(b), earlier: split ? riskParams(b, 'earlier') : riskParams(b), later: split ? riskParams(b, 'later') : riskParams(b), split }; cache.set(b, c); }
      return c;
    };
  }, []);
  /** Parameters for sample k and a stable key for grouping (bulletin region + part of the day). */
  const pKey = useMemo(() => {
    if (sampleBulletins) return (k: number): { p: RiskParams; key: string } => {
      const b = sampleBulletins[k], c = paramsOf(b);
      const part = periods && c.split ? periods.per[k] : 'all';
      return { p: part === 'all' ? c.all : c[part], key: `${b.regionId}|${b.validFrom}|${part}` };
    };
    return params ? () => ({ p: params, key: 'usual' }) : null;
  }, [sampleBulletins, paramsOf, periods, params]);
  const pAt = useMemo(() => (pKey ? (k: number) => pKey(k).p : null), [pKey]);
  const inForest = useMemo(() => (forest ? (k: number) => forest[k] === true : () => false), [forest]);
  const spans = useMemo(() => (pAt && slopes ? riskSpans(slopes.samples, pAt, 60, inForest) : []), [pAt, slopes, inForest]);
  // Runout zones: does the route lie below a slope that is critical today? (computed in the worker, ~1 s) – grouped by
  // bulletin and part of the day, each group with its own parameters
  const [runHits, setRunHits] = useState<(RunoutInfo | null)[] | null>(null);
  useEffect(() => {
    setRunHits(null);
    if (!pKey || !slopes) return;
    let alive = true;
    const smp = slopes.samples;
    const groups = new Map<string, { p: RiskParams; idx: number[] }>();
    smp.forEach((_, k) => { const { p, key } = pKey(k); const g = groups.get(key); if (g) g.idx.push(k); else groups.set(key, { p, idx: [k] }); });
    const timeout = new Promise<null>((r) => setTimeout(() => r(null), 25000));
    const calc = Promise.all([...groups.values()].map((g) => runoutAt(g.idx.map((k) => smp[k]), g.p).then((h) => ({ g, h })))).then((res) => {
      const out: (RunoutInfo | null)[] = smp.map(() => null);
      for (const { g, h } of res) g.idx.forEach((k, j) => { out[k] = h[j]; });
      return out;
    });
    Promise.race([calc, timeout]).then((h) => alive && setRunHits(h ?? smp.map(() => null))).catch(() => alive && setRunHits(smp.map(() => null)));
    return () => { alive = false; };
  }, [pKey, slopes]);
  const runSpans = useMemo(() => {
    if (!pAt || !slopes || !runHits) return [];
    const smp = slopes.samples;
    // Don't report spots twice that are already too steep themselves
    return runoutSpans(smp, runHits, (k) => smp[k].ele != null && judge(pAt(k), smp[k].slope, smp[k].ele!, smp[k].aspect).cls > 0);
  }, [pAt, slopes, runHits]);
  // Critical spots with an explanation (map popups, list in the plan view): what is it, and why?
  const riskSpots = useMemo(() => {
    const asp = (deg: number) => ASPECT_DE[ASPECTS[aspectIndex(deg)]];
    const mid = (path: { lat: number; lon: number }[]) => path[Math.floor(path.length / 2)] ?? path[0];
    const slope = spans.map((x) => ({
      kind: 'slope' as const, cls: x.cls, path: x.path, d: x.from, at: mid(x.path), look: { ...mid(x.path), ele: x.ele as number | null, heading: facing(x.aspect) },
      title: `${Math.round(x.maxSlope)}° ${asp(x.aspect)}-Hang · km ${num(x.from / 1000, 1)}`,
      why: x.cls === 2
        ? `Auf ${meters(x.ele)} steiler als ${x.limit}°, der Grenze bei Stufe ${x.level}${usual ? ' (üblich um dieses Datum)' : ''}.${x.core ? ' In der Kernzone des Lawinenproblems.' : x.outside ? ` Außerhalb der Kernzone, daher eine Stufe weniger als im Bericht (${x.base}).` : ''}`
        : x.forest ? `Auf ${meters(x.ele)} steiler als ${x.limit}° (Stufe ${x.level}), laut Baumhöhenkarte aber in dichtem Wald. Dichter Wald hält die Schneedecke, Schneisen, Lichtungen und Waldränder nicht. Vor Ort prüfen.`
        : x.level <= 1 ? `Auf ${meters(x.ele)} extrem steil (über ${x.limit}°). Bei Stufe 1 sind Lawinen dort vereinzelt möglich, meist kleine Rutsche, die aber mitreißen und abstürzen lassen können.`
        : `Auf ${meters(x.ele)} knapp unter der Grenze von ${x.limit}° bei Stufe ${x.level}${usual ? ' (üblich um dieses Datum)' : ''}${x.core ? ', Kernzone' : x.outside ? `, außerhalb der Kernzone (Bericht ${x.base})` : ''}. Steilstufen vor Ort prüfen.`,
    }));
    const run = runSpans.map((x) => ({
      kind: 'run' as const, cls: x.cls, path: x.path, d: x.from, at: mid(x.path), src: x.worst.lat != null && x.worst.lon != null ? { lat: x.worst.lat, lon: x.worst.lon } : null,
      // Google Earth etc.: look at the release area, seen from the route
      look: x.worst.lat != null && x.worst.lon != null
        ? { lat: x.worst.lat, lon: x.worst.lon, ele: x.worst.ele as number | null, heading: bearing(mid(x.path), { lat: x.worst.lat, lon: x.worst.lon }) }
        : { ...mid(x.path), ele: null, heading: facing(x.worst.aspect) },
      title: `Lawinen-Auslauf · km ${num(x.from / 1000, 1)}`,
      why: `Unter einem ${x.worst.slope}° steilen ${asp(x.worst.aspect)}-Hang (${meters(x.worst.ele)}, ${meters(x.worst.dist)} entfernt, ${meters(x.worst.drop)} höher). Lawinen von dort können den Weg erreichen${x.cls === 2 ? '' : ' (nur große)'}. Roter Punkt = Anrissgebiet.`,
    }));
    return [...slope, ...run].sort((p, q) => q.cls - p.cls || p.d - q.d);
  }, [spans, runSpans, usual]);
  useEffect(() => {
    setRouteRisk(riskSpots.filter((x) => x.kind === 'slope'), riskSpots.filter((x) => x.kind === 'run'));
    return () => setRouteRisk([], []);
  }, [riskSpots]);

  // Terrain horizon along the route (ridges shading the slopes) – for sun and firn timing
  const [horizons, setHorizons] = useState<Horizon[]>([]);
  useEffect(() => {
    setHorizons([]);
    if (!slopes || i.condition === 'schneefrei') return;
    let alive = true;
    const t = setTimeout(() => horizonsAlong(slopes.samples).then((h) => alive && setHorizons(h)).catch(() => {}), 300);
    return () => { alive = false; clearTimeout(t); };
  }, [slopes, i.condition]);

  // Weather and snow for the planned start (not "now"): the 72 h before the start, the night before and the tour hours
  const wx = useMemo(() => {
    if (!fc || !pred || !a || a.stats.maxEle == null) return null;
    const series = fc.series, zf = fc.elevation;
    const end = start + pred.high * 1000;
    if (!covers(series, start - 72 * 3600_000, end)) return null;
    const hi = a.stats.maxEle, lo = a.stats.minEle ?? hi;
    const at = series[hourIndex(series, start)];
    const snowDepth = at?.snowDepth ?? null;
    const drift = driftBefore(series, start, snowDepth);
    const newSnow = snowBefore(series, start, 72);
    // Temperature during the snowfall (weighted by snowfall) at the highest point – cold new snow bonds badly
    let sw = 0, st = 0;
    for (const h of series) if (h.t > start - 72 * 3600_000 && h.t <= start && h.snow > 0) { sw += h.snow; st += h.snow * tempAt(h, zf, a.stats.maxEle); }
    const snowTemp = sw > 0 ? st / sw : null;
    // Snow-related checks only with snow: condition not "schneefrei" and the model has snow (or fresh snow)
    const snowy = i.condition !== 'schneefrei' && (snowDepth == null || snowDepth >= 0.05 || newSnow >= 5);
    const night = nightBefore(series, zf, hi, start), nightLow = nightBefore(series, zf, lo, start);
    const mf = meltFreeze(series, zf, hi, start);
    const tAt = (d: number) => start + timeAtDistance(pred, d) * 1000;
    const soft = snowy && slopes ? softAlong(series, zf, i.date, slopes.samples, tAt, 30, horizons) : [];
    // Firn: aspects of the route's slopes ≥ 20°, at their mean elevation
    let firn: FirnWindow[] = [], firnEle = hi;
    if (snowy && mf && night && night.refreeze !== 'none' && slopes) {
      const steep = slopes.samples.filter((q) => q.slope >= 20 && q.ele != null);
      const secs = [...new Set(steep.map((q) => aspectIndex(q.aspect)))].sort((x, y) => ((x + 7) % 8) - ((y + 7) % 8));
      firnEle = steep.length ? Math.round(steep.reduce((m, q) => m + q.ele!, 0) / steep.length / 100) * 100 : hi;
      // location: the steep part closest to the mean elevation (its horizon decides when the sun arrives)
      const c = steep.length ? steep.reduce((m, q) => (Math.abs(q.ele! - firnEle) < Math.abs(m.ele! - firnEle) ? q : m)) : a.points[0];
      firn = firnWindows(series, zf, i.date, (secs.length ? secs : [2, 4, 6]).slice(0, 5).map((k) => k * 45), firnEle, c.lat, c.lon, nearestHorizon(horizons, c.lat, c.lon));
    }
    // Weather during the tour at the highest point
    let gust = 0, precip = 0, snowT = 0, chill = Infinity, chillT = 0;
    for (const h of series) {
      if (h.t <= start || h.t > end + 3600_000) continue;
      gust = Math.max(gust, h.gust); precip += h.precip; snowT += h.snow;
      const tt = tempAt(h, zf, hi), v = Math.max(5, h.wind);
      const wc = v > 5 && tt < 10 ? 13.12 + 0.6215 * tt - 11.37 * v ** 0.16 + 0.3965 * tt * v ** 0.16 : tt;
      if (wc < chill) { chill = wc; chillT = tt; }
    }
    return { drift, newSnow, snowTemp, snowy, night, nightLow, mf, soft, firn, firnEle, gust, precip, snowT, chill, chillT, snowDepth };
  }, [fc, pred, a, start, slopes, i.date, i.condition, horizons]);

  const checks: Check[] = [];
  const avoidAction = (list: Span[]): Check['action'] => i.avoid?.(list);
  const mark = (list: Span[]): Check['action'] => markAction(i.track, uid, list);
  if (pred && sun && arrival) {
    const marginMin = (sun.sunset.getTime() - arrivalLate!) / 60000;
    const latest = sun.sunset.getTime() - (arrivalLate! - start);
    if (arrival > sun.dusk.getTime()) checks.push({ kind: 'danger', icon: <Moon size={16} />, text: `Ankunft erst im Dunkeln (${clock(arrival)})`, more: `Dunkel ab ${clock(sun.dusk)}. Früher starten oder Tour kürzen, Stirnlampe mitnehmen.` });
    else if (marginMin < 0) checks.push({ kind: 'warn', icon: <Sunset size={16} />, text: `Knapp: Ankunft evtl. nach Sonnenuntergang (${clock(sun.sunset)})`, more: 'Bei langsamem Tempo. Stirnlampe einpacken.' });
    else checks.push({ kind: 'ok', icon: <Sunset size={16} />, text: `${dur(marginMin * 60)} Puffer bis Sonnenuntergang`, more: `Sonnenuntergang ${clock(sun.sunset)}${latest > start ? `, spätester Start ${clock(latest)} Uhr (langsames Tempo gerechnet)` : ''}.` });
    if (start < sun.dawn.getTime()) checks.push({ kind: 'warn', icon: <Sunrise size={16} />, text: `Start im Dunkeln (Dämmerung ${clock(sun.dawn)})` });
  }
  // Avalanche situation on the tour day
  const tourDay = dateLong(i.date);
  const lage = tb.mode === 'estimate' ? 'laut aktuellem Bericht' : tb.daysAhead === 0 ? 'heute' : `am ${tourDay}`;
  const aspectDe = (deg: number) => ASPECT_DE[ASPECTS[aspectIndex(deg)]];
  if (tb.loading) checks.push({ kind: 'ok', pin: true, icon: <Spinner size={16} />, text: 'Lawinenbericht wird geladen …' });
  else if (bulletin) {
    const lvl = bulletin.maxLevel;
    const rl = eleRange ? levelForRange(bulletin, eleRange[0], eleRange[1]) : lvl;
    const probs = [...new Set(bulletin.problems.map((x) => PROBLEMS[x.type]?.label).filter((x): x is string => !!x && x !== 'Günstige Situation' && x !== 'Kein ausgeprägtes Problem'))];
    const details = [`${bulletin.regionName}: Stufe ${lvl}${rl < lvl ? `, in den Höhen der Route (bis ${meters(eleRange![1])}) Stufe ${rl}` : ''}.`, probs.length ? `Probleme: ${probs.join(', ')}.` : ''];
    if (tb.mode === 'valid') {
      // Level 1 is neutral, never green; a lower level in the route's heights is said inline (the region card shows the maximum)
      checks.push({ kind: rl >= 3 ? 'danger' : rl === 2 ? 'warn' : 'info', pin: true, icon: <ShieldAlert size={16} />, text: rl < lvl ? `Lawinengefahr Stufe ${rl} in Routenhöhe (bis ${meters(eleRange![1])}), darüber Stufe ${lvl}` : `Lawinengefahr Stufe ${rl} (${DANGER[rl].label})`, more: details.join(' ') });
    } else {
      const trend = bulletin.trend === 'decreasing' ? ' Tendenz: abnehmend.' : bulletin.trend === 'increasing' ? ' Tendenz: zunehmend.' : bulletin.trend === 'steady' ? ' Tendenz: gleichbleibend.' : '';
      checks.push({ kind: 'warn', icon: <ShieldAlert size={16} />, text: `Noch kein Bericht, vorläufig Stufe ${rl}`, more: `Der Bericht für ${tourDay} erscheint am Vorabend gegen 17 Uhr. Bis dahin gilt der aktuelle als Orientierung. ${details.join(' ')}${trend}` });
    }
    if (slopes && i.condition !== 'schneefrei') {
      // each bulletin only for the route sections in its region
      for (const b of routeBulletins.length ? routeBulletins : [bulletin]) {
        const idx = slopes.samples.map((_, k) => k).filter((k) => !sampleBulletins || sampleBulletins[k] === b);
        if (!idx.length) continue;
        const c = problemCheck(b, idx.map((k) => slopes.samples[k]), periods ? idx.map((k) => periods.per[k]) : null, routeBulletins.length > 1);
        if (c) checks.push(c);
        const g = ground && cover && glideCheck(b, idx.map((k) => slopes.samples[k]), idx.map((k) => ground[k] ?? null), idx.map((k) => cover[k] ?? null), routeBulletins.length > 1);
        if (g) checks.push(g);
      }
    }
    if (periods && hasPeriods(bulletin)) {
      const am = paramsOf(bulletin).earlier.maxLevel, pm = paramsOf(bulletin).later.maxLevel;
      const pmOnRoute = periods.per.some((x) => x === 'later'), amOnRoute = periods.per.some((x) => x === 'earlier');
      if (am !== pm) checks.push({
        kind: pm > am && pmOnRoute ? 'warn' : 'info', icon: <Clock size={16} />,
        text: `Vormittags Stufe ${am}, nachmittags Stufe ${pm}`,
        more: `Der Bericht unterscheidet die Tageszeit. Meist steigt die Gefahr durch Erwärmung und Sonne im Tagesverlauf. Der Check bewertet jeden Hang mit der Stufe zur geplanten Durchgangszeit${amOnRoute && pmOnRoute ? ' (die Route reicht über Mittag hinaus)' : pmOnRoute ? ' (die Route liegt am Nachmittag)' : ' (die Route liegt am Vormittag)'}. Bei Verzögerung gilt die Nachmittagsstufe.`,
      });
    }
    const levels = new Set(routeBulletins.map((b) => b.maxLevel));
    if (routeBulletins.length > 1 && levels.size > 1) checks.push({ kind: 'warn', icon: <ShieldAlert size={16} />, text: 'Mehrere Warnregionen mit unterschiedlicher Stufe', more: `${routeBulletins.map((b) => `${b.regionName}: Stufe ${b.maxLevel}`).join(', ')}. Jeder Abschnitt wird mit dem Bericht seiner Region bewertet; die Übersicht oben nennt die höchste Stufe.` });
  } else if (slopes && tb.daysAhead > 0) {
    // Planned further ahead: which level does the route suit, and which level was usual at this time of year?
    const fit = suitableLevel(slopes.samples);
    checks.push({ kind: fit.level >= 3 ? 'ok' : 'warn', pin: true, icon: <ShieldAlert size={16} />, text: fit.level >= 4 ? 'Route passt bis Stufe 4' : `Route passt bis Stufe ${fit.level} (${DANGER[fit.level].label})`,
      more: `Noch kein Lawinenbericht für ${tourDay}. Nach der Reduktionsmethode${fit.level < 4 ? ` ist ab Stufe ${fit.level + 1} die steilste Stelle (${Math.round(fit.steepest)}°) zu steil` : ' bleibt die Route unter 30°; Auslaufbereiche oberhalb beachten'}. Das gilt für die Kernzonen des Berichts; außerhalb ist es meist eine Stufe günstiger.` });
    if (climate) {
      const o = dangerOutlook(climate);
      const years = climate.from === climate.to ? `${climate.from}` : `${climate.from}–${climate.to}`;
      const fits = o.typical <= fit.level, altFits = o.alt == null || o.alt.level <= fit.level;
      checks.push({
        kind: !fits ? 'danger' : !altFits ? 'warn' : 'ok', pin: true, icon: <ShieldAlert size={16} />,
        text: `Erwartet: meist Stufe ${o.typical}${o.alt ? `, ${o.alt.word} Stufe ${o.alt.level}` : ''}${!fits ? ', zu steil' : !altFits ? `, bei ${o.alt!.level} zu steil` : ''}`,
        more: `So lauteten die Berichte um dieses Datum in den Wintern ${years} (${climate.days} Tage). ${fits && altFits ? 'Dazu passt die Route.' : 'Ausweichziel einplanen.'} Den gültigen Bericht gibt es am Vorabend.`,
      });
    } else if (climate === undefined) checks.push({ kind: 'ok', pin: true, icon: <Spinner size={16} />, text: 'Lawinenlage früherer Winter wird geladen …' });
  } else if (region && report && !tb.loading) checks.push({ kind: 'warn', icon: <ShieldAlert size={16} />, text: `Kein Lawinenbericht für ${tourDay}`, more: region.name });
  if (spans.length || (bulletin && slopes && bulletin.maxLevel > 0)) {
    const bad = spans.filter((x) => x.cls === 2), edge = spans.filter((x) => x.cls === 1 && !x.forest), wood = spans.filter((x) => x.cls === 1 && x.forest);
    const where = (list: typeof spans) => list.slice(0, 4).map((x) => `km ${num(x.from / 1000, 1)}: ${Math.round(x.maxSlope)}° ${aspectDe(x.aspect)}, ${meters(x.ele)}${x.core ? ', Kernzone' : x.outside ? `, außerhalb der Kernzone: Stufe ${x.level} statt ${x.base}` : ''}`).join(' · ') + (list.length > 4 ? ` · +${list.length - 4}` : '');
    const n = (l: unknown[]) => (l.length === 1 ? '1 Stelle' : `${l.length} Stellen`);
    if (bad.length) checks.push({ kind: 'danger', icon: <TriangleAlert size={16} />, text: usual ? `${n(bad)} zu steil bei Stufe ${usual}` : `${n(bad)} zu steil für die Lawinenlage`, more: `${where(bad)}.${usual ? ` Stufe ${usual} ist um dieses Datum üblich, der Bericht am Vorabend entscheidet.` : ''} Nach der Reduktionsmethode ${lage} meiden. Rot auf der Karte.`, action: avoidAction(bad), action2: mark(bad.map((x) => ({ ...x, note: `Lawinen: ${Math.round(x.maxSlope)}° ${aspectDe(x.aspect)}-Hang, zu steil bei Stufe ${x.level}` }))) });
    else if (edge.length && edge.every((x) => x.level <= 1)) checks.push({ kind: 'warn', icon: <TriangleAlert size={16} />, text: `${n(edge)} extrem steil (über ${EXTREME}°)`, more: `${where(edge)}. Bei Stufe 1 gibt es keine Neigungsgrenze, laut EAWS sind Lawinen aber vereinzelt im extremen Steilgelände möglich, meist kleine Rutsche, die mitreißen können. Einzeln gehen, Absturzgefahr. Orange auf der Karte.`, action: mark(edge.map((x) => ({ ...x, note: `Lawinen: ${Math.round(x.maxSlope)}° ${aspectDe(x.aspect)}-Hang, extrem steil` }))) });
    else if (edge.length) checks.push({ kind: 'warn', icon: <TriangleAlert size={16} />, text: `${n(edge)} im Grenzbereich${usual ? ` (Stufe ${usual})` : ''}`, more: `${where(edge)}. Steilstufen vor Ort genau prüfen.`, action: mark(edge.map((x) => ({ ...x, note: `Lawinen: ${Math.round(x.maxSlope)}° ${aspectDe(x.aspect)}-Hang, Grenzbereich` }))) });
    else if (bulletin && bulletin.maxLevel === 1 && slopes && slopes.max >= EXTREME) checks.push({ kind: 'warn', icon: <TriangleAlert size={16} />, text: `Extrem steile Stellen (bis ${Math.round(slopes.max)}°)`, more: 'Bei Stufe 1 gibt es keine Neigungsgrenze, aber schon kleine Rutsche können mitreißen. Einzeln gehen, Absturzgefahr.' });
    else if (!wood.length) checks.push({ kind: 'ok', icon: <CircleCheck size={16} />, text: 'Route unter der Grenzneigung', more: runSpans.length || !runHits ? 'Nach der Reduktionsmethode für die Lawinenlage.' : 'Auch keine Auslaufbereiche kritischer Hänge.' });
    if (wood.length) checks.push({ kind: 'warn', icon: <Trees size={16} />, text: `${n(wood)} zu steil, aber im Wald`, more: `${where(wood)}. Laut Baumhöhenkarte in dichtem Wald (über 50 % Bäume über 5 m): Er verankert die Schneedecke, Schneebretter sind dort selten. Lärchen ohne Nadeln, frische Kahlschläge, Schneisen und Waldränder schützen aber kaum. Vor Ort prüfen. Orange auf der Karte.`, action: mark(wood.map((x) => ({ ...x, note: `Lawinen: ${Math.round(x.maxSlope)}° ${aspectDe(x.aspect)}-Hang im Wald, zu steil bei Stufe ${x.level}` }))) });
  }
  if (runSpans.length) {
    const bad = runSpans.filter((x) => x.cls === 2), edge = runSpans.filter((x) => x.cls === 1);
    const desc = (x: (typeof runSpans)[number]) => `km ${num(x.from / 1000, 1)}${x.to - x.from >= 100 ? `–${num(x.to / 1000, 1)}` : ''}: unter ${x.worst.slope}° ${aspectDe(x.worst.aspect)}-Hang (${meters(x.worst.dist)} entfernt)`;
    const list = (l: typeof runSpans) => l.slice(0, 3).map(desc).join(' · ') + (l.length > 3 ? ` · +${l.length - 3}` : '');
    if (bad.length) checks.push({ kind: 'danger', icon: <TriangleAlert size={16} />, text: `Lawinen-Auslauf: ${bad.length === 1 ? '1 Abschnitt' : `${bad.length} Abschnitte`}`, more: `${list(bad)}. Lawinen aus dem Hang können den Weg erreichen, ${lage} meiden oder zügig einzeln queren. Rot gestrichelt auf der Karte.`, action: avoidAction(bad), action2: mark(bad.map((x) => ({ ...x, note: `Lawinen-Auslauf (${x.worst.slope}° ${aspectDe(x.worst.aspect)}-Hang), zügig queren` }))) });
    if (edge.length) checks.push({ kind: 'warn', icon: <TriangleAlert size={16} />, text: 'Auslauf großer Lawinen möglich', more: `${list(edge)}. Abstand halten, nicht im Auslauf rasten.`, action: mark(edge.map((x) => ({ ...x, note: `Auslauf großer Lawinen (${x.worst.slope}° ${aspectDe(x.worst.aspect)}-Hang)` }))) });
  } else if (params && slopes && !runHits) checks.push({ kind: 'ok', pin: true, icon: <Spinner size={16} />, text: 'Auslaufbereiche werden geprüft …' });
  if (avHits && i.condition !== 'schneefrei') {
    // Danger level that applies (bulletin, else the usual one around this date) – structures matter more from level 3
    const lvlNow = bulletin?.maxLevel ?? usual ?? 0;
    const km = (h: AvHit) => `km ${num(h.from / 1000, 1)}${h.to - h.from >= 150 ? `–${num(h.to / 1000, 1)}` : ''}`;
    const named = (h: AvHit) => (h.n ? ` („${h.n}“)` : '');
    const list = (l: AvHit[], f: (h: AvHit & { dz: number | null }) => string = (h) => `${km(h)}${named(h)}`) => l.slice(0, 3).map((h) => f(h as AvHit & { dz: number | null })).join(' · ') + (l.length > 3 ? ` · +${l.length - 3}` : '');
    const note = (l: AvHit[], text: string) => l.map((h) => ({ ...h, note: text }));
    const sup = avHits.filter((h) => h.k === 'support');
    const supOn = sup.filter((h) => h.on), supNear = sup.filter((h) => !h.on);
    // swisstopo does not tell avalanche from rockfall barriers – say so instead of claiming an avalanche path
    const word = (l: AvHit[]) => (l.every((h) => h.v === 'protect') ? 'Schutzverbauung' : 'Lawinenverbauung');
    const maybeRock = (l: AvHit[]) => (l.some((h) => h.v === 'protect') ? ' (Schweiz: Lawinen- oder Steinschlagschutz, die Landesvermessung unterscheidet nicht; hoch in steilen Hängen meist Lawinenverbau)' : '');
    if (supOn.length) checks.push({ kind: 'danger', icon: <Fence size={16} />, text: supOn.length === 1 ? `Route führt durch eine ${word(supOn)}` : `Route führt durch ${supOn.length} ${word(supOn)}en`,
      more: `${list(supOn, (h) => `${km(h)}: ${avTitle(h)}${named(h)}`)}. Verbauung steht im Anrissgebiet einer bekannten Lawine${maybeRock(supOn)}. Das ist Lawinengelände, egal wie die Lage ist. Sie schützt das Tal, nicht dich; dazu Absturzgefahr an eingeschneiten Trägern und Netzen. Umgehen.`,
      action: avoidAction(supOn), action2: mark(note(supOn, 'Lawinenverbauung: Anrissgebiet einer bekannten Lawine')) });
    const above = supNear.filter((h) => relativeHeight(h.dz) === 'above'), below = supNear.filter((h) => relativeHeight(h.dz) === 'below'), beside = supNear.filter((h) => relativeHeight(h.dz) !== 'above' && relativeHeight(h.dz) !== 'below');
    if (above.length) checks.push({ kind: lvlNow >= 3 ? 'danger' : 'warn', icon: <Fence size={16} />, text: `Route unterhalb von ${word(above)}en`,
      more: `${list(above, (h) => `${km(h)}: ${meters(h.dist)} entfernt, ca. ${meters(h.dz)} höher`)}${maybeRock(above)}. Darüber liegt das Anrissgebiet einer bekannten Lawine. Du bist in ihrer möglichen Sturzbahn.${lvlNow >= 3 ? ` Bei Stufe ${lvlNow} meiden.` : ' Bei erhöhter Gefahr meiden, sonst zügig einzeln queren und nicht rasten.'}`,
      action: lvlNow >= 3 ? avoidAction(above) : undefined, action2: mark(note(above, 'Unter Lawinenverbauung: Sturzbahn einer bekannten Lawine')) });
    if (below.length) checks.push({ kind: 'warn', icon: <Fence size={16} />, text: `${word(below)} unterhalb der Route`,
      more: `${list(below, (h) => `${km(h)}: ${meters(h.dist)} entfernt, ca. ${meters(-h.dz!)} tiefer`)}${maybeRock(below)}. Der Hang darunter ist ein bekanntes Anrissgebiet, oft reicht es bis zur Route herauf. Nicht in die Verbauung abfahren.`,
      action2: mark(note(below, 'Lawinenverbauung unterhalb: bekanntes Anrissgebiet')) });
    if (beside.length) checks.push({ kind: 'warn', icon: <Fence size={16} />, text: `${word(beside)} neben der Route`,
      more: `${list(beside, (h) => `${km(h)}: ${meters(h.dist)} entfernt`)}${maybeRock(beside)}. Bekanntes Lawinengelände in der Nähe. Hangneigung und Abstand vor Ort prüfen.` });
    const dam = avHits.filter((h) => h.k === 'dam');
    if (dam.length) checks.push({ kind: 'warn', icon: <Fence size={16} />, text: 'Route im Bereich eines Lawinendamms',
      more: `${list(dam, (h) => `${km(h)}${named(h)}: ${meters(h.dist)} entfernt`)}. Dämme stehen in Sturzbahn oder Auslauf bekannter Lawinen, Lawinen kommen bis hierher. Nicht rasten.`, action2: mark(note(dam, 'Lawinendamm: Auslauf einer bekannten Lawine')) });
    const shed = avHits.filter((h) => h.k === 'shed');
    if (shed.length) checks.push({ kind: 'warn', icon: <Fence size={16} />, text: 'Lawinengalerie an der Route',
      more: `${list(shed)}. Hier erreichen Lawinen die Straße. Außerhalb der Galerie und am Hang darüber ist Lawinengelände.` });
    const blast = avHits.filter((h) => h.k === 'blast');
    if (blast.length) checks.push({ kind: blast.some((h) => h.on) && lvlNow >= 3 ? 'danger' : 'warn', icon: <Fence size={16} />, text: 'Lawinensprenganlage in der Nähe',
      more: `${list(blast, (h) => `${km(h)}: ${meters(h.dist)} entfernt`)}. Hier werden Lawinen künstlich ausgelöst, meist frühmorgens nach Neuschnee. Sperren und Warnleuchten beachten, nicht unterhalb aufhalten.` });
    const haz = avHits.filter((h) => h.k === 'hazard');
    if (haz.length) checks.push({ kind: 'warn', icon: <TriangleAlert size={16} />, text: 'Eingetragene Lawinengefahrenstelle',
      more: `${list(haz, (h) => `${km(h)}${named(h)}`)}. In OpenStreetMap als Lawinengefahrenstelle markiert.` });
    const paths = avHits.filter((h) => h.k === 'path');
    if (paths.length) checks.push({ kind: lvlNow >= 3 ? 'danger' : 'warn', icon: <Fence size={16} />, text: paths.length === 1 ? 'Route quert einen bekannten Lawinenstrich' : `Route quert ${paths.length} bekannte Lawinenstriche`,
      more: `${list(paths)}. Amtlich erfasste Lawinenbahn: Hier gehen erfahrungsgemäß Lawinen ab, die bis ins Tal reichen.${lvlNow >= 3 ? ` Bei Stufe ${lvlNow} meiden.` : ' Zügig einzeln queren, nicht rasten.'}`,
      action: lvlNow >= 3 ? avoidAction(paths) : undefined, action2: mark(note(paths, 'Bekannter Lawinenstrich')) });
    const red = avHits.filter((h) => h.k === 'zone' && h.v === 'red'), yellow = avHits.filter((h) => h.k === 'zone' && h.v !== 'red');
    if (red.length) checks.push({ kind: 'danger', icon: <Fence size={16} />, text: 'Route in roter Lawinen-Gefahrenzone',
      more: `${list(red)}. Hier können Lawinen Gebäude zerstören, also sicher auch Menschen erreichen. Bekannte Lawinenbahn.`, action: avoidAction(red), action2: mark(note(red, 'Rote Lawinen-Gefahrenzone')) });
    if (yellow.length) checks.push({ kind: 'warn', icon: <Fence size={16} />, text: 'Route in gelber Lawinen-Gefahrenzone',
      more: `${list(yellow)}. Auslaufbereich bekannter Lawinen. Nicht rasten.` });
    const ev = avHits.filter((h) => h.k === 'event');
    if (ev.length) checks.push({ kind: 'warn', icon: <TriangleAlert size={16} />, text: ev.length === 1 ? 'Dokumentierte Lawine an der Route' : `${ev.length} dokumentierte Lawinen an der Route`,
      more: `${list(ev, (h) => `${km(h)}${h.v ? ` (${h.v})` : ''}${named(h)}`)}. Lawinen gehen oft immer wieder an denselben Stellen ab.` });
    if (!avHits.length) checks.push({ kind: 'info', icon: <Fence size={16} />, text: avFailed ? 'Lawinenverbauungen nicht vollständig geladen' : 'Keine erfassten Lawinenverbauungen an der Route',
      more: avFailed ? 'Ein Teil der Daten fehlt (Verbindung?). Später erneut prüfen.' : 'Verbauungen und Lawinenstriche sind nicht überall erfasst. Fehlt etwas, heißt das nicht sicher.' });
  } else if (!avHits && slopes && i.condition !== 'schneefrei') checks.push({ kind: 'ok', pin: true, icon: <Spinner size={16} />, text: 'Lawinenverbauungen werden geprüft …' });
  if (slopes) {
    if (slopes.over30 > 0.005) checks.push({ kind: slopes.over35 > 0.01 ? 'danger' : 'warn', icon: <TriangleAlert size={16} />, text: `${Math.round(slopes.over30 * 100)} % der Route ≥ 30° steil (max. ${Math.round(slopes.max)}°)`, more: `${slopes.over35 > 0.005 ? `Davon ${Math.round(slopes.over35 * 100)} % ≥ 35°. ` : ''}Gemessen am steilsten Hang im Umkreis von 20 m. Auch kleine Hänge ab ca. 20 m Höhe können verschütten, vor allem über Gräben und Bachbetten.` });
    else if (slopes.max >= 27) checks.push({ kind: 'warn', icon: <TriangleAlert size={16} />, text: `Steilste Stelle ca. ${Math.round(slopes.max)}°`, more: 'Knapp unter 30°. Das Höhenmodell glättet Steilstufen, vor Ort prüfen.' });
    else checks.push({ kind: 'ok', icon: <CircleCheck size={16} />, text: `Kaum Gelände über 30° (max. ${Math.round(slopes.max)}°)`, more: 'Auf steile Hänge oberhalb achten.' });
  }
  if (snowTop) {
    const fmt = (o: SnowOutlook) => `${o.med} cm${o.hi - o.lo >= 10 ? ` (${o.lo}–${o.hi})` : ''}`;
    const thin = snowLow ? snowLow.med < 10 : snowTop.med < 10;
    checks.push({ kind: 'ok', pin: true, icon: <Snowflake size={16} />, text: `Erwartet ca. ${snowTop.med} cm Schnee oben${snowLow ? `, ${snowLow.med} cm am Start` : ''}`,
      more: `Schneehöhe um dieses Datum in den Jahren ${snowTop.years}: ${meters(top?.ele)} ${fmt(snowTop)}${snowLow ? `, ${meters(low?.ele)} ${fmt(snowLow)}` : ''}.${thin ? ' Unten oft wenig Schnee.' : ''} Wettermodell, nur grob.` });
  }
  // Snow and weather before and during the tour (model values for the planned start)
  const recent = start - Date.now() < 3 * 3600_000;
  const before72 = recent ? 'in den letzten 72 h' : 'in den 72 h vor dem Start';
  const drift = wx ? wx.drift : recent && !fc?.backup ? fc?.past72 ?? null : null;
  if (wx?.snowy) {
    // Critical new snow amount (W. Munter; SLF, ÖAV): 10–20 cm under unfavourable conditions (wind > 40 km/h, cold
    // below about −8 °C), 20–30 cm under average, 30–50 cm under favourable ones (little wind, just below 0 °C).
    // Reaching it means at least level 3 ("erheblich").
    const maxWind = wx.drift?.maxWind ?? 0, cold = wx.snowTemp != null && wx.snowTemp < -8;
    const unfav = maxWind > 40 || cold, fav = !unfav && maxWind < 20 && wx.snowTemp != null && wx.snowTemp > -4;
    const why = unfav ? [maxWind > 40 ? `Wind bis ${num(maxWind)} km/h` : '', cold ? `Kälte (${temp(wx.snowTemp!)})` : ''].filter(Boolean).join(' und ') : '';
    const [c0, c1, cond] = unfav ? [10, 20, `ungünstig: ${why}`] : fav ? [30, 50, 'günstig: wenig Wind, um 0 °C'] : [20, 30, 'mittlere Bedingungen'];
    // Classic accident situation: lots of fresh snow, then a sunny day with many people out
    if (wx.newSnow >= Math.min(20, c0 + 5) && day && day.sunshine >= 5 && day.snow < 2) checks.push({ kind: 'warn', icon: <Sun size={16} />, text: 'Erster schöner Tag nach Neuschnee',
      more: `${num(wx.newSnow)} cm Neuschnee ${before72}, am Tourentag ${num(day.sunshine, 1)} h Sonne. Die Schneedecke hatte kaum Zeit, sich zu setzen, und viele sind unterwegs: eine typische Unfallsituation. Die Sonne löst zusätzlich Lockerschnee- und Nassschneelawinen an Sonnenhängen aus, vor allem ab Mittag. Defensiv planen, steile Hänge meiden.` });
    if (wx.newSnow >= c0) checks.push({ kind: wx.newSnow >= c1 ? 'danger' : 'warn', icon: <CloudSnow size={16} />, text: `Kritische Neuschneemenge: ${num(wx.newSnow)} cm`, more: `${before72} (Modell). Bei ${cond} kritisch ab ${c0}–${c1} cm, das entspricht mindestens Stufe 3. Heikel vor allem am ersten schönen Tag danach.` });
  }
  if (drift && drift.level > 0 && drift.windFrom != null && (wx ? wx.snowy : i.condition !== 'schneefrei')) {
    const leeIdx = new Set(drift.lee.map((x) => ASPECTS.indexOf(x as (typeof ASPECTS)[number])));
    const leeSpans: { from: number; to: number }[] = [];
    for (const q of slopes?.samples ?? []) {
      if (q.slope < 30 || !leeIdx.has(aspectIndex(q.aspect))) continue;
      const last = leeSpans[leeSpans.length - 1];
      if (last && q.d - last.to <= 60) last.to = q.d; else leeSpans.push({ from: q.d, to: q.d });
    }
    const lee = drift.lee.map((x) => ASPECT_DE[x] ?? x).join(', ');
    const where = leeSpans.slice(0, 3).map((x) => `km ${num(x.from / 1000, 1)}`).join(', ') + (leeSpans.length > 3 ? ' …' : '');
    checks.push({ kind: drift.level === 2 && leeSpans.length ? 'danger' : 'warn', icon: <Wind size={16} />, text: `Triebschnee ${drift.level === 2 ? 'wahrscheinlich' : 'möglich'} (Hänge nach ${lee})`,
      more: `${before72[0].toUpperCase()}${before72.slice(1)} ${drift.snow >= 2 ? `${num(drift.snow)} cm Neuschnee, ` : ''}Wind bis ${num(drift.maxWind)} km/h aus ${windDirName(drift.windFrom)}.${leeSpans.length ? ` Die Route quert solche Hänge über 30° bei ${where}.` : slopes ? ' Die Route quert keine solchen Hänge über 30°.' : ''}` });
  }
  if (drift && drift.rainHours >= 3 && (wx ? wx.snowy : (fc?.now.snowDepth ?? 0) >= 0.1)) checks.push({ kind: 'warn', icon: <CloudRain size={16} />, text: `Regen auf Schnee (${drift.rainHours} h)`, more: `${before72}. Nass- und Gleitschneelawinen möglich; nach dem Gefrieren eisig.` });
  if (wx?.snowy && wx.night) {
    const n = wx.night;
    const nightText = `Nacht: ${temp(n.tmin)}, ${n.cloud < 30 ? 'klar' : n.cloud < 70 ? 'teils bewölkt' : 'bewölkt'} auf ${meters(a?.stats.maxEle)}.`;
    if (wx.soft.length) {
      // Wet snow: steep slopes reached only after they have softened → latest start that still passes them in time
      const unfrozen = wx.soft.some((x) => x.unfrozen);
      const worst = wx.soft.reduce((m, x) => (x.softFrom - x.t < m.softFrom - m.t ? x : m));
      const latest = Math.floor((start + (worst.softFrom - worst.t)) / 300_000) * 300_000;
      const at = `km ${num(worst.d / 1000, 1)} (${Math.round(worst.slope)}° ${aspectDe(worst.aspect)}, ${meters(worst.ele)})`;
      const feasible = !unfrozen && sun && latest >= sun.dawn.getTime() - 2 * 3600_000;
      const hhmm = (t: number) => `${String(new Date(t).getHours()).padStart(2, '0')}:${String(new Date(t).getMinutes()).padStart(2, '0')}`;
      checks.push({
        kind: unfrozen || wx.soft.some((x) => x.slope >= 35) ? 'danger' : 'warn', icon: <Sun size={16} />,
        text: unfrozen ? 'Nassschnee: Schneedecke gefriert nachts nicht' : feasible ? `Nassschnee: spätestens ${clock(latest)} starten` : 'Nassschnee: steile Hänge schon weich',
        more: unfrozen
          ? `${nightText} Steile Hänge wie bei ${at} sind schon morgens weich, Nass- und Gleitschneelawinen möglich. Meiden.`
          : `${at}: erreicht um ${clock(worst.t)}, weich ab ca. ${clock(worst.softFrom)} (Modell). ${feasible ? 'Früher starten oder diese Hänge meiden.' : 'Diese Hänge meiden oder umdrehen.'}`,
        action: feasible && latest < start && i.setStart ? { label: `Start ${clock(latest)} übernehmen`, icon: <Sunrise size={14} />, onClick: () => i.setStart!(hhmm(latest)) } : undefined,
      });
    } else if (wx.firn.some((f) => f.from != null)) {
      const win = wx.firn.map((f) => `${ASPECT_DE[ASPECTS[f.aspect / 45]]} ${f.from == null ? 'bleibt hart' : `${clock(f.from)}–${f.to == null ? 'abends' : clock(f.to)}`}`).join(' · ');
      const best = wx.firn.find((f) => f.from != null)!;
      checks.push({ kind: 'ok', pin: true, icon: <Sun size={16} />, text: `Firn ab ca. ${clock(best.from!)} (${ASPECT_DE[ASPECTS[best.aspect / 45]]})`, more: `${nightText} Gut gefroren${n.refreeze === 'good' ? '' : ' (nur oberflächlich)'}. Firn-Fenster für 30°-Hänge auf ${meters(wx.firnEle)}: ${win}. Vorher hart, danach sulzig.` });
    } else if (n.refreeze === 'none') {
      checks.push({ kind: 'warn', icon: <Sun size={16} />, text: 'Schnee schon morgens weich', more: `${nightText} Die Schneedecke gefriert kaum.` });
    }
  }
  if (vfHits.length) {
    const at = (l: typeof vfHits) => l.slice(0, 3).map((h) => `km ${num(h.from / 1000, 1)}${h.n ? ` („${h.n}“${h.g ? `, ${h.g}` : ''})` : h.g ? ` (${h.g})` : ''}`).join(', ');
    const vf = vfHits.filter((h) => h.k === 'vf'), rope = vfHits.filter((h) => h.k === 'rope'), alp = vfHits.filter((h) => h.k === 'alpine');
    const winter = i.condition !== 'schneefrei';
    if (vf.length) checks.push({ kind: 'danger', action: avoidAction(vf), icon: <TriangleAlert size={16} />, text: 'Klettersteig auf der Route', more: `${at(vf)}. Nur mit Set, Helm und Erfahrung${winter ? ', im Winter meist vereist' : ''}.` });
    if (rope.length) checks.push({ kind: winter ? 'danger' : 'warn', action: winter ? avoidAction(rope) : undefined, icon: <TriangleAlert size={16} />, text: 'Drahtseil/Leitern auf der Route', more: `${at(rope)}. Trittsicherheit nötig${winter ? '; mit Schnee und Eis gefährlich' : ''}.` });
    if (alp.length) checks.push({ kind: 'warn', icon: <TriangleAlert size={16} />, text: 'Alpinweg (T4–T6)', more: `${at(alp)}. Teils weglos und ausgesetzt.` });
  }
  if (protectedHits.length) {
    const names = [...new Set(protectedHits.map((h) => h.name))];
    const km = protectedHits.slice(0, 3).map((h) => `km ${num(h.from / 1000, 1)}${h.to - h.from >= 100 ? `–${num(h.to / 1000, 1)}` : ''}`).join(', ');
    checks.push({ kind: 'warn', icon: <Footprints size={16} />, text: names.length === 1 ? `Schutzgebiet: ${names[0]}` : `${names.length} Schutzgebiete auf der Route`, more: `${names.length > 1 ? `${names.slice(0, 3).join(', ')}. ` : ''}${km}. Im Winter oft Betretungsverbot abseits markierter Wege. Beschilderung beachten.` });
  }
  // Does the chosen condition fit the snow? (It drives the walking time forecast.)
  if (i.setCondition) {
    const model = wx?.snowDepth != null;
    const depth = model ? wx!.snowDepth! * 100 : snowTop ? snowTop.med : null; // cm at the highest point
    const src = model ? 'Modell' : 'frühere Jahre';
    let next: Condition | null = null, why = '';
    if (depth != null) {
      if (i.condition === 'schneefrei' && depth >= 10) { next = 'winterweg'; why = `Ca. ${num(depth)} cm Schnee am höchsten Punkt (${src})`; }
      else if (i.condition !== 'schneefrei' && depth < 3 && (snowLow?.med ?? 0) < 3) { next = 'schneefrei'; why = `Kaum Schnee am höchsten Punkt (${src})`; }
      else if (i.condition === 'winterweg' && (wx?.newSnow ?? 0) >= 20) { next = 'tiefschnee'; why = `${num(wx!.newSnow)} cm Neuschnee in 72 h, Spuren oft zugeweht`; }
    }
    if (next) {
      const c = CONDITIONS.find((x) => x.id === next)!;
      const to = next;
      checks.push({ kind: 'ok', pin: true, icon: <Snowflake size={16} />, text: `Bedingung „${c.label}“?`, more: `${why}. ${c.help} Die Bedingung bestimmt die Gehzeit-Prognose.`, action: { label: `„${c.label}“ übernehmen`, icon: <Snowflake size={14} />, onClick: () => i.setCondition!(to) } });
    }
  }
  if (i.winterHint && i.condition !== 'schneefrei') checks.push({ kind: 'ok', icon: <Snowflake size={16} />, text: 'Tipp: Wegführung „Winter“', more: 'Bevorzugt Winter- und Skitourenwege, Forststraßen und geräumte Wege; meidet Pisten, Loipen und schwierige Steige.', action: i.winterHint });
  // Official weather warnings only if they apply to the tour time
  const tourEnd = arrivalLate ?? start + 8 * 3600_000;
  const tourAlerts = (alerts ?? []).filter((x) => { const on = Date.parse(x.onset), off = x.expires ? Date.parse(x.expires) : Infinity; return (!Number.isFinite(on) || on <= tourEnd) && off >= start; });
  if (tourAlerts.length) checks.push({ kind: tourAlerts[0].level >= 3 ? 'danger' : 'warn', icon: <TriangleAlert size={16} />, text: tourAlerts[0].headline, more: `${alertSrc?.name ?? 'Amtliche Warnung'}${tourAlerts.length > 1 ? `, +${tourAlerts.length - 1} weitere: ${tourAlerts.slice(1, 4).map((x) => x.headline).join(' · ')}` : ''}` });
  else if (alertSrc && !alertSrc.supported && tb.daysAhead <= 2) checks.push({ kind: 'warn', icon: <TriangleAlert size={16} />, text: 'Wetterwarnungen selbst prüfen', more: `Für diese Region bei ${alertSrc.name}. firno kann sie hier nicht abrufen.` });
  else if (alertFail && tb.daysAhead <= 2) checks.push({ kind: 'warn', icon: <TriangleAlert size={16} />, text: 'Wetterwarnungen selbst prüfen', more: 'Die amtlichen Wetterwarnungen konnten gerade nicht geladen werden. Beim Wetterdienst des Landes nachsehen.' });
  if (wx) {
    // Tour hours at the highest point
    if (wx.gust >= 60) checks.push({ kind: wx.gust >= 80 ? 'danger' : 'warn', icon: <Wind size={16} />, text: `${wx.gust >= 80 ? 'Sturm' : 'Starke Böen'}: bis ${num(wx.gust)} km/h`, more: `Am höchsten Punkt während der Tour.${wx.gust >= 80 ? ' Auf Graten gefährlich: verschieben oder Ziel ändern.' : ' Auf Graten anstrengend und kalt.'}` });
    if (wx.precip >= 2) checks.push({ kind: wx.precip >= 10 ? 'danger' : 'warn', icon: <CloudSnow size={16} />, text: wx.snowT >= 1 ? `Schneefall während der Tour (ca. ${num(wx.snowT)} cm)` : `Niederschlag während der Tour (${num(wx.precip)} mm)`, more: `Schlechte Sicht, Spur verweht${wx.snowT >= 10 ? ', Lawinengefahr steigt im Tagesverlauf' : ''}.` });
    if (wx.chill <= -20) checks.push({ kind: wx.chill <= -28 ? 'danger' : 'warn', icon: <Snowflake size={16} />, text: `Gefühlt bis ${temp(wx.chill)}`, more: `${temp(wx.chillT)} mit Wind am höchsten Punkt, Erfrierungsgefahr. Warme Schichten, Handschuhe, Mütze.` });
  } else if (day) {
    if (day.gustMax > 60) checks.push({ kind: 'warn', icon: <Wind size={16} />, text: `Sturmböen bis ${num(day.gustMax)} km/h`, more: 'Am Gipfel erwartet.' });
    if (day.snow > 10) checks.push({ kind: 'warn', icon: <CloudSnow size={16} />, text: `${num(day.snow)} cm Neuschnee erwartet`, more: 'Langsameres Vorankommen, Lawinengefahr steigt.' });
  }

  return { riskSpots, checks, start, sun, arrival, arrivalLate, top, slopes, fc, day, wx, climateWx, bulletin, tb, region, extraErr, eleRange, snowTop, snowLow, climate, fit: slopes ? suitableLevel(slopes.samples) : null };
}
export type SafetyResult = ReturnType<typeof useSafetyCheck>;

/** Elevation band of a bulletin entry in words (CAAML allows "treeline" instead of metres). */
function eleText(e?: { lower?: string; upper?: string }, regionId?: string): string {
  const f = (v?: string) => (v === 'treeline' ? `Waldgrenze (≈ ${treelineFor(regionId)} m)` : v ? `${v} m` : '');
  const lo = f(e?.lower), hi = f(e?.upper);
  return lo && hi ? `${lo}–${hi}` : lo ? `oberhalb ${lo}` : hi ? `unterhalb ${hi}` : 'alle Höhen';
}

/** Avalanche problems of the bulletin and where the route crosses their aspects and elevations (≥ 30°). */
function problemCheck(b: RegionBulletin, samples: SlopeStats['samples'], per: ('earlier' | 'later')[] | null, named = false): Check | null {
  const probs = b.problems.filter((p) => PROBLEM_ADVICE[p.type]);
  if (!probs.length) return null;
  const label = (t: string) => PROBLEMS[t]?.label ?? t;
  const when = (p: string) => (p === 'earlier' ? ' (vormittags)' : p === 'later' ? ' (nachmittags)' : '');
  const lines = probs.map((p) => {
    // with a morning/afternoon split only the samples passed in that part of the day
    const smp = per && (p.period === 'earlier' || p.period === 'later') ? samples.filter((_, k) => per[k] === p.period) : samples;
    const hit = problemHits(smp, p, b.provider, 30, b.regionId);
    const asp = p.aspects.length && p.aspects.length < 8 ? [...p.aspects].sort((x, y) => ASPECTS.indexOf(x as (typeof ASPECTS)[number]) - ASPECTS.indexOf(y as (typeof ASPECTS)[number])).map((x) => ASPECT_DE[x] ?? x).join(', ') : 'alle Expositionen';
    const on = hit.n ? `Route quert solche Hänge ≥ 30° (ab km ${num(hit.first! / 1000, 1)}, bis ${Math.round(hit.maxSlope)}°)` : 'Route quert keine solchen Hänge ≥ 30°';
    return { p, hit, text: `${label(p.type)}${when(p.period)}: ${asp}, ${eleText(p.elevation, b.regionId)}: ${on}. ${PROBLEM_ADVICE[p.type]}` };
  });
  const hits = lines.filter((x) => x.hit.n);
  // Old-snow problems and gliding snow matter even without a direct hit (remote triggering, runout from above)
  const serious = hits.length > 0 || probs.some((p) => p.type === 'persistent_weak_layers' || p.type === 'gliding_snow');
  const names = [...new Set((hits.length ? hits : lines).map((x) => label(x.p.type)))];
  const pl = names.length > 1 ? 'e' : '';
  return {
    kind: serious ? 'warn' : 'info', icon: <ShieldAlert size={16} />,
    text: (hits.length ? `Lawinenproblem${pl} auf der Route: ${names.join(', ')}` : `Lawinenproblem${pl}: ${names.join(', ')}, Route quert die Kernzone nicht`) + (named ? ` (${b.regionName})` : ''),
    more: lines.map((x) => x.text).join('\n\n'),
  };
}

/** Gliding snow: route points ≥ GLIDE_MIN on smooth ground (meadow, rock slabs – OpenStreetMap; no trees or dwarf pine
 *  according to the canopy height map) in the aspects and elevations of the bulletin's gliding snow problem. */
function glideCheck(b: RegionBulletin, samples: SlopeStats['samples'], ground: (Ground | null)[], cover: (Cover | null)[], named = false): Check | null {
  const probs = b.problems.filter((p) => p.type === 'gliding_snow');
  if (!probs.length) return null;
  const hit = glideSpots(samples, probs, (k) => !!ground[k] && SMOOTH_GROUND.has(ground[k]!) && (!cover[k] || cover[k]!.cls === 0), b.provider, b.regionId);
  if (!hit.length) return null;
  const first = samples[hit[0]].d, max = Math.max(...hit.map((k) => samples[k].slope));
  const kinds = [...new Set(hit.map((k) => (ground[k] === 'rock' ? 'Felsplatten' : 'Wiesen')))].join('- und ');
  return {
    kind: 'warn', icon: <ShieldAlert size={16} />,
    text: `Gleitschnee: Route quert steile ${kinds}hänge${named ? ` (${b.regionName})` : ''}`,
    more: `Ab km ${num(first / 1000, 1)}, bis ${Math.round(max)}°, in den Expositionen und Höhen des Gleitschneeproblems. Auf glattem Grund (Gras, Felsplatten laut OpenStreetMap, ohne Bäume und Latschen laut Baumhöhenkarte) kann die ganze Schneedecke abgleiten, zu jeder Tageszeit, auch nachts, kaum vorhersagbar. Gleitschneerisse („Fischmäuler“) meiden, nicht darunter aufhalten oder rasten, solche Hänge zügig und einzeln queren.`,
  };
}

const SEVERITY = { danger: 0, warn: 1, info: 2, ok: 3 } as const;
function CheckItem({ c }: { c: Check }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={`alert ${c.kind} chk`}>{c.icon}<div className="alert-body">
      <div className="check-line">
        <span>{c.text}</span>
        {c.more && <button type="button" className="check-more" aria-expanded={open} aria-label={open ? 'Details ausblenden' : 'Details anzeigen'} title="Details" onClick={() => setOpen(!open)}>{open ? '×' : '?'}</button>}
      </div>
      {open && c.more && <div className="check-detail">{c.more}</div>}
      {(c.action || c.action2) && <div style={{ marginTop: 6, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {[c.action, c.action2].filter((x) => !!x).map((x) => <button key={x!.label} type="button" className="btn sm" onClick={x!.onClick}>{x!.icon}{x!.label}</button>)}
      </div>}
    </div></div>
  );
}

/** Problems first (red, then orange); unremarkable points collapse into one line so the list stays short. */
export function CheckList({ checks }: { checks: Check[] }) {
  const sorted = [...checks].sort((x, y) => SEVERITY[x.kind] - SEVERITY[y.kind]);
  const shown = sorted.filter((c) => c.kind !== 'ok' || c.pin);
  const rest = sorted.filter((c) => c.kind === 'ok' && !c.pin);
  const collapse = rest.length > 1 && shown.length > 0;
  return (
    <>
      {(collapse ? shown : sorted).map((c, k) => <CheckItem key={k} c={c} />)}
      {collapse && (
        <details className="checks-more">
          <summary><CircleCheck size={16} aria-hidden="true" /> {rest.length} weitere Punkte unkritisch</summary>
          <div style={{ display: 'grid', gap: 6, marginTop: 6 }}>{rest.map((c, k) => <CheckItem key={k} c={c} />)}</div>
        </details>
      )}
    </>
  );
}

/** Check list plus the weather of the tour day (or the climate outlook) and the bulletin card. */
export function SafetyDetails({ sc, date }: { sc: SafetyResult; date: string }) {
  const openDialog = useApp((st) => st.openDialog);
  const { day, fc, wx, climateWx, bulletin, tb, top } = sc;
  return (
    <>
      <div style={{ display: 'grid', gap: 6 }}>
        <CheckList checks={sc.checks} />
        {!sc.slopes && <div className="small muted" style={{ display: 'flex', gap: 8, alignItems: 'center' }}><Spinner size={14} /> Hangneigung, Lawinenlage und Wetter werden geprüft …</div>}
        {sc.extraErr && <Alert kind="warn">{sc.extraErr}</Alert>}
      </div>
      {day && (
        <div className="card">
          <div className="small muted" style={{ marginBottom: 4 }}>Wetter am {dateLong(day.date)} auf {meters(fc?.elevation)}{fc?.backup ? " · Ersatzdaten (MET Norway)" : ""}</div>
          <dl className="dl">
            <dt>Temperatur</dt><dd>{temp(day.tmin)} / {temp(day.tmax)}</dd>
            <dt>Neuschnee</dt><dd>{num(day.snow)} cm</dd>
            <dt>Wind / Böen</dt><dd>{num(day.windMax)} / {num(day.gustMax)} km/h</dd>
            <dt>Sonnenstunden</dt><dd>{num(day.sunshine, 1)} h</dd>
            {wx?.drift ? <><dt>72 h vor dem Start</dt><dd>{num(wx.newSnow)} cm Neuschnee, Wind bis {num(wx.drift.maxWind)} km/h{wx.drift.windFrom != null ? ` aus ${windDirName(wx.drift.windFrom)}` : ''}</dd></>
              : fc && !fc.backup && <><dt>Letzte 72 h</dt><dd>{num(fc.newSnow72)} cm Neuschnee, Wind bis {num(fc.past72.maxWind)} km/h{fc.past72.windFrom != null ? ` aus ${windDirName(fc.past72.windFrom)}` : ''}</dd></>}
            {wx?.snowDepth != null && <><dt>Schneehöhe (Modell)</dt><dd>{num(wx.snowDepth * 100)} cm</dd></>}
          </dl>
        </div>
      )}
      {climateWx && (
        <div className="card">
          <div className="small muted" style={{ marginBottom: 4 }}>Für {dateLong(date)} gibt es noch keine Wettervorhersage. So war es um diesen Tag (±7 Tage) in {climateWx.years.length === 1 ? climateWx.years[0] : `den Jahren ${Math.min(...climateWx.years)}–${Math.max(...climateWx.years)}`} auf {meters(top?.ele)}:</div>
          <dl className="dl">
            <dt>Höchst-/Tiefstwert</dt><dd>{temp(climateWx.tmax[0])} / {temp(climateWx.tmin[0])} <span className="muted">(typisch {Math.round(climateWx.tmin[1])} bis {Math.round(climateWx.tmax[2])} °C)</span></dd>
            <dt>Neuschnee</dt><dd>Ø {num(climateWx.snowWeek)} cm pro Woche</dd>
            <dt>Sonnenstunden</dt><dd>Ø {num(climateWx.sunshine, 1)} h pro Tag</dd>
          </dl>
          <p className="small muted" style={{ margin: '4px 0 0' }}>Wettermodell-Rückblick (Open-Meteo-Archiv): zeigt, womit man rechnen kann, keine Vorhersage.</p>
        </div>
      )}
      {bulletin && (
        <button type="button" className="card" style={{ display: 'flex', gap: 10, alignItems: 'center', textAlign: 'left', cursor: 'pointer', width: '100%' }} onClick={() => openDialog({ type: 'avalanche', regionId: bulletin.regionId, bulletin })}>
          <DangerBadge level={bulletin.maxLevel} />
          <span style={{ flex: 1 }}><b>Lawinenbericht {bulletin.regionName}</b><br /><span className="small muted">{tb.mode === 'estimate' ? `Aktueller Bericht, für ${dateLong(date)} noch keiner` : `Bericht für ${dateLong(date)}`} · antippen für Details</span></span>
        </button>
      )}
      <p className="small muted" style={{ margin: 0 }}>Bewertungen und kritische Stellen sind eine eigene Auswertung von firno, keine Aussage des Lawinenwarndienstes. Planungshilfe: ersetzt weder den amtlichen Lawinenlagebericht noch die eigene Einschätzung vor Ort.</p>
    </>
  );
}
