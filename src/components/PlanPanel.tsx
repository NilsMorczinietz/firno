import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Footprints, CloudRain, PenLine, Upload, Undo2, ArrowUpDown, Repeat, Trash2, Save, Download, X, Copy, Check as CheckIcon, FilePlus2, Sunrise, Sunset, Moon, ShieldAlert, TriangleAlert, CircleCheck, Wind, CloudSnow, Snowflake, Route } from 'lucide-react';
import { useApp, toast } from '../store/app';
import { useModel, useIsMobile } from '../hooks';
import { analyze } from '../lib/analysis';
import { predict, timeAtDistance, CONDITIONS, ACTIVITIES, type Condition, type Activity } from '../lib/model';
import { pointAtDistance } from '../lib/geo';
import { sunTimes } from '../lib/sun';
import { slopeAlong, type SlopeStats } from '../lib/dem';
import { dur, clock, km, meters, temp, num, dateLong, weekday } from '../lib/format';
import { planPoints, undo, canUndo, reverseRoute, closeLoop, setRouting, importRoute, clearPlan, confirmReplacePlan, rerouteAvoiding, clearAvoid } from '../services/planner';
import type { AvoidSpot } from '../services/places';
import { regionAt, bulletinFor, DANGER, type RegionBulletin } from '../services/avalanche';
import { riskParams, riskSpans, runoutSpans, judge, ASPECTS, ASPECT_DE, aspectIndex, type RunoutInfo } from '../lib/risk';
import { forecastAt, alertsAt, windDirName, freezingAt, weatherLabel, type Forecast, type WeatherDay, type Alert as WxAlert, type AlertSource } from '../services/weather';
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

