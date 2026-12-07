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
  it('owner may write and read profile', async () => {
    await assertSucceeds(setDoc(doc(alice(), 'users/alice'), { displayName: 'A', status: 'active' }));
    await assertSucceeds(getDoc(doc(alice(), 'users/alice')));
  });
  it('other users\' profiles are off limits', async () => {
    await assertFails(getDoc(doc(bob(), 'users/alice')));
    await assertFails(setDoc(doc(bob(), 'users/alice'), { displayName: 'X' }));
  });
  it('unknown fields and status values are rejected', async () => {
    await assertFails(setDoc(doc(alice(), 'users/alice'), { displayName: 'A', admin: true }));
    await assertFails(setDoc(doc(alice(), 'users/alice'), { status: 'superuser' }));
  });
});

describe('tracks', () => {
  it('own tours: read, update, delete', async () => {
    await assertSucceeds(getDoc(doc(alice(), 'users/alice/tracks/t1')));
    await assertSucceeds(updateDoc(doc(alice(), 'users/alice/tracks/t1'), { name: 'New' }));
    await assertSucceeds(setDoc(doc(alice(), 'users/alice/tracks/t1/data/geo'), { points: 'x' }));
    await assertSucceeds(deleteDoc(doc(alice(), 'users/alice/tracks/t1')));
  });
  it('other users\' tours and geometry are off limits', async () => {
    await assertFails(getDoc(doc(bob(), 'users/alice/tracks/t1')));
    await assertFails(getDoc(doc(anon(), 'users/alice/tracks/t1/data/geo')));
    await assertFails(setDoc(doc(bob(), 'users/alice/tracks/t2'), track));
  });
  it('validation: name, kind, markers', async () => {
    await assertFails(setDoc(doc(alice(), 'users/alice/tracks/t2'), { ...track, name: '' }));
    await assertFails(setDoc(doc(alice(), 'users/alice/tracks/t2'), { ...track, kind: 'hack' }));
    await assertFails(setDoc(doc(alice(), 'users/alice/tracks/t2'), { ...track, markers: Array.from({ length: 201 }, () => ({})) }));
  });
});

describe('shares', () => {
  it('anyone with the link may read a share', async () => {
    await assertSucceeds(getDoc(doc(anon(), 'shares/s1')));
  });
  it('other users\' shares cannot be listed', async () => {
    await assertFails(getDocs(collection(anon(), 'shares')));
    await assertFails(getDocs(query(collection(bob(), 'shares'), where('ownerUid', '==', 'alice'))));
    await assertSucceeds(getDocs(query(collection(alice(), 'shares'), where('ownerUid', '==', 'alice'))));
  });
  it('only the owner creates, updates, deletes', async () => {
    await assertFails(setDoc(doc(bob(), 'shares/s2'), share));
    await assertSucceeds(setDoc(doc(bob(), 'shares/s3'), { ...share, ownerUid: 'bob' }));
    await assertFails(updateDoc(doc(bob(), 'shares/s1'), { name: 'X' }));
    await assertFails(deleteDoc(doc(bob(), 'shares/s1')));
    await assertSucceeds(deleteDoc(doc(alice(), 'shares/s1')));
  });
});

describe('bulletins', () => {
  it('publicly readable, never writable by the client', async () => {
    await assertSucceeds(getDoc(doc(anon(), 'bulletins/2026-12-07_DE-BY')));
    await assertFails(setDoc(doc(alice(), 'bulletins/x'), { a: 1 }));
  });
});

describe('co-editing', () => {
  const T = 'users/alice/tracks/t1';
  const join = (db: ReturnType<typeof bob>, uid: string, token: string) => updateDoc(doc(db, T), { editors: arrayUnion(uid), [`editorNames.${uid}`]: 'Name', joinToken: token });
  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (c) => {
      await setDoc(doc(c.firestore(), T), { ...track, editToken: 'secret123', editors: [], editorNames: {} });
      await setDoc(doc(c.firestore(), `${T}/data/geo`), { points: 'x' });
    });
  });
  it('joining only with a valid token and only for oneself', async () => {
    await assertFails(join(bob(), 'bob', 'wrong'));
    await assertFails(join(bob(), 'carol', 'secret123'));
    await assertFails(join(anon(), 'anon', 'secret123'));
    await assertSucceeds(join(bob(), 'bob', 'secret123'));
  });
  it('no joining when the link is disabled', async () => {
    await env.withSecurityRulesDisabled(async (c) => { await updateDoc(doc(c.firestore(), T), { editToken: null }); });
    await assertFails(join(bob(), 'bob', 'secret123'));
  });
  it('no other fields may change when joining', async () => {
    await assertFails(updateDoc(doc(bob(), T), { editors: arrayUnion('bob'), 'editorNames.bob': 'B', joinToken: 'secret123', name: 'Hijacked' }));
  });
  it('editor: read, change content and geometry – but not sharing, rights, deletion', async () => {
    await join(bob(), 'bob', 'secret123');
    await assertSucceeds(getDoc(doc(bob(), T)));
    await assertSucceeds(getDoc(doc(bob(), `${T}/data/geo`)));
    await assertSucceeds(updateDoc(doc(bob(), T), { name: 'Shared', notes: 'Meet at 8 am', markers: [] }));
    await assertSucceeds(setDoc(doc(bob(), `${T}/data/geo`), { points: 'y' }));
    await assertFails(updateDoc(doc(bob(), T), { shareId: 'x' }));
    await assertFails(updateDoc(doc(bob(), T), { editToken: 'new' }));
    await assertFails(updateDoc(doc(bob(), T), { excludeFromModel: true }));
    await assertFails(updateDoc(doc(bob(), T), { editors: arrayUnion('carol') }));
    await assertFails(deleteDoc(doc(bob(), T)));
  });
  it('"shared with me" query only for your own uid', async () => {
    await join(bob(), 'bob', 'secret123');
    await assertSucceeds(getDocs(query(collectionGroup(bob(), 'tracks'), where('editors', 'array-contains', 'bob'))));
    await assertFails(getDocs(query(collectionGroup(carol(), 'tracks'), where('editors', 'array-contains', 'bob'))));
    await assertFails(getDocs(collectionGroup(bob(), 'tracks')));
  });
  it('editor can remove themselves but nobody else', async () => {
    await join(bob(), 'bob', 'secret123');
    await join(carol(), 'carol', 'secret123');
    await assertFails(updateDoc(doc(bob(), T), { editors: arrayRemove('carol'), 'editorNames.carol': deleteField() }));
    await assertSucceeds(updateDoc(doc(bob(), T), { editors: arrayRemove('bob'), 'editorNames.bob': deleteField() }));
    await assertFails(getDoc(doc(bob(), T)));
  });
  it('owner manages link and editors', async () => {
    await join(bob(), 'bob', 'secret123');
    await assertSucceeds(updateDoc(doc(alice(), T), { editToken: 'new456' }));
    await assertSucceeds(updateDoc(doc(alice(), T), { editors: arrayRemove('bob'), 'editorNames.bob': deleteField() }));
    await assertFails(getDoc(doc(bob(), `${T}/data/geo`)));
  });
});
