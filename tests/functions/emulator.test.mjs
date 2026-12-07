// Integration test of the Cloud Functions against the local emulators.
// Run: npm run test:functions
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

// 1) enrichTrack: tour on the Nebelhorn, dated a year ago (archived weather + avalanche archive)
const uid = 'test-user';
await auth.createUser({ uid, email: 'test@example.com', password: 'secret123' }).catch(() => {});
const date = '2026-02-14';
await db.doc(`users/${uid}`).set({ displayName: 'Test', status: 'active' });
await db.doc(`users/${uid}/tracks/t1`).set({ kind: 'track', name: 'Nebelhorn', date, start: { lat: 47.4214, lon: 10.3436 }, stats: { maxEle: 2224 }, conditions: { status: 'pending' } });
await db.doc(`users/${uid}/tracks/t1/data/geo`).set({ points: 'x' });
const c = await waitFor(async () => { const d = (await db.doc(`users/${uid}/tracks/t1`).get()).data(); return d?.conditions?.status !== 'pending' ? d.conditions : null; });
ok(c?.status === 'done', `enrichTrack: status ${c?.status}`);
ok(c?.weather && typeof c.weather.tmax === 'number', `weather on tour day: ${JSON.stringify(c?.weather)}`);
ok(c?.avalanche === null || (c?.avalanche?.regionId?.startsWith('DE-BY') && c.avalanche.level >= 1), `avalanche on tour day: ${JSON.stringify(c?.avalanche)}`);

// 1b) syncShare / syncShareGeometry: share link stays up to date, timestamps only with permission
const { encodeTrack, decodeTrack } = await import('../../functions/lib/codec.gen.js');
const timed = [{ lat: 47.5, lon: 10.3, ele: 1000, t: 1765000000000 }, { lat: 47.51, lon: 10.31, ele: 1100, t: 1765000600000 }];
await db.doc(`users/${uid}/tracks/t2`).set({ kind: 'plan', name: 'Old', date, shareId: 's2', shareTimes: false, markers: [], notes: '' });
await db.doc(`users/${uid}/tracks/t2/data/geo`).set({ points: encodeTrack(timed.map((p) => ({ ...p, t: null }))) });
await db.doc('shares/s2').set({ ownerUid: uid, trackId: 't2', name: 'Old', points: 'x', notes: '' });
await db.doc(`users/${uid}/tracks/t2`).update({ name: 'New (by editor)', notes: 'Meet at 8 am' });
const synced = await waitFor(async () => { const d = (await db.doc('shares/s2').get()).data(); return d?.name === 'New (by editor)' ? d : null; });
ok(synced?.notes === 'Meet at 8 am', `syncShare: name/notes updated in link (${synced?.name})`);
await db.doc(`users/${uid}/tracks/t2/data/geo`).set({ points: encodeTrack(timed) });
const geoSynced = await waitFor(async () => { const d = (await db.doc('shares/s2').get()).data(); return d?.points && d.points !== 'x' ? d : null; });
ok(geoSynced && decodeTrack(geoSynced.points).length === 2 && decodeTrack(geoSynced.points).every((p) => p.t == null), 'syncShareGeometry: new geometry in link, without timestamps');

// 1c) Another person's tour that the user co-edits: remove the user on account deletion
await db.doc('users/owner2/tracks/x1').set({ kind: 'track', name: 'Other', editors: [uid, 'someone'], editorNames: { [uid]: 'Test', someone: 'S' } });

// 2) deleteAccount via the callable endpoint with an emulator token
await db.doc('shares/abc').set({ ownerUid: uid, name: 'x', points: 'y' });
const res = await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'test@example.com', password: 'secret123', returnSecureToken: true }) });
const { idToken } = await res.json();
const call = await fetch('http://127.0.0.1:5001/demo-firno/europe-west3/deleteAccount', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${idToken}` }, body: JSON.stringify({ data: {} }) });
ok(call.ok, `deleteAccount HTTP ${call.status}`);
ok(!(await db.doc(`users/${uid}/tracks/t1`).get()).exists, 'tours deleted');
ok(!(await db.doc(`users/${uid}/tracks/t1/data/geo`).get()).exists, 'geometry deleted');
ok(!(await db.doc('shares/abc').get()).exists, 'shares deleted');
ok(await auth.getUser(uid).then(() => false, () => true), 'login deleted');
const x1 = (await db.doc('users/owner2/tracks/x1').get()).data();
ok(JSON.stringify(x1?.editors) === '["someone"]' && !x1?.editorNames?.[uid], `removed from other user's tour (${JSON.stringify(x1?.editors)})`);
const unauth = await fetch('http://127.0.0.1:5001/demo-firno/europe-west3/deleteAccount', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ data: {} }) });
ok(unauth.status === 401, `rejected without sign-in (HTTP ${unauth.status})`);

process.exit(failed ? 1 : 0);
