import { CallConfirm } from './components/CallConfirm';
import { Component, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { WifiOff, X, Upload, CircleCheck, CircleAlert, TriangleAlert, Info } from 'lucide-react';
import { useApp, toast } from './store/app';
import { startAuth, chooseTheme } from './services/auth';
import { loadAvalancheReport } from './services/avalanche';
import { loadGeometry, loadShare } from './services/db';
import { undo as undoPlan } from './services/planner';
import { friendlyError } from './lib/net';
import { bboxOf } from './lib/geo';
import { flyToBounds, setMapFullscreen } from './map/controller';
import { Topbar } from './components/Topbar';
import { Sidebar } from './components/Sidebar';
import { MapView } from './components/MapView';
import { StatusCards } from './components/StatusCards';
import { MapStyleSwitcher } from './components/MapStyleSwitcher';
import { InspectCard } from './components/InspectCard';
import { BottomProfile } from './components/BottomProfile';
import { Spinner } from './components/ui';

// Dialoge und Info-Seiten erst bei Bedarf laden (kleinerer Start-Code); sobald die Karte steht, im Hintergrund vorladen.
const dialogsMod = () => Promise.all([
  import('./components/dialogs/AuthDialog'), import('./components/dialogs/ImportDialog'), import('./components/dialogs/ExportDialog'),
  import('./components/dialogs/EmergencyDialog'), import('./components/dialogs/AvalancheDialog'), import('./components/dialogs/SmallDialogs'),
]);
const pagesMod = () => import('./components/pages/Pages');
const AuthDialog = lazy(() => import('./components/dialogs/AuthDialog').then((m) => ({ default: m.AuthDialog })));
const ImportDialog = lazy(() => import('./components/dialogs/ImportDialog').then((m) => ({ default: m.ImportDialog })));
const ExportDialog = lazy(() => import('./components/dialogs/ExportDialog').then((m) => ({ default: m.ExportDialog })));
const EmergencyDialog = lazy(() => import('./components/dialogs/EmergencyDialog').then((m) => ({ default: m.EmergencyDialog })));
const AvalancheDialog = lazy(() => import('./components/dialogs/AvalancheDialog').then((m) => ({ default: m.AvalancheDialog })));
const ConfirmDialog = lazy(() => import('./components/dialogs/SmallDialogs').then((m) => ({ default: m.ConfirmDialog })));
const MarkerDialog = lazy(() => import('./components/dialogs/SmallDialogs').then((m) => ({ default: m.MarkerDialog })));
const ShareDialog = lazy(() => import('./components/dialogs/SmallDialogs').then((m) => ({ default: m.ShareDialog })));
const OfflineDialog = lazy(() => import('./components/dialogs/OfflineDialog').then((m) => ({ default: m.OfflineDialog })));
const ShortcutsDialog = lazy(() => import('./components/dialogs/SmallDialogs').then((m) => ({ default: m.ShortcutsDialog })));
const AccountPage = lazy(() => pagesMod().then((m) => ({ default: m.AccountPage })));
const ImpressumPage = lazy(() => pagesMod().then((m) => ({ default: m.ImpressumPage })));
const DatenschutzPage = lazy(() => pagesMod().then((m) => ({ default: m.DatenschutzPage })));
const QuellenPage = lazy(() => pagesMod().then((m) => ({ default: m.QuellenPage })));
const HilfePage = lazy(() => pagesMod().then((m) => ({ default: m.HilfePage })));

/** Nach dem Kartenstart (Leerlauf) Dialoge und Seiten vorladen, damit sie später ohne Verzögerung öffnen. */
function usePrefetch() {
  useEffect(() => {
    let done = false;
    const run = () => { if (done) return; done = true; void dialogsMod().catch(() => {}); void pagesMod().catch(() => {}); };
    const idle = (cb: () => void) => ('requestIdleCallback' in window ? requestIdleCallback(cb, { timeout: 3000 }) : setTimeout(cb, 1000));
    const t = setInterval(() => { if (performance.getEntriesByName('firno:map-idle').length) { clearInterval(t); idle(run); } }, 500);
    const t2 = setTimeout(() => { clearInterval(t); idle(run); }, 8000);
    return () => { clearInterval(t); clearTimeout(t2); };
  }, []);
}

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error) { console.error(error); }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div style={{ position: 'fixed', inset: 0, display: 'grid', placeItems: 'center', padding: 24, background: 'var(--bg)' }}>
        <div className="card" style={{ maxWidth: 440, display: 'grid', gap: 12 }}>
          <h2>Da ist etwas schiefgelaufen</h2>
          <p style={{ margin: 0 }}>firno ist auf einen unerwarteten Fehler gestoßen. Deine gespeicherten Touren sind davon nicht betroffen.</p>
          <details className="small muted"><summary>Technische Details</summary><code style={{ overflowWrap: 'anywhere' }}>{this.state.error.message}</code></details>
          <button type="button" className="btn primary" onClick={() => location.reload()}>Neu laden</button>
        </div>
      </div>
    );
  }
}

