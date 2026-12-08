import { fb, hasStoredLogin, onFirebase, rememberLogin, signedInNow } from './fb';
import { useApp, toast, savedTheme } from '../store/app';
import { loadProfile, subscribeTracks, subscribeSharedTracks, deleteAccountEverywhere, saveProfile, DEFAULT_SETTINGS, type TrackDoc, type Profile } from './db';
import { friendlyError, sleep } from '../lib/net';

/** Stops the Firestore listeners of the signed-in person (null = none running). */
let stopFeed: (() => void) | null = null;
/** Name from the sign-up form – onAuthStateChanged fires before updateProfile, otherwise the email prefix would end up in the profile. */
let pendingName: string | null = null;
/** Set while this tab signs out or deletes the account on purpose – no "you were signed out" hint then. */
let leaving = false;
const REDIRECT = 'firno:authRedirect';

/** Merge own tours and tours shared with me into one list (newest first). */
function startFeed(uid: string) {
  stopFeed?.();
  let own: TrackDoc[] | null = null, shared: TrackDoc[] = [];
  const push = () => { if (own) useApp.getState().setTracks([...own, ...shared].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.createdAt - a.createdAt))); };
  const a = subscribeTracks(uid, (t) => { own = t; push(); }, (e) => useApp.getState().setTracksError(friendlyError(e, 'Deine Touren konnten nicht geladen werden.')));
  // Errors here (e.g. a missing index right after deploying) must not block the user's own tours.
  const b = subscribeSharedTracks(uid, (t) => { shared = t.filter((x) => x.ownerUid !== uid); push(); }, (e) => console.warn('Shared tours not loaded', e));
  stopFeed = () => { a(); b(); stopFeed = null; };
}

/** Listen to the tour list again (button after a loading error). */
export function retryTracks() {
  const u = useApp.getState().user;
  if (!u) return;
  useApp.getState().setTracksError(null);
  startFeed(u.uid);
}

/** Is a login stored only in Firebase's IndexedDB (versions before the localStorage flag)? Opens the database
 *  read-only and never creates it. */
function idbLogin(): Promise<boolean> {
  return new Promise((res) => {
    try {
      const r = indexedDB.open('firebaseLocalStorageDb');
      r.onupgradeneeded = () => { r.transaction?.abort(); res(false); }; // didn't exist – don't create it
      r.onerror = () => res(false);
      r.onsuccess = () => {
        const db = r.result;
        try {
          if (!db.objectStoreNames.contains('firebaseLocalStorage')) { db.close(); res(false); return; }
          const q = db.transaction('firebaseLocalStorage', 'readonly').objectStore('firebaseLocalStorage').count();
          q.onsuccess = () => { db.close(); res(q.result > 0); };
          q.onerror = () => { db.close(); res(false); };
        } catch { db.close(); res(false); }
      };
    } catch { res(false); }
  });
}

/** Watch the auth state. Firebase (~200 KB gzip) is only loaded when needed: immediately with a stored login, when
 *  returning from Google sign-in or on pages that need the account – otherwise not at all until a feature asks for it
 *  (sign-in, share link …). Signed-out visitors never download it. */
let authStarted = false;
export function startAuth() {
  if (authStarted) return; // React StrictMode runs effects twice
  authStarted = true;
  // Whoever loads Firebase first (e.g. "Anmelden" before the wait is over) – the auth state gets watched.
  onFirebase(listen);
  const go = () => { void fb(); };
  // Load immediately: stored login, return from Google sign-in (redirect) or pages that need the account
  const pendingRedirect = (() => { try { return Object.keys(sessionStorage).some((k) => k.startsWith('firebase:')); } catch { return false; } })();
  if (hasStoredLogin() || pendingRedirect || /^\/(s\/|konto)/.test(location.pathname) || location.search.includes('bearbeiten')) go();
  else {
    void idbLogin().then((has) => {
      if (has) { go(); return; }
      if (!signedInNow()) useApp.getState().setUser(null); // known: nobody signed in (unless Firebase got loaded meanwhile)
      // Signed in in another tab: pick it up here too
      const onStorage = () => { if (hasStoredLogin()) { window.removeEventListener('storage', onStorage); go(); } };
      window.addEventListener('storage', onStorage);
    });
  }
}

