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
import { flyToBounds, setMapFullscreen, prefetchLayer, prefetchBasemap, prefetchPlace } from './map/controller';
import { installIntent, registerIntent } from './lib/intent';
import { fb } from './services/fb';
import { Topbar } from './components/Topbar';
import { Sidebar } from './components/Sidebar';
import { MapView } from './components/MapView';
import { StatusCards } from './components/StatusCards';
import { FirstRunNote } from './components/FirstRunNote';
import { MapStyleSwitcher } from './components/MapStyleSwitcher';
import { Spinner, Mark, Wordmark } from './components/ui';
import { initialUrl } from './lib/urlState';
import { startUrlSync } from './services/urlSync';
import { HOME_META, PAGE_META, SITE, metaFor } from './lib/pageMeta';

// Load dialogs and info pages on demand (smaller startup code); prefetch them in the background once the map is up.
const dialogsMod = () => Promise.all([
  import('./components/dialogs/AuthDialog'), import('./components/dialogs/ImportDialog'), import('./components/dialogs/ExportDialog'),
  import('./components/dialogs/EmergencyDialog'), import('./components/dialogs/AvalancheDialog'), import('./components/dialogs/SmallDialogs'),
]);
const pagesMod = () => import('./components/pages/Pages');
const BottomProfile = lazy(() => import('./components/BottomProfile').then((m) => ({ default: m.BottomProfile })));
/** Sidebar panels and the profile (lazy in Sidebar/App) – fetched in the background once the map is idle. */
const panelsMod = () => Promise.all([import('./components/ToursPanel'), import('./components/PlanPanel'), import('./components/SharedPanel'), import('./components/BottomProfile')]);
const AuthDialog = lazy(() => import('./components/dialogs/AuthDialog').then((m) => ({ default: m.AuthDialog })));
const ImportDialog = lazy(() => import('./components/dialogs/ImportDialog').then((m) => ({ default: m.ImportDialog })));
const ExportDialog = lazy(() => import('./components/dialogs/ExportDialog').then((m) => ({ default: m.ExportDialog })));
const EmergencyDialog = lazy(() => import('./components/dialogs/EmergencyDialog').then((m) => ({ default: m.EmergencyDialog })));
const AvalancheDialog = lazy(() => import('./components/dialogs/AvalancheDialog').then((m) => ({ default: m.AvalancheDialog })));
const ConfirmDialog = lazy(() => import('./components/dialogs/SmallDialogs').then((m) => ({ default: m.ConfirmDialog })));
const MarkerDialog = lazy(() => import('./components/dialogs/SmallDialogs').then((m) => ({ default: m.MarkerDialog })));
const ShareDialog = lazy(() => import('./components/dialogs/SmallDialogs').then((m) => ({ default: m.ShareDialog })));
const StoryDialog = lazy(() => import('./components/dialogs/StoryDialog').then((m) => ({ default: m.StoryDialog })));
const OfflineDialog = lazy(() => import('./components/dialogs/OfflineDialog').then((m) => ({ default: m.OfflineDialog })));
const ShortcutsDialog = lazy(() => import('./components/dialogs/SmallDialogs').then((m) => ({ default: m.ShortcutsDialog })));
const AccountPage = lazy(() => pagesMod().then((m) => ({ default: m.AccountPage })));
const LegalNoticePage = lazy(() => pagesMod().then((m) => ({ default: m.LegalNoticePage })));
const PrivacyPage = lazy(() => pagesMod().then((m) => ({ default: m.PrivacyPage })));
const SourcesPage = lazy(() => pagesMod().then((m) => ({ default: m.SourcesPage })));
const HelpPage = lazy(() => pagesMod().then((m) => ({ default: m.HelpPage })));

