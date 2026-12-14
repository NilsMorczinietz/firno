import { localDateString } from '../lib/sun';
import { useMemo, useRef, useState } from 'react';
import { Upload, Search, Footprints, LogIn, ChevronDown, ArrowDownUp, FolderOpen, Map as MapIcon, Trash2, LogOut, PenLine } from 'lucide-react';
import { useApp, toast } from '../store/app';
import { deleteTrack, removeEditor, isSharedIn } from '../services/db';
import { flyToBounds } from '../map/controller';
import { editSavedPlan } from '../services/planner';
import { retryTracks } from '../services/auth';
import { useModel } from '../hooks';
import { decodeTrack } from '../lib/codec';
import { km, meters, dur, dateShort, pct } from '../lib/format';
import { CONDITIONS, relativeSpeed } from '../lib/model';
import { GRADE_BINS } from '../lib/analysis';
import { InfoTip, TrackThumb, Alert, KebabMenu, Section } from './ui';
import { TrackDetail } from './TrackDetail';

export function condChip(c: string) {
  return <span className={`chip ${c === 'winterweg' ? 'winter' : c === 'tiefschnee' ? 'deep' : ''}`}>{CONDITIONS.find((x) => x.id === c)?.label ?? c}</span>;
}

/** Black primary action „GPX importieren“ (opens the file picker; drag & drop works anywhere). */
export function GpxButton({ label = 'GPX importieren', className = 'btn primary', kind }: { label?: string; className?: string; kind?: 'track' | 'plan' }) {
  const input = useRef<HTMLInputElement>(null);
  const open = useApp((s) => s.openDialog);
  return (
    <>
      <button type="button" className={className} onClick={() => input.current?.click()}><Upload size={18} /> {label}</button>
      <input ref={input} type="file" accept=".gpx,application/gpx+xml" multiple hidden onChange={(e) => { if (e.target.files?.length) open({ type: 'import', files: Array.from(e.target.files), kind }); e.target.value = ''; }} />
    </>
  );
}