function useTheme() {
  const theme = useApp((s) => s.theme);
  const basemap = useApp((s) => s.basemap);
  const resolvedNow = useApp((s) => s.resolved);
  // Helligkeit der Karte (unabhängig vom UI-Design) – für Elemente direkt auf der Karte
  useEffect(() => {
    const dark = basemap === 'hell' ? false : basemap === 'grau' || basemap === 'satellite' || basemap === 'dop' || resolvedNow === 'dark';
    document.documentElement.dataset.map = dark ? 'dark' : 'light';
  }, [basemap, resolvedNow]);
  // Beim Wechsel des Designs wechselt die Graustufen-Karte mit (Hell ↔ Dunkel); andere Stile bleiben.
  const prevResolved = useRef(resolvedNow);
  useEffect(() => {
    if (prevResolved.current === resolvedNow) return;
    prevResolved.current = resolvedNow;
    const s = useApp.getState();
    if (s.basemap === 'hell' || s.basemap === 'grau') s.setBasemap(resolvedNow === 'dark' ? 'grau' : 'hell');
  }, [resolvedNow]);
  const setResolved = useApp((s) => s.setResolved);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const r = theme === 'system' ? (mq.matches ? 'dark' : 'light') : theme;
      document.documentElement.dataset.theme = r;
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#17322b');
      setResolved(r);
    };
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [theme, setResolved]);
}

