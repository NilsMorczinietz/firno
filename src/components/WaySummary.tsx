import { useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useApp } from '../store/app';
import { CATS, summarize, catOf, subLabel, wayOf, Way, type WayCat, type WayDim, type WaySpan } from '../lib/ways';
import type { TrackPoint } from '../lib/geo';
import { km } from '../lib/format';
import { setRouteWays } from '../map/controller';
import { InfoTip, Seg, Spinner } from './ui';

const DIMS: { id: WayDim; label: string }[] = [
  { id: 'winter', label: 'Winter' },
  { id: 'way', label: 'Wegtyp' },
  { id: 'surface', label: 'Untergrund' },
];
const DIM_KEY = 'firno.wayDim';
const COLOR_KEY = 'firno.wayColor';

const pct = (x: number) => (x >= 0.995 ? '100 %' : x < 0.01 ? '< 1 %' : `${Math.round(x * 100)} %`);
const range = (a: number, b: number) => `${(a / 1000).toLocaleString('de-DE', { maximumFractionDigits: 1, minimumFractionDigits: 1 })}–${(b / 1000).toLocaleString('de-DE', { maximumFractionDigits: 1, minimumFractionDigits: 1 })} km`;
const swatch = (c: WayCat, dark: boolean) => {
  const col = dark ? c.dark : c.color;
  // "no path" wears a texture as well, so it never relies on colour alone
  return c.texture ? { background: `repeating-linear-gradient(135deg, ${col} 0 3px, transparent 3px 5px)`, boxShadow: `inset 0 0 0 1px ${col}` } : { background: col };
};

/** First index with cum ≥ d (binary search). */
function idxAt(cum: number[], d: number): number {
  let lo = 0, hi = cum.length - 1;
  while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < d - 1e-6) lo = m + 1; else hi = m; }
  return lo;
}
const pathOf = (pts: TrackPoint[], cum: number[], sp: WaySpan) => pts.slice(idxAt(cum, sp.from), idxAt(cum, sp.to) + 1);

// Tracks without way codes (recordings, GPX imports) are matched to the base map's ways on demand
// (services/wayMatch.ts, loaded lazily with its tile decoder); the results serve the profile tooltip too.
// Keyed by the geometry, not the array: the profile and the panels may hold different arrays of the same track.
const fp = (p: TrackPoint[]) => { const a = p[0], b = p[p.length >> 1], c = p[p.length - 1]; return `${p.length}|${a?.lat},${a?.lon}|${b?.lat},${b?.lon}|${c?.lat},${c?.lon}`; };
const store = new Map<string, TrackPoint[]>();
const matched = {
  get: (p: TrackPoint[]) => store.get(fp(p)),
  has: (p: TrackPoint[]) => store.has(fp(p)),
  set: (p: TrackPoint[], r: TrackPoint[]) => { store.set(fp(p), r); if (store.size > 30) store.delete(store.keys().next().value!); },
};
type Match = { pts: TrackPoint[] | null; state: 'own' | 'loading' | 'matched' | 'none' };
function useWayPoints(points: TrackPoint[]): Match {
  const own = useMemo(() => points.some((p) => p.w != null), [points]);
  const [res, setRes] = useState<{ for: TrackPoint[]; pts: TrackPoint[] | null } | null>(null);
  useEffect(() => {
    if (own || matched.has(points)) return;
    let alive = true;
    import('../services/wayMatch').then((m) => m.matchedWays(points)).catch(() => null).then((r) => {
      if (r) matched.set(points, r); // failures are not kept: the next mount tries again
      if (alive) setRes({ for: points, pts: r });
    });
    return () => { alive = false; };
  }, [points, own]);
  if (own) return { pts: points, state: 'own' };
  const hit = matched.get(points) ?? (res?.for === points ? res.pts : undefined);
  if (hit === undefined) return { pts: null, state: 'loading' };
  return hit ? { pts: hit, state: 'matched' } : { pts: null, state: 'none' };
}

/** Short description of the section at distance d, for the profile tooltip ("Forstweg · Schotter"). */
export function wayLabelAt(points: TrackPoint[], cum: number[], d: number): string | null {
  const pts = matched.get(points) ?? points;
  if (!pts.some((p) => p.w != null)) return null;
  const i = Math.max(1, Math.min(pts.length - 1, idxAt(cum, d)));
  const c = pts[i].w;
  if (c == null) return null;
  if (wayOf(c) === Way.Off) return 'Ohne Weg';
  const way = subLabel('way', c) || CATS.way.find((x) => x.id === catOf('way', c))?.label;
  const surfCat = catOf('surface', c);
  const surf = surfCat === 'unknown' ? '' : subLabel('surface', c) === 'Pflaster' ? 'Pflaster' : CATS.surface.find((x) => x.id === surfCat)!.label;
  const winter = subLabel('winter', c);
  return [winter || way, surf].filter((x) => x && x !== 'Unbekannt').join(' · ') || null;
}

