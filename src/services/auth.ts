import { fb, hasStoredLogin, onFirebase } from './fb';
import { useApp, toast, savedTheme } from '../store/app';
import { loadProfile, subscribeTracks, subscribeSharedTracks, deleteAccountEverywhere, saveProfile, type TrackDoc } from './db';
import { friendlyError } from '../lib/net';

let unsubTracks: (() => void) | null = null;
let unsubShared: (() => void) | null = null;
/** Name aus dem Registrierungsformular – onAuthStateChanged feuert vor updateProfile, sonst landet der E-Mail-Präfix im Profil. */
let pendingName: string | null = null;

/** Eigene Touren und mir freigegebene Touren zu einer Liste zusammenführen (neueste zuerst). */
function trackFeed(uid: string) {
  let own: TrackDoc[] | null = null, shared: TrackDoc[] = [];
  const push = () => { if (own) useApp.getState().setTracks([...own, ...shared].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.createdAt - a.createdAt))); };
  unsubTracks = subscribeTracks(uid, (t) => { own = t; push(); }, (e) => useApp.getState().setTracksError(friendlyError(e, 'Deine Touren konnten nicht geladen werden.')));
  // Fehler hier (z. B. fehlender Index direkt nach dem Deploy) dürfen die eigenen Touren nicht blockieren.
  unsubShared = subscribeSharedTracks(uid, (t) => { shared = t.filter((x) => x.ownerUid !== uid); push(); }, (e) => console.warn('Geteilte Touren nicht geladen', e));
}

/** Anmeldung beobachten. Firebase lädt erst, wenn es gebraucht wird: mit gespeicherter Anmeldung (oder Rückkehr vom
 *  Google-Login) sofort, sonst sobald die Karte steht – spätestens nach 4 s. */
let authStarted = false;
export function startAuth() {
  if (authStarted) return; // React StrictMode ruft Effekte doppelt auf
  authStarted = true;
  // Wer auch immer Firebase zuerst lädt (z. B. „Anmelden“ vor Ablauf der Wartezeit) – die Anmeldung wird beobachtet.
  onFirebase(listen);
  const go = () => { void fb(); };
  // Sofort laden: gespeicherte Anmeldung, Rückkehr vom Google-Login (Redirect) oder Seiten, die das Konto brauchen
  const pendingRedirect = (() => { try { return Object.keys(sessionStorage).some((k) => k.startsWith('firebase:')); } catch { return false; } })();
  if (hasStoredLogin() || pendingRedirect || /^\/(s\/|konto)/.test(location.pathname) || location.search.includes('bearbeiten')) go();
  else {
    const mapReady = () => performance.getEntriesByName('firno:map-idle').length > 0;
    const t = setInterval(() => { if (mapReady()) { clearInterval(t); go(); } }, 250);
    setTimeout(() => { clearInterval(t); go(); }, 4000);
  }
}

function listen(f: Awaited<ReturnType<typeof fb>>) {
  const { auth } = f;
  f.getRedirectResult(auth).catch((e) => toast({ kind: 'error', text: friendlyError(e) }));
  f.onAuthStateChanged(auth, async (u) => {
    const s = useApp.getState();
    unsubTracks?.(); unsubShared?.();
    unsubTracks = null; unsubShared = null;
    if (!u) { s.setUser(null); return; }
    s.setUser({
      uid: u.uid, email: u.email, displayName: u.displayName, photoURL: u.photoURL, emailVerified: u.emailVerified,
      providers: u.providerData.map((p) => p.providerId),
    });
    trackFeed(u.uid);
    try {
      const profile = await loadProfile(u.uid, pendingName || u.displayName || u.email?.split('@')[0] || 'Bergfreund:in');
      pendingName = null;
      useApp.getState().setProfile(profile);
      // Zuletzt auf diesem Gerät gewähltes Design hat Vorrang; das Profil wird angeglichen.
      const local = savedTheme();
      if (local && local !== profile.settings.theme) {
        const settings = { ...profile.settings, theme: local };
        useApp.getState().setProfile({ ...profile, settings });
        void saveProfile(u.uid, { settings }).catch(() => { /* offline – nächstes Mal */ });
      } else if (!local && profile.settings.theme) useApp.getState().setTheme(profile.settings.theme);
      if (profile.status === 'paused') {
        useApp.getState().openDialog({
          type: 'confirm', title: 'Willkommen zurück', confirmLabel: 'Konto reaktivieren',
          text: 'Dein Konto ist pausiert. Deine Touren sind erhalten, Freigaben wurden beim Pausieren beendet. Möchtest du firno wieder normal nutzen?',
          onConfirm: async () => {
            await saveProfile(u.uid, { status: 'active', pausedAt: null });
            useApp.getState().setProfile({ ...profile, status: 'active', pausedAt: null });
            toast({ kind: 'success', text: 'Konto ist wieder aktiv.' });
          },
        });
      }
    } catch (e) {
      toast({ kind: 'error', text: friendlyError(e, 'Profil konnte nicht geladen werden.') });
    }
  });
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
      await f.signInWithRedirect(f.auth, provider);
      return;
    }
    throw e;
  }
}

export const signInEmail = async (email: string, pw: string) => { const f = await fb(); return f.signInWithEmailAndPassword(f.auth, email.trim(), pw); };

export async function register(name: string, email: string, pw: string) {
  const f = await fb();
  pendingName = name.trim() || null;
  const cred = await f.createUserWithEmailAndPassword(f.auth, email.trim(), pw);
  if (name.trim()) await f.updateProfile(cred.user, { displayName: name.trim() });
  await f.sendEmailVerification(cred.user).catch(() => {});
  return cred.user;
}

export const resetPassword = async (email: string) => { const f = await fb(); return f.sendPasswordResetEmail(f.auth, email.trim()); };

export async function resendVerification() {
  const f = await fb();
  if (f.auth.currentUser) await f.sendEmailVerification(f.auth.currentUser);
}

export async function signOut() {
  const f = await fb();
  unsubTracks?.();
  unsubTracks = null;
  await f.signOut(f.auth);
}

export async function deleteAccount() {
  const f = await fb();
  const u = f.auth.currentUser;
  if (!u) return;
  const mode = await deleteAccountEverywhere(u.uid, useApp.getState().tracks.filter((t) => !t.ownerUid || t.ownerUid === u.uid));
  unsubTracks?.();
  unsubTracks = null;
  if (mode === 'client') await f.deleteUser(u);
  else await f.signOut(f.auth).catch(() => {});
}

/** Design wählen: sofort anwenden, lokal merken und – wenn angemeldet – im Profil speichern. */
export function chooseTheme(theme: 'system' | 'light' | 'dark') {
  const s = useApp.getState();
  s.setTheme(theme);
  if (s.user && s.profile && s.profile.settings.theme !== theme) {
    const settings = { ...s.profile.settings, theme };
    s.setProfile({ ...s.profile, settings });
    void saveProfile(s.user.uid, { settings }).catch(() => { /* lokal bleibt gespeichert */ });
  }
}
