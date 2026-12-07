// Firebase initialisation. The web config is public (not a secret);
// the data is protected by authentication and the Firestore rules.
import { initializeApp } from 'firebase/app';
import { getAuth, connectAuthEmulator, browserLocalPersistence, setPersistence } from 'firebase/auth';
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, connectFirestoreEmulator, memoryLocalCache, type Firestore } from 'firebase/firestore';
import { getFunctions, connectFunctionsEmulator } from 'firebase/functions';

const firebaseConfig = {
  apiKey: 'AIzaSyDOZYNAd239MZmVc-p1GtZg0WcYsN6zPLE',
  authDomain: 'firno-de.firebaseapp.com',
  projectId: 'firno-de',
  storageBucket: 'firno-de.firebasestorage.app',
  messagingSenderId: '219231123625',
  appId: '1:219231123625:web:5c0fa5111aee9b874d51b8',
  // measurementId intentionally unused: no analytics cookies without consent (TTDSG/GDPR).
};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
auth.languageCode = 'de';
setPersistence(auth, browserLocalPersistence).catch(() => {});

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
} from 'firebase/auth';