/** After the map has started (when idle), prefetch dialogs and pages so they open without delay later. */
function usePrefetch() {
  useEffect(() => {
    // intent prefetch (lib/intent.ts): data and code a control needs start loading when the pointer heads for it
    registerIntent('layer', prefetchLayer);
    registerIntent('basemap', prefetchBasemap);
    registerIntent('place', prefetchPlace);
    registerIntent('auth', () => { void fb().catch(() => {}); });
    registerIntent('export', () => { void import('jspdf').catch(() => {}); void dialogsMod().catch(() => {}); });
    registerIntent('ui', () => { void panelsMod().catch(() => {}); void dialogsMod().catch(() => {}); });
    installIntent();
    let done = false;
    const run = () => { if (done) return; done = true; void panelsMod().catch(() => {}); void dialogsMod().catch(() => {}); void pagesMod().catch(() => {}); };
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
  // Brightness of the map (independent of the UI theme) – for elements drawn directly on the map
  useEffect(() => {
    const dark = basemap === 'light' ? false : basemap === 'dark' || basemap === 'satellite' || basemap === 'aerial' || resolvedNow === 'dark';
    document.documentElement.dataset.map = dark ? 'dark' : 'light';
  }, [basemap, resolvedNow]);
  // When the theme changes, the grayscale map switches along (Hell ↔ Dunkel); other styles stay.
  const prevResolved = useRef(resolvedNow);
  useEffect(() => {
    if (prevResolved.current === resolvedNow) return;
    prevResolved.current = resolvedNow;
    const s = useApp.getState();
    if (s.basemap === 'light' || s.basemap === 'dark') s.setBasemap(resolvedNow === 'dark' ? 'dark' : 'light');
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

let keepUrlView = !!initialUrl.view && !!initialUrl.selectedId;

/** Loads the geometry of the selected tour or of a shared tour (/s/:id). */
function useTrackLoading() {
  const s = useApp();
  const hasTrack = !!s.selectedId && s.tracks.some((x) => x.id === s.selectedId);
  useEffect(() => {
    if (!s.selectedId || !s.user) return;
    const t = s.tracks.find((x) => x.id === s.selectedId);
    if (!t) return;
    let alive = true;
    // After a reload the map keeps the view from the URL instead of jumping to the tour
    if (keepUrlView && t.id === initialUrl.selectedId) keepUrlView = false; else flyToBounds(t.bbox);
    loadGeometry(t.ownerUid ?? s.user.uid, t.id)
      .then((pts) => { if (alive && useApp.getState().selectedId === t.id) s.setSelectedPoints(pts); })
      .catch((e) => toast({ kind: 'error', text: friendlyError(e, 'Die Tour konnte nicht geladen werden.') }));
    return () => { alive = false; };
  }, [s.selectedId, s.user?.uid, hasTrack]); // eslint-disable-line react-hooks/exhaustive-deps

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
        if (r) document.title = `${r.share.name} | firno`;
      })
      .catch((e) => {
        if (!alive) return;
        const code = (e as { code?: string }).code;
        if (code === 'permission-denied' || code === 'not-found') s.setShared({ id: shareId, share: null, points: [] });
        else { toast({ kind: 'error', text: friendlyError(e, 'Die geteilte Tour konnte nicht geladen werden.') }); s.setShared({ id: shareId, share: null, points: [] }); }
      });
    return () => { alive = false; document.title = HOME_META.title; };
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

    // Drag & drop GPX files anywhere onto the page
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
      st().openDialog({ type: 'import', files, kind: st().tab === 'tours' ? 'track' : st().tab === 'plan' ? 'plan' : undefined });
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);

    // Keyboard shortcuts
    const key = (e: KeyboardEvent) => {
      const s = st();
      const el = e.target as HTMLElement;
      if (el.closest('input, textarea, select, [contenteditable="true"]')) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && s.tab === 'plan') { e.preventDefault(); undoPlan(); return; }
      if (e.ctrlKey || e.metaKey || e.altKey || s.dialog) return;
      const k = e.key;
      if (k === '1') s.setTab('map');
      else if (k === '2') s.setTab('tours');
      else if (k === '3') s.setTab('plan');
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
    case 'story': return <StoryDialog />;
    case 'emergency': return <EmergencyDialog lat={d.lat} lon={d.lon} />;
    case 'avalanche': return <AvalancheDialog regionId={d.regionId} bulletin={d.bulletin} />;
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
  const P = path === '/konto' ? AccountPage : path === '/impressum' ? LegalNoticePage : path === '/datenschutz' ? PrivacyPage
    : path === '/quellen' ? SourcesPage : path === '/hilfe' ? HelpPage : null;
  if (!P) return null;
  return <Suspense fallback={<div className="loader"><Spinner size={28} label="Seite wird geladen" /></div>}><P /></Suspense>;
}

/** Title, description, canonical URL and robots hint of the current page (same values as the prerendered HTML). */
function useHeadMeta(path: string) {
  useEffect(() => {
    if (path.startsWith('/s/')) return; // shared tours set their own title
    const m = metaFor(path);
    const known = path in PAGE_META;
    document.title = m.title;
    const set = (sel: string, attr: string, v: string | null) => {
      let el = document.head.querySelector(sel);
      if (v == null) { el?.remove(); return; }
      if (!el) { el = document.createElement(sel.startsWith('link') ? 'link' : 'meta'); const [, k, val] = /\[(\w+)="([^"]+)"\]/.exec(sel)!; el.setAttribute(k, val); document.head.appendChild(el); }
      el.setAttribute(attr, v);
    };
    set('meta[name="description"]', 'content', m.description);
    set('link[rel="canonical"]', 'href', `${SITE}${known ? path : '/'}`);
    set('meta[name="robots"]', 'content', m.noindex ? 'noindex, follow' : null);
  }, [path]);
}

let started = false;

/** Own component: useTrackLoading reads the whole store, so it must not re-render App (and with it every child) on each change. */
function TrackLoader() { useTrackLoading(); return null; }

export function App() {
  useTheme();
  useAvalanche();
  usePrefetch();
  const drag = useGlobalEvents();
  const path = useApp((s) => s.path);
  const online = useApp((s) => s.online);
  const fullscreen = useApp((s) => s.fullscreen);
  useHeadMeta(path);
  useEffect(() => { if (!started) { started = true; startAuth(); startUrlSync(); } }, []);

  return (
    <ErrorBoundary>
      <TrackLoader />
      <div className={`app${fullscreen ? ' fs' : ''}`}>
        <Topbar />
        <div className="main">
          <MapView />
          <Sidebar />
          <MapStyleSwitcher />
          <StatusCards />
          {/* Phones: the logo sits small in the map's corner, the header belongs to the search */}
          <button type="button" className="map-brand" onClick={() => useApp.getState().navigate('/')} aria-label="firno, zur Karte"><Mark size={16} /><Wordmark xHeight={7} /></button>
          <FirstRunNote />
          <Suspense fallback={null}><BottomProfile /></Suspense>
          {!online && <div className="offline" role="status"><WifiOff size={16} /> Offline. Touren, Offline-Karten und zuletzt geladene Berichte bleiben verfügbar.</div>}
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
