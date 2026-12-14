// Help page: hero with search, quick-start tiles, FAQ grouped by topic, the avalanche chapter and emergency numbers.
// Desktop: sticky table of contents with scroll-spy on the left; phone: the contents become a sticky chip row.
// Every question has an id, so /hilfe#<id> opens it directly. The markup keeps <details><summary> per entry
// because scripts/prerender.mjs builds the FAQPage schema and llms-full.txt from it. Each answer ends with its
// references (helpRefs.tsx), so readers can look things up right there.

import { Children, isValidElement, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowLeft, ArrowRight, BookOpen, ChevronDown, Link2, LifeBuoy, Map as MapIcon, Mail, Phone, Route, Search, ShieldCheck, Smartphone, Timer,
  TriangleAlert, WifiOff, X, type LucideIcon,
} from 'lucide-react';
import { useApp, toast } from '../../store/app';
import { AVALANCHE_SECTIONS } from './AvalancheGuide';
import { PageFooter } from './PageFooter';
import { Refs, type RefKey } from './helpRefs';

type Entry = { id: string; q: string; tags: string; a: ReactNode; guide?: boolean; src?: RefKey[] };
type Group = { id: string; title: string; icon: LucideIcon; intro: string; items: Entry[] };

const slug = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
/** Lower case without accents, so „hange“ finds „Hänge“. */
const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Plain text of a JSX tree (for searching inside answers). */
function nodeText(n: ReactNode): string {
  if (n == null || typeof n === 'boolean') return '';
  if (typeof n === 'string' || typeof n === 'number') return String(n);
  if (Array.isArray(n)) return n.map(nodeText).join(' ');
  if (isValidElement<{ children?: ReactNode }>(n)) return Children.toArray(n.props.children).map(nodeText).join(' ');
  return '';
}

