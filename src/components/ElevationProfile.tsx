import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { TrackPoint } from '../lib/geo';
import { km, meters, clock } from '../lib/format';
import { slopeStops, slopeColor } from '../lib/slope';

export interface ProfileTick { d: number; label: string }
export interface ProfileMarker { d: number; color: string; label: string }

interface Props {
  points: TrackPoint[];
  cum: number[];
  ele: (number | null)[];
  hoverD: number | null;
  onHover: (d: number | null) => void;
  onPick?: (d: number) => void;
  ticks?: ProfileTick[];
  markers?: ProfileMarker[];
  slopes?: { d: number; slope: number }[];
  timeAt?: (d: number) => number | null; // ms
  color?: string;
  /** Colour line and area by gradient – like the tour on the map. */
  graded?: boolean;
  /** Freezing level (m a.s.l.) at the expected time of passing distance d; null = unknown */
  freezing?: (d: number) => number | null;
  /** Route sections to shade (way summary focus) */
  highlight?: { from: number; to: number; color: string }[] | null;
  /** Short way description at distance d for the hover tip (e.g. "Forstweg · Schotter") */
  wayAt?: (d: number) => string | null;
}

const SLOPE_COLORS: [number, string][] = [[45, '#b0168d'], [40, '#e8251f'], [35, '#f28c00'], [30, '#f0d600']];

