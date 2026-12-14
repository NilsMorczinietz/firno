import { useEffect, useMemo, useState } from 'react';
import { SLOPE_CSS } from '../lib/slope';
import { ArrowLeft, Download, Share2, MapPin, Trash2, Pencil, Route, Check, X, Phone, CloudSnow, ShieldAlert, Users, LogOut, CloudDownload, Sparkles, Link2, ChevronDown } from 'lucide-react';
import { useApp, toast } from '../store/app';
import { useShallow } from 'zustand/react/shallow';
import { restMarkers } from '../lib/pauses';
import { useModel, useSelectedAnalysis, useIsMobile, useCountry, useViewTiming, type ViewTiming } from '../hooks';
import { setTimeTicks } from '../map/controller';
import { haversine, pointAtDistance } from '../lib/geo';
import { km, meters, dur, dateLong, clock, temp, num } from '../lib/format';
import { CONDITIONS, ACTIVITIES, predict, type Condition, type Activity } from '../lib/model';
import { deleteTrack, updateTrack, removeEditor, isSharedIn, MARKER_TYPES, type TrackDoc } from '../services/db';
import { nearestEmergency, EMERGENCY, EMERGENCY_KINDS, countryOfRegion } from '../services/places';
import { historicDay } from '../services/weather';
import { bboxAround } from '../services/offline';
import { DangerBadge, InfoTip, Alert, WxIcon, Spinner, KebabMenu, MenuButton, Section } from './ui';
import { ElevationProfile } from './ElevationProfile';
import { WaySummary, wayLabelAt } from './WaySummary';
import { importRoute, editSavedPlan, confirmReplacePlan } from '../services/planner';
import { friendlyError } from '../lib/net';
import { DANGER, PROBLEMS } from '../services/avalanche';
import { weatherLabel } from '../services/weather';
import { routeHeading } from '../lib/lookAt';
import { PlanDayCard, PlanFacts } from './PlanDay';
import { localDateString } from '../lib/sun';

export function StatsGrid({ t }: { t: Pick<TrackDoc, 'stats'> }) {
  const s = t.stats;
  return (
    <div className="stats">
      <div className="stat"><b>{km(s.distance)}</b><span>Strecke</span></div>
      <div className="stat"><b>↑ {meters(s.ascent)}</b><span>Aufstieg</span></div>
      <div className="stat"><b>↓ {meters(s.descent)}</b><span>Abstieg</span></div>
      {s.movingTime != null ? (
        <>
          <div className="stat"><b>{dur(s.movingTime)}</b><span>Gehzeit</span></div>
          <div className="stat"><b>{dur(s.pauseTime)}</b><span>Pausen</span></div>
          <div className="stat"><b>{dur(s.totalTime)}</b><span>Gesamt</span></div>
          <div className="stat"><b>{num(s.avgSpeed, 1)} km/h</b><span>Ø in Bewegung</span></div>
          <div className="stat"><b>{s.upRate ? `${num(s.upRate)} Hm/h` : '–'}</b><span>im Aufstieg</span></div>
        </>
      ) : (
        <>
          <div className="stat"><b>{dur(s.dinTime)}</b><span>DAV-Gehzeit</span></div>
          <div className="stat"><b>–</b><span>Gehzeit</span></div>
        </>
      )}
      <div className="stat"><b>{meters(s.maxEle)}</b><span>höchster Punkt</span></div>
    </div>
  );
}

/** Four key values – the rest is in the expandable „Alle Kennzahlen“. */
/** Legend for the gradient colouring of the tour on the map. */
export function SlopeLegend() {
  return (
    <div className="slope-legend" aria-label="Farben der Tour auf der Karte nach Steigung">
      <span className="slope-legend-title">Steigung</span>
      <div className="slope-legend-scale">
        <i style={{ background: SLOPE_CSS }} />
        <span>flach</span><span>10 %</span><span>20 %</span><span>30 %</span><span>40 %+</span>
      </div>
    </div>
  );
}

