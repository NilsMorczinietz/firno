import { create } from 'zustand';
import type { TrackDoc, Profile, ShareDoc } from '../services/db';
import type { TrackPoint } from '../lib/geo';
import type { Activity, Condition } from '../lib/model';
import type { AvalancheReport } from '../services/avalanche';
import type { SatMode, SatDate } from '../services/satellite';
import type { WxLayer, WxCaps } from '../services/dwdmaps';
import type { AvoidSpot, RoutingMode } from '../services/places';
import { localDateString } from '../lib/sun';

export type Theme = 'system' | 'light' | 'dark';
export type Tab = 'karte' | 'touren' | 'planen';
export type Basemap = 'hell' | 'grau' | 'winter' | 'standard' | 'satellite' | 'dop';
export type LayerId =
  | 'terrain3d' | 'hillshade' | 'contours' | 'slope' | 'sunshade' | 'forest'
  | 'trails' | 'steige' | 'paths' | 'roads' | 'transit'
  | 'pistes' | 'lifts' | 'avalanche' | 'risk' | 'incidents' | 'profiles' | 'wildlife'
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
  | { type: 'emergency'; lat?: number; lon?: number }
  | { type: 'avalanche'; regionId: string }
  | { type: 'marker'; d: number; lat: number; lon: number; ele: number | null; editId?: string }
  | { type: 'confirm'; title: string; text: string; confirmLabel: string; danger?: boolean; requireText?: string; onConfirm: () => Promise<void> | void }
  | { type: 'share' }
  | { type: 'shortcuts' }
  | { type: 'offline'; bbox?: [number, number, number, number]; name?: string };

export interface ImportItem { id: string; fileName: string; name: string; date: string; points: TrackPoint[]; isRoute: boolean; /** gemacht oder geplant – im Import-Dialog wählbar */ kind: 'track' | 'plan'; hasTime: boolean; condition: Condition; activity: Activity; error?: string; warn?: string; waypoints: { lat: number; lon: number; ele: number | null; name: string; desc?: string }[] }

export interface PlanState {
  name: string;
  waypoints: { lat: number; lon: number }[];
  legs: TrackPoint[][]; // Abschnitt i verbindet waypoint i und i+1
  routing: RoutingMode;
  /** Stellen, die der Router umgehen soll („Kritische Stellen umgehen“) */
  avoid: AvoidSpot[];
  imported: TrackPoint[] | null; // GPX-Route statt gezeichneter Route
  date: string;
  startTime: string;
  condition: Condition;
  activity: Activity;
  buffer: number;
  drawing: boolean;
  busy: boolean;
  error: string | null;
  /** Gespeicherter Plan, den diese Planung bearbeitet (null = neuer Plan) */
  savedId: string | null;
  /** Besitzer:in des gespeicherten Plans, falls er mir nur zum Bearbeiten freigegeben ist */
  savedOwner: string | null;
  /** Ungespeicherte Änderungen */
  dirty: boolean;
}

const LS_KEY = 'firno.ui.v2';
type Persisted = { /** Stand der Standard-Ebenen (2 = Lawinen-Check, 3 = Wald standardmäßig an, 07.12.2026) */ defaultsV?: number; layers: Record<LayerId, boolean>; basemap: Basemap; theme: Theme; exaggeration: number; /** Höhenprofil unten aufgeklappt */ profileOpen?: boolean; view?: { center: [number, number]; zoom: number; pitch: number; bearing: number } };

/** Beim ersten Öffnen: helles Design (unabhängig von der System-Einstellung). */
export const DEFAULT_THEME: Theme = 'light';