export function ElevationProfile({ points, cum, ele, hoverD, onHover, onPick, ticks = [], markers = [], slopes, timeAt, color = 'var(--accent)', graded = false, freezing, highlight, wayAt }: Props) {
  const ref = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 600, h: 140 });
  // Pointer moves come faster than frames: pass on at most one position per frame (each one updates map and panels)
  const pending = useRef<{ d: number | null; raf: number } | null>(null);
  const hoverSoon = (d: number | null) => {
    if (pending.current) { pending.current.d = d; return; }
    pending.current = { d, raf: requestAnimationFrame(() => { const p = pending.current; pending.current = null; if (p) onHover(p.d); }) };
  };
  useEffect(() => () => { if (pending.current) cancelAnimationFrame(pending.current.raf); }, []);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const total = cum[cum.length - 1] ?? 0;
  const fzPts = freezing && total > 0 ? Array.from({ length: 81 }, (_, i) => { const d = (total * i) / 80; return { d, v: freezing(d) }; }).filter((q): q is { d: number; v: number } => q.v != null) : [];
  const fzLo = fzPts.length ? Math.min(...fzPts.map((q) => q.v)) : NaN, fzHi = fzPts.length ? Math.max(...fzPts.map((q) => q.v)) : NaN;
  const { minE, maxE, pathLine, pathArea, sx, sy, yTicks, xTicks, padL, padB, padT } = useMemo(() => {
    const W = size.w, H = size.h;
    const padL = 44, padR = 10, padT = ticks.length ? 18 : 8, padB = slopes ? 30 : 22;
    const vals = ele.filter((e): e is number => e != null);
    let minE = vals.length ? Math.min(...vals) : 0, maxE = vals.length ? Math.max(...vals) : 100;
    // Stretch the axis to show the freezing level if it is reasonably close to the route
    if (Number.isFinite(fzLo)) { if (fzHi <= maxE + 800 && fzHi > maxE) maxE = fzHi; if (fzLo >= minE - 400 && fzLo < minE) minE = fzLo; }
    const span = Math.max(80, maxE - minE);
    minE = Math.floor((minE - span * 0.08) / 10) * 10; maxE = Math.ceil((maxE + span * 0.12) / 10) * 10;
    const sx = (d: number) => padL + (total ? (d / total) * (W - padL - padR) : 0);
    const sy = (e: number) => padT + (1 - (e - minE) / (maxE - minE || 1)) * (H - padT - padB);
    // Reduce to ~2 points per pixel for performance
    const step = Math.max(1, Math.floor(points.length / ((W - padL) * 2)));
    let line = '';
    let first = true;
    for (let i = 0; i < points.length; i += step) {
      const e = ele[i];
      if (e == null) continue;
      line += `${first ? 'M' : 'L'}${sx(cum[i]).toFixed(1)},${sy(e).toFixed(1)}`;
      first = false;
    }
    const lastE = ele[ele.length - 1];
    if (lastE != null) line += `L${sx(total).toFixed(1)},${sy(lastE).toFixed(1)}`;
    const base = H - padB;
    const area = line ? `${line}L${sx(total).toFixed(1)},${base}L${padL},${base}Z` : '';
    const niceStep = (range: number, n: number) => { const raw = range / n; const p = 10 ** Math.floor(Math.log10(raw)); return [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw) ?? raw; };
    const ys = niceStep(maxE - minE, H < 120 ? 2 : 3);
    const yTicks: number[] = [];
    for (let v = Math.ceil(minE / ys) * ys; v <= maxE; v += ys) yTicks.push(v);
    const xs = niceStep(total, Math.max(2, Math.floor((W - padL) / 90)));
    const xTicks: number[] = [];
    for (let v = 0; v <= total; v += xs) xTicks.push(v);
    return { minE, maxE, pathLine: line, pathArea: area, sx, sy, yTicks, xTicks, padL, padB, padT };
  }, [points, cum, ele, size, total, ticks.length, slopes, fzLo, fzHi]);

  const hoverIdx = useMemo(() => {
    if (hoverD == null) return -1;
    let lo = 0, hi = cum.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] < hoverD) lo = m; else hi = m; }
    return hi;
  }, [hoverD, cum]);

  const evToD = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    const x = clientX - r.left;
    const f = (x - padL) / (r.width - padL - 10);
    return Math.max(0, Math.min(total, f * total));
  };

  const gid = `pg${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const gradeStops = useMemo(() => {
    if (!graded) return null;
    const st = slopeStops(points, cum, 120);
    return st ? st.map(([t, g]) => [t, slopeColor(g)] as const) : null;
  }, [graded, points, cum]);
  if (!points.length || total <= 0) return <svg ref={ref} />;
  const H = size.h;
  const hx = hoverD != null ? sx(hoverD) : null;
  const he = hoverIdx >= 0 ? ele[hoverIdx] : null;
  const ht = hoverD != null && timeAt ? timeAt(hoverD) : null;
  const hs = hoverD != null && slopes?.length ? slopes[Math.min(slopes.length - 1, Math.round(hoverD / (slopes[1]?.d || 25)))]?.slope : null;
  const hf = hoverD != null && freezing ? freezing(hoverD) : null;
  // Freezing level along the route, drawn as a dashed line clipped to the plot area
  const fzPath = fzPts.map((q, i) => `${i ? 'L' : 'M'}${sx(q.d).toFixed(1)},${sy(q.v).toFixed(1)}`).join('');
  const fzAbove = fzPts.length > 0 && fzPts.every((q) => q.v > maxE), fzBelow = fzPts.length > 0 && fzPts.every((q) => q.v < minE);
  const fzLast = [...fzPts].reverse().find((q) => q.v >= minE && q.v <= maxE);
  const hw = hoverD != null && wayAt ? wayAt(hoverD) : null;
  const tipW = hw ? Math.min(230, Math.max(150, 16 + hw.length * 6.2)) : 150;
  const tipLines = [ht != null, hs != null, hf != null, hw != null].filter(Boolean).length;
  const tipX = hx != null ? (hx + tipW + 12 > size.w ? hx - tipW - 8 : hx + 8) : 0;

  return (
    <svg
      ref={ref}
      role="img"
      aria-label={`Höhenprofil: ${km(total)}, ${meters(minE)} bis ${meters(maxE)}`}
      onPointerMove={(e) => hoverSoon(evToD(e.clientX))}
      onPointerDown={(e) => { (e.target as Element).setPointerCapture?.(e.pointerId); onHover(evToD(e.clientX)); }}
      onPointerLeave={(e) => { if (e.pointerType === 'mouse') hoverSoon(null); }}
      onClick={(e) => onPick?.(evToD(e.clientX))}
    >
      <defs>
        <linearGradient id={gid} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity="0.35" />
          <stop offset="1" stopColor={color} stopOpacity="0.04" />
        </linearGradient>
        <clipPath id={`${gid}-c`}><rect x={padL} y={padT} width={Math.max(0, size.w - 10 - padL)} height={Math.max(0, H - padB - padT)} /></clipPath>
        {gradeStops && (
          <>
            <linearGradient id={`${gid}-g`} gradientUnits="userSpaceOnUse" x1={padL} x2={size.w - 10} y1="0" y2="0">
              {gradeStops.map(([t, c]) => <stop key={t} offset={t} stopColor={c} />)}
            </linearGradient>
            <linearGradient id={`${gid}-f`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor="#fff" stopOpacity="0.45" />
              <stop offset="1" stopColor="#fff" stopOpacity="0.06" />
            </linearGradient>
            <mask id={`${gid}-m`}><path d={pathArea} fill={`url(#${gid}-f)`} /></mask>
          </>
        )}
      </defs>
      {yTicks.map((v) => (
        <g key={v}>
          <line x1={padL} x2={size.w - 10} y1={sy(v)} y2={sy(v)} stroke="var(--line)" strokeWidth="1" />
          <text x={padL - 6} y={sy(v) + 4} textAnchor="end">{v.toLocaleString('de-DE')}</text>
        </g>
      ))}
      {xTicks.map((v, i) => (
        <text key={v} x={sx(v)} y={H - (slopes ? 2 : 4)} textAnchor={i === 0 ? 'start' : 'middle'}>{(v / 1000).toLocaleString('de-DE', { maximumFractionDigits: 1 })}{i === xTicks.length - 1 ? ' km' : ''}</text>
      ))}
      {highlight && highlight.length > 0 && (
        <g aria-hidden="true" pointerEvents="none">
          {highlight.map((h, i) => {
            const x0 = sx(h.from), x1 = sx(h.to);
            return <g key={i}><rect x={x0} y={padT} width={Math.max(1.5, x1 - x0)} height={Math.max(0, H - padB - padT)} fill={h.color} opacity="0.16" /><rect x={x0} y={H - padB - 4} width={Math.max(1.5, x1 - x0)} height={4} fill={h.color} /></g>;
          })}
        </g>
      )}
      {gradeStops ? (
        <>
          <rect x={padL} y={padT} width={Math.max(0, size.w - 10 - padL)} height={Math.max(0, H - padB - padT)} fill={`url(#${gid}-g)`} mask={`url(#${gid}-m)`} />
          <path d={pathLine} fill="none" stroke={`url(#${gid}-g)`} strokeWidth="2.5" strokeLinejoin="round" />
        </>
      ) : (
        <>
          <path d={pathArea} fill={`url(#${gid})`} />
          <path d={pathLine} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" />
        </>
      )}
      {fzPts.length > 1 && !fzAbove && !fzBelow && (
        <g aria-label="Nullgradgrenze zur erwarteten Uhrzeit" pointerEvents="none">
          <path d={fzPath} fill="none" stroke="#1c7ed6" strokeWidth="1.5" strokeDasharray="5 4" clipPath={`url(#${gid}-c)`} />
          {fzLast && <text x={Math.min(sx(fzLast.d), size.w - 14)} y={sy(fzLast.v) - 4} textAnchor="end" style={{ fill: '#1c7ed6', fontWeight: 700 }}>0 °C</text>}
        </g>
      )}
      {(fzAbove || fzBelow) && (
        <text x={padL + 8} y={H - padB - 8} style={{ fill: '#1c7ed6', fontWeight: 600, paintOrder: 'stroke', stroke: 'var(--card)', strokeWidth: 3 }}>
          {fzAbove ? `0 °C-Grenze über der Route (≈ ${meters(fzLo)})` : `0 °C-Grenze unter der Route (≈ ${meters(fzHi)}), Frost`}
        </text>
      )}
      {slopes && slopes.length > 1 && (
        <g aria-label="Hangneigung entlang der Route">
          {slopes.map((s, i) => {
            const c = SLOPE_COLORS.find(([deg]) => s.slope >= deg)?.[1];
            if (!c) return null;
            const x0 = sx(s.d), x1 = sx(slopes[i + 1]?.d ?? total);
            return <rect key={i} x={x0} y={H - padB + 4} width={Math.max(1, x1 - x0)} height={6} fill={c} />;
          })}
          <rect x={padL} y={H - padB + 4} width={size.w - padL - 10} height={6} fill="none" stroke="var(--line-2)" strokeWidth="0.5" />
        </g>
      )}
      {ticks.map((t, i) => (
        <g key={i}>
          <line x1={sx(t.d)} x2={sx(t.d)} y1={padT - 2} y2={H - padB} stroke="var(--plan)" strokeWidth="1" strokeDasharray="3 3" opacity="0.7" />
          <text x={sx(t.d)} y={11} textAnchor="middle" style={{ fill: 'var(--plan)', fontWeight: 700 }}>{t.label}</text>
        </g>
      ))}
      {markers.map((m, i) => {
        let idx = cum.findIndex((c) => c >= m.d); if (idx < 0) idx = cum.length - 1;
        const e = ele[idx];
        return e != null ? <circle key={i} cx={sx(m.d)} cy={sy(e)} r="5" fill={m.color} stroke="#fff" strokeWidth="2"><title>{m.label}</title></circle> : null;
      })}
      {hx != null && (
        <g pointerEvents="none">
          <line x1={hx} x2={hx} y1={padT} y2={H - padB} stroke="var(--ink)" strokeWidth="1" />
          {he != null && <circle cx={hx} cy={sy(he)} r="5" fill={color} stroke="#fff" strokeWidth="2" />}
          <g transform={`translate(${tipX},${padT + 2})`}>
            <rect width={tipW} height={22 + Math.max(1, tipLines) * 14} rx="6" fill="var(--card)" stroke="var(--line-2)" />
            <text x="8" y="15" style={{ fill: 'var(--ink)', fontWeight: 700 }}>{he != null ? meters(he) : '–'} · {km(hoverD)}</text>
            {ht != null && <text x="8" y="30" style={{ fill: 'var(--plan)', fontWeight: 600 }}>ca. {clock(ht)} Uhr</text>}
            {hs != null && <text x="8" y={ht != null ? 44 : 30}>Hang {Math.round(hs)}°</text>}
            {hf != null && <text x="8" y={30 + ([ht, hs].filter((v) => v != null).length) * 14} style={{ fill: '#1c7ed6' }}>0 °C-Grenze {meters(hf)}</text>}
            {hw != null && <text x="8" y={30 + ([ht, hs, hf].filter((v) => v != null).length) * 14}>{hw}</text>}
            {tipLines === 0 && <text x="8" y="30">Höhe · Strecke</text>}
          </g>
        </g>
      )}
    </svg>
  );
}