export function KeyStats({ t }: { t: Pick<TrackDoc, 'stats'> }) {
  const s = t.stats;
  return (
    <div className="stats key">
      <div className="stat"><b>{km(s.distance)}</b><span>Strecke</span></div>
      <div className="stat"><b>{meters(s.ascent)}</b><span>Aufstieg</span></div>
      <div className="stat"><b>{dur(s.movingTime ?? s.dinTime)}</b><span>{s.movingTime != null ? 'Gehzeit' : 'DAV-Zeit'}</span></div>
      <div className="stat"><b>{meters(s.maxEle)}</b><span>Max. Höhe</span></div>
    </div>
  );
}

function StatsList({ t }: { t: Pick<TrackDoc, 'stats'> }) {
  const s = t.stats;
  return (
    <dl className="dl">
      <dt>Abstieg</dt><dd>{meters(s.descent)}</dd>
      {s.movingTime != null && <><dt>Pausen</dt><dd>{dur(s.pauseTime)}</dd>
        {s.restTime != null && s.restTime > 0 && <><dt>davon Rasten (ab 10 min)</dt><dd>{dur(s.restTime)}</dd></>}<dt>Gesamtzeit</dt><dd>{dur(s.totalTime)}</dd>
        <dt>Ø in Bewegung</dt><dd>{num(s.avgSpeed, 1)} km/h</dd><dt>Im Aufstieg</dt><dd>{s.upRate ? `${num(s.upRate)} Hm/h` : '–'}</dd></>}
      <dt>DAV-Gehzeit</dt><dd>{dur(s.dinTime)}</dd>
    </dl>
  );
}

/** Short form for section headers: country and main number at the start of the route. */
export function EmergencyHint({ lat, lon, regionId }: { lat: number; lon: number; regionId?: string | null }) {
  const guessed = useCountry(lat, lon);
  const em = EMERGENCY[countryOfRegion(regionId) ?? guessed];
  const primary = em.numbers.find((n) => n.primary)!;
  return <span className="cat-sub">{em.country} · {primary.number}</span>;
}

export function EmergencyBox({ lat, lon, regionId, bare }: { lat: number; lon: number; regionId?: string | null; bare?: boolean }) {
  const [near, setNear] = useState<Awaited<ReturnType<typeof nearestEmergency>> | null>(null);
  const openDialog = useApp((s) => s.openDialog);
  useEffect(() => { nearestEmergency(lat, lon, ['bergwacht', 'klinik'], 3).then(setNear).catch(() => setNear([])); }, [lat, lon]);
  const guessed = useCountry(lat, lon);
  const country = countryOfRegion(regionId) ?? guessed;
  const em = EMERGENCY[country];
  const primary = em.numbers.find((n) => n.primary)!;
  return (
    <div className={bare ? undefined : 'card'} style={{ display: 'grid', gap: 10 }}>
      <div className="pane-head">{!bare && <Phone size={18} />}<b style={{ flex: 1 }}>{bare ? em.country : `Notfall · ${em.country}`}</b><InfoTip><p>Notrufnummern für das Land am Startpunkt. <b>112</b> funktioniert in ganz Europa, auch ohne SIM-Guthaben und in fremden Netzen.</p><p>Nächstgelegene Bergwacht/Kliniken laut OpenStreetMap (Luftlinie).</p></InfoTip></div>
      <a className="sos-num primary" href={`tel:${primary.number.replace(/\s/g, '')}`}><b>{primary.number}</b><span>{primary.label}</span></a>
      <div className="small muted">Weitere: {em.numbers.filter((n) => !n.primary).map((n) => `${n.number} ${n.label}`).join(' · ')}</div>
      {near && near.length > 0 && (
        <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13.5 }}>
          {near.map((n, i) => <li key={i}>{EMERGENCY_KINDS[n.kind].label}: <b>{n.name}</b> <span className="muted nowrap">({km(n.dist)})</span></li>)}
        </ul>
      )}
      <button type="button" className="btn sm" onClick={() => openDialog({ type: 'emergency', lat, lon })}>Notfall-Infos & Standort</button>
    </div>
  );
}

