// Firebase initialisation. The web config is public (not a secret);
// the data is protected by authentication and the Firestore rules.
import { initializeApp } from 'firebase/app';
import { initializeAuth, connectAuthEmulator, browserLocalPersistence, indexedDBLocalPersistence, browserPopupRedirectResolver } from 'firebase/auth';
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, connectFirestoreEmulator, memoryLocalCache, type Firestore } from 'firebase/firestore';
import { getFunctions, connectFunctionsEmulator } from 'firebase/functions';

const firebaseConfig = {
  apiKey: 'AIzaSyDOZYNAd239MZmVc-p1GtZg0WcYsN6zPLE',
  // Sign-in helper pages (/__/auth/handler) on the app's own domain: Firebase Hosting serves them there, and browsers
  // that partition third-party storage (Safari, Firefox, newer Chrome) only keep a redirect sign-in on the same site.
  // Both domains are registered as OAuth redirect URIs; elsewhere (localhost, emulators) the default domain is used.
  authDomain: ['firno.de', 'firno-de.web.app'].includes(location.hostname) ? location.hostname : 'firno-de.firebaseapp.com',
  projectId: 'firno-de',
  storageBucket: 'firno-de.firebasestorage.app',
  messagingSenderId: '219231123625',
  appId: '1:219231123625:web:5c0fa5111aee9b874d51b8',
  // measurementId intentionally unused: no analytics cookies without consent (TTDSG/GDPR).
};

export const app = initializeApp(firebaseConfig);
// Persistence is fixed at initialisation. (getAuth() + a later setPersistence() moved the login between IndexedDB and
// localStorage on every start; other open tabs saw that as a brief sign-out, and Firestore requests issued in that gap
// failed with permission-denied.) localStorage comes first so hasStoredLogin() can see the login before the SDK loads;
// a login that older versions left in IndexedDB is migrated once.
export const auth = initializeAuth(app, {
  persistence: [browserLocalPersistence, indexedDBLocalPersistence],
  popupRedirectResolver: browserPopupRedirectResolver,
});
auth.languageCode = 'de';

let firestore: Firestore;
try {
  firestore = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
} catch {
  firestore = initializeFirestore(app, { localCache: memoryLocalCache() });
}
export const db = firestore;
export const functions = getFunctions(app, 'europe-west3');

export const USE_EMULATORS = import.meta.env.VITE_USE_EMULATORS === '1';
if (USE_EMULATORS) {
  const host = location.hostname;
  connectAuthEmulator(auth, `http://${host}:9099`, { disableWarnings: true });
  connectFirestoreEmulator(db, host, 8080);
  connectFunctionsEmulator(functions, host, 5001);
}

// This file is only loaded via dynamic import (src/services/fb.ts) – Firebase is ~200 KB and
// must not slow down the map start. So all required SDK functions are re-exported here in one bundle.
export {
  collection, collectionGroup, doc, getDoc, getDocs, onSnapshot, orderBy, query, setDoc, updateDoc, where, writeBatch, deleteDoc,
  arrayUnion, arrayRemove, deleteField,
} from 'firebase/firestore';
export { httpsCallable } from 'firebase/functions';
export {
  onAuthStateChanged, signInWithPopup, signInWithRedirect, GoogleAuthProvider, signInWithEmailAndPassword,
  createUserWithEmailAndPassword, sendPasswordResetEmail, sendEmailVerification, updateProfile, signOut, deleteUser, getRedirectResult,
  reload,
} from 'firebase/auth';
