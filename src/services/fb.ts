// Firebase (Anmeldung, Firestore, Functions) erst bei Bedarf laden: Das SDK ist ~200 KB (gzip) groß und wird
// für die Karte selbst nicht gebraucht. Angemeldete Nutzer:innen laden es gleich nach dem ersten Bild,
// alle anderen erst, wenn die Karte steht (oder sobald eine Funktion es braucht, z. B. „Anmelden“).
type FB = typeof import('../firebase');
let p: Promise<FB> | null = null;
let loaded: FB | null = null;
const waiting: ((f: FB) => void)[] = [];

export const fb = (): Promise<FB> => (p ??= import('../firebase').then((f) => {
  loaded = f;
  for (const cb of waiting.splice(0)) cb(f);
  return f;
}));

/** Aufrufen, sobald Firebase geladen ist – egal, wer das Laden ausgelöst hat (lädt selbst nichts). */
export function onFirebase(cb: (f: FB) => void) {
  if (loaded) cb(loaded); else waiting.push(cb);
}

/** Gibt es eine gespeicherte Anmeldung? (Firebase legt sie mit browserLocalPersistence im localStorage ab.) */
export function hasStoredLogin(): boolean {
  try {
    for (let i = 0; i < localStorage.length; i++) if (localStorage.key(i)?.startsWith('firebase:authUser:')) return true;
  } catch { /* privat-Modus */ }
  return false;
}

/** Eine Firestore-Abo-Funktion sofort mit Abmelde-Funktion zurückgeben, obwohl das SDK erst noch lädt. */
export function lazySubscribe(start: (f: FB) => () => void): () => void {
  let stop: (() => void) | null = null;
  let dead = false;
  void fb().then((f) => { if (!dead) stop = start(f); });
  return () => { dead = true; stop?.(); };
}
