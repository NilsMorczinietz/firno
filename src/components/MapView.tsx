import { useEffect, useRef, useState } from 'react';
import maplibregl, { type Map as MLMap } from 'maplibre-gl';
import { initMap } from '../map/controller';
import { useApp } from '../store/app';
import { createRoot, type Root } from 'react-dom/client';
import { Snowflake, Wind } from 'lucide-react';
import { SPOTS, forecastSpots, type SpotWeather } from '../services/weather';
import { Spinner, WxIcon } from './ui';

/** Content of a weather tile – line icons instead of emojis, laid out like the data tiles of the reference. */
function SpotCard({ name, ele, f, compact }: { name: string; ele: number; f: SpotWeather; compact: boolean }) {
  const t = `${Math.round(f.now.temp)}°`;
  if (compact) return <><span className="sn1">{name}</span><WxIcon code={f.now.code} isDay={f.now.isDay} size={14} /><b>{t}</b></>;
  const depth = f.now.snowDepth != null ? `${Math.round(f.now.snowDepth * 100)} cm` : '–';
  return (
    <>
      <div className="sn"><span>{name}</span><span className="muted">{ele} m</span></div>
      <div className="sv big"><WxIcon code={f.now.code} isDay={f.now.isDay} size={18} /><b>{t}</b></div>
      <div className="sv"><Snowflake size={13} aria-hidden="true" />{depth}{f.newSnow24 >= 1 ? ` · +${Math.round(f.newSnow24)} cm/24 h` : ''}</div>
      <div className="sv"><Wind size={13} aria-hidden="true" />{Math.round(f.now.wind)} km/h · Böen {Math.round(f.now.gust)}</div>
    </>
  );
}

function WeatherSpots({ map }: { map: MLMap }) {
  const on = useApp((s) => s.layers.weatherSpots);
  const [data, setData] = useState<Map<string, SpotWeather> | null>(null);
  // Rendering depends only roughly on zoom – rebuild markers only when the zoom step changes (not on every zoom)
  const modeOf = (z: number) => (z < 8.3 ? 'off' : z < 9.5 ? 'gipfel' : z < 10.3 ? 'compact' : 'full');
  const [mode, setMode] = useState(() => modeOf(map.getZoom()));
  const markers = useRef<maplibregl.Marker[]>([]);
  const roots = useRef<Root[]>([]);

  // Only load the spots in the (slightly expanded) map viewport; already loaded ones stay valid for 20 min.
  const loadedAt = useRef(new Map<string, number>());
  useEffect(() => {
    if (!on) return;
    const load = () => {
      if (modeOf(map.getZoom()) === 'off') return;
      const b = map.getBounds();
      const padX = (b.getEast() - b.getWest()) * 0.25, padY = (b.getNorth() - b.getSouth()) * 0.25;
      const now = Date.now();
      const need = SPOTS.filter((s) => s.lon > b.getWest() - padX && s.lon < b.getEast() + padX && s.lat > b.getSouth() - padY && s.lat < b.getNorth() + padY
        && now - (loadedAt.current.get(s.id) ?? 0) > 20 * 60_000);
      if (!need.length) return;
      for (const s of need) loadedAt.current.set(s.id, now);
      // Always keep the result: the spots are marked as loaded, so discarding it (effect re-run while the request
      // was in flight, e.g. layer toggled or StrictMode) would leave them blank for 20 min.
      forecastSpots(need).then((d) => setData((old) => new Map([...(old ?? []), ...d])))
        .catch(() => { for (const s of need) loadedAt.current.delete(s.id); });
    };
    load();
    map.on('moveend', load);
    const t = setInterval(load, 20 * 60_000);
    return () => { map.off('moveend', load); clearInterval(t); };
  }, [on, map]);

  useEffect(() => {
    const z = () => setMode(modeOf(map.getZoom()));
    map.on('zoomend', z);
    return () => { map.off('zoomend', z); };
  }, [map]);

  useEffect(() => {
    for (const m of markers.current) m.remove();
    markers.current = [];
    const old = roots.current; roots.current = [];
    queueMicrotask(() => old.forEach((r) => r.unmount()));
    if (!on || !data || mode === 'off') return;
    const compact = mode !== 'full';
    for (const s of SPOTS) {
      const f = data.get(s.id);
      if (!f) continue;
      if (mode === 'gipfel' && s.kind === 'tal') continue;
      const root = document.createElement('div');
      root.className = `spot${compact ? ' compact' : ''}`;
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'spot-card';
      card.setAttribute('aria-label', `Wetter ${s.name}: ${Math.round(f.now.temp)} Grad. Vorhersage öffnen`);
      const r = createRoot(card);
      r.render(<SpotCard name={s.name} ele={s.ele} f={f} compact={compact} />);
      roots.current.push(r);
      card.addEventListener('click', (e) => { e.stopPropagation(); useApp.getState().setInspect({ lat: s.lat, lon: s.lon, name: s.name, ele: s.ele }); });
      root.append(card, Object.assign(document.createElement('div'), { className: 'spot-line' }), Object.assign(document.createElement('div'), { className: 'spot-dot' }));
      markers.current.push(new maplibregl.Marker({ element: root, anchor: 'bottom', subpixelPositioning: true }).setLngLat([s.lon, s.lat]).addTo(map));
    }
  }, [on, data, mode, map]);

  return null;
}

export function MapView() {
  const ref = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<MLMap | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    if (!ref.current) return;
    let m: MLMap | null = null;
    let cancelled = false;
    // Start the map only after the first frame: WebGL and shaders block for over a second on weak devices –
    // this way the UI appears immediately and the map builds right after.
    const start = () => {
      if (cancelled || !ref.current) return;
      try {
        m = initMap(ref.current);
      } catch (e) {
        setFailed(String((e as Error).message).includes('WebGL')
          ? 'Dein Browser unterstützt kein WebGL. Bitte Hardwarebeschleunigung aktivieren oder einen aktuellen Browser verwenden.'
          : 'Die Karte konnte nicht gestartet werden.');
        setLoading(false);
        return;
      }
      m.once('load', () => setLoading(false));
      setMap(m);
    };
    const raf = requestAnimationFrame(() => setTimeout(start, 0));
    return () => { cancelled = true; cancelAnimationFrame(raf); m?.remove(); };
  }, []);

  return (
    <>
      <div id="map" ref={ref} role="region" aria-label="Karte" />
      {/* the map is usable before every tile has loaded: the spinner must not swallow clicks */}
      {loading && <div className="loader" style={{ pointerEvents: 'none' }}><Spinner size={28} label="Karte wird geladen" /></div>}
      {failed && <div className="loader" style={{ padding: 24, textAlign: 'center' }}><div className="card" style={{ maxWidth: 420 }}><b>Karte nicht verfügbar</b><p>{failed}</p></div></div>}
      {map && <WeatherSpots map={map} />}
    </>
  );
}
