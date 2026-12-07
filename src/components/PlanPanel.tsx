import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Footprints, CloudRain, Sun, PenLine, Upload, Undo2, ArrowUpDown, Repeat, Trash2, Save, Download, X, Copy, Check as CheckIcon, FilePlus2, Sunrise, Sunset, Moon, ShieldAlert, TriangleAlert, CircleCheck, Wind, CloudSnow, Snowflake, Route } from 'lucide-react';
import { useApp, toast } from '../store/app';
import { useModel, useIsMobile } from '../hooks';
import { analyze } from '../lib/analysis';
import { predict, timeAtDistance, CONDITIONS, ACTIVITIES, type Condition, type Activity } from '../lib/model';
import { pointAtDistance } from '../lib/geo';
import { sunTimes } from '../lib/sun';
import { covers, hourIndex, driftBefore, snowBefore, nightBefore, meltFreeze, softAlong, firnWindows, tempAt, nearestHorizon, type FirnWindow } from '../lib/snow';
import { slopeAlong, horizonsAlong, type SlopeStats, type Horizon } from '../lib/dem';
import { dur, clock, km, meters, temp, num, dateLong, weekday } from '../lib/format';
import { planPoints, undo, canUndo, reverseRoute, closeLoop, setRouting, importRoute, clearPlan, confirmReplacePlan, rerouteAvoiding, clearAvoid } from '../services/planner';
import type { AvoidSpot } from '../services/places';
import { regionAt, levelForRange, DANGER, PROBLEMS } from '../services/avalanche';
import { useTourBulletin, useDangerClimate } from './tourBulletin';
import { riskParams, riskSpans, runoutSpans, judge, suitableLevel, ASPECTS, ASPECT_DE, aspectIndex, type RunoutInfo } from '../lib/risk';
import { forecastAt, alertsAt, windDirName, freezingAt, weatherLabel, weatherClimate, type WeatherClimate, type Forecast, type WeatherDay, type Alert as WxAlert, type AlertSource } from '../services/weather';
import { parseGpx } from '../lib/gpx';
import { buildMeta } from '../services/importer';
import { createTrack, replaceGeometry, type TrackDoc } from '../services/db';
import { setTimeTicks, setRouteRisk, flyToBounds, runoutAt, protectedAreasAlong, viaFerrataAlong } from '../map/controller';
import { bboxOf } from '../lib/geo';
import { friendlyError } from '../lib/net';
import { InfoTip, Seg, Alert, DangerBadge, Spinner, ActionBar, WxIcon } from './ui';
import { ElevationProfile } from './ElevationProfile';
import { EmergencyBox, TrackDetail } from './TrackDetail';
import { TourList } from './ToursPanel';

const BUFFERS = [{ id: '1', label: 'Normal' }, { id: '1.1', label: '+10 %' }, { id: '1.2', label: '+20 %' }, { id: '1.35', label: '+35 %' }];

/** `pin`: stays visible even when it is fine (important info such as the firn window); spinner lines are always shown. */
type Check = { kind: 'ok' | 'warn' | 'danger'; text: string; icon: ReactNode; pin?: boolean; action?: { label: string; icon?: ReactNode; onClick: () => void } };

/** Avoid spot (for the router) from a critical section: middle of the section, radius based on length. */
function spotOf(x: { from: number; to: number; path: { lat: number; lon: number }[] }): AvoidSpot | null {
  if (!x.path.length) return null;
  const m = x.path[Math.floor(x.path.length / 2)];
  return { lat: m.lat, lon: m.lon, r: Math.max(80, Math.min(400, (x.to - x.from) / 2 + 60)) };
}

/** „Planen“ tab: plan a new route, open (overview) and edit saved plans – everything planned in one place. */
export function PlanPanel() {
  const isPlanOpen = useApp((s) => !!s.selectedId && s.tracks.find((t) => t.id === s.selectedId)?.kind === 'plan');
  return isPlanOpen ? <TrackDetail /> : <PlanEditor />;
}

function MyPlans() {
  const user = useApp((s) => s.user);
  const n = useApp((s) => s.tracks.filter((t) => t.kind === 'plan').length);
  if (!user || n === 0) return null;
  return (
    <div className="my-plans">
      <div className="sec-title" style={{ margin: '10px 0 8px' }}>Meine Pläne <span className="muted" style={{ fontWeight: 500 }}>({n})</span></div>
      <TourList kind="plan" />
    </div>
  );
}

