// Offline-Karten: Ausschnitt (aktuelle Ansicht oder Route) herunterladen, gespeicherte Gebiete verwalten.
import { useEffect, useRef, useState } from 'react';
import { Download, Trash2, MapPin, CloudOff } from 'lucide-react';
import { Modal, Alert, Spinner } from '../ui';
import { useApp, toast } from '../../store/app';
import { getMap, flyToBounds } from '../../map/controller';
import { num, dateShort } from '../../lib/format';
import {
  planArea, saveArea, deleteArea, listAreas, offlineSupported, offlineReady, storageEstimate, MAX_TILES,
  type AreaPlan, type BBox, type OfflineArea, type Progress,
} from '../../services/offline';

const mb = (b: number) => `${num(b / 1e6, b < 1e7 ? 1 : 0)} MB`;

function viewBBox(): BBox | null {
  const m = getMap();
  if (!m) return null;
  const b = m.getBounds();
  return [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
}

export function OfflineDialog({ bbox: given, name: givenName }: { bbox?: BBox; name?: string }) {
  const close = useApp((s) => s.closeDialog);
  const trailsOn = useApp((s) => s.layers.trails);
  const [bbox] = useState<BBox | null>(() => given ?? viewBBox());
  const [name, setName] = useState(givenName ?? 'Kartenausschnitt');
  const [overlay, setOverlay] = useState(trailsOn);
  const [plan, setPlan] = useState<AreaPlan | null>(null);
  const [prog, setProg] = useState<Progress | null>(null);
  const [areas, setAreas] = useState<OfflineArea[]>(listAreas);
  const [store, setStore] = useState<{ usage: number; quota: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const ctrl = useRef<AbortController | null>(null);
  const busy = !!prog;

  useEffect(() => {
    if (!bbox || !offlineSupported()) return;
    let alive = true;
    setPlan(null);
    planArea(bbox, { trailsOverlay: overlay }).then((p) => alive && setPlan(p)).catch((e) => alive && setErr(String(e)));
    return () => { alive = false; };
  }, [bbox, overlay]);
  useEffect(() => {
    void storageEstimate().then(setStore);
    const on = () => { setAreas(listAreas()); void storageEstimate().then(setStore); };
    window.addEventListener('firno:offline-areas', on);
    return () => { window.removeEventListener('firno:offline-areas', on); ctrl.current?.abort(); };
  }, []);

  const tooBig = !!plan && plan.urls.length > MAX_TILES;
  const start = async () => {
    if (!plan || !bbox) return;
    setErr(null);
    ctrl.current = new AbortController();
    setProg({ done: 0, total: plan.urls.length, bytes: 0, failed: 0 });
    try {
      const a = await saveArea(name.trim() || 'Kartenausschnitt', bbox, plan, setProg, ctrl.current.signal);
      toast({ kind: a.failed ? 'warn' : 'success', text: a.failed ? `„${a.name}“ gespeichert, ${a.failed} Kacheln fehlen (Netz?). Später erneut speichern ergänzt sie.` : `„${a.name}“ ist offline verfügbar (${mb(a.bytes)}).` });
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setErr('Speichern fehlgeschlagen – ist genug Speicherplatz frei?');
    }
    setProg(null);
  };

  if (!offlineSupported()) {
    return <Modal title="Offline-Karten" onClose={close}><Alert kind="info">Dieser Browser kann keine Karten offline speichern.</Alert></Modal>;
  }

  return (
    <Modal title="Offline-Karten" onClose={() => { if (!busy) close(); }}
      footer={busy
        ? <>
            <div className="imp-progress" aria-live="polite"><i style={{ width: `${(prog.done / Math.max(1, prog.total)) * 100}%` }} /><span>{num((prog.done / Math.max(1, prog.total)) * 100)} % · {mb(prog.bytes)}</span></div>
            <button type="button" className="btn" onClick={() => ctrl.current?.abort()}>Abbrechen</button>
          </>
        : <>
            <button type="button" className="btn" onClick={close}>Schließen</button>
            <button type="button" className="btn primary" disabled={!plan || tooBig || !bbox} onClick={start}>{!plan && bbox ? <Spinner size={16} /> : <Download size={16} />} Herunterladen</button>
          </>}>
      {!offlineReady() && <Alert kind="info">Offline-Betrieb wird beim ersten Besuch eingerichtet. Lade die Seite einmal neu, bevor du ein Gebiet speicherst.</Alert>}
      <p className="small muted" style={{ margin: 0 }}>
        Speichert Karte, Gelände (Relief, Hangneigung, Lawinen-Check), Höhenlinien und Beschriftungen des Ausschnitts auf diesem Gerät. Lawinenbericht, Wetter und deine Touren sind offline im zuletzt geladenen Stand verfügbar. Luftbilder werden nicht gespeichert.
      </p>
      <label className="field"><span>Name</span>
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} disabled={busy} maxLength={60} />
      </label>
      <label style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 14 }}><input type="checkbox" className="check" checked={overlay} onChange={(e) => setOverlay(e.target.checked)} disabled={busy} /> Wanderweg-Overlay außerhalb des Allgäus mitnehmen</label>
      {plan && <div className="small">{num(plan.urls.length)} Dateien, etwa {mb(plan.estBytes)}{store ? ` · belegt: ${mb(store.usage)} von ${mb(store.quota)}` : ''}</div>}
      {tooBig && <Alert kind="warn">Der Ausschnitt ist zu groß. Bitte näher heranzoomen (bis etwa 40 × 40 km).</Alert>}
      {err && <Alert kind="danger">{err}</Alert>}

      {areas.length > 0 && (
        <div>
          <div className="label" style={{ margin: '8px 0 6px' }}>Gespeicherte Gebiete</div>
          <div className="offline-list" role="list">
            {areas.map((a) => (
              <div key={a.id} role="listitem" className="offline-item">
                <CloudOff size={16} aria-hidden="true" />
                <div className="offline-item-text"><b>{a.name}</b><span className="small muted">{dateShort(a.date)} · {mb(a.bytes)}{a.failed ? ` · ${a.failed} fehlen` : ''}</span></div>
                <button type="button" className="btn ghost icon sm" aria-label={`${a.name} auf der Karte zeigen`} title="Auf der Karte zeigen" onClick={() => { flyToBounds(a.bbox); close(); }}><MapPin size={16} /></button>
                <button type="button" className="btn ghost icon sm" aria-label={`${a.name} löschen`} title="Löschen" disabled={busy}
                  onClick={() => void deleteArea(a.id).then(() => toast({ kind: 'info', text: `„${a.name}“ gelöscht.` }))}><Trash2 size={16} /></button>
              </div>
            ))}
          </div>
        </div>
      )}
    </Modal>
  );
}
