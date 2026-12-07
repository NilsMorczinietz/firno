import { ExternalLink } from 'lucide-react';
import { Modal, Alert, DangerBadge, InfoTip } from '../ui';
import { useApp } from '../../store/app';
import { DANGER, PROBLEMS, PROVIDERS, bulletinFor, elevationText, periodText } from '../../services/avalanche';
import { dateLong, clock } from '../../lib/format';

const ASPECTS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const ASPECT_DE: Record<string, string> = { N: 'N', NE: 'NO', E: 'O', SE: 'SO', S: 'S', SW: 'SW', W: 'W', NW: 'NW' };

/** Expositionsrose: betroffene Hangrichtungen gefüllt. */
export function AspectRose({ aspects, size = 92 }: { aspects: string[]; size?: number }) {
  const c = size / 2, r = c - 12;
  const set = new Set(aspects.map((a) => a.toUpperCase()));
  return (
    <svg className="aspect-rose" width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`Betroffene Hangrichtungen: ${aspects.map((a) => ASPECT_DE[a.toUpperCase()] ?? a).join(', ') || 'keine Angabe'}`}>
      {ASPECTS.map((a, i) => {
        const a0 = ((i * 45 - 22.5 - 90) * Math.PI) / 180, a1 = ((i * 45 + 22.5 - 90) * Math.PI) / 180;
        const d = `M${c},${c} L${c + r * Math.cos(a0)},${c + r * Math.sin(a0)} A${r},${r} 0 0 1 ${c + r * Math.cos(a1)},${c + r * Math.sin(a1)} Z`;
        return <path key={a} d={d} fill={set.has(a) ? 'var(--ink)' : 'var(--bg-2)'} stroke="var(--line-2, var(--line))" strokeWidth="1" />;
      })}
      {['N', 'O', 'S', 'W'].map((l, i) => {
        const ang = ((i * 90 - 90) * Math.PI) / 180;
        return <text key={l} x={c + (r + 7) * Math.cos(ang)} y={c + (r + 7) * Math.sin(ang) + 3.5} fontSize="10" textAnchor="middle" fill="var(--ink-3)" fontWeight="600">{l}</text>;
      })}
    </svg>
  );
}

/** Zerlegt englische Lagetexte in Absätze (HTML-frei). */
function Paras({ text, lang }: { text: string; lang: string }) {
  const parts = text.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').split(/\n+/).map((x) => x.trim()).filter(Boolean);
  return <>{parts.map((p, i) => <p key={i} lang={lang} style={{ margin: '0 0 8px' }}>{p}</p>)}</>;
}

export function AvalancheDialog({ regionId }: { regionId: string }) {
  const close = useApp((s) => s.closeDialog);
  const report = useApp((s) => s.avalanche);
  const b = bulletinFor(report, regionId);
  if (!b) return <Modal title="Lawinenlagebericht" onClose={close}><Alert kind="warn">Für diese Region liegt aktuell kein Lagebericht vor. Außerhalb der Wintersaison werden keine Berichte veröffentlicht.</Alert></Modal>;

  const prov = PROVIDERS[b.provider] ?? PROVIDERS[b.regionId.slice(0, 5)];
  const periods = [...new Set(b.ratings.map((r) => r.period))];
  const en = b.lang !== 'de';

  return (
    <Modal wide title="Lawinenlagebericht" onClose={close}
      footer={<>
        {prov && <a className="btn" href={prov.url} target="_blank" rel="noopener noreferrer" style={{ marginRight: 'auto' }}><ExternalLink size={16} /> {prov.name}</a>}
        <button type="button" className="btn primary" onClick={close}>Schließen</button>
      </>}>
      <div className="danger-row" style={{ background: DANGER[b.maxLevel].color, color: DANGER[b.maxLevel].ink }}>
        <DangerBadge level={b.maxLevel} size={44} />
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 20, fontWeight: 800 }}>Stufe {b.maxLevel} · {DANGER[b.maxLevel].label}</div>
          <div style={{ fontWeight: 600 }}>{b.regionName}</div>
        </div>
      </div>
      {Date.parse(b.validTo) < Date.now() && <Alert kind="danger">Dieser Bericht ist abgelaufen (gespeicherter Stand ohne Verbindung) – nicht für die Tourenentscheidung verwenden. Aktuellen Bericht laden, sobald du wieder Netz hast.</Alert>}
      <p className="small muted" style={{ margin: 0 }}>
        Gültig {dateLong(b.validFrom)} {clock(new Date(b.validFrom))} Uhr bis {new Date(b.validTo).toDateString() !== new Date(b.validFrom).toDateString() ? `${dateLong(b.validTo)} ` : ''}{clock(new Date(b.validTo))} Uhr · veröffentlicht {dateLong(b.published)} {clock(new Date(b.published))} Uhr
      </p>

      <div>
        <div className="sec-title">Gefahrenstufen <InfoTip><p>Die europäische Lawinengefahrenskala hat 5 Stufen. Bereits ab Stufe 3 („erheblich“) passieren die meisten tödlichen Unfälle. Stufen können sich nach Höhe und Tageszeit unterscheiden.</p></InfoTip></div>
        <div style={{ display: 'grid', gap: 6 }}>
          {b.ratings.map((r, i) => (
            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <DangerBadge level={r.level} size={26} />
              <b style={{ minWidth: 80 }}>{DANGER[r.level].label}</b>
              <span className="muted">{elevationText(r.elevation)}{periods.length > 1 ? ` · ${periodText(r.period)}` : ''}</span>
            </div>
          ))}
        </div>
      </div>

      {b.problems.length > 0 && (
        <div>
          <div className="sec-title">Lawinenprobleme</div>
          <div style={{ display: 'grid', gap: 8 }}>
            {b.problems.map((p, i) => (
              <div className="problem" key={i}>
                <AspectRose aspects={p.aspects} />
                <div style={{ flex: 1 }}>
                  <h4>{PROBLEMS[p.type]?.label ?? p.type} <InfoTip><p>{PROBLEMS[p.type]?.help ?? 'Lawinenproblem laut Lagebericht.'}</p></InfoTip></h4>
                  <p>{elevationText(p.elevation)}{periods.length > 1 || p.period !== 'all_day' ? ` · ${periodText(p.period)}` : ''}</p>
                  <p>Hangrichtungen: {p.aspects.length ? p.aspects.map((a) => ASPECT_DE[a.toUpperCase()] ?? a).join(', ') : 'alle'}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {(b.headline || b.highlights || b.activity || b.snowpack || b.tendency) && (
        <div>
          <div className="sec-title">Beurteilung {en && <span className="small muted">(Originaltext, Englisch)</span>}</div>
          {b.headline && <p lang={b.lang} style={{ fontWeight: 650, margin: '0 0 8px' }}>{b.headline}</p>}
          {b.highlights && <Paras text={b.highlights} lang={b.lang} />}
          {b.activity && <><h4 style={{ margin: '10px 0 4px' }}>Gefahrenbeschreibung</h4><Paras text={b.activity} lang={b.lang} /></>}
          {b.snowpack && <><h4 style={{ margin: '10px 0 4px' }}>Schneedecke</h4><Paras text={b.snowpack} lang={b.lang} /></>}
          {b.tendency && <><h4 style={{ margin: '10px 0 4px' }}>Tendenz</h4><Paras text={b.tendency} lang={b.lang} /></>}
        </div>
      )}
      <Alert kind="info">Der Lagebericht ersetzt keine eigene Beurteilung vor Ort. Maßgeblich ist immer der Originalbericht des Lawinenwarndienstes.</Alert>
    </Modal>
  );
}