/** Lädt Geometrie der gewählten Tour bzw. eine geteilte Tour (/s/:id). */
function useTrackLoading() {
  const s = useApp();
  useEffect(() => {
    if (!s.selectedId || !s.user) return;
    const t = s.tracks.find((x) => x.id === s.selectedId);
    if (!t) return;
    let alive = true;
    flyToBounds(t.bbox);
    loadGeometry(t.ownerUid ?? s.user.uid, t.id)
      .then((pts) => { if (alive && useApp.getState().selectedId === t.id) s.setSelectedPoints(pts); })
      .catch((e) => toast({ kind: 'error', text: friendlyError(e, 'Die Tour konnte nicht geladen werden.') }));
    return () => { alive = false; };
  }, [s.selectedId, s.user?.uid]); // eslint-disable-line react-hooks/exhaustive-deps

  const shareId = s.path.startsWith('/s/') ? s.path.slice(3).split(/[/?#]/)[0] : null;
  useEffect(() => {
    if (!shareId) return;
    let alive = true;
    s.setShared(null);
    s.select(null);
    loadShare(shareId)
      .then((r) => {
        if (!alive) return;
        s.setShared({ id: shareId, share: r?.share ?? null, points: r?.points ?? [] });
        if (r && r.points.length > 1) flyToBounds(bboxOf(r.points));
        if (r) document.title = `${r.share.name} · firno`;
      })
      .catch((e) => {
        if (!alive) return;
        const code = (e as { code?: string }).code;
        if (code === 'permission-denied' || code === 'not-found') s.setShared({ id: shareId, share: null, points: [] });
        else { toast({ kind: 'error', text: friendlyError(e, 'Die geteilte Tour konnte nicht geladen werden.') }); s.setShared({ id: shareId, share: null, points: [] }); }
      });
    return () => { alive = false; document.title = 'firno – Winterwandern in 3D'; };
  }, [shareId]); // eslint-disable-line react-hooks/exhaustive-deps
}

function useGlobalEvents() {
  const [drag, setDrag] = useState(false);
  useEffect(() => {
    const st = useApp.getState;
    const on = () => st().setOnline(true);
    const off = () => st().setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);

    // GPX per Drag & Drop irgendwo auf die Seite ziehen
    let depth = 0;
    const hasFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');
    const enter = (e: DragEvent) => { if (!hasFiles(e)) return; e.preventDefault(); depth++; setDrag(true); };
    const leave = (e: DragEvent) => { if (!hasFiles(e)) return; depth = Math.max(0, depth - 1); if (!depth) setDrag(false); };
    const over = (e: DragEvent) => { if (hasFiles(e)) e.preventDefault(); };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault(); depth = 0; setDrag(false);
      const files = [...(e.dataTransfer?.files ?? [])].filter((f) => /\.(gpx|xml)$/i.test(f.name));
      if (!files.length) { toast({ kind: 'warn', text: 'Bitte GPX-Dateien (.gpx) ablegen.' }); return; }
      st().openDialog({ type: 'import', files, kind: st().tab === 'touren' ? 'track' : st().tab === 'planen' ? 'plan' : undefined });
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);

    // Tastenkürzel
    const key = (e: KeyboardEvent) => {
      const s = st();
      const el = e.target as HTMLElement;
      if (el.closest('input, textarea, select, [contenteditable="true"]')) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && s.tab === 'planen') { e.preventDefault(); undoPlan(); return; }
      if (e.ctrlKey || e.metaKey || e.altKey || s.dialog) return;
      const k = e.key;
      if (k === '1') s.setTab('karte');
      else if (k === '2') s.setTab('touren');
      else if (k === '3') s.setTab('planen');
      else if (k === 'l' || k === 'L') s.setSidebarOpen(!s.sidebarOpen);
      else if (k === 't' || k === 'T') s.toggleLayer('terrain3d');
      else if (k === 'f' || k === 'F') setMapFullscreen(!s.fullscreen);
      else if (k === 'h' || k === 'H') s.toggleLayer('slope');
      else if (k === 'd' || k === 'D') chooseTheme(s.resolved === 'dark' ? 'light' : 'dark');
      else if (k === 'n' || k === 'N') s.openDialog({ type: 'emergency' });
      else if (k === '?') s.openDialog({ type: 'shortcuts' });
      else if (k === 'Escape') { if (s.markMode) s.setMarkMode(false); else if (s.plan.drawing) s.setPlan({ drawing: false }); else if (s.inspect) s.setInspect(null); else if (s.fullscreen) setMapFullscreen(false); else return; }
      else return;
      e.preventDefault();
    };
    document.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('online', on); window.removeEventListener('offline', off);
      window.removeEventListener('dragenter', enter); window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', over); window.removeEventListener('drop', drop);
      document.removeEventListener('keydown', key);
    };
  }, []);
  return drag;
}

function useAvalanche() {
  useEffect(() => {
    const load = () => loadAvalancheReport()
      .then((r) => useApp.getState().setAvalanche(r))
      .catch((e) => useApp.getState().setAvalanche(null, friendlyError(e, 'Lawinenlagebericht nicht verfügbar.')));
    load();
    const id = setInterval(load, 30 * 60_000);
    return () => clearInterval(id);
  }, []);
}

