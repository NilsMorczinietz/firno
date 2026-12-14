// Firestore access: tours, plans, shares, profile.
// The Firebase SDK is only loaded on demand (see ./fb) – each operation runs through authed()/resilient() below.
import { fb } from './fb';
import { isAuthError, sleep } from '../lib/net';
import { decodeTrack, encodeTrack } from '../lib/codec';
import { decodeWays, encodeWays } from '../lib/ways';
import type { BBox, TrackPoint } from '../lib/geo';
import type { BinAgg, TrackStats } from '../lib/analysis';
import type { Activity, Condition } from '../lib/model';
import type { PlanRest } from '../lib/pauses';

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

export interface PlanInfo { startTime: string; buffer: number; predicted: { total: number; low: number; high: number; moving: number } | null; /** share of short stops set by hand (missing = learned) */ pauseRatio?: number; /** planned rests */ rests?: PlanRest[]; profile?: string; waypoints?: { lat: number; lon: number }[]; /** avoided spots (winter routing) */ avoid?: { lat: number; lon: number; r: number }[]; /** per leg: drawn freehand */ free?: boolean[] }

export interface TrackDoc {
  id: string;
  kind: 'track' | 'plan';
  name: string;
  date: string; // YYYY-MM-DD
  condition: Condition;
  activity: Activity;
  stats: TrackStats;
  bins: BinAgg[] | null;
  preview: string; // encoded preview line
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
  /** Include clock times in the share link (the Cloud Function keeps the link up to date with them) */
  shareTimes?: boolean;
  /** Collaborative editing: people with edit rights (uid) and their display names */
  editors?: string[];
  editorNames?: Record<string, string>;
  /** Secret part of the edit link; null = edit link disabled */
  editToken?: string | null;
  joinToken?: string;
  /** Display name of the owner – for "Geteilt von …" shown to editors */
  ownerName?: string;
  createdAt: number;
  updatedAt: number;
  /** Client only: who owns the tour (path users/{ownerUid}/tracks) */
  ownerUid?: string;
}

/** Does the tour belong to someone else (shared with me for editing)? */
export const isSharedIn = (t: Pick<TrackDoc, 'ownerUid'>, uid: string | undefined) => !!t.ownerUid && !!uid && t.ownerUid !== uid;
/** Path owner of a tour – for all read/write access */
export const ownerOf = (t: Pick<TrackDoc, 'ownerUid'> | undefined, uid: string) => t?.ownerUid ?? uid;

export interface ShareDoc {
  ownerUid: string; ownerName: string; trackId: string; name: string; date: string; kind: 'track' | 'plan';
  condition: Condition; activity: Activity; stats: TrackStats; markers: Marker[]; points: string; notes: string; createdAt: number; plan?: PlanInfo;
  /** way codes of a planned route (run-length, src/lib/ways.ts) */
  ways?: string;
}

export interface UserSettings { theme: 'system' | 'light' | 'dark'; defaultStart: string; defaultActivity: Activity; defaultCondition: Condition }
export interface Profile { displayName: string; settings: UserSettings; status: 'active' | 'paused'; createdAt: number; updatedAt: number; pausedAt?: number | null }

export const DEFAULT_SETTINGS: UserSettings = { theme: 'light', defaultStart: '08:30', defaultActivity: 'wandern', defaultCondition: 'winterweg' };

const tracksCol = (f: FB, uid: string) => f.collection(f.db, 'users', uid, 'tracks');
const geoDoc = (f: FB, uid: string, id: string) => f.doc(f.db, 'users', uid, 'tracks', id, 'data', 'geo');
type Unsubscribe = () => void;

type FB = Awaited<ReturnType<typeof fb>>;

/** Run a Firestore operation once the auth state is known. A permission-denied right after signing in or switching
 *  tabs is usually a token the backend has not seen yet: refresh it and try once more before reporting the error.
 *  (Retrying is safe – a rejected write did not happen; batches are rebuilt by `op`.) */
