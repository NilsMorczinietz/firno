// Help chapter "Lawinen verstehen": how slab avalanches form, what drives the danger (slope, aspect, new snow, wind,
// sun and warmth, forest, ground), when they release, runout, warning signs, rescue – each with a small diagram –
// plus what firno's avalanche check computes and where it stops. Facts follow EAWS, SLF, the Alpine clubs and
// W. Munter; sources at the end. Diagrams are inline SVG using theme colours (light and dark mode).

import type { ReactNode } from 'react';

const EAWS = ['#ccff66', '#ffff00', '#ff9900', '#ff0000', '#a00000'];
const txt = { fill: 'var(--ink)', fontSize: 12, fontFamily: 'var(--font)' } as const;
const muted = { fill: 'var(--ink-3)', fontSize: 11, fontFamily: 'var(--font)' } as const;

function Figure({ label, caption, children, h = 200 }: { label: string; caption?: ReactNode; children: ReactNode; h?: number }) {
  return (
    <figure className="aval-fig">
      <svg viewBox={`0 0 560 ${h}`} role="img" aria-label={label}>{children}</svg>
      {caption && <figcaption className="small muted">{caption}</figcaption>}
    </figure>
  );
}

/** Slope limit per danger level (reduction method), with the 5° borderline band. */
function ReductionChart() {
  const x = (deg: number) => 110 + (deg - 25) * 17; // 25°…50° → 110…535
  const rows = [
    { l: 1, lim: null as number | null, t: 'keine Grenze' },
    { l: 2, lim: 40, t: 'meiden ab 40°' },
    { l: 3, lim: 35, t: 'meiden ab 35°' },
    { l: 4, lim: 30, t: 'meiden ab 30°' },
    { l: 5, lim: 25, t: 'keine Touren' },
  ];
  return (
    <Figure h={210} label="Reduktionsmethode: Grenzneigung je Gefahrenstufe" caption={<>Elementare Reduktionsmethode (W. Munter): rot = laut Methode meiden, orange = Grenzbereich (5° darunter – Höhenmodelle glätten Steilstufen). Die Stufe des Berichts gilt in seinen Kernzonen; außerhalb davon die Zeile darunter.</>}>
      {[25, 30, 35, 40, 45, 50].map((d) => <g key={d}><line x1={x(d)} x2={x(d)} y1={14} y2={182} stroke="var(--line-2)" strokeDasharray="2 3" /><text x={x(d)} y={198} textAnchor="middle" style={muted}>{d}°</text></g>)}
      {rows.map((r, k) => {
        const y = 18 + k * 33;
        return (
          <g key={r.l}>
            <rect x={8} y={y} width={22} height={24} fill={EAWS[r.l - 1]} stroke="var(--line-2)" />
            <text x={19} y={y + 16} textAnchor="middle" style={{ ...txt, fill: '#111', fontWeight: 700 }}>{r.l}</text>
            <text x={38} y={y + 16} style={muted}>{r.t}</text>
            {r.lim != null && r.l < 5 && <>
              <rect x={x(Math.max(25, r.lim - 5))} y={y + 2} width={x(r.lim) - x(Math.max(25, r.lim - 5))} height={20} fill="#f5a623" opacity={0.85} />
              <rect x={x(r.lim)} y={y + 2} width={x(50) - x(r.lim)} height={20} fill="#d6203c" opacity={0.85} />
            </>}
            {r.l === 5 && <rect x={x(25)} y={y + 2} width={x(50) - x(25)} height={20} fill="#d6203c" opacity={0.85} />}
            {r.l === 1 && <text x={x(37.5)} y={y + 16} textAnchor="middle" style={muted}>extreme Steilhänge einzeln, Absturzgefahr beachten</text>}
          </g>
        );
      })}
    </Figure>
  );
}

