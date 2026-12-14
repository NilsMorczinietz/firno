import { create } from 'zustand';
import type { TrackDoc, Profile, ShareDoc } from '../services/db';
import type { TrackPoint } from '../lib/geo';
import type { Activity, Condition } from '../lib/model';
import type { AvalancheReport, RegionBulletin } from '../services/avalanche';
import type { SatMode, SatDate } from '../services/satellite';
import type { WxLayer, WxCaps } from '../services/dwdmaps';
import type { AvoidSpot, RoutingMode } from '../services/places';
import type { PlanRest } from '../lib/pauses';
import { localDateString } from '../lib/sun';
import { initialUrl } from '../lib/urlState';

export type Theme = 'system' | 'light' | 'dark';
export type Tab = 'map' | 'tours' | 'plan';
export type Basemap = 'light' | 'dark' | 'winter' | 'standard' | 'satellite' | 'aerial';
const BASEMAP_IDS: Basemap[] = ['light', 'dark', 'winter', 'standard', 'satellite', 'aerial'];
export type LayerId =
  | 'terrain3d' | 'hillshade' | 'contours' | 'slope' | 'sunshade' | 'forest'
  | 'trails' | 'viaFerrata' | 'paths' | 'roads' | 'transit'
  | 'pistes' | 'lifts' | 'avalanche' | 'risk' | 'incidents' | 'profiles' | 'wildlife' | 'avStructures' | 'avPaths' | 'avTerrain'
  | 'peaks' | 'huts' | 'water' | 'lakes' | 'places'
  | 'weatherSpots' | 'stations'
  | 'satNow' | 'radar' | 'snowFc' | 'webcams'
  | 'emergency' | 'aed'
  | 'myTracks';

export interface AppUser { uid: string; email: string | null; displayName: string | null; photoURL: string | null; emailVerified: boolean; providers: string[] }

export interface Toast { id: number; kind: 'info' | 'success' | 'error' | 'warn'; text: string; action?: { label: string; run: () => void }; ttl?: number }

export type Dialog =
  | { type: 'auth'; mode?: 'login' | 'register' | 'reset'; reason?: string }
  | { type: 'import'; files: File[]; kind?: 'track' | 'plan' }
  | { type: 'export'; source: 'track' | 'plan' | 'share' }
  | { type: 'story' }
  | { type: 'emergency'; lat?: number; lon?: number }
  | { type: 'avalanche'; regionId: string; /** a specific bulletin (e.g. for a planned day) instead of the loaded report */ bulletin?: RegionBulletin }
  | { type: 'marker'; d: number; lat: number; lon: number; ele: number | null; editId?: string }
  | { type: 'confirm'; title: string; text: string; confirmLabel: string; danger?: boolean; requireText?: string; onConfirm: () => Promise<void> | void }
  | { type: 'share' }
  | { type: 'shortcuts' }
  | { type: 'offline'; bbox?: [number, number, number, number]; name?: string };

export interface ImportItem { id: string; fileName: string; name: string; date: string; points: TrackPoint[]; isRoute: boolean; /** done or planned – selectable in the import dialog */ kind: 'track' | 'plan'; hasTime: boolean; condition: Condition; activity: Activity; error?: string; warn?: string; waypoints: { lat: number; lon: number; ele: number | null; name: string; desc?: string }[] }

/** Place info: `name` from the search, `heading` = view direction for the "Ansehen" links */
/** Place info. `ele`: known height of the named place (summit, valley town) – used for title and forecast instead of the terrain model. */
export interface Inspect { lat: number; lon: number; heading?: number; name?: string; ele?: number }

export interface PlanState {
  name: string;
  /** Name not chosen by the user yet: firno names the tour after the peak/hut it leads to */
  nameAuto: boolean;
  waypoints: { lat: number; lon: number }[];
  legs: TrackPoint[][]; // leg i connects waypoint i and i+1
  /** Per leg: drawn freehand as a straight line instead of following paths */
  free: boolean[];
  /** While drawing: new legs follow paths (true) or are drawn freehand (false) */
  snap: boolean;
  routing: RoutingMode;
  /** Spots the router should avoid („Kritische Stellen umgehen“) */
  avoid: AvoidSpot[];
  imported: TrackPoint[] | null; // GPX route instead of a drawn route
  date: string;
  startTime: string;
  condition: Condition;
  activity: Activity;
  buffer: number;
  /** share of short stops set by hand; null = learned from the own tours */
  pauseRatio: number | null;
  /** planned rests (summit, hut …) */
  rests: PlanRest[];
  drawing: boolean;
  busy: boolean;
  error: string | null;
  /** Saved plan being edited by this planning session (null = new plan) */
  savedId: string | null;
  /** Owner of the saved plan, if it is only shared with me for editing */
  savedOwner: string | null;
  /** Unsaved changes */
  dirty: boolean;
}

