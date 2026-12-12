import { useEffect, useRef, useState } from 'react';
import { Layers } from 'lucide-react';
import { useApp, type Basemap } from '../store/app';
import { InfoTip } from './ui';

const STYLES: { id: Basemap; label: string }[] = [
  { id: 'light', label: 'Hell' },
  { id: 'dark', label: 'Dunkel' },
  { id: 'winter', label: 'Winter' },
  { id: 'standard', label: 'Sommer' },
  { id: 'satellite', label: 'Satellit' },
  { id: 'aerial', label: 'Luftbild' },
];

const thumb = (id: Basemap) => `/basemaps/${id}.jpg`;

/** Map style picker at the bottom left (pattern like Google Maps): preview tile that expands the styles. */
export function MapStyleSwitcher() {
  const basemap = useApp((s) => s.basemap);
  const setBasemap = useApp((s) => s.setBasemap);
  const terrain = useApp((s) => s.layers.terrain3d);
  const ex = useApp((s) => s.exaggeration);
  const setEx = useApp((s) => s.setExaggeration);
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const tile = useRef<HTMLButtonElement>(null);
  const current = STYLES.find((x) => x.id === basemap) ?? STYLES[0];

  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); tile.current?.focus(); } };
    document.addEventListener('pointerdown', down);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', down); document.removeEventListener('keydown', key); };
  }, [open]);

  return (
    <div className="bm" ref={root}>
      <button ref={tile} type="button" className="mapsq bm-btn" aria-expanded={open} aria-controls="bm-pop"
        aria-label={`Kartenstil wählen (aktuell: ${current.label})`} title="Kartenstil" onClick={() => setOpen(!open)}>
        <Layers size={20} aria-hidden="true" />
      </button>
      {open && (
        <div className="bm-pop" id="bm-pop" role="group" aria-label="Kartenstil">
          <div className="bm-head">
            Kartenstil
            <InfoTip label="Was bedeuten die Kartenstile?">
              <p><b>Hell</b> und <b>Dunkel</b>: ruhige, minimalistische Graustufen-Karten (Standard je nach Design). <b>Winter</b>: helle Schneekarte. <b>Sommer</b>: klassische Wanderkarte. <b>Satellit</b>: Sentinel-2 (10 m). <b>Luftbild</b>: amtliche Luftbilder aus Bayern (40 cm), Österreich (basemap.at, 30 cm) und der Schweiz (swisstopo, 10 cm); außerhalb Satellit.</p>
            </InfoTip>
          </div>
          <div className="bm-grid">
            {STYLES.map((st) => (
              <button key={st.id} type="button" className="bm-opt" data-intent={`basemap:${st.id}`} aria-pressed={basemap === st.id} onClick={() => setBasemap(st.id)}>
                <img src={thumb(st.id)} alt="" width={64} height={64} loading="lazy" />
                <span>{st.label}</span>
              </button>
            ))}
          </div>
          {terrain && (
            <label className="field bm-ex">
              <span>3D-Überhöhung {ex.toLocaleString('de-DE', { maximumFractionDigits: 1 })}×</span>
              <input className="range" type="range" min={1} max={2.5} step={0.1} value={ex} onChange={(e) => setEx(Number(e.target.value))} />
            </label>
          )}
        </div>
      )}
    </div>
  );
}