function DayConditionsCard({ t, bare }: { t: TrackDoc; bare?: boolean }) {
  const [local, setLocal] = useState<Awaited<ReturnType<typeof historicDay>> | null>(null);
  const [loading, setLoading] = useState(false);
  const c = t.conditions;
  const w = c?.weather ?? (local ? { ...local, snowDepth: null } : null);
  const load = async () => {
    setLoading(true);
    try { setLocal(await historicDay(t.start.lat, t.start.lon, t.date, t.stats.maxEle)); } catch (e) { toast({ kind: 'error', text: friendlyError(e) }); }
    setLoading(false);
  };
  return (
    <div className={bare ? undefined : 'card'} style={{ display: 'grid', gap: 8 }}>
      <div className="pane-head">{!bare && <><CloudSnow size={18} /><b style={{ flex: 1 }}>Bedingungen am Tourtag</b></>}{bare && <span className="small muted" style={{ flex: 1 }}>Wetter am höchsten Punkt und Lawinenlage</span>}<InfoTip><p>Wetter (Open-Meteo-Archiv, für den höchsten Punkt) und Lawinenwarnstufe am Tourtag. Wird nach dem Speichern automatisch vom firno-Server ergänzt.</p></InfoTip></div>
      {w ? (
        <dl className="dl">
          <dt>Wetter</dt><dd style={{ display: 'flex', gap: 6, justifyContent: 'flex-end', alignItems: 'center' }}>{w.code != null && <WxIcon code={w.code} size={16} />}{w.code != null ? weatherLabel(w.code) : '–'}</dd>
          <dt>Temperatur</dt><dd>{temp(w.tmin)} / {temp(w.tmax)}</dd>
          <dt>Neuschnee</dt><dd>{w.snow != null ? `${num(w.snow)} cm` : '–'}</dd>
          {w.snowDepth != null && <><dt>Schneehöhe (Modell)</dt><dd>{num(w.snowDepth * 100)} cm</dd></>}
          <dt>Wind max.</dt><dd>{w.wind != null ? `${num(w.wind)} km/h` : '–'}</dd>
        </dl>
      ) : c?.status === 'pending' ? <span className="small muted">Wird vom Server ergänzt …</span> : (
        <button type="button" className="btn sm" onClick={load} disabled={loading}>{loading ? <Spinner size={16} /> : null} Wetter vom Tourtag laden</button>
      )}
      {c?.avalanche && (
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <DangerBadge level={c.avalanche.level} />
          <div className="small"><b>Lawinenstufe {c.avalanche.level} ({DANGER[c.avalanche.level]?.label})</b><br /><span className="muted">{c.avalanche.regionName}{c.avalanche.problems.length ? ` · ${c.avalanche.problems.map((p) => PROBLEMS[p]?.label ?? p).join(', ')}` : ''}</span></div>
        </div>
      )}
    </div>
  );
}

