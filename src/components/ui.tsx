import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { createPortal } from 'react-dom';
import { CircleHelp, X, EllipsisVertical, ChevronDown, Sun, Moon, CloudSun, Cloud, CloudFog, CloudDrizzle, CloudRain, CloudSnow, CloudLightning, TriangleAlert, Info, CircleCheck, LoaderCircle, CircleX, Eye } from 'lucide-react';
import { LOOK_LINKS, type LookTarget } from '../lib/lookAt';
import { weatherIcon, windDirName } from '../services/weather';
import type { DriftReview } from '../lib/drift';
import { num } from '../lib/format';
import { DANGER } from '../services/avalanche';
import { MARK, WORDMARK } from '../lib/brand';
import { ASPECTS, ASPECT_DE } from '../lib/risk';

/** Size of the „firno“ wordmark (Gabarito Black, as outline – no web font needed) for an x-height in px. */
export function wordmarkSize(xHeight: number) {
  const [, , w, h] = WORDMARK.viewBox.split(' ').map(Number);
  const k = xHeight / WORDMARK.xHeight;
  return { width: Math.round(w * k * 10) / 10, height: Math.round(h * k * 10) / 10 };
}

/** „firno“ wordmark in currentColor. `xHeight` = height of the lowercase letters in px. */
export function Wordmark({ xHeight = 12, className }: { xHeight?: number; className?: string }) {
  const { width, height } = wordmarkSize(xHeight);
  return (
    <svg className={className} width={width} height={height} viewBox={WORDMARK.viewBox} role="img" aria-label="firno">
      <path d={WORDMARK.path} fill="currentColor" />
    </svg>
  );
}

/** Mark „Doppelgrat“ (two ridge lines) in currentColor, without the icon tile. */
export function Mark({ size = 40, className }: { size?: number; className?: string }) {
  return (
    <svg className={className} width={size} height={size} viewBox={MARK.viewBox} aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
      <path d={MARK.back} strokeWidth={MARK.backWidth} />
      <path d={MARK.front} strokeWidth={MARK.frontWidth} />
    </svg>
  );
}

export interface ActionItem { icon: ReactNode; label: string; onClick: () => void; pressed?: boolean; disabled?: boolean; tone?: 'plan' | 'danger' }
/** Equal-width action tiles (icon above text) – like the action bars of well-known map apps. */
export function ActionBar({ items, label }: { items: ActionItem[]; label: string }) {
  return (
    <div className="actions" role="toolbar" aria-label={label} style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
      {items.map((it) => (
        <button key={it.label} type="button" className="action" data-tone={it.tone} onClick={it.onClick} disabled={it.disabled}
          {...(it.pressed !== undefined ? { 'aria-pressed': it.pressed } : {})}>
          {it.icon}<span>{it.label}</span>
        </button>
      ))}
    </div>
  );
}

/** Small „?“ with an explanation – keeps pages tidy. */
export function InfoTip({ children, label = 'Erklärung anzeigen', size = 16 }: { children: ReactNode; label?: string; size?: number }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const id = useId();
  const [pos, setPos] = useState<{ left: number; top: number; maxHeight: number } | null>(null);

  useLayoutEffect(() => {
    if (!open || !btn.current) return;
    const r = btn.current.getBoundingClientRect();
    const w = Math.min(300, window.innerWidth - 32);
    let left = r.left + r.width / 2 - w / 2;
    left = Math.max(16, Math.min(window.innerWidth - w - 16, left));
    const h = pop.current?.scrollHeight ?? 120;
    // Below the button if it fits, else on the roomier side; long texts scroll inside the popover.
    const below = window.innerHeight - r.bottom - 16, above = r.top - 16;
    const down = h <= below || below >= above;
    const maxHeight = Math.max(80, down ? below : above);
    const top = down ? r.bottom + 8 : r.top - 8 - Math.min(h, maxHeight);
    setPos({ left, top: Math.max(8, top), maxHeight });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== 'Escape') return;
      if (e instanceof MouseEvent && (btn.current?.contains(e.target as Node) || pop.current?.contains(e.target as Node))) return;
      setOpen(false);
    };
    const onScroll = (e: Event) => { if (e.type === 'scroll' && pop.current?.contains(e.target as Node)) return; setOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    window.addEventListener('resize', onScroll);
    document.addEventListener('scroll', onScroll, true);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close); window.removeEventListener('resize', onScroll); document.removeEventListener('scroll', onScroll, true); };
  }, [open]);

  return (
    <span className="tip">
      <button ref={btn} type="button" className="tip-btn" aria-label={label} aria-expanded={open} aria-controls={id} onClick={(e) => { e.stopPropagation(); e.preventDefault(); setOpen((v) => !v); }}>
        <CircleHelp size={size} />
      </button>
      {/* in a portal: above the map controls and sidebars, whatever stacking context the button sits in */}
      {open && createPortal(
        <div ref={pop} id={id} role="tooltip" className="tip-pop" style={pos ? { left: pos.left, top: pos.top, maxHeight: pos.maxHeight } : { visibility: 'hidden', left: 0, top: 0 }}>
          {children}
        </div>,
        document.body,
      )}
    </span>
  );
}

