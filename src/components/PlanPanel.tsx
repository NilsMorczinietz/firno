import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { PenLine, Upload, Undo2, ArrowUpDown, Repeat, Trash2, Save, Download, X, Copy, Check as CheckIcon, FilePlus2, Snowflake, Route } from 'lucide-react';
import { useApp, toast } from '../store/app';
import { useShallow } from 'zustand/react/shallow';
import { useModel, useIsMobile } from '../hooks';
import { analyze } from '../lib/analysis';
import { timeAtDistance, CONDITIONS, ACTIVITIES, type Condition, type Activity } from '../lib/model';
import { predictPlan, restMarkers } from '../lib/pauses';
import { MARKER_TYPES } from '../services/db';
import { pointAtDistance } from '../lib/geo';
import { dur, clock, km, meters, num, weekday } from '../lib/format';
import { planPoints, undo, canUndo, reverseRoute, closeLoop, setRouting, importRoute, clearPlan, confirmReplacePlan, rerouteAvoiding, clearAvoid } from '../services/planner';
import type { AvoidSpot } from '../services/places';
import { freezingAt, weatherLabel, type WeatherDay } from '../services/weather';
import { parseGpx } from '../lib/gpx';
import { buildMeta } from '../services/importer';
import { createTrack, replaceGeometry, ownerOf, type TrackDoc } from '../services/db';
import { setTimeTicks, flyToBounds, placeNameNear } from '../map/controller';
import { autoTourName } from '../lib/tourName';
import { bboxOf } from '../lib/geo';
import { friendlyError } from '../lib/net';
import { InfoTip, Seg, Alert, Spinner, ActionBar, WxIcon } from './ui';
import { ElevationProfile } from './ElevationProfile';
import { WaySummary, wayLabelAt } from './WaySummary';
import { EmergencyBox, TrackDetail } from './TrackDetail';
import { TourList } from './ToursPanel';
import { useSafetyCheck, SafetyDetails, type Check, type Span } from './SafetyCheck';
import { PauseEditor } from './PauseEditor';