const LS_KEY = 'firno.ui.v2';
type Persisted = { /** Version of the default layers (2 = avalanche check on; 4 = 2026-12-08 forest and wildlife areas off once, after forest had been forced on with 3) */ defaultsV?: number; layers: Record<LayerId, boolean>; basemap: Basemap; theme: Theme; exaggeration: number; /** Elevation profile at the bottom expanded */ profileOpen?: boolean; view?: { center: [number, number]; zoom: number; pitch: number; bearing: number } };

/** On first visit: light theme (regardless of the system setting). */
export const DEFAULT_THEME: Theme = 'light';

/** Layers enabled on first visit; after that the saved selection applies. */
export const DEFAULT_LAYERS: Record<LayerId, boolean> = {
  terrain3d: false, hillshade: true, contours: true, slope: false, sunshade: false, forest: false,
  trails: false, viaFerrata: true, paths: true, roads: true, transit: false,
  pistes: false, lifts: true, avalanche: false, risk: true, incidents: false, profiles: false, wildlife: false, avStructures: true, avPaths: true, avTerrain: false,
  peaks: true, huts: true, water: false, lakes: true, places: true,
  weatherSpots: true, stations: false,
  satNow: false, radar: false, snowFc: false, webcams: false,
  emergency: false, aed: false,
  myTracks: true,
};

function loadPersisted(): Partial<Persisted> {
  try { return JSON.parse(localStorage.getItem(LS_KEY) ?? '{}') as Partial<Persisted>; } catch { return {}; }
}
const persisted = loadPersisted();
/** Base map ids were German before 2026-12-07 (hell/grau/dop); map stored values to the current ids. */
function migrateBasemap(b: string | undefined): Basemap | undefined {
  const legacy: Record<string, Basemap> = { hell: 'light', grau: 'dark', dop: 'aerial' };
  return b ? legacy[b] ?? (b as Basemap) : undefined;
}
/** Default base map matching the theme: light → „Hell“, dark → „Dunkel“ (both fast 2D). */
function resolveTheme(theme: Theme = DEFAULT_THEME): 'light' | 'dark' {
  if (theme === 'light' || theme === 'dark') return theme;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}
export function defaultBasemap(theme?: Theme): Basemap {
  return resolveTheme(theme) === 'dark' ? 'dark' : 'light';
}

function emptyPlan(): PlanState {
  return { name: 'Neue Tour', nameAuto: true, waypoints: [], legs: [], free: [], snap: true, routing: 'winter', avoid: [], imported: null, date: localDateString(), startTime: '08:30', condition: 'winterweg', activity: 'wandern', buffer: 1, pauseRatio: null, rests: [], drawing: false, busy: false, error: null, savedId: null, savedOwner: null, dirty: false };
}

interface AppState {
  path: string;
  navigate: (p: string, replace?: boolean) => void;

  theme: Theme; resolved: 'light' | 'dark';
  setTheme: (t: Theme) => void; setResolved: (r: 'light' | 'dark') => void;

  layers: Record<LayerId, boolean>; basemap: Basemap; exaggeration: number; sunHour: number;
  layerLoading: Partial<Record<LayerId, boolean>>; setLayerLoading: (ids: LayerId[], v: boolean) => void;
  toggleLayer: (id: LayerId, on?: boolean) => void; setLayers: (ids: LayerId[], on: boolean) => void; setBasemap: (b: Basemap) => void; setExaggeration: (v: number) => void; setSunHour: (h: number) => void;
  sat: { mode: SatMode; date: string | null; picked: boolean; dates: SatDate[] | null; opacity: number }; setSat: (p: Partial<AppState['sat']>) => void;
  wx: Record<WxLayer, { t: number | null; caps: WxCaps | null; error?: string | null }>; radarPlaying: boolean;
  setWx: (id: WxLayer, p: Partial<AppState['wx'][WxLayer]>) => void; setRadarPlaying: (v: boolean) => void;

