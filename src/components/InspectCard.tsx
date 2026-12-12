import { SLOPE_Z } from '../lib/slopeGrid';
import { useEffect, useState } from 'react';
import { X, Copy, Route, Phone, Wind, Snowflake, Thermometer, Mountain, MapPinPlus, Trees, Sun, ChevronRight, ArrowLeft } from 'lucide-react';
import { useApp, toast, type Inspect } from '../store/app';
import { elevationAt, slopeAt, aspectName } from '../lib/dem';
import { facing } from '../lib/lookAt';
import { forecastAt, weatherLabel, windDirName, type Forecast } from '../services/weather';
import { regionAt, bulletinFor, DANGER, PROBLEMS } from '../services/avalanche';
import { riskParams, judge, coreText, EXTREME, ASPECTS, ASPECT_DE, aspectIndex, type RunoutInfo } from '../lib/risk';
import { runoutAt, coverAt, groundAt, terrainAt, type Cover } from '../map/controller';
import type { Ground } from '../lib/forest';
import { avalancheAlong, avTitle, avText, officialPathEnd, AV_SOURCE_SHORT, type AvHit } from '../lib/avalancheData';
import { avFeaturesAlong } from '../services/avalancheData';
import { sunTimes } from '../lib/sun';
import { formatCoord, toUTM } from '../lib/geo';
import { clock, temp, num, meters, weekday } from '../lib/format';
import { friendlyError } from '../lib/net';
import { addWaypoint, clearPlan, confirmReplacePlan } from '../services/planner';
import { WxIcon, DangerBadge, InfoTip, Alert, DriftNote, LookLinks } from './ui';

import type { SheetHeadProps } from './useSheet';

/** Place info in the sidebar (desktop: instead of the panel, `backTo` names it; phone: bottom sheet with a draggable
 *  header, `sheet` = its props, the summary stays visible when collapsed). */