const GROUPS: Group[] = [
  {
    id: 'start', title: 'Karte & Planen', icon: MapIcon, intro: 'So findest du dich zurecht, planst Routen und exportierst Karten.',
    items: [
      { id: 'touren-plaene', q: 'Wo finde ich meine Touren und Pläne?', tags: 'tab touren planen meine pläne', a: <><b>Touren</b> enthält deine gemachten Touren (GPX-Aufzeichnungen), daraus lernt firno dein Tempo. <b>Planen</b> enthält alles Geplante: oben eine neue Route zeichnen oder laden, darunter „Meine Pläne“. Ein Plan öffnet sich mit Übersicht, Teilen und Notizen; über „⋮ → Route bearbeiten“ änderst du ihn.</> },
      { id: 'tour-planen', src: ['brouter', 'osm'], q: 'Wie plane ich eine Tour?', tags: 'route zeichnen routing weg', a: <>Tab <b>Planen</b> → „Route zeichnen“ und auf die Karte tippen. Die Route folgt automatisch Wegen. Punkte lassen sich verschieben. firno berechnet Gehzeit, Sonnenuntergang, Steilstellen und prüft Wetter- und Lawinenlage für den gewählten Tag.</> },
      { id: 'wege-untergrund', src: ['osm', 'osmSac'], q: 'Was zeigt „Wege & Untergrund“?', tags: 'wegtyp untergrund asphalt schotter pfad geräumt präpariert winterwanderweg gespurt rodelbahn', a: <>Für jede gezeichnete Route zeigt firno, wie viel davon auf Straßen, Forstwegen, Wanderwegen, Bergwegen (T2–T3) oder alpinen Routen (T4–T6) verläuft, auf welchem Untergrund (Asphalt, Schotter, Naturboden, Fels) und was das im Winter bedeutet: präparierte Winterwanderwege und Rodelbahnen, Straßen mit Winterdienst, Forstwege mit ungewisser Räumung, nicht geräumte Pfade, Pisten und Loipen. Tippe eine Zeile an, um die Abschnitte auf Karte und Höhenprofil hervorzuheben. Die Daten stammen aus OpenStreetMap. Der Winterzustand ist eine Erwartung aus der Wegart, kein Lagebericht: ob heute geräumt, präpariert oder gespurt ist, weiß nur, wer vor Ort war. Bei importierten GPX-Dateien fehlen die Wegdaten.</> },
      { id: 'aktuelle-daten', src: ['gibs', 'dwd', 'fotoWebcam', 'panomax', 'avalancheReport', 'sources'], q: 'Welche aktuellen Daten gibt es?', tags: 'satellit radar webcam neuschnee aktuell', a: <>Unter <b>Karte → Aktuell</b>: aktuelle Satellitenbilder (30 m alle paar Tage oder täglich grob), Niederschlagsradar mit 2-Stunden-Vorhersage, Neuschnee-Vorhersage für 5 Tage und Webcams. Unter <b>Winter</b>: Lawinenabgänge in Tirol und Kärnten sowie Schneeprofile der Lawinenwarndienste mit Stabilitätstests.</> },
      { id: 'karte-drucken', q: 'Wie drucke ich eine Karte?', tags: 'pdf png export drucken maßstab', a: <>In einer Tour oder Planung auf <b>Export</b> tippen, Format PDF/PNG/JPG wählen, Größe (A5–A3, Bildformate) und Maßstab einstellen. Die Karte enthält Legende, Höhenprofil, Maßstab und die Notrufnummern der Region.</> },
    ],
  },
  {
    id: 'tempo', title: 'Gehzeit & Tempo', icon: Timer, intro: 'Wie firno aus deinen Aufzeichnungen deine persönliche Gehzeit lernt.',
    items: [
      { id: 'tempo', src: ['din', 'dav'], q: 'Wie lernt firno mein Tempo?', tags: 'gpx gehzeit dav formel', a: <>Lade unter <b>Touren</b> deine bisherigen GPX-Aufzeichnungen (mit Zeitstempeln) hoch. firno zerlegt jede Tour in 100-m-Abschnitte, erkennt Pausen und vergleicht dein Tempo bei jeder Steigung mit der DAV-Formel. Ab etwa 3 Touren wird die Prognose persönlich, ab 10–15 Touren sehr zuverlässig. Gib bei jeder Tour die Bedingung (schneefrei, Winterweg, Tiefschnee) an. Das macht den größten Unterschied.</> },
      { id: 'pausen', q: 'Wie rechnet firno Pausen?', tags: 'pause rast gipfelrast hütte einkehr zeit', a: <>firno unterscheidet <b>kurze Pausen</b> (Trinken, Fotos, Anziehen, Orientieren) und <b>Rasten</b> ab 10 Minuten, z. B. am Gipfel oder in der Hütte. Beides erkennt es in deinen aufgezeichneten Touren. Kurze Pausen rechnet firno als Anteil der Gehzeit. Ohne eigene Touren sind das 12 % für alle Pausen zusammen oder 6 % für die kurzen allein, mit eigenen Touren dein Wert. Beim Planen kannst du unter <b>Pausen</b> den Anteil selbst wählen und Rasten mit Ort (höchster Punkt, markierter Rastplatz oder Hütte, Kilometer) und Dauer einplanen. Die Uhrzeiten danach verschieben sich entsprechend. Solange du keine Rast einplanst, enthält der automatische Anteil im Schnitt auch deine üblichen Rasten. Mit eingeplanter Rast zählen nur noch die kurzen Pausen, damit nichts doppelt gerechnet wird. Die 80-%-Spanne gilt nur für Gehzeit und kurze Pausen, eingeplante Rasten sind fest.</> },
      { id: 'prognose', q: 'Wie genau ist die Zeitprognose?', tags: 'spanne genauigkeit kreuzvalidierung', a: <>firno zeigt neben der Zeit eine Spanne, in der 80 % deiner bisherigen Touren lagen. Die Genauigkeit wird durch „Kreuzvalidierung“ ermittelt: jede Tour wird mit einem Modell aus allen anderen Touren vorhergesagt.</> },
      { id: 'gpx', q: 'Welche GPX-Dateien funktionieren?', tags: 'komoot garmin strava suunto import', a: <>Aufzeichnungen (Tracks) von komoot, Garmin, Strava, Suunto, alpenvereinaktiv, Outdooractive u. a. sowie Routen. Für das Tempo-Modell braucht firno Zeitstempel.</> },
    ],
  },
  {
    id: 'lawinen-check', title: 'Lawinen & Bedingungen', icon: TriangleAlert, intro: 'Hangneigung, Lawinen-Check, Lawinenbericht und Schneebedingungen.',
    items: [
      { id: 'hangneigung', src: ['mapterhorn', 'slfKnowledge'], q: 'Was bedeutet die Hangneigung?', tags: 'steilheit grad farben', a: <>Die Farbflächen zeigen Hänge ab 30° (gelb), 35° (orange), 40° (rot) und 45° (violett). Ab 30° können Schneebrettlawinen ausgelöst werden. Die Berechnung beruht auf einem Höhenmodell und kann kleine Geländeformen nicht erfassen.</> },
      { id: 'check', src: ['munter', 'oeav', 'slfKnowledge', 'whiteRisk'], q: 'Was ist der Lawinen-Check?', tags: 'reduktionsmethode munter rot orange', a: <>Er verbindet Hangneigung und Exposition aus dem Geländemodell mit dem Lawinenbericht, nach der <b>Reduktionsmethode</b> (W. Munter, ähnlich „Stop or Go“ und SLF): bei Stufe 2 Hänge ab 40° meiden, bei Stufe 3 ab 35°, bei Stufe 4 ab 30°. Maßgeblich ist die steilste Stelle des Hangs im Umkreis von etwa 20 m um die Spur, nicht der oft flache Weg selbst. In den Expositionen und Höhen, die der Bericht als Kernzone nennt, gilt eine Stufe strenger (dort ist das Risiko laut SLF rund sechsmal höher). Ab Stufe 3 prüft firno zusätzlich, ob die Route im Auslauf steiler Hänge liegt. Rot = laut Methode meiden, Orange = Grenzbereich (bis 5° unter der Grenze, weil Höhenmodelle Steilstufen etwas glätten). Eine Orientierungshilfe, keine Garantie.</> },
      { id: 'kleine-haenge', src: ['slfTypes', 'slfKnowledge', 'nais'], q: 'Können auch kleine Hänge abgehen?', tags: 'geländefalle gleitschnee wald', a: <>Ja. Schneebretter brauchen etwa 30° Neigung (unter 25° sehr selten), aber keine großen Hänge: Schon 20–50 m hohe Hänge, etwa an Hütten in den Voralpen, können ein Schneebrett auslösen. Kleine Lawinen verschütten selten, außer in <b>Geländefallen</b> wie Gräben, Bachbetten, Mulden oder über Abbrüchen; bei mehr als der Hälfte der tödlichen Lawinen spielte solches Gelände eine Rolle. Gleitschneelawinen gehen schon auf glatten, steilen Wiesen ab und das zu jeder Tageszeit. Nur dichter Wald schützt, lichter Wald und Einzelbäume nicht.</> },
      { id: 'bericht-tourtag', src: ['lwdBayern', 'avalancheReport', 'slfBulletin'], q: 'Welcher Lawinenbericht gilt für meinen Tourtag?', tags: 'morgen archiv tendenz prognose', a: <>firno nimmt den Bericht <b>für den geplanten Tag</b>: heute den aktuellen, ab ca. 17 Uhr den für morgen, für vergangene Tage den aus dem Archiv. Liegt der Tourtag 1–3 Tage nach dem neuesten Bericht, rechnet der Check vorläufig mit diesem und zeigt die Tendenz, deutlich als Schätzung markiert. Für spätere Tage gibt es keinen Bericht: firno zeigt dann, bis zu welcher Stufe die Route nach der Reduktionsmethode passt, und eine <b>Erwartung aus früheren Wintern</b>: welche Stufe um dieses Datum in der Region meist galt (und welche oft), dazu die übliche Schneehöhe am Start und am höchsten Punkt. Den Sicherheits-Check gespeicherter Pläne öffnest du direkt in der Plan-Ansicht unter „Tourtag & Sicherheits-Check“. Kritische Stellen sind rot auf der Karte und lassen sich per Knopfdruck als Gefahrenstellen in der Tour speichern.</> },
      { id: 'bericht-quelle', src: ['lwdBayern', 'avalancheReport', 'slfBulletin', 'eaws', 'sources'], q: 'Woher kommt der Lawinenlagebericht?', tags: 'lawinenwarndienst eaws slf', a: <>Direkt von den Lawinenwarndiensten: Bayern, alle österreichischen Bundesländer, Südtirol (EAWS-Format) und für die Schweiz vom SLF. Ab ca. 17 Uhr wird der Bericht für den Folgetag angezeigt. Maßgeblich ist immer der Originalbericht.</> },
      { id: 'firn', src: ['openMeteo', 'mitterer'], q: 'Wie berechnet firno Firn und Nassschnee?', tags: 'sonne auffirnen sulz startzeit', a: <>Aus der Wettervorhersage für den Tourtag: Wie kalt und klar war die Nacht davor (bei klarem Himmel kühlt die Schneeoberfläche deutlich unter die Lufttemperatur ab und gefriert gut), und wie viel Sonnenenergie trifft danach auf jeden Hang. Das hängt ab von Neigung, Exposition, Sonnenstand, Bewölkung, Temperatur und dem Schatten umliegender Grate (Horizont aus dem Geländemodell). Daraus schätzt firno, wann ein Hang auffirnt und wann er sulzig wird. Erreichst du steile Hänge erst danach, warnt der Check vor Nassschnee und nennt die späteste Startzeit. Die Zeiten sind Modellwerte; Wald und einzelne Felsen kennt das Modell nicht. Vor Ort gilt: Sinkt man tief ein, ist es zu spät.</> },
      { id: 'neuschnee', src: ['munter', 'slfKnowledge', 'openMeteo'], q: 'Was ist die kritische Neuschneemenge?', tags: 'neuschnee wind munter', a: <>Faustregel nach Munter (auch SLF, Alpenverein): 10–20 cm Neuschnee in bis zu drei Tagen bei ungünstigen Bedingungen (Wind über 40 km/h, Kälte unter etwa −8 °C), 20–30 cm bei mittleren und 30–50 cm bei günstigen Bedingungen (wenig Wind, um 0 °C) bedeuten mindestens Stufe 3. firno summiert dafür den vorhergesagten Neuschnee der 72 Stunden vor deinem Start.</> },
    ],
  },
  {
    id: 'app', title: 'App & Offline', icon: Smartphone, intro: 'firno ohne Netz nutzen, als App installieren und wer deine Daten sieht.',
    items: [
      { id: 'offline', q: 'Funktioniert firno offline?', tags: 'ohne netz offline speichern', a: <>Ja, teilweise. Nach dem ersten Besuch startet die App auch ohne Netz. Deine Touren, der zuletzt geladene Lawinenbericht und das Wetter bleiben verfügbar; abgelaufene Berichte sind deutlich markiert. Für die Karte: im Menü oben rechts oder unter „Karte“ den <b>Ausschnitt offline speichern</b> (Karte, Gelände, Höhenlinien, Hangneigung und Lawinen-Check), bei gespeicherten Touren über „⋮ → Gebiet offline speichern“. Luftbilder und Routenberechnung brauchen weiter Netz. Zusätzlich kannst du die Karte als PDF exportieren oder GPX aufs Handy oder die Uhr laden.</> },
      { id: 'installieren', q: 'Kann ich firno als App installieren?', tags: 'pwa startbildschirm homescreen installieren', a: <>Ja. firno läuft im Browser und lässt sich wie eine App installieren: ohne App-Store, mit eigenem Symbol und Vollbild. <b>Android (Chrome):</b> Menü ⋮ → „App installieren“ bzw. „Zum Startbildschirm hinzufügen“. <b>iPhone/iPad (Safari):</b> Teilen-Symbol → „Zum Home-Bildschirm“. <b>Computer (Chrome, Edge):</b> das Installieren-Symbol rechts in der Adressleiste. Danach startet firno auch ohne Netz (siehe „Funktioniert firno offline?“).</> },
      { id: 'privat', src: ['privacy'], q: 'Wer sieht meine Touren?', tags: 'teilen freigabe privat datenschutz', a: <>Nur du. Erst wenn du eine Tour über „Teilen“ freigibst, ist sie über den Link sichtbar. Freigaben kannst du jederzeit beenden.</> },
    ],
  },
  {
    id: 'lawinen', title: 'Lawinen verstehen', icon: BookOpen,
    intro: 'Wie Lawinen entstehen, was die Gefahr beeinflusst und wie firno das im Lawinen-Check berücksichtigt. Mit Schaubildern und Quellen.',
    items: AVALANCHE_SECTIONS.map(([q, tags, a, src]) => ({ id: slug(q), q, tags, a, src, guide: true })),
  },
];

