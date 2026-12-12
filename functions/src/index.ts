// firno Cloud Functions
// - enrichTrack:   adds weather and avalanche danger level on the tour day to new tours
// - dailyBulletin: archives the avalanche bulletins daily (Bavaria, Vorarlberg, Tyrol)
// - deleteAccount: deletes an account completely (data, shares, login)
// - stations:      snow measuring stations as one cached document (stations.ts)
// - wx:            DWD radar and new-snow forecast: time axis and overview frames (wx.ts)
// - keepWarm:      refreshes the cached feeds of alertsCH, stations and wx in the background

import { readFileSync } from 'node:fs';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { onDocumentCreated, onDocumentWritten } from 'firebase-functions/v2/firestore';
import { decodeTrack, encodeTrack } from './codec.gen.js';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { setGlobalOptions, logger } from 'firebase-functions/v2';

initializeApp();
const db = getFirestore();

// Keep costs low: only a few instances at most, little memory.
setGlobalOptions({ maxInstances: 5, memory: '256MiB', timeoutSeconds: 60 });

const UA = { 'User-Agent': 'firno.de/1.0 (tour planner)' };
// same as src/services/avalanche.ts (PROVIDERS); Switzerland comes from the EAWS file on avalanche.report here (only levels/problems needed)
const PROVIDERS = ['DE-BY', 'AT-02', 'AT-03', 'AT-04', 'AT-05', 'AT-06', 'AT-07', 'AT-08', 'CH', 'IT-32-BZ'] as const;
const LEVEL: Record<string, number> = { low: 1, moderate: 2, considerable: 3, high: 4, very_high: 5 };

async function getJSON<T>(url: string, timeoutMs = 12000): Promise<T | null> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { headers: UA, signal: ctrl.signal });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`);
    return (await r.json()) as T;
  } finally {
    clearTimeout(t);
  }
}

// ---------- Avalanche regions (copied from the frontend build) ----------
type RegionFC = GeoJSON.FeatureCollection<GeoJSON.Polygon | GeoJSON.MultiPolygon, { id: string; name: string; region: string }>;
let regions: RegionFC | null = null;
function loadRegions(): RegionFC {
  regions ??= JSON.parse(readFileSync(new URL('./avalanche-regions.geojson', import.meta.url), 'utf8')) as RegionFC;
  return regions;
}

function inRing(lon: number, lat: number, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function inGeom(lon: number, lat: number, g: GeoJSON.Polygon | GeoJSON.MultiPolygon): boolean {
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
  return polys.some((p) => inRing(lon, lat, p[0]) && !p.slice(1).some((h) => inRing(lon, lat, h)));
}
function regionAt(lat: number, lon: number) {
  const f = loadRegions().features.find((x) => inGeom(lon, lat, x.geometry));
  return f ? { id: f.properties.id, name: f.properties.name, provider: f.properties.region } : null;
}

type RawBulletin = {
  regions: { regionID: string }[];
  dangerRatings?: { mainValue: string }[];
  avalancheProblems?: { problemType: string }[];
};

function summarize(raw: { bulletins?: RawBulletin[] } | null) {
  const out = new Map<string, { level: number; problems: string[] }>();
  for (const b of raw?.bulletins ?? []) {
    const level = (b.dangerRatings ?? []).reduce((m, r) => Math.max(m, LEVEL[r.mainValue] ?? 0), 0);
    const problems = [...new Set((b.avalancheProblems ?? []).map((p) => p.problemType))];
    for (const r of b.regions) out.set(r.regionID, { level, problems });
  }
  return out;
}

/** Entry for a micro-region; sub-regions (AT-07-14-01) inherit from the parent entry. */
function lookup(map: Map<string, { level: number; problems: string[] }>, id: string) {
  let key = id;
  while (key) {
    const v = map.get(key);
    if (v) return v;
    const i = key.lastIndexOf('-');
    if (i <= 5) break;
    key = key.slice(0, i);
  }
  return null;
}

const bulletinUrl = (date: string, prov: string) => `https://static.avalanche.report/eaws_bulletins/${date}/${date}-${prov}.json`;

// ---------- Weather on the tour day ----------
type Daily = { daily?: Record<string, (number | null)[]>; hourly?: { time: string[]; snow_depth?: (number | null)[] } };

