// Tour-day conditions for a saved plan in the read-only detail view: a compact summary (avalanche situation or outlook,
// snow depth, weather, night before) and the complete safety check to expand – without switching to the editor.

import { useMemo, useState, type ReactNode } from 'react';
import { ShieldCheck, ChevronDown } from 'lucide-react';
import { useApp } from '../store/app';
import { useModel, useSelectedAnalysis } from '../hooks';
import { predict } from '../lib/model';
import { levelForRange, DANGER, PROBLEMS } from '../services/avalanche';
import type { TrackDoc } from '../services/db';
import { useSafetyCheck, SafetyDetails, dangerOutlook } from './SafetyCheck';
import { DangerBadge, WxIcon, Spinner } from './ui';
import { dateLong, meters, num, temp } from '../lib/format';

export function PlanDayCard({ t }: { t: TrackDoc }) {
  const a = useSelectedAnalysis();
  const model = useModel(t.activity);
  const pred = useMemo(() => (a && a.segments.length ? predict(model, a.segments, t.condition, t.plan?.buffer ?? 1) : null), [a, model, t.condition, t.plan?.buffer]);
  const sc = useSafetyCheck({ a, pred, date: t.date, startTime: t.plan?.startTime ?? '08:30', condition: t.condition, track: t });
  const [open, setOpen] = useState(false);
  const canEdit = useApp((s) => !!s.user);

  if (!a) return null;
  const { bulletin, tb, eleRange, day, fc, wx, climateWx, snowTop, snowLow, climate, fit, top } = sc;
  const tourDay = dateLong(t.date);

  let aval: ReactNode;
  let level: number | null = null;
  if (tb.loading || (!sc.slopes && !bulletin)) aval = <span className="muted"><Spinner size={14} /> wird geprüft …</span>;
  else if (bulletin) {
    level = eleRange ? levelForRange(bulletin, eleRange[0], eleRange[1]) : bulletin.maxLevel;
    const probs = [...new Set(bulletin.problems.map((x) => PROBLEMS[x.type]?.label).filter((x): x is string => !!x && !x.includes('Situation') && !x.includes('Kein')))];
    aval = <><b>Stufe {level} ({DANGER[level].label})</b>{probs.length ? ` · ${probs.join(', ')}` : ''}<br /><span className="muted" style={{ fontWeight: 400 }}>{tb.mode === 'valid' ? `Bericht für ${tourDay}` : `Aktueller Bericht – für ${tourDay} erscheint er am Vorabend`}</span></>;
  } else if (fit && tb.daysAhead > 0) {
    const o = climate ? dangerOutlook(climate) : null;
    aval = <>{o ? <>Erwartet meist <b>Stufe {o.typical}</b>{o.alt ? `, ${o.alt.word} ${o.alt.level}` : ''}</> : climate === undefined ? <span className="muted"><Spinner size={14} /> Ausblick wird geladen …</span> : 'Noch kein Bericht'}
      <br /><span className="muted" style={{ fontWeight: 400 }}>Route passt bis Stufe {fit.level} ({DANGER[fit.level].label}){o ? ' · Ausblick aus früheren Wintern' : ''}</span></>;
  } else aval = <span className="muted">Kein Lawinenbericht für diesen Tag</span>;

  const snow = wx?.snowDepth != null ? `ca. ${num(wx.snowDepth * 100)} cm am höchsten Punkt (Modell)`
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
      <button type="button" className={`check-toggle${counts.danger ? ' danger' : counts.warn ? ' warn' : ''}`} aria-expanded={open} onClick={() => setOpen(!open)}>
        <ShieldCheck size={18} aria-hidden="true" />
        <span><b>Sicherheits-Check</b> · {summary}</span>
        <ChevronDown size={18} className="cat-chev" aria-hidden="true" style={{ transform: open ? 'rotate(180deg)' : undefined }} />
      </button>
      {open && (
        <div style={{ display: 'grid', gap: 8 }}>
          <SafetyDetails sc={sc} date={t.date} />
          {canEdit && <p className="small muted" style={{ margin: 0 }}>Kritische Stellen sind rot auf der Karte. Mit „markieren“ werden sie als Gefahrenstellen in der Tour gespeichert.</p>}
        </div>
      )}
    </div>
  );
}