async function authed<T>(op: (f: FB) => Promise<T>): Promise<T> {
  const f = await fb();
  await f.auth.authStateReady();
  try {
    return await op(f);
  } catch (e) {
    const u = f.auth.currentUser;
    if (!isAuthError(e) || !u) throw e;
    await u.getIdToken(true).catch(() => {});
    await sleep(600);
    return op(f);
  }
}

/** A Firestore listener that survives auth hiccups: on permission-denied/unauthenticated while the same person is
 *  still signed in, refresh the token and listen again (with backoff). Only repeated failures reach `onErr`. */
function resilient<T>(uid: string, listen: (f: FB, onData: (v: T) => void, onErr: (e: unknown) => void) => Unsubscribe,
  onData: (v: T) => void, onErr: (e: unknown) => void): Unsubscribe {
  const delays = [400, 1500, 5000, 15000];
  let tries = 0, dead = false, stop: Unsubscribe | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const run = (f: FB) => {
    stop = listen(f, (v) => { tries = 0; onData(v); }, (e) => {
      stop = null; // a listener is finished after an error
      if (dead) return;
      const u = f.auth.currentUser;
      if (!u || u.uid !== uid) return; // signed out or switched – the auth listener cleans up
      if (isAuthError(e) && tries < delays.length) {
        timer = setTimeout(() => void u.getIdToken(true).catch(() => {}).then(() => { if (!dead) run(f); }), delays[tries++]);
        return;
      }
      onErr(e);
    });
  };
  void fb().then(async (f) => { await f.auth.authStateReady(); if (!dead) run(f); });
  return () => { dead = true; clearTimeout(timer); stop?.(); };
}

export function subscribeTracks(uid: string, onData: (t: TrackDoc[]) => void, onErr: (e: unknown) => void): Unsubscribe {
  return resilient<TrackDoc[]>(uid, (f, next, fail) => f.onSnapshot(f.query(tracksCol(f, uid), f.orderBy('date', 'desc')), (snap) => {
    next(snap.docs.map((d) => ({ ...(d.data() as Omit<TrackDoc, 'id'>), id: d.id, ownerUid: uid })));
  }, fail), onData, onErr);
}

/** Other people's tours shared with me for editing (collection group query across all tour collections). */
export function subscribeSharedTracks(uid: string, onData: (t: TrackDoc[]) => void, onErr: (e: unknown) => void): Unsubscribe {
  return resilient<TrackDoc[]>(uid, (f, next, fail) => f.onSnapshot(f.query(f.collectionGroup(f.db, 'tracks'), f.where('editors', 'array-contains', uid)), (snap) => {
    next(snap.docs.map((d) => ({ ...(d.data() as Omit<TrackDoc, 'id'>), id: d.id, ownerUid: d.ref.parent.parent!.id })));
  }, fail), onData, onErr);
}

// ---------- Collaborative editing ----------
/** Enable or renew the edit link (the old link becomes invalid; existing editors remain). */
export function createEditToken(uid: string, ownerName: string, t: TrackDoc): Promise<string> {
  return authed(async (f) => {
    const token = randomId(20);
    await f.updateDoc(f.doc(tracksCol(f, uid), t.id), { editToken: token, ownerName, updatedAt: Date.now() });
    return token;
  });
}
export function disableEditToken(uid: string, t: TrackDoc) {
  return authed(async (f) => {
    await f.updateDoc(f.doc(tracksCol(f, uid), t.id), { editToken: null, updatedAt: Date.now() });
  });
}
export function removeEditor(ownerUid: string, trackId: string, editorUid: string) {
  return authed(async (f) => {
    await f.updateDoc(f.doc(tracksCol(f, ownerUid), trackId), { editors: f.arrayRemove(editorUid), [`editorNames.${editorUid}`]: f.deleteField() });
  });
}
/** Join via an edit link – the rules check the token against the tour's editToken. */
export function joinAsEditor(ownerUid: string, trackId: string, token: string, uid: string, name: string) {
  return authed(async (f) => {
    await f.updateDoc(f.doc(tracksCol(f, ownerUid), trackId), { editors: f.arrayUnion(uid), [`editorNames.${uid}`]: name.slice(0, 60) || 'firno-Nutzer:in', joinToken: token });
  });
}