/** Cross-section of a slope: old snow, weak layer, slab, trigger, crack. */
function SlabDiagram() {
  // ground line from (30,205) to (530,45); layers are offset perpendicular to it (upwards)
  const L = Math.hypot(500, 160), nx = -160 / L, ny = -500 / L;
  const pt = (t: number, off: number) => { const x = 30 + 500 * t + nx * off, y = 205 - 160 * t + ny * off; return `${x.toFixed(1)},${y.toFixed(1)}`; };
  const band = (o0: number, o1: number, t0 = 0, t1 = 1) => `M${pt(t0, o0)} L${pt(t1, o0)} L${pt(t1, o1)} L${pt(t0, o1)} Z`;
  const sk = pt(0.5, 46).split(',').map(Number);
  return (
    <Figure h={215} label="Schneebrett: gebundene Schicht über einer Schwachschicht" caption={<>Ein Schneebrett braucht vier Dinge: eine <b>gebundene Schneeschicht</b> (das „Brett“), darunter eine <b>Schwachschicht</b>, ein <b>Gelände ab etwa 30°</b> und einen <b>Auslöser</b>. Der Bruch läuft in der Schwachschicht oft Dutzende Meter weit – der Anriss liegt dann über der Person, die ihn ausgelöst hat.</>}>
      <path d={`M${pt(0, 0)} L${pt(1, 0)} L530,215 L30,215 Z`} fill="var(--line-2)" />
      <path d={band(0, 22)} fill="color-mix(in srgb, var(--accent) 30%, var(--bg-2))" />
      <path d={band(22, 27)} fill="#d6203c" />
      <path d={band(27, 46, 0, 0.8)} fill="color-mix(in srgb, var(--accent) 10%, var(--card))" stroke="var(--ink-3)" strokeWidth={1.2} />
      <path d={band(27, 46, 0.81, 1)} fill="color-mix(in srgb, var(--accent) 10%, var(--card))" stroke="var(--ink-3)" strokeWidth={1.2} />
      {/* crack through the slab above the skier */}
      <path d={`M${pt(0.805, 27)} L${pt(0.79, 34)} L${pt(0.815, 39)} L${pt(0.8, 46)}`} stroke="#d6203c" strokeWidth={2.5} fill="none" />
      {/* fracture running along the weak layer */}
      <path d={`M${pt(0.5, 24.5)} L${pt(0.78, 24.5)}`} stroke="var(--ink)" strokeWidth={1.5} strokeDasharray="5 3" />
      <g transform={`translate(${sk[0]},${sk[1]})`}>
        <circle cx={0} cy={-26} r={5} fill="var(--ink)" /><line x1={0} y1={-21} x2={-3} y2={-5} stroke="var(--ink)" strokeWidth={3} /><line x1={-16} y1={0} x2={14} y2={-10} stroke="var(--ink)" strokeWidth={2.5} />
      </g>
      <text x={40} y={60} style={txt}>gebundene Schicht</text>
      <text x={40} y={75} style={muted}>(Neu- oder Triebschnee)</text>
      <line x1={110} y1={80} x2={Number(pt(0.25, 40).split(',')[0])} y2={Number(pt(0.25, 40).split(',')[1])} stroke="var(--ink-3)" />
      <text x={300} y={188} style={{ ...txt, fill: '#d6203c', fontWeight: 650 }}>Schwachschicht – Bruch läuft weiter</text>
      <text x={300} y={203} style={muted}>Oberflächenreif, kantige Kristalle, Graupel</text>
      <line x1={330} y1={176} x2={Number(pt(0.62, 24).split(',')[0])} y2={Number(pt(0.62, 24).split(',')[1])} stroke="#d6203c" />
      <text x={40} y={205} style={muted}>Altschnee</text>
      <text x={440} y={20} style={{ ...txt, fill: '#d6203c', fontWeight: 650 }}>Anriss</text>
    </Figure>
  );
}

/** Ridge with wind from the left: windward side scoured, lee side with cornice and wind slab. */
function WindDiagram() {
  return (
    <Figure h={190} label="Triebschnee: Wind verfrachtet Schnee auf die windabgewandte Seite" caption={<>Ab etwa 20 km/h verfrachtet der Wind lockeren Schnee. Er lagert ihn im <b>Lee</b> ab – hinter Graten und Kuppen, in Rinnen und Mulden – als spröde, oft hohl klingende Triebschneepakete. Die windzugewandte Seite (<b>Luv</b>) ist abgeblasen und hart. Die Kernzone im Bericht nennt genau diese Leehänge.</>}>
      <path d="M0,180 L200,100 L280,40 L300,40 L420,120 L560,180 Z" fill="var(--bg-3)" />
      <path d="M298,40 C312,36 322,40 330,48 L300,46 Z" fill="var(--card)" stroke="var(--line-2)" />
      <path d="M300,46 C340,60 370,80 410,112 L420,120 C380,100 340,80 300,52 Z" fill="var(--card)" stroke="#d6203c" strokeWidth={1.5} />
      {[60, 80, 100].map((y, k) => <g key={y}><line x1={20 + k * 20} y1={y} x2={150 + k * 20} y2={y - 10} stroke="var(--accent)" strokeWidth={2} /><path d={`M${150 + k * 20},${y - 10} l-9,-1 l5,7 Z`} fill="var(--accent)" /></g>)}
      <text x={40} y={130} style={txt}>Luv: abgeblasen, hart</text>
      <text x={20} y={34} style={{ ...txt, fill: 'var(--accent)' }}>Wind</text>
      <text x={335} y={30} style={txt}>Wechte</text>
      <text x={400} y={86} style={{ ...txt, fill: '#d6203c', fontWeight: 650 }}>Lee: Triebschnee</text>
      <text x={400} y={100} style={muted}>Kernzone: hier gilt die Stufe</text>
    </Figure>
  );
}

/** Aspect rose with an example core zone. */
function AspectRose() {
  const names = ['N', 'NO', 'O', 'SO', 'S', 'SW', 'W', 'NW'];
  const core = new Set([0, 1, 2]);
  const cx = 110, cy = 100, r = 80;
  const pt = (deg: number, rr: number) => `${cx + rr * Math.sin((deg * Math.PI) / 180)},${cy - rr * Math.cos((deg * Math.PI) / 180)}`;
  return (
    <Figure h={200} label="Expositionsrose mit Kernzone Nord bis Ost" caption={<>Die Exposition ist die Himmelsrichtung, in die ein Hang abfällt. Der Bericht nennt für jedes Lawinenproblem <b>Expositionen und Höhen</b> – dort liegt die Kernzone. Die Gefahrenstufe beschreibt genau diese Hänge – laut SLF ist das Risiko dort rund sechsmal höher als in den übrigen. Außerhalb kann man in der Regel von der nächst tieferen Stufe ausgehen.</>}>
      {names.map((n, k) => (
        <g key={n}>
          <path d={`M${cx},${cy} L${pt(k * 45 - 22.5, r)} A${r},${r} 0 0 1 ${pt(k * 45 + 22.5, r)} Z`} fill={core.has(k) ? '#d6203c' : 'var(--bg-2)'} opacity={core.has(k) ? 0.75 : 1} stroke="var(--line-2)" />
          <text x={pt(k * 45, r + 12).split(',')[0]} y={Number(pt(k * 45, r + 12).split(',')[1]) + 4} textAnchor="middle" style={txt}>{n}</text>
        </g>
      ))}
      <circle cx={cx} cy={cy} r={r * 0.45} fill="none" stroke="var(--line-2)" strokeDasharray="3 3" />
      <text x={240} y={60} style={{ ...txt, fontWeight: 650 }}>Beispiel aus einem Bericht:</text>
      <text x={240} y={80} style={txt}>Triebschnee · N, NO, O · oberhalb 2000 m</text>
      <text x={240} y={110} style={muted}>Bericht Stufe 3: in der Kernzone ab 35° meiden,</text>
      <text x={240} y={126} style={muted}>in S- und W-Hängen wie Stufe 2 (ab 40°).</text>
      <text x={240} y={156} style={muted}>Altschnee: meist Schattenhänge (N), wo die</text>
      <text x={240} y={172} style={muted}>Schneedecke kalt bleibt und sich langsam festigt.</text>
    </Figure>
  );
}

