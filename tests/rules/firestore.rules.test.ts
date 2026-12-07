import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc, collection, collectionGroup, getDocs, query, where, arrayUnion, arrayRemove, deleteField } from 'firebase/firestore';

let env: RulesTestEnvironment;
const track = { name: 'Tour', kind: 'track', markers: [] };
const share = { ownerUid: 'alice', name: 'Tour', points: 'f1;0;0;abc' };

beforeAll(async () => {
  env = await initializeTestEnvironment({ projectId: 'demo-firno', firestore: { rules: readFileSync('firestore.rules', 'utf8') } });
});
afterAll(async () => { await env.cleanup(); });
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (c) => {
    await setDoc(doc(c.firestore(), 'users/alice/tracks/t1'), track);
    await setDoc(doc(c.firestore(), 'shares/s1'), share);
    await setDoc(doc(c.firestore(), 'bulletins/2026-12-07_DE-BY'), { date: '2026-12-07' });
  });
});

const alice = () => env.authenticatedContext('alice').firestore();
const bob = () => env.authenticatedContext('bob').firestore();
const anon = () => env.unauthenticatedContext().firestore();
const carol = () => env.authenticatedContext('carol').firestore();

describe('users', () => {
  it('Besitzer:in darf Profil schreiben und lesen', async () => {
    await assertSucceeds(setDoc(doc(alice(), 'users/alice'), { displayName: 'A', status: 'active' }));
    await assertSucceeds(getDoc(doc(alice(), 'users/alice')));
  });
  it('fremde Profile sind tabu', async () => {
    await assertFails(getDoc(doc(bob(), 'users/alice')));
    await assertFails(setDoc(doc(bob(), 'users/alice'), { displayName: 'X' }));
  });
  it('unbekannte Felder und Status werden abgelehnt', async () => {
    await assertFails(setDoc(doc(alice(), 'users/alice'), { displayName: 'A', admin: true }));
    await assertFails(setDoc(doc(alice(), 'users/alice'), { status: 'superuser' }));
  });
});

describe('tracks', () => {
  it('eigene Touren: lesen, ändern, löschen', async () => {
    await assertSucceeds(getDoc(doc(alice(), 'users/alice/tracks/t1')));
    await assertSucceeds(updateDoc(doc(alice(), 'users/alice/tracks/t1'), { name: 'Neu' }));
    await assertSucceeds(setDoc(doc(alice(), 'users/alice/tracks/t1/data/geo'), { points: 'x' }));
    await assertSucceeds(deleteDoc(doc(alice(), 'users/alice/tracks/t1')));
  });
  it('fremde Touren und Geometrie sind tabu', async () => {
    await assertFails(getDoc(doc(bob(), 'users/alice/tracks/t1')));
    await assertFails(getDoc(doc(anon(), 'users/alice/tracks/t1/data/geo')));
    await assertFails(setDoc(doc(bob(), 'users/alice/tracks/t2'), track));
  });
  it('Validierung: Name, Art, Markierungen', async () => {
    await assertFails(setDoc(doc(alice(), 'users/alice/tracks/t2'), { ...track, name: '' }));
    await assertFails(setDoc(doc(alice(), 'users/alice/tracks/t2'), { ...track, kind: 'hack' }));
    await assertFails(setDoc(doc(alice(), 'users/alice/tracks/t2'), { ...track, markers: Array.from({ length: 201 }, () => ({})) }));
  });
});

describe('shares', () => {
  it('jeder mit Link darf eine Freigabe lesen', async () => {
    await assertSucceeds(getDoc(doc(anon(), 'shares/s1')));
  });
  it('fremde Freigaben lassen sich nicht auflisten', async () => {
    await assertFails(getDocs(collection(anon(), 'shares')));
    await assertFails(getDocs(query(collection(bob(), 'shares'), where('ownerUid', '==', 'alice'))));
    await assertSucceeds(getDocs(query(collection(alice(), 'shares'), where('ownerUid', '==', 'alice'))));
  });
  it('nur Besitzer:in erstellt, ändert, löscht', async () => {
    await assertFails(setDoc(doc(bob(), 'shares/s2'), share));
    await assertSucceeds(setDoc(doc(bob(), 'shares/s3'), { ...share, ownerUid: 'bob' }));
    await assertFails(updateDoc(doc(bob(), 'shares/s1'), { name: 'X' }));
    await assertFails(deleteDoc(doc(bob(), 'shares/s1')));
    await assertSucceeds(deleteDoc(doc(alice(), 'shares/s1')));
  });
});

