// Network helpers with timeout, a small cache and understandable error messages.
import { signedInNow } from '../services/fb';

export type NetErrorKind = 'offline' | 'timeout' | 'http' | 'parse' | 'notfound' | 'aborted';

export class NetError extends Error {
  constructor(message: string, public kind: NetErrorKind, public status?: number, public source?: string) {
    super(message);
  }
}

const memo = new Map<string, { t: number; v: unknown }>();

export interface FetchOpts {
  timeout?: number; signal?: AbortSignal; ttl?: number; source?: string; init?: RequestInit;
  /** Keep the response in the browser's Cache Storage (survives reloads; fresh for `ttl`) */
  persist?: boolean;
  /** How old a stored response may be when the service fails or limits requests (ms) – shown instead of an error */
  staleOk?: number;
}

// ---------- Rate limits (HTTP 429) ----------
/** Host → time until which no further requests are sent (after a 429). */
/** Host of an absolute or relative URL (relative ones, e.g. /data/…, belong to our own origin). */
const hostOf = (url: string) => new URL(url, globalThis.location?.href ?? 'http://localhost/').host;
const cooldown = new Map<string, { until: number; message: string }>();
/** Open-Meteo answers 429 with a reason ("Minutely/Hourly/Daily API request limit exceeded"): pause accordingly. */
function limitPause(source: string | undefined, reason: string): { until: number; message: string } {
  const now = new Date();
  const who = source ?? 'Der Dienst';
  if (/daily/i.test(reason)) {
    const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
    return { until: next, message: `${who}: Tageslimit erreicht, wieder ab ${new Date(next).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} Uhr.` };
  }
  if (/hourly/i.test(reason)) {
    const next = new Date(now); next.setMinutes(60, 0, 0);
    return { until: next.getTime(), message: `${who} überlastet, wieder ab ${next.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} Uhr.` };
  }
  return { until: Date.now() + 65_000, message: `${who} überlastet, in einer Minute wieder.` };
}

// ---------- Persistent response cache ----------
const STORE = 'firno-api-v1';
const hasStore = () => typeof caches !== 'undefined' && typeof window !== 'undefined' && window.isSecureContext;
async function readStored<T>(url: string): Promise<{ t: number; v: T } | null> {
  if (!hasStore()) return null;
  try {
    const res = await (await caches.open(STORE)).match(url);
    if (!res) return null;
    return { t: Number(res.headers.get('x-firno-time')) || 0, v: (await res.json()) as T };
  } catch { return null; }
}
async function writeStored(url: string, v: unknown) {
  if (!hasStore()) return;
  try {
    const c = await caches.open(STORE);
    await c.put(url, new Response(JSON.stringify(v), { headers: { 'content-type': 'application/json', 'x-firno-time': String(Date.now()) } }));
    // Now and then drop entries older than 30 days (every map click stores a forecast)
    if (Math.random() < 0.03) {
      for (const req of await c.keys()) {
        const r = await c.match(req);
        if (!r || Date.now() - (Number(r.headers.get('x-firno-time')) || 0) > 30 * 86400_000) await c.delete(req);
      }
    }
  } catch { /* quota or private mode – the memory cache still works */ }
}

async function doFetch(url: string, o: FetchOpts): Promise<Response> {
  // Offline without a service worker: abort right away; with a service worker the last response may come from the cache
  if (typeof navigator !== 'undefined' && navigator.onLine === false && !navigator.serviceWorker?.controller) {
    throw new NetError('Keine Internetverbindung.', 'offline', undefined, o.source);
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort('timeout'), o.timeout ?? 15000);
  const onAbort = () => ctrl.abort('aborted');
  o.signal?.addEventListener('abort', onAbort);
  try {
    const res = await fetch(url, { ...o.init, signal: ctrl.signal });
    if (res.status === 404) throw new NetError(`${o.source ?? 'Daten'}: nicht gefunden.`, 'notfound', 404, o.source);
    if (res.status === 429) {
      let reason = '';
      try { reason = String(((await res.json()) as { reason?: string }).reason ?? ''); } catch { /* no JSON body */ }
      const pause = limitPause(o.source, reason);
      cooldown.set(hostOf(url), pause);
      throw new NetError(pause.message, 'http', 429, o.source);
    }
    if (!res.ok) throw new NetError(`${o.source ?? 'Der Dienst'} antwortet nicht (Fehler ${res.status}).`, 'http', res.status, o.source);
    return res;
  } catch (e) {
    if (e instanceof NetError) throw e;
    if (ctrl.signal.aborted) {
      if (o.signal?.aborted) throw new NetError('Abgebrochen', 'aborted', undefined, o.source);
      throw new NetError(`${o.source ?? 'Der Dienst'} antwortet zu langsam.`, 'timeout', undefined, o.source);
    }
    throw new NetError(`${o.source ?? 'Der Dienst'} nicht erreichbar.`, 'offline', undefined, o.source);
  } finally {
    clearTimeout(timer);
    o.signal?.removeEventListener('abort', onAbort);
  }
}