function listen(f: Awaited<ReturnType<typeof fb>>) {
  const { auth } = f;
  // Only report redirect errors if this tab actually started a redirect sign-in (otherwise every start could toast).
  let redirected = false;
  try { redirected = !!sessionStorage.getItem(REDIRECT); sessionStorage.removeItem(REDIRECT); } catch { /* private mode */ }
  if (redirected) f.getRedirectResult(auth).catch((e) => toast({ kind: 'error', text: friendlyError(e) }));

  let current: string | null | undefined; // undefined = auth state not known yet
  f.onAuthStateChanged(auth, (u) => {
    if ((u?.uid ?? null) === current) return; // same person – keep the listeners running
    const s = useApp.getState();
    // Signed in a moment ago (or at the last visit on this device) and now not – tell the person instead of failing later.
    const wasSignedIn = current != null || (current === undefined && hasStoredLogin());
    current = u?.uid ?? null;
    stopFeed?.();
    rememberLogin(!!u);
    if (!u) {
      s.setUser(null);
      if (wasSignedIn && !leaving) {
        toast({ kind: 'info', text: 'Du bist abgemeldet.', action: { label: 'Anmelden', run: () => useApp.getState().openDialog({ type: 'auth' }) } });
      }
      leaving = false;
      return;
    }
    s.setUser({
      uid: u.uid, email: u.email, displayName: u.displayName, photoURL: u.photoURL, emailVerified: u.emailVerified,
      providers: u.providerData.map((p) => p.providerId),
    });
    startFeed(u.uid);
    if (!u.emailVerified) watchVerified();
    void applyProfile(u.uid, pendingName || u.displayName || u.email?.split('@')[0] || 'Bergfreund:in', () => current === u.uid);
  });
}

/** Load (or create) the profile. It only holds the display name and settings – if it cannot be loaded (offline, flaky
 *  network) firno keeps working with the defaults and tries again a little later instead of showing an error. */
async function applyProfile(uid: string, fallbackName: string, stillCurrent: () => boolean) {
  let profile: Profile | null = null;
  for (const wait of [0, 2000, 8000]) {
    if (wait) await sleep(wait);
    if (!stillCurrent()) return;
    try { profile = await loadProfile(uid, fallbackName); break; } catch (e) { console.warn('Profile not loaded', e); }
  }
  if (!stillCurrent()) return;
  pendingName = null;
  if (!profile) {
    if (!useApp.getState().profile) useApp.getState().setProfile({ displayName: fallbackName, settings: DEFAULT_SETTINGS, status: 'active', createdAt: Date.now(), updatedAt: Date.now() });
    return;
  }
  useApp.getState().setProfile(profile);
  // Planning defaults (start, activity, condition → routing) for a plan that hasn't been touched yet
  const pl = useApp.getState().plan;
  if (!pl.waypoints.length && !pl.imported && !pl.dirty && !pl.savedId) useApp.getState().resetPlan();
  // The theme last chosen on this device takes precedence; the profile is updated to match.
  const local = savedTheme();
  if (local && local !== profile.settings.theme) {
    const settings = { ...profile.settings, theme: local };
    useApp.getState().setProfile({ ...profile, settings });
    void saveProfile(uid, { settings }).catch(() => { /* offline – next time */ });
  } else if (!local && profile.settings.theme) useApp.getState().setTheme(profile.settings.theme);
  if (profile.status === 'paused') {
    const p = profile;
    useApp.getState().openDialog({
      type: 'confirm', title: 'Willkommen zurück', confirmLabel: 'Konto reaktivieren',
      text: 'Dein Konto ist pausiert. Deine Touren sind erhalten, Freigaben wurden beim Pausieren beendet. Möchtest du firno wieder normal nutzen?',
      onConfirm: async () => {
        await saveProfile(uid, { status: 'active', pausedAt: null });
        useApp.getState().setProfile({ ...p, status: 'active', pausedAt: null });
        toast({ kind: 'success', text: 'Konto ist wieder aktiv.' });
      },
    });
  }
}