/** Wet-snow danger over the day and which aspects get the sun when. */
function DayCurve() {
  const x = (h: number) => 50 + (h - 6) * 40; // 6…18 h
  const curve = [[6, 12], [8, 10], [10, 16], [11, 26], [12, 42], [13, 60], [14, 74], [15, 80], [16, 74], [17, 58], [18, 44]];
  const y = (v: number) => 160 - v * 1.3;
  return (
    <Figure h={200} label="Nassschneegefahr im Tagesverlauf" caption={<>Im Frühjahr nach klarer, kalter Nacht: morgens hart gefroren und meist günstig, mit Sonne und Wärme wird die Schneedecke weich – <b>Nassschneelawinen vor allem am Nachmittag</b>. Die Sonne wandert: zuerst Osthänge, mittags Süd, nachmittags West. Nach bewölkter, warmer Nacht gefriert die Schneedecke nicht – dann schon morgens heikel.</>}>
      {[6, 8, 10, 12, 14, 16, 18].map((h) => <g key={h}><line x1={x(h)} x2={x(h)} y1={30} y2={160} stroke="var(--line)" /><text x={x(h)} y={176} textAnchor="middle" style={muted}>{h} Uhr</text></g>)}
      <rect x={x(7.5)} y={8} width={x(11.5) - x(7.5)} height={14} fill="var(--sun)" opacity={0.35} /><text x={x(9.5)} y={19} textAnchor="middle" style={txt}>Ost</text>
      <rect x={x(10.5)} y={8} width={x(14.5) - x(10.5)} height={14} fill="var(--sun)" opacity={0.55} /><text x={x(12.5)} y={19} textAnchor="middle" style={txt}>Süd</text>
      <rect x={x(13.5)} y={8} width={x(17.5) - x(13.5)} height={14} fill="var(--sun)" opacity={0.35} /><text x={x(15.5)} y={19} textAnchor="middle" style={txt}>West</text>
      <polyline points={curve.map(([h, v]) => `${x(h)},${y(v)}`).join(' ')} fill="none" stroke="#d6203c" strokeWidth={3} strokeLinejoin="round" />
      <text x={x(6.2)} y={y(12) - 8} style={muted}>gefroren</text>
      <text x={x(15) + 6} y={y(80) - 6} style={{ ...txt, fill: '#d6203c' }}>Nassschnee</text>
      <text x={8} y={196} style={muted}>schematisch, Frühjahr</text>
    </Figure>
  );
}

/** Runout profile with the α angle lines. */
function AlphaDiagram() {
  // terrain: steep release slope, then flattening valley floor
  const ground = 'M20,30 L120,40 L200,95 L280,140 L360,165 L540,175';
  return (
    <Figure h={200} label="Auslauf mit dem Pauschalgefälle (α-Winkel)" caption={<>Wie weit eine Lawine kommt, schätzt das <b>Pauschalgefälle α</b>: der Winkel von der Anrissoberkante zum Ende der Ablagerung. Typische Schneebretter kommen bis etwa α = 28°, große Lawinen bis 22° und weniger. Auch flache Wege unter steilen Hängen können deshalb verschüttet werden – vor allem in Gräben und Mulden (Geländefallen).</>}>
      <path d={`${ground} L540,200 L20,200 Z`} fill="var(--bg-3)" />
      <path d="M120,40 L200,95" stroke="#d6203c" strokeWidth={6} opacity={0.6} />
      <text x={130} y={30} style={{ ...txt, fill: '#d6203c' }}>Anrissgebiet 30–60°</text>
      {/* energy lines from (120,40): 28° → tan .53, 22° → tan .40 (screen scale 1:1) */}
      <line x1={120} y1={40} x2={120 + 125 / 0.53} y2={165} stroke="#d6203c" strokeWidth={1.8} strokeDasharray="6 4" />
      <line x1={120} y1={40} x2={120 + 135 / 0.404} y2={175} stroke="#f5a623" strokeWidth={1.8} strokeDasharray="6 4" />
      <circle cx={120 + 125 / 0.53} cy={165} r={4} fill="#d6203c" />
      <circle cx={120 + 135 / 0.404} cy={175} r={4} fill="#f5a623" />
      <text x={230} y={194} style={{ ...txt, fill: '#d6203c', fontWeight: 650 }}>α 28°: typisches Schneebrett</text>
      <text x={556} y={194} textAnchor="end" style={{ ...txt, fill: '#c77800', fontWeight: 650 }}>α 22°: große Lawine</text>
      <path d="M160,40 A40,40 0 0 1 154,61" stroke="var(--ink-3)" fill="none" /><text x={166} y={58} style={muted}>α</text>
      <line x1={120} y1={40} x2={540} y2={40} stroke="var(--line-2)" strokeDasharray="2 3" />
    </Figure>
  );
}

