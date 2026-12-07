import { formatLV95 } from '../../lib/swiss';
import { Fragment, useEffect, useState } from 'react';
import { Copy, LocateFixed, Phone, Navigation } from 'lucide-react';
import { Modal, Alert, Spinner, InfoTip } from '../ui';
import { useApp, toast } from '../../store/app';
import { EMERGENCY, EMERGENCY_KINDS, nearestEmergency } from '../../services/places';
import { useCountry } from '../../hooks';
import { formatCoord, formatDMS, toUTM } from '../../lib/geo';
import { elevationAt } from '../../lib/dem';
import { km, meters } from '../../lib/format';

type Pos = { lat: number; lon: number; acc?: number; ele?: number | null; source: 'gps' | 'map' };

const W_QUESTIONS = [
  ['Wo?', 'Standort: Koordinaten oben vorlesen, Gipfel/Weg/Hütte in der Nähe nennen.'],
  ['Was?', 'Was ist passiert? (Sturz, Lawine, Erschöpfung, Verirrt …)'],
  ['Wie viele?', 'Anzahl Verletzte bzw. Betroffene.'],
  ['Welche?', 'Art der Verletzungen, Bewusstsein, Atmung.'],
  ['Warten!', 'Auf Rückfragen warten – nicht selbst auflegen. Handy danach eingeschaltet lassen.'],
] as const;

