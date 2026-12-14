// Build step after `vite build`: makes firno readable for search engines and AI agents that do not run JavaScript.
//  - dist/<page>.html for the content pages (help, sources, legal): the page rendered to static HTML inside #root,
//    with its own title, description, canonical URL and JSON-LD (React replaces it on start, like the boot shell)
//  - dist/sitemap.xml, dist/llms.txt (overview for language models, llmstxt.org) and dist/llms-full.txt (help and
//    avalanche chapter as Markdown)
// The pages are rendered with Vite's SSR module loader and a few browser stubs (the store reads location etc. on import).

import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = `${root}dist`;

// ---------- minimal browser environment for importing the app modules ----------
const mem = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), clear: () => m.clear(), key: () => null, length: 0 }; };
const stubs = {
  localStorage: mem(), sessionStorage: mem(), location: new URL('https://firno.de/'),
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  addEventListener() {}, removeEventListener() {},
  history: { length: 1, pushState() {}, replaceState() {}, state: null },
  document: {
    addEventListener() {}, removeEventListener() {}, documentElement: { dataset: {}, style: {} }, visibilityState: 'visible', hidden: false,
    querySelector: () => null, createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }), head: { appendChild() {} }, body: { appendChild() {} },
  },
};
for (const [k, v] of Object.entries(stubs)) Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
globalThis.window = globalThis;

