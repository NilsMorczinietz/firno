// Pauses of a plan: share of short stops (learned or by hand) and rests at a place with a fixed duration.

import { useMemo } from 'react';
import { Plus, X, Coffee } from 'lucide-react';
import type { Analysis } from '../lib/analysis';
import { nearestAlong } from '../lib/geo';
import type { Model, Prediction } from '../lib/model';
import { PAUSE_RATIOS, REST_MINUTES, highestIndex, markerLabel, newRestId, type PlanRest } from '../lib/pauses';
import { MARKER_TYPES, type Marker } from '../services/db';
import { dur, pct } from '../lib/format';
import { InfoTip } from './ui';

/** Marker types that suggest a rest, in order of preference */
const REST_TYPES: Marker['type'][] = ['huette', 'pause', 'aussicht'];

const ratioLabel = (r: number | null, m: Model, withRests: boolean) => {
  if (r != null) return r === 0 ? 'Keine' : pct(r);
  const auto = withRests ? m.shortPauseRatio : m.pauseRatio;
  const n = withRests ? m.shortPauseTracks : m.pauseTracks;
  return `Automatisch: ${pct(auto)} ${n ? `(aus ${n} ${n === 1 ? 'Tour' : 'Touren'})` : '(Standardwert)'}`;
};

export function PauseEditor({ a, model, pred, pauseRatio, rests, markers, onChange }: {
  a: Analysis; model: Model; pred: Prediction;
  pauseRatio: number | null; rests: PlanRest[]; markers: Marker[];
  onChange: (patch: { pauseRatio?: number | null; rests?: PlanRest[] }) => void;
}) {
  const length = a.cum[a.cum.length - 1] ?? 0;
  const top = highestIndex(a);
  // Markers close enough to the route to place a rest
  const onRoute = useMemo(() => markers.filter((m) => nearestAlong(a.points, a.cum, m).dist <= 300), [markers, a]);

  const setRest = (id: string, next: PlanRest) => onChange({ rests: rests.map((r) => (r.id === id ? next : r)) });
  const add = () => {
    const usedMarkers = new Set(rests.flatMap((r) => (r.at === 'marker' ? [r.markerId] : [])));
    const m = REST_TYPES.map((t) => onRoute.find((x) => x.type === t && !usedMarkers.has(x.id))).find(Boolean);
    const id = newRestId();
    const r: PlanRest = top != null && !rests.some((x) => x.at === 'top') ? { id, at: 'top', min: 30 }
      : m ? { id, at: 'marker', markerId: m.id, min: m.type === 'huette' ? 45 : 20 }
        : { id, at: 'km', d: Math.round(length / 200) * 100, min: 20 };
    onChange({ rests: [...rests, r] });
  };
  const place = (r: PlanRest, v: string) => {
    if (v === 'top') setRest(r.id, { id: r.id, at: 'top', min: r.min });
    else if (v.startsWith('m:')) setRest(r.id, { id: r.id, at: 'marker', markerId: v.slice(2), min: r.min });
    else setRest(r.id, { id: r.id, at: 'km', d: r.at === 'km' ? r.d : Math.round(length / 200) * 100, min: r.min });
  };
  const placeValue = (r: PlanRest) => (r.at === 'top' ? 'top' : r.at === 'marker' ? `m:${r.markerId}` : 'km');
  const missing = (r: PlanRest) => (r.at === 'marker' && !onRoute.some((m) => m.id === r.markerId)) || (r.at === 'top' && top == null);

  return (
    <div className="pause-box">
      <div className="label">Pausen <InfoTip label="Wie rechnet firno Pausen?">
        <p><b>Pausen unterwegs</b> sind kurze Stopps zum Trinken, Fotografieren, Anziehen oder Orientieren. firno rechnet sie als Anteil der Gehzeit. <b>Automatisch</b> lernt firno den Anteil aus deinen hochgeladenen Touren (ohne eigene Touren 12 %, mit Rast 6 %).</p>
        <p><b>Rasten</b> sind längere Pausen ab 10 Minuten, z. B. am Gipfel oder in der Hütte. Plane sie mit Ort und Dauer ein, dann stimmen auch die Uhrzeiten danach.</p>
        <p>Ohne eingeplante Rast enthält der automatische Anteil im Schnitt auch deine üblichen Rasten. Sobald du eine Rast einplanst, zählen automatisch nur noch die kurzen Stopps, damit nichts doppelt gerechnet wird.</p>
        <p>Rastplätze und Hütten, die du auf einem gespeicherten Plan markierst, kannst du als Ort wählen.</p>
      </InfoTip></div>
      <label className="field"><span>Pausen unterwegs</span>
        <select className="input" value={pauseRatio == null ? 'auto' : String(pauseRatio)} onChange={(e) => onChange({ pauseRatio: e.target.value === 'auto' ? null : Number(e.target.value) })}>
          {PAUSE_RATIOS.map((r) => <option key={String(r)} value={r == null ? 'auto' : String(r)}>{ratioLabel(r, model, rests.length > 0)}</option>)}
        </select>
      </label>

      {rests.length > 0 && (
        <ul className="rest-list" aria-label="Eingeplante Rasten">
          {rests.map((r, i) => (
            <li key={r.id} className="rest-row">
              <Coffee size={16} aria-hidden="true" className="rest-ico" />
              <select className="input" aria-label={`Ort der ${i + 1}. Rast`} value={placeValue(r)} onChange={(e) => place(r, e.target.value)}>
                {(top != null || r.at === 'top') && <option value="top">Höchster Punkt</option>}
                {onRoute.map((m) => <option key={m.id} value={`m:${m.id}`}>{MARKER_TYPES[m.type]?.label}: {markerLabel(m)}</option>)}
                {r.at === 'marker' && !onRoute.some((m) => m.id === r.markerId) && <option value={`m:${r.markerId}`}>Markierung nicht mehr an der Route</option>}
                <option value="km">Bei Kilometer …</option>
              </select>
              <select className="input rest-min" aria-label={`Dauer der ${i + 1}. Rast`} value={r.min} onChange={(e) => setRest(r.id, { ...r, min: Number(e.target.value) })}>
                {[...new Set([...REST_MINUTES, r.min])].sort((x, y) => x - y).map((m) => <option key={m} value={m}>{dur(m * 60)}</option>)}
              </select>
              <button type="button" className="btn icon sm ghost" aria-label={`${i + 1}. Rast entfernen`} title="Rast entfernen" onClick={() => onChange({ rests: rests.filter((x) => x.id !== r.id) })}><X size={16} /></button>
              {r.at === 'km' && (
                <label className="rest-km small">bei km
                  {/* uncontrolled, so the field can be cleared while typing */}
                  <input className="input" type="number" inputMode="decimal" min={0} max={Math.ceil(length / 100) / 10} step={0.1} aria-label={`Kilometer der ${i + 1}. Rast`}
                    defaultValue={Math.round(r.d / 100) / 10} onChange={(e) => { const v = e.target.valueAsNumber; if (Number.isFinite(v)) setRest(r.id, { ...r, d: Math.max(0, Math.min(length, v * 1000)) }); }} />
                  <span className="muted">von {(length / 1000).toLocaleString('de-DE', { maximumFractionDigits: 1 })} km</span>
                </label>
              )}
              {missing(r) && <span className="small rest-note">Wird nicht berechnet, weil der Ort nicht an der Route liegt.</span>}
            </li>
          ))}
        </ul>
      )}
      <button type="button" className="btn ghost sm" style={{ justifySelf: 'start' }} onClick={add} disabled={rests.length >= 8}><Plus size={16} /> Rast einplanen</button>
      <p className="small muted" style={{ margin: 0 }}>
        {pred.rest > 0
          ? <>Unterwegs {dur(pred.shortPause)} ({pct(pred.ratio)} der Gehzeit) + Rasten {dur(pred.rest)} = <b>{dur(pred.pause)}</b> Pausen</>
          : <>{dur(pred.pause)} Pausen ({pct(pred.ratio)} der Gehzeit von {dur(pred.moving)})</>}
      </p>
    </div>
  );
}