export function EmergencyDialog({ lat, lon }: { lat?: number; lon?: number }) {
  const close = useApp((s) => s.closeDialog);
  const focus = useApp((s) => s.focus);
  const [pos, setPos] = useState<Pos | null>(lat != null && lon != null ? { lat, lon, source: 'map' } : null);
  const [locating, setLocating] = useState(false);
  const [geoErr, setGeoErr] = useState<string | null>(null);
  const [near, setNear] = useState<Awaited<ReturnType<typeof nearestEmergency>> | null>(null);

  const locate = () => {
    if (!('geolocation' in navigator)) { setGeoErr('Dein Browser kann den Standort nicht bestimmen.'); return; }
    setLocating(true); setGeoErr(null);
    navigator.geolocation.getCurrentPosition(
      (p) => { setPos({ lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, ele: p.coords.altitude, source: 'gps' }); setLocating(false); },
      (e) => {
        setLocating(false);
        setGeoErr(e.code === e.PERMISSION_DENIED ? 'Standortzugriff wurde verweigert. Du kannst ihn in den Browser-Einstellungen erlauben.' : e.code === e.TIMEOUT ? 'Standort konnte nicht rechtzeitig bestimmt werden. Unter freiem Himmel klappt es besser.' : 'Standort ist gerade nicht verfügbar.');
      },
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 30000 },
    );
  };

  useEffect(() => { if (lat == null) locate(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const p = pos ?? { lat: focus.lat, lon: focus.lon, source: 'map' as const };
  const country = useCountry(p.lat, p.lon);
  useEffect(() => {
    let alive = true;
    nearestEmergency(p.lat, p.lon, ['bergwacht', 'klinik', 'heli', 'feuerwehr'], 12)
      .then((list) => {
        if (!alive) return;
        const out: typeof list = [];
        for (const k of ['bergwacht', 'klinik', 'heli', 'feuerwehr'] as const) out.push(...list.filter((x) => x.kind === k).slice(0, k === 'klinik' ? 2 : 1));
        setNear(out);
      })
      .catch(() => alive && setNear([]));
    if (pos && pos.ele == null) elevationAt(p.lat, p.lon).then((ele) => alive && setPos((x) => (x && x.lat === p.lat ? { ...x, ele } : x))).catch(() => {});
    return () => { alive = false; };
  }, [p.lat, p.lon]); // eslint-disable-line react-hooks/exhaustive-deps

  const em = EMERGENCY[country];
  const swiss = country === 'CH' || country === 'LI';
  const coordText = `${formatCoord(p.lat, p.lon)} (${formatDMS(p.lat, p.lon)}, ${swiss ? `LV95 ${formatLV95(p.lat, p.lon)}` : `UTM ${toUTM(p.lat, p.lon)}`})`;
  const copy = async () => {
    try { await navigator.clipboard.writeText(coordText); toast({ kind: 'success', text: 'Koordinaten kopiert.' }); } catch { toast({ kind: 'error', text: 'Kopieren nicht möglich – bitte Koordinaten markieren und kopieren.' }); }
  };
  const share = async () => {
    const text = `NOTFALL – mein Standort: ${coordText} https://www.openstreetmap.org/?mlat=${p.lat.toFixed(5)}&mlon=${p.lon.toFixed(5)}#map=15/${p.lat.toFixed(5)}/${p.lon.toFixed(5)}`;
    if (navigator.share) await navigator.share({ title: 'Mein Standort', text }).catch(() => {});
    else { await navigator.clipboard.writeText(text).catch(() => {}); toast({ kind: 'success', text: 'Standort-Text kopiert.' }); }
  };

  return (
    <Modal title={<span style={{ display: 'flex', alignItems: 'center', gap: 8 }}><Phone size={20} color="var(--danger)" /> Notfall · {em.country}</span>} onClose={close}>
      <div className="sos-numbers">
        {em.numbers.map((n) => (
          <a key={n.number} className={`sos-num${n.primary ? ' primary' : ''}`} href={`tel:${n.number.replace(/\s/g, '')}`}>
            <b>{n.number}</b>
            <span><span style={{ display: 'block', fontWeight: 600 }}>{n.label}</span>{n.note && <span className="small" style={{ opacity: 0.85 }}>{n.note}</span>}</span>
          </a>
        ))}
        {country !== 'DE' && <p className="small muted" style={{ margin: 0 }}>Die <b>112</b> funktioniert in ganz Europa – auch ohne SIM-Guthaben und in jedem verfügbaren Netz.</p>}
      </div>

      <div className="card" style={{ display: 'grid', gap: 8 }}>
        <div className="pane-head"><LocateFixed size={18} /><b style={{ flex: 1 }}>{pos?.source === 'gps' ? 'Dein Standort' : 'Kartenposition'}</b>
          <InfoTip><p>Lies der Leitstelle die Koordinaten vor. Dezimalgrad (z. B. 47.41, 10.28) versteht jede Leitstelle; UTM nutzen Bergwacht und Bergrettung, in der Schweiz fragt die Rega nach den Schweizer Landeskoordinaten (LV95).</p></InfoTip>
        </div>
        <div className="coord-box" aria-live="polite">
          <span><b>{formatCoord(p.lat, p.lon)}</b></span>
          <span>{formatDMS(p.lat, p.lon)}</span>
          {swiss ? <span>CH-Koordinaten {formatLV95(p.lat, p.lon)}</span> : <span>UTM {toUTM(p.lat, p.lon)}</span>}
          <span className="small muted" style={{ fontFamily: 'inherit' }}>
            {pos?.ele != null && `Höhe ca. ${meters(pos.ele)} · `}
            {pos?.source === 'gps' ? `GPS, Genauigkeit ± ${meters(pos.acc ?? null)}` : 'Kartenmitte bzw. gewählter Punkt – nicht dein GPS-Standort'}
          </span>
        </div>
        {geoErr && <Alert kind="warn">{geoErr}</Alert>}
        <div className="toolbar">
          <button type="button" className="btn sm" onClick={locate} disabled={locating}>{locating ? <Spinner size={15} /> : <LocateFixed size={16} />} {pos?.source === 'gps' ? 'Aktualisieren' : 'GPS-Standort'}</button>
          <button type="button" className="btn sm" onClick={copy}><Copy size={16} /> Kopieren</button>
          <button type="button" className="btn sm" onClick={share}><Navigation size={16} /> Teilen</button>
        </div>
      </div>

      <div>
        <div className="sec-title">Notruf absetzen – die 5 W</div>
        <dl className="dl" style={{ margin: 0 }}>
          {W_QUESTIONS.map(([q, a]) => <Fragment key={q}><dt><b>{q}</b></dt><dd style={{ textAlign: 'left' }}>{a}</dd></Fragment>)}
        </dl>
      </div>

      <div>
        <div className="sec-title">In der Nähe <span className="muted small">(Luftlinie, OpenStreetMap)</span></div>
        {near === null ? <Spinner /> : near.length === 0 ? <p className="small muted">Keine Einträge im Umkreis bekannt.</p> : (
          <ul style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 4, fontSize: 14 }}>
            {near.map((n, i) => (
              <li key={i}>
                <span style={{ color: EMERGENCY_KINDS[n.kind].color, fontWeight: 650 }}>{EMERGENCY_KINDS[n.kind].label}</span>: {n.name}{n.er ? ' (Notaufnahme)' : ''} <span className="muted nowrap">· {km(n.dist)}</span>
                {n.phone && <> · <a href={`tel:${n.phone.replace(/[^\d+]/g, '')}`}>{n.phone}</a></>}
              </li>
            ))}
          </ul>
        )}
        <p className="small muted" style={{ marginBottom: 0 }}>Im Notfall immer zuerst die Notrufnummer wählen – nicht die Wache direkt. Die Leitstelle alarmiert Bergwacht und Hubschrauber.</p>
      </div>

      <details>
        <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Alpines Notsignal</summary>
        <p className="small" style={{ marginBottom: 0 }}>6× pro Minute ein Zeichen geben (Rufen, Pfeifen, Licht), dann 1 Minute Pause, wiederholen. Antwort: 3× pro Minute. Für den Hubschrauber: beide Arme hoch (Y = „Yes, wir brauchen Hilfe“), ein Arm hoch, einer schräg runter (N = „No“).</p>
      </details>
    </Modal>
  );
}
