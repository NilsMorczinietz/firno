// Integrationstest der Cloud Functions gegen die lokalen Emulatoren.
// Start: npm run test:functions
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../functions/package.json', import.meta.url));
const { initializeApp } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { getAuth } = require('firebase-admin/auth');

const app = initializeApp({ projectId: 'demo-firno' });
const db = getFirestore(app);
const auth = getAuth(app);
let failed = 0;
const ok = (cond, msg) => { console.log(`${cond ? '✔' : '✘'} ${msg}`); if (!cond) failed++; };

async function waitFor(fn, ms = 40000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 700)); }
  return null;
}

// 1) enrichTrack: Tour am Nebelhorn, Datum vor einem Jahr (Archiv-Wetter + Lawinenarchiv)
const uid = 'test-user';
await auth.createUser({ uid, email: 'test@example.com', password: 'geheim123' }).catch(() => {});
const date = '2026-02-14';
await db.doc(`users/${uid}`).set({ displayName: 'Test', status: 'active' });
await db.doc(`users/${uid}/tracks/t1`).set({ kind: 'track', name: 'Nebelhorn', date, start: { lat: 47.4214, lon: 10.3436 }, stats: { maxEle: 2224 }, conditions: { status: 'pending' } });
await db.doc(`users/${uid}/tracks/t1/data/geo`).set({ points: 'x' });
const c = await waitFor(async () => { const d = (await db.doc(`users/${uid}/tracks/t1`).get()).data(); return d?.conditions?.status !== 'pending' ? d.conditions : null; });
ok(c?.status === 'done', `enrichTrack: Status ${c?.status}`);
ok(c?.weather && typeof c.weather.tmax === 'number', `Wetter am Tourtag: ${JSON.stringify(c?.weather)}`);
ok(c?.avalanche === null || (c?.avalanche?.regionId?.startsWith('DE-BY') && c.avalanche.level >= 1), `Lawine am Tourtag: ${JSON.stringify(c?.avalanche)}`);

// 1b) syncShare / syncShareGeometry: Freigabe-Link bleibt aktuell, Uhrzeiten nur mit Erlaubnis
const { encodeTrack, decodeTrack } = await import('../../functions/lib/codec.gen.js');
const timed = [{ lat: 47.5, lon: 10.3, ele: 1000, t: 1765000000000 }, { lat: 47.51, lon: 10.31, ele: 1100, t: 1765000600000 }];
await db.doc(`users/${uid}/tracks/t2`).set({ kind: 'plan', name: 'Alt', date, shareId: 's2', shareTimes: false, markers: [], notes: '' });
await db.doc(`users/${uid}/tracks/t2/data/geo`).set({ points: encodeTrack(timed.map((p) => ({ ...p, t: null }))) });
await db.doc('shares/s2').set({ ownerUid: uid, trackId: 't2', name: 'Alt', points: 'x', notes: '' });
await db.doc(`users/${uid}/tracks/t2`).update({ name: 'Neu (von Bearbeiterin)', notes: 'Treffpunkt 8 Uhr' });
const synced = await waitFor(async () => { const d = (await db.doc('shares/s2').get()).data(); return d?.name === 'Neu (von Bearbeiterin)' ? d : null; });
ok(synced?.notes === 'Treffpunkt 8 Uhr', `syncShare: Name/Notizen im Link aktualisiert (${synced?.name})`);
await db.doc(`users/${uid}/tracks/t2/data/geo`).set({ points: encodeTrack(timed) });
const geoSynced = await waitFor(async () => { const d = (await db.doc('shares/s2').get()).data(); return d?.points && d.points !== 'x' ? d : null; });
ok(geoSynced && decodeTrack(geoSynced.points).length === 2 && decodeTrack(geoSynced.points).every((p) => p.t == null), 'syncShareGeometry: neue Geometrie im Link, ohne Uhrzeiten');

// 1c) Mitbearbeitete Tour einer anderen Person: beim Konto-Löschen austragen
await db.doc('users/owner2/tracks/x1').set({ kind: 'track', name: 'Fremd', editors: [uid, 'jemand'], editorNames: { [uid]: 'Test', jemand: 'J' } });

// 2) deleteAccount über den Callable-Endpunkt mit Emulator-Token
await db.doc('shares/abc').set({ ownerUid: uid, name: 'x', points: 'y' });
const res = await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'test@example.com', password: 'geheim123', returnSecureToken: true }) });
const { idToken } = await res.json();
const call = await fetch('http://127.0.0.1:5001/demo-firno/europe-west3/deleteAccount', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${idToken}` }, body: JSON.stringify({ data: {} }) });
ok(call.ok, `deleteAccount HTTP ${call.status}`);
ok(!(await db.doc(`users/${uid}/tracks/t1`).get()).exists, 'Touren gelöscht');
ok(!(await db.doc(`users/${uid}/tracks/t1/data/geo`).get()).exists, 'Geometrie gelöscht');
ok(!(await db.doc('shares/abc').get()).exists, 'Freigaben gelöscht');
ok(await auth.getUser(uid).then(() => false, () => true), 'Login gelöscht');
const x1 = (await db.doc('users/owner2/tracks/x1').get()).data();
ok(JSON.stringify(x1?.editors) === '["jemand"]' && !x1?.editorNames?.[uid], `aus fremder Tour ausgetragen (${JSON.stringify(x1?.editors)})`);
const unauth = await fetch('http://127.0.0.1:5001/demo-firno/europe-west3/deleteAccount', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ data: {} }) });
ok(unauth.status === 401, `ohne Anmeldung abgelehnt (HTTP ${unauth.status})`);

process.exit(failed ? 1 : 0);
