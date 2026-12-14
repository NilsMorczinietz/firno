// Help chapter "Lawinen verstehen": how slab avalanches form, what drives the danger (slope, aspect, new snow, wind,
// sun and warmth, forest, ground), when they release, runout, warning signs, rescue – each with a small diagram –
// plus what firno's avalanche check computes and where it stops. Facts follow EAWS, SLF, the Alpine clubs and
// W. Munter; sources at the end. Diagrams are inline SVG using theme colours (light and dark mode).

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { RefKey } from './helpRefs';

const EAWS = ['#ccff66', '#ffff00', '#ff9900', '#ff0000', '#a00000'];
const RED = '#d6203c', ORANGE = '#f5a623';
const txt = { fill: 'var(--ink)', fontSize: 12.5, fontFamily: 'var(--font)' } as const;
const muted = { fill: 'var(--ink-3)', fontSize: 11.5, fontFamily: 'var(--font)' } as const;
const bold = { ...txt, fontWeight: 650 } as const;

type Key = [swatch: string, text: ReactNode];

/**
 * A diagram: SVG (360 units wide, so labels stay readable on phones) plus legend and caption. Animations start when
 * the figure scrolls into view and stop when it leaves; with „reduce motion“ (and in the prerendered HTML) the
 * figure is static and complete. `children` may be a function of `play` for SMIL elements that should only run then.
 */
