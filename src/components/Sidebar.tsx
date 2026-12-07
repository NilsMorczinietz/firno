import { useEffect, useMemo, useRef } from 'react';
import { Layers, Footprints, Route, PanelLeftClose, PanelLeftOpen, Undo2, Check } from 'lucide-react';
import { useApp, type Tab } from '../store/app';
import { LayerPanel } from './LayerPanel';
import { ToursPanel } from './ToursPanel';
import { PlanPanel } from './PlanPanel';
import { SharedPanel, SharedPeek } from './SharedPanel';
import { InspectView } from './InspectCard';
import { useBottomSheet } from './useSheet';
import { revealPoint } from '../map/controller';
import type { SheetState } from '../lib/sheet';
import { undo, canUndo } from '../services/planner';
import { haversine } from '../lib/geo';
import { km } from '../lib/format';

/** Handy: Zeichnen bei eingeklapptem Sheet – Hinweis, Strecke, Zurück und Fertig über der Karte. */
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
  { id: 'karte', label: 'Karte', icon: Layers },
  { id: 'touren', label: 'Touren', icon: Footprints },
  { id: 'planen', label: 'Planen', icon: Route },
];

export function Sidebar() {
  const s = useApp();
  const { aside, headProps, mobile } = useBottomSheet();
  const shared = s.path.startsWith('/s/');
  const inspect = mobile ? s.inspect : null;
  const nPlans = s.tracks.filter((t) => t.kind === 'plan').length, nDone = s.tracks.length - nPlans;

  const onTab = (t: Tab) => {
    if (mobile && t === s.tab && s.sheet !== 'peek') return;
    s.setTab(t);
    if (t !== 'planen' && s.plan.drawing) s.setPlan({ drawing: false });
    // Geöffnete Tour bzw. geöffneter Plan gehört zum jeweiligen Reiter; erneutes Tippen auf den aktiven Reiter führt zurück zur Liste
    const sel = s.selectedId ? s.tracks.find((x) => x.id === s.selectedId) : null;
    if (sel && (t === 'karte' ? false : t === s.tab ? !mobile : (t === 'planen') !== (sel.kind === 'plan'))) s.select(null);
    if (mobile && s.sheet === 'peek') s.setSheet('half');
  };

  // Handy: Ortsinfo öffnet das Sheet halb und hält den Punkt im freien Kartenteil; Schließen stellt den vorigen Zustand her.
  const before = useRef<SheetState | null>(null);
  useEffect(() => {
    if (!mobile) return;
    const st = useApp.getState();
    if (s.inspect) {
      before.current ??= st.sheet;
      if (st.sheet !== 'half') st.setSheet('half');
      revealPoint(s.inspect.lat, s.inspect.lon);
    } else if (before.current) {
      st.setSheet(before.current);
      before.current = null;
    }
  }, [s.inspect, mobile]);

  // Handy: Zeichnen braucht die Karte – Sheet einklappen
  useEffect(() => {
    if (mobile && s.plan.drawing) useApp.getState().setSheet('peek');
  }, [s.plan.drawing, mobile]);

  // Handy: Tour geöffnet → Karte mit Tour sichtbar lassen
  useEffect(() => {
    if (mobile && s.selectedId && useApp.getState().sheet !== 'half') useApp.getState().setSheet('half');
  }, [s.selectedId, mobile]);

  return (
    <>
      <aside ref={aside} className={`side${s.sidebarOpen || mobile ? '' : ' closed'}`} data-sheet={s.sheet} aria-label="Seitenleiste">
        {inspect ? <InspectView p={inspect} head={headProps} /> : shared ? (
          <>
            <div {...headProps}>
              <div className="grabber" aria-hidden="true" />
              {/* Eingeklappt sichtbar: so hoch wie die Reiter, damit der Griff nicht in der Wischleiste des Handys liegt */}
              <SharedPeek onOpen={() => s.setSheet(s.sheet === 'peek' ? 'half' : s.sheet)} />
            </div>
            <div className="side-body"><SharedPanel /></div>
          </>
        ) : (
          <>
            <div {...headProps}>
              <div className="grabber" role="button" tabIndex={0} aria-label="Bereich vergrößern oder verkleinern"
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); s.setSheet(s.sheet === 'peek' ? 'half' : s.sheet === 'half' ? 'full' : 'peek'); } }} />
              <div className="tabs" role="tablist" aria-label="Bereiche">
                {TABS.map((t) => (
                  <button key={t.id} type="button" role="tab" id={`tab-${t.id}`} aria-controls="side-panel" aria-selected={s.tab === t.id} className="tab" onClick={() => onTab(t.id)}>
                    <t.icon size={17} aria-hidden="true" /> {t.label}
                    {t.id === 'touren' && nDone > 0 && <span className="count">{nDone}</span>}{t.id === 'planen' && nPlans > 0 && <span className="count">{nPlans}</span>}
                  </button>
                ))}
              </div>
            </div>
            <div className="side-body" id="side-panel" role="tabpanel" aria-labelledby={`tab-${s.tab}`}>
              {s.tab === 'karte' && <LayerPanel />}
              {s.tab === 'touren' && <ToursPanel />}
              {s.tab === 'planen' && <PlanPanel />}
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