type Check = { kind: 'ok' | 'warn' | 'danger'; text: string; icon: ReactNode; action?: { label: string; icon?: ReactNode; onClick: () => void } };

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
  // The highest level of all warning regions the route touches is what counts
  const routeBulletins = [...new Map(routeRegions.map((r) => bulletinFor(report, r.id)).filter((b): b is RegionBulletin => !!b).map((b) => [b.regionId, b])).values()];
  const startBulletin = region ? bulletinFor(report, region.id) : null;
  const bulletin = routeBulletins.length ? routeBulletins.reduce((m, b) => (b.maxLevel > m.maxLevel ? b : m)) : startBulletin;
  const day = fc?.days.find((d) => d.date === p.date) ?? null;
  const params = useMemo(() => (bulletin && bulletin.maxLevel > 0 ? riskParams(bulletin) : null), [bulletin]);
  const spans = useMemo(() => (params && slopes ? riskSpans(slopes.samples, params) : []), [params, slopes]);
  // Runout zones: does the route lie below a slope that is critical today? (computed in the worker, ~1 s)
  const [runHits, setRunHits] = useState<(RunoutInfo | null)[] | null>(null);
  useEffect(() => {
    setRunHits(null);
    if (!params || !slopes) return;
    let alive = true;
    const timeout = new Promise<null>((r) => setTimeout(() => r(null), 25000));
    Promise.race([runoutAt(slopes.samples), timeout]).then((h) => alive && setRunHits(h ?? slopes.samples.map(() => null))).catch(() => alive && setRunHits(slopes.samples.map(() => null)));
    return () => { alive = false; };
  }, [params, slopes]);
  const runSpans = useMemo(() => {
    if (!params || !slopes || !runHits) return [];
    const smp = slopes.samples;
    // Don't report spots twice that are already too steep themselves
    return runoutSpans(smp, runHits, (i) => smp[i].ele != null && judge(params, smp[i].slope, smp[i].ele!, smp[i].aspect).cls > 0);
  }, [params, slopes, runHits]);
  useEffect(() => { setRouteRisk(spans, runSpans); return () => setRouteRisk([], []); }, [spans, runSpans]);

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
  if (bulletin) {
    const lvl = bulletin.maxLevel;
    const validTo = Date.parse(bulletin.validTo), validFrom = Date.parse(bulletin.validFrom);
    const until = Number.isFinite(validTo) ? ` · gültig bis ${dateLong(bulletin.validTo)} ${clock(validTo)} Uhr` : report?.date ? ` · Bericht ${dateLong(report.date)}` : '';
    checks.push({ kind: lvl >= 3 ? 'danger' : lvl === 2 ? 'warn' : 'ok', icon: <ShieldAlert size={16} />, text: `Lawinengefahr ${lvl} (${DANGER[lvl].label}) in ${bulletin.regionName}${until}.` });
    // Tour day outside the validity period: the bulletin does not apply to this day
    const dayStart = new Date(start); dayStart.setHours(8, 0, 0, 0);
    if (Number.isFinite(validTo) && dayStart.getTime() > validTo) checks.push({ kind: 'warn', icon: <ShieldAlert size={16} />, text: `Der Lawinenbericht gilt nur bis ${dateLong(bulletin.validTo)}. Für den Tourtag erscheint der Bericht am Vorabend gegen 17 Uhr – dann erneut prüfen.` });
    else if (Number.isFinite(validFrom) && dayStart.getTime() < validFrom - 2 * 3600_000) checks.push({ kind: 'warn', icon: <ShieldAlert size={16} />, text: 'Der angezeigte Lawinenbericht gilt erst ab dem Folgetag – für den Tourtag den Bericht des Tages im Archiv des Warndienstes prüfen.' });
    const levels = new Set(routeBulletins.map((b) => b.maxLevel));
    if (routeBulletins.length > 1 && levels.size > 1) checks.push({ kind: 'warn', icon: <ShieldAlert size={16} />, text: `Die Route quert Warnregionen mit unterschiedlicher Gefahr: ${routeBulletins.map((b) => `${b.regionName} (Stufe ${b.maxLevel})`).join(', ')}. Der Lawinen-Check rechnet mit der höchsten Stufe.` });
  } else if (region && report) checks.push({ kind: 'warn', icon: <ShieldAlert size={16} />, text: `Für ${region.name} liegt gerade kein Lawinenbericht vor.` });
  if (spans.length || (bulletin && slopes && bulletin.maxLevel > 0)) {
    const bad = spans.filter((x) => x.cls === 2), edge = spans.filter((x) => x.cls === 1);
    const where = (list: typeof spans) => list.slice(0, 3).map((x) => `km ${num(x.from / 1000, 1)} (${Math.round(x.maxSlope)}° ${ASPECT_DE[ASPECTS[aspectIndex(x.aspect)]]}, ${meters(x.ele)}${x.core ? ', Kernzone' : ''})`).join(', ') + (list.length > 3 ? ` und ${list.length - 3} weitere` : '');
    if (bad.length) checks.push({ kind: 'danger', icon: <TriangleAlert size={16} />, text: `Lawinen-Check: ${bad.length === 1 ? 'Eine Stelle ist' : `${bad.length} Stellen sind`} steiler als die Reduktionsmethode bei der heutigen Lage erlaubt – ${where(bad)}. Rot auf der Karte markiert.`, action: avoidAction(bad) });
    else if (edge.length) checks.push({ kind: 'warn', icon: <TriangleAlert size={16} />, text: `Lawinen-Check: Route im Grenzbereich – ${where(edge)}. Steilstufen vor Ort genau prüfen.` });
    else checks.push({ kind: 'ok', icon: <CircleCheck size={16} />, text: runSpans.length || !runHits ? 'Lawinen-Check: Die Route selbst bleibt unter der Grenzneigung der Reduktionsmethode.' : 'Lawinen-Check: Die Route bleibt unter der Grenzneigung und führt nicht durch Auslaufbereiche heute kritischer Hänge (ohne Wald gerechnet).' });
  }
  if (runSpans.length) {
    const bad = runSpans.filter((x) => x.cls === 2), edge = runSpans.filter((x) => x.cls === 1);
    const desc = (x: (typeof runSpans)[number]) => `km ${num(x.from / 1000, 1)}${x.to - x.from >= 100 ? `–${num(x.to / 1000, 1)}` : ''} unter einem ${x.worst.slope}° steilen ${ASPECT_DE[ASPECTS[aspectIndex(x.worst.aspect)]]}-Hang (${meters(x.worst.ele)}, ${meters(x.worst.dist)} entfernt)`;
    const list = (l: typeof runSpans) => l.slice(0, 2).map(desc).join('; ') + (l.length > 2 ? ` und ${l.length - 2} weitere` : '');
    if (bad.length) checks.push({ kind: 'danger', action: avoidAction(bad), icon: <TriangleAlert size={16} />, text: `Auslaufbereich: ${list(bad)}. Lawinen aus diesem Hang können den Weg erreichen – bei der heutigen Lage meiden oder zügig einzeln queren. Rot gestrichelt auf der Karte.` });
    if (edge.length) checks.push({ kind: 'warn', icon: <TriangleAlert size={16} />, text: `Auslaufbereich großer Lawinen: ${list(edge)}. Abstand halten, nicht im Auslauf rasten.` });
  } else if (params && slopes && !runHits) checks.push({ kind: 'ok', icon: <Spinner size={16} />, text: 'Auslaufbereiche steiler Hänge oberhalb der Route werden geprüft …' });
  if (slopes) {
    if (slopes.over30 > 0.005) checks.push({ kind: slopes.over35 > 0.01 ? 'danger' : 'warn', icon: <TriangleAlert size={16} />, text: `${Math.round(slopes.over30 * 100)} % der Route in Gelände ≥ 30°${slopes.over35 > 0.005 ? `, davon ${Math.round(slopes.over35 * 100)} % ≥ 35°` : ''} (max. ${Math.round(slopes.max)}°). Hänge darüber beachten!` });
    else checks.push({ kind: 'ok', icon: <CircleCheck size={16} />, text: `Route führt kaum durch Gelände über 30° (max. ${Math.round(slopes.max)}°). Auf Hänge oberhalb achten.` });
  }
  // Wind-drifted snow: lee slopes ≥ 30° along the route, based on the model wind of the last 72 hours
  const drift = fc?.past72;
  if (drift && drift.level > 0 && drift.windFrom != null) {
    const leeIdx = new Set(drift.lee.map((a) => ASPECTS.indexOf(a as (typeof ASPECTS)[number])));
    const leeSpans: { from: number; to: number }[] = [];
    for (const q of slopes?.samples ?? []) {
      if (q.slope < 30 || !leeIdx.has(aspectIndex(q.aspect))) continue;
      const last = leeSpans[leeSpans.length - 1];
      if (last && q.d - last.to <= 60) last.to = q.d; else leeSpans.push({ from: q.d, to: q.d });
    }
    const lee = drift.lee.map((a) => ASPECT_DE[a] ?? a).join(', ');
    const where = leeSpans.slice(0, 3).map((x) => `km ${num(x.from / 1000, 1)}`).join(', ') + (leeSpans.length > 3 ? ' …' : '');
    checks.push({ kind: drift.level === 2 && leeSpans.length ? 'danger' : 'warn', icon: <Wind size={16} />, text: `Triebschnee ${drift.level === 2 ? 'wahrscheinlich' : 'möglich'}: In den letzten 72 h ${drift.snow >= 2 ? `${num(drift.snow)} cm Neuschnee bei ` : ''}Wind bis ${num(drift.maxWind)} km/h aus ${windDirName(drift.windFrom)} – frische Ablagerungen in Hängen nach ${lee}.${leeSpans.length ? ` Die Route quert solche Hänge über 30° bei ${where}.` : slopes ? ' Die Route selbst quert keine Hänge über 30° in diesen Richtungen.' : ''}` });
  }
  if (drift && drift.rainHours >= 3 && (fc?.now.snowDepth ?? 0) >= 0.1) checks.push({ kind: 'warn', icon: <CloudRain size={16} />, text: `Regen auf die Schneedecke in den letzten 72 h (${drift.rainHours} h). Nassschnee- und Gleitschneelawinen möglich; nach dem Gefrieren harte, eisige Oberfläche.` });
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
  if (alerts?.length) checks.push({ kind: alerts[0].level >= 3 ? 'danger' : 'warn', icon: <TriangleAlert size={16} />, text: `${alertSrc?.short ?? 'Warnung'}: ${alerts[0].headline}` });
  else if (alertSrc && !alertSrc.supported) checks.push({ kind: 'warn', icon: <TriangleAlert size={16} />, text: `Wetterwarnungen für diese Region bitte direkt bei ${alertSrc.name} prüfen – firno kann sie hier nicht abrufen.` });
  if (day) {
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
          <p><b>Zeichnen:</b> Auf „Zeichnen“ tippen und Punkte auf die Karte setzen – firno folgt automatisch Wanderwegen. Punkte lassen sich ziehen, Doppelklick entfernt sie.</p>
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
      {idle && <p className="small muted" style={{ margin: '-4px 0 0' }}>Punkte auf die Karte tippen oder eine GPX-Datei laden – firno schätzt Gehzeit und Ankunft und prüft Lawinenlage, steile Hänge und Wetter.</p>}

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
            {checks.map((c, i) => (
              <div key={i} className={`alert ${c.kind}`}>{c.icon}<div className="alert-body">{c.text}
                {c.action && <div style={{ marginTop: 6 }}><button type="button" className="btn sm" onClick={c.action.onClick}>{c.action.icon}{c.action.label}</button></div>}
              </div></div>
            ))}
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
                {fc && <><dt>Letzte 72 h</dt><dd>{num(fc.newSnow72)} cm Neuschnee, Wind bis {num(fc.past72.maxWind)} km/h{fc.past72.windFrom != null ? ` aus ${windDirName(fc.past72.windFrom)}` : ''}</dd></>}
              </dl>
            </div>
          )}
          {bulletin && (
            <button type="button" className="card" style={{ display: 'flex', gap: 10, alignItems: 'center', textAlign: 'left', cursor: 'pointer', width: '100%' }} onClick={() => s.openDialog({ type: 'avalanche', regionId: bulletin.regionId })}>
              <DangerBadge level={bulletin.maxLevel} />
              <span style={{ flex: 1 }}><b>Lawinenbericht {bulletin.regionName}</b><br /><span className="small muted">Antippen für Gefahrenstellen und Lawinenprobleme</span></span>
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