const inflight = new Map<string, Promise<unknown>>();

function untilAbort<T>(p: Promise<T>, signal: AbortSignal, source?: string): Promise<T> {
  const aborted = () => new NetError('Abgebrochen', 'aborted', undefined, source);
  if (signal.aborted) return Promise.reject(aborted());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(aborted());
    signal.addEventListener('abort', onAbort, { once: true });
    p.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

export async function getJSON<T>(url: string, o: FetchOpts = {}): Promise<T> {
  if (o.ttl) {
    const hit = memo.get(url);
    if (hit && Date.now() - hit.t < o.ttl) return hit.v as T;
  }
  // The same request already running (e.g. two panels asking for the same summit, or a prefetch on hover) → share it.
  // A caller with its own signal joins too, but its abort only stops its own wait, not the shared request.
  const running = inflight.get(url) as Promise<T> | undefined;
  if (running) return o.signal ? untilAbort(running, o.signal, o.source) : running;
  const job = load<T>(url, o);
  if (!o.signal) { inflight.set(url, job); void job.finally(() => inflight.delete(url)).catch(() => {}); }
  return job;
}

async function load<T>(url: string, o: FetchOpts): Promise<T> {
  const remember = (v: T, t = Date.now()) => {
    if (o.ttl) { memo.set(url, { t, v }); if (memo.size > 300) memo.delete(memo.keys().next().value!); }
    return v;
  };
  const stored = o.persist ? await readStored<T>(url) : null;
  if (stored && o.ttl && Date.now() - stored.t < o.ttl) return remember(stored.v, stored.t);
  const usable = stored && Date.now() - stored.t < (o.staleOk ?? 0) ? stored : null;
  // Paused after a 429: don't ask again before the limit is reset
  const pause = cooldown.get(hostOf(url));
  if (pause && Date.now() < pause.until) {
    if (usable) return usable.v;
    throw new NetError(pause.message, 'http', 429, o.source);
  }
  try {
    const res = await doFetch(url, o);
    let v: T;
    try { v = (await res.json()) as T; } catch { throw new NetError(`${o.source ?? 'Der Dienst'}: ungültige Daten.`, 'parse', undefined, o.source); }
    if (o.persist) void writeStored(url, v);
    return remember(v);
  } catch (e) {
    // Service down, limited or offline: the last stored answer is better than an error
    if (usable && e instanceof NetError && e.kind !== 'aborted' && e.kind !== 'notfound') return usable.v;
    throw e;
  }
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
export function friendlyError(e: unknown, fallback = 'Das hat nicht geklappt. Bitte erneut versuchen.'): string {
  if (!e) return fallback;
  if (e instanceof NetError) return e.message;
  const code = (e as { code?: string }).code;
  if (code && FIREBASE_MESSAGES[code]) return FIREBASE_MESSAGES[code];
  if (code?.startsWith('auth/')) return 'Anmeldung fehlgeschlagen. Bitte Eingaben prüfen und erneut versuchen.';
  if (code === 'unauthenticated' || (code === 'permission-denied' && !signedInNow())) return 'Bitte anmelden.';
  // Signed in and still denied (after authed() refreshed the token): the tour is gone or no longer shared with you.
  if (code === 'permission-denied') return 'Nicht möglich. Tour gelöscht oder Freigabe beendet?';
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
