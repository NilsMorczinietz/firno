import { useEffect, useMemo, useState } from 'react';
import { TriangleAlert, CircleX, Eye, Info } from 'lucide-react';
import { Modal, Alert, Spinner, InfoTip, TrackThumb } from '../ui';
import { useApp, toast, type ImportItem } from '../../store/app';
import { parseFiles, saveImports } from '../../services/importer';
import { analysisOf } from '../../hooks';
import { CONDITIONS, ACTIVITIES, type Condition, type Activity } from '../../lib/model';
import { km, meters, dur } from '../../lib/format';
import { bboxOf } from '../../lib/geo';
import { localDateString } from '../../lib/sun';
import { flyToBounds } from '../../map/controller';
import { importRoute } from '../../services/planner';

export function ImportDialog({ files, kind }: { files: File[]; kind?: ImportItem['kind'] }) {
  const s = useApp();
  const [items, setItems] = useState<ImportItem[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(0);
  const [skip, setSkip] = useState<Set<string>>(new Set());

  // Art kommt aus dem Reiter „Touren“ (gemacht) bzw. „Planen“ (geplant); ohne Reiter (z. B. Datei abgelegt) nach Dateiinhalt
  useEffect(() => { parseFiles(files).then((raw) => { const today = localDateString(); const it = kind ? raw.map((x) => ({ ...x, kind, date: kind === 'plan' && x.date < today ? today : x.date })) : raw; setItems(it); setSkip(new Set(it.filter((x) => x.error || x.warn?.startsWith('Sieht aus')).map((x) => x.id))); }); }, [files, kind]);

  const ok = (items ?? []).filter((i) => !i.error);
  const valid = ok.filter((i) => !skip.has(i.id));
  const multi = ok.length > 1;
  const nTrack = valid.filter((i) => i.kind === 'track').length, nPlan = valid.length - nTrack;
  const upd = (id: string, patch: Partial<ImportItem>) => setItems((list) => list!.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  const setAll = (patch: Partial<ImportItem>) => setItems((list) => list!.map((x) => (x.error || skip.has(x.id) ? x : { ...x, ...patch })));
  const stats = useMemo(() => new Map(ok.map((it) => [it.id, analysisOf(it.points).stats])), [items]); // eslint-disable-line react-hooks/exhaustive-deps
  const thumbs = useMemo(() => new Map(ok.map((it) => { const k = Math.max(1, Math.floor(it.points.length / 120)); return [it.id, it.points.filter((_, i) => i % k === 0).map((p) => [p.lon, p.lat] as [number, number])]; })), [items]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    if (!s.user) { s.openDialog({ type: 'auth', reason: 'Melde dich an, um deine Touren zu speichern. Die Auswahl musst du danach erneut hochladen.' }); return; }
    setBusy(true); setDone(0);
    try {
      const r = await saveImports(valid, setDone);
      if (r.failed.length) toast({ kind: 'error', text: `${r.failed.length} ${r.failed.length === 1 ? 'Tour konnte' : 'Touren konnten'} nicht gespeichert werden: ${r.failed[0].error}` });
      if (r.saved.length) {
        const learned = valid.some((i) => i.kind === 'track' && i.hasTime);
        toast({ kind: 'success', text: `${r.saved.length} ${r.saved.length === 1 ? 'Tour' : 'Touren'} gespeichert.${learned ? ' Dein Tempo-Modell wurde aktualisiert.' : ''}` });
      }
      s.closeDialog();
      s.setTab('touren');
      if (valid.length) s.setTab(nPlan > nTrack ? 'planen' : 'touren');
      if (r.saved.length === 1) s.select(r.saved[0]);
    } catch (e) { toast({ kind: 'error', text: (e as Error).message }); }
    setBusy(false);
  };

  const preview = (it: ImportItem) => {
    s.closeDialog();
    if (it.kind === 'plan' || !s.user) { s.setTab('planen'); void importRoute(it.points.map((p) => ({ ...p, t: null })), it.name); }
    else { s.setSelectedPoints(it.points); }
    flyToBounds(bboxOf(it.points));
  };

  const saveLabel = !s.user ? 'Anmelden & speichern'
    : valid.length === 1 ? (valid[0].kind === 'plan' ? 'Plan speichern' : 'Tour speichern')
    : `${valid.length} ${nPlan && !nTrack ? 'Pläne' : 'Touren'} speichern`;

  return (
    <Modal wide title={kind === 'plan' ? (files.length === 1 ? 'Geplante Tour importieren' : `${files.length} geplante Touren importieren`) : kind === 'track' ? (files.length === 1 ? 'Gemachte Tour importieren' : `${files.length} gemachte Touren importieren`) : files.length === 1 ? 'GPX importieren' : `${files.length} GPX-Dateien importieren`} onClose={() => !busy && s.closeDialog()}
      footer={items && (
        <>
          {busy ? (
            <div className="imp-progress" role="progressbar" aria-valuemin={0} aria-valuemax={valid.length} aria-valuenow={done} aria-label="Speichern">
              <i style={{ width: `${(done / Math.max(1, valid.length)) * 100}%` }} /><span>{done} von {valid.length} gespeichert</span>
            </div>
          ) : (
            <span className="small muted imp-sum">
              {valid.length === 0 ? 'Nichts ausgewählt' : [nTrack && `${nTrack} gemacht`, nPlan && `${nPlan} geplant`].filter(Boolean).join(' · ')}
            </span>
          )}
          <button type="button" className="btn" onClick={s.closeDialog} disabled={busy}>Abbrechen</button>
          <button type="button" className="btn primary" onClick={save} disabled={busy || valid.length === 0} aria-busy={busy}>
            {busy ? <><Spinner size={16} label="Wird gespeichert" /> Speichern …</> : saveLabel}
          </button>
        </>
      )}>
      {!items ? (
        <div className="imp-list" role="status" aria-label="Dateien werden ausgewertet">
          {files.slice(0, 3).map((f) => (
            <div key={f.name} className="imp-card imp-skel"><span className="skel" style={{ width: 56, height: 42 }} /><div className="skel-lines"><span className="skel" style={{ width: '55%', height: 16 }} /><span className="skel" style={{ width: '35%' }} /></div></div>
          ))}
        </div>
      ) : (
        <>
          {!s.user && <Alert kind="info">Du bist nicht angemeldet. Mit „Ansehen“ öffnest du eine Datei auf der Karte, ohne sie zu speichern.</Alert>}

          {multi && (
            <div className="imp-all">
              <span className="imp-all-label">Für alle ausgewählten</span>
              <select className="input" aria-label="Bedingung für alle" onChange={(e) => { if (e.target.value) setAll({ condition: e.target.value as Condition }); e.target.value = ''; }} defaultValue=""><option value="">Bedingung …</option>{CONDITIONS.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select>
              <select className="input" aria-label="Aktivität für alle" onChange={(e) => { if (e.target.value) setAll({ activity: e.target.value as Activity }); e.target.value = ''; }} defaultValue=""><option value="">Aktivität …</option>{ACTIVITIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select>
            </div>
          )}

          <div className="imp-list">
            {items.map((it) => {
              if (it.error) return (
                <div key={it.id} className="imp-card imp-err"><CircleX size={20} color="var(--danger)" aria-hidden="true" /><div><b>{it.fileName}</b><div className="err-text">{it.error}</div></div></div>
              );
              const st = stats.get(it.id)!;
              const on = !skip.has(it.id);
              const noTime = it.kind === 'track' && !it.hasTime;
              return (
                <div key={it.id} className="imp-card" data-off={!on} data-kind={it.kind}>
                  {multi && <input type="checkbox" className="check imp-check" aria-label={`${it.name} importieren`} checked={on} onChange={(e) => setSkip((x) => { const n = new Set(x); if (e.target.checked) n.delete(it.id); else n.add(it.id); return n; })} />}
                  <div className="imp-thumb"><TrackThumb coords={thumbs.get(it.id) ?? []} color={it.kind === 'plan' ? 'var(--plan)' : 'var(--track)'} /></div>
                  <div className="imp-main">
                    <input className="imp-name" value={it.name} onChange={(e) => upd(it.id, { name: e.target.value })} aria-label="Name der Tour" maxLength={120} />
                    <div className="imp-meta">
                      {!kind && <span className="imp-tag" data-kind={it.kind}>{it.kind === 'plan' ? 'Geplant' : 'Gemacht'}</span>}<span>{km(st.distance)}</span><span>↑ {meters(st.ascent)}</span>{it.hasTime && <span>{dur(st.movingTime)} in Bewegung</span>}<span className="muted">{it.fileName}</span>
                    </div>
                    <div className="imp-fields">
                      <label className="imp-f"><span>{it.kind === 'plan' ? 'Geplant für' : 'Datum'}</span><input type="date" className="input" value={it.date} onChange={(e) => e.target.value && upd(it.id, { date: e.target.value })} /></label>
                      <label className="imp-f"><span>Bedingung <InfoTip label="Warum die Bedingung?"><p>firno lernt getrennt, wie schnell du schneefrei, auf Winterwegen und im Tiefschnee bist. Vorschlag nach Jahreszeit – bitte prüfen.</p></InfoTip></span><select className="input" value={it.condition} onChange={(e) => upd(it.id, { condition: e.target.value as Condition })}>{CONDITIONS.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></label>
                      <label className="imp-f"><span>Aktivität</span><select className="input" value={it.activity} onChange={(e) => upd(it.id, { activity: e.target.value as Activity })}>{ACTIVITIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></label>
                    </div>
                    {(it.warn || noTime || (it.kind === 'plan' && it.hasTime)) && (
                      <div className="imp-notes">
                        {it.warn && <span className="imp-warn"><TriangleAlert size={13} aria-hidden="true" /> {it.warn}</span>}
                        {noTime && <span><Info size={13} aria-hidden="true" /> Ohne Zeitstempel – wird gespeichert, zählt aber nicht für dein Tempo-Modell.</span>}
                        {it.kind === 'plan' && it.hasTime && <span><Info size={13} aria-hidden="true" /> Die Datei enthält eine Aufzeichnung. Als Plan wird sie nicht für dein Tempo genutzt.</span>}
                      </div>
                    )}
                  </div>
                  <button type="button" className="btn ghost sm imp-view" onClick={() => preview(it)} title="Auf der Karte ansehen, ohne zu speichern"><Eye size={15} /> Ansehen</button>
                </div>
              );
            })}
          </div>
          {ok.length > 0 && <p className="small muted" style={{ margin: 0 }}>{kind === 'plan' ? 'Wird unter „Planen“ → „Meine Pläne“ gespeichert.' : kind === 'track' ? 'Wird unter „Touren“ gespeichert. Pausen, Höhenmeter (geglättet) und Gehzeit erkennt firno automatisch.' : 'Dateien mit Zeitstempeln landen als gemachte Touren unter „Touren“, Routen ohne Zeit als Pläne unter „Planen“.'}</p>}
        </>
      )}
    </Modal>
  );
}
