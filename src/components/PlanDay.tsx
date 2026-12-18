// Read-only view of a plan (own, shared with me, or opened via a share link): all key figures of the planner and the
// tour-day conditions with the complete safety check – everything the planner sees, without editing.

import { Fragment, useMemo, type ReactNode } from 'react';
import { ShieldCheck, ChevronDown, TriangleAlert } from 'lucide-react';
import { useModel, useSelectedAnalysis, type ViewTiming } from '../hooks';
import { CONDITIONS, ACTIVITIES, type Condition, type Activity } from '../lib/model';
import { predictPlan } from '../lib/pauses';
import { sunTimes } from '../lib/sun';
import { levelForRange, DANGER, PROBLEMS } from '../services/avalanche';
import type { Marker, PlanInfo, TrackDoc } from '../services/db';
import { focusRisk } from '../map/controller';
import { useSafetyCheck, SafetyDetails, dangerOutlook } from './SafetyCheck';
import { DangerBadge, WxIcon, Spinner, InfoTip, useSessionState } from './ui';
import { clock, dateDay, dur, meters, num, pct, temp } from '../lib/format';

/** What the read-only views need of a plan – a TrackDoc or a ShareDoc. */
export interface PlanLike { date: string; condition: Condition; activity: Activity; plan?: PlanInfo; markers: Marker[]; stats: { dinTime?: number | null } }

const ROUTING: Record<string, string> = { 'hiking-mountain': 'Wanderwege', winter: 'Winter', shortest: 'Kürzester Weg', straight: 'Gerade Linie' };
const BUFFER: Record<string, string> = { 1: 'kein', 1.1: '+10 %', 1.2: '+20 %', 1.35: '+35 %' };

/** The planner's key figures: forecast with range and breaks, times, daylight and the settings behind the numbers. */
export function PlanFacts({ t, timing }: { t: PlanLike; timing: ViewTiming | null }) {
  const a = useSelectedAnalysis();
  const model = useModel(t.activity);
  const p = t.plan;
  const pred = useMemo(() => (a && a.segments.length ? predictPlan(model, a, t.condition, p, t.markers) : null), [a, model, t.condition, p, t.markers]);
  if (!a) return null;
  // The planner's own numbers (saved with the plan) – shared viewers see the same as the planner
  const f = p?.predicted ?? (pred ? { total: pred.total, low: pred.low, high: pred.high, moving: pred.moving } : null);
  let top = 0; a.ele.forEach((e, i) => { if (e != null && e > (a.ele[top] ?? -1e9)) top = i; });
  const sun = sunTimes(a.points[0].lat, a.points[0].lon, t.date);
  const plan = timing?.source === 'plan' ? timing : null;
  return (
    <div className="card" style={{ display: 'grid', gap: 6 }}>
      {f && <div className="small"><b style={{ fontSize: 16 }}>{dur(f.total)}</b> Gehzeit-Prognose <span className="muted">· {dur(f.low)}–{dur(f.high)} (80 %) · inkl. {dur(f.total - f.moving)} Pausen</span></div>}
      <dl className="dl">
        {plan && <><dt>Start</dt><dd>{clock(plan.start)} Uhr</dd></>}
        {plan && a.ele[top] != null && <><dt>Höchster Punkt</dt><dd>{meters(a.ele[top])} · ca. {clock(plan.timeAt(a.cum[top]))}</dd></>}
        {pred?.rests.map((r) => {
          const at = plan?.timeAt(r.d);
          return <Fragment key={r.id ?? r.d}><dt>Rast{r.label ? ` · ${r.label}` : ''}</dt><dd>{at != null ? `${clock(at)}–${clock(at + r.sec * 1000)}` : dur(r.sec)}</dd></Fragment>;
        })}
        {plan && <><dt>Ankunft</dt><dd>{clock(plan.end)}{plan.endLate ? <span className="muted"> (bis {clock(plan.endLate)})</span> : null}</dd></>}
        <dt>Sonne</dt><dd>{clock(sun.sunrise)}–{clock(sun.sunset)}</dd>
        <dt>Dunkel ab</dt><dd>{clock(sun.dusk)}</dd>
        {f && <><dt>Gehzeit / DAV</dt><dd>{dur(f.moving)} / {dur(pred?.din ?? t.stats.dinTime ?? null)}</dd></>}
        <dt>Bedingung</dt><dd>{CONDITIONS.find((c) => c.id === t.condition)?.label ?? t.condition}</dd>
        <dt>Aktivität</dt><dd>{ACTIVITIES.find((c) => c.id === t.activity)?.label ?? t.activity}</dd>
        <dt>Zuschlag</dt><dd>{BUFFER[String(p?.buffer ?? 1)] ?? `×${p?.buffer}`}</dd>
        {pred && <><dt>Pausen unterwegs</dt><dd>{p?.pauseRatio != null ? (p.pauseRatio === 0 ? 'keine' : pct(p.pauseRatio)) : 'automatisch'}</dd></>}
        <dt>Wegführung</dt><dd>{p?.profile ? ROUTING[p.profile] ?? p.profile : 'GPX-Import'}</dd>
      </dl>
    </div>
  );
}

