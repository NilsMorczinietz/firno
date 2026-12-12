import { useEffect, useRef, useState } from 'react';
import { Search, CircleHelp, User, LogOut, Settings, Sun, Moon, Monitor, LogIn, Keyboard, X, CloudDownload, Upload } from 'lucide-react';
import { useApp, toast } from '../store/app';
import { useShallow } from 'zustand/react/shallow';
import { searchPlaces, type Place } from '../services/places';
import { flyTo, flyToBounds } from '../map/controller';
import { fireIntent } from '../lib/intent';
import { signOut, chooseTheme } from '../services/auth';
import { friendlyError } from '../lib/net';
import { Mark, Spinner, Wordmark } from './ui';

function SearchBox() {
  const focus = useApp((s) => s.focus);
  const [q, setQ] = useState('');
  const [res, setRes] = useState<Place[]>([]);
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState(0);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (q.trim().length < 2) { setRes([]); setErr(null); return; }
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      setLoading(true);
      try { setRes(await searchPlaces(q.trim(), focus, ctrl.signal)); setErr(null); setSel(0); }
      catch (e) { if (!ctrl.signal.aborted) setErr(friendlyError(e)); }
      finally { if (!ctrl.signal.aborted) setLoading(false); }
    }, 280);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onDoc = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '/' && !(e.target as HTMLElement).closest('input, textarea, select')) { e.preventDefault(); input.current?.focus(); }
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onKey); };
  }, []);

  // The highlighted result is what Enter picks (the first one by default): once it stays highlighted briefly, start
  // loading what the place card and the map at the destination will need.
  useEffect(() => {
    const p = open ? res[sel] : undefined;
    if (!p) return;
    const t = setTimeout(() => fireIntent(placeIntent(p)), 250);
    return () => clearTimeout(t);
  }, [open, res, sel]);

  const go = (p: Place) => {
    if (p.extent && p.kind !== 'Gipfel') flyToBounds(p.extent, { maxZoom: 14 }); else flyTo(p.lat, p.lon, p.kind === 'Gipfel' ? 14 : 13);
    useApp.getState().setInspect({ lat: p.lat, lon: p.lon, ...(p.id !== 'coord' ? { name: p.name } : {}) });
    setOpen(false);
    setQ(p.name);
    input.current?.blur();
  };

  return (
    <div className="search" ref={box} role="search">
      <Search size={18} aria-hidden="true" />
      <label className="sr" htmlFor="q">Ort, Gipfel, Hütte oder Koordinate suchen</label>
      <input
        id="q" ref={input} value={q} autoComplete="off" spellCheck={false} placeholder="Gipfel, Hütte, Ort suchen …"
        role="combobox" aria-expanded={open && (res.length > 0 || !!err)} aria-controls="qres" aria-activedescendant={res[sel] ? `qr${sel}` : undefined}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setSel((x) => Math.min(res.length - 1, x + 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((x) => Math.max(0, x - 1)); }
          else if (e.key === 'Enter' && res[sel]) go(res[sel]);
          else if (e.key === 'Escape') { setOpen(false); input.current?.blur(); }
        }}
      />
      {loading && <span className="search-spin"><Spinner size={18} label="Suche läuft" /></span>}
      {!loading && q && <button type="button" aria-label="Suche leeren" onClick={() => { setQ(''); setRes([]); input.current?.focus(); }} className="search-clear"><X size={16} /></button>}
      {open && (res.length > 0 || err || (q.trim().length >= 2 && !loading)) && (
        <div className="results" id="qres" role="listbox">
          {err && <div style={{ padding: 14 }} className="err-text">{err}</div>}
          {!err && res.length === 0 && <div style={{ padding: 14 }} className="muted">Nichts gefunden. Tipp: auch Koordinaten wie „47.42, 10.34“ funktionieren.</div>}
          {res.map((p, i) => (
            <button key={p.id + i} id={`qr${i}`} type="button" role="option" aria-selected={i === sel} className="result" data-intent={placeIntent(p)} onMouseEnter={() => setSel(i)} onClick={() => go(p)}>
              <b>{p.name}</b><small>{p.detail}</small><span className="chip k">{p.kind}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function UserMenu({ onClose }: { onClose: () => void }) {
  const s = useApp(useShallow((st) => ({ navigate: st.navigate, openDialog: st.openDialog, profile: st.profile, theme: st.theme, user: st.user })));
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDoc = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node) && !(e.target as HTMLElement).closest('.usr-btn')) onClose(); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('mousedown', onDoc); document.addEventListener('keydown', onKey);
    ref.current?.querySelector<HTMLElement>('button, a')?.focus();
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onKey); };
  }, [onClose]);
  const theme = (t: 'system' | 'light' | 'dark') => { chooseTheme(t); };
  return (
    <div className="menu" ref={ref} role="menu">
      {s.user ? <div className="who">Angemeldet als<br /><b style={{ color: 'var(--ink)' }}>{s.profile?.displayName ?? s.user.displayName ?? s.user.email}</b></div> : null}
      {s.user ? (
        <button type="button" role="menuitem" onClick={() => { s.navigate('/konto'); onClose(); }}><Settings size={18} /> Konto & Einstellungen</button>
      ) : (
        <button type="button" role="menuitem" onClick={() => { s.openDialog({ type: 'auth' }); onClose(); }}><LogIn size={18} /> Anmelden / Registrieren</button>
      )}
      <hr />
      <div className="who" style={{ paddingBottom: 2 }}>Darstellung</div>
      <button type="button" role="menuitemradio" aria-checked={s.theme === 'system'} onClick={() => theme('system')}><Monitor size={18} /> Wie System {s.theme === 'system' && '✓'}</button>
      <button type="button" role="menuitemradio" aria-checked={s.theme === 'light'} onClick={() => theme('light')}><Sun size={18} /> Hell {s.theme === 'light' && '✓'}</button>
      <button type="button" role="menuitemradio" aria-checked={s.theme === 'dark'} onClick={() => theme('dark')}><Moon size={18} /> Dunkel {s.theme === 'dark' && '✓'}</button>
      <hr />
      <button type="button" role="menuitem" onClick={() => { s.navigate('/hilfe'); onClose(); }}><CircleHelp size={18} /> Hilfe & Anleitung</button>
      <button type="button" role="menuitem" onClick={() => { s.openDialog({ type: 'shortcuts' }); onClose(); }}><Keyboard size={18} /> Tastenkürzel</button>
      <button type="button" role="menuitem" onClick={() => { s.openDialog({ type: 'offline' }); onClose(); }}><CloudDownload size={18} /> Offline-Karten</button>
      {s.user && <><hr /><button type="button" role="menuitem" onClick={async () => { onClose(); try { await signOut(); toast({ kind: 'success', text: 'Abgemeldet.' }); } catch (e) { toast({ kind: 'error', text: friendlyError(e) }); } }}><LogOut size={18} /> Abmelden</button></>}
      <hr />
      <div className="legal">
        {([['/impressum', 'Impressum'], ['/datenschutz', 'Datenschutz'], ['/quellen', 'Quellen']] as const).map(([to, l]) => (
          <button key={to} type="button" role="menuitem" onClick={() => { s.navigate(to); onClose(); }}>{l}</button>
        ))}
      </div>
    </div>
  );
}

