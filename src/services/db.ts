// Firestore-Zugriff: Touren, Pläne, Freigaben, Profil.
// Das Firebase-SDK wird erst bei Bedarf geladen (siehe ./fb) – jede Funktion holt es sich per `await fb()`.
import { fb, lazySubscribe } from './fb';
import { decodeTrack, encodeTrack } from '../lib/codec';
import type { BBox, TrackPoint } from '../lib/geo';
import type { BinAgg, TrackStats } from '../lib/analysis';
import type { Activity, Condition } from '../lib/model';

export type MarkerType = 'hinweis' | 'gefahr' | 'aussicht' | 'pause' | 'huette' | 'parkplatz' | 'wasser' | 'foto';
export const MARKER_TYPES: Record<MarkerType, { label: string; color: string }> = {
  hinweis: { label: 'Hinweis', color: '#3b5bdb' },
  gefahr: { label: 'Gefahrenstelle', color: '#e03131' },
  aussicht: { label: 'Aussicht', color: '#0c8599' },
  pause: { label: 'Rastplatz', color: '#5c940d' },
  huette: { label: 'Hütte / Einkehr', color: '#a0522d' },
  parkplatz: { label: 'Parkplatz', color: '#495057' },
  wasser: { label: 'Wasser', color: '#1c7ed6' },
  foto: { label: 'Fotospot', color: '#ae3ec9' },
};

export interface Marker { id: string; lat: number; lon: number; ele: number | null; d: number; type: MarkerType; note: string; createdAt: number }

export interface DayConditions {
  weather?: { code: number | null; tmax: number | null; tmin: number | null; snow: number | null; snowDepth: number | null; wind: number | null; precip: number | null };
  avalanche?: { regionId: string; regionName: string; level: number; problems: string[] } | null;
  status: 'pending' | 'done' | 'error';
  updatedAt?: number;
}

export interface PlanInfo { startTime: string; buffer: number; predicted: { total: number; low: number; high: number; moving: number } | null; profile?: string; waypoints?: { lat: number; lon: number }[]; /** umgangene Stellen (Winterrouting) */ avoid?: { lat: number; lon: number; r: number }[] }

export interface TrackDoc {
  id: string;
  kind: 'track' | 'plan';
  name: string;
  date: string; // YYYY-MM-DD
  condition: Condition;
  activity: Activity;
  stats: TrackStats;
  bins: BinAgg[] | null;
  preview: string; // kodierte Vorschau-Linie
  bbox: BBox;
  start: { lat: number; lon: number };
  markers: Marker[];
  notes: string;
  shareId: string | null;
  source: string;
  pointCount: number;
  excludeFromModel?: boolean;
  conditions?: DayConditions;
  plan?: PlanInfo;
  /** Uhrzeiten im Freigabe-Link mitteilen (die Cloud Function hält den Link damit aktuell) */
  shareTimes?: boolean;
  /** Gemeinsam bearbeiten: Personen mit Bearbeitungsrecht (uid) und ihre Anzeigenamen */
  editors?: string[];
  editorNames?: Record<string, string>;
  /** Geheimer Teil des Bearbeiten-Links; null = Bearbeiten-Link deaktiviert */
  editToken?: string | null;
  joinToken?: string;
  /** Anzeigename der Besitzerin/des Besitzers – für „Geteilt von …“ bei Bearbeiter:innen */
  ownerName?: string;
  createdAt: number;
  updatedAt: number;
  /** Nur im Client: wem die Tour gehört (Pfad users/{ownerUid}/tracks) */
  ownerUid?: string;
}

/** Gehört die Tour jemand anderem (mir zum Bearbeiten freigegeben)? */
export const isSharedIn = (t: Pick<TrackDoc, 'ownerUid'>, uid: string | undefined) => !!t.ownerUid && !!uid && t.ownerUid !== uid;
/** Pfad-Besitzer einer Tour – für alle Schreib-/Lesezugriffe */
export const ownerOf = (t: Pick<TrackDoc, 'ownerUid'> | undefined, uid: string) => t?.ownerUid ?? uid;

export interface ShareDoc {
  ownerUid: string; ownerName: string; trackId: string; name: string; date: string; kind: 'track' | 'plan';
  condition: Condition; activity: Activity; stats: TrackStats; markers: Marker[]; points: string; notes: string; createdAt: number; plan?: PlanInfo;
}

export interface UserSettings { theme: 'system' | 'light' | 'dark'; defaultStart: string; defaultActivity: Activity; defaultCondition: Condition }
export interface Profile { displayName: string; settings: UserSettings; status: 'active' | 'paused'; createdAt: number; updatedAt: number; pausedAt?: number | null }

export const DEFAULT_SETTINGS: UserSettings = { theme: 'light', defaultStart: '08:30', defaultActivity: 'wandern', defaultCondition: 'winterweg' };

type FB = Awaited<ReturnType<typeof fb>>;
const tracksCol = (f: FB, uid: string) => f.collection(f.db, 'users', uid, 'tracks');
const geoDoc = (f: FB, uid: string, id: string) => f.doc(f.db, 'users', uid, 'tracks', id, 'data', 'geo');
type Unsubscribe = () => void;