const BUFFERS = [{ id: '1', label: 'Normal' }, { id: '1.1', label: '+10 %' }, { id: '1.2', label: '+20 %' }, { id: '1.35', label: '+35 %' }];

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
  const s = useApp(useShallow((st) => ({ hoverD: st.hoverD, openDialog: st.openDialog, plan: st.plan, wayFocus: st.wayFocus, select: st.select, selectedId: st.selectedId, setHoverD: st.setHoverD, setPlan: st.setPlan, tracks: st.tracks, tracksLoaded: st.tracksLoaded, user: st.user })));
  const p = s.plan;
  const model = useModel(p.activity);
  const mobile = useIsMobile();
  const fileRef = useRef<HTMLInputElement>(null);
  const pts = useMemo(() => planPoints(), [p.legs, p.imported]); // eslint-disable-line react-hooks/exhaustive-deps
  const a = useMemo(() => (pts.length > 1 ? analyze(pts) : null), [pts]);
  const savedTrack = p.savedId ? s.tracks.find((t) => t.id === p.savedId) ?? null : null;
  const markers = savedTrack?.markers;
  const pred = useMemo(() => (a && a.segments.length ? predictPlan(model, a, p.condition, p, markers) : null), [a, model, p.condition, p.buffer, p.pauseRatio, p.rests, markers]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Form change = unsaved change */
  const edit = (patch: Partial<typeof p>) => s.setPlan({ ...patch, dirty: true });

  // Name the tour after its summit/hut until the user types a name (map tiles may still be loading: try again shortly after)
  useEffect(() => {
    if (!p.nameAuto || p.busy || !a) return;
    const run = () => { const cur = useApp.getState().plan; if (!cur.nameAuto) return; const name = autoTourName(a.points, placeNameNear) ?? 'Neue Tour'; if (name !== cur.name) s.setPlan({ name }); };
    run();
    const ts = [2000, 6000].map((ms) => setTimeout(run, ms));
    return () => ts.forEach(clearTimeout);
  }, [a, p.nameAuto, p.busy]); // eslint-disable-line react-hooks/exhaustive-deps
  const savedGone = !!p.savedId && s.tracksLoaded && !savedTrack;
  // „Umgehen“ only for drawn routes with a router (not for GPX import or straight line)
  const canReroute = !p.imported && p.waypoints.length > 1 && p.routing !== 'straight' && !p.busy;
  const avoid = (list: Span[]): Check['action'] => (canReroute ? {
    label: p.routing === 'winter' ? 'Umgehung suchen' : 'Mit Winter-Wegführung umgehen', icon: <Route size={14} />,
    onClick: () => {
      const spots = list.map(spotOf).filter((x): x is AvoidSpot => !!x);
      if (p.routing !== 'winter') useApp.getState().setPlan({ routing: 'winter' });
      void rerouteAvoiding(spots).then(() => toast({ kind: 'info', text: 'Route neu berechnet. Bitte prüfen.' }));
    },
  } : undefined);
  const winterHint = p.routing === 'hiking-mountain' && !p.imported && p.waypoints.length > 1 ? { label: 'Winter-Wegführung nutzen', icon: <Snowflake size={14} />, onClick: () => setRouting('winter') } : undefined;
  const sc = useSafetyCheck({ a, pred, date: p.date, startTime: p.startTime, condition: p.condition, setStart: (startTime) => edit({ startTime }), setCondition: (condition) => edit({ condition }), avoid, winterHint, track: savedTrack });
  const { start, sun, arrival, arrivalLate, top, slopes, fc, region } = sc;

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

  const [saving, setSaving] = useState(false);

  const save = async (asCopy = false) => {
    const uid = s.user?.uid;
    if (!uid) { s.openDialog({ type: 'auth', reason: 'Melde dich an, um Pläne zu speichern.' }); return; }
    if (pts.length < 2 || saving) return;
    setSaving(true);
    try {
      const update = !!p.savedId && !savedGone && !asCopy;
      const name = asCopy && savedTrack && p.name.trim() === savedTrack.name ? `${p.name.trim()} (Kopie)` : p.name;
      const { meta, reduced } = buildMeta(name, pts, { kind: 'plan', date: p.date, condition: p.condition, activity: p.activity, source: p.imported ? 'GPX' : 'Planer', markers: savedTrack?.markers });
      const plan = { startTime: p.startTime, buffer: p.buffer, ...(p.pauseRatio != null ? { pauseRatio: p.pauseRatio } : {}), ...(p.rests.length ? { rests: p.rests } : {}), predicted: pred ? { total: pred.total, low: pred.low, high: pred.high, moving: pred.moving } : null, profile: p.routing, waypoints: p.waypoints, ...(p.avoid.length ? { avoid: p.avoid } : {}), ...(p.free.some(Boolean) ? { free: p.free } : {}) };
      if (update) {
        // Only replace route and planning data – notes, sharing and co-editors are kept.
        const patch: Partial<TrackDoc> = {
          name: meta.name, date: meta.date, condition: meta.condition, activity: meta.activity, stats: meta.stats, bins: meta.bins,
          preview: meta.preview, bbox: meta.bbox, start: meta.start, pointCount: meta.pointCount, markers: meta.markers, plan,
        };
        await replaceGeometry(ownerOf(savedTrack ?? undefined, uid), p.savedId!, patch, reduced); // owner from the live list, not from when editing began
        s.setPlan({ dirty: false, name: meta.name, nameAuto: false });
        toast({ kind: 'success', text: `„${meta.name}“ aktualisiert.` });
      } else {
        const id = await createTrack(uid, { ...meta, notes: asCopy ? savedTrack?.notes ?? '' : '', plan }, reduced);
        s.setPlan({ savedId: id, savedOwner: null, dirty: false, name: meta.name, nameAuto: false });
        toast({ kind: 'success', text: asCopy ? `Kopie gespeichert. Du bearbeitest jetzt die Kopie.` : 'Plan gespeichert.' });
      }
    } catch (e) { toast({ kind: 'error', text: friendlyError(e, 'Plan konnte nicht gespeichert werden.') }); }
    setSaving(false);
  };

  /** Close or discard the planning session – a saved plan is kept. */
  const close = () => {
    // A saved plan stays open in the read-only view; an unsaved one is gone
    const id = p.savedId && !savedGone ? p.savedId : null;
    const end = () => { clearPlan(); if (id) s.select(id); };
    if (!p.dirty) { end(); return; }
    s.openDialog(id
      ? { type: 'confirm', title: 'Bearbeitung beenden?', text: `Die Änderungen an „${p.name}“ sind noch nicht gespeichert und gehen verloren. Der gespeicherte Plan bleibt, wie er war.`, confirmLabel: 'Ohne Speichern beenden', danger: true, onConfirm: end }
      : { type: 'confirm', title: 'Planung verwerfen?', text: 'Die Route ist noch nicht gespeichert und wird entfernt.', confirmLabel: 'Verwerfen', danger: true, onConfirm: end });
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
          <p><b>Zeichnen:</b> Auf „Zeichnen“ tippen und Punkte auf die Karte setzen. firno folgt automatisch Wanderwegen. Punkte lassen sich ziehen, Doppelklick entfernt sie. Ein Klick auf die Route setzt dort einen neuen Ankerpunkt, den du verschieben kannst.</p>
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
          <div className="label" style={{ marginBottom: 6 }}>Wegführung <InfoTip><p><b>Wege</b> nutzt Wanderwege und Bergpfade (BRouter, OpenStreetMap). <b>Winter</b> bevorzugt Skitouren- und Winterwanderwege, Forststraßen und geräumte Wege, meidet Pisten, Loipen und schwierige Sommersteige. <b>Kurz</b> wählt den kürzesten Weg auf allen Wegen. <b>Gerade</b> zieht eine gerade Linie für weglose Skitouren und Schneeschuhrouten.</p><p>Zeigt der Lawinen-Check kritische Stellen, kann firno eine Umgehung suchen. Auf Wegen ist das nicht immer möglich.</p></InfoTip></div>
          <Seg label="Wegführung" value={p.routing} onChange={setRouting} options={[{ id: 'hiking-mountain', label: 'Wege' }, { id: 'winter', label: 'Winter' }, { id: 'shortest', label: 'Kurz' }, { id: 'straight', label: 'Gerade' }]} />
          {p.routing !== 'straight' && (p.drawing || p.free.some(Boolean)) && (
            <label className="switch-row" style={{ marginTop: 8 }}>
              <input type="checkbox" className="switch" checked={p.snap} onChange={(e) => s.setPlan({ snap: e.target.checked })} />
              <span>Am Weg einrasten{p.free.some(Boolean) && <span className="muted"> · {p.free.filter(Boolean).length === 1 ? 'ein Abschnitt' : `${p.free.filter(Boolean).length} Abschnitte`} gerade</span>}</span>
              <InfoTip><p>Eingeschaltet folgt jeder neue Abschnitt Wegen (gewählte Wegführung). Ausgeschaltet wird er als gerade Linie gezeichnet, für Abschnitte ohne Weg, z. B. über freie Hänge oder Almflächen.</p><p>Einzelne Abschnitte: beim Zeichnen mit gedrückter Umschalttaste klicken, oder später den Abschnitt auf der Karte antippen und umstellen.</p></InfoTip>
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
              <select className="input" value={p.condition} onChange={(e) => { const condition = e.target.value as Condition; edit(p.waypoints.length < 2 && !p.imported ? { condition, routing: condition === 'schneefrei' ? 'hiking-mountain' : 'winter' } : { condition }); }}>{CONDITIONS.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select>
            </label>
            <label className="field"><span>Aktivität</span>
              <select className="input" value={p.activity} onChange={(e) => edit({ activity: e.target.value as Activity })}>{ACTIVITIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select>
            </label>
          </div>
          {fc && fc.days.length > 1 && <DayPicker days={fc.days.slice(0, 6)} value={p.date} onPick={(date) => edit({ date })} />}
          <div>
            <div className="label" style={{ marginBottom: 6 }}>Zuschlag <InfoTip><p>Auf die Gehzeit, für langsamere Begleitung, schweren Rucksack oder schlechte Spur. Pausen stellst du darunter ein.</p></InfoTip></div>
            <Seg label="Zuschlag" value={String(p.buffer)} onChange={(v) => edit({ buffer: Number(v) })} options={BUFFERS} />
          </div>
          <PauseEditor a={a} model={model} pred={pred} pauseRatio={p.pauseRatio} rests={p.rests} markers={markers ?? []} onChange={edit} />

          <div className="card" style={{ display: 'grid', gap: 4 }}>
            <dl className="dl">
              <dt>Start</dt><dd>{clock(start)} Uhr</dd>
              {top && top.ele != null && <><dt>Höchster Punkt</dt><dd>{meters(top.ele)} · ca. {clock(start + timeAtDistance(pred, top.d) * 1000)}</dd></>}
              {pred.rests.map((r) => <Fragment key={r.id ?? r.d}><dt>Rast{r.label ? ` · ${r.label}` : ''}</dt><dd>{clock(start + r.arrive * 1000)}–{clock(start + (r.arrive + r.sec) * 1000)}</dd></Fragment>)}
              <dt>Ankunft</dt><dd>{clock(arrival)} <span className="muted">(bis {clock(arrivalLate)})</span></dd>
              {sun && <><dt>Sonne</dt><dd>{clock(sun.sunrise)}–{clock(sun.sunset)}</dd><dt>Dunkel ab</dt><dd>{clock(sun.dusk)}</dd></>}
              <dt>Gehzeit / DAV</dt><dd>{dur(pred.moving)} / {dur(pred.din)}</dd>
            </dl>
            <p className="small muted" style={{ margin: '4px 0 0' }}>{model.nTracks ? `Persönliche Prognose aus ${model.nTracks} Touren${model.activityFallback ? ' (alle Aktivitäten, da < 3 Touren dieser Art)' : ''}.` : 'Noch keine eigenen Touren. Prognose nach DAV-Formel. Lade Touren hoch, um sie zu personalisieren.'}</p>
          </div>

          {mobile && (
            <div className="card panel-profile" style={{ padding: 6 }}>
              <ElevationProfile points={a.points} cum={a.cum} ele={a.ele} hoverD={s.hoverD} onHover={s.setHoverD} ticks={ticks} markers={restMarkers(pred.rests, MARKER_TYPES.pause.color)} slopes={slopes?.samples} timeAt={(d) => start + timeAtDistance(pred, d) * 1000} freezing={fc ? (d) => freezingAt(fc, start + timeAtDistance(pred, d) * 1000) : undefined} color="var(--plan)" highlight={s.wayFocus} wayAt={(d) => wayLabelAt(a.points, a.cum, d)} />
            </div>
          )}

          {!p.busy && <WaySummary key={p.savedId ?? 'new'} points={a.points} cum={a.cum} snowFree={p.condition === 'schneefrei'} />}

          <div className="sec-title">Sicherheits-Check <InfoTip><p>Automatische Hinweise aus Prognose, Sonnenzeiten, Lawinenbericht, Hangneigung und Wetter. Ersetzt nicht die eigene Beurteilung vor Ort!</p></InfoTip></div>
          <SafetyDetails sc={sc} date={p.date} />

          <label className="field"><span>Name</span><input className="input" value={p.name} maxLength={120} onChange={(e) => edit({ name: e.target.value, nameAuto: false })} /></label>
          <div className="toolbar save-bar">
            <button type="button" className="btn plan" onClick={() => void save()} disabled={saving || (isSaved && !p.dirty)} aria-busy={saving}>
              {saving ? <Spinner size={18} label="Wird gespeichert" /> : isSaved && !p.dirty ? <CheckIcon size={18} /> : <Save size={18} />}{' '}
              {saving ? 'Wird gespeichert …' : !isSaved ? 'Plan speichern' : p.dirty ? 'Änderungen speichern' : 'Gespeichert'}
            </button>
            <button type="button" className="btn icon" data-intent="export" aria-label="Export" title="Export (GPX, KML, PDF …)" onClick={() => s.openDialog({ type: 'export', source: 'plan' })}><Download size={18} /></button>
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
      <div className="label" style={{ marginBottom: 6 }}>Tourentag wählen <InfoTip><p>Wettermodell (Open-Meteo) am höchsten Punkt der Route: Wetter, Höchst-/Tiefsttemperatur und Böen oder Neuschnee. Der Balken bewertet nur das Wetter: grün ruhig, orange Wind/Niederschlag/kaum Sonne, rot Sturm oder viel Neuschnee.</p><p>Die Lawinenlage für spätere Tage steht erst am Vorabend fest. Vor der Tour den aktuellen Lawinenbericht prüfen.</p></InfoTip></div>
      <div className="day-pick" role="radiogroup" aria-label="Tourentag">
        {days.map((d) => {
          const r = rateDay(d);
          const label = `${weekday(d.date)} ${d.date.slice(8, 10)}.${d.date.slice(5, 7)}.`;
          return (
            <button key={d.date} type="button" role="radio" aria-checked={d.date === value} className={`day-chip ${r.cls}`} onClick={() => onPick(d.date)}
              title={`${label}: ${weatherLabel(d.code)}${r.why.length ? `: ${r.why.join(', ')}` : ''}`}>
              <span className="dp-day">{weekday(d.date)} {d.date.slice(8, 10)}.</span>
              <WxIcon code={d.code} size={20} />
              <b>{Math.round(d.tmax)}°<span className="dp-min"><span className="dp-sep"> / </span>{Math.round(d.tmin)}°</span></b>
              <span className="dp-sub">{d.snow >= 0.5 ? `❄ ${Math.round(d.snow)} cm` : d.gustMax >= 40 ? `${Math.round(d.gustMax)} km/h` : `${Math.round(d.sunshine)} h ☀`}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