function Figure({ label, caption, legend, h = 220, children }: { label: string; caption?: ReactNode; legend?: Key[]; h?: number; children: ReactNode | ((play: boolean) => ReactNode) }) {
  const ref = useRef<HTMLElement>(null);
  const [st, setSt] = useState<'off' | 'anim' | 'play'>('off');
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined' || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    setSt('anim');
    const io = new IntersectionObserver(([e]) => setSt(e.isIntersecting ? 'play' : 'anim'), { threshold: 0.5 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const play = st === 'play';
  return (
    <figure ref={ref} className={`aval-fig${st === 'off' ? '' : play ? ' anim play' : ' anim'}`}>
      <svg viewBox={`0 0 360 ${h}`} role="img" aria-label={label}>{typeof children === 'function' ? children(play) : children}</svg>
      {(legend || caption) && (
        <figcaption>
          {legend && <ul className="fig-key">{legend.map(([c, t], i) => <li key={i}><i style={{ background: c }} aria-hidden="true" /><span>{t}</span></li>)}</ul>}
          {caption && <p>{caption}</p>}
        </figcaption>
      )}
    </figure>
  );
}
const dashed = (c: string) => `repeating-linear-gradient(90deg, ${c} 0 6px, transparent 6px 9px)`;
/** CSS animation delay/duration for the fa-* classes. */
const at = (d: number, t?: number) => ({ '--d': `${d}s`, ...(t ? { '--t': `${t}s` } : {}) }) as CSSProperties;

/** Slope limit per danger level (reduction method), with the 5° borderline band. */
function ReductionChart() {
  const x = (deg: number) => 72 + (deg - 25) * 11.2; // 25°…50° → 72…352
  const rows = [
    { l: 1, lim: null as number | null, t: 'keine Grenze' },
    { l: 2, lim: 40, t: 'ab 40° meiden' },
    { l: 3, lim: 35, t: 'ab 35° meiden' },
    { l: 4, lim: 30, t: 'ab 30° meiden' },
    { l: 5, lim: 25, t: 'keine Touren' },
  ];
  return (
    <Figure h={228} label="Reduktionsmethode: Grenzneigung je Gefahrenstufe"
      legend={[[RED, 'laut Methode meiden'], [ORANGE, 'Grenzbereich: 5° darunter, weil Höhenmodelle Steilstufen glätten']]}
      caption={<>Elementare Reduktionsmethode nach W. Munter. Die Stufe des Berichts gilt in seinen Kernzonen, außerhalb davon die Zeile darunter. Auch bei Stufe 1 sind einzelne extreme Steilhänge heikel, dort droht zudem Absturz.</>}>
      {[25, 30, 35, 40, 45, 50].map((d) => <g key={d}><line x1={x(d)} x2={x(d)} y1={8} y2={198} stroke="var(--line-2)" strokeDasharray="2 3" /><text x={x(d)} y={216} textAnchor="middle" style={muted}>{d}°</text></g>)}
      {rows.map((r, k) => {
        const y = 10 + k * 38;
        const red0 = r.l === 5 ? 25 : r.lim;
        return (
          <g key={r.l}>
            <rect x={8} y={y} width={28} height={30} fill={EAWS[r.l - 1]} stroke="var(--line-2)" />
            {r.l === 5 && <rect x={8} y={y} width={28} height={30} fill="url(#lvl5)" />}
            <text x={22} y={y + 20} textAnchor="middle" style={{ ...bold, fontSize: 14, fill: r.l === 5 ? '#fff' : '#111' }}>{r.l}</text>
            {red0 != null && (
              <g className="fa-grow" style={at(0.1 + k * 0.12)}>
                {r.l < 5 && <rect x={x(red0 - 5)} y={y + 2} width={x(red0) - x(red0 - 5)} height={26} fill={ORANGE} />}
                <rect x={x(red0)} y={y + 2} width={x(50) - x(red0)} height={26} fill={RED} />
              </g>
            )}
            <text className="fa-fade" style={{ ...(red0 == null ? muted : { ...bold, fill: '#fff' }), ...at(0.5 + k * 0.12) }} x={red0 == null ? x(25) + 6 : x(red0) + 8} y={y + 19}>{r.t}</text>
          </g>
        );
      })}
      <defs><pattern id="lvl5" width="10" height="10" patternUnits="userSpaceOnUse"><rect width="5" height="5" fill="#111" /><rect x="5" y="5" width="5" height="5" fill="#111" /></pattern></defs>
    </Figure>
  );
}

/** Cross-section of a slope: old snow, weak layer, slab, skier; the fracture runs along the weak layer and the slab slides. */
function SlabDiagram() {
  // ground from (10,215) to (350,75); layers are offset perpendicular to it (upwards)
  const dx = 340, dy = -140, L = Math.hypot(dx, dy), nx = dy / L, ny = -dx / L;
  const P = (t: number, off: number) => [10 + dx * t + nx * off, 215 + dy * t + ny * off] as const;
  const s = (t: number, off: number) => P(t, off).map((v) => v.toFixed(1)).join(',');
  const band = (o0: number, o1: number, t0 = 0, t1 = 1) => `M${s(t0, o0)} L${s(t1, o0)} L${s(t1, o1)} L${s(t0, o1)} Z`;
  const [sx, sy] = P(0.42, 44);
  const ux = dx / L, uy = dy / L; // upslope unit vector
  return (
    <Figure h={230} label="Schneebrett: gebundene Schicht über einer Schwachschicht, Bruch und Anriss"
      legend={[['color-mix(in srgb, var(--accent) 14%, var(--card))', <><b>Brett:</b> gebundene Schicht aus Neu- oder Triebschnee</>], [RED, <><b>Schwachschicht:</b> z. B. Oberflächenreif, kantige Kristalle, Graupel</>]]}
      caption={<>Ein Schneebrett braucht vier Dinge: eine <b>gebundene Schneeschicht</b> (das „Brett“), darunter eine <b>Schwachschicht</b>, ein <b>Gelände ab etwa 30°</b> und einen <b>Auslöser</b>. Der Bruch läuft in der Schwachschicht oft Dutzende Meter weit. Der Anriss liegt dann über der Person, die ihn ausgelöst hat.</>}>
      <path d={`M${s(0, 0)} L${s(1, 0)} L360,230 L0,230 L0,215 Z`} fill="var(--line-2)" />
      <path d={band(0, 20)} fill="color-mix(in srgb, var(--accent) 30%, var(--bg-2))" />
      <path d={band(20, 25)} fill={RED} />
      <path d={band(25, 44, 0.8, 1)} fill="color-mix(in srgb, var(--accent) 14%, var(--card))" stroke="var(--ink-3)" strokeWidth={1.2} />
      <g className="slab-slide" style={{ '--sx': `${(-ux * 12).toFixed(1)}px`, '--sy': `${(-uy * 12).toFixed(1)}px` } as CSSProperties}>
        <path d={band(25, 44, 0, 0.79)} fill="color-mix(in srgb, var(--accent) 14%, var(--card))" stroke="var(--ink-3)" strokeWidth={1.2} />
        <g transform={`translate(${sx.toFixed(1)},${sy.toFixed(1)})`}>
          <line x1={-ux * 14} y1={-uy * 14} x2={ux * 14} y2={uy * 14} stroke="var(--ink)" strokeWidth={2.5} strokeLinecap="round" />
          <line x1={0} y1={-3} x2={-3} y2={-20} stroke="var(--ink)" strokeWidth={3} strokeLinecap="round" />
          <circle cx={-3} cy={-26} r={5} fill="var(--ink)" />
        </g>
      </g>
      {/* fracture along the weak layer, starting under the skier */}
      <path className="slab-frac" pathLength={1} d={`M${s(0.42, 22.5)} L${s(0.79, 22.5)}`} stroke="var(--ink)" strokeWidth={2} fill="none" strokeLinecap="round" />
      <path className="slab-frac" pathLength={1} d={`M${s(0.42, 22.5)} L${s(0.12, 22.5)}`} stroke="var(--ink)" strokeWidth={2} fill="none" strokeLinecap="round" />
      <path className="slab-crack" d={`M${s(0.795, 25)} L${s(0.78, 32)} L${s(0.805, 38)} L${s(0.79, 44)}`} stroke={RED} strokeWidth={2.8} fill="none" strokeLinejoin="round" />
      <text x={14} y={88} style={bold}>Brett</text>
      <text x={14} y={103} style={muted}>gebundene Schicht</text>
      <line x1={34} y1={109} x2={P(0.2, 44)[0]} y2={P(0.2, 44)[1] + 4} stroke="var(--ink-3)" />
      <text x={P(0.79, 44)[0] + 8} y={P(0.79, 44)[1] - 22} style={{ ...bold, fill: RED }}>Anriss</text>
      <text x={170} y={212} style={{ ...bold, fill: RED }}>Bruch läuft weiter</text>
      <line x1={196} y1={200} x2={P(0.6, 22.5)[0]} y2={P(0.6, 22.5)[1] + 3} stroke={RED} />
    </Figure>
  );
}

/** Ridge with wind from the left: windward side scoured, lee side with cornice and wind slab; snow drifts over the ridge. */
function WindDiagram() {
  const drift = 'M6,104 C70,86 140,56 196,50 C224,47 240,68 262,96 C276,112 290,124 300,130';
  return (
    <Figure h={210} label="Triebschnee: Wind verfrachtet Schnee auf die windabgewandte Seite"
      legend={[['var(--accent)', 'Wind'], [RED, 'Triebschnee im Lee (Kernzone)']]}
      caption={<>Ab etwa 20 km/h verfrachtet der Wind lockeren Schnee. Er lagert ihn im <b>Lee</b> ab (hinter Graten und Kuppen, in Rinnen und Mulden) als spröde, oft hohl klingende Triebschneepakete. Die windzugewandte Seite (<b>Luv</b>) ist abgeblasen und hart. Die Kernzone im Bericht nennt genau diese Leehänge.</>}>
      {(play) => <>
        <path d="M0,200 L120,140 L190,60 L205,60 L290,130 L360,170 L360,210 L0,210 Z" fill="var(--bg-3)" />
        <path className="fa-fade" style={at(0.9)} d="M205,62 C236,72 262,96 296,127 L290,133 C258,106 232,86 205,71 Z" fill="color-mix(in srgb, #d6203c 22%, var(--card))" stroke={RED} strokeWidth={1.6} />
        <path className="fa-fade" style={at(0.6)} d="M202,59 C214,53 228,56 236,65 L205,65 Z" fill="var(--card)" stroke="var(--line-2)" />
        {[66, 90, 114].map((y, k) => (
          <g key={y} className="fa-fade" style={at(k * 0.15)}>
            <line x1={14 + k * 12} y1={y} x2={96 + k * 12} y2={y - 10} stroke="var(--accent)" strokeWidth={2.2} strokeLinecap="round" />
            <path d={`M${100 + k * 12},${y - 10.5} l-10,-3.5 l2.5,8.5 Z`} fill="var(--accent)" />
          </g>
        ))}
        {play && [0, 1, 2, 3, 4, 5, 6, 7].map((k) => (
          <circle key={k} r={k % 3 ? 2 : 2.8} fill="var(--card)" stroke="var(--ink-3)" strokeWidth={0.8} opacity={0}>
            <animateMotion dur="3.2s" begin={`${(k * 0.4).toFixed(1)}s`} repeatCount="indefinite" path={drift} />
            <animate attributeName="opacity" values="0;1;1;0" keyTimes="0;0.1;0.85;1" dur="3.2s" begin={`${(k * 0.4).toFixed(1)}s`} repeatCount="indefinite" />
          </circle>
        ))}
        <text x={14} y={50} style={{ ...bold, fill: 'var(--accent)' }}>Wind</text>
        <text x={240} y={52} style={muted}>Wechte</text>
        <text x={272} y={90} style={{ ...bold, fill: RED }}>Triebschnee</text>
        <text x={70} y={192} style={bold}>Luv <tspan style={muted}>abgeblasen</tspan></text>
        <text x={262} y={196} style={bold}>Lee</text>
      </>}
    </Figure>
  );
}

/** Aspect and elevation rose (as in the bulletins): outer ring above, inner ring below the elevation limit. */
function AspectRose() {
  const names = ['N', 'NO', 'O', 'SO', 'S', 'SW', 'W', 'NW'];
  const core = new Set([0, 1, 2]);
  const cx = 180, cy = 112, r = 90, ri = 48;
  const pt = (deg: number, rr: number) => `${(cx + rr * Math.sin((deg * Math.PI) / 180)).toFixed(1)},${(cy - rr * Math.cos((deg * Math.PI) / 180)).toFixed(1)}`;
  const sector = (k: number, r0: number, r1: number) => `M${pt(k * 45 - 22.5, r0)} L${pt(k * 45 - 22.5, r1)} A${r1},${r1} 0 0 1 ${pt(k * 45 + 22.5, r1)} L${pt(k * 45 + 22.5, r0)} ${r0 ? `A${r0},${r0} 0 0 0 ${pt(k * 45 - 22.5, r0)}` : ''} Z`;
  return (
    <Figure h={226} label="Expositionsrose: Kernzone Nord bis Ost oberhalb 2000 m"
      legend={[[RED, <><b>Kernzone</b> im Beispiel: Triebschnee, N bis O, oberhalb 2000 m. Bei Stufe 3 hier ab 35° meiden</>], ['var(--bg-3)', 'übrige Hänge: meist eine Stufe günstiger, z. B. S und W wie Stufe 2 (ab 40°)']]}
      caption={<>Die Exposition ist die Himmelsrichtung, in die ein Hang abfällt. Der Bericht nennt für jedes Lawinenproblem <b>Expositionen und Höhen</b> (äußerer Ring: oberhalb der Höhengrenze, innerer: darunter), dort liegt die Kernzone. Laut SLF ist das Risiko dort rund sechsmal höher als in den übrigen Hängen. Altschneeprobleme liegen meist in Schattenhängen, wo die Schneedecke kalt bleibt.</>}>
      {names.map((n, k) => (
        <g key={n}>
          <path d={sector(k, ri, r)} fill={core.has(k) ? RED : 'var(--bg-3)'} stroke="var(--card)" strokeWidth={2} className={core.has(k) ? 'fa-pop' : undefined} style={core.has(k) ? at(0.2 + k * 0.18) : undefined} />
          <path d={sector(k, 0, ri)} fill="var(--bg-2)" stroke="var(--card)" strokeWidth={2} />
          <text x={pt(k * 45, r + 14).split(',')[0]} y={Number(pt(k * 45, r + 14).split(',')[1]) + 4.5} textAnchor="middle" style={bold}>{n}</text>
        </g>
      ))}
      <text x={cx} y={cy + 4} textAnchor="middle" style={muted}>2000 m</text>
    </Figure>
  );
}

/** Wet-snow danger over the day and which aspects get the sun when. */
function DayCurve() {
  const x = (h: number) => 40 + (h - 6) * 25; // 6…18 h → 40…340
  const y = (v: number) => 186 - v * 1.6;
  const pts: [number, number][] = [[6, 12], [8, 10], [10, 16], [11, 26], [12, 42], [13, 60], [14, 74], [15, 80], [16, 74], [17, 58], [18, 44]];
  // smooth curve through the points (Catmull-Rom → cubic Bézier)
  const P = pts.map(([h, v]) => [x(h), y(v)]);
  let d = `M${P[0][0]},${P[0][1]}`;
  for (let i = 0; i < P.length - 1; i++) {
    const p0 = P[Math.max(0, i - 1)], p1 = P[i], p2 = P[i + 1], p3 = P[Math.min(P.length - 1, i + 2)];
    d += ` C${(p1[0] + (p2[0] - p0[0]) / 6).toFixed(1)},${(p1[1] + (p2[1] - p0[1]) / 6).toFixed(1)} ${(p2[0] - (p3[0] - p1[0]) / 6).toFixed(1)},${(p2[1] - (p3[1] - p1[1]) / 6).toFixed(1)} ${p2[0]},${p2[1]}`;
  }
  const band = (h0: number, h1: number, row: number, label: string, o: number) => (
    <g className="fa-fade" style={at(0.2 + row * 0.2 + h0 * 0.02)}>
      <rect x={x(h0)} y={8 + row * 20} width={x(h1) - x(h0)} height={16} fill="var(--sun)" opacity={o} />
      <text x={(x(h0) + x(h1)) / 2} y={20 + row * 20} textAnchor="middle" style={{ ...bold, fontSize: 11.5 }}>{label}</text>
    </g>
  );
  return (
    <Figure h={222} label="Nassschneegefahr im Tagesverlauf"
      legend={[[RED, 'Nassschneegefahr (schematisch, Frühjahr)'], ['color-mix(in srgb, var(--sun) 50%, transparent)', 'Sonne auf Ost-, Süd- und Westhängen']]}
      caption={<>Nach klarer, kalter Nacht ist die Schneedecke morgens hart gefroren und meist günstig. Mit Sonne und Wärme wird sie weich: <b>Nassschneelawinen vor allem am Nachmittag</b>. Die Sonne wandert: zuerst Osthänge, mittags Süd, nachmittags West. Nach bewölkter, warmer Nacht gefriert die Schneedecke nicht, dann ist es schon morgens heikel.</>}>
      {(play) => <>
        {[6, 9, 12, 15, 18].map((h) => <g key={h}><line x1={x(h)} x2={x(h)} y1={52} y2={186} stroke="var(--line)" /><text x={x(h)} y={204} textAnchor="middle" style={muted}>{h} Uhr</text></g>)}
        <line x1={x(6)} x2={x(18)} y1={186} y2={186} stroke="var(--line-2)" />
        {band(7.5, 11.5, 0, 'Ost', 0.45)}{band(13.5, 17.5, 0, 'West', 0.45)}{band(10.5, 14.5, 1, 'Süd', 0.7)}
        <path className="fa-fade" style={at(1.2)} d={`${d} L${x(18)},186 L${x(6)},186 Z`} fill={RED} fillOpacity={0.12} />
        <path className="fa-draw" style={at(0.3, 1.6)} pathLength={1} d={d} fill="none" stroke={RED} strokeWidth={3} strokeLinecap="round" />
        {play && <circle r={5.5} fill={RED} stroke="var(--card)" strokeWidth={2}><animateMotion dur="7s" begin="1.9s" repeatCount="indefinite" path={d} /></circle>}
        <text x={x(6) + 4} y={y(12) - 10} style={muted}>gefroren</text>
        <text x={x(15) + 10} y={y(80) - 4} style={{ ...bold, fill: RED }}>nass</text>
      </>}
    </Figure>
  );
}

/** Runout profile with the α angle (true to scale: 1 unit across = 1 unit down). */
function AlphaDiagram() {
  const ground = 'M10,26 L20,30 L80,80 L140,118 L230,142 L345,161 L360,163';
  const t28 = Math.tan((28 * Math.PI) / 180), t22 = Math.tan((22 * Math.PI) / 180);
  const flow = 'M30,32 L80,72 L140,110 L226,134';
  return (
    <Figure h={212} label="Auslauf mit dem Pauschalgefälle (α-Winkel)"
      legend={[[dashed(RED), 'typisches Schneebrett: bis etwa α 28°'], [dashed(ORANGE), 'große Lawine: bis α 22° und weniger']]}
      caption={<>Wie weit eine Lawine kommt, schätzt das <b>Pauschalgefälle α</b>: der Winkel von der Anrissoberkante zum Ende der Ablagerung. Auch flache Wege unter steilen Hängen können deshalb verschüttet werden, vor allem in Gräben und Mulden (Geländefallen). firno markiert solche Auslaufbereiche schraffiert.</>}>
      {(play) => <>
        <path d={`${ground} L360,212 L0,212 L0,26 Z`} fill="var(--bg-3)" />
        <path d="M20,30 L80,80" stroke={RED} strokeWidth={6} opacity={0.55} strokeLinecap="round" />
        <line x1={20} y1={30} x2={352} y2={30} stroke="var(--line-2)" strokeDasharray="2 3" />
        <line className="fa-fade" style={at(0.3)} x1={20} y1={30} x2={230} y2={30 + 210 * t28} stroke={RED} strokeWidth={1.8} strokeDasharray="6 4" />
        <line className="fa-fade" style={at(0.7)} x1={20} y1={30} x2={345} y2={30 + 325 * t22} stroke={ORANGE} strokeWidth={1.8} strokeDasharray="6 4" />
        <circle className="fa-pop" style={at(0.6)} cx={230} cy={142} r={5} fill={RED} stroke="var(--card)" strokeWidth={1.5} />
        <circle className="fa-pop" style={at(1)} cx={345} cy={161} r={5} fill={ORANGE} stroke="var(--card)" strokeWidth={1.5} />
        <path d="M58,30 A38,38 0 0 1 53.6,47.8" stroke="var(--ink-2)" fill="none" strokeWidth={1.4} />
        <text x={62} y={45} style={{ ...bold, fontSize: 13 }}>α</text>
        {play && (
          <g opacity={0}>
            <circle r={7} fill="var(--card)" stroke="var(--ink-3)" /><circle cx={-8} cy={3} r={5} fill="var(--card)" stroke="var(--ink-3)" /><circle cx={7} cy={4} r={4} fill="var(--card)" stroke="var(--ink-3)" />
            <animateMotion dur="4.5s" repeatCount="indefinite" path={flow} keyPoints="0;1;1" keyTimes="0;0.55;1" calcMode="spline" keySplines="0.5 0 0.8 1;0 0 1 1" />
            <animate attributeName="opacity" values="0;1;1;0" keyTimes="0;0.08;0.75;1" dur="4.5s" repeatCount="indefinite" />
          </g>
        )}
        <text x={20} y={124} style={{ ...bold, fill: RED }}>Anriss</text>
        <text x={20} y={140} style={muted}>30 bis 60°</text>
        <text x={230} y={174} textAnchor="middle" style={{ ...bold, fill: RED }}>28°</text>
        <text x={340} y={192} textAnchor="middle" style={{ ...bold, fill: '#c77800' }}>22°</text>
      </>}
    </Figure>
  );
}

/** Survival chance of completely buried victims over burial time (simplified after Falk et al. 1994, Brugger et al.). */
function SurvivalCurve() {
  const x = (m: number) => 46 + m * 2.55; // 0…120 min → 46…352
  const y = (p: number) => 178 - p * 1.42;
  const pts: [number, number][] = [[0, 100], [10, 96], [15, 92], [18, 88], [25, 60], [35, 33], [60, 29], [90, 26], [105, 18], [120, 11]];
  const d = `M${pts.map(([m, p]) => `${x(m).toFixed(1)},${y(p).toFixed(1)}`).join(' L')}`;
  return (
    <Figure h={214} label="Überlebenschance ganz Verschütteter nach Verschüttungsdauer"
      legend={[['var(--accent)', 'Überlebenschance ganz Verschütteter'], ['color-mix(in srgb, var(--ok) 25%, transparent)', 'erste 15 Minuten: Zeit der Kameradenrettung']]}
      caption={<>Ganz Verschüttete überleben in den ersten rund 15 Minuten meist, danach sinkt die Chance steil (Ersticken). Deshalb zählt die <b>Kameradenrettung</b> mit LVS, Sonde und Schaufel. Die organisierte Rettung kommt fast immer zu spät. Vereinfacht nach Falk, Brugger &amp; Adler-Kastner (Nature, 1994) und späteren Auswertungen.</>}>
      {[0, 15, 35, 60, 90, 120].map((m) => <g key={m}><line x1={x(m)} x2={x(m)} y1={30} y2={178} stroke="var(--line)" /><text x={x(m)} y={196} textAnchor={m === 120 ? 'end' : 'middle'} style={muted}>{m === 120 ? '120 min' : m}</text></g>)}
      {[0, 50, 100].map((p) => <text key={p} x={38} y={y(p) + 4} textAnchor="end" style={muted}>{p} %</text>)}
      <rect className="fa-fade" style={at(0.1)} x={x(0)} y={30} width={x(15) - x(0)} height={148} fill="var(--ok)" fillOpacity={0.16} />
      <text className="fa-fade" style={{ ...bold, fill: 'var(--ok)', fontSize: 11.5, ...at(0.2) }} x={x(0)} y={22}>Kameradenrettung</text>
      <path className="fa-draw" style={at(0.3, 2)} pathLength={1} d={d} fill="none" stroke="var(--accent)" strokeWidth={3} strokeLinejoin="round" strokeLinecap="round" />
      <text className="fa-fade" style={{ ...txt, ...at(0.9) }} x={x(20) + 4} y={y(100) + 4}>über 90 %</text>
      <text className="fa-fade" style={{ ...txt, ...at(1.5) }} x={x(37)} y={y(33) - 10}>rund ein Drittel</text>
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
          <tr><td>35°</td><td>70 %</td><td>Grenze bei Stufe 3, die meisten Unfälle liegen um 35–45°</td></tr>
          <tr><td>40°</td><td>84 %</td><td>Grenze bei Stufe 2</td></tr>
          <tr><td>über 60°</td><td>&gt; 173 %</td><td>Fels: hält kaum Schnee, er rutscht laufend in kleinen Portionen ab</td></tr>
        </tbody>
      </table>
    </div>
  );
}

const SOURCES: [string, string, string][] = [
  ['EAWS: Europäische Gefahrenstufenskala', 'https://www.avalanches.org/standards/avalanche-danger-scale/', 'Definition der Stufen 1–5, gemeinsam für alle europäischen Warndienste'],
  ['EAWS: Lawinenprobleme', 'https://www.avalanches.org/standards/avalanche-problems/', 'Neuschnee, Triebschnee, Altschnee, Nassschnee, Gleitschnee'],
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

/** Chapter sections: title, search keywords, content, references shown under the section (helpRefs.tsx). */
export const AVALANCHE_SECTIONS: [string, string, ReactNode, RefKey[]?][] = [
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
    <p>Die Skala ist nicht linear: Nach Munter verdoppelt sich das Gefahrenpotenzial etwa von Stufe zu Stufe. Die meisten tödlichen Unfälle passieren bei <b>Stufe 3</b> (rund die Hälfte) und <b>Stufe 2</b> (rund ein Drittel), nicht bei 4 oder 5, weil dann kaum jemand unterwegs ist. „Erheblich“ klingt harmlos, ist es aber nicht.</p>
  </>, ['eawsScale', 'slfLevels', 'munter']],
  ['Reduktionsmethode: welche Hänge meiden?', 'reduktionsmethode munter grenzneigung stop or go meiden', <>
    <ReductionChart />
    <p>Maßgeblich ist die <b>steilste Stelle des Hangs</b> (etwa 20 × 20 m), nicht die Spur. Bei Stufe 2 zählt die steilste Hangpartie, bei Stufe 3 der ganze Hang, bei Stufe 4 auch das Gelände darüber und der Auslauf. firno misst deshalb den steilsten Punkt im Umkreis von 20 m um jeden Routenpunkt und prüft ab Stufe 3 zusätzlich die Auslaufbereiche.</p>
    <SlopeTable />
  </>, ['munter', 'oeav', 'whiteRisk']],
  ['Exposition, Höhe und Kernzonen', 'exposition kernzone himmelsrichtung höhe schattenhang', <>
    <AspectRose />
    <p>Lawinenprobleme betreffen selten alle Hänge gleich: Triebschnee liegt im Lee, Altschnee oft in kalten Schattenhängen, Nassschnee zuerst in sonnigen, tiefen Lagen. Die Stufe im Bericht gilt dort, wo Exposition <b>und</b> Höhe zu einem genannten Lawinenproblem passen (Kernzone). Für Hänge außerhalb rechnen der Lawinen-Check und der Routen-Check (wie die Grafische Reduktionsmethode des SLF) mit einer Stufe weniger. Nennt der Bericht für eine Höhenlage gar kein Problem, gilt seine Stufe dort unverändert. Nicht vergessen: Auch außerhalb der Kernzone ist man nicht sicher, nur weniger gefährdet.</p>
  </>, ['slfBulletin', 'eawsProblems']],
  ['Wie entsteht ein Schneebrett?', 'schneebrett schwachschicht entstehung auslöser bruch', <>
    <SlabDiagram />
    <p>Schneebretter verursachen die allermeisten Lawinentoten. In rund <b>9 von 10 Unfällen</b> lösen die Verschütteten oder ihre Begleiter die Lawine selbst aus, nicht der Zufall. Je mehr Gewicht auf einmal (Gruppe ohne Abstände, Sturz, Sprung), desto eher bricht die Schwachschicht. Bei Altschneeproblemen kann der Bruch auch aus flachem Gelände in einen Steilhang laufen (<b>Fernauslösung</b>).</p>
  </>, ['slfTypes', 'slfKnowledge', 'whiteRisk']],
  ['Neuschnee auf Altschnee', 'neuschnee altschnee bindung oberflächenreif kritische neuschneemenge setzen', <>
    <p>Wie gut sich Neuschnee mit der alten Oberfläche verbindet, hängt von ihr ab: <b>Oberflächenreif</b>, harte Krusten, eingeschneiter Graupel und <b>kantige, aufbauend umgewandelte Kristalle</b> (nach langen, kalten Schönwetterphasen mit wenig Schnee) sind schlechte Unterlagen und bleiben oft wochenlang Schwachschichten. Warmer Schneefall auf feuchte Oberfläche bindet besser.</p>
    <p>Neuschnee setzt und festigt sich meist in <b>2–3 Tagen</b>, bei Kälte langsamer, um 0 °C schneller. Als Faustregel gilt die <b>kritische Neuschneemenge</b> (Summe über bis zu 3 Tage): 10–20 cm bei ungünstigen Bedingungen (Wind, Kälte unter −8 °C, schlechte Altschneeoberfläche), 20–30 cm bei mittleren, 30–50 cm bei günstigen. Wird sie erreicht, herrscht mindestens Stufe 3. Am <b>ersten schönen Tag nach Neuschnee</b> passieren besonders viele Unfälle. firno weist darauf hin.</p>
  </>, ['munter', 'slfKnowledge']],
  ['Wind und Triebschnee', 'wind triebschnee lee luv wechte verfrachtung', <>
    <WindDiagram />
    <p>Triebschnee entsteht auch ohne Schneefall, wenn Wind Altschnee verfrachtet. Frische Pakete sind hell, kissenförmig, oft mit Rippeln, und brechen bei Belastung (Risse!). Sie sind besonders in den ersten 2–3 Tagen störanfällig. firno schätzt aus dem Wind der 72 Stunden vor dem Start, welche Expositionen im Lee liegen, und prüft, ob die Route dort Hänge über 30° quert.</p>
  </>, ['eawsProblems', 'slfKnowledge']],
  ['Sonne, Wärme, Regen und Tageszeit', 'sonne wärme erwärmung regen tageszeit nassschnee firn licht nachmittag', <>
    <DayCurve />
    <p><b>Erwärmung</b> ist kurzfristig ungünstig: Die erste starke Sonneneinstrahlung oder ein rascher Temperaturanstieg nach Schneefall (Föhn, Warmfront) lässt Lockerschnee abrutschen und kann Schneebretter auslösen, vor allem an Sonnenhängen um die Mittagszeit. Langfristig festigen Schmelzen am Tag und Gefrieren in klarer Nacht die Schneedecke (Firn). <b>Regen auf Schnee</b> schwächt sie sofort: Nass- und Gleitschneelawinen, auch spontan.</p>
    <p>Schattenhänge (Nord) bleiben lange kalt; Schwachschichten halten sich dort am längsten, deshalb liegen Altschneeprobleme oft dort. <b>Diffuses Licht</b> und schlechte Sicht machen Geländeformen und Triebschnee unsichtbar: Dann defensiver entscheiden. Viele Berichte unterscheiden Vor- und Nachmittag; firno bewertet jeden Hang mit der Stufe zur geplanten Durchgangszeit und berechnet Firn- und Nassschneezeiten aus Sonnenstand, Schatten umliegender Grate, Bewölkung und Temperatur.</p>
  </>, ['eawsProblems', 'slfKnowledge', 'mitterer']],
  ['Wald, Untergrund und Fels', 'wald untergrund fels gras gleitschnee latschen 60 grad zu steil', <>
    <p><b>Dichter Wald</b> verhindert Schneebretter meist: Stämme stützen die Schneedecke, Äste fangen Schnee ab und stören ihren gleichmäßigen Aufbau. <b>Lichter Wald</b>, Lärchenwald (im Winter ohne Nadeln), Schneisen, Lichtungen und Waldränder schützen dagegen kaum. Große Lawinen von oben laufen auch durch Wald. firno erkennt dichten Wald an einer Baumhöhenkarte aus Satellitenbildern (Meta &amp; WRI, 10 m): mehr als die Hälfte der Fläche mit Bäumen über 5 m, auf etwa 25 m gemittelt. Das ist die Schwelle der Schweizer Schutzwald-Wegleitung (NaiS). Lichter Wald, Lücken, Schneisen und Latschen zählen wie offenes Gelände. Zu steile Hänge in dichtem Wald zeigt firno blasser und meldet sie getrennt. „Unkritisch“ macht der Wald sie nie. Anrissgebiete im Wald zählen im Auslaufmodell nur für große Lawinen; kleinere Lawinen bremst dichter Wald im Auslauf (wie ein um etwa 5° steilerer Pauschalwinkel), große laufen ungebremst durch.</p>
    <p><b>Untergrund:</b> Auf glattem Grund (langes Gras, Felsplatten) kann die ganze Schneedecke abgleiten (Gleitschnee, „Fischmäuler“). Grobe Blöcke, Latschen und Sträucher verankern eine dünne Schneedecke, aber um sie herum wandelt sich der Schnee oft kantig um: schwache Stellen, an denen Brüche starten. Nennt der Bericht ein Gleitschneeproblem, meldet der Tourencheck Stellen ab 28°, die laut OpenStreetMap auf Wiese oder Fels liegen (ohne Bäume und Latschen laut Baumhöhenkarte) und in dessen Expositionen und Höhen.</p>
    <p><b>Fels über etwa 60°</b> hält kaum Schnee, er rutscht laufend in kleinen Portionen ab. Solche Wände sind keine Schneebrett-Anrissgebiete, aber darunter sammelt sich Schnee in Rinnen und Kegeln, und es drohen Rutsche, Eis- und Steinschlag. firno zeichnet sie im Lawinen-Check grau und nimmt sie aus der Hangneigung der Route heraus.</p>
  </>, ['nais', 'canopy', 'osm']],
  ['Die fünf Lawinenprobleme', 'lawinenprobleme neuschnee triebschnee altschnee nassschnee gleitschnee', <>
    <ul>
      <li><b>Neuschnee:</b> während und 1–3 Tage nach Schneefall, alle Expositionen möglich. Leicht auslösbar, Lage gut erkennbar.</li>
      <li><b>Triebschnee:</b> im Lee, hinter Graten, in Rinnen. Frisch sehr störanfällig, nach 2–3 Tagen meist stabiler.</li>
      <li><b>Altschnee:</b> Schwachschicht tief in der Schneedecke. Kaum erkennbar, Fernauslösungen, große Lawinen, hält wochenlang. Typisch bei dünner Schneedecke und in Schattenhängen. Defensiv bleiben.</li>
      <li><b>Nassschnee:</b> mit Wärme, Sonne oder Regen, meist im Tagesverlauf. Früh starten, früh zurück.</li>
      <li><b>Gleitschnee:</b> auf glattem Grund, zu jeder Tageszeit, kaum durch Personen auslösbar. Nicht unter Gleitrissen aufhalten.</li>
    </ul>
    <p>Der Routen-Check listet die Probleme des Berichts und zeigt, wo die Route ihre Expositionen und Höhen über 30° quert.</p>
  </>, ['eawsProblems']],
  ['Auslauf: auch flaches Gelände kann gefährlich sein', 'auslauf alpha winkel pauschalgefälle geländefalle graben', <>
    <AlphaDiagram />
    <p>firno berechnet den Auslauf ab wirksamer Stufe 3 von jedem kritischen Hang (30–60°) talwärts entlang des Geländes: rot schraffiert bis α 28°, orange bis 22°. Rücken und Gegenhänge bremsen die Bahn. Nicht modelliert sind die Bremswirkung des Waldes, die Schneemenge und die tatsächliche Lawinengröße.</p>
    <p>Die Ebene <b>Lawinengelände</b> zeigt dasselbe unabhängig vom Bericht: jeden offenen 30–60°-Hang als mögliches Anrissgebiet und, wohin Lawinen von dort laufen können (blau). So siehst du auch bei Stufe 1 oder ohne Bericht, wo du dich im Lawinengelände bewegst. Ob es heute gefährlich ist, zeigt der Lawinen-Check darüber.</p>
  </>, ['flowPy', 'avaFrame']],
  ['Verbauungen und bekannte Lawinenstriche', 'verbauung lawinenverbauung stützverbau schneenetz lawinengalerie damm sprenganlage gazex lawinenstrich lawinenkataster gefahrenzonen roter gelber bereich', <>
    <p><b>Stützverbauungen</b> (Schneebrücken und -rechen aus Stahl oder Holz, Schneenetze) stehen fast immer genau dort, wo Lawinen <b>anreißen</b>. Sie wurden gebaut, weil dort schon Lawinen abgegangen sind. Sie halten die Schneedecke im verbauten Feld, aber <b>nicht</b> darüber, daneben oder bei großen Schneemengen. Im Verbau selbst drohen Absturz über die Werke, Aufspießen und Verschütten zwischen den Reihen.</p>
    <ul>
      <li><b>Dämme, Keile, Galerien</b> stehen im Sturz- oder Auslaufbereich: Wo sie sind, kommen Lawinen an.</li>
      <li><b>Sprenganlagen</b> (z. B. Gazex) lösen Lawinen künstlich aus, auch ohne Ankündigung für Tourengeher. Bereiche darunter meiden.</li>
      <li><b>Verwehungsverbau</b> (Schneezäune auf Graten) zeigt, dass dort viel Triebschnee abgelagert wird.</li>
      <li><b>Lawinenstriche und Gefahrenzonen</b> aus den amtlichen Katastern (Wildbach- und Lawinenverbauung Österreich, LfU Bayern, Provinz Bozen) zeigen Bahnen, in denen Lawinen dokumentiert sind. Rote Zone: Lawinen mit großer Wucht; gelbe Zone: Lawinen geringerer Wirkung.</li>
    </ul>
    <p>firno zeigt diese Daten als Kartenebenen (Winter → „Verbauungen“, „Lawinenstriche (amtlich)“) und prüft Routen dagegen. Sie <b>machen einen Hang nie sicherer</b>: firno senkt keine Bewertung wegen einer Verbauung, sondern warnt nur zusätzlich. Die Daten sind <b>unvollständig</b>: Kataster erfassen vor allem Lawinen, die Siedlungen, Straßen oder Bahnen bedrohen, OpenStreetMap ist lückenhaft, und die Schweizer Daten (swissTLM3D) trennen nicht zwischen Lawinen- und Steinschlagschutz. Fehlt auf der Karte etwas, heißt das nicht, dass es dort keine Lawinen gibt.</p>
  </>, ['wlv', 'lfu', 'bozen', 'osm']],
  ['Alarmzeichen vor Ort', 'alarmzeichen wumm risse frische lawinen gefahrenzeichen', <>
    <p>Jedes dieser Zeichen bedeutet: Die Schneedecke ist gerade instabil. Steilhänge meiden, umkehren ist keine Schande.</p>
    <ul>
      <li><b>Frische Lawinen</b> in ähnlichen Hängen</li>
      <li><b>„Wumm“-Geräusche</b> (Setzungsgeräusche) und <b>Risse</b>, die von den Ski weglaufen</li>
      <li><b>Frischer Triebschnee</b>: Wechtenbildung, Schneefahnen an Graten, Rippel</li>
      <li><b>Kritische Neuschneemenge</b> erreicht</li>
      <li><b>Starke Erwärmung</b> oder Regen auf Schnee; tiefes Einsinken im Nassschnee</li>
    </ul>
  </>, ['slfKnowledge', 'whiteRisk']],
  ['Verhalten, Ausrüstung und Notfall', 'lvs sonde schaufel notfall verschüttet abstände rettung überleben', <>
    <SurvivalCurve />
    <ul>
      <li>Immer <b>LVS-Gerät, Sonde und Schaufel</b>, und regelmäßig üben. Ein Airbag erhöht die Chance, an der Oberfläche zu bleiben.</li>
      <li><b>Abstände</b> im Aufstieg (ca. 10 m) in steilen Hängen, Abfahrt <b>einzeln</b>; an sicheren Punkten sammeln, nicht im Auslauf.</li>
      <li>Steilhänge möglichst nicht queren, sondern am Rand oder über Rücken gehen; Rinnen, Mulden und Geländefallen meiden.</li>
      <li>Im Notfall: Lawine beobachten, Verschwindepunkt merken, sofort suchen (LVS), Notruf <a href="tel:112">112</a> (Österreich <a href="tel:140">140</a>, Schweiz <a href="tel:1414">1414</a>).</li>
    </ul>
  </>, ['falk', 'whiteRisk']],
  ['Was rechnet firno und was nicht?', 'firno modell grenzen berücksichtigt genauigkeit', <>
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
          <tr><td>Wald</td><td>Baumhöhenkarte (Meta &amp; WRI, 10 m; außerhalb OpenStreetMap): nur dichter Wald zählt; zu steil dort blasser und getrennt gemeldet, Anriss nur große Lawinen, Auslauf kleiner Lawinen gebremst</td></tr>
          <tr><td>Fels über 60°</td><td>grau, keine Schneebrett-Anrissgebiete</td></tr>
          <tr><td>Neuschnee, Wind, Regen</td><td>Wettermodell der 72 h vor dem Start: kritische Neuschneemenge, Triebschnee im Lee, Regen auf Schnee, erster schöner Tag</td></tr>
          <tr><td>Sonne, Wärme</td><td>Energiebilanz je Hang mit Horizont: Firn- und Nassschneezeiten, späteste Startzeit</td></tr>
          <tr><td>Verbauungen, Lawinenstriche</td><td>OpenStreetMap und amtliche Kataster (AT, Bayern, Südtirol, Schweiz): nur zusätzliche Warnungen, nie Entwarnung</td></tr>
          <tr><td><b>Nicht</b> erfasst</td><td>Aufbau der Schneedecke vor Ort, kleinräumige Triebschneepakete, Geländeformen unter ca. 20 m, Waldart und -dichte, Gruppe und menschliche Faktoren</td></tr>
        </tbody>
      </table>
    </div>
    <p>firno ist eine <b>Planungshilfe</b>. Es ersetzt weder den amtlichen Lawinenbericht noch Ausbildung und die Beurteilung vor Ort.</p>
  </>, ['sources']],
  ['Quellen und Weiterlesen', 'quellen literatur links slf eaws dav', <>
    <ul className="aval-src">
      {SOURCES.map(([t, u, d]) => <li key={u}><a href={u} target="_blank" rel="noopener noreferrer">{t}</a>: <span className="muted">{d}</span></li>)}
      <li>Werner Munter: <i>3×3 Lawinen. Risikomanagement im Wintersport</i>: Reduktionsmethode, kritische Neuschneemenge</li>
    </ul>
  </>],
];