export function TrackDetail() {
  const s = useApp(useShallow((st) => ({ hoverD: st.hoverD, markMode: st.markMode, openDialog: st.openDialog, path: st.path, plan: st.plan, resetPlan: st.resetPlan, select: st.select, selectedId: st.selectedId, selectedPoints: st.selectedPoints, setHoverD: st.setHoverD, setInspect: st.setInspect, setMarkMode: st.setMarkMode, setPlan: st.setPlan, setTab: st.setTab, shared: st.shared, tracks: st.tracks, user: st.user })));
  const t = s.tracks.find((x) => x.id === s.selectedId);
  const a = useSelectedAnalysis();
  const wayFocus = useApp((st) => st.wayFocus);
  const model = useModel(t?.activity);
  const mobile = useIsMobile();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(t?.name ?? '');
  const [notes, setNotes] = useState(t?.notes ?? '');
  useEffect(() => { setName(t?.name ?? ''); setNotes(t?.notes ?? ''); }, [t?.id]);  // eslint-disable-line react-hooks/exhaustive-deps

  const pred = useMemo(() => (a && t ? predict(model, a.segments, t.condition) : null), [a, model, t]);
  const timing = useViewTiming();
  useMapTimeTicks(timing);
  const uid = s.user?.uid;

  // Tours imported before rests were measured separately: add the rest time once, from the stored line.
  // Only own recordings, and only when the loaded line really belongs to this tour (selection may still be switching).
  useEffect(() => {
    if (!t || !a || !uid || t.kind !== 'track' || !a.hasTime || t.stats.pauseTime == null || t.stats.restTime !== undefined) return;
    if (t.ownerUid && t.ownerUid !== uid) return;
    if (Math.abs(a.stats.distance - t.stats.distance) > Math.max(100, 0.1 * t.stats.distance) || haversine(a.points[0], t.start) > 100) return;
    const restTime = Math.min(t.stats.pauseTime, a.stats.restTime ?? 0);
    void updateTrack(uid, t.id, { stats: { ...t.stats, restTime } }).catch(() => { /* retried next time the tour is opened */ });
  }, [t?.id, t?.stats.restTime, a, uid]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!t) return <div className="pane"><button type="button" className="backlink" onClick={() => s.select(null)}><ArrowLeft size={16} /> Zurück zur Liste</button><Alert kind="warn">Diese Tour gibt es nicht mehr.</Alert></div>;

  const sharedIn = isSharedIn(t, uid);
  const owner = t.ownerUid ?? uid;
  const save = async (patch: Partial<TrackDoc>, msg?: string) => {
    if (!owner) return;
    try { await updateTrack(owner, t.id, patch); if (msg) toast({ kind: 'success', text: msg }); } catch (e) { toast({ kind: 'error', text: friendlyError(e, 'Änderung konnte nicht gespeichert werden.') }); }
  };
  const remove = () => s.openDialog({
    type: 'confirm', title: 'Tour löschen?', danger: true, confirmLabel: 'Endgültig löschen',
    text: `„${t.name}“ wird mit allen Markierungen gelöscht${t.shareId ? ' und die Freigabe beendet' : ''}. Das lässt sich nicht rückgängig machen.`,
    onConfirm: async () => { await deleteTrack(uid!, t); s.select(null); toast({ kind: 'success', text: 'Tour gelöscht.' }); },
  });
  const leave = () => s.openDialog({
    type: 'confirm', title: 'Aus deiner Liste entfernen?', confirmLabel: 'Entfernen',
    text: `Du kannst „${t.name}“ danach nicht mehr bearbeiten. ${t.ownerName ?? 'Die Besitzerin bzw. der Besitzer'} behält die Tour.`,
    onConfirm: async () => { await removeEditor(t.ownerUid!, t.id, uid!); s.select(null); toast({ kind: 'success', text: 'Aus deiner Liste entfernt.' }); },
  });
  // Done tour → new plan (copy). Planned tour → edit this plan, saving updates it.
  const asPlan = () => {
    const pts = s.selectedPoints;
    if (!pts) return;
    confirmReplacePlan(() => {
      s.setTab('plan');
      s.resetPlan();
      void importRoute(pts.map((p) => ({ ...p, t: null })), `${t.name} (Plan)`);
      s.setPlan({ condition: t.condition, activity: t.activity });
      s.select(null);
    });
  };
  const inPlanner = s.plan.savedId === t.id;

  return (
    <div className="detail">
      <div className="pane detail-head">
        <button type="button" className="backlink" onClick={() => s.select(null)}><ArrowLeft size={16} /> Zurück zur Liste</button>
        <div className="kicker-label" data-kind={t.kind}>{t.kind === 'plan' ? 'Geplante Tour' : 'Gemachte Tour'}{sharedIn && <span className="kicker-shared"><Users size={12} aria-hidden="true" /> Geteilt von {t.ownerName ?? 'jemand anderem'} · du kannst bearbeiten</span>}{!sharedIn && !!t.editors?.length && <span className="kicker-shared"><Users size={12} aria-hidden="true" /> {t.editors.length} {t.editors.length === 1 ? 'Person bearbeitet' : 'Personen bearbeiten'} mit</span>}</div>
        {editing ? (
          <form style={{ display: 'flex', gap: 6 }} onSubmit={(e) => { e.preventDefault(); if (name.trim()) { void save({ name: name.trim() }); setEditing(false); } }}>
            <label className="sr" htmlFor="tname">Name der Tour</label>
            <input id="tname" className="input" value={name} onChange={(e) => setName(e.target.value)} autoFocus maxLength={120} />
            <button className="btn icon primary" type="submit" aria-label="Namen speichern"><Check size={18} /></button>
            <button className="btn icon" type="button" aria-label="Abbrechen" onClick={() => { setEditing(false); setName(t.name); }}><X size={18} /></button>
          </form>
        ) : (
          <div className="detail-title">
            <h2>{t.name}</h2>
            <KebabMenu label="Weitere Aktionen" items={[
              { label: 'Umbenennen', icon: <Pencil size={16} />, onClick: () => setEditing(true) },
              { label: 'Gebiet offline speichern', icon: <CloudDownload size={16} />, disabled: !s.selectedPoints, onClick: () => s.selectedPoints && s.openDialog({ type: 'offline', bbox: bboxAround(s.selectedPoints), name: t.name }) },
              ...(t.kind === 'plan' ? [{ label: inPlanner ? 'Weiter bearbeiten' : 'Route bearbeiten', icon: <Route size={16} />, onClick: () => editSavedPlan(t) }] : []),
              ...(t.kind === 'track' ? [{ label: 'Als neuen Plan öffnen', icon: <Route size={16} />, onClick: asPlan, disabled: !s.selectedPoints }] : []),
              sharedIn
                ? { label: 'Aus meiner Liste entfernen', icon: <LogOut size={16} />, danger: true, onClick: leave }
                : { label: t.kind === 'plan' ? 'Plan löschen' : 'Tour löschen', icon: <Trash2 size={16} />, danger: true, onClick: remove },
            ]} />
          </div>
        )}
        <div className="small muted">{t.kind === 'plan' ? `Geplant für ${dateLong(t.date)}` : dateLong(t.date)}{t.kind !== 'plan' && t.stats.startTime ? ` · ${clock(t.stats.startTime)}–${clock(t.stats.endTime)} Uhr` : ''}{timingText(timing)}</div>
        <div className="detail-actions">
          <button type="button" className="btn primary sm" data-intent="export" onClick={() => s.openDialog({ type: 'export', source: 'track' })}><Download size={16} /> Exportieren</button>
          {t.kind === 'track' ? (
            <MenuButton className="btn primary sm" items={[
              { label: t.shareId ? 'Link teilen (geteilt)' : 'Link teilen', hint: 'Ansehen oder gemeinsam bearbeiten', icon: <Link2 size={18} />, onClick: () => s.openDialog({ type: 'share' }) },
              { label: 'Als Story-Bild', hint: 'Track & Werte für Instagram & Co.', icon: <Sparkles size={18} />, disabled: !s.selectedPoints, onClick: () => s.openDialog({ type: 'story' }) },
            ]}><Share2 size={16} /> {t.shareId ? 'Geteilt' : 'Teilen'} <ChevronDown size={14} /></MenuButton>
          ) : (
            <button type="button" className="btn primary sm" onClick={() => s.openDialog({ type: 'share' })}><Share2 size={16} /> {t.shareId ? 'Geteilt' : 'Teilen'}</button>
          )}
        </div>
        {mobile && a && (
          <div className="panel-profile">
            <ElevationProfile graded points={a.points} cum={a.cum} ele={a.ele} hoverD={s.hoverD} onHover={s.setHoverD} onPick={(d) => { if (s.markMode) { openMarkerAt(d); return; } let i = a.cum.findIndex((c) => c >= d); if (i < 0) i = a.cum.length - 1; s.setInspect({ lat: a.points[i].lat, lon: a.points[i].lon, heading: routeHeading(a.points, i) }); }}
              markers={[...t.markers.map((m) => ({ d: m.d, color: MARKER_TYPES[m.type].color, label: m.note })), ...restMarkers(timing?.rests ?? [], MARKER_TYPES.pause.color)]} ticks={timing?.ticks} timeAt={timing ? timing.timeAt : (d) => timeAtTrack(a, d)} highlight={wayFocus} wayAt={(d) => wayLabelAt(a.points, a.cum, d)} />
          </div>
        )}
        <KeyStats t={t} />
        {t.kind === 'plan' && <PlanFacts t={t} timing={timing} />}
        <SlopeLegend />
      </div>

      {a && (
        <Section title="Wege & Untergrund"><div className="sec-pad"><WaySummary bare points={a.points} cum={a.cum} snowFree={t.condition === 'schneefrei'} /></div></Section>
      )}

      <Section title="Alle Kennzahlen" defaultOpen={false}><div className="sec-pad"><StatsList t={t} /></div></Section>

      {t.kind === 'track' && (
        <Section title="Tempo">
          <div className="sec-pad">
            <div className="grid2">
              <label className="field"><span>Bedingung <InfoTip><p>Wichtig für dein Tempo-Modell. {CONDITIONS.map((c) => `${c.label}: ${c.help}`).join(' ')}</p></InfoTip></span>
                <select className="input" value={t.condition} onChange={(e) => save({ condition: e.target.value as Condition })}>{CONDITIONS.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select>
              </label>
              <label className="field"><span>Aktivität</span>
                <select className="input" value={t.activity} onChange={(e) => save({ activity: e.target.value as Activity })}>{ACTIVITIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select>
              </label>
            </div>
            {pred && t.stats.movingTime != null && (
              <>
                <dl className="dl">
                  <dt>Deine Gehzeit</dt><dd>{dur(t.stats.movingTime)}</dd>
                  <dt>firno-Prognose (ohne Pausen)</dt><dd>{dur(pred.moving)}</dd>
                  <dt>DAV-Formel</dt><dd>{dur(pred.din)}</dd>
                </dl>
                {!sharedIn && <label className="switch-row">
                  <input type="checkbox" className="switch" checked={!t.excludeFromModel} onChange={(e) => save({ excludeFromModel: !e.target.checked }, e.target.checked ? 'Tour fließt wieder ins Tempo-Modell ein.' : 'Tour wird im Tempo-Modell ignoriert.')} />
                  <span>Für mein Tempo-Modell verwenden</span>
                  <InfoTip><p>Ausschalten für untypische Touren, z. B. mit Kindern, Verletzung oder viel Fotografieren.</p></InfoTip>
                </label>}
              </>
            )}
          </div>
        </Section>
      )}

      {t.kind === 'track' && <Section title="Bedingungen am Tourtag" defaultOpen={false}><div className="sec-pad"><DayConditionsCard t={t} bare /></div></Section>}
      {t.kind === 'plan' && <Section title="Tourtag & Sicherheits-Check" defaultOpen={t.date >= localDateString()}><div className="sec-pad"><PlanDayCard t={t} track={t} /></div></Section>}

      <Section title={`Markierungen (${t.markers.length})`} defaultOpen={t.markers.length > 0 || s.markMode}
        aside={<button type="button" className="mini" aria-pressed={s.markMode} onClick={() => s.setMarkMode(!s.markMode)}><MapPin size={15} /> {s.markMode ? 'Fertig' : 'Markieren'}</button>}>
        <div className="sec-pad">
          {s.markMode && <Alert kind="info">Tippe auf die Tour (Karte oder Höhenprofil), um eine Stelle zu markieren.</Alert>}
          {t.markers.length === 0 ? <p className="small muted" style={{ margin: 0 }}>Merke dir Gefahrenstellen, Rastplätze, Parkplätze oder Aussichtspunkte: „Markieren“ antippen, dann auf die Tour.</p> : (
            <div className="mlist">
              {[...t.markers].sort((x, y) => x.d - y.d).map((m) => (
                <div key={m.id} className="mitem">
                  <span className="mdot" style={{ background: MARKER_TYPES[m.type].color }} />
                  <button type="button" className="mitem-main" onClick={() => s.setHoverD(m.d)}>
                    <b>{m.note || MARKER_TYPES[m.type].label}</b>
                    <span className="small muted">{MARKER_TYPES[m.type].label} · km {(m.d / 1000).toLocaleString('de-DE', { maximumFractionDigits: 1 })}{m.ele != null ? ` · ${meters(m.ele)}` : ''}</span>
                  </button>
                  <button type="button" className="btn ghost icon sm" aria-label="Markierung bearbeiten" onClick={() => s.openDialog({ type: 'marker', d: m.d, lat: m.lat, lon: m.lon, ele: m.ele, editId: m.id })}><Pencil size={15} /></button>
                </div>
              ))}
            </div>
          )}
        </div>
      </Section>

      <Section title="Notizen" defaultOpen={!!t.notes}>
        <div className="sec-pad">
          <label className="sr" htmlFor="tnotes">Notizen</label>
          <textarea id="tnotes" className="input" value={notes} maxLength={4000} placeholder="z. B. Spur gut, Parkplatz voll ab 9 Uhr, Hütte geschlossen …" onChange={(e) => setNotes(e.target.value)} onBlur={() => { if (notes !== (t.notes ?? '')) void save({ notes }, 'Notiz gespeichert.'); }} />
        </div>
      </Section>

      <Section title={<>Notfall <EmergencyHint lat={t.start.lat} lon={t.start.lon} regionId={t.conditions?.avalanche?.regionId} /></>} defaultOpen={false}>
        <div className="sec-pad">
          {t.conditions?.avalanche && t.conditions.avalanche.level >= 3 && <Alert kind="warn"><ShieldAlert size={14} /> An diesem Tag galt erhebliche oder höhere Lawinengefahr.</Alert>}
          <EmergencyBox lat={t.start.lat} lon={t.start.lon} regionId={t.conditions?.avalanche?.regionId} bare />
        </div>
      </Section>
    </div>
  );

  function openMarkerAt(d: number) {
    if (!a) return;
    let i = a.cum.findIndex((c) => c >= d); if (i < 0) i = a.cum.length - 1;
    const p = a.points[i];
    s.openDialog({ type: 'marker', d, lat: p.lat, lon: p.lon, ele: p.ele });
    s.setMarkMode(false);
  }
}

/** Addition to the date line: planned start/arrival time (recordings already show their real times). */
export function timingText(timing: ViewTiming | null): string {
  if (!timing || timing.source !== 'plan') return '';
  return ` · Start ${clock(timing.start)} Uhr · Ankunft ca. ${clock(timing.end)}${timing.endLate ? ` (spätestens ${clock(timing.endLate)})` : ''} Uhr`;
}

/** Full hours as time markers on the map – as in planning, for viewing saved and shared tours. */
export function useMapTimeTicks(timing: ViewTiming | null) {
  const pts = useApp((s) => s.selectedPoints ?? (s.path.startsWith('/s/') ? s.shared?.points ?? null : null));
  const a = useSelectedAnalysis();
  useEffect(() => {
    if (!timing || !a || !pts) return;
    setTimeTicks(timing.ticks.map((k) => { const q = pointAtDistance(a.points, a.cum, k.d); return { lat: q.lat, lon: q.lon, label: k.label }; }));
    return () => setTimeTicks([]);
  }, [timing, a, pts]);
}

export function timeAtTrack(a: ReturnType<typeof useSelectedAnalysis>, d: number): number | null {
  if (!a || !a.hasTime) return null;
  let lo = 0, hi = a.cum.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (a.cum[m] < d) lo = m; else hi = m; }
  return a.points[hi].t;
}