  tab: Tab; setTab: (t: Tab) => void;
  sheet: 'peek' | 'half' | 'full'; setSheet: (s: 'peek' | 'half' | 'full') => void;
  sidebarOpen: boolean; setSidebarOpen: (v: boolean) => void;
  /** Elevation profile at the bottom of the map expanded or collapsed (route stays visible) */
  profileOpen: boolean; setProfileOpen: (v: boolean) => void;
  /** Fullscreen map: header, sidebar, status cards and profile hidden */
  fullscreen: boolean; setFullscreen: (v: boolean) => void;

  user: AppUser | null; authReady: boolean; profile: Profile | null;
  setUser: (u: AppUser | null) => void; setProfile: (p: Profile | null) => void;

  tracks: TrackDoc[]; tracksLoaded: boolean; tracksError: string | null;
  setTracks: (t: TrackDoc[]) => void; setTracksError: (e: string | null) => void;
  selectedId: string | null; select: (id: string | null) => void;
  selectedPoints: TrackPoint[] | null; setSelectedPoints: (p: TrackPoint[] | null) => void;
  shared: { id: string; share: ShareDoc | null; points: TrackPoint[] } | null; setShared: (s: AppState['shared']) => void;
  hoverD: number | null; setHoverD: (d: number | null) => void;
  /** Route sections highlighted from the way summary (profile shading); null = none */
  wayFocus: { from: number; to: number; color: string }[] | null; setWayFocus: (v: { from: number; to: number; color: string }[] | null) => void;
  markMode: boolean; setMarkMode: (v: boolean) => void;

  plan: PlanState; setPlan: (p: Partial<PlanState>) => void; resetPlan: () => void;

  avalanche: AvalancheReport | null; avalancheError: string | null; setAvalanche: (r: AvalancheReport | null, e?: string | null) => void;

  focus: { lat: number; lon: number; zoom: number }; setFocus: (f: { lat: number; lon: number; zoom: number }) => void;
    inspect: Inspect | null; setInspect: (p: Inspect | null) => void;

  dialog: Dialog | null; openDialog: (d: Dialog) => void; closeDialog: () => void;
  toasts: Toast[]; toast: (t: Omit<Toast, 'id'>) => number; dismissToast: (id: number) => void;
  online: boolean; setOnline: (v: boolean) => void;
}

// ---------- Survive a reload: plan in progress (localStorage) and the phone sheet stop (sessionStorage) ----------
const DRAFT_KEY = 'firno:planDraft';
const DRAFT_FIELDS = ['name', 'nameAuto', 'waypoints', 'legs', 'free', 'snap', 'routing', 'avoid', 'imported', 'date', 'startTime', 'condition', 'activity', 'buffer', 'pauseRatio', 'rests', 'savedId', 'savedOwner', 'dirty'] as const;
function loadDraft(): PlanState | null {
  try {
    const d = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? 'null') as Partial<PlanState> | null;
    if (!d || !Array.isArray(d.waypoints) || !Array.isArray(d.legs) || (!d.waypoints.length && !d.imported)) return null;
    if (d.legs.length !== Math.max(0, d.waypoints.length - 1)) return null;
    return { ...emptyPlan(), ...Object.fromEntries(DRAFT_FIELDS.filter((k) => k in d).map((k) => [k, d[k]])), drawing: false, busy: false, error: null };
  } catch { return null; }
}
function saveDraft(p: PlanState) {
  try {
    if (!p.waypoints.length && !p.imported) localStorage.removeItem(DRAFT_KEY);
    else localStorage.setItem(DRAFT_KEY, JSON.stringify(Object.fromEntries(DRAFT_FIELDS.map((k) => [k, p[k]]))));
  } catch { /* quota or private mode: the plan just isn't kept */ }
}
function sessionSheet(): AppState['sheet'] | null {
  try { const v = sessionStorage.getItem('firno:sheet'); return v === 'peek' || v === 'half' || v === 'full' ? v : null; } catch { return null; }
}

let toastId = 1;