function PlanEditor() {
  const s = useApp();
  const p = s.plan;
  const model = useModel(p.activity);
  const mobile = useIsMobile();
  const fileRef = useRef<HTMLInputElement>(null);
  const pts = useMemo(() => planPoints(), [p.legs, p.imported]); // eslint-disable-line react-hooks/exhaustive-deps
  const a = useMemo(() => (pts.length > 1 ? analyze(pts) : null), [pts]);
  const pred = useMemo(() => (a && a.segments.length ? predict(model, a.segments, p.condition, p.buffer) : null), [a, model, p.condition, p.buffer]);

  const start = useMemo(() => { const [h, m] = p.startTime.split(':').map(Number); const [y, mo, d] = p.date.split('-').map(Number); return new Date(y, mo - 1, d, h || 0, m || 0).getTime(); }, [p.date, p.startTime]);
  const sun = pts.length ? sunTimes(pts[0].lat, pts[0].lon, p.date) : null;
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
  const [extraErr, setExtraErr] = useState<string | null>(null);
  useEffect(() => {
    setSlopes(null); setRegion(null); setFc(null); setAlerts(null); setExtraErr(null);
    if (!a || a.points.length < 2) return;
    let alive = true;
    const t = setTimeout(async () => {
      const first = a.points[0];
      regionAt(first.lat, first.lon).then((r) => alive && setRegion(r)).catch(() => {});
      alertsAt(first.lat, first.lon).then((r) => { if (alive) { setAlerts(r.alerts); setAlertSrc(r.source); } }).catch(() => { if (alive) { setAlerts(null); setAlertSrc(null); } });
      if (top) forecastAt(top.lat, top.lon, top.ele).then((f) => alive && setFc(f)).catch((e) => alive && setExtraErr(friendlyError(e)));
      slopeAlong(a.points, a.cum).then((r) => alive && setSlopes(r)).catch(() => {});
    }, 600);
    return () => { alive = false; clearTimeout(t); };
  }, [a, top]);

  // Time markers on the map
  const ticks = useMemo(() => {
    if (!pred || !a) return [];
    const out: { d: number; label: string }[] = [];
    const first = new Date(start); first.setMinutes(0, 0, 0); first.setHours(first.getHours() + 1);
    for (let t = first.getTime(); t < start + pred.total * 1000; t += 3600_000) {
      const target = (t - start) / 1000;
      let lo = 0, hi = a.cum[a.cum.length - 1];
      for (let k = 0; k < 30; k++) { const mid = (lo + hi) / 2; if (timeAtDistance(pred, mid) < target) lo = mid; else hi = mid; }
      out.push({ d: lo, label: clock(t) });
    }
    return out;
  }, [pred, a, start]);
  useEffect(() => {
    if (!a) { setTimeTicks([]); return; }
    const cum = a.cum;
    setTimeTicks(ticks.map((t) => { const q = pointAtDistance(a.points, cum, t.d); return { lat: q.lat, lon: q.lon, label: t.label }; }));
    return () => setTimeTicks([]);
  }, [ticks, a]);

  // Warning regions and protected areas along the whole route (not just at the start)
  const [routeRegions, setRouteRegions] = useState<{ id: string; name: string }[]>([]);
  const [protectedHits, setProtectedHits] = useState<{ name: string; from: number; to: number }[]>([]);
  const [vfHits, setVfHits] = useState<ReturnType<typeof viaFerrataAlong>>([]);
  useEffect(() => {
    setRouteRegions([]); setProtectedHits([]); setVfHits([]);
    if (!slopes) return;
    let alive = true;
    const smp = slopes.samples;
    const step = Math.max(1, Math.floor(smp.length / 40));
    const pick = smp.filter((_, i) => i % step === 0 || i === smp.length - 1);
    Promise.all(pick.map((q) => regionAt(q.lat, q.lon).catch(() => null))).then((rs) => {
      if (!alive) return;
      const seen = new Map<string, { id: string; name: string }>();
      for (const r of rs) if (r && !seen.has(r.id)) seen.set(r.id, r);
      setRouteRegions([...seen.values()]);
    });
    setProtectedHits(protectedAreasAlong(smp));
    setVfHits(viaFerrataAlong(smp));
    return () => { alive = false; };
  }, [slopes]);

  const report = s.avalanche;
  // Bulletin for the tour day (not simply today's): see tourBulletin.ts. The highest level of all warning regions
  // the route touches is what counts.
  const regionIds = useMemo(() => (routeRegions.length ? routeRegions.map((r) => r.id) : region ? [region.id] : []), [routeRegions, region]);
  const tb = useTourBulletin(regionIds, p.date, start, report);
  const routeBulletins = tb.bulletins;
  const bulletin = routeBulletins.length ? routeBulletins.reduce((m, b) => (b.maxLevel > m.maxLevel ? b : m)) : null;
  const eleRange = useMemo<[number, number] | null>(() => (a && a.stats.minEle != null && a.stats.maxEle != null ? [a.stats.minEle, a.stats.maxEle] : null), [a]);
  const climate = useDangerClimate(regionIds, p.date, eleRange, !!slopes && tb.mode === 'none' && !tb.loading && tb.daysAhead > 0);
  const day = fc?.days.find((d) => d.date === p.date) ?? null;
  // Beyond the forecast: how was the weather around this date in past years?
  const farAhead = !!fc && !day && tb.daysAhead > 0;
  const [wclim, setWclim] = useState<{ key: string; v: WeatherClimate | null } | null>(null);
  const wkey = top && top.ele != null ? `${top.lat.toFixed(2)},${top.lon.toFixed(2)},${Math.round(top.ele / 50)}|${p.date.slice(5)}` : '';
  useEffect(() => {
    if (!farAhead || !top || top.ele == null || wclim?.key === wkey) return;
    let alive = true;
    const t = setTimeout(() => weatherClimate(top.lat, top.lon, top.ele!, p.date).then((v) => alive && setWclim({ key: wkey, v })).catch(() => alive && setWclim({ key: wkey, v: null })), 400);
    return () => { alive = false; clearTimeout(t); };
  }, [farAhead, wkey]); // eslint-disable-line react-hooks/exhaustive-deps
  const climateWx = farAhead && wclim?.key === wkey ? wclim.v : null;
  const params = useMemo(() => (bulletin && bulletin.maxLevel > 0 ? riskParams(bulletin) : null), [bulletin]);
  const spans = useMemo(() => (params && slopes ? riskSpans(slopes.samples, params) : []), [params, slopes]);
  // Runout zones: does the route lie below a slope that is critical today? (computed in the worker, ~1 s)
  const [runHits, setRunHits] = useState<(RunoutInfo | null)[] | null>(null);
  useEffect(() => {
    setRunHits(null);
    if (!params || !slopes) return;
    let alive = true;
    const timeout = new Promise<null>((r) => setTimeout(() => r(null), 25000));
    Promise.race([runoutAt(slopes.samples, params), timeout]).then((h) => alive && setRunHits(h ?? slopes.samples.map(() => null))).catch(() => alive && setRunHits(slopes.samples.map(() => null)));
    return () => { alive = false; };
  }, [params, slopes]);
  const runSpans = useMemo(() => {
    if (!params || !slopes || !runHits) return [];
    const smp = slopes.samples;
    // Don't report spots twice that are already too steep themselves
    return runoutSpans(smp, runHits, (i) => smp[i].ele != null && judge(params, smp[i].slope, smp[i].ele!, smp[i].aspect).cls > 0);
  }, [params, slopes, runHits]);
  useEffect(() => { setRouteRisk(spans, runSpans); return () => setRouteRisk([], []); }, [spans, runSpans]);

  // Terrain horizon along the route (ridges shading the slopes) – for sun and firn timing
  const [horizons, setHorizons] = useState<Horizon[]>([]);
  useEffect(() => {
    setHorizons([]);
    if (!slopes || p.condition === 'schneefrei') return;
    let alive = true;
    const t = setTimeout(() => horizonsAlong(slopes.samples).then((h) => alive && setHorizons(h)).catch(() => {}), 300);
    return () => { alive = false; clearTimeout(t); };
  }, [slopes, p.condition]);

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
    const snowy = p.condition !== 'schneefrei' && (snowDepth == null || snowDepth >= 0.05 || newSnow >= 5);
    const night = nightBefore(series, zf, hi, start), nightLow = nightBefore(series, zf, lo, start);
    const mf = meltFreeze(series, zf, hi, start);
    const tAt = (d: number) => start + timeAtDistance(pred, d) * 1000;
    const soft = snowy && slopes ? softAlong(series, zf, p.date, slopes.samples, tAt, 30, horizons) : [];
    // Firn: aspects of the route's slopes ≥ 20°, at their mean elevation
    let firn: FirnWindow[] = [], firnEle = hi;
    if (snowy && mf && night && night.refreeze !== 'none' && slopes) {
      const steep = slopes.samples.filter((q) => q.slope >= 20 && q.ele != null);
      const secs = [...new Set(steep.map((q) => aspectIndex(q.aspect)))].sort((x, y) => ((x + 7) % 8) - ((y + 7) % 8));
      firnEle = steep.length ? Math.round(steep.reduce((m, q) => m + q.ele!, 0) / steep.length / 100) * 100 : hi;
      // location: the steep part closest to the mean elevation (its horizon decides when the sun arrives)
      const c = steep.length ? steep.reduce((m, q) => (Math.abs(q.ele! - firnEle) < Math.abs(m.ele! - firnEle) ? q : m)) : a.points[0];
      firn = firnWindows(series, zf, p.date, (secs.length ? secs : [2, 4, 6]).slice(0, 5).map((k) => k * 45), firnEle, c.lat, c.lon, nearestHorizon(horizons, c.lat, c.lon));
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
  }, [fc, pred, a, start, slopes, p.date, p.condition, horizons]);

  const checks: Check[] = [];
  // „Umgehen“ only for drawn routes with a router (not for GPX import or straight line)
  const canReroute = !p.imported && p.waypoints.length > 1 && p.routing !== 'straight' && !p.busy;
  const avoidAction = (list: { from: number; to: number; path: { lat: number; lon: number }[] }[]): Check['action'] => (canReroute ? {
    label: p.routing === 'winter' ? 'Umgehung suchen' : 'Mit Winter-Wegführung umgehen', icon: <Route size={14} />,
    onClick: () => {
      const spots = list.map(spotOf).filter((x): x is AvoidSpot => !!x);
      if (p.routing !== 'winter') useApp.getState().setPlan({ routing: 'winter' });
      void rerouteAvoiding(spots).then(() => toast({ kind: 'info', text: 'Route neu berechnet. Prüfe das Ergebnis – nicht jede Stelle lässt sich auf Wegen umgehen.' }));
    },
  } : undefined);
  if (pred && sun && arrival) {
    const marginMin = (sun.sunset.getTime() - arrivalLate!) / 60000;
    if (arrival > sun.dusk.getTime()) checks.push({ kind: 'danger', icon: <Moon size={16} />, text: `Ankunft (${clock(arrival)}) erst nach Einbruch der Dunkelheit (${clock(sun.dusk)}). Früher starten oder Tour kürzen – Stirnlampe!` });
    else if (marginMin < 0) checks.push({ kind: 'warn', icon: <Sunset size={16} />, text: `Bei langsamem Tempo Ankunft erst nach Sonnenuntergang (${clock(sun.sunset)}). Stirnlampe einpacken.` });
    else checks.push({ kind: 'ok', icon: <Sunset size={16} />, text: `Mindestens ${dur(marginMin * 60)} Puffer bis Sonnenuntergang (${clock(sun.sunset)}).` });
    // Latest start to arrive before sunset at a slow pace
    const latest = sun.sunset.getTime() - (arrivalLate! - start);
    if (marginMin >= 0 && latest > start) checks.push({ kind: 'ok', icon: <Sunrise size={16} />, text: `Spätester Start für eine Ankunft vor Sonnenuntergang: ${clock(latest)} Uhr (mit langsamem Tempo gerechnet).` });
    if (start < sun.dawn.getTime()) checks.push({ kind: 'warn', icon: <Sunrise size={16} />, text: `Start vor der Dämmerung (${clock(sun.dawn)}) – im Dunkeln unterwegs.` });
  }
  // Avalanche situation on the tour day
  const tourDay = dateLong(p.date);
  const lage = tb.mode === 'estimate' ? 'laut aktuellem Lawinenbericht' : tb.daysAhead === 0 ? 'bei der heutigen Lage' : `bei der Lage am ${tourDay}`;
  if (tb.loading) checks.push({ kind: 'ok', pin: true, icon: <Spinner size={16} />, text: `Lawinenbericht für ${tourDay} wird geladen …` });
  else if (bulletin) {
    const lvl = bulletin.maxLevel;
    const rl = eleRange ? levelForRange(bulletin, eleRange[0], eleRange[1]) : lvl;
    const probs = [...new Set(bulletin.problems.map((x) => PROBLEMS[x.type]?.label).filter((x): x is string => !!x && x !== 'Günstige Situation' && x !== 'Kein ausgeprägtes Problem'))];
    const probText = probs.length ? ` Lawinenprobleme: ${probs.join(', ')}.` : '';
    const lowText = rl < lvl ? ` In den Höhen der Route (bis ${meters(eleRange![1])}) gilt Stufe ${rl}.` : '';
    if (tb.mode === 'valid') {
      const when = tb.daysAhead === 0 ? 'heute' : tb.daysAhead === 1 ? `morgen, ${tourDay}` : tourDay;
      checks.push({ kind: rl >= 3 ? 'danger' : rl === 2 ? 'warn' : 'ok', pin: true, icon: <ShieldAlert size={16} />, text: `Lawinengefahr ${lvl} (${DANGER[lvl].label}) in ${bulletin.regionName} – Bericht für ${when}.${lowText}${probText}` });
    } else {
      const trend = bulletin.trend === 'decreasing' ? ', Tendenz abnehmend' : bulletin.trend === 'increasing' ? ', Tendenz zunehmend' : bulletin.trend === 'steady' ? ', Tendenz gleichbleibend' : '';
      checks.push({ kind: 'warn', icon: <ShieldAlert size={16} />, text: `Für ${tourDay} gibt es noch keinen Lawinenbericht – er erscheint am Vorabend gegen 17 Uhr. Bis dahin rechnet der Check mit dem aktuellen Bericht: Stufe ${lvl} (${DANGER[lvl].label}) in ${bulletin.regionName}${trend}.${lowText}${probText} Nur eine Orientierung.` });
    }
    if (bulletin.problems.some((x) => x.type === 'gliding_snow') && p.condition !== 'schneefrei') checks.push({ kind: 'warn', icon: <TriangleAlert size={16} />, text: 'Gleitschnee laut Lawinenbericht: Gleitschneelawinen gehen zu jeder Tageszeit ab und lassen sich kaum vorhersagen. Nicht unter Gleitschneerissen („Fischmäulern“) aufhalten, solche Hänge zügig queren.' });
    const levels = new Set(routeBulletins.map((b) => b.maxLevel));
    if (routeBulletins.length > 1 && levels.size > 1) checks.push({ kind: 'warn', icon: <ShieldAlert size={16} />, text: `Die Route quert Warnregionen mit unterschiedlicher Gefahr: ${routeBulletins.map((b) => `${b.regionName} (Stufe ${b.maxLevel})`).join(', ')}. Der Lawinen-Check rechnet mit der höchsten Stufe.` });
  } else if (slopes && tb.daysAhead > 0) {
    // Planned further ahead: which level does the route suit, and how often was that level forecast at this time of year?
    const fit = suitableLevel(slopes.samples);
    const fitText = fit.level >= 4 ? 'Die Route bleibt unter 30° und passt nach der Reduktionsmethode bis Stufe 4 (groß) – Auslaufbereiche oberhalb beachten.'
      : `Nach der Reduktionsmethode passt die Route bis Stufe ${fit.level} (${DANGER[fit.level].label}); ab Stufe ${fit.level + 1} ist die steilste Stelle (${Math.round(fit.steepest)}°) zu steil.`;
    checks.push({ kind: fit.level >= 3 ? 'ok' : 'warn', pin: true, icon: <ShieldAlert size={16} />, text: `Für ${tourDay} gibt es noch keinen Lawinenbericht. ${fitText} In den Kernzonen des Berichts gilt eine Stufe weniger.` });
    if (climate) {
      const pct = (n: number) => Math.round((n / climate.days) * 100);
      const okShare = pct(climate.counts.slice(0, fit.level + 1).reduce((x, y) => x + y, 0));
      const dist = [1, 2, 3, 4].filter((l) => climate.counts[l]).map((l) => `Stufe ${l}: ${pct(climate.counts[l])} %`).join(', ');
      checks.push({ kind: okShare >= 70 ? 'ok' : 'warn', pin: true, icon: <ShieldAlert size={16} />, text: `Rückblick: Um diese Jahreszeit (±4 Tage, ${climate.from === climate.to ? climate.from : `${climate.from}–${climate.to}`}, ${climate.days} Tage) galt in den Höhen der Route ${dist}. Bei solchen Lagen wäre die Route an etwa ${okShare} % der Tage machbar gewesen.` });
    } else if (climate === undefined) checks.push({ kind: 'ok', pin: true, icon: <Spinner size={16} />, text: 'Lawinenlage früherer Winter um dieses Datum wird geladen …' });
  } else if (region && report && !tb.loading) checks.push({ kind: 'warn', icon: <ShieldAlert size={16} />, text: `Für ${region.name} liegt für ${tourDay} kein Lawinenbericht vor.` });
  if (spans.length || (bulletin && slopes && bulletin.maxLevel > 0)) {
    const bad = spans.filter((x) => x.cls === 2), edge = spans.filter((x) => x.cls === 1);
    const where = (list: typeof spans) => list.slice(0, 3).map((x) => `km ${num(x.from / 1000, 1)} (${Math.round(x.maxSlope)}° ${ASPECT_DE[ASPECTS[aspectIndex(x.aspect)]]}, ${meters(x.ele)}${x.core ? ', Kernzone' : ''})`).join(', ') + (list.length > 3 ? ` und ${list.length - 3} weitere` : '');
    if (bad.length) checks.push({ kind: 'danger', icon: <TriangleAlert size={16} />, text: `Lawinen-Check: ${bad.length === 1 ? 'Eine Stelle ist' : `${bad.length} Stellen sind`} steiler als die Reduktionsmethode ${lage} erlaubt – ${where(bad)}. Rot auf der Karte markiert.`, action: avoidAction(bad) });
    else if (edge.length) checks.push({ kind: 'warn', icon: <TriangleAlert size={16} />, text: `Lawinen-Check: Route im Grenzbereich – ${where(edge)}. Steilstufen vor Ort genau prüfen.` });
    else if (bulletin && bulletin.maxLevel === 1 && slopes && slopes.max >= 40) checks.push({ kind: 'warn', icon: <TriangleAlert size={16} />, text: `Lawinen-Check: Bei Stufe 1 gibt es keine Neigungsgrenze, aber die Route führt an extrem steilen Stellen vorbei (bis ${Math.round(slopes.max)}°). Dort einzeln gehen – schon kleine Rutsche können mitreißen, Absturzgefahr.` });
    else checks.push({ kind: 'ok', icon: <CircleCheck size={16} />, text: runSpans.length || !runHits ? 'Lawinen-Check: Die Route selbst bleibt unter der Grenzneigung der Reduktionsmethode.' : 'Lawinen-Check: Die Route bleibt unter der Grenzneigung und führt nicht durch Auslaufbereiche kritischer Hänge (ohne Wald gerechnet).' });
  }
  if (runSpans.length) {
    const bad = runSpans.filter((x) => x.cls === 2), edge = runSpans.filter((x) => x.cls === 1);
    const desc = (x: (typeof runSpans)[number]) => `km ${num(x.from / 1000, 1)}${x.to - x.from >= 100 ? `–${num(x.to / 1000, 1)}` : ''} unter einem ${x.worst.slope}° steilen ${ASPECT_DE[ASPECTS[aspectIndex(x.worst.aspect)]]}-Hang (${meters(x.worst.ele)}, ${meters(x.worst.dist)} entfernt)`;
    const list = (l: typeof runSpans) => l.slice(0, 2).map(desc).join('; ') + (l.length > 2 ? ` und ${l.length - 2} weitere` : '');
    if (bad.length) checks.push({ kind: 'danger', action: avoidAction(bad), icon: <TriangleAlert size={16} />, text: `Auslaufbereich: ${list(bad)}. Lawinen aus diesem Hang können den Weg erreichen – ${lage} meiden oder zügig einzeln queren. Rot gestrichelt auf der Karte.` });
    if (edge.length) checks.push({ kind: 'warn', icon: <TriangleAlert size={16} />, text: `Auslaufbereich großer Lawinen: ${list(edge)}. Abstand halten, nicht im Auslauf rasten.` });
  } else if (params && slopes && !runHits) checks.push({ kind: 'ok', pin: true, icon: <Spinner size={16} />, text: 'Auslaufbereiche steiler Hänge oberhalb der Route werden geprüft …' });
  if (slopes) {
    if (slopes.over30 > 0.005) checks.push({ kind: slopes.over35 > 0.01 ? 'danger' : 'warn', icon: <TriangleAlert size={16} />, text: `${Math.round(slopes.over30 * 100)} % der Route in Gelände ≥ 30° (Hang im Umkreis von 20 m)${slopes.over35 > 0.005 ? `, davon ${Math.round(slopes.over35 * 100)} % ≥ 35°` : ''}, max. ${Math.round(slopes.max)}°. Auch kleine Hänge ab etwa 20 m Höhe können verschütten – vor allem über Gräben, Bachbetten oder Abbrüchen.` });
    else if (slopes.max >= 27) checks.push({ kind: 'warn', icon: <TriangleAlert size={16} />, text: `Steilste Stelle ca. ${Math.round(slopes.max)}° – knapp unter 30°. Das Höhenmodell glättet Steilstufen etwas; vor Ort prüfen, ob einzelne Stellen 30° erreichen.` });
    else checks.push({ kind: 'ok', icon: <CircleCheck size={16} />, text: `Route führt kaum durch Gelände über 30° (max. ${Math.round(slopes.max)}°). Auf Hänge oberhalb achten.` });
  }
  // Snow and weather before and during the tour (model values for the planned start)
  const recent = start - Date.now() < 3 * 3600_000;
  const before72 = recent ? 'In den letzten 72 h' : 'In den 72 h vor dem Start', before72l = recent ? 'in den letzten 72 h' : 'in den 72 h vor dem Start';
  const drift = wx ? wx.drift : recent ? fc?.past72 ?? null : null;
  if (wx?.snowy) {
    // Critical new snow amount (W. Munter; SLF, ÖAV): 10–20 cm under unfavourable conditions (wind > 40 km/h, cold
    // below about −8 °C), 20–30 cm under average, 30–50 cm under favourable ones (little wind, just below 0 °C).
    // Reaching it means at least level 3 ("erheblich").
    const maxWind = wx.drift?.maxWind ?? 0, cold = wx.snowTemp != null && wx.snowTemp < -8;
    const unfav = maxWind > 40 || cold, fav = !unfav && maxWind < 20 && wx.snowTemp != null && wx.snowTemp > -4;
    const why = unfav ? [maxWind > 40 ? `Wind bis ${num(maxWind)} km/h` : '', cold ? `Kälte (${temp(wx.snowTemp!)})` : ''].filter(Boolean).join(' und ') : '';
    const [c0, c1, cond] = unfav ? [10, 20, `ungünstig: ${why}`] : fav ? [30, 50, 'günstig: wenig Wind, um 0 °C'] : [20, 30, 'mittlere Bedingungen'];
    if (wx.newSnow >= c0) checks.push({ kind: wx.newSnow >= c1 ? 'danger' : 'warn', icon: <CloudSnow size={16} />, text: `Kritische Neuschneemenge: ${before72l} ${num(wx.newSnow)} cm Neuschnee (Modell, ${cond}) – kritisch ab ${c0}–${c1} cm, das entspricht mindestens Stufe 3. Besonders heikel ist der erste schöne Tag nach dem Schneefall.` });
  }
  if (drift && drift.level > 0 && drift.windFrom != null && (wx ? wx.snowy : p.condition !== 'schneefrei')) {
    const leeIdx = new Set(drift.lee.map((x) => ASPECTS.indexOf(x as (typeof ASPECTS)[number])));
    const leeSpans: { from: number; to: number }[] = [];
    for (const q of slopes?.samples ?? []) {
      if (q.slope < 30 || !leeIdx.has(aspectIndex(q.aspect))) continue;
      const last = leeSpans[leeSpans.length - 1];
      if (last && q.d - last.to <= 60) last.to = q.d; else leeSpans.push({ from: q.d, to: q.d });
    }
    const lee = drift.lee.map((x) => ASPECT_DE[x] ?? x).join(', ');
    const where = leeSpans.slice(0, 3).map((x) => `km ${num(x.from / 1000, 1)}`).join(', ') + (leeSpans.length > 3 ? ' …' : '');
    checks.push({ kind: drift.level === 2 && leeSpans.length ? 'danger' : 'warn', icon: <Wind size={16} />, text: `Triebschnee ${drift.level === 2 ? 'wahrscheinlich' : 'möglich'}: ${before72} ${drift.snow >= 2 ? `${num(drift.snow)} cm Neuschnee bei ` : ''}Wind bis ${num(drift.maxWind)} km/h aus ${windDirName(drift.windFrom)} – frische Ablagerungen in Hängen nach ${lee}.${leeSpans.length ? ` Die Route quert solche Hänge über 30° bei ${where}.` : slopes ? ' Die Route selbst quert keine Hänge über 30° in diesen Richtungen.' : ''}` });
  }
  if (drift && drift.rainHours >= 3 && (wx ? wx.snowy : (fc?.now.snowDepth ?? 0) >= 0.1)) checks.push({ kind: 'warn', icon: <CloudRain size={16} />, text: `Regen auf die Schneedecke: ${before72l} ${drift.rainHours} h Regen. Nassschnee- und Gleitschneelawinen möglich; nach dem Gefrieren harte, eisige Oberfläche.` });
  if (wx?.snowy && wx.night) {
    const n = wx.night, top = meters(a?.stats.maxEle);
    const nightText = `${temp(n.tmin)}, ${n.cloud < 30 ? 'klar' : n.cloud < 70 ? 'teils bewölkt' : 'bewölkt'} auf ${top}`;
    if (wx.soft.length) {
      // Wet snow: steep slopes reached only after they have softened → latest start that still passes them in time
      const unfrozen = wx.soft.some((x) => x.unfrozen);
      const worst = wx.soft.reduce((m, x) => (x.softFrom - x.t < m.softFrom - m.t ? x : m));
      const latest = Math.floor((start + (worst.softFrom - worst.t)) / 300_000) * 300_000;
      const at = `km ${num(worst.d / 1000, 1)} (${Math.round(worst.slope)}° ${ASPECT_DE[ASPECTS[aspectIndex(worst.aspect)]]}, ${meters(worst.ele)})`;
      const feasible = !unfrozen && sun && latest >= sun.dawn.getTime() - 2 * 3600_000;
      const hhmm = (t: number) => `${String(new Date(t).getHours()).padStart(2, '0')}:${String(new Date(t).getMinutes()).padStart(2, '0')}`;
      checks.push({
        kind: unfrozen || wx.soft.some((x) => x.slope >= 35) ? 'danger' : 'warn', icon: <Sun size={16} />,
        text: unfrozen
          ? `Nassschnee: Die Schneedecke gefriert in der Nacht vor der Tour nicht (${nightText}). Steile Hänge wie bei ${at} sind schon morgens weich – Nass- und Gleitschneelawinen möglich, tiefes Einsinken. Steile Hänge meiden.`
          : `Nassschnee: Du erreichst steile Hänge erst, wenn die Sonne sie aufgeweicht hat – ${at} um ${clock(worst.t)}, weich ab ca. ${clock(worst.softFrom)} (Modell).${feasible ? ` Spätestens um ${clock(latest)} starten oder diese Hänge meiden.` : ' Diese Hänge meiden oder die Tour umdrehen.'}`,
        action: feasible && latest < start ? { label: `Start ${clock(latest)} übernehmen`, icon: <Sunrise size={14} />, onClick: () => edit({ startTime: hhmm(latest) }) } : undefined,
      });
    } else if (wx.firn.some((f) => f.from != null)) {
      const win = wx.firn.map((f) => `${ASPECT_DE[ASPECTS[f.aspect / 45]]} ${f.from == null ? 'bleibt hart' : `${clock(f.from)}–${f.to == null ? 'abends' : clock(f.to)}`}`).join(' · ');
      checks.push({ kind: 'ok', pin: true, icon: <Sun size={16} />, text: `Schneedecke über Nacht ${n.refreeze === 'good' ? 'gut' : 'nur oberflächlich'} gefroren (${nightText}). Firn-Fenster (Modell, 30°-Hänge auf ${meters(wx.firnEle)}): ${win}. Vorher hart und eisig, danach sulzig.` });
    } else if (n.refreeze === 'none') {
      checks.push({ kind: 'warn', icon: <Sun size={16} />, text: `Die Schneedecke gefriert in der Nacht vor der Tour kaum (${nightText}) – weicher, nasser Schnee schon am Morgen.` });
    }
  }
  if (vfHits.length) {
    const at = (l: typeof vfHits) => l.slice(0, 3).map((h) => `km ${num(h.from / 1000, 1)}${h.n ? ` („${h.n}“${h.g ? `, ${h.g}` : ''})` : h.g ? ` (${h.g})` : ''}`).join(', ');
    const vf = vfHits.filter((h) => h.k === 'vf'), rope = vfHits.filter((h) => h.k === 'rope'), alp = vfHits.filter((h) => h.k === 'alpine');
    const winter = p.condition !== 'schneefrei';
    if (vf.length) checks.push({ kind: 'danger', action: avoidAction(vf), icon: <TriangleAlert size={16} />, text: `Die Route führt über einen Klettersteig: ${at(vf)}. Nur mit Klettersteigset, Helm und Erfahrung${winter ? ' – im Winter meist vereist und nicht begehbar' : ''}.` });
    if (rope.length) checks.push({ kind: winter ? 'danger' : 'warn', action: winter ? avoidAction(rope) : undefined, icon: <TriangleAlert size={16} />, text: `Gesicherte Stelle (Drahtseil, Leitern): ${at(rope)}. Trittsicherheit und Schwindelfreiheit nötig${winter ? '; mit Schnee und Eis gefährlich' : ''}.` });
    if (alp.length) checks.push({ kind: 'warn', icon: <TriangleAlert size={16} />, text: `Alpinweg (SAC T4–T6): ${at(alp)}. Teils weglos und ausgesetzt – alpine Erfahrung nötig.` });
  }
  if (protectedHits.length) {
    const names = [...new Set(protectedHits.map((h) => h.name))];
    const km = protectedHits.slice(0, 3).map((h) => `km ${num(h.from / 1000, 1)}${h.to - h.from >= 100 ? `–${num(h.to / 1000, 1)}` : ''}`).join(', ');
    checks.push({ kind: 'warn', icon: <Footprints size={16} />, text: `Die Route führt durch ${names.length === 1 ? `das Schutzgebiet „${names[0]}“` : `${names.length} Schutzgebiete (${names.slice(0, 3).join(', ')})`} (${km}). Im Winter gilt dort oft ein Betretungsverbot abseits markierter Wege – Wildtiere brauchen Ruhe. Beschilderung beachten, ggf. Route ändern.` });
  }
  if (p.condition !== 'schneefrei' && p.routing === 'hiking-mountain' && !p.imported && p.waypoints.length > 1) {
    checks.push({ kind: 'ok', icon: <Snowflake size={16} />, text: 'Bei Schnee: Die Wegführung „Winter“ bevorzugt Winter- und Skitourenwege, Forststraßen und geräumte Wege und meidet Pisten, Loipen und schwierige Sommersteige.', action: { label: 'Winter-Wegführung nutzen', icon: <Snowflake size={14} />, onClick: () => setRouting('winter') } });
  }
  // Official weather warnings only if they apply to the tour time
  const tourEnd = arrivalLate ?? start + 8 * 3600_000;
  const tourAlerts = (alerts ?? []).filter((x) => { const on = Date.parse(x.onset), off = x.expires ? Date.parse(x.expires) : Infinity; return (!Number.isFinite(on) || on <= tourEnd) && off >= start; });
  if (tourAlerts.length) checks.push({ kind: tourAlerts[0].level >= 3 ? 'danger' : 'warn', icon: <TriangleAlert size={16} />, text: `${alertSrc?.short ?? 'Warnung'}: ${tourAlerts[0].headline}${tourAlerts.length > 1 ? ` (+${tourAlerts.length - 1} weitere)` : ''}` });
  else if (alertSrc && !alertSrc.supported && tb.daysAhead <= 2) checks.push({ kind: 'warn', icon: <TriangleAlert size={16} />, text: `Wetterwarnungen für diese Region bitte direkt bei ${alertSrc.name} prüfen – firno kann sie hier nicht abrufen.` });
  if (wx) {
    // Tour hours at the highest point
    if (wx.gust >= 60) checks.push({ kind: wx.gust >= 80 ? 'danger' : 'warn', icon: <Wind size={16} />, text: `${wx.gust >= 80 ? 'Sturm' : 'Starke Böen'}: bis ${num(wx.gust)} km/h am höchsten Punkt während der Tour.${wx.gust >= 80 ? ' Auf Graten und Gipfeln gefährlich – Tour verschieben oder Ziel ändern.' : ' Auf Graten anstrengend und kalt.'}` });
    if (wx.precip >= 2) checks.push({ kind: wx.precip >= 10 ? 'danger' : 'warn', icon: <CloudSnow size={16} />, text: `Niederschlag während der Tour: ${num(wx.precip)} mm${wx.snowT >= 1 ? ` (davon ca. ${num(wx.snowT)} cm Schnee)` : ''} – schlechte Sicht, Spur verweht${wx.snowT >= 10 ? ', Lawinengefahr steigt im Tagesverlauf' : ''}.` });
    if (wx.chill <= -20) checks.push({ kind: wx.chill <= -28 ? 'danger' : 'warn', icon: <Snowflake size={16} />, text: `Gefühlt bis ${temp(wx.chill)} am höchsten Punkt (${temp(wx.chillT)} mit Wind) – Erfrierungsgefahr an Gesicht und Fingern. Warme Schichten, Handschuhe, Mütze.` });
  } else if (day) {
    if (day.gustMax > 60) checks.push({ kind: 'warn', icon: <Wind size={16} />, text: `Sturmböen bis ${num(day.gustMax)} km/h am Gipfel erwartet.` });
    if (day.snow > 10) checks.push({ kind: 'warn', icon: <CloudSnow size={16} />, text: `${num(day.snow)} cm Neuschnee erwartet – langsameres Vorankommen, erhöhte Lawinengefahr.` });
  }

  const [saving, setSaving] = useState(false);
  /** Form change = unsaved change */
  const edit = (patch: Partial<typeof p>) => s.setPlan({ ...patch, dirty: true });
  const savedTrack = p.savedId ? s.tracks.find((t) => t.id === p.savedId) ?? null : null;
  const savedGone = !!p.savedId && s.tracksLoaded && !savedTrack;

  const save = async (asCopy = false) => {
    const uid = s.user?.uid;
    if (!uid) { s.openDialog({ type: 'auth', reason: 'Melde dich an, um Pläne zu speichern.' }); return; }
    if (pts.length < 2 || saving) return;
    setSaving(true);
    try {
      const update = !!p.savedId && !savedGone && !asCopy;
      const name = asCopy && savedTrack && p.name.trim() === savedTrack.name ? `${p.name.trim()} (Kopie)` : p.name;
      const { meta, reduced } = buildMeta(name, pts, { kind: 'plan', date: p.date, condition: p.condition, activity: p.activity, source: p.imported ? 'GPX' : 'Planer', markers: savedTrack?.markers });
      const plan = { startTime: p.startTime, buffer: p.buffer, predicted: pred ? { total: pred.total, low: pred.low, high: pred.high, moving: pred.moving } : null, profile: p.routing, waypoints: p.waypoints, ...(p.avoid.length ? { avoid: p.avoid } : {}), ...(p.free.some(Boolean) ? { free: p.free } : {}) };
      if (update) {
        // Only replace route and planning data – notes, sharing and co-editors are kept.
        const patch: Partial<TrackDoc> = {
          name: meta.name, date: meta.date, condition: meta.condition, activity: meta.activity, stats: meta.stats, bins: meta.bins,
          preview: meta.preview, bbox: meta.bbox, start: meta.start, pointCount: meta.pointCount, markers: meta.markers, plan,
        };
        await replaceGeometry(p.savedOwner ?? uid, p.savedId!, patch, reduced);
        s.setPlan({ dirty: false, name: meta.name });
        toast({ kind: 'success', text: `„${meta.name}“ aktualisiert.` });
      } else {
        const id = await createTrack(uid, { ...meta, notes: asCopy ? savedTrack?.notes ?? '' : '', plan }, reduced);
        s.setPlan({ savedId: id, savedOwner: null, dirty: false, name: meta.name });
        toast({ kind: 'success', text: asCopy ? `Kopie „${meta.name}“ gespeichert – du bearbeitest jetzt die Kopie.` : 'Plan gespeichert – zu finden unter „Planen“ → „Meine Pläne“.' });
      }
    } catch (e) { toast({ kind: 'error', text: friendlyError(e, 'Plan konnte nicht gespeichert werden.') }); }
    setSaving(false);
  };

  /** Close or discard the planning session – a saved plan is kept. */
  const close = () => {
    if (!p.dirty) { clearPlan(); return; }
    s.openDialog(p.savedId && !savedGone
      ? { type: 'confirm', title: 'Bearbeitung beenden?', text: `Die Änderungen an „${p.name}“ sind noch nicht gespeichert und gehen verloren. Der gespeicherte Plan bleibt, wie er war.`, confirmLabel: 'Ohne Speichern beenden', danger: true, onConfirm: () => clearPlan() }
      : { type: 'confirm', title: 'Planung verwerfen?', text: 'Die Route ist noch nicht gespeichert und wird entfernt.', confirmLabel: 'Verwerfen', danger: true, onConfirm: () => clearPlan() });
  };

  const loadGpx = (f: File | undefined) => { if (f) confirmReplacePlan(() => void readGpx(f)); };
  const readGpx = async (f: File) => {
    try {
      const g = parseGpx(await f.text(), f.name);
      await importRoute(g.points.map((x) => ({ ...x, t: null })), g.name);
      flyToBounds(bboxOf(g.points));
    } catch (e) { toast({ kind: 'error', text: friendlyError(e, 'Die GPX-Datei konnte nicht gelesen werden.') }); }
  };

  const hasRoute = pts.length > 1;
  // Nothing started yet: only "new route" actions and the saved plans
  const idle = !hasRoute && !p.drawing && !p.imported && p.waypoints.length === 0;
  const isSaved = !!p.savedId && !savedGone;

  return (
    <div className="pane">
      <div className="pane-head">
        <h2>Tour planen</h2>
        <InfoTip label="Wie plane ich eine Tour?">
          <p><b>Zeichnen:</b> Auf „Zeichnen“ tippen und Punkte auf die Karte setzen – firno folgt automatisch Wanderwegen. Punkte lassen sich ziehen, Doppelklick entfernt sie. Ein Klick auf die Route setzt dort einen neuen Ankerpunkt, den du verschieben kannst.</p>
          <p><b>GPX laden:</b> Eine geplante Route (z. B. aus komoot oder alpenvereinaktiv) öffnen.</p>
          <p>Die Zeit berechnet firno aus deinen hochgeladenen Touren.</p>
        </InfoTip>
      </div>

      {p.savedId && (
        <div className={`plan-status${p.dirty || savedGone ? ' dirty' : ''}`} role="status">
          <span className="plan-status-text">
            {savedGone
              ? <><b>Gespeicherter Plan wurde gelöscht.</b> Speichern legt ihn neu an.</>
              : <>Du bearbeitest <b>„{savedTrack?.name ?? p.name}“</b> · {p.dirty ? 'Änderungen noch nicht gespeichert' : 'alles gespeichert'}{p.savedOwner ? ` · Plan von ${savedTrack?.ownerName ?? 'jemand anderem'}` : ''}</>}
          </span>
          <button type="button" className="btn ghost sm" onClick={() => confirmReplacePlan(() => { clearPlan(); })} title="Bearbeitung beenden und einen neuen Plan beginnen"><FilePlus2 size={15} /> Neuer Plan</button>
        </div>
      )}

      <ActionBar label="Route erstellen" items={[
        { icon: p.busy ? <Spinner size={20} label="Route wird berechnet" /> : <PenLine />, label: p.drawing ? 'Zeichnen aktiv' : idle ? 'Route zeichnen' : 'Zeichnen', tone: 'plan', pressed: p.drawing, onClick: () => { if (p.imported) confirmReplacePlan(() => { clearPlan(); s.setPlan({ drawing: true }); }); else s.setPlan({ drawing: !p.drawing }); } },
        { icon: <Upload />, label: 'GPX laden', onClick: () => fileRef.current?.click() },
      ]} />
      <input ref={fileRef} type="file" accept=".gpx,application/gpx+xml" hidden onChange={(e) => { void loadGpx(e.target.files?.[0]); e.target.value = ''; }} />

      {!p.imported && !idle && (
        <div>
          <div className="label" style={{ marginBottom: 6 }}>Wegführung <InfoTip><p><b>Wanderwege</b> nutzt Wanderwege und Bergpfade (BRouter, OpenStreetMap). <b>Winter</b> bevorzugt Skitouren- und Winterwanderwege, Forststraßen und geräumte Wege, meidet Pisten, Loipen und schwierige Sommersteige. <b>Kürzester</b> erlaubt alle Wege. <b>Gerade</b> Linie für weglose Skitouren und Schneeschuhrouten.</p><p>Zeigt der Lawinen-Check kritische Stellen, kann firno eine Umgehung suchen – auf Wegen ist das nicht immer möglich.</p></InfoTip></div>
          <Seg label="Wegführung" value={p.routing} onChange={setRouting} options={[{ id: 'hiking-mountain', label: 'Wanderwege' }, { id: 'winter', label: 'Winter' }, { id: 'shortest', label: 'Kürzester' }, { id: 'straight', label: 'Gerade' }]} />
          {p.routing !== 'straight' && (p.drawing || p.free.some(Boolean)) && (
            <label className="switch-row" style={{ marginTop: 8 }}>
              <input type="checkbox" className="switch" checked={p.snap} onChange={(e) => s.setPlan({ snap: e.target.checked })} />
              <span>Am Weg einrasten{p.free.some(Boolean) && <span className="muted"> · {p.free.filter(Boolean).length === 1 ? 'ein Abschnitt' : `${p.free.filter(Boolean).length} Abschnitte`} gerade</span>}</span>
              <InfoTip><p>Eingeschaltet folgt jeder neue Abschnitt Wegen (gewählte Wegführung). Ausgeschaltet wird er als gerade Linie gezeichnet – für Abschnitte ohne Weg, z. B. über freie Hänge oder Almflächen.</p><p>Einzelne Abschnitte: beim Zeichnen mit gedrückter Umschalttaste klicken, oder später den Abschnitt auf der Karte antippen und umstellen.</p></InfoTip>
            </label>
          )}
          {p.avoid.length > 0 && p.routing !== 'straight' && (
            <div className="small muted" style={{ marginTop: 6, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <Route size={14} /> {p.avoid.length === 1 ? 'Eine kritische Stelle wird' : `${p.avoid.length} kritische Stellen werden`} umgangen
              <button type="button" className="btn ghost sm" onClick={clearAvoid}>Zurücksetzen</button>
            </div>
          )}
        </div>
      )}

      {p.drawing && !hasRoute && <Alert kind="info">Tippe auf die Karte, um den Startpunkt zu setzen, dann weitere Punkte bis zum Ziel.</Alert>}
      {p.error && <Alert kind="danger">{p.error}</Alert>}

      {(hasRoute || p.waypoints.length > 0) && (
        <ActionBar label="Route bearbeiten" items={[
          { icon: <Undo2 />, label: 'Zurück', onClick: undo, disabled: !canUndo() },
          { icon: <ArrowUpDown />, label: 'Umkehren', onClick: reverseRoute, disabled: !hasRoute },
          ...(!p.imported ? [{ icon: <Repeat />, label: 'Rundtour', onClick: closeLoop, disabled: p.waypoints.length < 2 }] : []),
          p.savedId ? { icon: <X />, label: 'Schließen', onClick: close } : { icon: <Trash2 />, label: 'Verwerfen', onClick: close },
        ]} />
      )}

      {idle && <MyPlans />}

      {hasRoute && a && pred && (
        <>
          <div className="kpi" role="group" aria-label="Zeitprognose">
            <div className="kpi-title">Gehzeit-Prognose</div>
            <div className="kpi-main"><b>{dur(pred.total)}</b> für {km(a.stats.distance)} und {meters(a.stats.ascent)} Aufstieg, inkl. {dur(pred.pause)} Pausen</div>
            <div className="kpi-bar" aria-hidden="true"><em style={{ left: `${pred.high > pred.low ? Math.round(((pred.total - pred.low) / (pred.high - pred.low)) * 100) : 50}%` }} /></div>
            <div className="kpi-scale"><span>{dur(pred.low)}</span><span>80-%-Spanne</span><span>{dur(pred.high)}</span></div>
          </div>

          <div className="grid2">
            <label className="field"><span>Datum</span><input className="input" type="date" value={p.date} onChange={(e) => e.target.value && edit({ date: e.target.value })} /></label>
            <label className="field"><span>Start</span><input className="input" type="time" value={p.startTime} step={300} onChange={(e) => e.target.value && edit({ startTime: e.target.value })} /></label>
            <label className="field"><span>Bedingung <InfoTip><p>{CONDITIONS.map((c) => `${c.label}: ${c.help}`).join(' ')}</p></InfoTip></span>
              <select className="input" value={p.condition} onChange={(e) => edit({ condition: e.target.value as Condition })}>{CONDITIONS.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select>
            </label>
            <label className="field"><span>Aktivität</span>
              <select className="input" value={p.activity} onChange={(e) => edit({ activity: e.target.value as Activity })}>{ACTIVITIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select>
            </label>
          </div>
          {fc && fc.days.length > 1 && <DayPicker days={fc.days.slice(0, 6)} value={p.date} onPick={(date) => edit({ date })} />}
          <div>
            <div className="label" style={{ marginBottom: 6 }}>Zuschlag <InfoTip><p>Für langsamere Begleitung, schweren Rucksack, Fotostopps oder schlechte Spur.</p></InfoTip></div>
            <Seg label="Zuschlag" value={String(p.buffer)} onChange={(v) => edit({ buffer: Number(v) })} options={BUFFERS} />
          </div>

          <div className="card" style={{ display: 'grid', gap: 4 }}>
            <dl className="dl">
              <dt>Start</dt><dd>{clock(start)} Uhr</dd>
              {top && top.ele != null && <><dt>Höchster Punkt ({meters(top.ele)})</dt><dd>ca. {clock(start + timeAtDistance(pred, top.d) * 1000)} Uhr</dd></>}
              <dt>Ankunft</dt><dd>{clock(arrival)} Uhr <span className="muted">(spätestens {clock(arrivalLate)})</span></dd>
              {sun && <><dt>Sonnenaufgang / -untergang</dt><dd>{clock(sun.sunrise)} / {clock(sun.sunset)}</dd><dt>Dunkel ab</dt><dd>{clock(sun.dusk)} Uhr</dd></>}
              <dt>Gehzeit / DAV-Formel</dt><dd>{dur(pred.moving)} / {dur(pred.din)}</dd>
            </dl>
            <p className="small muted" style={{ margin: '4px 0 0' }}>{model.nTracks ? `Persönliche Prognose aus ${model.nTracks} Touren${model.activityFallback ? ' (alle Aktivitäten, da < 3 Touren dieser Art)' : ''}.` : 'Noch keine eigenen Touren – Prognose nach DAV-Formel. Lade Touren hoch, um sie zu personalisieren.'}</p>
          </div>

          {mobile && (
            <div className="card panel-profile" style={{ padding: 6 }}>
              <ElevationProfile points={a.points} cum={a.cum} ele={a.ele} hoverD={s.hoverD} onHover={s.setHoverD} ticks={ticks} slopes={slopes?.samples} timeAt={(d) => start + timeAtDistance(pred, d) * 1000} freezing={fc ? (d) => freezingAt(fc, start + timeAtDistance(pred, d) * 1000) : undefined} color="var(--plan)" />
            </div>
          )}

          <div className="sec-title">Sicherheits-Check <InfoTip><p>Automatische Hinweise aus Prognose, Sonnenzeiten, Lawinenbericht, Hangneigung und Wetter. Ersetzt nicht die eigene Beurteilung vor Ort!</p></InfoTip></div>
          <div style={{ display: 'grid', gap: 6 }}>
            <CheckList checks={checks} />
            {!slopes && <div className="small muted" style={{ display: 'flex', gap: 8, alignItems: 'center' }}><Spinner size={14} /> Hangneigung, Lawinenlage und Wetter werden geprüft …</div>}
            {extraErr && <Alert kind="warn">{extraErr}</Alert>}
          </div>

          {day && (
            <div className="card">
              <div className="small muted" style={{ marginBottom: 4 }}>Wetter am {dateLong(day.date)} auf {meters(fc?.elevation)}</div>
              <dl className="dl">
                <dt>Temperatur</dt><dd>{temp(day.tmin)} / {temp(day.tmax)}</dd>
                <dt>Neuschnee</dt><dd>{num(day.snow)} cm</dd>
                <dt>Wind / Böen</dt><dd>{num(day.windMax)} / {num(day.gustMax)} km/h</dd>
                <dt>Sonnenstunden</dt><dd>{num(day.sunshine, 1)} h</dd>
                {wx?.drift ? <><dt>72 h vor dem Start</dt><dd>{num(wx.newSnow)} cm Neuschnee, Wind bis {num(wx.drift.maxWind)} km/h{wx.drift.windFrom != null ? ` aus ${windDirName(wx.drift.windFrom)}` : ''}</dd></>
                  : fc && <><dt>Letzte 72 h</dt><dd>{num(fc.newSnow72)} cm Neuschnee, Wind bis {num(fc.past72.maxWind)} km/h{fc.past72.windFrom != null ? ` aus ${windDirName(fc.past72.windFrom)}` : ''}</dd></>}
                {wx?.snowDepth != null && <><dt>Schneehöhe (Modell)</dt><dd>{num(wx.snowDepth * 100)} cm</dd></>}
              </dl>
            </div>
          )}
          {climateWx && (
            <div className="card">
              <div className="small muted" style={{ marginBottom: 4 }}>Für {dateLong(p.date)} gibt es noch keine Wettervorhersage. So war es um diesen Tag (±7 Tage) in {climateWx.years.length === 1 ? climateWx.years[0] : `den Jahren ${Math.min(...climateWx.years)}–${Math.max(...climateWx.years)}`} auf {meters(top?.ele)}:</div>
              <dl className="dl">
                <dt>Höchst-/Tiefstwert</dt><dd>{temp(climateWx.tmax[0])} / {temp(climateWx.tmin[0])} <span className="muted">(typisch {Math.round(climateWx.tmin[1])} bis {Math.round(climateWx.tmax[2])} °C)</span></dd>
                {climateWx.snow.some((x) => x != null) && <><dt>Schneehöhe am Tag</dt><dd>{climateWx.snow.map((x, i) => (x == null ? null : `${climateWx.years[i]}: ${Math.round(x * 100)} cm`)).filter(Boolean).join(' · ')}</dd></>}
                <dt>Neuschnee</dt><dd>Ø {num(climateWx.snowWeek)} cm pro Woche</dd>
                <dt>Sonnenstunden</dt><dd>Ø {num(climateWx.sunshine, 1)} h pro Tag</dd>
              </dl>
              <p className="small muted" style={{ margin: '4px 0 0' }}>Wettermodell-Rückblick (Open-Meteo-Archiv) – zeigt, womit man rechnen kann, keine Vorhersage. Schneehöhe im Gebirge nur grob.</p>
            </div>
          )}
          {bulletin && (
            <button type="button" className="card" style={{ display: 'flex', gap: 10, alignItems: 'center', textAlign: 'left', cursor: 'pointer', width: '100%' }} onClick={() => s.openDialog({ type: 'avalanche', regionId: bulletin.regionId, bulletin })}>
              <DangerBadge level={bulletin.maxLevel} />
              <span style={{ flex: 1 }}><b>Lawinenbericht {bulletin.regionName}</b><br /><span className="small muted">{tb.mode === 'estimate' ? `Aktueller Bericht – für ${dateLong(p.date)} noch keiner` : `Bericht für ${dateLong(p.date)}`} · antippen für Details</span></span>
            </button>
          )}

          <label className="field"><span>Name</span><input className="input" value={p.name} maxLength={120} onChange={(e) => edit({ name: e.target.value })} /></label>
          <div className="toolbar">
            <button type="button" className="btn plan" onClick={() => void save()} disabled={saving || (isSaved && !p.dirty)} aria-busy={saving}>
              {saving ? <Spinner size={18} label="Wird gespeichert" /> : isSaved && !p.dirty ? <CheckIcon size={18} /> : <Save size={18} />}{' '}
              {saving ? 'Wird gespeichert …' : !isSaved ? 'Plan speichern' : p.dirty ? 'Änderungen speichern' : 'Gespeichert'}
            </button>
            <button type="button" className="btn" onClick={() => s.openDialog({ type: 'export', source: 'plan' })}><Download size={18} /> Export</button>
          </div>
          {isSaved && <button type="button" className="btn ghost sm" style={{ justifySelf: 'start' }} onClick={() => void save(true)} disabled={saving}><Copy size={16} /> Als neuen Plan speichern</button>}
          <EmergencyBox lat={a.points[0].lat} lon={a.points[0].lon} regionId={region?.id} />
        </>
      )}
    </div>
  );
}

const SEVERITY = { danger: 0, warn: 1, ok: 2 } as const;
function CheckItem({ c }: { c: Check }) {
  return (
    <div className={`alert ${c.kind}`}>{c.icon}<div className="alert-body">{c.text}
      {c.action && <div style={{ marginTop: 6 }}><button type="button" className="btn sm" onClick={c.action.onClick}>{c.action.icon}{c.action.label}</button></div>}
    </div></div>
  );
}

/** Problems first (red, then orange); unremarkable points collapse into one line so the list stays short. */
function CheckList({ checks }: { checks: Check[] }) {
  const sorted = [...checks].sort((x, y) => SEVERITY[x.kind] - SEVERITY[y.kind]);
  const shown = sorted.filter((c) => c.kind !== 'ok' || c.pin);
  const rest = sorted.filter((c) => c.kind === 'ok' && !c.pin);
  const collapse = rest.length > 1 && shown.length > 0;
  return (
    <>
      {(collapse ? shown : sorted).map((c, i) => <CheckItem key={i} c={c} />)}
      {collapse && (
        <details className="checks-more">
          <summary><CircleCheck size={16} aria-hidden="true" /> {rest.length} weitere Punkte unkritisch</summary>
          <div style={{ display: 'grid', gap: 6, marginTop: 6 }}>{rest.map((c, i) => <CheckItem key={i} c={c} />)}</div>
        </details>
      )}
    </>
  );
}

/** Rough rating of a tour day at the summit: wind, precipitation, new snow and sunshine. */
function rateDay(d: WeatherDay): { cls: 'ok' | 'warn' | 'danger'; why: string[] } {
  const why: string[] = [];
  if (d.gustMax >= 50) why.push(`Böen bis ${num(d.gustMax)} km/h`);
  if (d.snow >= 5) why.push(`${num(d.snow)} cm Neuschnee`);
  else if (d.precip >= 2) why.push(`${num(d.precip)} mm Niederschlag`);
  if (d.sunshine < 2) why.push('kaum Sonne');
  const bad = d.gustMax >= 70 || d.snow >= 20 || (d.precip >= 10 && (d.precipProb ?? 100) >= 60);
  const meh = d.gustMax >= 50 || d.snow >= 5 || d.precip >= 2 || d.sunshine < 2;
  return { cls: bad ? 'danger' : meh ? 'warn' : 'ok', why };
}

/** Next days at the highest point of the route – tap a day to plan the tour for it. */
function DayPicker({ days, value, onPick }: { days: WeatherDay[]; value: string; onPick: (date: string) => void }) {
  return (
    <div>
      <div className="label" style={{ marginBottom: 6 }}>Tourentag wählen <InfoTip><p>Wettermodell (Open-Meteo) am höchsten Punkt der Route: Wetter, Höchst-/Tiefsttemperatur und Böen oder Neuschnee. Der Balken bewertet nur das Wetter – grün ruhig, orange Wind/Niederschlag/kaum Sonne, rot Sturm oder viel Neuschnee.</p><p>Die Lawinenlage für spätere Tage steht erst am Vorabend fest – vor der Tour den aktuellen Lawinenbericht prüfen.</p></InfoTip></div>
      <div className="day-pick" role="radiogroup" aria-label="Tourentag">
        {days.map((d) => {
          const r = rateDay(d);
          const label = `${weekday(d.date)} ${d.date.slice(8, 10)}.${d.date.slice(5, 7)}.`;
          return (
            <button key={d.date} type="button" role="radio" aria-checked={d.date === value} className={`day-chip ${r.cls}`} onClick={() => onPick(d.date)}
              title={`${label}: ${weatherLabel(d.code)}${r.why.length ? ` – ${r.why.join(', ')}` : ''}`}>
              <span className="dp-day">{weekday(d.date)} {d.date.slice(8, 10)}.</span>
              <WxIcon code={d.code} size={20} />
              <b>{Math.round(d.tmax)}° / {Math.round(d.tmin)}°</b>
              <span className="dp-sub">{d.snow >= 0.5 ? `❄ ${Math.round(d.snow)} cm` : d.gustMax >= 40 ? `${Math.round(d.gustMax)} km/h` : `${Math.round(d.sunshine)} h ☀`}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
