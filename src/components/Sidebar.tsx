import { lazy, Suspense, useEffect, useMemo, useRef } from 'react';
import { Layers, Footprints, Route, PanelLeftClose, PanelLeftOpen, Undo2, Check } from 'lucide-react';
import { useApp, type Tab } from '../store/app';
import { useShallow } from 'zustand/react/shallow';
import { LayerPanel } from './LayerPanel';
import { Spinner } from './ui';
// Tours, planning and shared view load on demand (prefetched once the map is idle, see App): the map tab doesn't need them
const ToursPanel = lazy(() => import('./ToursPanel').then((m) => ({ default: m.ToursPanel })));
const PlanPanel = lazy(() => import('./PlanPanel').then((m) => ({ default: m.PlanPanel })));
const SharedPanel = lazy(() => import('./SharedPanel').then((m) => ({ default: m.SharedPanel })));
const SharedPeek = lazy(() => import('./SharedPanel').then((m) => ({ default: m.SharedPeek })));
const panelFallback = <div style={{ display: 'grid', placeItems: 'center', padding: 32 }}><Spinner size={22} label="Wird geladen" /></div>;
import { InspectView } from './InspectCard';
import { useBottomSheet } from './useSheet';
import { useScrollMemory } from './useScrollMemory';
import { revealPoint } from '../map/controller';
import type { SheetState } from '../lib/sheet';
import { undo, canUndo } from '../services/planner';
import { haversine } from '../lib/geo';
import { km } from '../lib/format';

/** Phone: drawing with the sheet collapsed – hint, distance, undo and done above the map. */
function DrawBar() {
  const plan = useApp((s) => s.plan);
  const n = plan.waypoints.length;
  const dist = useMemo(() => plan.legs.reduce((sum, leg) => { for (let i = 1; i < leg.length; i++) sum += haversine(leg[i - 1], leg[i]); return sum; }, 0), [plan.legs]);
  return (
    <div className="drawbar" role="status" aria-live="polite">
      <span className="t">{n === 0 ? 'Startpunkt auf die Karte tippen' : n === 1 ? 'Nächsten Punkt antippen' : <><b>{km(dist)}</b> · {n} Punkte{plan.busy ? ' …' : ''}</>}</span>
      <button type="button" className="btn sm icon" onClick={undo} disabled={!canUndo()} aria-label="Letzten Schritt zurücknehmen"><Undo2 size={18} /></button>
      <button type="button" className="btn sm primary" onClick={() => { const s = useApp.getState(); s.setPlan({ drawing: false }); s.setSheet('half'); }}><Check size={16} /> Fertig</button>
    </div>
  );
}

const TABS: { id: Tab; label: string; icon: typeof Layers }[] = [
  { id: 'map', label: 'Karte', icon: Layers },
  { id: 'tours', label: 'Touren', icon: Footprints },
  { id: 'plan', label: 'Planen', icon: Route },
];

const BACK: Record<Tab, string> = { map: 'Zurück zur Karte', tours: 'Zurück zu den Touren', plan: 'Zurück zum Planen' };

