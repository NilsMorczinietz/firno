// Smaller dialogs: confirm, marker, share, keyboard shortcuts.
import { useState } from 'react';
import { Copy, Link2, Trash2, Share2, Eye, Pencil, Users } from 'lucide-react';
import { Modal, Alert, Spinner, InfoTip } from '../ui';
import { useApp, toast } from '../../store/app';
import { MARKER_TYPES, updateTrack, shareTrack, unshareTrack, createEditToken, disableEditToken, removeEditor, isSharedIn, type Marker, type MarkerType } from '../../services/db';
import { friendlyError } from '../../lib/net';
import { km, meters } from '../../lib/format';
import { formatCoord } from '../../lib/geo';

export function ConfirmDialog({ title, text, confirmLabel, danger, requireText, onConfirm }: { title: string; text: string; confirmLabel: string; danger?: boolean; requireText?: string; onConfirm: () => Promise<void> | void }) {
  const close = useApp((s) => s.closeDialog);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const ok = !requireText || typed.trim().toUpperCase() === requireText.toUpperCase();
  const run = async () => {
    setBusy(true); setErr(null);
    try { await onConfirm(); if (useApp.getState().dialog?.type === 'confirm') close(); } catch (e) { setErr(friendlyError(e)); }
    setBusy(false);
  };
  return (
    <Modal title={title} onClose={() => !busy && close()}
      footer={<>
        <button type="button" className="btn" onClick={close} disabled={busy}>Abbrechen</button>
        <button type="button" className={`btn ${danger ? 'danger' : 'primary'}`} onClick={run} disabled={busy || !ok}>{busy && <Spinner size={16} />}{confirmLabel}</button>
      </>}>
      <p style={{ margin: 0 }}>{text}</p>
      {requireText && (
        <label className="field"><span>Zur Bestätigung „{requireText}“ eingeben</span>
          <input className="input" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoCapitalize="characters" onKeyDown={(e) => { if (e.key === 'Enter' && ok) void run(); }} />
        </label>
      )}
      {err && <Alert kind="danger">{err}</Alert>}
    </Modal>
  );
}

