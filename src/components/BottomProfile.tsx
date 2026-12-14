import { useMemo } from 'react';
import { X, ChevronDown, ChevronUp } from 'lucide-react';
import { useApp } from '../store/app';
import { useShallow } from 'zustand/react/shallow';
import { useSelectedAnalysis, useModel, analysisOf, useViewTiming, useSummitForecast } from '../hooks';
import { freezingAt } from '../services/weather';
import { planPoints } from '../services/planner';
import { timeAtDistance } from '../lib/model';
import { predictPlan, restMarkers } from '../lib/pauses';
import { MARKER_TYPES } from '../services/db';
import { km, meters, clock } from '../lib/format';
import { ElevationProfile } from './ElevationProfile';
import { wayLabelAt } from './WaySummary';
import { timeAtTrack } from './TrackDetail';
import { routeHeading } from '../lib/lookAt';

/** Elevation profile at the bottom of the map (tablet/desktop). */
export function BottomProfile() {
  const s = useApp(useShallow((st) => ({ hoverD: st.hoverD, markMode: st.markMode, navigate: st.navigate, openDialog: st.openDialog, path: st.path, plan: st.plan, profileOpen: st.profileOpen, select: st.select, selectedId: st.selectedId, setHoverD: st.setHoverD, setInspect: st.setInspect, setMarkMode: st.setMarkMode, setProfileOpen: st.setProfileOpen, shared: st.shared, tab: st.tab, tracks: st.tracks, wayFocus: st.wayFocus })));
  const sel = useSelectedAnalysis();
  const planPts = useMemo(() => (s.tab === 'plan' ? planPoints() : []), [s.tab, s.plan.legs, s.plan.imported]); // eslint-disable-line react-hooks/exhaustive-deps
  const planA = useMemo(() => (planPts.length > 1 ? analysisOf(planPts) : null), [planPts]);
  const model = useModel(s.plan.activity);
  const isPlan = s.tab === 'plan' && !!planA;
  const a = isPlan ? planA : sel;
  const planMarkers = s.plan.savedId ? s.tracks.find((t) => t.id === s.plan.savedId)?.markers : undefined;
  const pred = useMemo(() => (isPlan && planA ? predictPlan(model, planA, s.plan.condition, s.plan, planMarkers) : null), [isPlan, planA, model, s.plan.condition, s.plan.buffer, s.plan.pauseRatio, s.plan.rests, planMarkers]); // eslint-disable-line react-hooks/exhaustive-deps
  const viewTiming = useViewTiming();
  const fc = useSummitForecast(isPlan ? planA : null);
  if (!a) return null;

  const start = (() => { const [h, m] = s.plan.startTime.split(':').map(Number); const [y, mo, d] = s.plan.date.split('-').map(Number); return new Date(y, mo - 1, d, h, m).getTime(); })();
  const ticks: { d: number; label: string }[] = !isPlan && viewTiming ? viewTiming.ticks : [];
  if (pred) {
    const first = new Date(start); first.setMinutes(0, 0, 0); first.setHours(first.getHours() + 1);
    for (let t = first.getTime(); t < start + pred.total * 1000; t += 3600_000) {
      const target = (t - start) / 1000;
      let lo = 0, hi = a.cum[a.cum.length - 1];
      for (let k = 0; k < 28; k++) { const mid = (lo + hi) / 2; if (timeAtDistance(pred, mid) < target) lo = mid; else hi = mid; }
      ticks.push({ d: lo, label: clock(t) });
    }
  }
  const track = s.tracks.find((t) => t.id === s.selectedId);
  const markers = [
    ...(!isPlan ? (s.shared && s.path.startsWith('/s/') ? s.shared.share?.markers ?? [] : track?.markers ?? []).map((m) => ({ d: m.d, color: MARKER_TYPES[m.type].color, label: m.note || MARKER_TYPES[m.type].label })) : []),
    ...restMarkers(pred ? pred.rests : viewTiming?.rests ?? [], MARKER_TYPES.pause.color),
  ];
  const title = isPlan ? s.plan.name : track?.name ?? s.shared?.share?.name ?? 'Tour';

  const pick = (d: number) => {
    let i = a.cum.findIndex((c) => c >= d); if (i < 0) i = a.cum.length - 1;
    const p = a.points[i];
    if (!s.markMode || isPlan) { s.setInspect({ lat: p.lat, lon: p.lon, heading: routeHeading(a.points, i) }); return; }
    s.openDialog({ type: 'marker', d, lat: p.lat, lon: p.lon, ele: p.ele });
    s.setMarkMode(false);
  };

  return (
    <section className={`profile${s.profileOpen ? '' : ' collapsed'}`} aria-label="Höhenprofil">
      <div className="profile-head">
        <b style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '40%' }}>{title}</b>
        <span className="nowrap">{km(a.stats.distance)}</span>
        <span className="nowrap">↑ {meters(a.stats.ascent)} ↓ {meters(a.stats.descent)}</span>
        <span className="nowrap muted">{meters(a.stats.minEle)}–{meters(a.stats.maxEle)}</span>
        <span style={{ flex: 1 }} />
        <button type="button" className="btn ghost sm icon" aria-expanded={s.profileOpen}
          aria-label={s.profileOpen ? 'Höhenprofil einklappen' : 'Höhenprofil ausklappen'} title={s.profileOpen ? 'Höhenprofil einklappen (Route bleibt)' : 'Höhenprofil ausklappen'}
          onClick={() => s.setProfileOpen(!s.profileOpen)}>{s.profileOpen ? <ChevronDown size={16} /> : <ChevronUp size={16} />}</button>
        {!isPlan && <button type="button" className="btn ghost sm icon" aria-label="Tour schließen" title="Tour schließen" onClick={() => { s.select(null); if (s.path.startsWith('/s/')) s.navigate('/'); }}><X size={16} /></button>}
      </div>
      {s.profileOpen && <ElevationProfile
        points={a.points} cum={a.cum} ele={a.ele} hoverD={s.hoverD} onHover={s.setHoverD} onPick={pick}
        ticks={ticks} markers={markers} color={isPlan ? 'var(--plan)' : 'var(--accent)'} graded={!isPlan}
        timeAt={pred ? (d) => start + timeAtDistance(pred, d) * 1000 : viewTiming ? viewTiming.timeAt : (d) => timeAtTrack(a, d)}
        freezing={pred && fc ? (d) => freezingAt(fc, start + timeAtDistance(pred, d) * 1000) : undefined}
        highlight={s.wayFocus} wayAt={(d) => wayLabelAt(a.points, a.cum, d)}
      />}
    </section>
  );
}