function ModelSection() {
  const m = useModel();
  const [open, setOpen] = useState(false);
  const rel = relativeSpeed(m);
  const overall = 1 / m.globalFactor;
  const acc = Math.round((Math.exp(1.2816 * m.sigma) - 1) * 100);
  const summary = m.nTracks === 0 ? 'DAV-Formel' : overall >= 1 ? `${pct(overall - 1)} schneller als DAV` : `${pct(1 - overall)} langsamer als DAV`;
  return (
    <Section title={<>Dein Tempo <span className="cat-sub">{summary}</span></>} defaultOpen={false}>
      <div className="sec-pad">
      <p className="small muted" style={{ margin: 0, display: 'flex', gap: 6, alignItems: 'flex-start' }}>
        <span style={{ flex: 1 }}>{m.nTracks === 0 ? 'Noch keine Touren mit Zeitstempel. Prognosen nutzen die DAV-Formel.' : <>Aus {m.nTracks} {m.nTracks === 1 ? 'Tour' : 'Touren'} gelernt.</>}</span>
        <InfoTip label="Wie funktioniert die Zeitprognose?">
          <p>Grundlage ist die DAV-Gehzeitformel (DIN 33466): 4 km/h in der Ebene, 300 Hm/h bergauf, 500 Hm/h bergab.</p>
          <p>firno vergleicht jeden 100-m-Abschnitt deiner Touren mit der Formel, getrennt nach Steigung und Bedingung (schneefrei, Winterweg, Tiefschnee). Pausen werden erkannt und separat gelernt: kurze Stopps und Rasten ab 10 Minuten getrennt. Rasten kannst du beim Planen mit Ort und Dauer einplanen.</p>
          <p>Die Genauigkeit wird ehrlich gemessen: Jede Tour wird mit den übrigen vorhergesagt und mit deiner echten Zeit verglichen.</p>
        </InfoTip>
      </p>
      {m.nTracks > 0 && (
        <>
          <div className="stats" style={{ marginTop: 10, gridTemplateColumns: 'repeat(3, minmax(0,1fr))' }}>
            <div className="stat"><b>{m.sigmaFromData ? `±${acc} %` : '–'}</b><span>Genauigkeit</span></div>
            <div className="stat" title={`Alle Pausen ${pct(m.pauseRatio)} der Gehzeit, davon kurze Stopps ${pct(m.shortPauseRatio)}`}><b>{pct(m.pauseRatio)}</b><span>Pausen ({pct(m.shortPauseRatio)} kurz)</span></div>
            <div className="stat"><b>{CONDITIONS.filter((c) => m.condCount[c.id] > 0).length}/3</b><span>Bedingungen</span></div>
          </div>
          <button type="button" className="btn ghost sm" style={{ marginTop: 8 }} aria-expanded={open} onClick={() => setOpen(!open)}>
            Tempo nach Steigung <ChevronDown size={16} style={{ transform: open ? 'rotate(180deg)' : undefined }} />
          </button>
          {open && (
            <div className="bars" style={{ marginTop: 6 }}>
              {GRADE_BINS.map((b, i) => {
                const v = rel[i];
                const w = Math.min(50, Math.abs(v - 1) * 100);
                const enough = m.binWeight[i] > 900;
                return (
                  <div className="bar" key={b.id} title={enough ? undefined : 'Wenig Daten, Wert nahe der Formel'}>
                    <span>{b.label}</span>
                    <div className="bar-track">
                      <div className="bar-mid" />
                      <div className="bar-fill" style={{ left: v >= 1 ? '50%' : `${50 - w}%`, width: `${w}%`, background: v >= 1 ? 'var(--ok)' : 'var(--warn)', opacity: enough ? 1 : 0.4 }} />
                    </div>
                    <b>{v >= 1 ? '+' : '−'}{Math.round(Math.abs(v - 1) * 100)} %</b>
                  </div>
                );
              })}
              <p className="small muted" style={{ margin: '4px 0 0' }}>Mitte = DAV-Formel. Grün = schneller, orange = langsamer. Blasse Balken: noch wenig Daten.</p>
              <div className="small" style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                {CONDITIONS.map((c) => <span key={c.id}>{c.label}: <b>×{m.condFactor[c.id].toLocaleString('de-DE', { maximumFractionDigits: 2 })}</b> <span className="muted">({m.condCount[c.id]})</span></span>)}
              </div>
            </div>
          )}
          {m.nTracks < 5 && <p className="small muted" style={{ margin: '8px 0 0' }}>Tipp: Ab etwa 5–15 Touren wird die Prognose deutlich genauer.</p>}
        </>
      )}
      </div>
    </Section>
  );
}

type Sort = 'neu' | 'alt' | 'name' | 'lang' | 'hoch';
const SORTS: { id: Sort; label: string }[] = [
  { id: 'neu', label: 'Neueste' }, { id: 'alt', label: 'Älteste' }, { id: 'name', label: 'Name A–Z' },
  { id: 'lang', label: 'Längste' }, { id: 'hoch', label: 'Höhenmeter' },
];
const fMonth = new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric' });
const monthKey = (d: string | number | Date) => fMonth.format(new Date(d));