export function Sidebar() {
  const s = useApp(useShallow((st) => ({ inspect: st.inspect, navigate: st.navigate, path: st.path, plan: st.plan, select: st.select, selectedId: st.selectedId, setPlan: st.setPlan, setSheet: st.setSheet, setSidebarOpen: st.setSidebarOpen, setTab: st.setTab, sheet: st.sheet, sidebarOpen: st.sidebarOpen, tab: st.tab, tracks: st.tracks })));
  const { aside, headProps, mobile } = useBottomSheet();
  const shared = s.path.startsWith('/s/');
  const inspect = s.inspect;
  const nPlans = s.tracks.filter((t) => t.kind === 'plan').length, nDone = s.tracks.length - nPlans;
  // Scroll position per view: tab, open tour, planner with a route
  const body = useRef<HTMLDivElement>(null);
  const editing = s.tab === 'plan' && !s.selectedId && (s.plan.waypoints.length > 0 || !!s.plan.imported);
  // The place info replaces the panel: closing it remounts the panel, so the key changes too (re-attach and restore)
  useScrollMemory(body, `${s.tab}:${s.tab !== 'map' ? s.selectedId ?? '' : ''}${editing ? ':edit' : ''}${s.inspect ? ':place' : ''}`);
  // Restored after a reload: don't re-arrange the sheet or the map on the first run
  const restored = useRef(true);
  useEffect(() => { const t = setTimeout(() => { restored.current = false; }, 1500); return () => clearTimeout(t); }, []);

  const onTab = (t: Tab) => {
    if (mobile && t === s.tab && s.sheet !== 'peek') return;
    s.setTab(t);
    if (t !== 'plan' && s.plan.drawing) s.setPlan({ drawing: false });
    // An open tour or plan belongs to its tab; tapping the active tab again goes back to the list
    const sel = s.selectedId ? s.tracks.find((x) => x.id === s.selectedId) : null;
    if (sel && (t === 'map' ? false : t === s.tab ? !mobile : (t === 'plan') !== (sel.kind === 'plan'))) s.select(null);
    if (mobile && s.sheet === 'peek') s.setSheet('half');
  };

  // Phone: place info opens the sheet halfway and keeps the point in the visible part of the map; closing restores the previous state.
  const before = useRef<SheetState | null>(null);
  useEffect(() => {
    if (!mobile) return;
    const st = useApp.getState();
    if (s.inspect) {
      before.current ??= st.sheet;
      if (restored.current) return; // place info from the URL: sheet and map as they were
      if (st.sheet !== 'half') st.setSheet('half');
      revealPoint(s.inspect.lat, s.inspect.lon);
    } else if (before.current) {
      st.setSheet(before.current);
      before.current = null;
    }
  }, [s.inspect, mobile]);

  // Desktop: place info shows in the sidebar – open it if it was collapsed and collapse it again afterwards
  const reopened = useRef(false);
  useEffect(() => {
    if (mobile) return;
    const st = useApp.getState();
    if (s.inspect && !st.sidebarOpen) { reopened.current = true; st.setSidebarOpen(true); }
    else if (!s.inspect && reopened.current) { reopened.current = false; st.setSidebarOpen(false); }
  }, [s.inspect, mobile]);

  // Phone: drawing needs the map – collapse the sheet
  useEffect(() => {
    if (mobile && s.plan.drawing) useApp.getState().setSheet('peek');
  }, [s.plan.drawing, mobile]);

  // Phone: tour open → keep the map with the tour visible
  useEffect(() => {
    if (mobile && s.selectedId && !restored.current && useApp.getState().sheet !== 'half') useApp.getState().setSheet('half');
  }, [s.selectedId, mobile]);

  return (
    <>
      <aside ref={aside} className={`side${s.sidebarOpen || mobile ? '' : ' closed'}`} data-sheet={s.sheet} aria-label="Seitenleiste">
        {inspect ? (mobile ? <InspectView p={inspect} sheet={headProps} /> : <InspectView p={inspect} backTo={shared ? 'Zurück zur geteilten Tour' : BACK[s.tab]} />) : shared ? (
          <>
            <div {...headProps}>
              <div className="grabber" aria-hidden="true" />
              {/* Visible when collapsed: as tall as the tabs so the handle doesn't sit in the phone's gesture bar */}
              <Suspense fallback={null}><SharedPeek onOpen={() => s.setSheet(s.sheet === 'peek' ? 'half' : s.sheet)} /></Suspense>
            </div>
            <div className="side-body"><Suspense fallback={panelFallback}><SharedPanel /></Suspense></div>
          </>
        ) : (
          <>
            <div {...headProps}>
              <div className="grabber" role="button" tabIndex={0} aria-label="Bereich vergrößern oder verkleinern"
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); s.setSheet(s.sheet === 'peek' ? 'half' : s.sheet === 'half' ? 'full' : 'peek'); } }} />
              <div className="tabs" role="tablist" aria-label="Bereiche" data-intent="ui">
                {TABS.map((t) => (
                  <button key={t.id} type="button" role="tab" id={`tab-${t.id}`} aria-controls="side-panel" aria-selected={s.tab === t.id} className="tab" onClick={() => onTab(t.id)}>
                    <t.icon size={17} aria-hidden="true" /> {t.label}
                    {t.id === 'tours' && nDone > 0 && <span className="count">{nDone}</span>}{t.id === 'plan' && nPlans > 0 && <span className="count">{nPlans}</span>}
                  </button>
                ))}
              </div>
            </div>
            <div ref={body} className="side-body" id="side-panel" role="tabpanel" aria-labelledby={`tab-${s.tab}`}>
              {s.tab === 'map' && <LayerPanel />}
              {s.tab !== 'map' && <Suspense fallback={panelFallback}>{s.tab === 'tours' ? <ToursPanel /> : <PlanPanel />}</Suspense>}
            </div>
          </>
        )}
        {!inspect && (
          <footer className="side-foot">
            <button type="button" onClick={() => s.navigate('/impressum')}>Impressum</button>
            <button type="button" onClick={() => s.navigate('/datenschutz')}>Datenschutz</button>
            <button type="button" onClick={() => s.navigate('/quellen')}>Quellen</button>
            <button type="button" onClick={() => s.navigate('/hilfe')}>Hilfe</button>
          </footer>
        )}
      </aside>
      {mobile && s.plan.drawing && !s.inspect && <DrawBar />}
      <button type="button" className="mapbtn side-toggle" onClick={() => s.setSidebarOpen(!s.sidebarOpen)} aria-label={s.sidebarOpen ? 'Seitenleiste einklappen' : 'Seitenleiste ausklappen'} aria-expanded={s.sidebarOpen}>
        {s.sidebarOpen ? <PanelLeftClose size={20} /> : <PanelLeftOpen size={20} />}
      </button>
    </>
  );
}
