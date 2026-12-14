import { useEffect, useState } from 'react';
import { ArrowLeft, Download, Route, Pencil, LogIn } from 'lucide-react';
import { useApp, toast } from '../store/app';
import { useShallow } from 'zustand/react/shallow';
import { dateLong, km, meters } from '../lib/format';
import { MARKER_TYPES, joinAsEditor } from '../services/db';
import { friendlyError } from '../lib/net';
import { importRoute } from '../services/planner';
import { restMarkers } from '../lib/pauses';
import { useSelectedAnalysis, useIsMobile, useViewTiming } from '../hooks';
import { PlanDayCard, PlanFacts } from './PlanDay';
import { localDateString } from '../lib/sun';
import { StatsGrid, EmergencyBox, timeAtTrack, SlopeLegend, timingText, useMapTimeTicks } from './TrackDetail';
import { condChip } from './ToursPanel';
import { Alert, Spinner, ActionBar, Section } from './ui';
import { ElevationProfile } from './ElevationProfile';
import { WaySummary, wayLabelAt } from './WaySummary';

/** Switch to the tour in your own list („Touren“ or „Planen“) as soon as it shows up there (the subscription can take a moment). */
function openWhenListed(trackId: string) {
  const go = () => { const s = useApp.getState(); s.setShared(null); s.navigate('/'); s.select(trackId); };
  if (useApp.getState().tracks.some((t) => t.id === trackId)) { go(); return; }
  const stop = useApp.subscribe((st) => { if (st.tracks.some((t) => t.id === trackId)) { stop(); clearTimeout(timer); go(); } });
  const timer = setTimeout(() => { stop(); toast({ kind: 'warn', text: 'Die Tour erscheint gleich in deiner Liste.' }); }, 10000);
}

/** Invitation to edit together (link with ?bearbeiten=…): view without an account, edit after signing in. */
function InviteCard({ ownerUid, ownerName, trackId, name }: { ownerUid: string; ownerName: string; trackId: string; name: string }) {
  const user = useApp((s) => s.user);
  const profile = useApp((s) => s.profile);
  const listed = useApp((s) => s.tracks.some((t) => t.id === trackId));
  const openDialog = useApp((s) => s.openDialog);
  const token = new URLSearchParams(location.search).get('bearbeiten');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [wantJoin, setWantJoin] = useState(false);

  const join = async () => {
    if (!user || !token) return;
    setBusy(true); setErr(null);
    try {
      await joinAsEditor(ownerUid, trackId, token, user.uid, profile?.displayName || user.displayName || user.email?.split('@')[0] || 'firno-Nutzer:in');
      toast({ kind: 'success', text: `Du kannst „${name}“ jetzt mitbearbeiten.` });
      openWhenListed(trackId);
    } catch (e) {
      const code = (e as { code?: string }).code;
      setErr(code === 'permission-denied' ? 'Dieser Bearbeiten-Link ist nicht mehr gültig. Bitte um einen neuen Link.' : friendlyError(e));
    }
    setBusy(false);
  };
  // Join automatically after signing in if the person requested it beforehand
  useEffect(() => { if (user && wantJoin) { setWantJoin(false); void join(); } }, [user?.uid, wantJoin]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!token) return null;
  const own = user?.uid === ownerUid;
  return (
    <div className="invite-card" role="region" aria-label="Einladung zum Bearbeiten">
      {own || listed ? (
        <>
          <p><b>{own ? 'Das ist deine Tour.' : 'Du bearbeitest diese Tour bereits mit.'}</b></p>
          <button type="button" className="btn sm" onClick={() => openWhenListed(trackId)}><Pencil size={16} /> In meiner Liste öffnen</button>
        </>
      ) : (
        <>
          <p><b>{ownerName} lädt dich ein, „{name}“ mitzubearbeiten.</b><br />Ansehen geht ohne Konto. Zum Bearbeiten (Name, Notizen, Markierungen) brauchst du ein kostenloses firno-Konto.</p>
          {user
            ? <button type="button" className="btn sm" onClick={join} disabled={busy}>{busy ? <Spinner size={16} label="Wird beigetreten" /> : <Pencil size={16} />} Einladung annehmen</button>
            : <button type="button" className="btn sm" onClick={() => { setWantJoin(true); openDialog({ type: 'auth', reason: `Melde dich an, um „${name}“ mitzubearbeiten.` }); }}><LogIn size={16} /> Anmelden & mitbearbeiten</button>}
        </>
      )}
      {err && <Alert kind="danger">{err}</Alert>}
    </div>
  );
}