const QUICK: { id: string; icon: LucideIcon; title: string; text: string }[] = [
  { id: 'tour-planen', icon: Route, title: 'Tour planen', text: 'Route zeichnen, Gehzeit und Check' },
  { id: 'check', icon: ShieldCheck, title: 'Lawinen-Check', text: 'Was Rot und Orange bedeuten' },
  { id: 'tempo', icon: Timer, title: 'Eigenes Tempo', text: 'Gehzeit aus deinen GPX-Touren' },
  { id: 'offline', icon: WifiOff, title: 'Offline nutzen', text: 'Karte und Touren ohne Netz' },
];

const POPULAR = ['Offline', 'GPX', 'Neuschnee', 'Nassschnee', 'Teilen'];

const SOS: [string, string, string][] = [['112', 'Euronotruf', 'überall'], ['140', 'Bergrettung', 'Österreich'], ['1414', 'Rega', 'Schweiz']];

/** Wraps every occurrence of the search words in <mark>. */
function Hl({ text, words }: { text: string; words: string[] }) {
  if (!words.length) return <>{text}</>;
  const f = fold(text);
  const hits: [number, number][] = [];
  for (const w of words) for (let i = f.indexOf(w); i >= 0; i = f.indexOf(w, i + w.length)) hits.push([i, i + w.length]);
  if (!hits.length) return <>{text}</>;
  hits.sort((a, b) => a[0] - b[0]);
  const out: ReactNode[] = [];
  let at = 0;
  for (const [s, e] of hits) {
    if (s < at) continue;
    if (s > at) out.push(text.slice(at, s));
    out.push(<mark key={s}>{text.slice(s, e)}</mark>);
    at = e;
  }
  out.push(text.slice(at));
  return <>{out}</>;
}

