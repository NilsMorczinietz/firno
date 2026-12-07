// Compact tour-day conditions for a saved plan (detail view): avalanche situation for the planned day, weather at the
// highest point and the snow before the start. The full safety check lives in the planner ("Route bearbeiten").

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ShieldCheck } from 'lucide-react';
import { useApp } from '../store/app';
import { useSelectedAnalysis, useSummitForecast, useViewTiming } from '../hooks';
import { slopeAlong, horizonsAlong, type SlopeStats, type Horizon } from '../lib/dem';
import { suitableLevel, ASPECTS, ASPECT_DE, aspectIndex } from '../lib/risk';
import { covers, snowBefore, driftBefore, nightBefore, softAlong } from '../lib/snow';
import { regionAt, levelForRange, DANGER, PROBLEMS } from '../services/avalanche';
import { windDirName } from '../services/weather';
import { editSavedPlan } from '../services/planner';
import type { TrackDoc } from '../services/db';
import { useTourBulletin, useDangerClimate } from './tourBulletin';
import { DangerBadge, WxIcon, Spinner } from './ui';
import { clock, dateLong, meters, num, temp } from '../lib/format';

export function PlanDayCard({ t }: { t: TrackDoc }) {
  const report = useApp((s) => s.avalanche);
  const a = useSelectedAnalysis();
  const timing = useViewTiming();
  const fc = useSummitForecast(a);
  const start = useMemo(() => {
    if (timing) return timing.start;
    const [y, m, d] = t.date.split('-').map(Number);
    return new Date(y, m - 1, d, 8).getTime();
  }, [timing, t.date]);

  // Terrain along the route and the warning regions it touches (loaded lazily)
  const [slopes, setSlopes] = useState<SlopeStats | null>(null);
  const [regions, setRegions] = useState<string[]>([]);
  useEffect(() => {
    setSlopes(null); setRegions([]);
    if (!a) return;
    let alive = true;
    const timer = setTimeout(() => {
      slopeAlong(a.points, a.cum).then(async (r) => {
        if (!alive) return;
        setSlopes(r);
        const step = Math.max(1, Math.floor(r.samples.length / 30));
        const ids = await Promise.all(r.samples.filter((_, i) => i % step === 0).map((q) => regionAt(q.lat, q.lon).catch(() => null)));
        if (alive) setRegions([...new Set(ids.filter((x): x is { id: string; name: string } => !!x).map((x) => x.id))]);
      }).catch(() => {});
    }, 500);
    return () => { alive = false; clearTimeout(timer); };
  }, [a]);

  const [horizons, setHorizons] = useState<Horizon[]>([]);
  useEffect(() => {
    setHorizons([]);
    if (!slopes || t.condition === 'schneefrei') return;
    let alive = true;
    horizonsAlong(slopes.samples).then((h) => alive && setHorizons(h)).catch(() => {});
    return () => { alive = false; };
  }, [slopes, t.condition]);

  const tb = useTourBulletin(regions, t.date, start, report);
  const bulletin = tb.bulletins.length ? tb.bulletins.reduce((m, b) => (b.maxLevel > m.maxLevel ? b : m)) : null;
  const eleRange = useMemo<[number, number] | null>(() => (a?.stats.minEle != null && a.stats.maxEle != null ? [a.stats.minEle, a.stats.maxEle] : null), [a]);
  const climate = useDangerClimate(regions, t.date, eleRange, !!slopes && tb.mode === 'none' && !tb.loading && tb.daysAhead > 0);

  const day = fc?.days.find((d) => d.date === t.date) ?? null;
  const wx = useMemo(() => {
    if (!fc || !a || a.stats.maxEle == null) return null;
    const end = timing?.endLate ?? timing?.end ?? start + 6 * 3600_000;
    if (!covers(fc.series, start - 72 * 3600_000, end)) return null;
    const snowy = t.condition !== 'schneefrei';
    const soft = snowy && slopes && timing ? softAlong(fc.series, fc.elevation, t.date, slopes.samples, (d) => timing.timeAt(d) ?? start, 30, horizons) : [];
    return {
      newSnow: snowBefore(fc.series, start, 72), drift: driftBefore(fc.series, start, null),
      night: snowy ? nightBefore(fc.series, fc.elevation, a.stats.maxEle, start) : null, soft,
    };
  }, [fc, a, timing, start, slopes, t.date, t.condition, horizons]);

  if (!a) return null;
  const tourDay = dateLong(t.date);
  const fit = slopes ? suitableLevel(slopes.samples) : null;

  let aval: ReactNode;
  if (tb.loading || (!slopes && !bulletin)) aval = <span className="muted"><Spinner size={14} /> wird geprüft …</span>;
  else if (bulletin) {
    const rl = eleRange ? levelForRange(bulletin, eleRange[0], eleRange[1]) : bulletin.maxLevel;
    const probs = [...new Set(bulletin.problems.map((x) => PROBLEMS[x.type]?.label).filter((x): x is string => !!x && !x.includes('Situation') && !x.includes('Kein')))];
    aval = <><b>Stufe {rl} ({DANGER[rl].label})</b>{probs.length ? ` · ${probs.join(', ')}` : ''}<br /><span className="muted" style={{ fontWeight: 400 }}>{tb.mode === 'valid' ? `Bericht für ${tourDay}` : `Aktueller Bericht – für ${tourDay} erscheint er am Vorabend`}</span></>;
  } else if (fit && tb.daysAhead > 0) {
    const okShare = climate ? Math.round((climate.counts.slice(0, fit.level + 1).reduce((x, y) => x + y, 0) / climate.days) * 100) : null;
    aval = <>Noch kein Bericht. Route passt bis <b>Stufe {fit.level}</b> ({DANGER[fit.level].label}){okShare != null ? <><br /><span className="muted" style={{ fontWeight: 400 }}>In früheren Wintern um dieses Datum an ca. {okShare} % der Tage machbar</span></> : null}</>;
  } else aval = <span className="muted">Kein Lawinenbericht für diesen Tag</span>;

  const warn: string[] = [];
  if (wx && wx.newSnow >= 20) warn.push(`${num(wx.newSnow)} cm Neuschnee in den 72 h vor dem Start – kritische Neuschneemenge möglich.`);
  if (wx?.night?.refreeze === 'none') warn.push('Schneedecke gefriert in der Nacht davor kaum – Nassschnee schon am Morgen.');
  if (wx?.soft.length) {
    const w = wx.soft[0];
    warn.push(`Steiler ${ASPECT_DE[ASPECTS[aspectIndex(w.aspect)]]}-Hang bei km ${num(w.d / 1000, 1)} ist schon aufgeweicht, wenn du ihn um ${clock(w.t)} erreichst – früher starten.`);
  }

  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <dl className="dl">
        <dt>Lawinenlage</dt>
        <dd style={{ display: 'flex', gap: 8, alignItems: 'flex-start', textAlign: 'right', justifyContent: 'flex-end' }}>{bulletin && <DangerBadge level={eleRange ? levelForRange(bulletin, eleRange[0], eleRange[1]) : bulletin.maxLevel} />}<span>{aval}</span></dd>
        <dt>Wetter ({meters(fc?.elevation ?? a.stats.maxEle)})</dt>
        <dd>{day ? <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}><WxIcon code={day.code} size={18} /> {temp(day.tmin)} / {temp(day.tmax)} · Böen {num(day.gustMax)} km/h{day.snow >= 1 ? ` · ${num(day.snow)} cm Schnee` : ''}</span>
          : <span className="muted">{tb.daysAhead > 5 ? 'Vorhersage ab ca. 6 Tage vorher' : fc ? '–' : 'wird geladen …'}</span>}</dd>
        {wx?.drift && <><dt>72 h vor dem Start</dt><dd>{num(wx.newSnow)} cm Neuschnee · Wind bis {num(wx.drift.maxWind)} km/h{wx.drift.windFrom != null ? ` aus ${windDirName(wx.drift.windFrom)}` : ''}</dd></>}
        {wx?.night && <><dt>Nacht davor</dt><dd>{wx.night.refreeze === 'good' ? 'gut gefroren' : wx.night.refreeze === 'weak' ? 'leicht gefroren' : 'kaum gefroren'} ({temp(wx.night.tmin)}, {wx.night.cloud < 30 ? 'klar' : wx.night.cloud < 70 ? 'teils bewölkt' : 'bewölkt'})</dd></>}
      </dl>
      {warn.map((w) => <div key={w} className="alert warn" style={{ padding: '6px 10px' }}><div className="alert-body small">{w}</div></div>)}
      <button type="button" className="btn sm" style={{ justifySelf: 'start' }} onClick={() => editSavedPlan(t)}><ShieldCheck size={16} /> Vollständigen Sicherheits-Check öffnen</button>
    </div>
  );
}