export function Modal({ title, onClose, children, footer, wide, labelledBy }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean; labelledBy?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const hid = useId();
  // onClose is often an inline function: keep it current via a ref so the effect only runs on open
  // (otherwise focus jumps back to the first field on every re-render).
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const first = ref.current?.querySelector<HTMLElement>('[autofocus], input:not([readonly]), select, textarea, button:not(.modal-x)');
    (first ?? ref.current)?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); closeRef.current(); }
      if (e.key === 'Tab' && ref.current) {
        const f = Array.from(ref.current.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')).filter((x) => !x.hasAttribute('disabled'));
        if (!f.length) return;
        if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
        else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); prev?.focus?.(); };
  }, []);
  return (
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`modal${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby={labelledBy ?? hid} ref={ref} tabIndex={-1}>
        <div className="modal-head">
          <h2 id={hid}>{title}</h2>
          <button type="button" className="btn ghost icon modal-x" onClick={onClose} aria-label="Schließen"><X size={20} /></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function Alert({ kind = 'info', children, action }: { kind?: 'info' | 'warn' | 'danger' | 'ok'; children: ReactNode; action?: ReactNode }) {
  const Icon = kind === 'warn' ? TriangleAlert : kind === 'danger' ? CircleX : kind === 'ok' ? CircleCheck : Info;
  return (
    <div className={`alert ${kind}`} role={kind === 'danger' ? 'alert' : 'status'}>
      <Icon size={18} />
      <div className="alert-body">{children}{action && <div>{action}</div>}</div>
    </div>
  );
}

export function Spinner({ size = 18, label = 'Lädt …' }: { size?: number; label?: string }) {
  return <LoaderCircle size={size} className="spin" aria-label={label} role="status" />;
}

export function Seg<T extends string>({ value, options, onChange, label, size }: { value: T; options: { id: T; label: string }[]; onChange: (v: T) => void; label: string; size?: 'sm' }) {
  return (
    <div className={size === 'sm' ? 'seg sm' : 'seg'} role="group" aria-label={label}>
      {options.map((o) => <button key={o.id} type="button" aria-pressed={value === o.id} onClick={() => onChange(o.id)}>{o.label}</button>)}
    </div>
  );
}

export function WxIcon({ code, isDay = true, size = 20 }: { code: number; isDay?: boolean; size?: number }) {
  const k = weatherIcon(code, isDay);
  const I = { sun: Sun, moon: Moon, partly: CloudSun, cloud: Cloud, fog: CloudFog, drizzle: CloudDrizzle, rain: CloudRain, snow: CloudSnow, storm: CloudLightning }[k];
  const color = k === 'sun' ? '#f59f00' : k === 'snow' ? '#4dabf7' : k === 'storm' ? '#7048e8' : undefined;
  return <I size={size} color={color} aria-hidden="true" />;
}

export function DangerBadge({ level, size = 28 }: { level: number; size?: number }) {
  const d = DANGER[Math.max(0, Math.min(5, level))];
  // Square, font matched to the size (16 px in the summary … 44 px in the avalanche bulletin) – the digit stays centred
  const box = { width: size, height: size, fontSize: Math.max(10, Math.round(size * 0.56)), borderRadius: Math.max(3, Math.round(size / 7)) };
  const style = level === 5
    ? { ...box, background: 'repeating-conic-gradient(#d00 0 25%, #111 0 50%) 0 0 / 10px 10px', color: '#fff' }
    : { ...box, background: d.color, color: d.ink };
  return <span className="danger-badge" style={style} aria-label={`Gefahrenstufe ${level}: ${d.label}`}><span>{level || '–'}</span></span>;
}

/** Preview line of a tour as SVG */
export function TrackThumb({ coords, color = 'var(--accent)' }: { coords: [number, number][]; color?: string }) {
  if (coords.length < 2) return <div className="thumb" />;
  let w = 180, s = 90, e = -180, n = -90;
  for (const [x, y] of coords) { w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y); }
  const k = Math.cos(((s + n) / 2) * Math.PI / 180);
  const sx = (e - w) * k || 1e-6, sy = n - s || 1e-6;
  const sc = Math.min(48 / sx, 36 / sy);
  const ox = (56 - sx * sc) / 2, oy = (44 - sy * sc) / 2;
  const d = coords.map(([x, y], i) => `${i ? 'L' : 'M'}${(ox + (x - w) * k * sc).toFixed(1)},${(oy + (n - y) * sc).toFixed(1)}`).join('');
  return (
    <svg className="thumb" viewBox="0 0 56 44" aria-hidden="true">
      <path d={d} fill="none" stroke={color} strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

export interface MenuItem { label: string; icon?: ReactNode; hint?: string; onClick: () => void; danger?: boolean; disabled?: boolean }

/** Drop-down menu anchored to a trigger button: closes on outside click, Escape (focus back to the trigger) and pick. */
function PopMenu({ items, trigger, className }: { items: MenuItem[]; trigger: (p: { open: boolean; toggle: () => void; ref: Ref<HTMLButtonElement> }) => ReactNode; className: string }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); btn.current?.focus(); } };
    document.addEventListener('pointerdown', down);
    document.addEventListener('keydown', key, true);
    root.current?.querySelector<HTMLElement>('.kmenu button:not(:disabled)')?.focus();
    return () => { document.removeEventListener('pointerdown', down); document.removeEventListener('keydown', key, true); };
  }, [open]);
  return (
    <div className={className} ref={root} onClick={(e) => e.stopPropagation()}>
      {trigger({ open, toggle: () => setOpen(!open), ref: btn })}
      {open && (
        <div className="kmenu" role="menu">
          {items.map((it) => (
            <button key={it.label} type="button" role="menuitem" disabled={it.disabled} data-danger={it.danger || undefined} onClick={() => { setOpen(false); it.onClick(); }}>
              {it.icon}{it.hint ? <span className="kmenu-text"><span>{it.label}</span><small>{it.hint}</small></span> : it.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** „⋮“ menu for list entries (as in the site planning). */
export function KebabMenu({ items, label }: { items: MenuItem[]; label: string }) {
  return <PopMenu className="kebab" items={items} trigger={({ open, toggle, ref }) => (
    <button ref={ref} type="button" className="kebab-btn" aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={toggle}><EllipsisVertical size={20} /></button>
  )} />;
}

/** Regular button that opens a menu below it (e.g. „Teilen“ → link or image). */
export function MenuButton({ items, className = 'btn', children }: { items: MenuItem[]; className?: string; children: ReactNode }) {
  return <PopMenu className="menu-btn" items={items} trigger={({ open, toggle, ref }) => (
    <button ref={ref} type="button" className={className} aria-haspopup="menu" aria-expanded={open} onClick={toggle}>{children}</button>
  )} />;
}

/** Expandable section with a grey header – same look as the layer categories. */
/** useState that survives a reload of this browser tab (sessionStorage) – for open/closed sections and the like. */
export function useSessionState<T>(key: string | null, initial: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => {
    if (!key) return initial;
    try { const raw = sessionStorage.getItem(`firno:ui:${key}`); return raw == null ? initial : (JSON.parse(raw) as T); } catch { return initial; }
  });
  return [v, (next: T) => { setV(next); if (key) { try { sessionStorage.setItem(`firno:ui:${key}`, JSON.stringify(next)); } catch { /* ignore */ } } }];
}

export function Section({ title, children, defaultOpen = true, aside }: { title: ReactNode; children: ReactNode; defaultOpen?: boolean; aside?: ReactNode }) {
  const [open, setOpen] = useSessionState(typeof title === 'string' ? `sec:${title}` : null, defaultOpen);
  return (
    <section className="cat" data-open={open}>
      <div className="cat-head-wrap">
        <button type="button" className="cat-head" aria-expanded={open} onClick={() => setOpen(!open)}>
          <h3>{title}</h3>
          <ChevronDown size={18} className="cat-chev" aria-hidden="true" />
        </button>
        {aside && <div className="cat-aside">{aside}</div>}
      </div>
      {open && <div className="sec-body">{children}</div>}
    </section>
  );
}

/** Aspect rose: affected slope aspects filled. */
export function AspectRose({ aspects, size = 92 }: { aspects: string[]; size?: number }) {
  const c = size / 2, r = c - 12;
  const set = new Set(aspects.map((a) => a.toUpperCase()));
  return (
    <svg className="aspect-rose" width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`Betroffene Hangrichtungen: ${aspects.map((a) => ASPECT_DE[a.toUpperCase()] ?? a).join(', ') || 'keine Angabe'}`}>
      {ASPECTS.map((a, i) => {
        const a0 = ((i * 45 - 22.5 - 90) * Math.PI) / 180, a1 = ((i * 45 + 22.5 - 90) * Math.PI) / 180;
        const d = `M${c},${c} L${c + r * Math.cos(a0)},${c + r * Math.sin(a0)} A${r},${r} 0 0 1 ${c + r * Math.cos(a1)},${c + r * Math.sin(a1)} Z`;
        return <path key={a} d={d} fill={set.has(a) ? 'var(--ink)' : 'var(--bg-2)'} stroke="var(--line-2, var(--line))" strokeWidth="1" />;
      })}
      {['N', 'O', 'S', 'W'].map((l, i) => {
        const ang = ((i * 90 - 90) * Math.PI) / 180;
        return <text key={l} x={c + (r + 7) * Math.cos(ang)} y={c + (r + 7) * Math.sin(ang) + 3.5} fontSize="10" textAnchor="middle" fill="var(--ink-3)" fontWeight="600">{l}</text>;
      })}
    </svg>
  );
}

/** Wind-drifted snow estimate of the last 72 hours with the lee aspects as a rose. */
export function DriftNote({ r }: { r: DriftReview }) {
  if (r.level === 0 || r.windFrom == null) return null;
  const lee = r.lee.map((a) => ASPECT_DE[a] ?? a).join(', ');
  const from = windDirName(r.windFrom);
  return (
    <div className={`drift-note${r.level === 2 ? ' warn' : ''}`}>
      <AspectRose aspects={r.lee} size={58} />
      <div className="small">
        <b>Triebschnee {r.level === 2 ? 'wahrscheinlich' : 'möglich'}</b>{' '}
        <InfoTip label="Wie wird Triebschnee abgeschätzt?"><p>Aus dem Wettermodell der letzten 72 Stunden: Neuschnee, Windstärke und Windrichtung. Ab etwa 25 km/h verfrachtet der Wind lockeren Schnee von der windzugewandten Seite in Leehänge, hinter Grate und in Rinnen und Mulden. Dort entstehen frische Triebschneepakete, die leicht auszulösen sind.</p><p>Die Rose zeigt die Hangrichtungen im Windschatten. Im Gelände drehen Grate und Täler den Wind. Auf Wechten, Windgangeln und hohl klingende Schneeoberflächen achten. Den Lawinenbericht (Problem „Triebschnee“) immer vorrangig beachten.</p></InfoTip>
        <br />
        {r.snow >= 2 ? `${num(r.snow)} cm Neuschnee in 72 h, ` : 'Starker '}Wind bis {num(r.maxWind)} km/h aus {from}. Frische Ablagerungen vor allem in Hängen nach {lee}, hinter Graten, in Rinnen und Mulden.
      </div>
    </div>
  );
}

/** "See what it looks like": Google Earth 3D, Street View, Mapillary (open in a new tab). */
export function LookLinks({ t }: { t: LookTarget }) {
  return (
    <div className="look-links">
      <Eye size={14} aria-hidden="true" /><span className="muted">Ansehen:</span>
      {LOOK_LINKS.map((l) => <a key={l.label} href={l.url(t)} target="_blank" rel="noopener noreferrer" title={l.title}>{l.label}</a>)}
    </div>
  );
}
