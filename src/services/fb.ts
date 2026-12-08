// Load Firebase (auth, Firestore, Functions) only on demand: the SDK is ~200 KB (gzip) and is not
// needed for the map itself. Signed-in users load it right after the first paint, everyone else only
// when a feature needs it (e.g. "Anmelden", a share link) – see startAuth().
type FB = typeof import('../firebase');
let p: Promise<FB> | null = null;
let loaded: FB | null = null;
const waiting: ((f: FB) => void)[] = [];

export const fb = (): Promise<FB> => (p ??= import('../firebase').then((f) => {
  loaded = f;
  for (const cb of waiting.splice(0)) cb(f);
  return f;
}));

/** Call once Firebase is loaded – regardless of who triggered the load (does not load anything itself). */
export function onFirebase(cb: (f: FB) => void) {
  if (loaded) cb(loaded); else waiting.push(cb);
}

/** Is someone signed in right now? (false while Firebase is not loaded yet) */
export const signedInNow = () => !!loaded?.auth.currentUser;

const FLAG = 'firno:signedIn';
/** Remember on this device that someone is signed in – lets the next start load Firebase right away, even if the login
 *  itself is still in IndexedDB (older versions). */
export function rememberLogin(on: boolean) {
  try { if (on) localStorage.setItem(FLAG, '1'); else localStorage.removeItem(FLAG); } catch { /* private mode */ }
}

/** Is there a stored login? (Firebase keeps it in localStorage with browserLocalPersistence.) */
export function hasStoredLogin(): boolean {
  try {
    if (localStorage.getItem(FLAG)) return true;
    for (let i = 0; i < localStorage.length; i++) if (localStorage.key(i)?.startsWith('firebase:authUser:')) return true;
  } catch { /* private mode */ }
  return false;
}
