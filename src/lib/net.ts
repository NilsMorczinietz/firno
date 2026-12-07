// Network helpers with timeout, a small cache and understandable error messages.
import { signedInNow } from '../services/fb';

export type NetErrorKind = 'offline' | 'timeout' | 'http' | 'parse' | 'notfound' | 'aborted';

export class NetError extends Error {
  constructor(message: string, public kind: NetErrorKind, public status?: number, public source?: string) {
    super(message);
  }
}

const memo = new Map<string, { t: number; v: unknown }>();

export interface FetchOpts { timeout?: number; signal?: AbortSignal; ttl?: number; source?: string; init?: RequestInit }

async function doFetch(url: string, o: FetchOpts): Promise<Response> {
  // Offline without a service worker: abort right away; with a service worker the last response may come from the cache
  if (typeof navigator !== 'undefined' && navigator.onLine === false && !navigator.serviceWorker?.controller) {
    throw new NetError('Keine Internetverbindung. Bitte Verbindung prüfen und erneut versuchen.', 'offline', undefined, o.source);
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort('timeout'), o.timeout ?? 15000);
  const onAbort = () => ctrl.abort('aborted');
  o.signal?.addEventListener('abort', onAbort);
  try {
    const res = await fetch(url, { ...o.init, signal: ctrl.signal });
    if (res.status === 404) throw new NetError(`${o.source ?? 'Daten'}: nicht gefunden.`, 'notfound', 404, o.source);
    if (!res.ok) throw new NetError(`${o.source ?? 'Der Dienst'} antwortet gerade nicht (Fehler ${res.status}). Bitte später erneut versuchen.`, 'http', res.status, o.source);
    return res;
  } catch (e) {
    if (e instanceof NetError) throw e;
    if (ctrl.signal.aborted) {
      if (o.signal?.aborted) throw new NetError('Abgebrochen', 'aborted', undefined, o.source);
      throw new NetError(`${o.source ?? 'Der Dienst'} braucht zu lange. Bitte erneut versuchen.`, 'timeout', undefined, o.source);
    }
    throw new NetError(`${o.source ?? 'Der Dienst'} ist nicht erreichbar. Bitte Verbindung prüfen.`, 'offline', undefined, o.source);
  } finally {
    clearTimeout(timer);
    o.signal?.removeEventListener('abort', onAbort);
  }
}

export async function getJSON<T>(url: string, o: FetchOpts = {}): Promise<T> {
  if (o.ttl) {
    const hit = memo.get(url);
    if (hit && Date.now() - hit.t < o.ttl) return hit.v as T;
  }
  const res = await doFetch(url, o);
  let v: T;
  try { v = (await res.json()) as T; } catch { throw new NetError(`${o.source ?? 'Der Dienst'} hat ungültige Daten geliefert.`, 'parse', undefined, o.source); }
  if (o.ttl) {
    memo.set(url, { t: Date.now(), v });
    if (memo.size > 300) memo.delete(memo.keys().next().value!);
  }
  return v;
}

export async function getText(url: string, o: FetchOpts = {}): Promise<string> {
  const res = await doFetch(url, o);
  return res.text();
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Firestore errors that mean "the backend did not accept this login (yet)". */
export const isAuthError = (e: unknown) => {
  const code = (e as { code?: string } | null)?.code;
  return code === 'permission-denied' || code === 'unauthenticated';
};

/** For display: turn any error into a friendly German sentence. */
export function friendlyError(e: unknown, fallback = 'Etwas ist schiefgelaufen. Bitte erneut versuchen.'): string {
  if (!e) return fallback;
  if (e instanceof NetError) return e.message;
  const code = (e as { code?: string }).code;
  if (code && FIREBASE_MESSAGES[code]) return FIREBASE_MESSAGES[code];
  if (code?.startsWith('auth/')) return 'Anmeldung fehlgeschlagen. Bitte Eingaben prüfen und erneut versuchen.';
  if (code === 'unauthenticated' || (code === 'permission-denied' && !signedInNow())) return 'Bitte melde dich an, um das zu tun.';
  // Signed in and still denied (after authed() refreshed the token): the tour is gone or no longer shared with you.
  if (code === 'permission-denied') return 'Das ist nicht (mehr) möglich – die Tour wurde vielleicht gelöscht oder die Freigabe beendet.';
  const msg = (e as Error).message;
  if (msg && /[äöüß]|\b(der|die|das|bitte|nicht)\b/i.test(msg)) return msg; // already German
  return fallback;
}

const FIREBASE_MESSAGES: Record<string, string> = {
  'auth/invalid-email': 'Diese E-Mail-Adresse ist ungültig.',
  'auth/missing-email': 'Bitte eine E-Mail-Adresse eingeben.',
  'auth/missing-password': 'Bitte ein Passwort eingeben.',
  'auth/invalid-credential': 'E-Mail oder Passwort stimmen nicht.',
  'auth/wrong-password': 'E-Mail oder Passwort stimmen nicht.',
  'auth/user-not-found': 'Zu dieser E-Mail gibt es kein Konto.',
  'auth/email-already-in-use': 'Mit dieser E-Mail gibt es bereits ein Konto. Bitte anmelden oder Passwort zurücksetzen.',
  'auth/weak-password': 'Das Passwort ist zu schwach. Bitte mindestens 8 Zeichen verwenden.',
  'auth/too-many-requests': 'Zu viele Versuche. Bitte einige Minuten warten.',
  'auth/network-request-failed': 'Keine Verbindung zum Anmeldedienst. Bitte Internet prüfen.',
  'auth/popup-closed-by-user': 'Anmeldefenster wurde geschlossen.',
  'auth/cancelled-popup-request': 'Anmeldung abgebrochen.',
  'auth/popup-blocked': 'Der Browser hat das Anmeldefenster blockiert. Bitte Pop-ups für firno erlauben.',
  'auth/requires-recent-login': 'Aus Sicherheitsgründen bitte einmal ab- und wieder anmelden und dann erneut versuchen.',
  'auth/user-disabled': 'Dieses Konto ist gesperrt.',
  'auth/operation-not-allowed': 'Diese Anmeldeart ist noch nicht freigeschaltet.',
  'auth/unauthorized-domain': 'Diese Adresse ist für die Anmeldung noch nicht freigegeben.',
  'unavailable': 'Der Server ist gerade nicht erreichbar. Deine Änderungen werden gespeichert, sobald die Verbindung zurück ist.',
  'resource-exhausted': 'Kontingent erschöpft. Bitte später erneut versuchen.',
  'deadline-exceeded': 'Der Server braucht zu lange. Bitte erneut versuchen.',
  'functions/unavailable': 'Der Server ist gerade nicht erreichbar. Bitte später erneut versuchen.',
  'functions/internal': 'Auf dem Server ist ein Fehler aufgetreten. Bitte später erneut versuchen.',
  'functions/unauthenticated': 'Bitte zuerst anmelden.',
};
