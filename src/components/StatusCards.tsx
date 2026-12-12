import { useEffect, useRef, useState } from 'react';
import { Check, TriangleAlert, ShieldAlert, Sunrise, Sunset, ExternalLink } from 'lucide-react';
import { useApp } from '../store/app';
import { alertsAt, type Alert as WxAlert, type AlertSource } from '../services/weather';
import { regionAt, bulletinFor, DANGER, PROBLEMS } from '../services/avalanche';
import { sunTimes } from '../lib/sun';
import { clock, dur } from '../lib/format';
import { DangerBadge, Modal } from './ui';
import { friendlyError } from '../lib/net';

const SEV_COLOR = ['#9aa0a6', '#ffd43b', '#ff922b', '#f03e3e', '#ae3ec9'];
/** DWD events arrive in upper case („LEICHTER SCHNEEFALL“) → readable casing. */
function eventTitle(e: string) {
  const small = new Set(['und', 'vor', 'mit', 'in', 'oder', 'bis', 'im']);
  return e.replace(/^(amtliche\s+)?(unwetter)?warnung vor\s+/i, '').toLowerCase().split(/\s+/).map((w, i) => (i > 0 && small.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(' ');
}

const SEV_LABEL = ['', 'Wetterwarnung', 'Markante Wetterwarnung', 'Unwetterwarnung', 'Extreme Unwetterwarnung'];
const MA_COLOR = ['', 'gelb', 'orange', 'rot'];

export function useFocusInfo() {
  const focus = useApp((s) => s.focus);
  const report = useApp((s) => s.avalanche);
  const [alerts, setAlerts] = useState<{ list: WxAlert[]; place: string | null; source: AlertSource } | null>(null);
  const [alertErr, setAlertErr] = useState<string | null>(null);
  const [region, setRegion] = useState<{ id: string; name: string } | null>(null);
  useEffect(() => {
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      alertsAt(focus.lat, focus.lon, ctrl.signal).then((r) => { setAlerts({ list: r.alerts, place: r.place, source: r.source }); setAlertErr(null); }).catch((e) => { if (!ctrl.signal.aborted) setAlertErr(friendlyError(e)); });
      regionAt(focus.lat, focus.lon).then(setRegion).catch(() => setRegion(null));
    }, 400);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [focus.lat.toFixed(2), focus.lon.toFixed(2)]); // eslint-disable-line react-hooks/exhaustive-deps
  const bulletin = region ? bulletinFor(report, region.id) : null;
  const sun = sunTimes(focus.lat, focus.lon);
  return { alerts, alertErr, region, bulletin, sun, report };
}

export function AlertsModal({ alerts, place, source, onClose }: { alerts: WxAlert[]; place: string | null; source: AlertSource; onClose: () => void }) {
  return (
    <Modal title={`Wetterwarnungen${place ? ` · ${place}` : ''}`} onClose={onClose} footer={<a className="btn" href={source.url} target="_blank" rel="noopener noreferrer">Zu {source.short} <ExternalLink size={16} /></a>}>
      {alerts.map((a) => (
        <div key={a.id} className="card" style={{ display: 'grid', gap: 6, borderLeft: `5px solid ${SEV_COLOR[a.level]}` }}>
          <div className="small muted">{source.via ? `Warnstufe ${MA_COLOR[a.level] ?? a.level} (MeteoAlarm)` : `${SEV_LABEL[a.level]} · Stufe ${a.level}/4`}</div>
          <h3 style={{ fontSize: 16 }}>{a.headline}</h3>
          <div className="small"><b>{new Date(a.onset).toLocaleString('de-DE', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</b>{a.expires ? <> bis <b>{new Date(a.expires).toLocaleString('de-DE', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</b></> : null}</div>
          <p style={{ margin: 0, whiteSpace: 'pre-line' }}>{a.description}</p>
          {a.instruction && <p className="small" style={{ margin: 0, whiteSpace: 'pre-line' }}><b>Empfehlung:</b> {a.instruction}</p>}
          {a.issued && <div className="small muted">Ausgegeben von {source.name}: {new Date(a.issued).toLocaleString('de-DE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</div>}
        </div>
      ))}
      {source.via ? (
        <p className="small muted" style={{ margin: 0 }}>Amtliche Warnungen von {source.name} über <a href="https://www.meteoalarm.org" target="_blank" rel="noopener noreferrer">MeteoAlarm (EUMETNET)</a>, für die Warnregion in der Kartenmitte. Zeitliche Verzögerungen gegenüber meteoalarm.org sind möglich. Die aktuellsten Warnungen der Wetterdienste stehen auf <a href="https://www.meteoalarm.org" target="_blank" rel="noopener noreferrer">www.meteoalarm.org</a>.</p>
      ) : <p className="small muted" style={{ margin: 0 }}>Amtliche Warnungen: {source.short === 'DWD' ? 'Deutscher Wetterdienst über Bright Sky, für den Landkreis in der Kartenmitte' : `${source.name}, für die Gemeinde in der Kartenmitte`}.</p>}
    </Modal>
  );
}

function CardSkeleton({ label }: { label: string }) {
  return (
    <div className="scard-skel" role="status" aria-label={label}>
      <span className="skel" /><span className="skel" style={{ height: 12, width: '70%' }} /><span className="skel" style={{ height: 10, width: '45%' }} />
    </div>
  );
}

export function StatusCards() {
  // Phones: the chips may wrap to a second row; elements below them (first-run note) read the height from --chips-h
  const chipsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = chipsRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const root = document.documentElement.style;
    const ro = new ResizeObserver(() => root.setProperty('--chips-h', `${Math.ceil(el.offsetHeight)}px`));
    ro.observe(el);
    return () => { ro.disconnect(); root.removeProperty('--chips-h'); };
  }, []);
  const { alerts, alertErr, region, bulletin, sun, report } = useFocusInfo();
  const openDialog = useApp((s) => s.openDialog);
  const avErr = useApp((s) => s.avalancheError);
  const [showAlerts, setShowAlerts] = useState(false);
  const top = alerts?.list[0];
  const now = Date.now();
  const daylightLeft = sun.sunset.getTime() - now;

  // bulletins loaded from storage while offline may have expired
  const expired = !!bulletin && Date.parse(bulletin.validTo) < Date.now();
  const problems = bulletin ? [...new Set(bulletin.problems.map((p) => PROBLEMS[p.type]?.label ?? p.type))].join(', ') : '';

  const avalanche = bulletin ? (
    <button type="button" className="scard" onClick={() => openDialog({ type: 'avalanche', regionId: bulletin.regionId })} aria-label={`Lawinengefahr Stufe ${bulletin.maxLevel}, ${bulletin.regionName}. Details anzeigen`}>
      <span className="ring" style={{ borderColor: DANGER[bulletin.maxLevel].color }}><DangerBadge level={bulletin.maxLevel} size={24} /></span>
      <h4>Lawinengefahr {DANGER[bulletin.maxLevel].label}{expired ? ' · abgelaufen' : ''}</h4>
      <p>{expired ? `Bericht bis ${clock(new Date(bulletin.validTo))} Uhr, nicht mehr gültig` : `${bulletin.regionName}${problems ? ` · ${problems}` : ''}`}</p>
    </button>
  ) : region && report ? (
    <div className="scard"><span className="ring" style={{ borderColor: 'var(--line-2)' }}><ShieldAlert size={18} /></span><h4>Kein Lawinenbericht</h4><p>{region.name}</p></div>
  ) : avErr ? <div className="scard"><span className="ring" style={{ borderColor: 'var(--line-2)' }}><ShieldAlert size={18} /></span><h4>Lawinenbericht</h4><p>{avErr}</p></div>
    : region && !report ? <CardSkeleton label="Lawinenbericht wird geladen" /> : null;

  const warn = top ? (
    <button type="button" className="scard" onClick={() => setShowAlerts(true)} aria-label={`Amtliche Wetterwarnung: ${top.event}. Details anzeigen`}>
      <span className="ring" style={{ borderColor: SEV_COLOR[top.level] }}><TriangleAlert size={20} color={SEV_COLOR[top.level]} /></span>
      <h4>{top.event ? eventTitle(top.event) : 'Wetterwarnung'}</h4>
      <p>{alerts!.source.via ? alerts!.source.name : 'Amtliche Warnung'}{alerts!.list.length > 1 ? ` · +${alerts!.list.length - 1} weitere` : ''}</p>
    </button>
  ) : alerts && !alerts.source.supported ? (
    <a className="scard" href={alerts.source.url} target="_blank" rel="noopener noreferrer" aria-label={`Wetterwarnungen bei ${alerts.source.name} prüfen (öffnet neue Seite)`}>
      <span className="ring" style={{ borderColor: 'var(--line-2)' }}><ExternalLink size={18} /></span>
      <h4>Wetterwarnungen</h4>
      <p>Bei {alerts.source.name} prüfen</p>
    </a>
  ) : alerts ? (
    <div className="scard" aria-label="Keine Wetterwarnungen">
      <span className="ring" style={{ borderColor: 'var(--ok)' }}><Check size={20} color="var(--ok)" /></span>
      <h4>Keine Wetterwarnungen</h4>
      <p>{alerts.source.name}{alerts.place ? ` · ${alerts.place}` : ''}</p>
    </div>
  ) : alertErr ? <div className="scard"><span className="ring" style={{ borderColor: 'var(--line-2)' }}><TriangleAlert size={18} /></span><h4>Wetterwarnungen</h4><p>{alertErr}</p></div>
    : <CardSkeleton label="Wetterwarnungen werden geladen" />;

  return (
    <>
      <div className="status" aria-label="Lage in der Kartenmitte">
        {avalanche}
        {warn}
        <div className="scard" aria-label="Sonnenzeiten">
          <span className="ring" style={{ borderColor: 'var(--sun)' }}><Sunrise size={20} color="var(--sun)" /></span>
          <h4>{clock(sun.sunrise)}–{clock(sun.sunset)} Uhr</h4>
          <p>{daylightLeft > 0 && now > sun.sunrise.getTime() ? `Noch ${dur(daylightLeft / 1000)} Tageslicht` : `Dunkel ab ${clock(sun.dusk)} Uhr`}</p>
        </div>
      </div>
      <div className="chips" ref={chipsRef} aria-label="Lage in der Kartenmitte">
        {bulletin && <button type="button" className="chipbtn" onClick={() => openDialog({ type: 'avalanche', regionId: bulletin.regionId })}><DangerBadge level={bulletin.maxLevel} size={22} /> Lawine {DANGER[bulletin.maxLevel].label}{expired ? ' (alt)' : ''}</button>}
        {top ? <button type="button" className="chipbtn" onClick={() => setShowAlerts(true)}><TriangleAlert size={16} color={SEV_COLOR[top.level]} /> {top.event ? eventTitle(top.event) : 'Warnung'}</button>
          : alerts && (alerts.source.supported ? <span className="chipbtn"><Check size={16} color="var(--ok)" /> Keine Warnungen</span>
            : <a className="chipbtn" href={alerts.source.url} target="_blank" rel="noopener noreferrer"><ExternalLink size={16} /> Warnungen ({alerts.source.short})</a>)}
        <span className="chipbtn"><Sunset size={16} color="var(--sun)" /> {clock(sun.sunset)}</span>
      </div>
      {showAlerts && alerts && <AlertsModal alerts={alerts.list} place={alerts.place} source={alerts.source} onClose={() => setShowAlerts(false)} />}
    </>
  );
}