export function InspectView({ p, sheet, backTo }: { p: Inspect; sheet?: SheetHeadProps; backTo?: string }) {
  const setInspect = useApp((s) => s.setInspect);
  const report = useApp((s) => s.avalanche);
  const openDialog = useApp((s) => s.openDialog);
  const [ele, setEle] = useState<number | null>(null);
  const [slope, setSlope] = useState<{ slope: number; aspect: number } | null>(null);
  const [fc, setFc] = useState<Forecast | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [region, setRegion] = useState<{ id: string; name: string } | null | undefined>(undefined); // undefined = loading
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!p) return;
    let alive = true;
    setEle(null); setSlope(null); setFc(null); setErr(null); setRegion(undefined);
    const ctrl = new AbortController();
    (async () => {
      const e = await elevationAt(p.lat, p.lon).catch(() => null);
      if (!alive) return;
      setEle(e);
      slopeAt(p.lat, p.lon, SLOPE_Z).then((s) => alive && setSlope(s)).catch(() => {});
      regionAt(p.lat, p.lon).then((r) => alive && setRegion(r)).catch(() => {});
      forecastAt(p.lat, p.lon, p.ele ?? e, ctrl.signal).then((f) => alive && setFc(f)).catch((er) => alive && setErr(friendlyError(er)));
    })();
    return () => { alive = false; ctrl.abort(); };
  }, [p, retry]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setInspect(null); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [setInspect]);

  const sun = sunTimes(p.lat, p.lon);
  const b = region ? bulletinFor(report, region.id) : null;
  const verdict = b && slope && ele != null && b.maxLevel > 0 ? judge(riskParams(b), slope.slope, ele, slope.aspect) : null;
  // Runout zone: can an avalanche from a critical slope above reach this spot?
  const [run, setRun] = useState<RunoutInfo | null>(null);
  const hasBulletin = !!b && b.maxLevel > 0;
  useEffect(() => {
    setRun(null);
    if (!hasBulletin) return;
    let alive = true;
    runoutAt([p], undefined, { ab: true }).then(([h]) => alive && setRun(h)).catch(() => {});
    return () => { alive = false; };
  }, [p, hasBulletin]);
  // Avalanche terrain independent of the bulletin: could an avalanche from an open 30–60° slope reach this spot at all?
  const [ter, setTer] = useState<RunoutInfo | null>(null);
  useEffect(() => {
    setTer(null);
    let alive = true;
    terrainAt([p], { ab: true }).then(([h]) => alive && setTer(h && !(h as { rel?: number }).rel ? h : null)).catch(() => {});
    return () => { alive = false; };
  }, [p]);
  // Vegetation (canopy height map, OpenStreetMap outside) and surface (OpenStreetMap) at the spot
  const [surf, setSurf] = useState<{ cover: Cover | null; ground: Ground | null } | null>(null);
  useEffect(() => {
    setSurf(null);
    let alive = true;
    Promise.all([coverAt([p]), groundAt([p])]).then(([[cover], [ground]]) => alive && setSurf({ cover, ground })).catch(() => {});
    return () => { alive = false; };
  }, [p]);
  const wood = surf?.cover?.cls === 3;
  const surfText = surf && surfaceText(surf.cover, surf.ground);
  // Known avalanche terrain at the spot (structures, avalanche paths, zones, documented avalanches – static data)
  const [known, setKnown] = useState<AvHit[] | null>(null);
  useEffect(() => {
    setKnown(null);
    let alive = true;
    avFeaturesAlong([p], 300).then((r) => alive && setKnown(avalancheAlong([{ lat: p.lat, lon: p.lon, d: 0 }], r.features))).catch(() => alive && setKnown([]));
    return () => { alive = false; };
  }, [p]);
  // Modelled large-avalanche runout: compare with the official path of the same track (context only, never lowers it)
  const model = run ?? ter;
  const [pathEnd, setPathEnd] = useState<ReturnType<typeof officialPathEnd>>(null);
  useEffect(() => {
    setPathEnd(null);
    if (!model || model.cls !== 1 || model.lat == null || model.lon == null) return;
    let alive = true;
    const src = { lat: model.lat, lon: model.lon! };
    avFeaturesAlong([src, p], 100).then((r) => alive && setPathEnd(officialPathEnd(src, p, r.features))).catch(() => {});
    return () => { alive = false; };
  }, [p, model?.cls, model?.lat, model?.lon]);
  const largeNote = (i: RunoutInfo) => {
    if (i.cls !== 1 || !i.dist) return null;
    const alpha = Math.round((Math.atan(i.drop / i.dist) * 180) / Math.PI);
    if (alpha >= 27) return null; // within the reach of ordinary slabs: the note would understate it
    return (
      <div className="small">Pauschalgefälle bis hierher {alpha}°: So weit kommen nur sehr große, seltene Lawinen, typische Schneebretter enden bei etwa 28°.
        {pathEnd && <> Der amtlich kartierte Lawinenstrich{pathEnd.n ? ` „${pathEnd.n}“` : ''} auf dieser Bahn endet rund {meters(Math.round(pathEnd.gap / 50) * 50)} vorher ({AV_SOURCE_SHORT[pathEnd.s] ?? 'amtliche Daten'}). Das Modell zeigt die äußerste mögliche Reichweite.</>}
      </div>
    );
  };
  // Statistical alpha-beta reach of the same path: context next to the α 22°/28° zones, never changes them
  const abNote = (i: RunoutInfo) => {
    const ab = i.ab;
    if (!ab) return null;
    const m10 = (x: number) => meters(Math.max(10, Math.round(x / 10) * 10));
    const dg = (x: number) => `${x.toLocaleString('de-DE', { maximumFractionDigits: 0 })}°`;
    let text: string;
    if (ab.inTrack) text = `Die Stelle liegt noch in der Sturzbahn, der Auslauf beginnt rund ${m10(ab.sBeta - ab.sSpot)} weiter unten.`;
    else if (ab.sAlpha == null || ab.sAlpha >= ab.sSpot) text = ab.sAlpha == null ? 'Extreme Lawinen dieser Bahn reichen statistisch über diese Stelle hinaus.' : `Extreme Lawinen dieser Bahn reichen statistisch rund ${m10(ab.sAlpha - ab.sSpot)} über diese Stelle hinaus.`;
    else {
      const long = ab.sAlphaLong == null || ab.sAlphaLong >= ab.sSpot;
      // α − 1 SD: about one in six extreme avalanches runs farther than this point
      text = `Extreme Lawinen dieser Bahn enden statistisch rund ${m10(ab.sSpot - ab.sAlpha)} vor dieser Stelle. ${long ? 'Mit der Streuung des Modells (etwa jede sechste läuft weiter) reichen sie aber bis hierher.' : `Mit der Streuung des Modells (etwa jede sechste läuft weiter) liegt die Grenze rund ${m10(ab.sSpot - ab.sAlphaLong!)} davor.`}`;
    }
    return (
      <div className="small">
        Alpha-Beta-Modell (α {dg(ab.alpha)}, β {dg(ab.beta)}): {text} <InfoTip label="Was ist das Alpha-Beta-Modell?" size={14}><p>Statistisches Modell nach Lied &amp; Bakkehøi: Aus der Geländeform einer Lawinenbahn (Winkel β vom Anriss bis zu der Stelle, an der das Gelände unter 10° flacher wird, und Krümmung des Profils) folgt die Reichweite extremer Lawinen (Winkel α). firno nutzt die Kalibrierung für die österreichischen Alpen aus AvaFrame (BFW, Universität Innsbruck) und rechnet entlang der Bahn, die das Auslaufmodell für diese Stelle gefunden hat. Nur zur Einordnung: Die Warnung oben bleibt, wie sie ist.</p></InfoTip>
      </div>
    );
  };
  const runText = run && `${run.cls === 2 ? 'Lawinen' : 'Große Lawinen'} aus einem ${run.slope}° steilen ${ASPECT_DE[ASPECTS[aspectIndex(run.aspect)]]}-Hang (${meters(run.ele)}, ${meters(run.dist)} entfernt, ${meters(run.drop)} höher) können diese Stelle erreichen.`;
  // A plan is being drawn: add this place as its next point; otherwise start a new route here
  const appendable = useApp((s) => s.plan.waypoints.length > 0 && !s.plan.imported);
  const toPlan = (fresh: boolean) => {
    const go = () => {
      const s = useApp.getState();
      if (fresh && s.plan.imported) clearPlan(); // replaces an opened GPX route; a route not started yet keeps its settings
      s.setTab('plan'); s.setPlan({ drawing: true }); addWaypoint({ lat: p.lat, lon: p.lon }); s.setInspect(null);
      if (!fresh) toast({ kind: 'success', text: p.name ? `„${p.name}“ zur Route hinzugefügt.` : 'Punkt zur Route hinzugefügt.' });
    };
    if (fresh) confirmReplacePlan(go); else go();
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(`${formatCoord(p.lat, p.lon)} (UTM ${toUTM(p.lat, p.lon)})`); toast({ kind: 'success', text: 'Koordinaten kopiert.' }); }
    catch { toast({ kind: 'warn', text: 'Kopieren nicht möglich. Bitte Koordinaten markieren.' }); }
  };

  const placeEle = p.ele ?? ele;
  const title = p.name
    ? <h3>{p.name}{placeEle != null && <span className="muted" style={{ fontWeight: 500 }}> · {meters(placeEle)}</span>}</h3>
    : <h3>{ele != null ? `${meters(ele)} ü. NN` : 'Ort'}</h3>;
  const buttons = (
    <>
      <button type="button" className="btn ghost icon sm" onClick={copy} aria-label="Koordinaten kopieren" title="Koordinaten kopieren"><Copy size={16} /></button>
      <button type="button" className="btn ghost icon sm" onClick={() => setInspect(null)} aria-label="Schließen" title="Schließen"><X size={18} /></button>
    </>
  );
  const actions = (
    <div className="toolbar ins-actions">
      {appendable
        ? <button type="button" className="btn sm" onClick={() => toPlan(false)}><MapPinPlus size={16} /> Als nächsten Punkt</button>
        : <button type="button" className="btn sm" onClick={() => toPlan(true)}><Route size={16} /> Route ab hier</button>}
      <button type="button" className="btn sm" onClick={() => openDialog({ type: 'emergency', lat: p.lat, lon: p.lon })}><Phone size={16} /> Notfall</button>
    </div>
  );

  // Summary line (header): slope, weather, danger level and the most important avalanche verdict
  const slopeTone = verdict && slope && slope.slope >= 20 ? verdict.cls : null;
  const worst = Math.max(slopeTone ?? 0, run?.cls ?? 0);
  const fromRun = !!run && run.cls > (slopeTone ?? 0);
  const tone = slopeTone == null && !run ? null : worst === 2 ? 'danger' : worst === 1 ? 'warn' : 'info';
  const toneLabel = fromRun ? (worst === 2 ? 'Auslauf meiden' : 'Lawinenauslauf') : tone === 'danger' ? 'Hang meiden' : tone === 'warn' ? 'Grenzbereich' : 'unter Neigungsgrenze';
  const summary = (
    <div className="ins-sum">
      {slope ? <span><Mountain size={14} aria-hidden="true" /> {Math.round(slope.slope)}°{slope.slope > 5 ? ` ${aspectName(slope.aspect)}` : ''}</span> : <span className="skel" style={{ width: 54, height: 12 }} />}
      {fc ? <span><WxIcon code={fc.now.code} isDay={fc.now.isDay} size={15} /> {temp(fc.now.temp)}</span> : !err && <span className="skel" style={{ width: 40, height: 12 }} />}
      {b && <span><DangerBadge level={b.maxLevel} size={16} /> {DANGER[b.maxLevel].label}</span>}
      {tone && <span className={`ins-verdict ${tone}`}>{toneLabel}</span>}
    </div>
  );

  const knownAlert = known && known.length > 0 && (() => {
    // most telling first: inside a path/zone, then structures on the spot, then the rest by distance
    const rank = (h: AvHit) => (h.k === 'zone' && h.v === 'red' ? 0 : h.k === 'path' ? 1 : h.on && h.k === 'support' ? 2 : h.k === 'zone' ? 3 : h.on ? 4 : 5);
    const list = [...known].sort((x, y) => rank(x) - rank(y) || x.dist - y.dist);
    const top = list[0];
    const severe = list.some((h) => (h.k === 'zone' && h.v === 'red') || h.k === 'path' || (h.k === 'support' && h.on && h.v !== 'protect'));
    const where = (h: AvHit) => (h.dist < 1 ? (h.k === 'path' || h.k === 'zone' ? 'hier' : 'direkt hier') : `${meters(h.dist)} entfernt`);
    return (
      <Alert kind={severe ? 'danger' : 'warn'}>
        <b>Bekanntes Lawinengelände</b>
        <div>{avTitle(top)}{top.n ? ` „${top.n}“` : ''} {where(top)}.{list.length > 1 && <> Außerdem: {list.slice(1, 4).map((h) => `${avTitle(h)} (${where(h)})`).join(', ')}.</>}</div>
        <div className="small">{avText(top)}{top.x ? ` ${top.x}.` : ''}</div>
      </Alert>
    );
  })();

  const content = (
    <div className="inspect-body">
      {actions}

      <section className="ins-sec" aria-label="Lawinen">
        <h4>Lawinen</h4>
        {b ? (
          <button type="button" className="card ins-bulletin" onClick={() => openDialog({ type: 'avalanche', regionId: b.regionId })}>
            <DangerBadge level={b.maxLevel} />
            <span className="small ins-bt"><b>Lawinengefahr {DANGER[b.maxLevel].label}</b><br /><span className="muted">{b.regionName} · Bericht öffnen</span></span>
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        ) : <p className="small muted" style={{ margin: 0 }}>{region === null || (region && report) ? 'Für diesen Ort gibt es keinen Lawinenbericht.' : 'Lawinenbericht wird geladen …'}</p>}
        {slope && verdict && slope.slope >= 20 ? (
          // Below the limit is a neutral fact (info), not a green all-clear
          <Alert kind={verdict.cls === 2 && !wood && slope.slope < 60 ? 'danger' : verdict.cls ? 'warn' : 'info'}>
            <b>Lawinen-Check: {slope.slope >= 60 ? 'Fels, zu steil für eine Schneedecke' : verdict.cls === 2 ? (wood ? 'zu steil, aber im Wald' : 'meiden') : verdict.cls === 1 ? (verdict.level <= 1 ? 'extrem steil' : 'Grenzbereich') : 'unter der Neigungsgrenze'}</b>
            <div>Hang {Math.round(slope.slope)}°, {verdict.level <= 1 ? `bei Stufe 1 keine Neigungsgrenze, ab ${EXTREME}° extrem steil` : `Grenze ${verdict.limit}° bei Stufe ${verdict.level}`}{verdict.outside ? ` (Bericht: Stufe ${verdict.base}; außerhalb der Kernzone eine Stufe weniger)` : verdict.core ? ' (Kernzone des Lawinenproblems)' : ''}.</div>
            {verdict.core && <div className="small">Kernzone: {coreText(verdict.core, (t) => PROBLEMS[t]?.label ?? t)}</div>}
            {verdict.cls === 2 && wood && slope.slope < 60 && <div className="small">Laut Baumhöhenkarte dichter Wald: Er verankert die Schneedecke, Schneisen, Lichtungen und Waldränder nicht. Vor Ort prüfen.</div>}
            {slope.slope >= 60 && <div className="small">Über 60° hält sich kaum Schnee, er rutscht laufend ab. Darunter Rutsche, Eis- und Steinschlag einplanen.</div>}
          </Alert>
        ) : slope && slope.slope >= 30 && <Alert kind="warn"><b>Steiles Gelände ({Math.round(slope.slope)}°)</b><div>Lawinenrelevant bei entsprechender Schneelage.</div></Alert>}
        {run && (!verdict || verdict.cls < run.cls) && (
          <Alert kind={run.cls === 2 ? 'danger' : 'warn'}>
            <b>Auslaufbereich{run.cls === 2 ? ' (meiden)' : ''} <InfoTip label="Wie wird der Auslaufbereich berechnet?"><p>firno sucht Hänge mit 30–60°, die laut Lawinenbericht heute kritisch sind (ab wirksamer Stufe 3), und verfolgt die Lawinenbahn hangabwärts mit dem Pauschalgefälle: rot = Reichweite typischer Schneebretter (α 28°), orange = große Lawinen (α 22°). Anrissgebiete im Wald zählen nur für große Lawinen; Bremswirkung des Waldes, Schneemenge und Lawinengröße sind nicht modelliert. Eine Orientierung, keine Gefahrenkarte.</p></InfoTip></b>
            <div>{runText}</div>
            {largeNote(run)}
            {abNote(run)}
          </Alert>
        )}
        {ter && !run && (
          <Alert kind="info">
            <b>Lawinengelände: {ter.cls === 2 ? 'Sturzbahn oder Auslauf' : 'Auslauf großer Lawinen'}</b>
            <div>Aus einem {ter.slope}° steilen {ASPECT_DE[ASPECTS[aspectIndex(ter.aspect)]]}-Hang ({meters(ter.ele)}, {meters(ter.dist)} entfernt, {meters(ter.drop)} höher) können Lawinen bis hierher laufen. Ob das heute droht, sagt der Lawinenbericht.</div>
            {largeNote(ter)}
            {abNote(ter)}
          </Alert>
        )}
        {knownAlert}
      </section>

      <section className="ins-sec" aria-label="Gelände">
        <h4>Gelände <InfoTip><p>Höhe und Hangneigung aus dem Geländemodell (Mapterhorn). Exposition = Himmelsrichtung, in die der Hang abfällt.</p><p>Bewuchs aus der Baumhöhenkarte (Meta &amp; WRI, 10 m), Untergrund aus OpenStreetMap. Auf glattem Grund (Wiese, Felsplatten) kann die ganze Schneedecke abgleiten.</p></InfoTip></h4>
        <dl className="dl">
          <dt>Höhe</dt><dd>{placeEle != null ? `${meters(placeEle)} ü. NN` : '…'}</dd>
          <dt><Mountain size={13} /> Hangneigung</dt><dd>{slope ? `${Math.round(slope.slope)}°${slope.slope > 5 ? `, ${aspectName(slope.aspect)}` : ''}` : '…'}</dd>
          <dt><Trees size={13} /> Bewuchs</dt><dd>{surfText ?? (surf ? 'unbekannt' : '…')}</dd>
          <dt><Sun size={13} /> Sonne</dt><dd>{clock(sun.sunrise)}–{clock(sun.sunset)}</dd>
        </dl>
        {slope && slope.slope >= 28 && surf && !surf.cover?.cls && (surf.ground === 'meadow' || surf.ground === 'rock') && <p className="small muted" style={{ margin: 0 }}>Glatter Untergrund: Gleitschnee möglich.</p>}
        <LookLinks t={{ lat: p.lat, lon: p.lon, ele, heading: p.heading ?? (slope && slope.slope > 5 ? facing(slope.aspect) : null) }} />
      </section>

      <section className="ins-sec" aria-label="Wetter">
        <h4>Wetter</h4>
        {err && <Alert kind="warn" action={<button type="button" className="btn sm" onClick={() => setRetry((r) => r + 1)}>Erneut versuchen</button>}>{err}</Alert>}
        {!fc && !err && (
          <div className="skel-lines" role="status" aria-label="Wetter wird geladen">
            <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}><span className="skel" style={{ width: 38, height: 38, borderRadius: '50%' }} /><span className="skel" style={{ width: 90, height: 22 }} /></div>
            <span className="skel" style={{ width: '85%' }} /><span className="skel" style={{ width: '60%' }} />
            <span className="skel" style={{ height: 54 }} />
          </div>
        )}
        {fc && (
          <>
            <div className="wx-now">
              <WxIcon code={fc.now.code} isDay={fc.now.isDay} size={38} />
              <span className="t">{temp(fc.now.temp)}</span>
              <span className="small" style={{ flex: 1 }}><b>{weatherLabel(fc.now.code)}</b><br /><span className="muted">gefühlt {temp(fc.now.feels)}</span></span>
            </div>
            <dl className="dl">
              <dt><Wind size={13} /> Wind</dt><dd>{num(fc.now.wind)} km/h {windDirName(fc.now.windDir)}, Böen {num(fc.now.gust)}</dd>
              <dt><Snowflake size={13} /> Schneehöhe (Modell)</dt><dd>{fc.now.snowDepth != null ? `${num(fc.now.snowDepth * 100)} cm` : '–'}</dd>
              {!fc.backup && <><dt>Neuschnee 24 h / 72 h</dt><dd>{num(fc.newSnow24)} / {num(fc.newSnow72)} cm</dd>
              <dt>Wind letzte 72 h</dt><dd>bis {num(fc.past72.maxWind)} km/h{fc.past72.windFrom != null ? ` aus ${windDirName(fc.past72.windFrom)}` : ''}, Böen {num(fc.past72.maxGust)}</dd></>}
              <dt><Thermometer size={13} /> Nullgradgrenze</dt><dd>{fc.freezingNow != null ? meters(fc.freezingNow) : '–'}</dd>
            </dl>
            {fc.backup ? <p className="small muted" style={{ margin: 0 }}>Ersatzdaten (MET Norway), ohne Rückblick.</p> : <DriftNote r={fc.past72} />}
            <div className="wx-days" aria-label="Vorhersage nächste Tage">
              {fc.days.slice(0, 5).map((d) => (
                <div className="wx-day" key={d.date} title={weatherLabel(d.code)}>
                  <span>{weekday(d.date)}</span>
                  <WxIcon code={d.code} size={20} />
                  <b>{Math.round(d.tmax)}° / {Math.round(d.tmin)}°</b>
                  <span className="muted">{d.snow >= 0.5 ? `❄ ${Math.round(d.snow)} cm` : `${Math.round(d.sunshine)} h ☀`}</span>
                </div>
              ))}
            </div>
            <p className="small muted" style={{ margin: 0 }}>Modellwerte (Open-Meteo) für {meters(fc.elevation)} Höhe.</p>
          </>
        )}
      </section>

      <section className="ins-sec" aria-label="Koordinaten">
        <h4>Koordinaten</h4>
        <dl className="dl">
          <dt>Grad</dt><dd>{formatCoord(p.lat, p.lon)}</dd>
          <dt>UTM</dt><dd>{toUTM(p.lat, p.lon)}</dd>
        </dl>
        <button type="button" className="btn sm ghost" style={{ justifySelf: 'start' }} onClick={copy}><Copy size={15} /> Kopieren</button>
      </section>
    </div>
  );

  const head = (
    <div className="ins-row">
      <div className="ins-main">
        {title}
        {summary}
      </div>
      {buttons}
    </div>
  );

  if (sheet) {
    return (
      <>
        <div {...sheet} className={`${sheet.className} inspect-head`} aria-label="Ortsinfo, ziehen zum Vergrößern">
          <div className="grabber" aria-hidden="true" />
          {head}
        </div>
        <div className="side-body inspect-sheet">{content}</div>
      </>
    );
  }

  // Desktop: in the sidebar instead of the layers; closing brings the previous panel back
  return (
    <>
      <div className="inspect-head side-ins-head">
        <button type="button" className="ins-back" onClick={() => setInspect(null)}><ArrowLeft size={15} /> {backTo ?? 'Zurück'}</button>
        {head}
      </div>
      <div className="side-body inspect-sheet" aria-label="Informationen zum gewählten Ort">{content}</div>
    </>
  );
}

/** Vegetation and surface in words: trees and dwarf pine from the canopy height map first, then the mapped surface. */
function surfaceText(cover: Cover | null, ground: Ground | null): string | null {
  if (cover?.osm && cover.cls === 3) return 'Wald';
  if (cover?.cls === 3) return 'dichter Wald';
  if (cover?.cls === 2) return 'lichter Wald';
  if (cover?.cls === 1) return ground === 'scrub' ? 'Latschen, Gebüsch' : 'niedrige Gehölze';
  switch (ground) {
    case 'glacier': return 'Gletscher';
    case 'rock': return 'Fels';
    case 'scree': return 'Geröll';
    case 'scrub': return 'Latschen, Gebüsch';
    case 'meadow': return 'Wiese';
    case 'wetland': return 'Feuchtgebiet';
    default: return cover ? 'offen' : null;
  }
}