export function SharedPanel() {
  const s = useApp(useShallow((st) => ({ hoverD: st.hoverD, navigate: st.navigate, openDialog: st.openDialog, profile: st.profile, resetPlan: st.resetPlan, select: st.select, setHoverD: st.setHoverD, setShared: st.setShared, setTab: st.setTab, shared: st.shared, tracks: st.tracks, user: st.user })));
  const sh = s.shared;
  const a = useSelectedAnalysis();
  const wayFocus = useApp((st) => st.wayFocus);
  const mobile = useIsMobile();
  const timing = useViewTiming();
  useMapTimeTicks(timing);
  const back = () => { s.setShared(null); s.navigate('/'); };
  if (sh === null) {
    return <div className="pane"><div className="empty"><Spinner size={24} /><p style={{ margin: 0 }}>Geteilte Tour wird geladen …</p></div></div>;
  }
  if (!sh.share) {
    return (
      <div className="pane">
        <Alert kind="warn">Diese Tour ist nicht (mehr) freigegeben. Vielleicht wurde der Link beendet oder ist unvollständig.</Alert>
        <button type="button" className="btn" onClick={back}><ArrowLeft size={18} /> Zur Karte</button>
      </div>
    );
  }
  const t = sh.share;
  return (
    <div className="pane">
      <div className="pane-head">
        <button type="button" className="btn ghost icon" onClick={back} aria-label="Zur Karte"><ArrowLeft size={20} /></button>
        <h2 style={{ overflowWrap: 'anywhere' }}>{t.name}</h2>
      </div>
      <div className="small muted" style={{ marginTop: -8 }}>Geteilt von {t.ownerName} · {dateLong(t.date)}{timingText(timing)}</div>
      <InviteCard ownerUid={t.ownerUid} ownerName={t.ownerName} trackId={t.trackId} name={t.name} />
      <div className="toolbar">
        {t.kind === 'plan' ? <span className="chip plan">Plan</span> : condChip(t.condition)}

      </div>
      <ActionBar label="Aktionen" items={[
        { icon: <Download />, label: 'Export', onClick: () => s.openDialog({ type: 'export', source: 'share' }) },
        { icon: <Route />, label: 'Selbst planen', onClick: () => { const pts = sh.points.map((p) => ({ ...p, t: null })); s.navigate('/'); s.setShared(null); s.setTab('plan'); s.resetPlan(); void importRoute(pts, t.name); } },
      ]} />
      {mobile && a && <div className="card panel-profile" style={{ padding: 6 }}><ElevationProfile graded points={a.points} cum={a.cum} ele={a.ele} hoverD={s.hoverD} onHover={s.setHoverD} ticks={timing?.ticks} timeAt={timing ? timing.timeAt : (d) => timeAtTrack(a, d)} markers={[...t.markers.map((m) => ({ d: m.d, color: MARKER_TYPES[m.type].color, label: m.note })), ...restMarkers(timing?.rests ?? [], MARKER_TYPES.pause.color)]} highlight={wayFocus} wayAt={(d) => wayLabelAt(a.points, a.cum, d)} /></div>}
      <StatsGrid t={t} />
      {t.kind === 'plan' && <PlanFacts t={t} timing={timing} />}
      <SlopeLegend />
      {a && <Section title="Wege & Untergrund"><div className="sec-pad"><WaySummary bare points={a.points} cum={a.cum} snowFree={t.condition === 'schneefrei'} /></div></Section>}
      {t.kind === 'plan' && <Section title="Tourtag & Sicherheits-Check" defaultOpen={t.date >= localDateString()}><div className="sec-pad"><PlanDayCard t={t} /></div></Section>}
      {t.notes && <div className="card"><div className="small muted">Notizen</div><p style={{ margin: '4px 0 0', whiteSpace: 'pre-wrap' }}>{t.notes}</p></div>}
      {t.markers.length > 0 && (
        <div style={{ display: 'grid', gap: 6 }}>
          <div className="sec-title">Markierte Stellen</div>
          {t.markers.map((m) => (
            <button type="button" key={m.id} className="card" style={{ padding: '8px 10px', display: 'flex', gap: 10, alignItems: 'center', textAlign: 'left', cursor: 'pointer' }} onClick={() => s.setHoverD(m.d)}>
              <span style={{ width: 12, height: 12, borderRadius: '50%', background: MARKER_TYPES[m.type].color, flex: 'none' }} />
              <span><b style={{ fontSize: 13.5 }}>{m.note || MARKER_TYPES[m.type].label}</b><br /><span className="small muted">{MARKER_TYPES[m.type].label} · km {(m.d / 1000).toLocaleString('de-DE', { maximumFractionDigits: 1 })}</span></span>
            </button>
          ))}
        </div>
      )}
      {sh.points[0] && <EmergencyBox lat={sh.points[0].lat} lon={sh.points[0].lon} />}
      <p className="small muted" style={{ margin: 0 }}>Angaben ohne Gewähr. Verhältnisse vor Ort und den aktuellen Lawinenbericht prüfen.</p>
    </div>
  );
}

/** Header row of the collapsed sheet (phone only): name and key data of the shared tour, tapping opens it. */
export function SharedPeek({ onOpen }: { onOpen: () => void }) {
  const sh = useApp((s) => s.shared);
  const t = sh?.share;
  const label = sh === null ? 'Geteilte Tour wird geladen …' : t ? t.name : 'Tour nicht gefunden';
  const facts = t ? [km(t.stats.distance), t.stats.ascent ? `${meters(t.stats.ascent)} Aufstieg` : null].filter(Boolean).join(' · ') : '';
  return (
    <div className="shared-peek" role="button" tabIndex={0} aria-label={`${label}: Details öffnen`} onClick={onOpen}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(); } }}>
      <span className="shared-peek-kind">{t?.kind === 'plan' ? 'Geteilter Plan' : 'Geteilte Tour'}</span>
      <b>{label}</b>
      {facts && <span className="shared-peek-facts">{facts}</span>}
    </div>
  );
}