async function weatherOn(lat: number, lon: number, date: string, ele: number | null) {
  const ageDays = (Date.now() - new Date(`${date}T12:00:00Z`).getTime()) / 86400_000;
  const vars = 'daily=weather_code,temperature_2m_max,temperature_2m_min,snowfall_sum,precipitation_sum,wind_speed_10m_max&hourly=snow_depth';
  const elev = ele != null ? `&elevation=${Math.round(ele)}` : '';
  const base = ageDays > 5 ? 'https://archive-api.open-meteo.com/v1/archive' : 'https://api.open-meteo.com/v1/forecast';
  const url = `${base}?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}${elev}&start_date=${date}&end_date=${date}&${vars}&timezone=Europe%2FBerlin`;
  const r = await getJSON<Daily>(url);
  if (!r?.daily) return null;
  const v = (k: string) => r.daily![k]?.[0] ?? null;
  const noon = r.hourly?.time.findIndex((t) => t.endsWith('12:00')) ?? -1;
  return {
    code: v('weather_code'), tmax: v('temperature_2m_max'), tmin: v('temperature_2m_min'), snow: v('snowfall_sum'),
    precip: v('precipitation_sum'), wind: v('wind_speed_10m_max'), snowDepth: noon >= 0 ? r.hourly?.snow_depth?.[noon] ?? null : null,
  };
}

// ---------- 1) Enrich tour ----------
// Firestore is in eur3 → the trigger must run in a matching region (europe-west1).
export const enrichTrack = onDocumentCreated({ document: 'users/{uid}/tracks/{tid}', region: 'europe-west1' }, async (event) => {
  const snap = event.data;
  if (!snap) return;
  const t = snap.data() as { kind?: string; date?: string; start?: { lat: number; lon: number }; stats?: { maxEle?: number | null }; conditions?: { status?: string } };
  if (t.kind !== 'track' || !t.date || !t.start || t.conditions?.status === 'done') return;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t.date)) return;

  const { lat, lon } = t.start;
  try {
    const [weather, avalanche] = await Promise.all([
      weatherOn(lat, lon, t.date, t.stats?.maxEle ?? null).catch((e) => { logger.warn('Weather failed', e); return null; }),
      (async () => {
        const reg = regionAt(lat, lon);
        if (!reg) return null;
        const raw = await getJSON<{ bulletins?: RawBulletin[] }>(bulletinUrl(t.date!, reg.provider));
        const hit = lookup(summarize(raw), reg.id);
        return hit ? { regionId: reg.id, regionName: reg.name, level: hit.level, problems: hit.problems } : null;
      })().catch((e) => { logger.warn('Avalanche bulletin failed', e); return null; }),
    ]);
    await snap.ref.update({ conditions: { weather: weather ?? null, avalanche, status: 'done', updatedAt: Date.now() } });
  } catch (e) {
    logger.error('enrichTrack', e);
    await snap.ref.update({ 'conditions.status': 'error', 'conditions.updatedAt': Date.now() }).catch(() => {});
  }
});

// ---------- 2) Archive avalanche bulletins ----------
export const dailyBulletin = onSchedule({ schedule: '30 18 * * *', timeZone: 'Europe/Berlin', region: 'europe-west3', retryCount: 2 }, async () => {
  const tomorrow = new Date(Date.now() + 86400_000).toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' });
  for (const prov of PROVIDERS) {
    const raw = await getJSON<{ bulletins?: RawBulletin[] }>(bulletinUrl(tomorrow, prov)).catch((e) => { logger.warn(prov, e); return null; });
    if (!raw?.bulletins?.length) continue; // out of season
    const regionsOut = [...summarize(raw)].map(([id, v]) => ({ id, ...v }));
    await db.doc(`bulletins/${tomorrow}_${prov}`).set({ date: tomorrow, provider: prov, regions: regionsOut, fetchedAt: FieldValue.serverTimestamp() });
  }
});

// ---------- 3) Delete account ----------
export const deleteAccount = onCall({ region: 'europe-west3', enforceAppCheck: false }, async (req) => {
  const uid = req.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Bitte zuerst anmelden.');
  const shares = await db.collection('shares').where('ownerUid', '==', uid).get();
  const batch = db.batch();
  shares.forEach((d) => batch.delete(d.ref));
  // Remove the user from other people's tours they co-edited
  const joined = await db.collectionGroup('tracks').where('editors', 'array-contains', uid).get();
  joined.forEach((d) => batch.update(d.ref, { editors: FieldValue.arrayRemove(uid), [`editorNames.${uid}`]: FieldValue.delete() }));
  await batch.commit();
  await db.recursiveDelete(db.doc(`users/${uid}`));
  await getAuth().deleteUser(uid);
  logger.info('Account deleted', { uid });
  return { ok: true };
});