const vite = await createServer({ root, configFile: `${root}vite.config.ts`, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', logLevel: 'error' });
let pages, meta;
try {
  pages = await vite.ssrLoadModule('/src/components/pages/Pages.tsx');
  meta = await vite.ssrLoadModule('/src/lib/pageMeta.ts');
} finally { await vite.close(); }
const req = createRequire(`${root}package.json`);
const { renderToStaticMarkup } = req('react-dom/server');
const { createElement } = req('react');
const { SITE, PAGE_META, HOME_META } = meta;

// ---------- helpers ----------
const esc = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const decode = (s) => s.replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
/** Plain text of an HTML fragment (diagrams dropped, their captions kept). */
const text = (html) => decode(html.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<(br|\/p|\/li|\/tr|\/h\d|\/figcaption)\s*\/?>/g, ' ').replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
/** Markdown of an HTML fragment: headings, paragraphs, lists, tables, links, bold. */
function markdown(html) {
  let s = html.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<button[\s\S]*?<\/button>/g, (b) => (b.includes('Quellen') ? '<p>Quellen:</p>' : '')).replace(/<label[\s\S]*?<\/label>/g, '').replace(/<footer[\s\S]*?<\/footer>/g, '');
  s = s.replace(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g, (_, h, t) => `[${text(t)}](${h.startsWith('/') ? SITE + h : h})`);
  s = s.replace(/<\/?(b|strong)>/g, '**').replace(/<\/?i>/g, '*');
  s = s.replace(/<h1[^>]*>([\s\S]*?)<\/h1>/g, '\n# $1\n').replace(/<h2[^>]*>([\s\S]*?)<\/h2>/g, '\n## $1\n').replace(/<summary[^>]*>([\s\S]*?)<\/summary>/g, '\n### $1\n');
  s = s.replace(/<table[^>]*>([\s\S]*?)<\/table>/g, (_, t) => {
    const rows = [...t.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((r) => [...r[1].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/g)].map((c) => text(c[1]).replace(/\|/g, '/')));
    if (!rows.length) return '';
    const line = (r) => `| ${r.join(' | ')} |`;
    return `\n\n${[line(rows[0]), line(rows[0].map(() => '---')), ...rows.slice(1).map(line)].join('\n')}\n\n`;
  });
  s = s.replace(/<li[^>]*>/g, '\n- ').replace(/<(p|figcaption)[^>]*>/g, '\n\n').replace(/<br\s*\/?>/g, ' ');
  s = decode(s.replace(/<[^>]+>/g, ''));
  return s.split('\n').map((l) => l.replace(/[ \t]+/g, ' ').trimEnd()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
const ld = (obj) => `<script type="application/ld+json">${JSON.stringify(obj).replace(/</g, '\\u003c')}</script>`;

// ---------- pages ----------
const template = readFileSync(`${dist}/index.html`, 'utf8');
const rootRe = /<div id="root">[\s\S]*?<\/div>\s*(?=<\/body>)/;
if (!rootRe.test(template)) throw new Error('prerender: #root not found in dist/index.html');
const head = (html, path, m) => {
  const url = `${SITE}${path}`;
  return html
    .replace(/<title>[^<]*<\/title>/, `<title>${esc(m.title)}</title>`)
    .replace(/(<meta name="description" content=")[^"]*/, `$1${esc(m.description)}`)
    .replace(/(<link rel="canonical" href=")[^"]*/, `$1${url}`)
    .replace(/(<meta property="og:url" content=")[^"]*/, `$1${url}`)
    .replace(/(<meta property="og:title" content=")[^"]*/, `$1${esc(m.title)}`)
    .replace(/(<meta property="og:description" content=")[^"]*/, `$1${esc(m.description)}`)
    .replace(/(<meta name="twitter:title" content=")[^"]*/, `$1${esc(m.title)}`)
    .replace(/(<meta name="twitter:description" content=")[^"]*/, `$1${esc(m.description)}`);
};

const PAGES = [['/hilfe', 'HelpPage'], ['/quellen', 'SourcesPage'], ['/impressum', 'LegalNoticePage'], ['/datenschutz', 'PrivacyPage']];
const rendered = {};
for (const [path, comp] of PAGES) {
  globalThis.location = new URL(SITE + path);
  const body = renderToStaticMarkup(createElement(pages[comp]));
  rendered[path] = body;
  const m = PAGE_META[path];
  const schema = [ld({
    '@context': 'https://schema.org', '@type': 'WebPage', name: m.title, description: m.description, url: SITE + path, inLanguage: 'de',
    isPartOf: { '@type': 'WebSite', name: 'firno', url: SITE + '/' },
    breadcrumb: { '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'firno', item: SITE + '/' }, { '@type': 'ListItem', position: 2, name: m.title.replace(/ \| firno$/, ''), item: SITE + path }] },
  })];
  if (path === '/hilfe') {
    // Questions and answers (FAQ and the avalanche chapter) as FAQPage; button labels dropped, the references kept
    const qa = [...body.matchAll(/<details[^>]*>\s*<summary[^>]*>([\s\S]*?)<\/summary>([\s\S]*?)<\/details>/g)].map((x) => ({ q: text(x[1]), a: text(x[2].replace(/<button[\s\S]*?<\/button>/g, (b) => (b.includes('Quellen') ? ' Quellen: ' : ''))) })).filter((x) => x.q && x.a);
    if (qa.length < 10) throw new Error(`prerender: only ${qa.length} help entries found`);
    schema.push(ld({ '@context': 'https://schema.org', '@type': 'FAQPage', inLanguage: 'de', mainEntity: qa.map((x) => ({ '@type': 'Question', name: x.q, acceptedAnswer: { '@type': 'Answer', text: x.a } })) }));
  }
  let html = head(template, path, m).replace('</head>', `${m.noindex ? '<meta name="robots" content="noindex, follow" />\n' : ''}${schema.join('\n')}\n</head>`);
  html = html.replace(rootRe, `<div id="root">${body}</div>\n  `);
  writeFileSync(`${dist}${path}.html`, html);
}

// ---------- sitemap ----------
const day = new Date().toISOString().slice(0, 10);
const indexed = ['/', ...PAGES.map(([p]) => p).filter((p) => !PAGE_META[p].noindex)];
writeFileSync(`${dist}/sitemap.xml`, `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${indexed.map((p) => `  <url><loc>${SITE}${p}</loc><lastmod>${day}</lastmod></url>`).join('\n')}
</urlset>
`);

// ---------- llms.txt / llms-full.txt ----------
const help = markdown(rendered['/hilfe']);
const sources = markdown(rendered['/quellen']);
writeFileSync(`${dist}/llms.txt`, `# firno

> ${HOME_META.description}

firno ist eine kostenlose Web-App (deutschsprachig) zur Planung von Winterwanderungen, Schneeschuh- und Skitouren in den Alpen. Schwerpunkt: Bayern, Österreich, Schweiz und Südtirol. Sie läuft im Browser und als installierbare App (PWA), ohne Werbung und ohne Tracking.

Was firno kann:
- Karte in 2D und 3D mit Hangneigung, Lawinenlage (Berichte der Lawinenwarndienste, täglich) und einem Lawinen-Check nach der Reduktionsmethode (W. Munter), mit Kernzonen, Vor-/Nachmittag, Wald, Fels und Auslaufbereichen (Pauschalgefälle)
- Routen zeichnen (Wege-Routing, auch Winter-Wegführung), Höhenprofil, persönliche Gehzeit-Prognose aus eigenen GPX-Aufzeichnungen
- Sicherheits-Check für den Tourtag: Lawinenbericht des Tages, zu steile Stellen und Auslauf auf der Route, kritische Neuschneemenge, Triebschnee, Regen auf Schnee, Firn- und Nassschneezeiten, Wind, Kälte, Wetterwarnungen, Tageslicht, Schutzgebiete
- Wetter, Schneehöhen, Messstationen, Satellitenbilder, Webcams, Lawinenabgänge und Schneeprofile
- Export als PDF-Karte und GPX, Offline-Karten, Teilen von Touren

Wichtig: firno ist eine Planungshilfe und ersetzt weder den amtlichen Lawinenlagebericht noch Ausbildung und die Beurteilung vor Ort. Maßgeblich ist immer der Originalbericht des zuständigen Lawinenwarndienstes.

## Seiten

- [Karte und Tourenplanung](${SITE}/): die App
- [Hilfe und Lawinenkunde](${SITE}/hilfe): häufige Fragen und das Kapitel „Lawinen verstehen“ (Gefahrenstufen, Reduktionsmethode, Schneebrett, Neuschnee, Triebschnee, Sonne und Tageszeit, Wald und Fels, Lawinenprobleme, Auslauf, Alarmzeichen, Notfall)
- [Quellen und Lizenzen](${SITE}/quellen): Datenquellen und Methoden

## Ausführlich

- [Hilfe und Lawinenkunde als Text](${SITE}/llms-full.txt)
`);
writeFileSync(`${dist}/llms-full.txt`, `# firno | Hilfe, Lawinenkunde und Quellen

> ${HOME_META.description}
> Quelle: ${SITE}/hilfe und ${SITE}/quellen (Stand ${day}). Planungshilfe, ersetzt nicht den amtlichen Lawinenlagebericht.

${help.replace(/^# .*\n/, '')}

${sources.replace(/^# /m, "## ")}
`);
console.log(`prerender: ${PAGES.length} pages, sitemap (${indexed.length} URLs), llms.txt, llms-full.txt (${Math.round(help.length / 1000)} kB help)`);