/** Tour-day conditions and the safety check. `track` = own or co-edited tour (enables "Markieren"); null for share links. */
export function PlanDayCard({ t, track = null }: { t: PlanLike; track?: TrackDoc | null }) {
  const a = useSelectedAnalysis();
  const model = useModel(t.activity);
  const pred = useMemo(() => (a && a.segments.length ? predictPlan(model, a, t.condition, t.plan, t.markers) : null), [a, model, t.condition, t.plan, t.markers]);
  const sc = useSafetyCheck({ a, pred, date: t.date, startTime: t.plan?.startTime ?? '08:30', condition: t.condition, track });
  const [open, setOpen] = useSessionState('planday:check', false);
  const [allSpots, setAllSpots] = useSessionState('planday:spots', false);

  if (!a) return null;
  const { bulletin, tb, eleRange, day, fc, wx, climateWx, snowTop, snowLow, climate, fit, top, riskSpots } = sc;

  let aval: ReactNode;
  let level: number | null = null;
  if (tb.loading || (!sc.slopes && !bulletin)) aval = <span className="muted"><Spinner size={14} /> wird geprüft …</span>;
  else if (bulletin) {
    level = eleRange ? levelForRange(bulletin, eleRange[0], eleRange[1]) : bulletin.maxLevel;
    const probs = [...new Set(bulletin.problems.map((x) => PROBLEMS[x.type]?.label).filter((x): x is string => !!x && !x.includes('Situation') && !x.includes('Kein')))];
    aval = <><b>Stufe {level} ({DANGER[level].label})</b>{probs.length ? ` · ${probs.join(', ')}` : ''}<br /><span className="muted" style={{ fontWeight: 400 }}>{tb.mode === 'valid' ? `Bericht für ${dateDay(t.date)}` : 'vorläufig, Bericht kommt am Vorabend'}</span></>;
  } else if (fit && tb.daysAhead > 0) {
    const o = climate ? dangerOutlook(climate) : null;
    aval = <>{o ? <>Erwartet meist <b>Stufe {o.typical}</b>{o.alt ? `, ${o.alt.word} Stufe ${o.alt.level}` : ''}</> : climate === undefined ? <span className="muted"><Spinner size={14} /> Ausblick wird geladen …</span> : 'Noch kein Bericht'}
      <br /><span className="muted" style={{ fontWeight: 400 }}>Route passt bis Stufe {fit.level}{o ? ' · Schätzung von firno aus früheren Wintern' : ''}</span></>;
  } else aval = <span className="muted">Kein Lawinenbericht für diesen Tag</span>;

  const snow = wx?.snowDepth != null ? `ca. ${num(wx.snowDepth * 100)} cm oben (Modell)`
    : snowTop ? `ca. ${snowTop.med} cm oben${snowLow ? `, ${snowLow.med} cm am Start` : ''}` : null;
  const counts = { danger: sc.checks.filter((c) => c.kind === 'danger').length, warn: sc.checks.filter((c) => c.kind === 'warn').length };
  const summary = counts.danger ? `${counts.danger} kritisch${counts.warn ? `, ${counts.warn} Hinweise` : ''}` : counts.warn ? `${counts.warn} ${counts.warn === 1 ? 'Hinweis' : 'Hinweise'}` : sc.slopes ? 'nichts Auffälliges' : 'wird geprüft …';

  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <dl className="dl">
        <dt>Lawinenlage</dt>
        <dd style={{ display: 'flex', gap: 8, alignItems: 'flex-start', textAlign: 'right', justifyContent: 'flex-end' }}>{level != null && <DangerBadge level={level} />}<span>{aval}</span></dd>
        <dt>Wetter ({meters(fc?.elevation ?? top?.ele)})</dt>
        <dd>{day ? <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}><WxIcon code={day.code} size={18} /> {temp(day.tmin)} / {temp(day.tmax)} · Böen {num(day.gustMax)} km/h{day.snow >= 1 ? ` · ${num(day.snow)} cm Schnee` : ''}</span>
          : climateWx ? <>typisch {temp(climateWx.tmin[0])} / {temp(climateWx.tmax[0])} <span className="muted">(frühere Jahre)</span></>
            : <span className="muted">{fc ? '–' : 'wird geladen …'}</span>}</dd>
        {snow && <><dt>Schneehöhe</dt><dd>{snow}{!wx && snowTop ? <span className="muted"> (frühere Jahre)</span> : null}</dd></>}
        {wx?.drift && <><dt>72 h vor dem Start</dt><dd>{num(wx.newSnow)} cm Neuschnee · Wind bis {num(wx.drift.maxWind)} km/h</dd></>}
        {wx?.snowy && wx.night && <><dt>Nacht davor</dt><dd>{wx.night.refreeze === 'good' ? 'gut gefroren' : wx.night.refreeze === 'weak' ? 'leicht gefroren' : 'kaum gefroren'} ({temp(wx.night.tmin)})</dd></>}
      </dl>
      {riskSpots.length > 0 && (
        <div className="risk-spots" aria-label="Kritische Stellen">
          <div className="small" style={{ display: 'flex', gap: 6, alignItems: 'center' }}><TriangleAlert size={15} aria-hidden="true" /><b>Kritische Stellen ({riskSpots.length})</b>
            <InfoTip><p>Antippen zeigt die Stelle auf der Karte, mit Begründung.</p><p>Eigene Auswertung von firno, keine Aussage des Lawinenwarndienstes.</p><p>Rot: nach der Reduktionsmethode für die Lawinenlage zu steil bzw. im Auslauf eines zu steilen Hangs. Orange: Grenzbereich. Gestrichelt = Auslaufbereich, roter Punkt = Anrissgebiet darüber.</p></InfoTip></div>
          {(allSpots ? riskSpots : riskSpots.slice(0, 4)).slice().sort((p, q) => p.d - q.d).map((x) => (
            <button key={`${x.kind}${x.d}`} type="button" className={`risk-spot c${x.cls}`} onClick={() => focusRisk(x.at.lat, x.at.lon, x.title, x.why, x.cls, x.look)}>
              <span className="dot" aria-hidden="true" />{x.title}
            </button>
          ))}
          {riskSpots.length > 4 && (
            <button type="button" className="btn ghost sm" style={{ justifySelf: 'start' }} aria-expanded={allSpots} onClick={() => setAllSpots(!allSpots)}>
              <ChevronDown size={16} aria-hidden="true" style={{ transform: allSpots ? 'rotate(180deg)' : undefined }} /> {allSpots ? 'Weniger anzeigen' : `${riskSpots.length - 4} weitere anzeigen`}
            </button>
          )}
        </div>
      )}
      <button type="button" className={`check-toggle${counts.danger ? ' danger' : counts.warn ? ' warn' : ''}`} aria-expanded={open} onClick={() => setOpen(!open)}>
        <ShieldCheck size={18} aria-hidden="true" />
        <span><b>Sicherheits-Check</b> · {summary}</span>
        <ChevronDown size={18} className="cat-chev" aria-hidden="true" style={{ transform: open ? 'rotate(180deg)' : undefined }} />
      </button>
      {open && <div style={{ display: 'grid', gap: 8 }}><SafetyDetails sc={sc} date={t.date} /></div>}
    </div>
  );
}
