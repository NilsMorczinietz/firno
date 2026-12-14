import { useMemo, useState } from 'react';
import { Download, Image as ImageIcon, FileText, Map as MapIcon } from 'lucide-react';
import { Modal, Alert, Spinner, InfoTip, Seg } from '../ui';
import { useApp, toast, type Basemap, type LayerId } from '../../store/app';
import { planPoints } from '../../services/planner';
import { useModel, analysisOf, useCountry, useViewTiming } from '../../hooks';
import { timeAtDistance } from '../../lib/model';
import { predictPlan } from '../../lib/pauses';
import { toGpx, toKml, toGeoJSON, safeFileName, type ExportMarker } from '../../lib/gpx';
import { downloadBlob, downloadText } from '../../lib/download';
import { renderPrint, canvasToPdf, PAPERS, PRINT_LAYERS, type PaperId, type PrintTiming } from '../../map/print';
import { MARKER_TYPES, type Marker } from '../../services/db';
import { EMERGENCY } from '../../services/places';
import { km, meters, dur, dateShort, clock } from '../../lib/format';
import { friendlyError } from '../../lib/net';
import type { TrackPoint } from '../../lib/geo';

type Format = 'pdf' | 'png' | 'jpg' | 'gpx' | 'kml' | 'geojson';

export function ExportDialog({ source }: { source: 'track' | 'plan' | 'share' }) {
  const s = useApp();
  const model = useModel(s.plan.activity);
  const src = useMemo(() => {
    if (source === 'plan') return { name: s.plan.name || 'Geplante Tour', points: planPoints(), markers: [] as Marker[], date: s.plan.date, isPlan: true };
    if (source === 'share' && s.shared?.share) return { name: s.shared.share.name, points: s.shared.points, markers: s.shared.share.markers, date: s.shared.share.date, isPlan: s.shared.share.kind === 'plan' };
    const t = s.tracks.find((x) => x.id === s.selectedId);
    return { name: t?.name ?? 'Tour', points: s.selectedPoints ?? [], markers: t?.markers ?? [], date: t?.date ?? '', isPlan: t?.kind === 'plan' };
  }, [source]); // eslint-disable-line react-hooks/exhaustive-deps

  const a = src.points.length > 1 ? analysisOf(src.points) : null;
  const pred = source === 'plan' && a ? predictPlan(model, a, s.plan.condition, s.plan, s.plan.savedId ? s.tracks.find((t) => t.id === s.plan.savedId)?.markers : undefined) : null;
  const country = useCountry(src.points[0]?.lat, src.points[0]?.lon);
  const em = EMERGENCY[country];
  const viewTiming = useViewTiming();
  // Times for map and elevation profile – as in the app (planning: forecast from start time, tours: recording)
  const timing = useMemo<PrintTiming | null>(() => {
    if (source === 'plan') {
      if (!pred || !a || !s.plan.date || !s.plan.startTime) return null;
      const [h, mi] = s.plan.startTime.split(':').map(Number); const [y, mo, d] = s.plan.date.split('-').map(Number);
      const start = new Date(y, mo - 1, d, h, mi).getTime(), end = start + pred.total * 1000;
      const ticks: { d: number; label: string }[] = [];
      const first = new Date(start); first.setMinutes(0, 0, 0); first.setHours(first.getHours() + 1);
      for (let t = first.getTime(); t < end; t += 3600_000) {
        const target = (t - start) / 1000;
        let lo = 0, hi = a.cum[a.cum.length - 1];
        for (let k = 0; k < 28; k++) { const mid = (lo + hi) / 2; if (timeAtDistance(pred, mid) < target) lo = mid; else hi = mid; }
        ticks.push({ d: lo, label: clock(t) });
      }
      return { ticks, timeAt: (dd) => start + timeAtDistance(pred, dd) * 1000, start, end, predicted: true };
    }
    if (!viewTiming) return null;
    return { ticks: viewTiming.ticks, timeAt: viewTiming.timeAt, start: viewTiming.start, end: viewTiming.end, predicted: viewTiming.source !== 'gps' };
  }, [source, !!pred, viewTiming]); // eslint-disable-line react-hooks/exhaustive-deps

  const [format, setFormat] = useState<Format>('pdf');
  const [paper, setPaper] = useState<PaperId>('a4l');
  const [dpi, setDpi] = useState(200);
  // On paper the light winter map is easier to read than the dark default map.
  const [basemap, setBasemap] = useState<Basemap>(s.basemap === 'dark' ? 'light' : s.basemap);
  const [scale, setScale] = useState<'auto' | '25000' | '50000'>('auto');
  const [title, setTitle] = useState(src.name);
  const [subtitle, setSubtitle] = useState(a ? [src.date ? dateShort(src.date) : '', km(a.stats.distance), `↑ ${meters(a.stats.ascent)} ↓ ${meters(a.stats.descent)}`, pred ? `Gehzeit ca. ${dur(pred.total)}` : a.stats.movingTime ? `Gehzeit ${dur(a.stats.movingTime)}` : `DAV-Gehzeit ${dur(a.stats.dinTime)}`].filter(Boolean).join(' · ') : '');
  const [opts, setOpts] = useState({ legend: true, profile: true, emergency: true, grid: false, pitch3d: false, times: true });
  const [layers, setLayers] = useState<Partial<Record<LayerId, boolean>>>(() => Object.fromEntries(PRINT_LAYERS.map((l) => [l.id, s.layers[l.id]])));
  const [busy, setBusy] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ url: string; blob: Blob; name: string; info: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const isImage = format === 'pdf' || format === 'png' || format === 'jpg';
  const file = safeFileName(title || src.name);
  const exportMarkers: ExportMarker[] = src.markers.map((m) => ({ lat: m.lat, lon: m.lon, ele: m.ele, name: m.note || MARKER_TYPES[m.type].label, note: MARKER_TYPES[m.type].label }));
  const pts: TrackPoint[] = opts.times ? src.points : src.points.map((p) => ({ ...p, t: null }));

  const run = async () => {
    setErr(null); setPreview(null);
    if (!isImage) {
      if (format === 'gpx') downloadText(toGpx(title || src.name, pts, exportMarkers, src.isPlan), `${file}.gpx`, 'application/gpx+xml');
      if (format === 'kml') downloadText(toKml(title || src.name, pts, exportMarkers), `${file}.kml`, 'application/vnd.google-earth.kml+xml');
      if (format === 'geojson') downloadText(toGeoJSON(title || src.name, pts, exportMarkers), `${file}.geojson`, 'application/geo+json');
      toast({ kind: 'success', text: 'Datei wird heruntergeladen.' });
      return;
    }
    try {
      setBusy('Wird vorbereitet …');
      const usedTypes = [...new Set(src.markers.map((m) => m.type))];
      const r = await renderPrint({
        paper, dpi, basemap, scale: scale === 'auto' ? 'auto' : Number(scale), title, subtitle,
        legend: opts.legend, profile: opts.profile, emergency: opts.emergency, grid: opts.grid, pitch3d: opts.pitch3d, layers,
        points: src.points, color: source === 'plan' || src.isPlan ? '#0d9488' : '#2563eb', theme: 'light',
        graded: !(source === 'plan' || src.isPlan), timing,
        profileMarkers: src.markers.filter((m) => m.d != null).map((m) => ({ d: m.d, color: MARKER_TYPES[m.type].color })),
        emergencyText: `Notruf ${em.country}: ${em.numbers.map((n) => `${n.number} ${n.label}`).slice(0, 3).join(' · ')}`,
        markerLegend: usedTypes.map((t) => ({ color: MARKER_TYPES[t].color, label: MARKER_TYPES[t].label })),
      }, setBusy);
      setBusy('Datei wird erzeugt …');
      let blob: Blob;
      if (format === 'pdf') blob = await canvasToPdf(r.canvas, paper);
      else blob = await new Promise<Blob>((res, rej) => r.canvas.toBlob((b) => (b ? res(b) : rej(new Error('Bild konnte nicht erzeugt werden.'))), format === 'png' ? 'image/png' : 'image/jpeg', 0.92));
      const url = URL.createObjectURL(blob);
      const info = `${r.canvas.width} × ${r.canvas.height} px${PAPERS.find((p) => p.id === paper)?.mm ? ` · ${r.effectiveDpi} dpi` : ''}${r.scaleN ? ` · Maßstab ca. 1:${(Math.round(r.scaleN / 500) * 500).toLocaleString('de-DE')}` : ''} · ${(blob.size / 1024 / 1024).toLocaleString('de-DE', { maximumFractionDigits: 1 })} MB`;
      setPreview({ url, blob, name: `${file}.${format}`, info });
      if (r.reduced) toast({ kind: 'warn', text: 'Auflösung etwas reduziert (Gerätelimit).' });
    } catch (e) {
      setErr(friendlyError(e, 'Die Karte konnte nicht erzeugt werden. Bitte kleineres Format oder geringere Auflösung wählen.'));
    }
    setBusy(null);
  };

  if (!a) return <Modal title="Exportieren" onClose={s.closeDialog}><Alert kind="warn">Keine Route vorhanden, die exportiert werden kann.</Alert></Modal>;

  const check = (k: keyof typeof opts, label: string, help?: string) => (
    <label style={{ display: 'flex', gap: 10, alignItems: 'center', minHeight: 36, cursor: 'pointer' }}>
      <input type="checkbox" className="check" checked={opts[k]} onChange={(e) => setOpts({ ...opts, [k]: e.target.checked })} />
      <span style={{ flex: 1 }}>{label}</span>{help && <InfoTip><p>{help}</p></InfoTip>}
    </label>
  );

  return (
    <Modal wide title="Exportieren & drucken" onClose={() => { if (preview) URL.revokeObjectURL(preview.url); s.closeDialog(); }}
      footer={<>
        {preview && <span className="small muted" style={{ marginRight: 'auto', alignSelf: 'center' }}>{preview.info}</span>}
        <button type="button" className="btn" onClick={s.closeDialog}>Schließen</button>
        {preview
          ? <button type="button" className="btn primary" onClick={() => downloadBlob(preview.blob, preview.name)}><Download size={18} /> Herunterladen</button>
          : <button type="button" className="btn primary" onClick={run} disabled={!!busy}>{busy ? <><Spinner size={16} /> {busy}</> : isImage ? <><MapIcon size={18} /> Karte erstellen</> : <><Download size={18} /> Herunterladen</>}</button>}
      </>}>
      <div>
        <div className="label" style={{ marginBottom: 6 }}>Format</div>
        <Seg label="Format" value={format} onChange={(f) => { setFormat(f); setPreview(null); }} options={[{ id: 'pdf', label: 'PDF' }, { id: 'png', label: 'PNG' }, { id: 'jpg', label: 'JPG' }, { id: 'gpx', label: 'GPX' }, { id: 'kml', label: 'KML' }, { id: 'geojson', label: 'GeoJSON' }]} />
        <p className="small muted" style={{ margin: '6px 0 0' }}>
          {isImage ? <><ImageIcon size={13} /> Druckfertige Karte mit Titel, Legende, Maßstab, Höhenprofil und Notrufnummern.</> : <><FileText size={13} /> {format === 'gpx' ? 'Für GPS-Geräte, Uhren, komoot, alpenvereinaktiv.' : format === 'kml' ? 'Für Google Earth.' : 'Für GIS-Programme und Entwickler.'}</>}
        </p>
      </div>

      {isImage ? (
        <div style={{ display: 'grid', gridTemplateColumns: preview ? 'minmax(0,1fr) minmax(0,1fr)' : '1fr', gap: 18 }} className="export-grid">
          <div style={{ display: 'grid', gap: 12, alignContent: 'start' }}>
            <div className="grid2">
              <label className="field"><span>Größe</span>
                <select className="input" value={paper} onChange={(e) => { setPaper(e.target.value as PaperId); setPreview(null); }}>{PAPERS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select>
              </label>
              {PAPERS.find((p) => p.id === paper)?.mm ? (
                <label className="field"><span>Auflösung <InfoTip><p>150 dpi für den Heimdrucker und schnelle Erstellung, 300 dpi für Druckerei-Qualität (größere Datei, braucht mehr Speicher).</p></InfoTip></span>
                  <select className="input" value={dpi} onChange={(e) => { setDpi(Number(e.target.value)); setPreview(null); }}><option value={150}>150 dpi (Standard)</option><option value={200}>200 dpi (gut)</option><option value={300}>300 dpi (Druckerei)</option></select>
                </label>
              ) : <div />}
              <label className="field"><span>Kartenstil</span>
                <select className="input" value={basemap} onChange={(e) => { setBasemap(e.target.value as Basemap); setPreview(null); }}><option value="light">Hell</option><option value="dark">Dunkel</option><option value="winter">Winter</option><option value="standard">Sommer</option><option value="satellite">Satellit</option><option value="aerial">Luftbild Bayern</option></select>
              </label>
              <label className="field"><span>Maßstab <InfoTip><p>„Einpassen“ zeigt die ganze Tour. Feste Maßstäbe wie auf Wanderkarten (1:25.000). Bei langen Touren passt dann evtl. nicht alles aufs Blatt.</p></InfoTip></span>
                <select className="input" value={scale} onChange={(e) => { setScale(e.target.value as typeof scale); setPreview(null); }} disabled={!PAPERS.find((p) => p.id === paper)?.mm}><option value="auto">Tour einpassen</option><option value="25000">1:25.000</option><option value="50000">1:50.000</option></select>
              </label>
            </div>
            <label className="field"><span>Titel</span><input className="input" value={title} maxLength={80} onChange={(e) => { setTitle(e.target.value); setPreview(null); }} /></label>
            <label className="field"><span>Untertitel</span><input className="input" value={subtitle} maxLength={140} onChange={(e) => { setSubtitle(e.target.value); setPreview(null); }} /></label>
            <div style={{ display: 'grid' }} onChange={() => setPreview(null)}>
              {check('legend', 'Legende')}
              {check('profile', 'Höhenprofil')}
              {check('emergency', `Notrufnummern (${em.country})`, 'Druckt die Notrufnummern des Landes am Startpunkt in die Fußzeile.')}
              {check('grid', 'Kilometergitter', 'Hilfslinien im Abstand von 1–5 km zur Orientierung und Entfernungsschätzung.')}
              {check('pitch3d', '3D-Perspektive', 'Schräge Ansicht mit Gelände. Schön als Bild, aber ohne Maßstab und Nordpfeil.')}
            </div>
            <div>
              <div className="label" style={{ margin: '4px 0 6px', display: 'flex', alignItems: 'center', gap: 6 }}>Kartenebenen <InfoTip><p>Was auf der Karte zu sehen sein soll. Die Legende unter der Karte erklärt nur die Ebenen, die im Ausschnitt tatsächlich vorkommen.</p></InfoTip></div>
              <div className="export-layers" onChange={() => setPreview(null)}>
                {PRINT_LAYERS.map((l) => (
                  <label key={l.id}>
                    <input type="checkbox" className="check" checked={!!layers[l.id]} onChange={(e) => setLayers({ ...layers, [l.id]: e.target.checked })} />
                    <span>{l.label}</span>
                  </label>
                ))}
              </div>
            </div>
          </div>
          {preview && (
            <div style={{ display: 'grid', gap: 8, alignContent: 'start' }}>
              <div className="label">Vorschau</div>
              {format === 'pdf'
                ? <div className="card" style={{ display: 'grid', placeItems: 'center', minHeight: 200 }}><FileText size={42} /><span className="small">PDF bereit</span></div>
                : <img src={preview.url} alt="Vorschau der exportierten Karte" style={{ width: '100%', borderRadius: 4, border: '1px solid var(--line)' }} />}
              <button type="button" className="btn sm" onClick={() => setPreview(null)}>Einstellungen ändern</button>
            </div>
          )}
        </div>
      ) : (
        <div style={{ display: 'grid', gap: 8 }}>
          <label className="field"><span>Name</span><input className="input" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} /></label>
          {check('times', 'Zeitstempel mitexportieren', 'Ausschalten, wenn du nicht teilen möchtest, wann du unterwegs warst.')}
          <p className="small muted" style={{ margin: 0 }}>{src.points.length.toLocaleString('de-DE')} Punkte{src.markers.length ? ` · ${src.markers.length} Markierungen als Wegpunkte` : ''}.</p>
        </div>
      )}
      {err && <Alert kind="danger">{err}</Alert>}
    </Modal>
  );
}
