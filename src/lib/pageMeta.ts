// Title, description and indexing per URL – shared by the app (document head at runtime) and the build-time
// prerendering (scripts/prerender.mjs), so search engines and AI crawlers see the same as users.

export const SITE = 'https://firno.de';

export interface PageMeta { title: string; description: string; /** keep out of search indexes (still reachable) */ noindex?: boolean }

export const HOME_META: PageMeta = {
  title: 'firno – Winterwandern & Skitouren planen',
  description: 'firno – Winterwanderungen und Skitouren in den Alpen in 3D planen: Lawinenlage, Schnee, Wetter, Sonnenzeiten und deine persönliche Gehzeit-Prognose. Für Bayern, Österreich und die Schweiz.',
};

export const PAGE_META: Record<string, PageMeta> = {
  '/hilfe': {
    title: 'Hilfe und Lawinenkunde – firno',
    description: 'Antworten zu Tourenplanung, Gehzeit-Prognose und Lawinen-Check – und „Lawinen verstehen“: Gefahrenstufen, Reduktionsmethode, Schneebrett, Triebschnee, Sonne, Wald, Auslauf und Notfall, mit Schaubildern und Quellen.',
  },
  '/quellen': {
    title: 'Quellen und Lizenzen – firno',
    description: 'Offene Daten und Software hinter firno: Lawinenberichte der Warndienste, Höhenmodell, OpenStreetMap, Wettermodelle sowie die Methoden des Lawinen-Checks und der Gehzeit-Prognose.',
  },
  '/impressum': { title: 'Impressum – firno', description: 'Impressum von firno.', noindex: true },
  '/datenschutz': { title: 'Datenschutz – firno', description: 'Datenschutzerklärung von firno: welche Daten verarbeitet werden, Hosting, externe Datendienste und deine Rechte.', noindex: true },
  '/konto': { title: 'Konto – firno', description: 'Dein firno-Konto.', noindex: true },
};

export const metaFor = (path: string): PageMeta => PAGE_META[path] ?? HOME_META;