export function MarkerDialog({ d, lat, lon, ele, editId }: { d: number; lat: number; lon: number; ele: number | null; editId?: string }) {
  const s = useApp();
  const t = s.tracks.find((x) => x.id === s.selectedId);
  const existing = t?.markers.find((m) => m.id === editId);
  const [type, setType] = useState<MarkerType>(existing?.type ?? 'hinweis');
  const [note, setNote] = useState(existing?.note ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  if (!t || !s.user) return <Modal title="Markierung" onClose={s.closeDialog}><Alert kind="info">Markierungen kannst du in gespeicherten Touren setzen. Bitte zuerst anmelden und die Tour speichern.</Alert></Modal>;

  const save = async (remove = false) => {
    setBusy(true); setErr(null);
    try {
      let markers: Marker[];
      if (remove) markers = t.markers.filter((m) => m.id !== editId);
      else if (existing) markers = t.markers.map((m) => (m.id === editId ? { ...m, type, note: note.trim() } : m));
      else {
        if (t.markers.length >= 200) throw new Error('Maximal 200 Markierungen pro Tour.');
        markers = [...t.markers, { id: crypto.randomUUID().slice(0, 8), lat, lon, ele, d, type, note: note.trim(), createdAt: Date.now() }].sort((a, b) => a.d - b.d);
      }
      await updateTrack(t.ownerUid ?? s.user!.uid, t.id, { markers });
      toast({ kind: 'success', text: remove ? 'Markierung gelöscht.' : existing ? 'Markierung gespeichert.' : 'Markierung gesetzt.' });
      s.setMarkMode(false);
      s.closeDialog();
    } catch (e) { setErr(friendlyError(e, 'Markierung konnte nicht gespeichert werden.')); }
    setBusy(false);
  };

  return (
    <Modal title={existing ? 'Markierung bearbeiten' : 'Stelle markieren'} onClose={() => !busy && s.closeDialog()}
      footer={<>
        {existing && <button type="button" className="btn danger" style={{ marginRight: 'auto' }} onClick={() => save(true)} disabled={busy}><Trash2 size={16} /> Löschen</button>}
        <button type="button" className="btn" onClick={s.closeDialog} disabled={busy}>Abbrechen</button>
        <button type="button" className="btn primary" onClick={() => save()} disabled={busy}>{busy && <Spinner size={16} />}Speichern</button>
      </>}>
      <p className="small muted" style={{ margin: 0 }}>bei {km(d)}{ele != null ? ` · ${meters(ele)}` : ''} · {formatCoord(lat, lon)}</p>
      <div role="radiogroup" aria-label="Art der Markierung" style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {(Object.keys(MARKER_TYPES) as MarkerType[]).map((k) => (
          <button key={k} type="button" role="radio" aria-checked={type === k} className={`chip${type === k ? ' on' : ''}`} onClick={() => setType(k)}
            style={{ borderColor: type === k ? MARKER_TYPES[k].color : undefined, boxShadow: type === k ? `inset 0 0 0 1px ${MARKER_TYPES[k].color}` : undefined }}>
            <span style={{ width: 10, height: 10, borderRadius: 99, background: MARKER_TYPES[k].color, display: 'inline-block' }} /> {MARKER_TYPES[k].label}
          </button>
        ))}
      </div>
      <label className="field"><span>Notiz (optional)</span>
        <textarea className="input" rows={3} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder="z. B. „Vereist – Grödel nötig“ oder „Quelle, ganzjährig“" />
      </label>
      {err && <Alert kind="danger">{err}</Alert>}
    </Modal>
  );
}

export function ShareDialog() {
  const s = useApp();
  const t = s.tracks.find((x) => x.id === s.selectedId);
  const [withTimes, setWithTimes] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  if (!t || !s.user) return <Modal title="Teilen" onClose={s.closeDialog}><Alert kind="info">Bitte zuerst eine gespeicherte Tour öffnen.</Alert></Modal>;
  const uid = s.user.uid;
  const mine = !isSharedIn(t, uid);
  const ownerName = s.profile?.displayName || s.user.displayName || 'firno-Nutzer:in';
  const viewUrl = t.shareId ? `${location.origin}/s/${t.shareId}` : null;
  const editUrl = t.shareId && t.editToken ? `${viewUrl}?bearbeiten=${t.editToken}` : null;
  const editors = (t.editors ?? []).filter((e) => e !== uid || !mine);
  const what = t.kind === 'plan' ? 'den Plan' : 'die Tour';

  const run = async (key: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(key); setErr(null);
    try { await fn(); if (ok) toast({ kind: 'success', text: ok }); } catch (e) { setErr(friendlyError(e, 'Das hat nicht geklappt. Bitte erneut versuchen.')); }
    setBusy(null);
  };
  const ensureShare = async () => {
    if (t.shareId) return;
    if (!s.selectedPoints) throw new Error('Die Tour wird noch geladen – bitte einen Moment warten.');
    await shareTrack(uid, ownerName, t, s.selectedPoints, withTimes);
  };
  const copy = async (url: string, label: string) => {
    try { await navigator.clipboard.writeText(url); toast({ kind: 'success', text: `${label} kopiert.` }); } catch { toast({ kind: 'error', text: 'Kopieren nicht möglich – bitte den Link markieren.' }); }
  };
  const native = (url: string) => navigator.share?.({ title: t.name, text: `„${t.name}“ auf firno`, url }).catch(() => {});
  const spin = (key: string) => busy === key && <Spinner size={15} />;

  return (
    <Modal title={`${t.kind === 'plan' ? 'Plan' : 'Tour'} teilen`} onClose={() => !busy && s.closeDialog()}>
      <section className="share-sec" style={{ borderTop: 0, paddingTop: 0 }}>
        <h3><Eye size={14} aria-hidden="true" /> Ansehen – ohne Konto</h3>
        {viewUrl ? (
          <>
            <p className="small muted" style={{ margin: 0 }}>Jede Person mit diesem Link sieht {what} und kann sie als GPX laden – ohne Anmeldung. Der Link zeigt immer den aktuellen Stand.</p>
            <div className="share-link">
              <input className="input" readOnly value={viewUrl} onFocus={(e) => e.target.select()} aria-label="Link zum Ansehen" />
              <button type="button" className="btn" onClick={() => copy(viewUrl, 'Link')}><Copy size={16} /> Kopieren</button>
            </div>
            <div className="share-actions">
              {'share' in navigator && <button type="button" className="btn sm" onClick={() => native(viewUrl)}><Share2 size={16} /> Teilen …</button>}
              {mine && <button type="button" className="btn sm danger" disabled={!!busy} onClick={() => run('stop', () => unshareTrack(uid, t), 'Freigabe beendet. Beide Links funktionieren nicht mehr.')}>{spin('stop')}Freigabe beenden</button>}
            </div>
          </>
        ) : mine ? (
          <>
            <p className="small muted" style={{ margin: 0 }}>Erstelle einen Link, über den andere {what} „{t.name}“ ansehen können. Du kannst die Freigabe jederzeit beenden.</p>
            {t.kind === 'track' && (
              <label style={{ display: 'flex', gap: 10, alignItems: 'center', cursor: 'pointer' }}>
                <input type="checkbox" className="check" checked={withTimes} onChange={(e) => setWithTimes(e.target.checked)} />
                <span style={{ flex: 1 }}>Uhrzeiten mitteilen</span>
                <InfoTip><p>Aus Datenschutzgründen standardmäßig aus: Andere sehen dann nicht, wann du wo warst. Strecke, Höhenmeter und Gehzeit bleiben sichtbar.</p></InfoTip>
              </label>
            )}
            <button type="button" className="btn primary" style={{ justifySelf: 'start' }} disabled={!!busy} onClick={() => run('view', ensureShare, 'Link erstellt.')}>{busy === 'view' ? <Spinner size={16} /> : <Link2 size={18} />} Link zum Ansehen erstellen</button>
          </>
        ) : <p className="small muted" style={{ margin: 0 }}>Noch kein Link zum Ansehen. Den kann nur {t.ownerName ?? 'die Besitzerin bzw. der Besitzer'} erstellen.</p>}
      </section>

      <section className="share-sec">
        <h3><Pencil size={14} aria-hidden="true" /> Gemeinsam bearbeiten – mit Login</h3>
        {mine ? (editUrl ? (
          <>
            <p className="small muted" style={{ margin: 0 }}>Wer diesen Link öffnet und sich anmeldet, kann Name, Notizen, Markierungen und Bedingungen ändern. Löschen und Freigaben bleiben bei dir. Nur an Personen schicken, denen du vertraust.</p>
            <div className="share-link">
              <input className="input" readOnly value={editUrl} onFocus={(e) => e.target.select()} aria-label="Link zum Bearbeiten" />
              <button type="button" className="btn" onClick={() => copy(editUrl, 'Bearbeiten-Link')}><Copy size={16} /> Kopieren</button>
            </div>
            <div className="share-actions">
              <button type="button" className="btn sm" disabled={!!busy} onClick={() => run('renew', () => createEditToken(uid, ownerName, t), 'Neuer Bearbeiten-Link erstellt – der alte gilt nicht mehr.')}>{spin('renew')}Neuen Link erzeugen</button>
              <button type="button" className="btn sm danger" disabled={!!busy} onClick={() => run('off', () => disableEditToken(uid, t), 'Bearbeiten-Link deaktiviert.')}>{spin('off')}Link deaktivieren</button>
            </div>
          </>
        ) : (
          <>
            <p className="small muted" style={{ margin: 0 }}>Lade andere ein, {what} mit dir zu bearbeiten. Ansehen geht weiter ohne Konto, bearbeiten nur nach Anmeldung.</p>
            <button type="button" className="btn" style={{ justifySelf: 'start' }} disabled={!!busy} onClick={() => run('edit', async () => { await ensureShare(); await createEditToken(uid, ownerName, t); }, 'Bearbeiten-Link erstellt.')}>{busy === 'edit' ? <Spinner size={16} /> : <Users size={16} />} Bearbeiten-Link erstellen</button>
          </>
        )) : <p className="small muted" style={{ margin: 0 }}>Du bearbeitest „{t.name}“ gemeinsam mit {t.ownerName ?? 'der Besitzerin bzw. dem Besitzer'}.</p>}
        {editors.length > 0 && (
          <ul className="editor-list" aria-label="Personen mit Bearbeitungsrecht">
            {!mine && <li><span className="avatar-s" aria-hidden="true">{(t.ownerName ?? '?').slice(0, 1).toUpperCase()}</span><span>{t.ownerName ?? 'Besitzer:in'}</span><small className="muted">Besitzer:in</small></li>}
            {editors.map((e) => {
              const n = t.editorNames?.[e] ?? 'Unbekannt';
              return (
                <li key={e}>
                  <span className="avatar-s" aria-hidden="true">{n.slice(0, 1).toUpperCase()}</span><span>{n}{e === uid ? ' (du)' : ''}</span>
                  {mine && <button type="button" className="btn ghost sm" disabled={!!busy} onClick={() => run(`rm-${e}`, () => removeEditor(uid, t.id, e), `${n} kann nicht mehr bearbeiten.`)}>{spin(`rm-${e}`)}Entfernen</button>}
                </li>
              );
            })}
          </ul>
        )}
      </section>
      {err && <Alert kind="danger">{err}</Alert>}
    </Modal>
  );
}

const KEYS: [string, string][] = [
  ['/', 'Ortssuche'],
  ['1 / 2 / 3', 'Karte · Touren · Planen'],
  ['L', 'Ebenen-Seitenleiste ein/aus'],
  ['T', '3D-Gelände ein/aus'],
  ['F', 'Karte im Vollbild ein/aus'],
  ['H', 'Hangneigung ein/aus'],
  ['D', 'Dunkles / helles Design'],
  ['N', 'Notfall-Infos'],
  ['Strg + Z', 'Planung: letzten Punkt zurück'],
  ['Umschalt + Klick', 'Planung: Abschnitt als gerade Linie zeichnen'],
  ['Esc', 'Dialog oder Auswahl schließen'],
  ['?', 'Diese Übersicht'],
];

export function ShortcutsDialog() {
  const close = useApp((s) => s.closeDialog);
  return (
    <Modal title="Tastenkürzel" onClose={close}>
      <dl className="dl" style={{ margin: 0 }}>
        {KEYS.map(([k, v]) => <div key={k} style={{ display: 'contents' }}><dt><kbd>{k}</kbd></dt><dd>{v}</dd></div>)}
      </dl>
      <p className="small muted" style={{ margin: 0 }}>Karte: Rechte Maustaste bzw. Strg + Ziehen dreht und neigt die Ansicht. Auf dem Handy mit zwei Fingern.</p>
    </Modal>
  );
}