/** Geometry document: encoded points plus, for planned routes, the way codes (run-length, src/lib/ways.ts). */
function geoData(points: TrackPoint[]) {
  const ways = encodeWays(points);
  return ways ? { points: encodeTrack(points), ways, v: 1 } : { points: encodeTrack(points), v: 1 };
}

/** Removes undefined values (Firestore rejects them). */
function clean<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

export function createTrack(uid: string, meta: Omit<TrackDoc, 'id' | 'createdAt' | 'updatedAt'>, points: TrackPoint[]): Promise<string> {
  return authed(async (f) => {
    const ref = f.doc(tracksCol(f, uid));
    const now = Date.now();
    const batch = f.writeBatch(f.db);
    batch.set(ref, clean({ ...meta, createdAt: now, updatedAt: now }));
    batch.set(geoDoc(f, uid, ref.id), geoData(points));
    await batch.commit();
    geoCache.set(`${uid}/${ref.id}`, points);
    return ref.id;
  });
}

export function replaceGeometry(uid: string, id: string, meta: Partial<TrackDoc>, points: TrackPoint[]) {
  return authed(async (f) => {
    const batch = f.writeBatch(f.db);
    batch.update(f.doc(tracksCol(f, uid), id), clean({ ...meta, updatedAt: Date.now() }));
    batch.set(geoDoc(f, uid, id), geoData(points));
    await batch.commit();
    geoCache.set(`${uid}/${id}`, points);
  });
}

export function updateTrack(uid: string, id: string, patch: Partial<TrackDoc>) {
  return authed(async (f) => {
    await f.updateDoc(f.doc(tracksCol(f, uid), id), clean({ ...patch, updatedAt: Date.now() }));
  });
}

const geoCache = new Map<string, TrackPoint[]>();
export async function loadGeometry(uid: string, id: string): Promise<TrackPoint[]> {
  const key = `${uid}/${id}`;
  const hit = geoCache.get(key);
  if (hit) return hit;
  const snap = await authed((f) => f.getDoc(geoDoc(f, uid, id)));
  if (!snap.exists()) throw new Error('Die Geometrie dieser Tour wurde nicht gefunden.');
  const pts = decodeWays(decodeTrack(String(snap.data().points)), snap.data().ways as string | undefined);
  geoCache.set(key, pts);
  if (geoCache.size > 40) geoCache.delete(geoCache.keys().next().value!);
  return pts;
}

export function deleteTrack(uid: string, t: TrackDoc) {
  return authed(async (f) => {
    const batch = f.writeBatch(f.db);
    batch.delete(geoDoc(f, uid, t.id));
    batch.delete(f.doc(tracksCol(f, uid), t.id));
    if (t.shareId) batch.delete(f.doc(f.db, 'shares', t.shareId));
    await batch.commit();
    geoCache.delete(`${uid}/${t.id}`);
  });
}

function randomId(len = 10) {
  const a = 'abcdefghijkmnopqrstuvwxyz23456789';
  const r = crypto.getRandomValues(new Uint8Array(len));
  return Array.from(r, (x) => a[x % a.length]).join('');
}

export function shareTrack(uid: string, ownerName: string, t: TrackDoc, points: TrackPoint[], withTimes: boolean): Promise<string> {
  return authed(async (f) => {
    const id = t.shareId ?? randomId();
    const pts = withTimes ? points : points.map((p) => ({ ...p, t: null }));
    const share: ShareDoc = {
      ownerUid: uid, ownerName, trackId: t.id, name: t.name, date: t.date, kind: t.kind, condition: t.condition, activity: t.activity,
      stats: t.stats, markers: t.markers, points: encodeTrack(pts), notes: t.notes ?? '', createdAt: Date.now(), plan: t.plan,
      ...(encodeWays(pts) ? { ways: encodeWays(pts) } : {}),
    };
    const batch = f.writeBatch(f.db);
    batch.set(f.doc(f.db, 'shares', id), clean(share));
    batch.update(f.doc(tracksCol(f, uid), t.id), { shareId: id, shareTimes: withTimes, updatedAt: Date.now() });
    await batch.commit();
    return id;
  });
}