/**
 * „Wege & Untergrund“: how much of a route runs on which kind of way, surface or (expected) winter state, as a
 * thin bar along the route plus a legend with distances. Selecting a category highlights its sections on the
 * map and in the elevation profile.
 */
export function WaySummary({ points: input, cum, snowFree = false, bare = false }: { points: TrackPoint[]; cum: number[]; snowFree?: boolean; /** without its own title (inside a Section) */ bare?: boolean }) {
  const m = useWayPoints(input);
  const points = m.pts ?? input;
  const s = useApp(useShallow((st) => ({ resolved: st.resolved, setWayFocus: st.setWayFocus, setHoverD: st.setHoverD })));
  const dark = s.resolved === 'dark';
  const [dim, setDimState] = useState<WayDim>(() => (localStorage.getItem(DIM_KEY) as WayDim | null) ?? (snowFree ? 'way' : 'winter'));
  const setDim = (d: WayDim) => { setDimState(d); setFocus(null); try { localStorage.setItem(DIM_KEY, d); } catch { /* private mode */ } };
  const [colorAll, setColorAllState] = useState(() => localStorage.getItem(COLOR_KEY) === '1');
  const setColorAll = (v: boolean) => { setColorAllState(v); try { localStorage.setItem(COLOR_KEY, v ? '1' : '0'); } catch { /* private mode */ } };
  const [focus, setFocus] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [tip, setTip] = useState<{ x: number; text: string } | null>(null);
  const barRef = useRef<HTMLDivElement>(null);

  const has = m.pts != null;
  const sum = useMemo(() => (has ? summarize(dim, points, cum) : null), [has, dim, points, cum]);
  const colorOf = useMemo(() => {
    const m = new Map(CATS[dim].map((c) => [c.id, dark ? c.dark : c.color]));
    return (id: string) => m.get(id) ?? '#888';
  }, [dim, dark]);

  // A category can vanish when the route changes
  const active = hover ?? focus;
  const activeOk = active && sum?.shares.some((x) => x.cat.id === active) ? active : null;

  // Map and profile follow the selection; everything is cleared when the panel goes away
  useEffect(() => {
    if (!sum) { setRouteWays([]); s.setWayFocus(null); return; }
    const spans = sum.spans.filter((sp) => colorAll || sp.cat === activeOk);
    setRouteWays(spans.map((sp) => ({ path: pathOf(points, cum, sp), color: colorOf(sp.cat), off: sp.cat === 'off', focus: sp.cat === activeOk })));
    s.setWayFocus(activeOk ? sum.spans.filter((sp) => sp.cat === activeOk).map((sp) => ({ from: sp.from, to: sp.to, color: colorOf(sp.cat) })) : null);
  }, [sum, activeOk, colorAll, colorOf, points, cum]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { setRouteWays([]); useApp.getState().setWayFocus(null); }, []);

  if (!sum) {
    return (
      <section className="ways" aria-label="Wege und Untergrund">
        {!bare && <Head />}
        {m.state === 'loading'
          ? <p className="ways-wait small muted"><Spinner size={14} label="Wege werden zugeordnet" /> Wege werden zugeordnet …</p>
          : <p className="small muted" style={{ margin: 0 }}>Keine Wegdaten: Die Kartendaten sind gerade nicht erreichbar oder die Route ist sehr lang.</p>}
      </section>
    );
  }

  const total = sum.total || 1;
  const byCat = new Map(sum.shares.map((x) => [x.cat.id, x]));
  const onBarMove = (e: React.PointerEvent) => {
    const r = barRef.current!.getBoundingClientRect();
    const x = Math.max(0, Math.min(r.width, e.clientX - r.left));
    const d = (x / r.width) * total;
    const sp = sum.spans.find((q) => d >= q.from && d <= q.to) ?? sum.spans[sum.spans.length - 1];
    if (!sp) return;
    const sh = byCat.get(sp.cat);
    const sub = points[Math.min(points.length - 1, idxAt(cum, sp.to))]?.w;
    const sl = sub != null ? subLabel(dim, sub) : '';
    setTip({ x, text: `${sh?.cat.label ?? ''}${sl && sl !== sh?.cat.label ? ` (${sl})` : ''} · ${range(sp.from, sp.to)}` });
    s.setHoverD(d);
  };
  const barLabel = `Verlauf entlang der Route: ${sum.shares.map((x) => `${x.cat.label} ${km(x.dist)}`).join(', ')}`;
  // share without any way data (imported or older parts), not just an unmapped surface
  let missing = 0;
  for (let k = 1; k < points.length; k++) if (points[k].w == null) missing += cum[k] - cum[k - 1];
  const missingShare = missing / total;
  const notes = [
    m.state === 'matched' && 'Aus der GPS-Spur zugeordnet',
    missingShare > 0.02 && `${pct(missingShare)} ohne Wegdaten`,
    dim === 'winter' && 'Erwartung, kein Räumbericht',
  ].filter(Boolean) as string[];

  return (
    <section className="ways" aria-label="Wege und Untergrund">
      {!bare && <Head />}
      <div className="ways-top">
        <Seg size="sm" label="Ansicht der Wege" value={dim} options={DIMS} onChange={setDim} />
        <InfoTip label="Was bedeuten die Wegarten?" size={16}>
          <p>{m.state === 'matched' ? 'Die GPS-Spur ist den Wegen der Karte (OpenStreetMap) zugeordnet; an Kreuzungen, parallelen Wegen und bei ungenauem GPS ist das ungefähr. Die Schwierigkeit von Bergwegen kennt die Karte nicht.' : 'Aus OpenStreetMap: Wegart, Belag und Wintereintragungen je Abschnitt.'} Antippen einer Zeile hebt die Abschnitte auf Karte und Höhenprofil hervor.</p>
          {sum.shares.map((x) => <p key={x.cat.id}><b>{x.cat.label}:</b> {x.cat.help}</p>)}
          {dim === 'winter' && <p>Der Winterzustand ist eine Erwartung aus der Wegart, kein Lagebericht. Ob geräumt, präpariert oder gespurt ist, zeigt erst der Blick vor Ort, die Gemeinde oder der Tourismusverband.</p>}
        </InfoTip>
      </div>

      <div className="ways-bar-wrap">
        <div ref={barRef} className="ways-bar" role="img" aria-label={barLabel}
          onPointerMove={onBarMove} onPointerLeave={() => { setTip(null); s.setHoverD(null); }}>
          {sum.spans.map((sp, i) => {
            const c = byCat.get(sp.cat)?.cat;
            const dim0 = activeOk && sp.cat !== activeOk;
            return <span key={i} style={{ left: `${(sp.from / total) * 100}%`, width: `${((sp.to - sp.from) / total) * 100}%`, ...(c ? swatch(c, dark) : {}), opacity: dim0 ? 0.25 : 1 }} />;
          })}
        </div>
        {tip && <div className="ways-tip" style={{ left: tip.x }} role="presentation">{tip.text}</div>}
      </div>

      <ul className="ways-list">
        {sum.shares.map((x) => {
          const on = focus === x.cat.id;
          // finer kinds only when they add something: one kind by name, several with their distances
          const subs = x.subs.filter((u) => u.label !== x.cat.label && u.dist >= Math.max(50, x.dist * 0.05));
          const subText = subs.length === 1 ? subs[0].label : subs.slice(0, 3).map((u) => `${u.label} ${km(u.dist)}`).join(' · ');
          return (
            <li key={x.cat.id} className={on ? 'on' : activeOk && activeOk !== x.cat.id ? 'dim' : ''}>
              <button type="button" className="ways-row" aria-pressed={on}
                title={on ? 'Hervorhebung aufheben' : 'Abschnitte auf Karte und Profil hervorheben'}
                onClick={() => setFocus(on ? null : x.cat.id)}
                onPointerEnter={(e) => { if (e.pointerType === 'mouse') setHover(x.cat.id); }} onPointerLeave={() => setHover(null)}>
                <i className="ways-sw" style={swatch(x.cat, dark)} aria-hidden="true" />
                <span className="ways-lb">{x.cat.label}{subText && <small className="muted">{subText}</small>}</span>
                <span className="ways-km">{km(x.dist)}</span>
                <span className="ways-pc muted">{pct(x.share)}</span>
              </button>
            </li>
          );
        })}
      </ul>

      <div className="ways-foot small">
        <label className="ways-opt">
          <input type="checkbox" checked={colorAll} onChange={(e) => setColorAll(e.target.checked)} /> Auf der Karte einfärben
        </label>
        {notes.length > 0 && <span className="muted">{notes.join(' · ')}</span>}
      </div>
    </section>
  );
}

function Head() {
  return (
    <div className="sec-title">Wege & Untergrund</div>
  );
}