export async function signInGoogle() {
  const f = await fb();
  const provider = new f.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    await f.signInWithPopup(f.auth, provider);
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') {
      try { sessionStorage.setItem(REDIRECT, '1'); } catch { /* private mode */ }
      await f.signInWithRedirect(f.auth, provider);
      return;
    }
    throw e;
  }
}

/** Where the "Weiter" button of Firebase's confirmation page leads (continue URL; the domain must be authorized). */
function continueTo(path: string) {
  const o = location.origin;
  const base = /^(https:\/\/(firno\.de|firno-de\.web\.app)|http:\/\/localhost(:\d+)?)$/.test(o) ? o : 'https://firno.de';
  return { url: base + path };
}
/** Retry without the continue URL only if Firebase rejects that URL (other errors are passed on). */
const orPlain = <T,>(plain: () => Promise<T>) => (e: unknown): Promise<T> =>
  (/continue-uri|unauthorized-domain/.test((e as { code?: string })?.code ?? '') ? plain() : Promise.reject(e));

/** Email confirmed via the link (usually in another tab): Firebase only notices on a reload of the user – do that at
 *  start and whenever firno becomes visible again, and update the account page. */
let verifyListener = false;
async function refreshVerified() {
  const f = await fb();
  const u = f.auth.currentUser;
  if (!u || u.emailVerified || !u.providerData.some((p) => p.providerId === 'password')) return;
  try { await f.reload(u); } catch { return; }
  const cur = useApp.getState().user;
  if (u.emailVerified && cur?.uid === u.uid && !cur.emailVerified) {
    useApp.getState().setUser({ ...cur, emailVerified: true });
    toast({ kind: 'success', text: 'E-Mail-Adresse bestätigt.' });
  }
}
function watchVerified() {
  void refreshVerified();
  if (verifyListener) return;
  verifyListener = true;
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void refreshVerified(); });
}

export const signInEmail = async (email: string, pw: string) => { const f = await fb(); return f.signInWithEmailAndPassword(f.auth, email.trim(), pw); };

export async function register(name: string, email: string, pw: string) {
  const f = await fb();
  pendingName = name.trim() || null;
  const cred = await f.createUserWithEmailAndPassword(f.auth, email.trim(), pw);
  if (name.trim()) await f.updateProfile(cred.user, { displayName: name.trim() });
  await f.sendEmailVerification(cred.user, continueTo('/konto')).catch(orPlain(() => f.sendEmailVerification(cred.user))).catch(() => {});
  return cred.user;
}

export const resetPassword = async (email: string) => { const f = await fb(); return f.sendPasswordResetEmail(f.auth, email.trim(), continueTo('/')).catch(orPlain(() => f.sendPasswordResetEmail(f.auth, email.trim()))); };

export async function resendVerification() {
  const f = await fb();
  const u = f.auth.currentUser;
  if (u) await f.sendEmailVerification(u, continueTo('/konto')).catch(orPlain(() => f.sendEmailVerification(u)));
}

export async function signOut() {
  const f = await fb();
  leaving = true;
  stopFeed?.(); // stop listening before the login is gone – no permission errors on the way out
  try { await f.signOut(f.auth); } catch (e) { leaving = false; throw e; }
}

export async function deleteAccount() {
  const f = await fb();
  const u = f.auth.currentUser;
  if (!u) return;
  const own = useApp.getState().tracks.filter((t) => !t.ownerUid || t.ownerUid === u.uid);
  leaving = true;
  stopFeed?.(); // the data is about to disappear – the listeners must not report that as an error
  try {
    const mode = await deleteAccountEverywhere(u.uid, own);
    if (mode === 'client') await f.deleteUser(u);
    else await f.signOut(f.auth).catch(() => {});
  } catch (e) {
    leaving = false;
    startFeed(u.uid);
    throw e;
  }
}

/** Choose a theme: apply immediately, remember locally and – if signed in – save to the profile. */
export function chooseTheme(theme: 'system' | 'light' | 'dark') {
  const s = useApp.getState();
  s.setTheme(theme);
  if (s.user && s.profile && s.profile.settings.theme !== theme) {
    const settings = { ...s.profile.settings, theme };
    s.setProfile({ ...s.profile, settings });
    void saveProfile(s.user.uid, { settings }).catch(() => { /* stays saved locally */ });
  }
}