/** List of saved tours of one kind (done or planned) with search, sorting and actions. */
export function TourList({ kind }: { kind: 'track' | 'plan' }) {
  const user = useApp((s) => s.user);
  const tracks = useApp((s) => s.tracks);
  const loaded = useApp((s) => s.tracksLoaded);
  const selectedId = useApp((s) => s.selectedId);
  const select = useApp((s) => s.select);
  const open = useApp((s) => s.openDialog);
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<Sort>('neu');
  const all = useMemo(() => tracks.filter((t) => t.kind === kind), [tracks, kind]);

  const list = useMemo(() => {
    const ql = q.trim().toLowerCase();
    const l = all.filter((t) => !ql || t.name.toLowerCase().includes(ql));
    const time = (t: typeof l[number]) => new Date(t.date).getTime();
    const cmp: Record<Sort, (a: typeof l[number], b: typeof l[number]) => number> = {
      neu: (a, b) => time(b) - time(a), alt: (a, b) => time(a) - time(b), name: (a, b) => a.name.localeCompare(b.name, 'de'),
      lang: (a, b) => b.stats.distance - a.stats.distance, hoch: (a, b) => b.stats.ascent - a.stats.ascent,
    };
    return [...l].sort(cmp[sort]);
  }, [all, q, sort]);
  const groups = useMemo(() => {
    if (sort !== 'neu' && sort !== 'alt') return [{ key: '', items: list }];
    if (kind === 'plan' && sort === 'neu') {
      // Plans: upcoming first (next date on top), then past ones – headings only if both exist
      const today = localDateString();
      const up = list.filter((t) => t.date >= today).sort((a, b) => a.date.localeCompare(b.date));
      const past = list.filter((t) => t.date < today).sort((a, b) => b.date.localeCompare(a.date));
      if (!up.length || !past.length) return [{ key: '', items: up.length ? up : past }];
      return [{ key: 'Anstehend', items: up }, { key: 'Vergangen', items: past }];
    }
    // Tours: month headings only for longer lists
    if (all.length <= 4) return [{ key: '', items: list }];
    const g: { key: string; items: typeof list }[] = [];
    for (const t of list) { const k = monthKey(t.date); if (g.at(-1)?.key !== k) g.push({ key: k, items: [] }); g.at(-1)!.items.push(t); }
    return g;
  }, [list, sort, kind, all.length]);
  const previews = useMemo(() => new Map(list.map((t) => { try { return [t.id, decodeTrack(t.preview).map((p) => [p.lon, p.lat] as [number, number])]; } catch { return [t.id, []]; } })), [list]);
  if (!user) return null;

  const remove = (t: typeof tracks[number]) => open({
    type: 'confirm', title: t.kind === 'plan' ? 'Plan löschen?' : 'Tour löschen?', danger: true, confirmLabel: 'Endgültig löschen',
    text: `„${t.name}“ wird mit allen Markierungen gelöscht${t.shareId ? ' und die Freigabe beendet' : ''}. Das lässt sich nicht rückgängig machen.`,
    onConfirm: async () => { await deleteTrack(user.uid, t); toast({ kind: 'success', text: 'Gelöscht.' }); },
  });
  const leave = (t: typeof tracks[number]) => open({
    type: 'confirm', title: 'Aus deiner Liste entfernen?', confirmLabel: 'Entfernen',
    text: `Du kannst „${t.name}“ danach nicht mehr bearbeiten. ${t.ownerName ?? 'Die Besitzerin bzw. der Besitzer'} behält die Tour.`,
    onConfirm: async () => { await removeEditor(t.ownerUid!, t.id, user.uid); toast({ kind: 'success', text: 'Aus deiner Liste entfernt.' }); },
  });

  return (
    <>
      {all.length > 4 && (
        <div className="tbar">
          <label className="tsearch">
            <span className="sr">{kind === 'plan' ? 'Pläne durchsuchen' : 'Touren durchsuchen'}</span>
            <Search size={16} aria-hidden="true" />
            <input className="input" placeholder="Suchen …" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
          <label className="tsort"><span className="sr">Sortierung</span>
            <ArrowDownUp size={15} aria-hidden="true" />
            <select className="input" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>{SORTS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select>
          </label>
        </div>
      )}
      {!loaded && <div className="pane">{[0, 1, 2].map((i) => <div key={i} className="skel" style={{ height: 64 }} />)}</div>}
      {loaded && all.length > 0 && list.length === 0 && <div className="empty"><p style={{ margin: 0 }}>Nichts passt zur Suche.</p></div>}
      {groups.map((g) => (
        <div key={g.key || 'all'} role="list" aria-label={g.key || (kind === 'plan' ? 'Pläne' : 'Touren')}>
          {g.key && <div className="tgroup">{g.key} <span>({g.items.length})</span></div>}
          {g.items.map((t) => (
            <div key={t.id} role="listitem" className="titem" aria-current={t.id === selectedId}>
              <button type="button" className="titem-main" onClick={() => select(t.id)}>
                <TrackThumb coords={previews.get(t.id) ?? []} color={t.kind === 'plan' ? 'var(--plan)' : 'var(--track)'} />
                <span className="titem-text">
                  <span className="tname">{t.name}</span>
                  <span className="tmeta">{km(t.stats.distance)} · ↑ {meters(t.stats.ascent)}{t.kind === 'plan' && t.plan?.predicted ? ` · ca. ${dur(t.plan.predicted.total)}` : t.stats.movingTime != null ? ` · ${dur(t.stats.movingTime)}` : ''}</span>
                  <span className="tmeta">{t.kind === 'plan' ? `Für ${dateShort(t.date)}` : dateShort(t.date)} · {CONDITIONS.find((c) => c.id === t.condition)?.label ?? ''}{isSharedIn(t, user.uid) ? <span className="tmeta-shared"> · von {t.ownerName ?? 'anderen'}</span> : t.editors?.length ? <span className="tmeta-shared"> · gemeinsam</span> : t.shareId ? ' · geteilt' : ''}</span>
                </span>
              </button>
              <KebabMenu label={`Aktionen für „${t.name}“`} items={[
                { label: 'Öffnen', icon: <FolderOpen size={16} />, onClick: () => select(t.id) },
                ...(t.kind === 'plan' ? [{ label: 'Route bearbeiten', icon: <PenLine size={16} />, onClick: () => editSavedPlan(t) }] : []),
                { label: 'Auf Karte zeigen', icon: <MapIcon size={16} />, onClick: () => flyToBounds(t.bbox) },
                isSharedIn(t, user.uid)
                  ? { label: 'Aus meiner Liste entfernen', icon: <LogOut size={16} />, danger: true, onClick: () => leave(t) }
                  : { label: 'Löschen', icon: <Trash2 size={16} />, danger: true, onClick: () => remove(t) },
              ]} />
            </div>
          ))}
        </div>
      ))}
    </>
  );
}

/** „Touren“ tab: done (recorded) tours and the pace learned from them. Planned tours live under „Planen“. */
export function ToursPanel() {
  const user = useApp((s) => s.user);
  const tracks = useApp((s) => s.tracks);
  const loaded = useApp((s) => s.tracksLoaded);
  const err = useApp((s) => s.tracksError);
  const selectedId = useApp((s) => s.selectedId);
  const open = useApp((s) => s.openDialog);
  const done = tracks.filter((t) => t.kind === 'track').length;
  const selected = selectedId ? tracks.find((t) => t.id === selectedId) : null;

  if (selectedId && selected?.kind !== 'plan') return <TrackDetail />;

  if (!user) {
    return (
      <div className="pane">
        <div className="empty">
          <Footprints size={32} />
          <h3>Deine Touren an einem Ort</h3>
          <p style={{ margin: 0 }}>Lade vergangene GPX-Touren hoch. firno lernt daraus dein Tempo und schätzt künftige Touren realistisch ein.</p>
          <button type="button" className="btn primary" onClick={() => open({ type: 'auth', reason: 'Melde dich an, um Touren zu speichern.' })}><LogIn size={18} /> Anmelden oder registrieren</button>
          <GpxButton label="GPX ohne Konto ansehen" className="btn" />
        </div>
      </div>
    );
  }

  return (
    <div className="tours">
      <div className="tours-body">
        <ModelSection />
        {err && <div className="pane"><Alert kind="danger" action={<button type="button" className="btn sm" onClick={retryTracks}>Erneut versuchen</button>}>{err}</Alert></div>}
        {loaded && done === 0 && (
          <div className="empty"><h3>Noch keine Touren</h3><p style={{ margin: 0 }}>Hier landen deine gemachten Touren. Exportiere sie als GPX (z. B. in komoot: Tour öffnen → „…“ → „GPX herunterladen“) und importiere sie unten oder zieh die Dateien einfach auf die Karte. Geplante Touren findest du unter „Planen“.</p></div>
        )}
        <TourList kind="track" />
        <div className="side-cta side-end"><GpxButton kind="track" label="GPX importieren" /></div>
      </div>
    </div>
  );
}