/** Beim ersten Öffnen eingeschaltete Ebenen; danach gilt die gespeicherte Auswahl. */
export const DEFAULT_LAYERS: Record<LayerId, boolean> = {
  terrain3d: false, hillshade: false, contours: true, slope: false, sunshade: false, forest: true,
  trails: false, steige: true, paths: true, roads: true, transit: false,
  pistes: false, lifts: true, avalanche: false, risk: true, incidents: false, profiles: false, wildlife: true,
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
/** Standardkarte passend zum Design: hell → „Hell“, dunkel → „Dunkel“ (beides schnelles 2D). */
function resolveTheme(theme: Theme = DEFAULT_THEME): 'light' | 'dark' {
  if (theme === 'light' || theme === 'dark') return theme;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}
export function defaultBasemap(theme?: Theme): Basemap {
  return resolveTheme(theme) === 'dark' ? 'grau' : 'hell';
}

function emptyPlan(): PlanState {
  return { name: 'Neue Tour', waypoints: [], legs: [], routing: 'hiking-mountain', avoid: [], imported: null, date: localDateString(), startTime: '08:30', condition: 'winterweg', activity: 'wandern', buffer: 1, drawing: false, busy: false, error: null, savedId: null, savedOwner: null, dirty: false };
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
  /** Höhenprofil unten auf der Karte auf- oder zugeklappt (Route bleibt sichtbar) */
  profileOpen: boolean; setProfileOpen: (v: boolean) => void;
  /** Karte im Vollbild: Kopfleiste, Seitenleiste, Statuskarten und Profil ausgeblendet */
  fullscreen: boolean; setFullscreen: (v: boolean) => void;

  user: AppUser | null; authReady: boolean; profile: Profile | null;
  setUser: (u: AppUser | null) => void; setProfile: (p: Profile | null) => void;

  tracks: TrackDoc[]; tracksLoaded: boolean; tracksError: string | null;
  setTracks: (t: TrackDoc[]) => void; setTracksError: (e: string | null) => void;
  selectedId: string | null; select: (id: string | null) => void;
  selectedPoints: TrackPoint[] | null; setSelectedPoints: (p: TrackPoint[] | null) => void;
  shared: { id: string; share: ShareDoc | null; points: TrackPoint[] } | null; setShared: (s: AppState['shared']) => void;
  hoverD: number | null; setHoverD: (d: number | null) => void;
  markMode: boolean; setMarkMode: (v: boolean) => void;

  plan: PlanState; setPlan: (p: Partial<PlanState>) => void; resetPlan: () => void;

  avalanche: AvalancheReport | null; avalancheError: string | null; setAvalanche: (r: AvalancheReport | null, e?: string | null) => void;

  focus: { lat: number; lon: number; zoom: number }; setFocus: (f: { lat: number; lon: number; zoom: number }) => void;
  inspect: { lat: number; lon: number } | null; setInspect: (p: { lat: number; lon: number } | null) => void;

  dialog: Dialog | null; openDialog: (d: Dialog) => void; closeDialog: () => void;
  toasts: Toast[]; toast: (t: Omit<Toast, 'id'>) => number; dismissToast: (id: number) => void;
  online: boolean; setOnline: (v: boolean) => void;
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
    // sofort sichern (nicht erst verzögert), damit die Wahl ein schnelles Neuladen übersteht
    try { localStorage.setItem(LS_KEY, JSON.stringify({ ...loadPersisted(), theme })); } catch { /* privat-Modus */ }
  },
  setResolved: (resolved) => set({ resolved }),

  // Neue Standard-Ebenen einmalig auch für wiederkehrende Besucher einschalten (danach gilt ihre eigene Wahl)
  layers: { ...DEFAULT_LAYERS, ...(persisted.layers ?? {}), ...((persisted.defaultsV ?? 1) < 2 ? { risk: true } : {}), ...((persisted.defaultsV ?? 1) < 3 ? { forest: true } : {}) },
  basemap: persisted.basemap ?? defaultBasemap(persisted.theme),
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

  tab: 'karte',
  setTab: (tab) => set({ tab }),
  sheet: 'peek',
  setSheet: (sheet) => set({ sheet }),
  sidebarOpen: true,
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
  selectedId: null,
  // Geplante Touren gehören zu „Planen“, gemachte zu „Touren“ – der passende Reiter öffnet sich mit.
  select: (selectedId) => set((s) => { const t = selectedId ? s.tracks.find((x) => x.id === selectedId) : null; return { selectedId, selectedPoints: null, hoverD: null, markMode: false, ...(t ? { tab: t.kind === 'plan' ? 'planen' as const : 'touren' as const } : {}) }; }),
  selectedPoints: null,
  setSelectedPoints: (selectedPoints) => set({ selectedPoints }),
  shared: null,
  setShared: (shared) => set({ shared }),
  hoverD: null,
  setHoverD: (hoverD) => set({ hoverD }),
  markMode: false,
  setMarkMode: (markMode) => set({ markMode }),

  plan: emptyPlan(),
  setPlan: (p) => set((s) => ({ plan: { ...s.plan, ...p } })),
  resetPlan: () => set((s) => ({ plan: { ...emptyPlan(), startTime: s.profile?.settings.defaultStart ?? '08:30', activity: s.profile?.settings.defaultActivity ?? 'wandern', condition: s.profile?.settings.defaultCondition ?? 'winterweg' } })),

  avalanche: null, avalancheError: null,
  setAvalanche: (avalanche, avalancheError = null) => set({ avalanche, avalancheError }),

  // Kartenmitte: gespeicherter Ausschnitt (sonst stünden Lawinen-/Warnkarten nach dem Neuladen bis zur ersten Bewegung auf dem Allgäu)
  focus: persisted.view ? { lat: persisted.view.center[1], lon: persisted.view.center[0], zoom: persisted.view.zoom } : { lat: 47.45, lon: 10.3, zoom: 10 },
  setFocus: (focus) => set({ focus }),
  inspect: null,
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

// UI-Einstellungen im Browser merken
let saveTimer: ReturnType<typeof setTimeout> | undefined;
useApp.subscribe((s) => {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      const prev = loadPersisted();
      localStorage.setItem(LS_KEY, JSON.stringify({ ...prev, defaultsV: 3, layers: s.layers, basemap: s.basemap, theme: s.theme, exaggeration: s.exaggeration, profileOpen: s.profileOpen } satisfies Partial<Persisted>));
    } catch { /* privat-Modus */ }
  }, 300);
});

export function saveView(view: Persisted['view']) {
  try { localStorage.setItem(LS_KEY, JSON.stringify({ ...loadPersisted(), view })); } catch { /* ignorieren */ }
}
export function savedView() { return loadPersisted().view; }
/** Vom Nutzer auf diesem Gerät gewähltes Design (undefined = noch nie gewählt). */
export function savedTheme() { return loadPersisted().theme; }

window.addEventListener('popstate', () => useApp.setState({ path: location.pathname }));

export const toast = (t: Omit<Toast, 'id'>) => useApp.getState().toast(t);