export function subscribeTracks(uid: string, onData: (t: TrackDoc[], fromCache: boolean) => void, onErr: (e: unknown) => void): Unsubscribe {
  return lazySubscribe((f) => f.onSnapshot(f.query(tracksCol(f, uid), f.orderBy('date', 'desc')), { includeMetadataChanges: false }, (snap) => {
    onData(snap.docs.map((d) => ({ ...(d.data() as Omit<TrackDoc, 'id'>), id: d.id, ownerUid: uid })), snap.metadata.fromCache);
  }, onErr));
}

/** Touren anderer, die mir zum Bearbeiten freigegeben wurden (Sammlungsgruppen-Abfrage über alle Touren-Sammlungen). */
export function subscribeSharedTracks(uid: string, onData: (t: TrackDoc[]) => void, onErr: (e: unknown) => void): Unsubscribe {
  return lazySubscribe((f) => f.onSnapshot(f.query(f.collectionGroup(f.db, 'tracks'), f.where('editors', 'array-contains', uid)), (snap) => {
    onData(snap.docs.map((d) => ({ ...(d.data() as Omit<TrackDoc, 'id'>), id: d.id, ownerUid: d.ref.parent.parent!.id })));
  }, onErr));
}

// ---------- Gemeinsam bearbeiten ----------
/** Bearbeiten-Link aktivieren bzw. erneuern (alter Link wird ungültig; bestehende Bearbeiter:innen bleiben). */
export async function createEditToken(uid: string, ownerName: string, t: TrackDoc): Promise<string> {
  const f = await fb();
  const token = randomId(20);
  await f.updateDoc(f.doc(tracksCol(f, uid), t.id), { editToken: token, ownerName, updatedAt: Date.now() });
  return token;
}
export async function disableEditToken(uid: string, t: TrackDoc) {
  const f = await fb();
  await f.updateDoc(f.doc(tracksCol(f, uid), t.id), { editToken: null, updatedAt: Date.now() });
}
export async function removeEditor(ownerUid: string, trackId: string, editorUid: string) {
  const f = await fb();
  await f.updateDoc(f.doc(tracksCol(f, ownerUid), trackId), { editors: f.arrayRemove(editorUid), [`editorNames.${editorUid}`]: f.deleteField() });
}
/** Über einen Bearbeiten-Link beitreten – die Regeln prüfen den Token gegen editToken der Tour. */
export async function joinAsEditor(ownerUid: string, trackId: string, token: string, uid: string, name: string) {
  const f = await fb();
  await f.updateDoc(f.doc(tracksCol(f, ownerUid), trackId), { editors: f.arrayUnion(uid), [`editorNames.${uid}`]: name.slice(0, 60) || 'firno-Nutzer:in', joinToken: token });
}

/** Entfernt undefined-Werte (Firestore lehnt sie ab). */
function clean<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

export async function createTrack(uid: string, meta: Omit<TrackDoc, 'id' | 'createdAt' | 'updatedAt'>, points: TrackPoint[]): Promise<string> {
  const f = await fb();
  const ref = f.doc(tracksCol(f, uid));
  const now = Date.now();
  const batch = f.writeBatch(f.db);
  batch.set(ref, clean({ ...meta, createdAt: now, updatedAt: now }));
  batch.set(geoDoc(f, uid, ref.id), { points: encodeTrack(points), v: 1 });
  await batch.commit();
  geoCache.set(`${uid}/${ref.id}`, points);
  return ref.id;
}

export async function replaceGeometry(uid: string, id: string, meta: Partial<TrackDoc>, points: TrackPoint[]) {
  const f = await fb();
  const batch = f.writeBatch(f.db);
  batch.update(f.doc(tracksCol(f, uid), id), clean({ ...meta, updatedAt: Date.now() }));
  batch.set(geoDoc(f, uid, id), { points: encodeTrack(points), v: 1 });
  await batch.commit();
  geoCache.set(`${uid}/${id}`, points);
}

export async function updateTrack(uid: string, id: string, patch: Partial<TrackDoc>) {
  const f = await fb();
  await f.updateDoc(f.doc(tracksCol(f, uid), id), clean({ ...patch, updatedAt: Date.now() }));
}

const geoCache = new Map<string, TrackPoint[]>();
export async function loadGeometry(uid: string, id: string): Promise<TrackPoint[]> {
  const key = `${uid}/${id}`;
  const hit = geoCache.get(key);
  if (hit) return hit;
  const f = await fb();
  const snap = await f.getDoc(geoDoc(f, uid, id));
  if (!snap.exists()) throw new Error('Die Geometrie dieser Tour wurde nicht gefunden.');
  const pts = decodeTrack(String(snap.data().points));
  geoCache.set(key, pts);
  if (geoCache.size > 40) geoCache.delete(geoCache.keys().next().value!);
  return pts;
}