/** Survival chance of completely buried victims over burial time (simplified after Falk et al. 1994, Brugger et al.). */
function SurvivalCurve() {
  const x = (m: number) => 50 + m * 4; // 0…120 min
  const y = (p: number) => 165 - p * 1.4;
  const pts: [number, number][] = [[0, 100], [10, 96], [15, 92], [18, 88], [25, 60], [35, 33], [60, 29], [90, 26], [105, 18], [120, 11]];
  return (
    <Figure h={200} label="Überlebenschance ganz Verschütteter nach Verschüttungsdauer" caption={<>Ganz Verschüttete überleben in den ersten rund 15 Minuten meist, danach sinkt die Chance steil (Ersticken). Deshalb zählt die <b>Kameradenrettung</b> mit LVS, Sonde und Schaufel – die organisierte Rettung kommt fast immer zu spät. Vereinfacht nach Falk, Brugger &amp; Adler-Kastner (Nature, 1994) und späteren Auswertungen.</>}>
      {[0, 15, 35, 60, 90, 120].map((m) => <g key={m}><line x1={x(m)} x2={x(m)} y1={20} y2={165} stroke="var(--line)" /><text x={x(m)} y={182} textAnchor="middle" style={muted}>{m} min</text></g>)}
      {[0, 50, 100].map((p) => <text key={p} x={42} y={y(p) + 4} textAnchor="end" style={muted}>{p} %</text>)}
      <rect x={x(0)} y={20} width={x(15) - x(0)} height={145} fill="var(--ok)" opacity={0.12} />
      <polyline points={pts.map(([m, p]) => `${x(m)},${y(p)}`).join(' ')} fill="none" stroke="var(--accent)" strokeWidth={3} strokeLinejoin="round" />
      <text x={x(16)} y={y(92) - 4} style={txt}>über 90 %</text>
      <text x={x(36)} y={y(33) - 8} style={txt}>rund ein Drittel</text>
      <text x={x(7.5)} y={158} textAnchor="middle" style={{ ...muted, fill: 'var(--ok)' }}>Kameraden</text>
    </Figure>
  );
}

/** Slope angle in degrees and per cent. */
function SlopeTable() {
  return (
    <div className="table-wrap" style={{ margin: '8px 0' }}>
      <table>
        <thead><tr><th>Neigung</th><th>Gefälle</th><th>Bedeutung</th></tr></thead>
        <tbody>
          <tr><td>unter 30°</td><td>&lt; 58 %</td><td>Schneebretter sehr selten (aber Auslauf von oben!)</td></tr>
          <tr><td>30°</td><td>58 %</td><td>ab hier Schneebretter möglich</td></tr>
          <tr><td>35°</td><td>70 %</td><td>Grenze bei Stufe 3 – die meisten Unfälle liegen um 35–45°</td></tr>
          <tr><td>40°</td><td>84 %</td><td>Grenze bei Stufe 2</td></tr>
          <tr><td>über 60°</td><td>&gt; 173 %</td><td>Fels: hält kaum Schnee, er rutscht laufend in kleinen Portionen ab</td></tr>
        </tbody>
      </table>
    </div>
  );
}

const SOURCES: [string, string, string][] = [
  ['EAWS – Europäische Gefahrenstufenskala', 'https://www.avalanches.org/standards/avalanche-danger-scale/', 'Definition der Stufen 1–5, gemeinsam für alle europäischen Warndienste'],
  ['EAWS – Lawinenprobleme', 'https://www.avalanches.org/standards/avalanche-problems/', 'Neuschnee, Triebschnee, Altschnee, Nassschnee, Gleitschnee'],
  ['WSL-Institut für Schnee- und Lawinenforschung SLF', 'https://www.slf.ch/de/lawinen/', 'Grundlagen, Unfallstatistik, Broschüre „Achtung Lawinen!“'],
  ['White Risk (SLF, Suva)', 'https://www.whiterisk.ch/de', 'Lernplattform zur Lawinenkunde'],
  ['Lawinenwarndienste Tirol, Südtirol, Trentino', 'https://avalanche.report/', 'Euregio-Lawinenbericht, Blog und Schneeprofile'],
  ['Lawinenwarndienst Bayern', 'https://www.lawinenwarndienst.bayern.de/', 'Lawinenbericht und Wissen für die Bayerischen Alpen'],
  ['Deutscher Alpenverein (DAV)', 'https://www.alpenverein.de/', 'Sicherheitsforschung, Kurse, Ausbildung'],
  ['Österreichischer Alpenverein (ÖAV)', 'https://www.alpenverein.at/', '„Stop or Go“, Lawinen-Ausbildung'],
  ['bergundsteigen', 'https://www.bergundsteigen.com/', 'Fachzeitschrift für Risikomanagement im Bergsport'],
  ['Wildbach- und Lawinenverbauung (WLV)', 'https://www.wildbach.at/', 'Lawineneinzugsgebiete, Gefahrenzonenpläne und Ereignisse in Österreich'],
  ['Lawinenkataster Bayern (LfU)', 'https://www.lfu.bayern.de/', 'Lawinenstriche in den Bayerischen Alpen'],
  ['Agentur für Bevölkerungsschutz Südtirol', 'https://data.civis.bz.it/', 'Lawinenkataster und Verbauungen (Open Data)'],
  ['LAWIS', 'https://lawis.at/', 'Lawinenereignisse und Schneeprofile in Österreich'],
  ['Skitourenguru', 'https://www.skitourenguru.ch/', 'Automatische Risikobewertung von Skitouren'],
  ['D’Amboise et al. (2022): Flow-Py', 'https://gmd.copernicus.org/articles/15/2423/2022/', 'Auslaufmodell mit Pauschalgefälle (Grundlage auch für AutoATES)'],
  ['Falk, Brugger & Adler-Kastner (1994): Avalanche survival chances', 'https://www.nature.com/articles/368021a0', 'Überlebenskurve Verschütteter'],
];