export function unshareTrack(uid: string, t: TrackDoc) {
  return authed(async (f) => {
    if (!t.shareId) return;
    const batch = f.writeBatch(f.db);
    batch.delete(f.doc(f.db, 'shares', t.shareId));
    batch.update(f.doc(tracksCol(f, uid), t.id), { shareId: null, updatedAt: Date.now() });
    await batch.commit();
  });
}

export async function loadShare(id: string): Promise<{ share: ShareDoc; points: TrackPoint[] } | null> {
  const snap = await authed((f) => f.getDoc(f.doc(f.db, 'shares', id)));
  if (!snap.exists()) return null;
  const share = snap.data() as ShareDoc;
  return { share, points: decodeWays(decodeTrack(share.points), share.ways) };
}

// ---------- Profile ----------
export function loadProfile(uid: string, fallbackName: string): Promise<Profile> {
  return authed(async (f) => {
    const ref = f.doc(f.db, 'users', uid);
    const snap = await f.getDoc(ref);
    if (snap.exists()) {
      const p = snap.data() as Partial<Profile>;
      return { displayName: p.displayName ?? fallbackName, settings: { ...DEFAULT_SETTINGS, ...(p.settings ?? {}) }, status: p.status ?? 'active', createdAt: p.createdAt ?? Date.now(), updatedAt: p.updatedAt ?? Date.now(), pausedAt: p.pausedAt ?? null };
    }
    const p: Profile = { displayName: fallbackName, settings: DEFAULT_SETTINGS, status: 'active', createdAt: Date.now(), updatedAt: Date.now() };
    await f.setDoc(ref, p);
    return p;
  });
}

export function saveProfile(uid: string, patch: Partial<Profile>) {
  return authed(async (f) => {
    await f.setDoc(f.doc(f.db, 'users', uid), clean({ ...patch, updatedAt: Date.now() }), { merge: true });
  });
}

/** Pause the account: end all shares, status "paused". Data is kept. */
export function pauseAccount(uid: string, tracks: TrackDoc[]) {
  return authed(async (f) => {
    const shares = await f.getDocs(f.query(f.collection(f.db, 'shares'), f.where('ownerUid', '==', uid)));
    const batch = f.writeBatch(f.db);
    shares.forEach((s) => batch.delete(s.ref));
    for (const t of tracks) if (t.shareId) batch.update(f.doc(tracksCol(f, uid), t.id), { shareId: null });
    batch.set(f.doc(f.db, 'users', uid), { status: 'paused', pausedAt: Date.now(), updatedAt: Date.now() }, { merge: true });
    await batch.commit();
  });
}

/** Delete the account permanently – preferably server-side (also deletes the login). */
export function deleteAccountEverywhere(uid: string, tracks: TrackDoc[]): Promise<'server' | 'client'> {
  return authed(async (f) => {
    try {
      await f.httpsCallable(f.functions, 'deleteAccount')({});
      return 'server';
    } catch (e) {
      const code = (e as { code?: string }).code ?? '';
      if (!['functions/not-found', 'functions/unavailable', 'functions/internal'].includes(code)) throw e;
    }
    // Fallback without the Function: delete data in the browser; the caller deletes the login (deleteUser).
    const shares = await f.getDocs(f.query(f.collection(f.db, 'shares'), f.where('ownerUid', '==', uid)));
    for (const s of shares.docs) await f.deleteDoc(s.ref);
    for (const t of tracks) {
      await f.deleteDoc(geoDoc(f, uid, t.id)).catch(() => {});
      await f.deleteDoc(f.doc(tracksCol(f, uid), t.id));
    }
    await f.deleteDoc(f.doc(f.db, 'users', uid));
    return 'client';
  });
}