export async function deleteTrack(uid: string, t: TrackDoc) {
  const f = await fb();
  const batch = f.writeBatch(f.db);
  batch.delete(geoDoc(f, uid, t.id));
  batch.delete(f.doc(tracksCol(f, uid), t.id));
  if (t.shareId) batch.delete(f.doc(f.db, 'shares', t.shareId));
  await batch.commit();
  geoCache.delete(`${uid}/${t.id}`);
}

function randomId(len = 10) {
  const a = 'abcdefghijkmnopqrstuvwxyz23456789';
  const r = crypto.getRandomValues(new Uint8Array(len));
  return Array.from(r, (x) => a[x % a.length]).join('');
}

export async function shareTrack(uid: string, ownerName: string, t: TrackDoc, points: TrackPoint[], withTimes: boolean): Promise<string> {
  const f = await fb();
  const id = t.shareId ?? randomId();
  const pts = withTimes ? points : points.map((p) => ({ ...p, t: null }));
  const share: ShareDoc = {
    ownerUid: uid, ownerName, trackId: t.id, name: t.name, date: t.date, kind: t.kind, condition: t.condition, activity: t.activity,
    stats: t.stats, markers: t.markers, points: encodeTrack(pts), notes: t.notes ?? '', createdAt: Date.now(), plan: t.plan,
  };
  const batch = f.writeBatch(f.db);
  batch.set(f.doc(f.db, 'shares', id), clean(share));
  batch.update(f.doc(tracksCol(f, uid), t.id), { shareId: id, shareTimes: withTimes, updatedAt: Date.now() });
  await batch.commit();
  return id;
}

export async function unshareTrack(uid: string, t: TrackDoc) {
  const f = await fb();
  if (!t.shareId) return;
  const batch = f.writeBatch(f.db);
  batch.delete(f.doc(f.db, 'shares', t.shareId));
  batch.update(f.doc(tracksCol(f, uid), t.id), { shareId: null, updatedAt: Date.now() });
  await batch.commit();
}

export async function loadShare(id: string): Promise<{ share: ShareDoc; points: TrackPoint[] } | null> {
  const f = await fb();
  const snap = await f.getDoc(f.doc(f.db, 'shares', id));
  if (!snap.exists()) return null;
  const share = snap.data() as ShareDoc;
  return { share, points: decodeTrack(share.points) };
}

// ---------- Profil ----------
export async function loadProfile(uid: string, fallbackName: string): Promise<Profile> {
  const f = await fb();
  const ref = f.doc(f.db, 'users', uid);
  const snap = await f.getDoc(ref);
  if (snap.exists()) {
    const p = snap.data() as Partial<Profile>;
    return { displayName: p.displayName ?? fallbackName, settings: { ...DEFAULT_SETTINGS, ...(p.settings ?? {}) }, status: p.status ?? 'active', createdAt: p.createdAt ?? Date.now(), updatedAt: p.updatedAt ?? Date.now(), pausedAt: p.pausedAt ?? null };
  }
  const p: Profile = { displayName: fallbackName, settings: DEFAULT_SETTINGS, status: 'active', createdAt: Date.now(), updatedAt: Date.now() };
  await f.setDoc(ref, p);
  return p;
}

export async function saveProfile(uid: string, patch: Partial<Profile>) {
  const f = await fb();
  await f.setDoc(f.doc(f.db, 'users', uid), clean({ ...patch, updatedAt: Date.now() }), { merge: true });
}

/** Konto pausieren: alle Freigaben beenden, Status „paused“. Daten bleiben erhalten. */
export async function pauseAccount(uid: string, tracks: TrackDoc[]) {
  const f = await fb();
  const shares = await f.getDocs(f.query(f.collection(f.db, 'shares'), f.where('ownerUid', '==', uid)));
  const batch = f.writeBatch(f.db);
  shares.forEach((s) => batch.delete(s.ref));
  for (const t of tracks) if (t.shareId) batch.update(f.doc(tracksCol(f, uid), t.id), { shareId: null });
  batch.set(f.doc(f.db, 'users', uid), { status: 'paused', pausedAt: Date.now(), updatedAt: Date.now() }, { merge: true });
  await batch.commit();
}

/** Konto endgültig löschen – bevorzugt serverseitig (löscht auch das Login). */
export async function deleteAccountEverywhere(uid: string, tracks: TrackDoc[]): Promise<'server' | 'client'> {
  const f = await fb();
  try {
    await f.httpsCallable(f.functions, 'deleteAccount')({});
    return 'server';
  } catch (e) {
    const code = (e as { code?: string }).code ?? '';
    if (!['functions/not-found', 'functions/unavailable', 'functions/internal'].includes(code)) throw e;
  }
  // Fallback ohne Function: Daten im Browser löschen; Login löscht der Aufrufer (deleteUser).
  const shares = await f.getDocs(f.query(f.collection(f.db, 'shares'), f.where('ownerUid', '==', uid)));
  for (const s of shares.docs) await f.deleteDoc(s.ref);
  for (const t of tracks) {
    await f.deleteDoc(geoDoc(f, uid, t.id)).catch(() => {});
    await f.deleteDoc(f.doc(tracksCol(f, uid), t.id));
  }
  await f.deleteDoc(f.doc(f.db, 'users', uid));
  return 'client';
}
