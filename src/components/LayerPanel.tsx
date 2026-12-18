import { useEffect, useRef, useState, type ReactNode } from 'react';
import { COVER_PALETTE } from '../lib/forest';
import { useIsMobile } from '../hooks';
import { ChevronDown, Mountain, Spline, Sun, TriangleAlert, Snowflake, CableCar, ShieldAlert, Signpost, Footprints, Map as MapIcon, Navigation, MountainSnow, House, Waves, Globe, Thermometer, Gauge, LifeBuoy, HeartPulse, Route, Satellite, CloudRain, CloudSnow, Play, Pause, Camera, Droplet, Trees, CloudDownload, Fence } from 'lucide-react';
import { useApp, type LayerId } from '../store/app';
import { InfoTip, DangerBadge, Spinner, Seg } from './ui';
import { layerMinZoom, zoomToAtLeast } from '../map/controller';
import { SAT_MODES, type SatMode } from '../services/satellite';
import { WX_LEGEND, type WxLayer } from '../services/dwdmaps';
import { DANGER, isExpired, providerOf, regionAt } from '../services/avalanche';

interface Item { id: LayerId; label: string; icon: ReactNode; help?: ReactNode; extra?: ReactNode; warn?: boolean }

function Category({ title, items, state, badge, children, defaultOpen = true }: { title: string; items: Item[]; state?: 'ok' | 'warn'; badge?: ReactNode; children?: ReactNode; defaultOpen?: boolean }) {
  const mobile = useIsMobile();
  // Phone: categories collapsed – the most important layers are in the quick picks above
  const [open, setOpen] = useState(defaultOpen && !mobile);
  const layers = useApp((s) => s.layers);
  const toggle = useApp((s) => s.toggleLayer);
  const loading = useApp((s) => s.layerLoading);
  const zoom = useApp((s) => s.focus.zoom);
  const active = items.filter((i) => layers[i.id]).length;
  // When a layer with settings/legend is turned on (e.g. via the quick picks), expand its category
  const withExtra = items.filter((i) => i.extra && layers[i.id]).map((i) => i.id);
  const prevExtra = useRef(withExtra);
  useEffect(() => {
    if (withExtra.some((id) => !prevExtra.current.includes(id))) setOpen(true);
    prevExtra.current = withExtra;
  }, [withExtra.join()]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <section className="cat" data-open={open}>
      <button type="button" className="cat-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <h3>{title}</h3>
        {badge ?? <span className="cat-count" data-state={state} aria-label={`${active} von ${items.length} Ebenen aktiv`}>{active}</span>}
        <ChevronDown size={18} className="cat-chev" aria-hidden="true" />
      </button>
      {open && (
        <div>
          {children}
          {items.map((it) => {
            // On but nothing drawn at this zoom: say so instead of leaving the user puzzled (guideline 4.1)
            const mz = layers[it.id] ? layerMinZoom(it.id) : null;
            const hidden = mz != null && zoom < mz - 0.01;
            return (
            <div key={it.id}>
              <div className={`row${hidden ? ' dim' : ''}`} data-intent={`layer:${it.id}`}>
                <label>
                  <input type="checkbox" className="check" checked={!!layers[it.id]} onChange={() => toggle(it.id)} />
                  <span className="ico" aria-hidden="true">{it.icon}</span>
                  <span className="lbl">{it.label}</span>
                </label>
                {it.warn && <span className="hint" title="Achtung"><TriangleAlert size={17} /></span>}
                {loading[it.id] ? <span className="layer-spin"><Spinner size={15} label={`${it.label} wird geladen`} /></span>
                  : it.help && <InfoTip label={`Was zeigt „${it.label}“?`}>{it.help}</InfoTip>}
              </div>
              {hidden && <div className="zoom-hint">Sichtbar ab Zoom {Math.ceil(mz!)} · <button type="button" className="linklike" onClick={() => zoomToAtLeast(mz!)}>Hineinzoomen</button></div>}
              {layers[it.id] && it.extra && <div className="sub">{it.extra}</div>}
            </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function ViaFerrataLegend() {
  return (
    <div className="vf-legend" aria-hidden="true">
      <span><svg width="26" height="10" viewBox="0 0 26 10"><path d="M1 5h24" stroke="var(--ink)" strokeWidth="1.6" /><path d="M6 2.5l5 5M11 2.5l-5 5M17 2.5l5 5M22 2.5l-5 5" stroke="var(--ink)" strokeWidth="1.4" /></svg>Klettersteig</span>
      <span><svg width="26" height="10" viewBox="0 0 26 10"><path d="M1 5h24" stroke="var(--ink)" strokeWidth="1.6" /><path d="M8 2v6M18 2v6" stroke="var(--ink)" strokeWidth="1.4" /></svg>gesichert (Drahtseil)</span>
      <span><svg width="26" height="10" viewBox="0 0 26 10"><path d="M1 5h24" stroke="#1971c2" strokeWidth="1.6" strokeDasharray="4 2.5" /></svg>Alpinweg T4–T6</span>
    </div>
  );
}

function AvLegend({ kind }: { kind: 'structures' | 'paths' }) {
  if (kind === 'paths') return (
    <div className="vf-legend" aria-hidden="true">
      <span><svg width="22" height="12" viewBox="0 0 22 12"><rect x="1" y="1" width="20" height="10" fill="rgba(112,72,232,.15)" stroke="#7048e8" strokeWidth="1.2" strokeDasharray="3 2" /></svg>Lawinenstrich</span>
      <span><svg width="22" height="12" viewBox="0 0 22 12"><rect x="1" y="1" width="20" height="10" fill="rgba(224,49,49,.22)" stroke="#e03131" strokeWidth="1.2" strokeDasharray="3 2" /></svg>rote Zone</span>
      <span><svg width="22" height="12" viewBox="0 0 22 12"><rect x="1" y="1" width="20" height="10" fill="rgba(242,183,5,.25)" stroke="#f2b705" strokeWidth="1.2" strokeDasharray="3 2" /></svg>gelbe Zone</span>
      <span><svg width="12" height="12" viewBox="0 0 12 12"><circle cx="6" cy="6" r="4.5" fill="#9c36b5" stroke="#fff" strokeWidth="1.2" /></svg>dokumentierte Lawine</span>
    </div>
  );
  return (
    <div className="vf-legend" aria-hidden="true">
      <span><svg width="26" height="12" viewBox="0 0 26 12"><path d="M2 3h9M14 3h10M2 9h9M14 9h10" stroke="#5f3dc4" strokeWidth="1.8" strokeLinecap="round" /></svg>Stützverbau (Schneebrücken, Rechen, Netze)</span>
      <span><svg width="26" height="10" viewBox="0 0 26 10"><path d="M1 5h24" stroke="#8d5524" strokeWidth="3" strokeLinecap="round" /></svg>Damm</span>
      <span><svg width="26" height="10" viewBox="0 0 26 10"><path d="M1 5h24" stroke="#495057" strokeWidth="3" strokeDasharray="4 2" /></svg>Galerie</span>
      <span><svg width="12" height="12" viewBox="0 0 12 12"><circle cx="6" cy="6" r="4.5" fill="#c2255c" stroke="#fff" strokeWidth="1.2" /></svg>Sprenganlage</span>
    </div>
  );
}

function RiskLegend() {
  const report = useApp((s) => s.avalanche);
  return (
    <div className="risk-legend">
      <span><i style={{ background: '#d6203c' }} />laut Methode meiden</span>
      <span><i style={{ background: 'rgba(214,32,60,.35)' }} />zu steil, aber im Wald</span>
      <span><i style={{ background: '#f5a623' }} />Grenzbereich (bis 5° darunter; Stufe 1: über 40°)</span>
      <span><i style={{ background: '#606070', opacity: .6 }} />Fels über 60° (kaum Schneedecke)</span>
      <span><i className="hatch" style={{ color: '#d6203c' }} />Auslauf eines zu meidenden Hangs</span>
      <span><i className="hatch" style={{ color: '#f5a623' }} />Auslauf großer Lawinen</span>
      {!report && <span className="muted">Wartet auf den Lawinenbericht …</span>}
    </div>
  );
}

function TerrainLegend() {
  const c = 'rgb(52,72,150)';
  return (
    <div className="risk-legend">
      <span><i style={{ background: c, opacity: 0.55 }} />Anrissgebiet (30–60°, offen)</span>
      <span><i style={{ background: c, opacity: 0.15 }} />steil, im Wald (sehr blass)</span>
      <span><i className="hatch" style={{ color: c }} />Sturzbahn und Auslauf</span>
      <span><i className="hatch" style={{ color: c, opacity: 0.55 }} />Auslauf großer Lawinen</span>
    </div>
  );
}

const fWd = new Intl.DateTimeFormat('de-DE', { weekday: 'short' });
const fHm = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' });
const dayLabel = (d: string) => { const t = new Date(`${d}T12:00:00`); return `${fWd.format(t).replace('.', '')} ${t.getDate()}.${t.getMonth() + 1}.`; };

function SatControls() {
  const sat = useApp((s) => s.sat);
  const setSat = useApp((s) => s.setSat);
  const busy = useApp((s) => s.layerLoading.satNow);
  const m = SAT_MODES[sat.mode];
  const today = new Date().toISOString().slice(0, 10);
  return (
    <div className="sat-ctl">
      <Seg<SatMode> label="Auflösung" value={sat.mode} onChange={(mode) => mode !== sat.mode && setSat({ mode, date: null, picked: false, dates: null })}
        options={(Object.keys(SAT_MODES) as SatMode[]).map((id) => ({ id, label: `${SAT_MODES[id].label} · ${SAT_MODES[id].res}` }))} />
      {!sat.dates || (busy && !sat.dates.length) ? (
        <div className="sat-dates" aria-busy="true" aria-label="Aufnahmetage werden gesucht">{[0, 1, 2, 3].map((i) => <span key={i} className="skel sat-chip-skel" />)}</div>
      ) : sat.dates.length === 0 ? (
        <p className="muted small">Keine Aufnahme der letzten {m.days} Tage an dieser Stelle{sat.mode === 'hls' ? '. „Täglich“ versuchen' : ''}.</p>
      ) : (
        <div className="sat-dates" role="group" aria-label="Aufnahmetag">
          {sat.dates.map((d) => (
            <button key={d.date} type="button" className="sat-chip" aria-pressed={sat.date === d.date} onClick={() => setSat({ date: d.date, picked: true })}
              title={`${Math.round(d.cover * 100)} % Abdeckung an der Kartenmitte`}>
              <b>{d.date === today ? 'Heute' : dayLabel(d.date)}</b>
              <span className="sat-cov" aria-hidden="true"><i style={{ width: `${Math.round(d.cover * 100)}%` }} /></span>
            </button>
          ))}
        </div>
      )}
      <label className="field"><span>Deckkraft {Math.round(sat.opacity * 100)} %</span>
        <input className="range" type="range" min={0.2} max={1} step={0.05} value={sat.opacity} onChange={(e) => setSat({ opacity: Number(e.target.value) })} /></label>
    </div>
  );
}

const wd = (t: number) => fWd.format(new Date(t)).replace('.', '');
const hm = (t: number) => fHm.format(new Date(t));
const isToday = (t: number) => new Date(t).toDateString() === new Date().toDateString();

function WxLegend({ id }: { id: WxLayer }) {
  const l = WX_LEGEND[id];
  return (
    <div className="wx-legend" aria-label={`Legende in ${l.unit}`}>
      <div className="wx-bar">{l.stops.map(([c]) => <i key={c} style={{ background: c }} />)}</div>
      <div className="wx-ticks">{l.stops.map(([c, v]) => <span key={c}>{v}</span>)}</div>
      <div className="muted">{l.unit}</div>
    </div>
  );
}

function WxControl({ id }: { id: WxLayer }) {
  const st = useApp((s) => s.wx[id]);
  const setWx = useApp((s) => s.setWx);
  const playing = useApp((s) => s.radarPlaying);
  const setPlaying = useApp((s) => s.setRadarPlaying);
  const { caps, t, error } = st;
  if (error) return <span className="err-text">{error}</span>;
  if (!caps || t == null) return <div className="skel-lines" aria-busy="true"><span className="skel" style={{ width: '70%' }} /><span className="skel" style={{ height: 8 }} /></div>;
  const n = Math.round((caps.end - caps.start) / caps.step);
  const i = Math.round((t - caps.start) / caps.step);
  const fc = id === 'radar' && t > caps.ref;
  const label = id === 'radar'
    ? <><b>{isToday(t) ? '' : `${wd(t)} `}{hm(t)} Uhr</b> · {fc ? <span className="wx-fc">Vorhersage +{Math.round((t - caps.ref) / 60000)} min</span> : t === caps.ref ? 'letzte Messung' : `vor ${Math.round((caps.ref - t) / 60000)} min`}</>
    : <><b>bis {wd(t)} {hm(t)} Uhr</b> · Summe ab {wd(caps.ref)} {hm(caps.ref)}</>;
  return (
    <div className="wx-ctl">
      <div className="wx-time">
        {id === 'radar' && (
          <button type="button" className="btn icon sm" onClick={() => setPlaying(!playing)} aria-label={playing ? 'Anhalten' : 'Abspielen'} aria-pressed={playing}>
            {playing ? <Pause size={16} /> : <Play size={16} />}
          </button>
        )}
        <span className="small" aria-live="polite">{label}</span>
        {id === 'radar' && t !== caps.ref && <button type="button" className="btn ghost sm" onClick={() => { setPlaying(false); setWx(id, { t: caps.ref }); }}>Jetzt</button>}
      </div>
      <input className="range" type="range" min={0} max={n} step={1} value={i} aria-label="Zeitpunkt"
        onChange={(e) => { setPlaying(false); setWx(id, { t: caps.start + Number(e.target.value) * caps.step }); }}
        style={id === 'radar' ? { ['--now' as string]: `${((caps.ref - caps.start) / (caps.end - caps.start)) * 100}%` } : undefined}
        data-now={id === 'radar' ? '' : undefined} />
      <WxLegend id={id} />
    </div>
  );
}

function ObsLegend({ kind }: { kind: 'incidents' | 'profiles' }) {
  return kind === 'incidents'
    ? <div className="risk-legend"><span><i style={{ background: '#c92a2a', borderRadius: '50%', width: 10 }} />Lawine (frisch kräftig, älter blass)</span></div>
    : <div className="risk-legend"><span><i style={{ background: '#1971c2' }} />Profil</span><span><i style={{ background: '#e8590c' }} />Bruchausbreitung im Test</span></div>;
}

function CoverLegend() {
  const c: [number, string][] = [[3, 'dichter Wald'], [2, 'lichter Wald'], [1, 'Latschen, Gebüsch']];
  return (
    <div className="risk-legend">
      {c.map(([k, l]) => <span key={k}><i style={{ background: `rgb(${COVER_PALETTE[k].slice(0, 3).join(',')})`, opacity: 0.6 }} />{l}</span>)}
    </div>
  );
}

function SlopeLegend() {
  const c: [string, string][] = [['#f0d600', '30–35°'], ['#f28c00', '35–40°'], ['#e8251f', '40–45°'], ['#b0168d', '> 45°']];
  return (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', fontSize: 12.5 }}>
      {c.map(([col, l]) => <span key={l} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><i style={{ width: 14, height: 10, background: col, borderRadius: 2, display: 'inline-block' }} />{l}</span>)}
    </div>
  );
}

interface Quick { id: LayerId; label: string; icon: typeof Mountain }
/** Quick picks by season: what you need most often before and during a tour. */
const QUICK_WINTER: Quick[] = [
  { id: 'risk', label: 'Lawinen-Check', icon: TriangleAlert },
  { id: 'slope', label: 'Hangneigung', icon: Mountain },
  { id: 'snowFc', label: 'Neuschnee', icon: CloudSnow },
  { id: 'satNow', label: 'Satellit', icon: Satellite },
  { id: 'radar', label: 'Radar', icon: CloudRain },
  { id: 'webcams', label: 'Webcams', icon: Camera },
];
const QUICK_SUMMER: Quick[] = [
  { id: 'trails', label: 'Wanderwege', icon: Signpost },
  { id: 'huts', label: 'Hütten', icon: House },
  { id: 'water', label: 'Trinkwasser', icon: Droplet },
  { id: 'radar', label: 'Radar', icon: CloudRain },
  { id: 'satNow', label: 'Satellit', icon: Satellite },
  { id: 'webcams', label: 'Webcams', icon: Camera },
];

function QuickLayers() {
  const layers = useApp((s) => s.layers);
  const toggle = useApp((s) => s.toggleLayer);
  const loading = useApp((s) => s.layerLoading);
  const m = new Date().getMonth();
  const list = m >= 10 || m <= 3 ? QUICK_WINTER : QUICK_SUMMER;
  return (
    <div className="quick" role="group" aria-label="Schnellwahl">
      {list.map((q) => (
        <button key={q.id} type="button" className="qbtn" aria-pressed={!!layers[q.id]} onClick={() => toggle(q.id)}>
          {loading[q.id] ? <Spinner size={18} label={`${q.label} wird geladen`} /> : <q.icon size={18} aria-hidden="true" />}
          <span>{q.label}</span>
        </button>
      ))}
    </div>
  );
}

export function LayerPanel() {
  const mobile = useIsMobile();
  const sunHour = useApp((s) => s.sunHour);
  const setSunHour = useApp((s) => s.setSunHour);
  const report = useApp((s) => s.avalanche);
  const avErr = useApp((s) => s.avalancheError);

  // Highest level of the warning service at the map center (e.g. all of Tyrol or all of Switzerland) – not across the whole Alps
  const focus = useApp((s) => s.focus);
  const [prov, setProv] = useState('DE-BY');
  useEffect(() => {
    let alive = true;
    const t = setTimeout(() => regionAt(focus.lat, focus.lon).then((r) => { if (alive && r) setProv(providerOf(r.id)); }).catch(() => {}), 500);
    return () => { alive = false; clearTimeout(t); };
  }, [focus.lat.toFixed(1), focus.lon.toFixed(1)]); // eslint-disable-line react-hooks/exhaustive-deps
  const provBulletins = report ? [...report.byRegion.values()].filter((b) => providerOf(b.regionId) === prov) : [];
  const stale = provBulletins.length > 0 && provBulletins.every((b) => isExpired(b));
  const maxLevel = stale ? 0 : Math.max(0, ...provBulletins.map((b) => b.maxLevel));
  const hh = Math.floor(sunHour), mm = Math.round((sunHour - hh) * 60);

  return (
    <div className="tours">
      <div className="tours-body">
      {mobile && <QuickLayers />}
      <Category title="Gelände" items={[
        { id: 'hillshade', label: 'Schummerung', icon: <Mountain size={18} />, help: <p>Schattiertes Relief: macht Täler, Grate und Rinnen sichtbar.</p> },
        { id: 'forest', label: 'Wald', icon: <Trees size={18} />, help: <><p>Bewuchs aus einer weltweiten <b>Baumhöhenkarte</b> (Meta &amp; WRI, aus Satellitenbildern, 10 m): <b>dichter Wald</b> = mehr als die Hälfte mit Bäumen über 5 m, <b>lichter Wald</b> = Lücken, Lichtungen, lockere Bestände, <b>Latschen</b> = niedrige Gehölze (2–5 m, auch Grünerlen und Jungwuchs). In der fernen Übersicht und außerhalb der Alpen: Waldflächen aus OpenStreetMap.</p><p>Der Lawinen-Check rechnet mit denselben Daten: Nur dichter Wald zählt als Schutz. Lichter Wald, Schneisen und Latschen (im Winter eingeschneit) schützen kaum. Die Karte kann einzelne Bäume und frische Kahlschläge verfehlen. Vor Ort prüfen. Im Winter sind Waldränder wichtige Rückzugsräume für Wildtiere.</p></>, extra: <CoverLegend /> },
        { id: 'contours', label: 'Höhenlinien', icon: <Spline size={18} />, help: <p>Berechnet aus dem Höhenmodell. Abstand je nach Zoom 10 bis 200 m, dicke Linien mit Höhenangabe.</p> },
        { id: 'slope', label: 'Hangneigung', icon: <TriangleAlert size={18} />, help: <><p>Färbt Hänge ab 30° ein. Ab hier können Schneebrettlawinen ausgelöst werden.</p><p>Berechnet aus einem hochaufgelösten Geländemodell. Auch Hänge <b>über und neben</b> dem Weg beachten!</p></>, extra: <SlopeLegend /> },
        { id: 'sunshade', label: 'Sonnenstand', icon: <Sun size={18} />, help: <p>Beleuchtet das Relief so, wie die Sonne zur gewählten Uhrzeit steht (Datum aus der Planung). Zeigt grob, welche Hänge in der Sonne liegen. Schlagschatten von Nachbarbergen werden nicht berechnet.</p>,
          extra: <label className="field"><span>Uhrzeit {String(hh).padStart(2, '0')}:{String(mm).padStart(2, '0')} Uhr</span><input className="range" type="range" min={6} max={19} step={0.25} value={sunHour} onChange={(e) => setSunHour(Number(e.target.value))} /></label> },
      ]} />

      <Category title="Winter" state={maxLevel >= 3 ? 'warn' : report ? 'ok' : undefined} items={[
        { id: 'avalanche', label: 'Lawinenbericht', icon: <ShieldAlert size={18} />, warn: maxLevel >= 3,
          help: <><p>Gefahrenstufen der Lawinenwarndienste in Bayern, Österreich, der Schweiz (SLF) und Südtirol (europäische Skala 1–5). Region auf der Karte antippen für den vollständigen Bericht.</p><p>Ab 17 Uhr wird der Bericht für den Folgetag angezeigt. Abgelaufene Berichte zeigt die Karte grau, wie Regionen ohne Angabe.</p></>,
          extra: avErr ? <span className="err-text">{avErr}</span> : stale ? <span className="err-text">Bericht abgelaufen, noch kein neuer verfügbar. Grau = kein gültiger Bericht.</span> : report ? <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', fontSize: 12.5 }}>{DANGER.slice(1).map((d) => <span key={d.level} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><DangerBadge level={d.level} size={20} />{d.label}</span>)}</div> : <span className="muted small">Wird geladen …</span> },
        { id: 'risk', label: 'Lawinen-Check', icon: <TriangleAlert size={18} />, extra: <RiskLegend />,
          help: <><p><b>Eigene Auswertung von firno</b>, keine Aussage der Lawinenwarndienste. Verbindet Hangneigung und Exposition aus dem Geländemodell mit dem <b>heutigen Lawinenbericht</b>, nach der <b>Elementaren Reduktionsmethode</b>: bei Stufe 2 Hänge ab 40° meiden, bei Stufe 3 ab 35°, bei Stufe 4 ab 30°.</p><p>Bei <b>Stufe 1</b> setzt die Methode keine Grenze; laut europäischer Skala sind Lawinen dann vereinzelt im <b>extremen Steilgelände über 40°</b> möglich, solche Hänge sind orange.</p><p><b>Kernzonen:</b> Die Stufe des Berichts gilt in den Expositionen und Höhenlagen, die er für die Lawinenprobleme nennt. Außerhalb davon rechnet firno (wie die Grafische Reduktionsmethode des SLF) mit einer Stufe weniger. Höhenabhängige Stufen werden berücksichtigt, Vor- und Nachmittag auf der Karte konservativ zusammengefasst (der Routen-Check nimmt die Stufe zur Durchgangszeit).</p><p><b>Wald und Fels:</b> Zu steile Hänge in dichtem Wald (Baumhöhenkarte, siehe Ebene „Wald“) sind blasser: Dichter Wald verankert die Schneedecke, lichter Wald und Schneisen aber nicht. Über 60° hält sich kaum eine Schneedecke (grau); von dort kommen eher Rutsche und Eisschlag.</p><p><b>Auslaufbereiche (schraffiert):</b> Ab wirksamer Stufe 3 zählt laut Reduktionsmethode nicht nur die Spur, sondern der ganze Hang samt Umgebung. firno verfolgt deshalb von jedem kritischen Hang die mögliche Lawinenbahn talwärts, mit dem Pauschalgefälle (α-Winkel): rot bis 28° (typische Schneebretter), orange bis 22° (große Lawinen). So werden auch flache Wege unter steilen Hängen markiert. Rücken und Gegenhänge bremsen die Bahn; Anrissgebiete im Wald zählen nur für große Lawinen.</p><p>Mehr dazu unter Hilfe → Lawinen.</p><p>Überall, wo ein Lawinenbericht vorliegt (Bayern, Österreich, Schweiz, Südtirol), ab Zoom 11. Das Geländemodell glättet, Steilstufen können steiler sein. <b>Orientierungshilfe für die Planung, ersetzt nicht die Beurteilung vor Ort.</b></p></> },
        { id: 'avTerrain', label: 'Steilhänge & Auslauf', icon: <Mountain size={18} />, extra: <TerrainLegend />,
          help: <><p>Wo können Lawinen anbrechen und wohin können sie laufen, <b>unabhängig vom heutigen Lawinenbericht</b>, ähnlich den ATES-Geländekarten. Bleibt auch bei Stufe 1 und im Frühjahr sichtbar.</p><p><b>Anrissgebiete</b>: offene Hänge mit 30–60° Neigung (Höhenmodell). Steile Hänge im dichtem Wald (Baumhöhenkarte) blasser: Dichter Wald hält die Schneedecke meist, lichter Wald, Schneisen, Lichtungen und Latschen nicht.</p><p><b>Sturzbahn und Auslauf</b> (schraffiert): wohin eine Lawine aus diesen Hängen laufen kann, mit dem Pauschalgefälle (α-Winkel): kräftig bis 28° (typische Schneebretter), zart bis 22° (große Lawinen).</p><p>Die Ebene sagt nicht, ob es heute gefährlich ist. Das zeigt der Lawinen-Check darüber. Sie zeigt, wo du dich <b>im Lawinengelände</b> bewegst. Ab Zoom 11; das Höhenmodell glättet kleine Steilstufen.</p></> },
        { id: 'avStructures', label: 'Verbauungen', icon: <Fence size={18} />, extra: <AvLegend kind="structures" />,
          help: <><p><b>Stützverbau</b> (Schneebrücken, Holzrechen, Schneenetze) steht im <b>Anrissgebiet bekannter Lawinen</b>. Er schützt Orte und Straßen darunter, nicht dich am Hang. Bei viel Schnee füllt er sich, zwischen, neben und über den Werken kann es weiter anbrechen, und eingeschneite Träger und Netze sind eine Absturz- und Verletzungsfalle. <b>Verbautes Gelände heißt: hier gehen Lawinen ab.</b></p><p><b>Dämme</b> liegen in Sturzbahn und Auslauf, <b>Galerien</b> zeigen, wo Lawinen Straßen erreichen, an <b>Sprenganlagen</b> (Gazex u. a.) werden Lawinen künstlich ausgelöst.</p><p>Aus OpenStreetMap und amtlichen Daten (Südtirol, Schweiz: swissTLM3D, dort auch Steinschlagschutz), ab Zoom 10, nicht überall vollständig erfasst. Führt eine Route durch oder unter Verbauungen, warnt der Sicherheits-Check.</p></> },
        { id: 'avPaths', label: 'Lawinenstriche (amtlich)', icon: <Mountain size={18} />, extra: <AvLegend kind="paths" />,
          help: <><p>Amtlich erfasste Lawinenbahnen, Gefahrenzonen und dokumentierte Lawinen. Lawinen gehen oft immer wieder an denselben Stellen ab. Liegt deine Route darin, warnt der Sicherheits-Check.</p><p>Gefahrenzonen sind für Siedlungen gemacht (rot: Gebäude können zerstört werden, gelb: beschädigt) und reichen deshalb nur dort, wo Häuser oder Straßen sind. Außerhalb heißt nicht sicher.</p></> },
        { id: 'incidents', label: 'Abgänge dieser Saison', icon: <Mountain size={18} />, extra: <ObsLegend kind="incidents" />,
          help: <><p>Von den Lawinenwarndiensten Tirol und Kärnten erfasste Lawinen dieser Saison (andere Dienste veröffentlichen ihre Abgänge nicht als offene Daten), mit Ort, Exposition, Höhe, Hangneigung, Auslösung und Lawinenproblem. Antippen für Details.</p><p>Frische Abgänge sind kräftig, ältere blasser dargestellt. Achte auf Muster: In welchen Expositionen und Höhen gehen gerade Lawinen ab?</p></> },
        { id: 'profiles', label: 'Schneeprofile', icon: <Snowflake size={18} />, extra: <ObsLegend kind="profiles" />,
          help: <><p>Schneeprofile der Lawinenwarndienste Tirol, Südtirol, Trentino und Kärnten aus den letzten drei Wochen, mit Schichtaufbau und Stabilitätstests. Nur diese Profile sind offen lizenziert. Profile anderer Beobachter und Warndienste zeigt firno deshalb nicht, sie sind auf avalanche.report zu finden. Deshalb sind es oft nur wenige Profile.</p><p><b>Orange</b> = im Test hat sich ein Bruch ausgebreitet (z. B. ECTP), ein deutlicher Hinweis auf eine störanfällige Schwachschicht. Antippen zeigt das Härteprofil.</p></> },
        { id: 'pistes', label: 'Skipisten & Loipen', icon: <Snowflake size={18} />, help: <p>Aus OpenStreetMap. <b>Pisten</b> in Pistenplan-Farben (grün, blau, rot, schwarz; Freeride orange gestrichelt), <b>Loipen</b> violett gestrichelt, <b>Winterwanderwege</b> rosa gepunktet, <b>Skitouren</b> orange gestrichelt, <b>Rodelbahnen</b> braun. Pisten sind für Fußgänger und Tourengeher meist gesperrt oder nur am Rand erlaubt. Regeln vor Ort beachten.</p> },
        { id: 'lifts', label: 'Lifte & Bergbahnen', icon: <CableCar size={18} />, help: <p>Seilbahnen, Gondeln, Sessel- und Schlepplifte mit Stationen.</p> },
        { id: 'wildlife', label: 'Wildschutzgebiete', icon: <Footprints size={18} />, help: <p>Wald-Wild-Schongebiete und Schutzgebiete (rot gestrichelt). Im Winter oft Betretungsverbot abseits markierter Wege. Wildtiere brauchen Ruhe zum Überleben.</p> },
      ]} />

      <Category title="Aktuell" items={[
        { id: 'satNow', label: 'Satellitenbild aktuell', icon: <Satellite size={18} />, extra: <SatControls />,
          help: <><p>Echte, aktuelle Satellitenaufnahmen. Sie zeigen, wo jetzt Schnee liegt, wo apere Südhänge sind und wie weit die Schneegrenze reicht.</p><p><b>Detail (30 m):</b> Sentinel-2 und Landsat (NASA HLS), je nach Überflug alle 2–5 Tage, oft nur Streifen. <b>Täglich (375 m):</b> VIIRS-Echtfarben, grob, aber jeden Tag.</p><p>Der Balken unter dem Datum zeigt, wie viel der Kartenmitte abgedeckt ist. Wolken sind möglich: weiß und strukturlos = Wolke, Schnee zeigt Grate und Täler. Quelle: NASA GIBS.</p></> },
        { id: 'radar', label: 'Niederschlagsradar', icon: <CloudRain size={18} />, extra: <WxControl id="radar" />,
          help: <><p>Radarbild des Deutschen Wetterdienstes: wo es gerade regnet oder schneit, alle 5 Minuten neu. Regler nach rechts = Vorhersage für die nächsten 2 Stunden, ▶ spielt die letzten 2 Stunden ab.</p><p>Deckt Deutschland und die Grenzregionen ab (in Tirol bis etwa zum Inntal). In den Bergen kann das Radar Niederschlag hinter Gipfeln unterschätzen.</p></> },
        { id: 'webcams', label: 'Webcams', icon: <Camera size={18} />,
          help: <><p>Hochauflösende Webcams von foto-webcam.eu und Panoramakameras von Panomax (viele mit 360°-Rundumblick) an Gipfeln, Hütten und in Tälern. Antippen zeigt das aktuelle Bild und das Blickfeld auf der Karte; Panoramen lassen sich waagerecht verschieben, der Link führt zum Bilderverlauf.</p><p>Ideal, um Schneelage, Wolken und Spuren am Tourentag zu prüfen.</p></> },
        { id: 'snowFc', label: 'Neuschnee-Vorhersage', icon: <CloudSnow size={18} />, extra: <WxControl id="snowFc" />,
          help: <><p>Summe des festen Niederschlags aus dem Wettermodell ICON-EU (DWD, ca. 7 km), bis zu 5 Tage voraus. 1 mm Wasser ergibt grob 1 cm Neuschnee (bei Pulverschnee mehr).</p><p>Viel Neuschnee mit Wind = Triebschnee und erhöhte Lawinengefahr. Den Lawinenbericht beachten.</p></> },
      ]} />

      <Category title="Wege" items={[
        { id: 'trails', label: 'Markierte Wanderwege', icon: <Signpost size={18} />, help: <p>Offiziell markierte Wanderrouten aus OpenStreetMap mit Wegnummern und Wegweisern. Fernwanderwege in Himbeerrot, regionale und örtliche Routen in Violett. Im Winter sind viele Sommerwege nicht gespurt oder lawinengefährdet.</p> },
        { id: 'viaFerrata', label: 'Klettersteige & schwierige Steige', icon: <Spline size={18} />,
          help: <><p>Aus OpenStreetMap (Allgäu bis Tiroler Unterland): <b>Klettersteige</b> mit Schwierigkeit A–F, <b>gesicherte Steige</b> mit Drahtseil, Leitern oder Eisenstiften und <b>Alpinwege</b> (SAC T4–T6). Antippen zeigt Details.</p><p>Führt eine geplante Route darüber, warnt firno bei den Sicherheits-Checks. Im Winter sind solche Wege meist nicht begehbar.</p></>,
          extra: <ViaFerrataLegend /> },
        { id: 'paths', label: 'Pfade & Fahrwege', icon: <Route size={18} />, help: <p>Alle Pfade (fein gestrichelt) und Forst-/Fahrwege (grob gestrichelt).</p> },
        { id: 'roads', label: 'Straßen & Parkplätze', icon: <MapIcon size={18} /> },
        { id: 'transit', label: 'Bus & Bahn', icon: <Navigation size={18} />, help: <p>Haltestellen und Bahnlinien für die Anreise ohne Auto.</p> },
      ]} />

      <Category title="Orte" items={[
        { id: 'peaks', label: 'Gipfel & Aussicht', icon: <MountainSnow size={18} /> },
        { id: 'huts', label: 'Hütten', icon: <House size={18} />, help: <p>Alpenvereins- und Selbstversorgerhütten, Schutzhütten. Öffnungszeiten im Winter vorab prüfen.</p> },
        { id: 'water', label: 'Trinkwasser', icon: <Droplet size={18} />, help: <p>Trinkwasserstellen und Brunnen aus OpenStreetMap (ab Zoom 13), vor allem für Sommertouren. Ob Wasser fließt und trinkbar ist, vor Ort prüfen; im Winter sind Brunnen oft abgestellt.</p> },
        { id: 'lakes', label: 'Seen & Gewässer', icon: <Waves size={18} />, help: <p>Achtung: Zugefrorene Seen nur betreten, wenn sie offiziell freigegeben sind.</p> },
        { id: 'places', label: 'Orte', icon: <Globe size={18} /> },
      ]} />

      <Category title="Wetter" items={[
        { id: 'weatherSpots', label: 'Wetter an Gipfeln & Tälern', icon: <Thermometer size={18} />, help: <p>Aktuelle Temperatur, Schneehöhe (Modell), Wind und Neuschnee an ausgewählten Gipfeln und Talorten in Bayern, Österreich und der Schweiz, berechnet für die jeweilige Höhe. Antippen für die Vorhersage.</p> },
        { id: 'stations', label: 'Schnee-Messstationen', icon: <Gauge size={18} />, help: <><p>Gemessene Schneehöhen und Temperaturen: Messnetze der Lawinenwarndienste (Tirol u. a.) und die Wetterstationen von GeoSphere Austria (ganz Österreich) und die automatischen Schneemessstationen von MeteoSchweiz. Aktualisierung alle 10–60 Minuten.</p><p>Farbe = Schneehöhe (grau: kein Schnee, dunkelblau: viel). Bayerische Stationen kann der Lawinenwarndienst Bayern technisch noch nicht für andere Apps freigeben.</p></> },
      ]} />

      <Category title="Notfall" defaultOpen={false} items={[
        { id: 'emergency', label: 'Bergwacht, Feuerwehr, Kliniken', icon: <LifeBuoy size={18} />, help: <p>Standorte von Bergwacht/Bergrettung, Feuerwehren, Kliniken mit Notaufnahme, Hubschrauber-Landeplätzen und Polizei (OpenStreetMap). Im Notfall immer zuerst den Notruf wählen: <b>112</b> (Österreich <b>140</b>, Schweiz <b>1414</b>).</p> },
        { id: 'aed', label: 'Defibrillatoren (AED)', icon: <HeartPulse size={18} />, help: <p>Öffentlich zugängliche Defibrillatoren ab Zoomstufe 12.</p> },
      ]} />

      <Category title="Meine Touren" items={[
        { id: 'myTracks', label: 'Alle Touren anzeigen', icon: <Footprints size={18} />, help: <p>Zeigt deine gespeicherten Touren grau auf der Karte. Antippen zum Öffnen.</p> },
      ]} />

      </div>
      <div className="side-cta side-end">
        <button type="button" className="btn" title="Karte, Gelände und Lawinen-Check des sichtbaren Ausschnitts für Touren ohne Netz speichern" onClick={() => useApp.getState().openDialog({ type: 'offline' })}><CloudDownload size={18} /> Ausschnitt offline speichern</button>
      </div>
    </div>
  );
}