// ---------- 4) Keep share links up to date ----------
// The view link is a public copy (shares/{id}). When the owner or an editor changes the tour,
// the copy is updated here – so the link always shows the current state without editors
// needing write access to shares. Timestamps only if allowed when sharing (shareTimes).
const SHARE_FIELDS = ['name', 'date', 'kind', 'condition', 'activity', 'stats', 'markers', 'notes', 'plan'] as const;
type TrackData = Record<string, unknown> & { shareId?: string | null; shareTimes?: boolean };

/** The share only follows the tour it was created from: otherwise anyone could point their tour's shareId at a foreign share. */
async function ownShare(shareId: unknown, uid: string, tid: string) {
  if (typeof shareId !== 'string' || !/^[A-Za-z0-9_-]{4,64}$/.test(shareId)) return null;
  const ref = db.doc(`shares/${shareId}`);
  const s = (await ref.get()).data();
  return s && s.ownerUid === uid && s.trackId === tid ? ref : null;
}

export const syncShare = onDocumentWritten({ document: 'users/{uid}/tracks/{tid}', region: 'europe-west1' }, async (event) => {
  const after = event.data?.after.data() as TrackData | undefined;
  const before = event.data?.before.data() as TrackData | undefined;
  if (!after?.shareId) return; // not shared (the client handles deleting the share)
  const changed = SHARE_FIELDS.filter((k) => JSON.stringify(after[k] ?? null) !== JSON.stringify(before?.[k] ?? null));
  if (!changed.length) return;
  const patch: Record<string, unknown> = {};
  for (const k of changed) patch[k] = after[k] ?? (k === 'notes' ? '' : FieldValue.delete());
  patch.updatedAt = Date.now();
  const ref = await ownShare(after.shareId, event.params.uid, event.params.tid);
  if (!ref) { logger.warn('syncShare: share not owned by this tour', after.shareId); return; }
  await ref.update(patch).catch((e) => logger.warn('syncShare', after.shareId, e));
});

export const syncShareGeometry = onDocumentWritten({ document: 'users/{uid}/tracks/{tid}/data/{docId}', region: 'europe-west1' }, async (event) => {
  const geo = event.data?.after.data() as { points?: string } | undefined;
  if (!geo?.points || !event.data?.before.exists) return; // newly created: no share exists yet
  const track = (await db.doc(`users/${event.params.uid}/tracks/${event.params.tid}`).get()).data() as TrackData | undefined;
  if (!track?.shareId) return;
  if (event.params.docId !== 'geo') return;
  const ref = await ownShare(track.shareId, event.params.uid, event.params.tid);
  if (!ref) { logger.warn('syncShareGeometry: share not owned by this tour', track.shareId); return; }
  let points = geo.points;
  if (!track.shareTimes) points = encodeTrack(decodeTrack(points).map((p) => ({ ...p, t: null })));
  await ref.update({ points, updatedAt: Date.now() }).catch((e) => logger.warn('syncShareGeometry', track.shareId, e));
});

// ---------- 5) Preview of shared routes (hosting rewrite /s/**) ----------
export { sharePage } from './share-page.js';
export { alertsCH } from './alerts-ch.js';

// ---------- 6) Snow measuring stations (hosting rewrite /api/stations) ----------
export { stations } from './stations.js';
export { wx } from './wx.js';

// ---------- 7) Keep the cached feeds fresh ----------
// alertsCH (12 MB MeteoAlarm feed, ≈ 8 s), stations (five upstream requests, ≈ 2 s) and wx (DWD images, 1–4 s each)
// answer from memory; this
// refreshes that memory every 3 minutes while people plan tours, so no request has to wait for the sources. The calls go
// through Hosting like the app's, with `warm` so the CDN does not answer them.
export const keepWarm = onSchedule({ schedule: '*/3 5-22 * * *', timeZone: 'Europe/Berlin', region: 'europe-west1', retryCount: 0, timeoutSeconds: 60 }, async () => {
  const base = 'https://firno-de.web.app/api';
  const res = await Promise.allSettled([`${base}/alerts-ch?warm=1`, `${base}/stations?warm=1`, `${base}/wx?warm=1`].map((u) => fetch(u, { headers: UA, signal: AbortSignal.timeout(50_000) })));
  res.forEach((r, i) => { if (r.status === 'rejected' || !r.value.ok) logger.warn('keepWarm failed', i, r.status === 'rejected' ? String(r.reason) : r.value.status); });
});
