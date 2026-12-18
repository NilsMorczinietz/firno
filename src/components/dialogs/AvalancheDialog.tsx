import { ExternalLink } from 'lucide-react';
import { Modal, Alert, DangerBadge, InfoTip, AspectRose } from '../ui';
import { useApp } from '../../store/app';
import { ASPECT_DE } from '../../lib/risk';
import { DANGER, PROBLEMS, PROVIDERS, SLF_FEEDBACK, bulletinFor, isExpired, elevationText, periodText, type RegionBulletin } from '../../services/avalanche';
import { dateLong, clock } from '../../lib/format';

/** Splits English bulletin texts into paragraphs (HTML-free). */
function Paras({ text, lang }: { text: string; lang: string }) {
  const parts = text.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').split(/\n+/).map((x) => x.trim()).filter(Boolean);
  return <>{parts.map((p, i) => <p key={i} lang={lang} style={{ margin: '0 0 8px' }}>{p}</p>)}</>;
}

export function AvalancheDialog({ regionId, bulletin }: { regionId: string; bulletin?: RegionBulletin }) {
  const close = useApp((s) => s.closeDialog);
  const report = useApp((s) => s.avalanche);
  const b = bulletin ?? bulletinFor(report, regionId);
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
      {isExpired(b) && <Alert kind="danger">Dieser Bericht ist abgelaufen und nicht mehr gültig. Ein neuerer Bericht liegt nicht vor (noch nicht veröffentlicht oder keine Verbindung). Nicht für die Tourenentscheidung verwenden, sondern den aktuellen Bericht auf der Seite des Lawinenwarndienstes prüfen.</Alert>}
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
              <span className="muted">{elevationText(r.elevation, b.regionId)}{periods.length > 1 ? ` · ${periodText(r.period)}` : ''}</span>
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
                  <p>{elevationText(p.elevation, b.regionId)}{periods.length > 1 || p.period !== 'all_day' ? ` · ${periodText(p.period)}` : ''}</p>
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
      {prov && <p className="small muted" style={{ margin: '8px 0 0' }}>Quelle: <a href={prov.url} target="_blank" rel="noopener noreferrer">{prov.credit ?? prov.name}</a>{prov.license ? `, ${prov.license}` : ''}{prov === PROVIDERS.CH ? '' : `, abgerufen über ${prov.via ?? 'avalanche.report'}`}. Texte unverändert übernommen, Darstellung von firno aufbereitet.{prov === PROVIDERS.CH && <> Beobachtungen aus dem Gelände helfen dem SLF: <a href={SLF_FEEDBACK} target="_blank" rel="noopener noreferrer">Rückmeldung an das SLF</a>.</>}</p>}
    </Modal>
  );
}