// zoom the map lands on (see go())
const placeZoom = (p: Place) => (p.kind === 'Gipfel' ? 14 : 13);
// exact coordinates: the place card asks for the same elevation and forecast URLs
const placeIntent = (p: Place) => `place:${p.lat},${p.lon},${placeZoom(p)}`;

export function Topbar() {
  const s = useApp(useShallow((st) => ({ navigate: st.navigate, openDialog: st.openDialog, profile: st.profile, theme: st.theme, user: st.user })));
  const [menu, setMenu] = useState(false);
  const gpxInput = useRef<HTMLInputElement>(null);
  const initials = (s.profile?.displayName ?? s.user?.displayName ?? s.user?.email ?? '?').split(/[\s@.]/).filter(Boolean).slice(0, 2).map((x) => x[0]?.toUpperCase()).join('');
  return (
    <header className="top">
      <div className="top-bg" aria-hidden="true"><i /><i /><i /></div>
      <button type="button" className="brand" onClick={() => { s.navigate('/'); }} aria-label="firno, zur Karte"><Mark className="mk" /><Wordmark className="wm" xHeight={14} /><Wordmark className="wm sm" xHeight={12} /></button>
      <span className="top-div" aria-hidden="true" />
      <SearchBox />
      <span className="spacer" />
      <button type="button" className="tbtn hide-xs imp-btn" onClick={() => { setMenu(false); gpxInput.current?.click(); }} title="GPX-Dateien importieren (geplante Routen oder Aufzeichnungen)"><Upload size={18} /> <span className="imp-l">GPX importieren</span></button>
      <input ref={gpxInput} type="file" accept=".gpx,application/gpx+xml" multiple hidden onChange={(e) => {
        const files = Array.from(e.target.files ?? []);
        e.target.value = '';
        if (files.length) s.openDialog({ type: 'import', files });
      }} />
      <button type="button" className="tbtn icon hide-xs" onClick={() => s.navigate('/hilfe')} aria-label="Hilfe" title="Hilfe"><CircleHelp size={20} /></button>
      <button type="button" className="tbtn icon usr-btn" data-intent="auth" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)} aria-label={s.user ? 'Kontomenü' : 'Anmelden und Einstellungen'} title={s.user ? 'Konto' : 'Anmelden'}>
        {s.user ? <span className="avatar">{s.user.photoURL ? <img src={s.user.photoURL} alt="" referrerPolicy="no-referrer" /> : initials}</span> : <User size={20} />}
      </button>
      {menu && <UserMenu onClose={() => setMenu(false)} />}
    </header>
  );
}