function Question({ e, open, onToggle, words }: { e: Entry; open: boolean; onToggle: (open: boolean) => void; words: string[] }) {
  const copy = () => {
    const url = `${location.origin}/hilfe#${e.id}`;
    navigator.clipboard?.writeText(url).then(() => toast({ kind: 'success', text: 'Link zur Frage kopiert.' }), () => toast({ kind: 'error', text: 'Kopieren nicht möglich.' }));
  };
  return (
    <details id={e.id} className={`help-q${e.guide ? ' aval-sec' : ''}`} open={open} onToggle={(ev) => { const o = (ev.currentTarget as HTMLDetailsElement).open; if (o !== open) onToggle(o); }}>
      <summary><span className="help-q-t"><Hl text={e.q} words={words} /></span><ChevronDown size={20} className="help-chev" aria-hidden="true" /></summary>
      <div className={`help-a${e.guide ? ' aval-body' : ''}`}>
        {e.guide ? e.a : <p>{e.a}</p>}
        <Refs keys={e.src} />
        <button type="button" className="help-link" onClick={copy}><Link2 size={15} aria-hidden="true" /> Link zu dieser Frage</button>
      </div>
    </details>
  );
}

export function HelpPage() {
  const navigate = useApp((s) => s.navigate);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const [active, setActive] = useState(GROUPS[0].id);
  const scroller = useRef<HTMLElement>(null);
  const input = useRef<HTMLInputElement>(null);

  const index = useMemo(() => new Map(GROUPS.flatMap((g) => g.items.map((e) => [e.id, fold(`${e.q} ${e.tags} ${nodeText(e.a)}`)] as const))), []);
  const words = useMemo(() => fold(q).split(/\s+/).filter((w) => w.length > 1), [q]);
  const groups = useMemo(() => (words.length
    ? GROUPS.map((g) => ({ ...g, items: g.items.filter((e) => words.every((w) => index.get(e.id)!.includes(w))) })).filter((g) => g.items.length)
    : GROUPS), [words, index]);
  const hits = groups.reduce((n, g) => n + g.items.length, 0);
  // few hits: show the answers right away
  const autoOpen = words.length > 0 && hits <= 3;

  const toggle = (id: string, o: boolean) => setOpen((s) => { const n = new Set(s); if (o) n.add(id); else n.delete(id); return n; });
  const jump = (id: string, openIt = false) => {
    if (openIt) setOpen((s) => new Set(s).add(id));
    history.replaceState(history.state, '', `#${id}`);
    requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }));
  };

  // /hilfe#<question or section> → open and scroll there
  useEffect(() => {
    const id = decodeURIComponent(location.hash.slice(1));
    if (!id) return;
    if (GROUPS.some((g) => g.items.some((e) => e.id === id))) setOpen(new Set([id]));
    requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: 'start' }));
  }, []);

  // scroll-spy for the table of contents
  useEffect(() => {
    const root = scroller.current;
    if (!root || typeof IntersectionObserver === 'undefined') return;
    const seen = new Map<string, boolean>();
    const obs = new IntersectionObserver((list) => {
      for (const x of list) seen.set(x.target.id, x.isIntersecting);
      const first = [...root.querySelectorAll<HTMLElement>('.help-sec')].find((el) => seen.get(el.id));
      if (first) setActive(first.id);
    }, { root, rootMargin: '0px 0px -65% 0px' });
    root.querySelectorAll('.help-sec').forEach((el) => obs.observe(el));
    return () => obs.disconnect();
  }, [groups]);

  const toc = [...groups.map((g) => ({ id: g.id, title: g.title, icon: g.icon, n: g.items.length })), { id: 'notfall', title: 'Sicherheit & Notfall', icon: LifeBuoy, n: 0 }];

  return (
    <main className="page help" aria-labelledby="page-title" ref={scroller}>
      <header className={`help-hero${words.length ? ' searching' : ''}`}>
        <div className="help-wrap">
          <button type="button" className="btn ghost sm back" onClick={() => (history.length > 1 ? history.back() : navigate('/'))}><ArrowLeft size={18} /> Zur Karte</button>
          <h1 id="page-title">Hilfe &amp; Anleitung</h1>
          <p className="help-lead">Antworten zu Planung, Gehzeit, Lawinen-Check und Offline-Nutzung. Die kleinen Fragezeichen in der App erklären einzelne Funktionen direkt.</p>
          <div className="help-search" role="search">
            <Search size={20} aria-hidden="true" />
            <label className="sr" htmlFor="help-q">Hilfe durchsuchen</label>
            <input id="help-q" ref={input} type="search" className="input" placeholder="Frage oder Stichwort …" value={q} autoComplete="off"
              onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape' && q) { e.stopPropagation(); setQ(''); } }} />
            {q && <button type="button" className="help-clear" aria-label="Suche leeren" onClick={() => { setQ(''); input.current?.focus(); }}><X size={18} /></button>}
          </div>
          {words.length ? <p className="help-count" aria-live="polite">{hits ? `${hits} Treffer für „${q.trim()}“` : 'Keine Treffer'}</p> : (
            <p className="help-count help-pop"><span>Beliebt:</span>{POPULAR.map((w) => <button key={w} type="button" onClick={() => setQ(w)}>{w}</button>)}</p>
          )}
        </div>
      </header>

      {!words.length && (
        <nav className="help-quick help-wrap" aria-label="Schnellstart">
          {QUICK.map((t) => (
            <a key={t.id} href={`#${t.id}`} className="help-tile" onClick={(e) => { e.preventDefault(); jump(t.id, true); }}>
              <span className="help-ic"><t.icon size={22} aria-hidden="true" /></span>
              <span><b>{t.title}</b><span className="muted">{t.text}</span></span>
              <ArrowRight size={18} className="help-tile-go" aria-hidden="true" />
            </a>
          ))}
        </nav>
      )}

      <div className="help-body help-wrap">
        <aside className="help-side">
          <nav className="help-toc" aria-label="Inhalt">
            <p className="help-toc-h">Inhalt</p>
            {toc.map((t) => (
              <a key={t.id} href={`#${t.id}`} aria-current={active === t.id ? 'true' : undefined} onClick={(e) => { e.preventDefault(); setActive(t.id); jump(t.id); }}>
                <t.icon size={17} aria-hidden="true" /><span>{t.title}</span>{t.n > 0 && <small>{t.n}</small>}
              </a>
            ))}
          </nav>
          <div className="help-sos-mini" aria-label="Notruf">
            <p><Phone size={15} aria-hidden="true" /> Notruf am Berg</p>
            {SOS.map(([n, l, w]) => <a key={n} href={`tel:${n}`}><b className="tnum">{n}</b><span>{l} <span className="muted">· {w}</span></span></a>)}
          </div>
        </aside>

        <div className="help-main">
          {words.length > 0 && hits === 0 && (
            <div className="help-empty">
              <Search size={28} aria-hidden="true" />
              <p><b>Nichts gefunden für „{q.trim()}“.</b><br />Versuch ein anderes Stichwort oder stöbere in den Themen.</p>
              <button type="button" className="btn" onClick={() => { setQ(''); input.current?.focus(); }}>Suche zurücksetzen</button>
            </div>
          )}
          {groups.map((g) => (
            <section key={g.id} id={g.id} className="help-sec" aria-labelledby={`${g.id}-h`}>
              <div className="help-sec-h">
                <span className="help-ic"><g.icon size={20} aria-hidden="true" /></span>
                <div><h2 id={`${g.id}-h`}>{g.title}</h2><p className="muted">{g.intro}</p></div>
              </div>
              <div className="help-list">
                {g.items.map((e) => <Question key={e.id} e={e} words={words} open={autoOpen || open.has(e.id)} onToggle={(o) => toggle(e.id, o)} />)}
              </div>
            </section>
          ))}

          <section id="notfall" className="help-sec help-safety" aria-labelledby="notfall-h">
            <div className="help-sec-h">
              <span className="help-ic danger"><LifeBuoy size={20} aria-hidden="true" /></span>
              <div><h2 id="notfall-h">Sicherheit &amp; Notfall</h2><p className="muted">firno ist ein Planungswerkzeug. Lawinenkunde, Notfallausrüstung (LVS, Sonde, Schaufel) und die eigene Beurteilung vor Ort kann es nicht ersetzen.</p></div>
            </div>
            <div className="help-sos">
              {SOS.map(([n, l, w]) => <a key={n} href={`tel:${n}`} className="help-sos-n"><b className="tnum">{n}</b><span>{l}<br /><span className="muted">{w}</span></span></a>)}
            </div>
            <p className="small muted">Die Notfallansicht in der App zeigt die Nummern passend zu deinem Standort, auch offline.</p>
          </section>

          <div className="help-more">
            <Mail size={22} aria-hidden="true" />
            <div>
              <b>Noch Fragen oder einen Fehler gefunden?</b>
              <p className="muted">Schreib uns, die Kontaktadresse steht im <a href="/impressum" onClick={(e) => { e.preventDefault(); navigate('/impressum'); }}>Impressum</a>. Woher die Daten stammen, steht unter <a href="/quellen" onClick={(e) => { e.preventDefault(); navigate('/quellen'); }}>Quellen &amp; Lizenzen</a>.</p>
            </div>
          </div>
        </div>
      </div>
      <PageFooter />
    </main>
  );
}
