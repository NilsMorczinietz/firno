// Load Firebase (auth, Firestore, Functions) only on demand: the SDK is ~200 KB (gzip) and is not
// needed for the map itself. Signed-in users load it right after the first paint,
// everyone else only once the map is ready (or as soon as a feature needs it, e.g. "Anmelden").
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

/** Is there a stored login? (Firebase keeps it in localStorage with browserLocalPersistence.) */
export function hasStoredLogin(): boolean {
  try {
    for (let i = 0; i < localStorage.length; i++) if (localStorage.key(i)?.startsWith('firebase:authUser:')) return true;
  } catch { /* private mode */ }
  return false;
}

/** Return a Firestore subscription immediately with an unsubscribe function, even though the SDK is still loading. */
export function lazySubscribe(start: (f: FB) => () => void): () => void {
  let stop: (() => void) | null = null;
  let dead = false;
  void fb().then((f) => { if (!dead) stop = start(f); });
  return () => { dead = true; stop?.(); };
}