/** Chapter sections: title, search keywords, content. */
export const AVALANCHE_SECTIONS: [string, string, ReactNode][] = [
  ['Gefahrenstufen 1–5: was sie bedeuten', 'stufe skala gering mäßig erheblich groß sehr groß eaws', <>
    <div className="table-wrap" style={{ margin: '4px 0 8px' }}>
      <table>
        <thead><tr><th>Stufe</th><th>Auslösung (EAWS, vereinfacht)</th></tr></thead>
        <tbody>
          <tr><td><span className="aval-lvl" style={{ background: EAWS[0] }}>1</span> gering</td><td>Meist nur bei großer Zusatzbelastung (z. B. Gruppe ohne Abstände) an sehr steilen Extremhängen.</td></tr>
          <tr><td><span className="aval-lvl" style={{ background: EAWS[1] }}>2</span> mäßig</td><td>Vor allem bei großer Zusatzbelastung an den im Bericht genannten Steilhängen. Große spontane Lawinen kaum.</td></tr>
          <tr><td><span className="aval-lvl" style={{ background: EAWS[2] }}>3</span> erheblich</td><td>Schon bei geringer Zusatzbelastung (eine Person) an vielen Steilhängen der genannten Lagen. Fernauslösungen und spontane Lawinen möglich.</td></tr>
          <tr><td><span className="aval-lvl" style={{ background: EAWS[3] }}>4</span> groß</td><td>An den meisten Steilhängen schon bei geringer Zusatzbelastung wahrscheinlich; viele große spontane Lawinen, auch bis in flacheres Gelände.</td></tr>
          <tr><td><span className="aval-lvl aval-lvl5">5</span> sehr groß</td><td>Zahlreiche sehr große spontane Lawinen, auch in mäßig steilem Gelände. Keine Touren.</td></tr>
        </tbody>
      </table>
    </div>
    <p>Die Skala ist nicht linear: Nach Munter verdoppelt sich das Gefahrenpotenzial etwa von Stufe zu Stufe. Die meisten tödlichen Unfälle passieren bei <b>Stufe 3</b> (rund die Hälfte) und <b>Stufe 2</b> (rund ein Drittel) – nicht bei 4 oder 5, weil dann kaum jemand unterwegs ist. „Erheblich“ klingt harmlos, ist es aber nicht.</p>
  </>],
  ['Reduktionsmethode: welche Hänge meiden?', 'reduktionsmethode munter grenzneigung stop or go meiden', <>
    <ReductionChart />
    <p>Maßgeblich ist die <b>steilste Stelle des Hangs</b> (etwa 20 × 20 m), nicht die Spur. Bei Stufe 2 zählt die steilste Hangpartie, bei Stufe 3 der ganze Hang, bei Stufe 4 auch das Gelände darüber und der Auslauf. firno misst deshalb den steilsten Punkt im Umkreis von 20 m um jeden Routenpunkt und prüft ab Stufe 3 zusätzlich die Auslaufbereiche.</p>
    <SlopeTable />
  </>],
  ['Exposition, Höhe und Kernzonen', 'exposition kernzone himmelsrichtung höhe schattenhang', <>
    <AspectRose />
    <p>Lawinenprobleme betreffen selten alle Hänge gleich: Triebschnee liegt im Lee, Altschnee oft in kalten Schattenhängen, Nassschnee zuerst in sonnigen, tiefen Lagen. Die Stufe im Bericht gilt dort, wo Exposition <b>und</b> Höhe zu einem genannten Lawinenproblem passen (Kernzone). Für Hänge außerhalb rechnen der Lawinen-Check und der Routen-Check – wie die Grafische Reduktionsmethode des SLF – mit einer Stufe weniger. Nennt der Bericht für eine Höhenlage gar kein Problem, gilt seine Stufe dort unverändert. Nicht vergessen: Auch außerhalb der Kernzone ist man nicht sicher, nur weniger gefährdet.</p>
  </>],
  ['Wie entsteht ein Schneebrett?', 'schneebrett schwachschicht entstehung auslöser bruch', <>
    <SlabDiagram />
    <p>Schneebretter verursachen die allermeisten Lawinentoten. In rund <b>9 von 10 Unfällen</b> lösen die Verschütteten oder ihre Begleiter die Lawine selbst aus – nicht der Zufall. Je mehr Gewicht auf einmal (Gruppe ohne Abstände, Sturz, Sprung), desto eher bricht die Schwachschicht. Bei Altschneeproblemen kann der Bruch auch aus flachem Gelände in einen Steilhang laufen (<b>Fernauslösung</b>).</p>
  </>],
  ['Neuschnee auf Altschnee', 'neuschnee altschnee bindung oberflächenreif kritische neuschneemenge setzen', <>
    <p>Wie gut sich Neuschnee mit der alten Oberfläche verbindet, hängt von ihr ab: <b>Oberflächenreif</b>, harte Krusten, eingeschneiter Graupel und <b>kantige, aufbauend umgewandelte Kristalle</b> (nach langen, kalten Schönwetterphasen mit wenig Schnee) sind schlechte Unterlagen und bleiben oft wochenlang Schwachschichten. Warmer Schneefall auf feuchte Oberfläche bindet besser.</p>
    <p>Neuschnee setzt und festigt sich meist in <b>2–3 Tagen</b> – bei Kälte langsamer, um 0 °C schneller. Als Faustregel gilt die <b>kritische Neuschneemenge</b> (Summe über bis zu 3 Tage): 10–20 cm bei ungünstigen Bedingungen (Wind, Kälte unter −8 °C, schlechte Altschneeoberfläche), 20–30 cm bei mittleren, 30–50 cm bei günstigen. Wird sie erreicht, herrscht mindestens Stufe 3. Am <b>ersten schönen Tag nach Neuschnee</b> passieren besonders viele Unfälle – firno weist darauf hin.</p>
  </>],
  ['Wind und Triebschnee', 'wind triebschnee lee luv wechte verfrachtung', <>
    <WindDiagram />
    <p>Triebschnee entsteht auch ohne Schneefall, wenn Wind Altschnee verfrachtet. Frische Pakete sind hell, kissenförmig, oft mit Rippeln, und brechen bei Belastung (Risse!). Sie sind besonders in den ersten 2–3 Tagen störanfällig. firno schätzt aus dem Wind der 72 Stunden vor dem Start, welche Expositionen im Lee liegen, und prüft, ob die Route dort Hänge über 30° quert.</p>
  </>],
  ['Sonne, Wärme, Regen und Tageszeit', 'sonne wärme erwärmung regen tageszeit nassschnee firn licht nachmittag', <>
    <DayCurve />
    <p><b>Erwärmung</b> ist kurzfristig ungünstig: Die erste starke Sonneneinstrahlung oder ein rascher Temperaturanstieg nach Schneefall (Föhn, Warmfront) lässt Lockerschnee abrutschen und kann Schneebretter auslösen – vor allem an Sonnenhängen um die Mittagszeit. Langfristig festigen Schmelzen am Tag und Gefrieren in klarer Nacht die Schneedecke (Firn). <b>Regen auf Schnee</b> schwächt sie sofort: Nass- und Gleitschneelawinen, auch spontan.</p>
    <p>Schattenhänge (Nord) bleiben lange kalt; Schwachschichten halten sich dort am längsten – Altschneeprobleme liegen oft dort. <b>Diffuses Licht</b> und schlechte Sicht machen Geländeformen und Triebschnee unsichtbar: Dann defensiver entscheiden. Viele Berichte unterscheiden Vor- und Nachmittag; firno bewertet jeden Hang mit der Stufe zur geplanten Durchgangszeit und berechnet Firn- und Nassschneezeiten aus Sonnenstand, Schatten umliegender Grate, Bewölkung und Temperatur.</p>
  </>],
  ['Wald, Untergrund und Fels', 'wald untergrund fels gras gleitschnee latschen 60 grad zu steil', <>
    <p><b>Dichter Wald</b> verhindert Schneebretter meist: Stämme stützen die Schneedecke, Äste fangen Schnee ab und stören ihren gleichmäßigen Aufbau. <b>Lichter Wald</b>, Lärchenwald (im Winter ohne Nadeln), Schneisen, Lichtungen und Waldränder schützen dagegen kaum. Große Lawinen von oben laufen auch durch Wald. firno erkennt dichten Wald an einer Baumhöhenkarte aus Satellitenbildern (Meta &amp; WRI, 10 m): mehr als die Hälfte der Fläche mit Bäumen über 5 m, auf etwa 25 m gemittelt – die Schwelle der Schweizer Schutzwald-Wegleitung (NaiS). Lichter Wald, Lücken, Schneisen und Latschen zählen wie offenes Gelände. Zu steile Hänge in dichtem Wald zeigt firno blasser und meldet sie getrennt – „unkritisch“ macht der Wald sie nie. Anrissgebiete im Wald zählen im Auslaufmodell nur für große Lawinen; kleinere Lawinen bremst dichter Wald im Auslauf (wie ein um etwa 5° steilerer Pauschalwinkel), große laufen ungebremst durch.</p>
    <p><b>Untergrund:</b> Auf glattem Grund – langes Gras, Felsplatten – kann die ganze Schneedecke abgleiten (Gleitschnee, „Fischmäuler“). Grobe Blöcke, Latschen und Sträucher verankern eine dünne Schneedecke, aber um sie herum wandelt sich der Schnee oft kantig um: schwache Stellen, an denen Brüche starten. Nennt der Bericht ein Gleitschneeproblem, meldet der Tourencheck Stellen ab 28°, die laut OpenStreetMap auf Wiese oder Fels liegen (ohne Bäume und Latschen laut Baumhöhenkarte) und in dessen Expositionen und Höhen.</p>
    <p><b>Fels über etwa 60°</b> hält kaum Schnee – er rutscht laufend in kleinen Portionen ab. Solche Wände sind keine Schneebrett-Anrissgebiete, aber darunter sammelt sich Schnee in Rinnen und Kegeln, und es drohen Rutsche, Eis- und Steinschlag. firno zeichnet sie im Lawinen-Check grau und nimmt sie aus der Hangneigung der Route heraus.</p>
  </>],
  ['Die fünf Lawinenprobleme', 'lawinenprobleme neuschnee triebschnee altschnee nassschnee gleitschnee', <>
    <ul>
      <li><b>Neuschnee:</b> während und 1–3 Tage nach Schneefall, alle Expositionen möglich. Leicht auslösbar, Lage gut erkennbar.</li>
      <li><b>Triebschnee:</b> im Lee, hinter Graten, in Rinnen. Frisch sehr störanfällig, nach 2–3 Tagen meist stabiler.</li>
      <li><b>Altschnee:</b> Schwachschicht tief in der Schneedecke. Kaum erkennbar, Fernauslösungen, große Lawinen, hält wochenlang. Typisch bei dünner Schneedecke und in Schattenhängen. Defensiv bleiben.</li>
      <li><b>Nassschnee:</b> mit Wärme, Sonne oder Regen, meist im Tagesverlauf. Früh starten, früh zurück.</li>
      <li><b>Gleitschnee:</b> auf glattem Grund, zu jeder Tageszeit, kaum durch Personen auslösbar. Nicht unter Gleitrissen aufhalten.</li>
    </ul>
    <p>Der Routen-Check listet die Probleme des Berichts und zeigt, wo die Route ihre Expositionen und Höhen über 30° quert.</p>
  </>],
  ['Auslauf: auch flaches Gelände kann gefährlich sein', 'auslauf alpha winkel pauschalgefälle geländefalle graben', <>
    <AlphaDiagram />
    <p>firno berechnet den Auslauf ab wirksamer Stufe 3 von jedem kritischen Hang (30–60°) talwärts entlang des Geländes: rot schraffiert bis α 28°, orange bis 22°. Rücken und Gegenhänge bremsen die Bahn. Nicht modelliert sind die Bremswirkung des Waldes, die Schneemenge und die tatsächliche Lawinengröße.</p>
    <p>Die Ebene <b>Lawinengelände</b> zeigt dasselbe unabhängig vom Bericht: jeden offenen 30–60°-Hang als mögliches Anrissgebiet und, wohin Lawinen von dort laufen können (blau). So siehst du auch bei Stufe 1 oder ohne Bericht, wo du dich im Lawinengelände bewegst – ob es heute gefährlich ist, zeigt der Lawinen-Check darüber.</p>
  </>],
  ['Verbauungen und bekannte Lawinenstriche', 'verbauung lawinenverbauung stützverbau schneenetz lawinengalerie damm sprenganlage gazex lawinenstrich lawinenkataster gefahrenzonen roter gelber bereich', <>
    <p><b>Stützverbauungen</b> (Schneebrücken und -rechen aus Stahl oder Holz, Schneenetze) stehen fast immer genau dort, wo Lawinen <b>anreißen</b> – sie wurden gebaut, weil dort schon Lawinen abgegangen sind. Sie halten die Schneedecke im verbauten Feld, aber <b>nicht</b> darüber, daneben oder bei großen Schneemengen. Im Verbau selbst drohen Absturz über die Werke, Aufspießen und Verschütten zwischen den Reihen.</p>
    <ul>
      <li><b>Dämme, Keile, Galerien</b> stehen im Sturz- oder Auslaufbereich: Wo sie sind, kommen Lawinen an.</li>
      <li><b>Sprenganlagen</b> (z. B. Gazex) lösen Lawinen künstlich aus – auch ohne Ankündigung für Tourengeher. Bereiche darunter meiden.</li>
      <li><b>Verwehungsverbau</b> (Schneezäune auf Graten) zeigt, dass dort viel Triebschnee abgelagert wird.</li>
      <li><b>Lawinenstriche und Gefahrenzonen</b> aus den amtlichen Katastern (Wildbach- und Lawinenverbauung Österreich, LfU Bayern, Provinz Bozen) zeigen Bahnen, in denen Lawinen dokumentiert sind. Rote Zone: Lawinen mit großer Wucht; gelbe Zone: Lawinen geringerer Wirkung.</li>
    </ul>
    <p>firno zeigt diese Daten als Kartenebenen (Winter → „Lawinenverbauungen“, „Bekannte Lawinenstriche“) und prüft Routen dagegen. Sie <b>machen einen Hang nie sicherer</b>: firno senkt keine Bewertung wegen einer Verbauung, sondern warnt nur zusätzlich. Die Daten sind <b>unvollständig</b> – Kataster erfassen vor allem Lawinen, die Siedlungen, Straßen oder Bahnen bedrohen, OpenStreetMap ist lückenhaft, und die Schweizer Daten (swissTLM3D) trennen nicht zwischen Lawinen- und Steinschlagschutz. Fehlt auf der Karte etwas, heißt das nicht, dass es dort keine Lawinen gibt.</p>
  </>],
  ['Alarmzeichen vor Ort', 'alarmzeichen wumm risse frische lawinen gefahrenzeichen', <>
    <p>Jedes dieser Zeichen bedeutet: Die Schneedecke ist gerade instabil – Steilhänge meiden, umkehren ist keine Schande.</p>
    <ul>
      <li><b>Frische Lawinen</b> in ähnlichen Hängen</li>
      <li><b>„Wumm“-Geräusche</b> (Setzungsgeräusche) und <b>Risse</b>, die von den Ski weglaufen</li>
      <li><b>Frischer Triebschnee</b>: Wechtenbildung, Schneefahnen an Graten, Rippel</li>
      <li><b>Kritische Neuschneemenge</b> erreicht</li>
      <li><b>Starke Erwärmung</b> oder Regen auf Schnee; tiefes Einsinken im Nassschnee</li>
    </ul>
  </>],
  ['Verhalten, Ausrüstung und Notfall', 'lvs sonde schaufel notfall verschüttet abstände rettung überleben', <>
    <SurvivalCurve />
    <ul>
      <li>Immer <b>LVS-Gerät, Sonde und Schaufel</b> – und regelmäßig üben. Ein Airbag erhöht die Chance, an der Oberfläche zu bleiben.</li>
      <li><b>Abstände</b> im Aufstieg (ca. 10 m) in steilen Hängen, Abfahrt <b>einzeln</b>; an sicheren Punkten sammeln, nicht im Auslauf.</li>
      <li>Steilhänge möglichst nicht queren, sondern am Rand oder über Rücken gehen; Rinnen, Mulden und Geländefallen meiden.</li>
      <li>Im Notfall: Lawine beobachten, Verschwindepunkt merken, sofort suchen (LVS), Notruf <a href="tel:112">112</a> (Österreich <a href="tel:140">140</a>, Schweiz <a href="tel:1414">1414</a>).</li>
    </ul>
  </>],
  ['Was rechnet firno – und was nicht?', 'firno modell grenzen berücksichtigt genauigkeit', <>
    <div className="table-wrap">
      <table>
        <thead><tr><th>Faktor</th><th>So berücksichtigt</th></tr></thead>
        <tbody>
          <tr><td>Gefahrenstufe</td><td>Bericht für den Tourtag, nach Höhenstufen; Vor-/Nachmittag zur Durchgangszeit</td></tr>
          <tr><td>Hangneigung, Exposition</td><td>Höhenmodell, einheitliches Raster von ca. 13 m für Karte und Tourencheck; steilster Punkt im Umkreis von 20 m</td></tr>
          <tr><td>Stufe 1</td><td>keine Grenzneigung; Hänge über 40° (extrem steil laut EAWS) außerhalb des Waldes als Grenzbereich</td></tr>
          <tr><td>Waldgrenze</td><td>je Warnregion aus Wald und Höhenmodell bestimmt (Voralpen ca. 1550–1800 m, Zentralalpen bis 2300 m)</td></tr>
          <tr><td>Lawinengelände</td><td>unabhängig vom Bericht: offene Hänge 30–60° als mögliche Anrissgebiete, Sturzbahn und Auslauf mit α 28°/22°</td></tr>
          <tr><td>Kernzonen</td><td>Stufe des Berichts in den Expositionen und Höhen der Lawinenprobleme, außerhalb eine Stufe weniger (SLF)</td></tr>
          <tr><td>Auslauf</td><td>Pauschalgefälle α 28°/22° ab wirksamer Stufe 3</td></tr>
          <tr><td>Untergrund</td><td>OpenStreetMap (Wiese, Fels, Geröll, Latschen, Gletscher): Gleitschnee-Hinweis beim Gleitschneeproblem, Punktinfo</td></tr>
          <tr><td>Wald</td><td>Baumhöhenkarte (Meta &amp; WRI, 10 m; außerhalb OpenStreetMap): nur dichter Wald zählt – zu steil dort blasser und getrennt gemeldet, Anriss nur große Lawinen, Auslauf kleiner Lawinen gebremst</td></tr>
          <tr><td>Fels über 60°</td><td>grau, keine Schneebrett-Anrissgebiete</td></tr>
          <tr><td>Neuschnee, Wind, Regen</td><td>Wettermodell der 72 h vor dem Start: kritische Neuschneemenge, Triebschnee im Lee, Regen auf Schnee, erster schöner Tag</td></tr>
          <tr><td>Sonne, Wärme</td><td>Energiebilanz je Hang mit Horizont: Firn- und Nassschneezeiten, späteste Startzeit</td></tr>
          <tr><td>Verbauungen, Lawinenstriche</td><td>OpenStreetMap und amtliche Kataster (AT, Bayern, Südtirol, Schweiz): nur zusätzliche Warnungen, nie Entwarnung</td></tr>
          <tr><td><b>Nicht</b> erfasst</td><td>Aufbau der Schneedecke vor Ort, kleinräumige Triebschneepakete, Geländeformen unter ca. 20 m, Waldart und -dichte, Gruppe und menschliche Faktoren</td></tr>
        </tbody>
      </table>
    </div>
    <p>firno ist eine <b>Planungshilfe</b>. Es ersetzt weder den amtlichen Lawinenbericht noch Ausbildung und die Beurteilung vor Ort.</p>
  </>],
  ['Quellen und Weiterlesen', 'quellen literatur links slf eaws dav', <>
    <ul className="aval-src">
      {SOURCES.map(([t, u, d]) => <li key={u}><a href={u} target="_blank" rel="noopener noreferrer">{t}</a> – <span className="muted">{d}</span></li>)}
      <li>Werner Munter: <i>3×3 Lawinen. Risikomanagement im Wintersport</i> – Reduktionsmethode, kritische Neuschneemenge</li>
    </ul>
  </>],
];