export const useApp = create<AppState>((set, get) => ({
  path: location.pathname,
  navigate: (p, replace) => {
    if (p === get().path) return;
    if (replace) history.replaceState(null, '', p); else history.pushState(null, '', p);
    set({ path: p });
  },

  theme: persisted.theme ?? DEFAULT_THEME,
  resolved: resolveTheme(persisted.theme),
  setTheme: (theme) => {
    set({ theme });
    // save immediately (not debounced) so the choice survives a quick reload
    try { localStorage.setItem(LS_KEY, JSON.stringify({ ...loadPersisted(), theme })); } catch { /* private mode */ }
  },
  setResolved: (resolved) => set({ resolved }),

  // Turn new default layers on once for returning visitors too (after that their own choice applies)
  // Layers and base map from the URL (reload, copied link), otherwise the saved selection
  layers: initialUrl.layers
    ? { ...DEFAULT_LAYERS, ...Object.fromEntries(Object.entries(initialUrl.layers).filter(([k]) => k in DEFAULT_LAYERS)), terrain3d: false }
    : { ...DEFAULT_LAYERS, ...(persisted.layers ?? {}), ...((persisted.defaultsV ?? 1) < 2 ? { risk: true } : {}), ...((persisted.defaultsV ?? 1) < 4 ? { forest: false, wildlife: false } : {}), terrain3d: false }, // always start in 2D, even if the last session ended in 3D
  basemap: (initialUrl.basemap && BASEMAP_IDS.includes(initialUrl.basemap as Basemap) ? initialUrl.basemap as Basemap : null) ?? migrateBasemap(persisted.basemap) ?? defaultBasemap(persisted.theme),
  exaggeration: persisted.exaggeration ?? 1.3,
  sunHour: new Date().getHours() + new Date().getMinutes() / 60,
  layerLoading: {},
  setLayerLoading: (ids, v) => set((s) => ({ layerLoading: { ...s.layerLoading, ...Object.fromEntries(ids.map((i) => [i, v])) } })),
  toggleLayer: (id, on) => set((s) => ({ layers: { ...s.layers, [id]: on ?? !s.layers[id] } })),
  setLayers: (ids, on) => set((s) => { const l = { ...s.layers }; for (const i of ids) l[i] = on; return { layers: l }; }),
  setBasemap: (basemap) => set({ basemap }),
  setExaggeration: (exaggeration) => set({ exaggeration }),
  setSunHour: (sunHour) => set({ sunHour }),
  sat: { mode: 'hls', date: null, picked: false, dates: null, opacity: 1 },
  setSat: (p) => set((s) => ({ sat: { ...s.sat, ...p } })),
  wx: { radar: { t: null, caps: null }, snowFc: { t: null, caps: null } }, radarPlaying: false,
  setWx: (id, p) => set((s) => ({ wx: { ...s.wx, [id]: { ...s.wx[id], ...p } } })),
  setRadarPlaying: (radarPlaying) => set({ radarPlaying }),

  tab: initialUrl.tab ?? 'map',
  setTab: (tab) => set({ tab }),
  sheet: sessionSheet() ?? 'peek',
  setSheet: (sheet) => set({ sheet }),
  sidebarOpen: (() => { try { return sessionStorage.getItem('firno:sidebar') !== 'closed'; } catch { return true; } })(),
  setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),
  profileOpen: persisted.profileOpen ?? true,
  setProfileOpen: (profileOpen) => set({ profileOpen }),
  fullscreen: false,
  setFullscreen: (fullscreen) => set({ fullscreen }),

  user: null, authReady: false, profile: null,
  setUser: (user) => set({ user, authReady: true, ...(user ? {} : { tracks: [], tracksLoaded: false, profile: null, selectedId: null, selectedPoints: null }) }),
  setProfile: (profile) => set({ profile }),

  tracks: [], tracksLoaded: false, tracksError: null,
  setTracks: (tracks) => set({ tracks, tracksLoaded: true, tracksError: null }),
  setTracksError: (tracksError) => set({ tracksError, tracksLoaded: true }),
  selectedId: initialUrl.tab && initialUrl.tab !== 'map' ? initialUrl.selectedId : null,
  // Planned tours belong to „Planen“, done ones to „Touren“ – the matching tab opens along with it.
  select: (selectedId) => set((s) => { const t = selectedId ? s.tracks.find((x) => x.id === selectedId) : null; return { selectedId, selectedPoints: null, hoverD: null, markMode: false, ...(t ? { tab: t.kind === 'plan' ? 'plan' as const : 'tours' as const } : {}) }; }),
  selectedPoints: null,
  setSelectedPoints: (selectedPoints) => set({ selectedPoints }),
  shared: null,
  setShared: (shared) => set({ shared }),
  hoverD: null,
  wayFocus: null,
  setWayFocus: (wayFocus) => set({ wayFocus }),
  setHoverD: (hoverD) => set({ hoverD }),
  markMode: false,
  setMarkMode: (markMode) => set({ markMode }),

  plan: loadDraft() ?? emptyPlan(),
  setPlan: (p) => set((s) => ({ plan: { ...s.plan, ...p } })),
  resetPlan: () => set((s) => {
    const condition = s.profile?.settings.defaultCondition ?? 'winterweg';
    // On snow the winter routing is the better default (winter and ski-touring paths, forest roads; no pistes or summer climbs)
    return { plan: { ...emptyPlan(), startTime: s.profile?.settings.defaultStart ?? '08:30', activity: s.profile?.settings.defaultActivity ?? 'wandern', condition, routing: condition === 'schneefrei' ? 'hiking-mountain' : 'winter' } };
  }),

  avalanche: null, avalancheError: null,
  setAvalanche: (avalanche, avalancheError = null) => set({ avalanche, avalancheError }),

  // Map center: saved viewport (otherwise avalanche/warning maps would sit on the Allgäu after a reload until the first move)
  focus: initialUrl.view ? { lat: initialUrl.view.center[1], lon: initialUrl.view.center[0], zoom: initialUrl.view.zoom } : persisted.view ? { lat: persisted.view.center[1], lon: persisted.view.center[0], zoom: persisted.view.zoom } : { lat: 47.27, lon: 11.4, zoom: 11 }, // first visit: Innsbruck at zoom 11 (the avalanche check draws from there)
  setFocus: (focus) => set({ focus }),
  inspect: initialUrl.inspect,
  setInspect: (inspect) => set({ inspect }),

  dialog: null,
  openDialog: (dialog) => set({ dialog }),
  closeDialog: () => set({ dialog: null }),
  toasts: [],
  toast: (t) => {
    const id = toastId++;
    const ttl = t.ttl ?? (t.kind === 'error' ? 9000 : t.action ? 7000 : 4500);
    set((s) => ({ toasts: [...s.toasts.slice(-2), { ...t, id, ttl }] }));
    if (ttl > 0) setTimeout(() => get().dismissToast(id), ttl);
    return id;
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  online: typeof navigator === 'undefined' ? true : navigator.onLine,
  setOnline: (online) => set({ online }),
}));

