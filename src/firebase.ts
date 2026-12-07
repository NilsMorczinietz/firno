// Firebase-Initialisierung. Die Web-Konfiguration ist öffentlich (kein Geheimnis);
// geschützt werden die Daten durch Authentifizierung und die Firestore-Regeln.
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
  // measurementId absichtlich nicht genutzt: keine Analyse-Cookies ohne Einwilligung (TTDSG/DSGVO).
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

// Diese Datei wird nur per dynamischem Import geladen (src/services/fb.ts) – Firebase ist ~200 KB groß und
// soll den Kartenstart nicht bremsen. Deshalb hier alle benötigten SDK-Funktionen gebündelt weiterreichen.
export {
  collection, collectionGroup, doc, getDoc, getDocs, onSnapshot, orderBy, query, setDoc, updateDoc, where, writeBatch, deleteDoc,
  arrayUnion, arrayRemove, deleteField,
} from 'firebase/firestore';
export { httpsCallable } from 'firebase/functions';
export {
  onAuthStateChanged, signInWithPopup, signInWithRedirect, GoogleAuthProvider, signInWithEmailAndPassword,
  createUserWithEmailAndPassword, sendPasswordResetEmail, sendEmailVerification, updateProfile, signOut, deleteUser, getRedirectResult,
} from 'firebase/auth';
