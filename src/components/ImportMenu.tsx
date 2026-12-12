// Import entry in the header (desktop): pick GPX files, or paste a link from a tour portal. komoot and Outdooractive
// only allow exporting tours through their own download function (terms of use; their APIs are partner-only), so a
// pasted link only explains how to get the GPX file there; the file then goes through the normal import dialog.

import { useEffect, useRef, useState } from 'react';
import { FileUp, Link2, Upload, ExternalLink } from 'lucide-react';
import { useApp } from '../store/app';

type Portal = { name: string; re: RegExp; own?: boolean };

const PORTALS: Portal[] = [
  { name: 'komoot', re: /(^|\.)komoot\.(com|de)$/i },
  { name: 'Outdooractive', re: /(^|\.)outdooractive\.(com|de)$/i },
  { name: 'alpenvereinaktiv', re: /(^|\.)alpenvereinaktiv\.com$/i },
  { name: 'Bergfex', re: /(^|\.)bergfex\.[a-z]+$/i },
  { name: 'Strava', re: /(^|\.)strava\.com$/i, own: true },
  { name: 'Garmin Connect', re: /(^|\.)garmin\.com$/i, own: true },
];

function portalOf(text: string): Portal | 'other' | null {
  const t = text.trim();
  if (!t) return null;
  try {
    const host = new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`).hostname;
    return PORTALS.find((p) => p.re.test(host)) ?? 'other';
  } catch { return 'other'; }
}

export function ImportMenu({ onClose }: { onClose: () => void }) {
  const openDialog = useApp((s) => s.openDialog);
  const ref = useRef<HTMLDivElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const [link, setLink] = useState('');
  const portal = portalOf(link);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node) && !(e.target as HTMLElement).closest('.imp-btn')) onClose(); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('mousedown', onDoc); document.addEventListener('keydown', onKey);
    ref.current?.querySelector<HTMLElement>('button')?.focus();
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onKey); };
  }, [onClose]);

  const pick = () => file.current?.click();
  return (
    <div className="menu imp-menu" ref={ref} role="dialog" aria-label="Route oder Tour importieren">
      <div className="imp-h">Route oder Tour importieren</div>
      <button type="button" className="imp-main" onClick={pick}>
        <FileUp size={20} aria-hidden="true" />
        <span><b>GPX-Datei wählen</b><span className="muted">Geplante Route oder Aufzeichnung, auch mehrere</span></span>
      </button>
      <p className="imp-hint">Tipp: GPX-Dateien kannst du auch einfach auf die Karte ziehen.</p>
      <hr />
      <label className="imp-link">
        <span><Link2 size={16} aria-hidden="true" /> Link von komoot, Outdooractive und Co.</span>
        <input className="input" type="url" inputMode="url" placeholder="Link zur Tour einfügen" value={link} onChange={(e) => setLink(e.target.value)} />
      </label>
      {portal && (
        <div className="imp-steps" aria-live="polite">
          {portal === 'other'
            ? <p>Lade die Tour dort als <b>GPX-Datei</b> herunter (meist unter „Download“ oder „Exportieren“) und wähle sie dann hier aus.</p>
            : <p><b>So geht es bei {portal.name}:</b> Tour dort öffnen, angemeldet über die Download- oder Export-Funktion als <b>GPX</b> speichern{portal.own ? ' (geht nur bei eigenen Touren)' : ''} und die Datei hier auswählen.</p>}
          <p className="muted small">Direkt per Link laden geht leider nicht: Die Portale geben Touren nur über ihre eigene Download-Funktion heraus.</p>
          <div className="imp-row">
            <button type="button" className="btn sm primary" onClick={pick}><Upload size={16} /> GPX-Datei wählen</button>
            {portal !== 'other' && /^https?:\/\//i.test(link.trim()) && <a className="btn sm ghost" href={link.trim()} target="_blank" rel="noopener noreferrer"><ExternalLink size={16} /> Tour öffnen</a>}
          </div>
        </div>
      )}
      <input ref={file} type="file" accept=".gpx,application/gpx+xml" multiple hidden onChange={(e) => {
        const files = Array.from(e.target.files ?? []);
        e.target.value = '';
        if (!files.length) return;
        onClose();
        openDialog({ type: 'import', files });
      }} />
    </div>
  );
}