// Remember UI settings in the browser. Only changes to these fields restart the debounce – otherwise frequent
// store updates (hover, loading states) could postpone saving indefinitely. Flushed when the page is hidden/closed.
let saveTimer: ReturnType<typeof setTimeout> | undefined;
function persistUi() {
  clearTimeout(saveTimer);
  const s = useApp.getState();
  try {
    localStorage.setItem(LS_KEY, JSON.stringify({ ...loadPersisted(), defaultsV: 4, layers: s.layers, basemap: s.basemap, theme: s.theme, exaggeration: s.exaggeration, profileOpen: s.profileOpen } satisfies Partial<Persisted>));
  } catch { /* private mode */ }
}
useApp.subscribe((s, prev) => {
  if (s.layers === prev.layers && s.basemap === prev.basemap && s.theme === prev.theme && s.exaggeration === prev.exaggeration && s.profileOpen === prev.profileOpen) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(persistUi, 300);
});
// Plan draft: saved when routing has finished (placeholder legs are never stored)
let draftTimer: ReturnType<typeof setTimeout> | undefined;
useApp.subscribe((s, prev) => {
  if (s.sheet !== prev.sheet) { try { sessionStorage.setItem('firno:sheet', s.sheet); } catch { /* ignore */ } }
  if (s.sidebarOpen !== prev.sidebarOpen) { try { sessionStorage.setItem('firno:sidebar', s.sidebarOpen ? 'open' : 'closed'); } catch { /* ignore */ } }
  if (s.plan === prev.plan || s.plan.busy) return;
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => { const p = useApp.getState().plan; if (!p.busy) saveDraft(p); }, 400);
});
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => { const p = useApp.getState().plan; if (!p.busy) saveDraft(p); });
  window.addEventListener('pagehide', persistUi);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') persistUi(); });
}

export function saveView(view: Persisted['view']) {
  try { localStorage.setItem(LS_KEY, JSON.stringify({ ...loadPersisted(), view })); } catch { /* ignore */ }
}
export function savedView() { return loadPersisted().view; }
/** Theme chosen by the user on this device (undefined = never chosen). */
export function savedTheme() { return loadPersisted().theme; }


export const toast = (t: Omit<Toast, 'id'>) => useApp.getState().toast(t);
