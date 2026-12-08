// Display formats (German).

const nf1 = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1, minimumFractionDigits: 1 });
const nf0 = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 0 });

export const km = (m: number | null | undefined) => (m == null ? '–' : m < 1000 ? `${nf0.format(m)} m` : `${nf1.format(m / 1000)} km`);
export const meters = (m: number | null | undefined) => (m == null ? '–' : `${nf0.format(Math.round(m))} m`);
// Create Intl formatters once: toLocale…String with options rebuilds them on every call (expensive, especially when redrawing)
const nfd = new Map<number, Intl.NumberFormat>();
export const num = (v: number | null | undefined, digits = 0) => {
  if (v == null || !Number.isFinite(v)) return '–';
  let f = nfd.get(digits);
  if (!f) nfd.set(digits, (f = new Intl.NumberFormat('de-DE', { maximumFractionDigits: digits, minimumFractionDigits: digits })));
  return f.format(v);
};
export const pct = (v: number) => `${nf0.format(v * 100)} %`;
export const temp = (v: number | null | undefined) => (v == null ? '–' : `${nf0.format(Math.round(v))} °C`);

/** Seconds → "3:45 h" or "45 min" */
export function dur(s: number | null | undefined): string {
  if (s == null || !Number.isFinite(s)) return '–';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')} h`;
}

const fClock = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' });
const fLong = new Intl.DateTimeFormat('de-DE', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' });
const fShort = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
const fDay = new Intl.DateTimeFormat('de-DE', { weekday: 'short', day: 'numeric', month: 'numeric' });
const fWeekday = new Intl.DateTimeFormat('de-DE', { weekday: 'short' });
const asDate = (d: Date | number | string) => new Date(typeof d === 'string' && d.length === 10 ? `${d}T12:00:00` : d);

export const clock = (d: Date | number | null | undefined) => (d == null ? '–' : fClock.format(new Date(d)));

export const dateLong = (d: Date | number | string) => fLong.format(asDate(d));

/** "Di., 8.12." – compact, for narrow tables */
export const dateDay = (d: Date | number | string) => fDay.format(asDate(d));

export const dateShort = (d: Date | number | string) => fShort.format(asDate(d));

export const weekday = (d: string) => fWeekday.format(new Date(`${d}T12:00:00`));

export function relTime(ms: number): string {
  const diff = (Date.now() - ms) / 1000;
  if (diff < 90) return 'gerade eben';
  if (diff < 3600) return `vor ${Math.round(diff / 60)} min`;
  if (diff < 86400) return `vor ${Math.round(diff / 3600)} h`;
  return dateShort(ms);
}

export function plural(n: number, one: string, many: string) { return `${nf0.format(n)} ${n === 1 ? one : many}`; }