function Dialogs() {
  const d = useApp((s) => s.dialog);
  if (!d) return null;
  return <Suspense fallback={null}><DialogFor d={d} /></Suspense>;
}

function DialogFor({ d }: { d: NonNullable<ReturnType<typeof useApp.getState>['dialog']> }) {
  switch (d.type) {
    case 'auth': return <AuthDialog mode={d.mode} reason={d.reason} />;
    case 'import': return <ImportDialog files={d.files} kind={d.kind} />;
    case 'export': return <ExportDialog source={d.source} />;
    case 'emergency': return <EmergencyDialog lat={d.lat} lon={d.lon} />;
    case 'avalanche': return <AvalancheDialog regionId={d.regionId} />;
    case 'marker': return <MarkerDialog d={d.d} lat={d.lat} lon={d.lon} ele={d.ele} editId={d.editId} />;
    case 'confirm': return <ConfirmDialog {...d} />;
    case 'share': return <ShareDialog />;
    case 'shortcuts': return <ShortcutsDialog />;
    case 'offline': return <OfflineDialog bbox={d.bbox} name={d.name} />;
  }
}

const TOAST_ICON = {
  success: <CircleCheck size={20} />,
  error: <CircleAlert size={20} />,
  warn: <TriangleAlert size={20} />,
  info: <Info size={20} />,
};

function Toasts() {
  const toasts = useApp((s) => s.toasts);
  const dismiss = useApp((s) => s.dismissToast);
  return (
    <div className="toasts" role="region" aria-label="Meldungen">
      {toasts.map((t) => (
        <div key={t.id} className="toast" data-kind={t.kind} role={t.kind === 'error' ? 'alert' : 'status'}>
          <span className="toast-ico" aria-hidden="true">{TOAST_ICON[t.kind]}</span>
          <span className="t">{t.text}</span>
          {t.action && <button type="button" className="toast-act" onClick={() => { t.action!.run(); dismiss(t.id); }}>{t.action.label}</button>}
          <button type="button" className="x" onClick={() => dismiss(t.id)} aria-label="Meldung schließen"><X size={16} /></button>
          {!!t.ttl && t.ttl > 0 && <i className="toast-time" style={{ animationDuration: `${t.ttl}ms` }} />}
        </div>
      ))}
    </div>
  );
}

function Page({ path }: { path: string }) {
  const P = path === '/konto' ? AccountPage : path === '/impressum' ? ImpressumPage : path === '/datenschutz' ? DatenschutzPage
    : path === '/quellen' ? QuellenPage : path === '/hilfe' ? HilfePage : null;
  if (!P) return null;
  return <Suspense fallback={<div className="loader"><Spinner size={28} label="Seite wird geladen" /></div>}><P /></Suspense>;
}

let started = false;

export function App() {
  useTheme();
  useTrackLoading();
  useAvalanche();
  usePrefetch();
  const drag = useGlobalEvents();
  const path = useApp((s) => s.path);
  const online = useApp((s) => s.online);
  const fullscreen = useApp((s) => s.fullscreen);
  useEffect(() => { if (!started) { started = true; startAuth(); } }, []);

  return (
    <ErrorBoundary>
      <div className={`app${fullscreen ? ' fs' : ''}`}>
        <Topbar />
        <div className="main">
          <MapView />
          <Sidebar />
          <MapStyleSwitcher />
          <StatusCards />
          <InspectCard />
          <BottomProfile />
          {!online && <div className="offline" role="status"><WifiOff size={16} /> Offline – Touren, Offline-Karten und zuletzt geladene Berichte bleiben verfügbar.</div>}
          <Page path={path} />
        </div>
      </div>
      <Dialogs />
      <CallConfirm />
      <Toasts />
      {drag && <div className="dragover"><div><Upload size={22} style={{ verticalAlign: -4 }} /> GPX-Dateien hier ablegen</div></div>}
    </ErrorBoundary>
  );
}
