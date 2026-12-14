// References offered directly under a help answer (collapsed „Quellen“), so readers can look things up where they read about them.
// One registry for the FAQ and the avalanche chapter; entries without a URL are printed works (books, standards).
// Paths starting with „/“ are firno's own pages.

import { useId, useState } from 'react';
import { BookOpen, ChevronDown } from 'lucide-react';
import { useApp } from '../../store/app';

const REFS = {
  osm: ['OpenStreetMap', 'https://www.openstreetmap.org/copyright'],
  osmSac: ['OpenStreetMap-Wiki: SAC-Wanderskala', 'https://wiki.openstreetmap.org/wiki/DE:Key:sac_scale'],
  brouter: ['BRouter (Routenberechnung)', 'https://brouter.de/'],
  openMeteo: ['Open-Meteo (Wettermodelle DWD ICON, ECMWF u. a.)', 'https://open-meteo.com/'],
  dwd: ['Deutscher Wetterdienst (Radar, ICON-EU)', 'https://www.dwd.de/'],
  gibs: ['NASA GIBS (Satellitenbilder)', 'https://earthdata.nasa.gov/gibs'],
  fotoWebcam: ['foto-webcam.eu', 'https://www.foto-webcam.eu/'],
  panomax: ['Panomax', 'https://www.panomax.com/'],
  mapterhorn: ['Mapterhorn (Höhenmodell)', 'https://mapterhorn.com'],
  canopy: ['Meta & WRI: Global Canopy Height Map', 'https://registry.opendata.aws/dataforgood-fb-forests/'],
  lwdBayern: ['Lawinenwarndienst Bayern', 'https://lawinenwarndienst.bayern.de/'],
  avalancheReport: ['avalanche.report (Tirol, Südtirol, Trentino)', 'https://avalanche.report/'],
  eaws: ['EAWS: Europäische Lawinenwarndienste', 'https://www.avalanches.org/'],
  slfBulletin: ['SLF: Wissen zum Lawinenbulletin', 'https://www.slf.ch/de/lawinenbulletin-und-schneesituation/wissen-zum-lawinenbulletin/'],
  slfLevels: ['SLF: Gefahrenstufen', 'https://www.slf.ch/de/lawinenbulletin-und-schneesituation/wissen-zum-lawinenbulletin/gefahrenstufen/'],
  slfKnowledge: ['SLF: Lawinenkunde und Prävention', 'https://www.slf.ch/de/lawinen/lawinenkunde-und-praevention/'],
  slfTypes: ['SLF: Lawinenarten', 'https://www.slf.ch/de/lawinen/lawinenkunde-und-praevention/lawinenarten/'],
  eawsScale: ['EAWS: Gefahrenstufenskala', 'https://www.avalanches.org/standards/avalanche-danger-scale/'],
  eawsProblems: ['EAWS: Lawinenprobleme', 'https://www.avalanches.org/standards/avalanche-problems/'],
  whiteRisk: ['White Risk (SLF, Suva)', 'https://whiterisk.ch/'],
  dav: ['Deutscher Alpenverein', 'https://www.alpenverein.de/'],
  oeav: ['Österreichischer Alpenverein („Stop or Go“)', 'https://www.alpenverein.at/'],
  nais: ['NaiS: Nachhaltigkeit und Erfolgskontrolle im Schutzwald', 'https://www.gebirgswald.ch/de/nais.html'],
  flowPy: ['D’Amboise et al. (2022): Flow-Py', 'https://gmd.copernicus.org/articles/15/2423/2022/'],
  avaFrame: ['AvaFrame: Dokumentation (BFW, Universität Innsbruck)', 'https://docs.avaframe.org/en/latest/'],
  falk: ['Falk, Brugger & Adler-Kastner (1994): Avalanche survival chances', 'https://www.nature.com/articles/368021a0'],
  wlv: ['Wildbach- und Lawinenverbauung (WLV)', 'https://www.wildbach.at/'],
  lfu: ['Bayerisches Landesamt für Umwelt (Lawinenkataster)', 'https://www.lfu.bayern.de/'],
  bozen: ['Agentur für Bevölkerungsschutz Südtirol', 'https://data.civis.bz.it/'],
  munter: ['Werner Munter: 3×3 Lawinen. Risikomanagement im Wintersport'],
  din: ['DIN 33466 (Wegweiser für Wanderwege, Gehzeitformel)'],
  mitterer: ['Mitterer & Schweizer (2013): Energiebilanz der Schneedecke bei Nassschnee-Instabilität', 'https://tc.copernicus.org/articles/7/205/2013/'],
  sources: ['Alle Datenquellen und Lizenzen von firno', '/quellen'],
  privacy: ['Datenschutzerklärung', '/datenschutz'],
} satisfies Record<string, [label: string, url?: string]>;

export type RefKey = keyof typeof REFS;

/** Collapsed „Quellen (n)“ under an answer; opens to a list of links. The list stays in the markup while closed
 *  (hidden), so the prerendered page and llms-full.txt carry the references. No nested <details>: prerender.mjs
 *  matches the question's <details> up to the first closing tag. */
export function Refs({ keys }: { keys?: RefKey[] }) {
  const navigate = useApp((s) => s.navigate);
  const [open, setOpen] = useState(false);
  const id = useId();
  if (!keys?.length) return null;
  return (
    <div className="help-refs">
      <button type="button" className="help-link" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
        <BookOpen size={15} aria-hidden="true" /> Quellen ({keys.length}) <ChevronDown size={15} className="help-refs-chev" aria-hidden="true" />
      </button>
      <ul id={id} hidden={!open}>
        {keys.map((k) => {
          const [label, url]: [string, string?] = REFS[k];
          return (
            <li key={k}>
              {!url ? <i>{label}</i>
                : url.startsWith('/') ? <a href={url} onClick={(e) => { e.preventDefault(); navigate(url); }}>{label}</a>
                  : <a href={url} target="_blank" rel="noopener noreferrer">{label}</a>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