describe('bulletins', () => {
  it('öffentlich lesbar, nie vom Client schreibbar', async () => {
    await assertSucceeds(getDoc(doc(anon(), 'bulletins/2026-12-07_DE-BY')));
    await assertFails(setDoc(doc(alice(), 'bulletins/x'), { a: 1 }));
  });
});

describe('gemeinsam bearbeiten', () => {
  const T = 'users/alice/tracks/t1';
  const join = (db: ReturnType<typeof bob>, uid: string, token: string) => updateDoc(doc(db, T), { editors: arrayUnion(uid), [`editorNames.${uid}`]: 'Name', joinToken: token });
  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (c) => {
      await setDoc(doc(c.firestore(), T), { ...track, editToken: 'geheim123', editors: [], editorNames: {} });
      await setDoc(doc(c.firestore(), `${T}/data/geo`), { points: 'x' });
    });
  });
  it('Beitritt nur mit gültigem Token und nur für sich selbst', async () => {
    await assertFails(join(bob(), 'bob', 'falsch'));
    await assertFails(join(bob(), 'carol', 'geheim123'));
    await assertFails(join(anon(), 'anon', 'geheim123'));
    await assertSucceeds(join(bob(), 'bob', 'geheim123'));
  });
  it('kein Beitritt bei deaktiviertem Link', async () => {
    await env.withSecurityRulesDisabled(async (c) => { await updateDoc(doc(c.firestore(), T), { editToken: null }); });
    await assertFails(join(bob(), 'bob', 'geheim123'));
  });
  it('beim Beitritt keine weiteren Felder ändern', async () => {
    await assertFails(updateDoc(doc(bob(), T), { editors: arrayUnion('bob'), 'editorNames.bob': 'B', joinToken: 'geheim123', name: 'Gekapert' }));
  });
  it('Bearbeiter:in: lesen, Inhalte und Geometrie ändern – aber nicht Freigabe, Rechte, Löschen', async () => {
    await join(bob(), 'bob', 'geheim123');
    await assertSucceeds(getDoc(doc(bob(), T)));
    await assertSucceeds(getDoc(doc(bob(), `${T}/data/geo`)));
    await assertSucceeds(updateDoc(doc(bob(), T), { name: 'Gemeinsam', notes: 'Treffpunkt 8 Uhr', markers: [] }));
    await assertSucceeds(setDoc(doc(bob(), `${T}/data/geo`), { points: 'y' }));
    await assertFails(updateDoc(doc(bob(), T), { shareId: 'x' }));
    await assertFails(updateDoc(doc(bob(), T), { editToken: 'neu' }));
    await assertFails(updateDoc(doc(bob(), T), { excludeFromModel: true }));
    await assertFails(updateDoc(doc(bob(), T), { editors: arrayUnion('carol') }));
    await assertFails(deleteDoc(doc(bob(), T)));
  });
  it('„Mit mir geteilt“-Abfrage nur für die eigene uid', async () => {
    await join(bob(), 'bob', 'geheim123');
    await assertSucceeds(getDocs(query(collectionGroup(bob(), 'tracks'), where('editors', 'array-contains', 'bob'))));
    await assertFails(getDocs(query(collectionGroup(carol(), 'tracks'), where('editors', 'array-contains', 'bob'))));
    await assertFails(getDocs(collectionGroup(bob(), 'tracks')));
  });
  it('Bearbeiter:in kann sich selbst entfernen, aber niemand anderen', async () => {
    await join(bob(), 'bob', 'geheim123');
    await join(carol(), 'carol', 'geheim123');
    await assertFails(updateDoc(doc(bob(), T), { editors: arrayRemove('carol'), 'editorNames.carol': deleteField() }));
    await assertSucceeds(updateDoc(doc(bob(), T), { editors: arrayRemove('bob'), 'editorNames.bob': deleteField() }));
    await assertFails(getDoc(doc(bob(), T)));
  });
  it('Besitzer:in verwaltet Link und Bearbeiter:innen', async () => {
    await join(bob(), 'bob', 'geheim123');
    await assertSucceeds(updateDoc(doc(alice(), T), { editToken: 'neu456' }));
    await assertSucceeds(updateDoc(doc(alice(), T), { editors: arrayRemove('bob'), 'editorNames.bob': deleteField() }));
    await assertFails(getDoc(doc(bob(), `${T}/data/geo`)));
  });
});
