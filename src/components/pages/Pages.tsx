import { useEffect, useState, type ReactNode } from 'react';
import { ArrowLeft, LogOut, Download, PauseCircle, Trash2, MailCheck, Save, ShieldCheck } from 'lucide-react';
import { zipSync, strToU8 } from 'fflate';
import { useApp, toast, type Theme } from '../../store/app';
import { Alert, Spinner, InfoTip, Seg } from '../ui';
import { saveProfile, pauseAccount, loadGeometry, DEFAULT_SETTINGS, type UserSettings } from '../../services/db';
import { signOut, deleteAccount, resendVerification } from '../../services/auth';
import { CONDITIONS, ACTIVITIES, type Condition, type Activity } from '../../lib/model';
import { toGpx, safeFileName } from '../../lib/gpx';
import { downloadBlob } from '../../lib/download';
import { friendlyError } from '../../lib/net';
import { dateLong, plural } from '../../lib/format';
import { PageFooter } from './PageFooter';

export { PageFooter } from './PageFooter';
export { HelpPage } from './HelpPage';

function Page({ title, lead, children }: { title: string; lead?: ReactNode; children: ReactNode }) {
  const navigate = useApp((s) => s.navigate);
  return (
    <main className="page" aria-labelledby="page-title">
      <div className="page-inner">
        <button type="button" className="btn ghost sm back" onClick={() => (history.length > 1 ? history.back() : navigate('/'))}><ArrowLeft size={18} /> Zur Karte</button>
        <h1 id="page-title">{title}</h1>
        {lead && <p className="muted" style={{ fontSize: 17, marginTop: 0 }}>{lead}</p>}
        {children}
      </div>
      <PageFooter />
    </main>
  );
}


/** Placeholders the operator must fill in before going live. */

// ---------------------------------------------------------------- Account
export function AccountPage() {
  const s = useApp();
  const u = s.user;
  const [name, setName] = useState(s.profile?.displayName ?? '');
  const [settings, setSettings] = useState<UserSettings>(s.profile?.settings ?? DEFAULT_SETTINGS);
  const [busy, setBusy] = useState<string | null>(null);
  // Other people's tours shared with me don't belong to my account (export, pausing, deleting, counters).
  const ownTracks = s.tracks.filter((t) => !t.ownerUid || t.ownerUid === s.user?.uid);
  const [err, setErr] = useState<string | null>(null);
  // The profile may only arrive after the first render (direct visit to /konto) – fill the form then.
  const loadedAt = s.profile?.updatedAt;
  useEffect(() => {
    if (!s.profile) return;
    setName(s.profile.displayName);
    setSettings(s.profile.settings);
  }, [loadedAt]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!s.authReady) return <Page title="Konto"><Spinner /></Page>;
  if (!u) return (
    <Page title="Konto" lead="Mit einem Konto speicherst du Touren, lernst dein persönliches Tempo und teilst Touren per Link.">
      <button type="button" className="btn primary" onClick={() => s.openDialog({ type: 'auth' })}>Anmelden oder registrieren</button>
    </Page>
  );

  const dirty = name.trim() !== (s.profile?.displayName ?? '') || JSON.stringify(settings) !== JSON.stringify(s.profile?.settings ?? DEFAULT_SETTINGS);
  const save = async () => {
    if (!name.trim()) { setErr('Bitte gib einen Namen ein.'); return; }
    setBusy('save'); setErr(null);
    try {
      await saveProfile(u.uid, { displayName: name.trim(), settings });
      s.setProfile({ ...(s.profile ?? { status: 'active', createdAt: Date.now(), updatedAt: Date.now() }), displayName: name.trim(), settings, updatedAt: Date.now() });
      s.setTheme(settings.theme);
      toast({ kind: 'success', text: 'Einstellungen gespeichert.' });
    } catch (e) { setErr(friendlyError(e)); }
    setBusy(null);
  };

  const exportAll = async () => {
    setBusy('export'); setErr(null);
    try {
      const files: Record<string, Uint8Array> = {};
      const used = new Set<string>();
      for (const t of ownTracks) {
        const pts = await loadGeometry(u.uid, t.id);
        let base = `${t.date}_${safeFileName(t.name)}`;
        for (let i = 2; used.has(base); i++) base = `${t.date}_${safeFileName(t.name)}_${i}`;
        used.add(base);
        files[`${t.kind === 'plan' ? 'plaene' : 'touren'}/${base}.gpx`] = strToU8(toGpx(t.name, pts, t.markers.map((m) => ({ lat: m.lat, lon: m.lon, ele: m.ele, name: m.note || m.type })), t.kind === 'plan'));
      }
      files['firno-daten.json'] = strToU8(JSON.stringify({ exportiert: new Date().toISOString(), konto: { uid: u.uid, email: u.email, profil: s.profile }, touren: ownTracks }, null, 2));
      const zip = zipSync(files, { level: 6 });
      downloadBlob(new Blob([zip as BlobPart], { type: 'application/zip' }), `firno-export-${new Date().toISOString().slice(0, 10)}.zip`);
      toast({ kind: 'success', text: `${plural(ownTracks.length, 'Tour', 'Touren')} exportiert.` });
    } catch (e) { setErr(friendlyError(e, 'Export fehlgeschlagen.')); }
    setBusy(null);
  };

  const pause = () => s.openDialog({
    type: 'confirm', title: 'Konto pausieren?', confirmLabel: 'Pausieren',
    text: 'Alle Freigabe-Links werden beendet und du wirst abgemeldet. Deine Touren bleiben gespeichert. Beim nächsten Anmelden kannst du das Konto wieder aktivieren.',
    onConfirm: async () => { await pauseAccount(u.uid, ownTracks); await signOut(); s.navigate('/'); toast({ kind: 'success', text: 'Konto pausiert. Bis bald!' }); },
  });
  const remove = () => s.openDialog({
    type: 'confirm', title: 'Konto endgültig löschen?', confirmLabel: 'Endgültig löschen', danger: true, requireText: 'LÖSCHEN',
    text: `Dein Konto, ${plural(ownTracks.length, 'Tour', 'Touren')}, alle Markierungen und Freigaben werden unwiderruflich gelöscht. Tipp: Lade vorher deine Daten herunter.`,
    onConfirm: async () => {
      try { await deleteAccount(); } catch (e) {
        if ((e as { code?: string }).code === 'auth/requires-recent-login') throw new Error('Aus Sicherheitsgründen bitte einmal ab- und wieder anmelden und dann erneut löschen.');
        throw e;
      }
      s.navigate('/'); toast({ kind: 'success', text: 'Dein Konto wurde gelöscht.' });
    },
  });

  return (
    <Page title="Konto">
      <section>
        <h2>Profil</h2>
        <div style={{ display: 'grid', gap: 12, maxWidth: 480 }}>
          <label className="field"><span>Anzeigename <InfoTip><p>Wird bei geteilten Touren als Autor:in angezeigt.</p></InfoTip></span><input className="input" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} /></label>
          <dl className="kv" style={{ margin: 0 }}>
            <dt>E-Mail</dt><dd>{u.email ?? '–'} {u.email && (u.emailVerified ? <span className="chip" style={{ marginLeft: 6 }}><ShieldCheck size={12} /> bestätigt</span> : <span className="chip" style={{ marginLeft: 6, color: 'var(--warn)' }}>nicht bestätigt</span>)}</dd>
            <dt>Anmeldung</dt><dd>{u.providers.map((p) => (p === 'google.com' ? 'Google' : p === 'password' ? 'E-Mail & Passwort' : p)).join(', ')}</dd>
            {s.profile && <><dt>Dabei seit</dt><dd>{dateLong(s.profile.createdAt)}</dd></>}
            <dt>Gespeichert</dt><dd>{plural(ownTracks.filter((t) => t.kind === 'track').length, 'Tour', 'Touren')}, {plural(ownTracks.filter((t) => t.kind === 'plan').length, 'Plan', 'Pläne')}, {plural(ownTracks.filter((t) => t.shareId).length, 'Freigabe', 'Freigaben')}</dd>
          </dl>
          {u.email && !u.emailVerified && u.providers.includes('password') && (
            <Alert kind="warn" action={<button type="button" className="btn sm" onClick={async () => { try { await resendVerification(); toast({ kind: 'success', text: 'Bestätigungs-E-Mail gesendet.' }); } catch (e) { toast({ kind: 'error', text: friendlyError(e) }); } }}><MailCheck size={15} /> Erneut senden</button>}>
              Bitte bestätige deine E-Mail-Adresse, damit du dein Passwort zurücksetzen kannst.
            </Alert>
          )}
        </div>
      </section>

      <section>
        <h2>Einstellungen</h2>
        <div style={{ display: 'grid', gap: 14, maxWidth: 480 }}>
          <div className="field"><span>Design</span><Seg<Theme> label="Design" value={settings.theme} onChange={(theme) => setSettings({ ...settings, theme })} options={[{ id: 'system', label: 'Automatisch' }, { id: 'light', label: 'Hell' }, { id: 'dark', label: 'Dunkel' }]} /></div>
          <div className="grid2">
            <label className="field"><span>Standard-Startzeit</span><input className="input" type="time" value={settings.defaultStart} onChange={(e) => setSettings({ ...settings, defaultStart: e.target.value })} /></label>
            <label className="field"><span>Standard-Aktivität</span><select className="input" value={settings.defaultActivity} onChange={(e) => setSettings({ ...settings, defaultActivity: e.target.value as Activity })}>{ACTIVITIES.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</select></label>
          </div>
          <label className="field"><span>Standard-Bedingung für Planungen</span><select className="input" value={settings.defaultCondition} onChange={(e) => setSettings({ ...settings, defaultCondition: e.target.value as Condition })}>{CONDITIONS.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></label>
          <div><button type="button" className="btn primary" onClick={save} disabled={!dirty || busy === 'save'}>{busy === 'save' ? <Spinner size={16} /> : <Save size={18} />} Speichern</button></div>
        </div>
      </section>

      <section>
        <h2>Deine Daten</h2>
        <p>Lade alle Touren und Pläne als GPX-Dateien plus eine JSON-Datei mit allen Angaben herunter (ZIP-Archiv).</p>
        <button type="button" className="btn" onClick={exportAll} disabled={busy === 'export' || ownTracks.length === 0}>{busy === 'export' ? <Spinner size={16} /> : <Download size={18} />} Alle Daten herunterladen</button>
      </section>

      <section>
        <h2>Konto verwalten</h2>
        <div style={{ display: 'grid', gap: 10 }}>
          <div className="card" style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
            <div style={{ flex: '1 1 260px' }}><b>Abmelden</b><div className="small muted">Auf diesem Gerät abmelden. Deine Daten bleiben gespeichert.</div></div>
            <button type="button" className="btn" onClick={async () => { await signOut(); s.navigate('/'); toast({ kind: 'info', text: 'Abgemeldet.' }); }}><LogOut size={18} /> Abmelden</button>
          </div>
          <div className="card" style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
            <div style={{ flex: '1 1 260px' }}><b>Konto pausieren</b><div className="small muted">Freigaben werden beendet, Touren bleiben erhalten. Jederzeit reaktivierbar.</div></div>
            <button type="button" className="btn" onClick={pause}><PauseCircle size={18} /> Pausieren</button>
          </div>
          <div className="card" style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', borderColor: 'var(--danger)' }}>
            <div style={{ flex: '1 1 260px' }}><b>Konto löschen</b><div className="small muted">Löscht dein Konto und alle Daten endgültig. Kann nicht rückgängig gemacht werden.</div></div>
            <button type="button" className="btn danger" onClick={remove}><Trash2 size={18} /> Konto löschen</button>
          </div>
        </div>
      </section>
      {err && <Alert kind="danger">{err}</Alert>}
    </Page>
  );
}

// ---------------------------------------------------------------- Legal
export function LegalNoticePage() {
  return (
    <Page title="Impressum">
      <section>
        <h2>Angaben gemäß § 5 DDG</h2>
        <p>Nils Morczinietz<br />Kranichstraße 8<br />40789 Monheim am Rhein<br />Deutschland</p>
        <h2>Kontakt</h2>
        <p>E-Mail: <a href="mailto:nils.morczinietz@vodafonemail.de">nils.morczinietz@vodafonemail.de</a></p>
        <h2>Verantwortlich für den Inhalt nach § 18 Abs. 2 MStV</h2>
        <p>Nils Morczinietz, Anschrift wie oben</p>
      </section>
      <section>
        <h2>Haftung für Inhalte</h2>
        <p>firno ist ein privates, nicht-kommerzielles Planungswerkzeug. Alle Angaben (insbesondere Gehzeiten, Wetter-, Schnee- und Lawineninformationen) werden automatisiert aus öffentlichen Quellen zusammengestellt und können unvollständig, veraltet oder falsch sein. Sie ersetzen weder den offiziellen Lawinenlagebericht noch die eigene Beurteilung vor Ort. Die Nutzung erfolgt auf eigene Verantwortung.</p>
        <h2>Haftung für Links</h2>
        <p>Für Inhalte verlinkter externer Seiten sind ausschließlich deren Betreiber verantwortlich. Bei Bekanntwerden von Rechtsverletzungen werden entsprechende Links umgehend entfernt.</p>
        <h2>Kartendaten</h2>
        <p>Karten und Geodaten stammen von OpenStreetMap-Mitwirkenden und weiteren Quellen; Details unter „Quellen & Lizenzen“.</p>
      </section>
    </Page>
  );
}

export function PrivacyPage() {
  return (
    <Page title="Datenschutz" lead="Kurz gesagt: firno speichert nur, was für die Funktionen nötig ist, nutzt kein Tracking und keine Werbung.">
      <section>
        <h2>1. Verantwortlicher</h2>
        <p>Nils Morczinietz, Kranichstraße 8, 40789 Monheim am Rhein, Deutschland<br />E-Mail: <a href="mailto:nils.morczinietz@vodafonemail.de">nils.morczinietz@vodafonemail.de</a></p>
      </section>
      <section>
        <h2>2. Welche Daten verarbeitet werden</h2>
        <ul>
          <li><b>Ohne Konto:</b> Es werden keine personenbezogenen Daten bei firno gespeichert. Einstellungen (Ebenen, Design, Kartenausschnitt) liegen nur in deinem Browser (localStorage).</li>
          <li><b>Mit Konto:</b> E-Mail-Adresse, Anzeigename, ggf. Google-Profilbild; deine hochgeladenen Touren (Koordinaten, Höhen, Zeitstempel), Markierungen, Notizen und Einstellungen. Zweck: Bereitstellung der Funktionen (Art. 6 Abs. 1 lit. b DSGVO).</li>
          <li><b>Hochgeladene GPX-Dateien</b> werden im Browser ausgewertet; gespeichert werden nur die aufbereiteten Daten.</li>
          <li><b>Freigaben:</b> Teilst du eine Tour, ist sie für jeden mit dem Link sichtbar (inkl. Anzeigename). Uhrzeiten nur, wenn du das ausdrücklich wählst.</li>
          <li><b>Standort</b> wird nur auf deine Aktion hin (z. B. „Mein Standort“, Notfall) im Browser abgefragt und nicht gespeichert.</li>
        </ul>
      </section>
      <section>
        <h2>3. Hosting und Datenbank</h2>
        <p>firno nutzt Google Firebase (Google Ireland Ltd., Gordon House, Barrow Street, Dublin 4, Irland): Hosting, Anmeldung (Firebase Authentication), Datenbank (Cloud Firestore, Speicherort EU) und Cloud Functions (Region Frankfurt/Belgien). Beim Aufruf werden technisch notwendige Daten (IP-Adresse, Zeitpunkt, Browser) verarbeitet. Grundlage: Art. 6 Abs. 1 lit. f DSGVO; für Übermittlungen in die USA gilt das EU-US Data Privacy Framework.</p>
      </section>
      <section>
        <h2>4. Externe Datendienste</h2>
        <p>Für Karten, Wetter, Suche und Lawineninformationen ruft dein Browser Daten direkt bei folgenden Diensten ab. Dabei wird deine IP-Adresse übertragen, bei Wetter und Warnungen außerdem die Koordinate des betrachteten Punkts, bei der Ortssuche der Suchbegriff:</p>
        <ul>
          <li>Karten: OpenFreeMap (Vektorkarten), Mapterhorn (Höhenmodell), EOX (Satellitenbild), Luftbilder der Bayerischen Vermessungsverwaltung, von basemap.at (Österreich) und swisstopo (Schweiz); außerhalb der Alpen Wanderwege von Waymarked Trails und Pisten von OpenSnowMap</li>
          <li>Wetter: Open-Meteo, ersatzweise MET Norway; Warnungen: Bright Sky / Deutscher Wetterdienst, GeoSphere Austria</li>
          <li>Lawinen: avalanche.report / EAWS (Lageberichte, Schneestationen, Lawinenabgänge, Schneeprofile), SLF (Lawinenbulletin Schweiz)</li>
          <li>Messwerte und Bilder: GeoSphere Austria und MeteoSchweiz (Messstationen), Deutscher Wetterdienst, maps.dwd.de (Niederschlagsradar, Neuschnee-Vorhersage), NASA GIBS (aktuelle Satellitenbilder)</li>
          <li>foto-webcam.eu und Panomax (Webcam-Bild, erst beim Antippen einer Webcam)</li>
          <li>Ortssuche: Photon by Komoot; antwortet Photon nicht schnell genug, zusätzlich Nominatim der OpenStreetMap Foundation (Vereinigtes Königreich, Angemessenheitsbeschluss der EU-Kommission). Routenberechnung: BRouter</li>
        </ul>
        <p>Wetterwarnungen für die Schweiz und Liechtenstein fragt dein Browser bei einer Funktion von firno ab (Google Cloud Functions, Rechenzentrum in Belgien). Sie erhält die auf etwa 100 m gerundete Koordinate, gleicht sie mit den Warnungen von MeteoAlarm ab und speichert sie nicht. Google protokolliert die Aufrufe technisch bedingt (Adresse der Anfrage samt Koordinate, IP-Adresse) und löscht diese Protokolle standardmäßig nach 30 Tagen.</p>
        <p>Schriften werden lokal ausgeliefert, nicht von Google Fonts.</p>
      </section>
      <section>
        <h2>5. Keine Analyse, keine Cookies zu Werbezwecken</h2>
        <p>firno setzt keine Analyse- oder Werbe-Tools ein. Für die Anmeldung speichert Firebase technisch notwendige Daten im Browser (IndexedDB/localStorage); eine Einwilligung ist dafür nicht erforderlich (§ 25 Abs. 2 TDDDG).</p>
      </section>
      <section>
        <h2>6. Speicherdauer und deine Rechte</h2>
        <p>Daten werden gespeichert, solange dein Konto besteht. Unter „Konto“ kannst du jederzeit alle Daten herunterladen (Art. 20 DSGVO), dein Konto pausieren oder endgültig löschen. Das Löschen entfernt alle Touren, Freigaben und das Login. Du hast außerdem das Recht auf Auskunft, Berichtigung, Einschränkung, Widerspruch sowie Beschwerde bei einer Aufsichtsbehörde (z. B. BayLDA).</p>
      </section>
    </Page>
  );
}

const SOURCES: [string, string, string, string][] = [
  ['Kartendaten', 'OpenStreetMap-Mitwirkende', 'ODbL', 'https://www.openstreetmap.org/copyright'],
  ['Vektorkacheln', 'OpenFreeMap · OpenMapTiles', 'BSD/CC-BY', 'https://openfreemap.org'],
  ['Höhenmodell', 'Mapterhorn (Copernicus DEM u. a.)', 'diverse offene Lizenzen', 'https://mapterhorn.com'],
  ['Wald (Baumhöhe)', 'Meta & World Resources Institute: Global Canopy Height Map v2 (von firno zu Walddichte-Klassen verarbeitet)', 'CC BY 4.0', 'https://registry.opendata.aws/dataforgood-fb-forests/'],
  ['Satellitenbild', 'Sentinel-2 cloudless by EOX IT Services GmbH (Copernicus Sentinel-Daten 2023)', 'CC BY 4.0', 'https://s2maps.eu'],
  ['Luftbild Bayern', 'Bayerische Vermessungsverwaltung, geodaten.bayern.de', 'CC BY 4.0', 'https://geodaten.bayern.de'],
  ['Luftbild Österreich', 'basemap.at (Verwaltungsgrundkarte Österreich)', 'CC BY 4.0', 'https://basemap.at'],
  ['Luftbild Schweiz', 'Bundesamt für Landestopografie swisstopo (SWISSIMAGE)', 'frei, Quellenangabe (OGD)', 'https://www.swisstopo.admin.ch'],
  ['Staatsgrenzen', 'Natural Earth', 'gemeinfrei', 'https://www.naturalearthdata.com'],
  ['Markierte Wanderwege', 'OpenStreetMap-Mitwirkende (Wanderrouten, eigene Vektorkacheln)', 'ODbL', 'https://www.openstreetmap.org/copyright'],
  ['Klettersteige & Alpinwege', 'OpenStreetMap-Mitwirkende (Klettersteige, Drahtseil-Sicherungen, SAC-Skala; eigene Vektorkacheln)', 'ODbL', 'https://www.openstreetmap.org/copyright'],
  ['Pisten & Loipen', 'OpenStreetMap-Mitwirkende (gebündelt)', 'ODbL', 'https://www.openstreetmap.org/copyright'],
  ['Wetter', 'Open-Meteo.com (DWD ICON, ECMWF u. a.)', 'CC BY 4.0', 'https://open-meteo.com'],
  ['Wetter (Ersatzdienst)', 'MET Norway (Locationforecast)', 'CC BY 4.0', 'https://api.met.no'],
  ['Wetterwarnungen Deutschland', 'Deutscher Wetterdienst via Bright Sky', 'DWD-Nutzungsbedingungen', 'https://brightsky.dev'],
  ['Wetterwarnungen Österreich', 'GeoSphere Austria', 'CC BY 4.0', 'https://warnungen.zamg.at'],
  ['Wetterwarnungen Schweiz/Liechtenstein', 'MeteoSchweiz via EUMETNET MeteoAlarm', 'CC BY 4.0 (MeteoAlarm-Bedingungen)', 'https://www.meteoalarm.org'],
  ['Lawinenlagebericht Bayern', 'Lawinenwarndienst Bayern (Lawinenwarnzentrale im Bayerischen Landesamt für Umwelt), CAAML-Daten von lawinenwarndienst.bayern.de, für frühere Tage über avalanche.report', 'mit Einwilligung der Lawinenwarnzentrale, nach deren Hinweisen zur Weiterverarbeitung', 'https://lawinenwarndienst.bayern.de/'],
  ['Lawinenlageberichte Tirol, Südtirol, Kärnten', 'Lawinenwarndienst des Landes Tirol, Lawinenwarndienst der Autonomen Provinz Bozen, Lawinenwarndienst Kärnten (Amt der Kärntner Landesregierung), über lawinen.report', 'CC BY 4.0', 'https://avalanche.report/more/open-data'],
  ['Lawinenbericht Salzburg', 'Land Salzburg, Lawinenwarndienst Salzburg, über avalanche.report', 'CC BY 4.0', 'https://lawine.salzburg.at/impressum'],
  ['Lawinenlagebericht Steiermark', 'Copyright: Land Steiermark (Lawinenwarndienst Steiermark), abgerufen über avalanche.report', 'mit Zustimmung der Steiermärkischen Landesregierung, bis auf Widerruf', 'https://www.lawine-steiermark.at/'],
  ['Lawinenlagebericht Vorarlberg', 'Lawinenwarndienst Vorarlberg (Amt der Vorarlberger Landesregierung), abgerufen über avalanche.report', 'frei nutzbar laut Lawinenwarndienst, Bedingungen laut Impressum des Landes Vorarlberg', 'https://warndienste.cnv.at/dibos/lawine/'],
  ['Lawinenlageberichte Ober- und Niederösterreich', 'die jeweiligen Lawinenwarndienste (EAWS), abgerufen über avalanche.report', 'Rechte bei den Lawinenwarndiensten', 'https://www.avalanches.org'],
  ['Lawinenbulletin Schweiz', 'WSL-Institut für Schnee- und Lawinenforschung SLF, direkt vom SLF-Datenservice', 'CC BY 4.0', 'https://www.slf.ch'],
  ['Schneestationen', 'Lawinenwarndienste (Euregio, Kärnten) und weitere Betreiber, über lawinen.report', 'CC BY 4.0 für Stationen der Lawinenwarndienste, sonst Rechte beim Betreiber', 'https://avalanche.report/more/open-data'],
  ['Messstationen Österreich', 'GeoSphere Austria, Data Hub (TAWES)', 'CC BY 4.0', 'https://data.hub.geosphere.at'],
  ['Lawinenstriche Bayern', 'Datenquelle: Bayerisches Landesamt für Umwelt, www.lfu.bayern.de (Lawinenkataster, von firno vereinfacht und in Kacheln umgerechnet)', 'CC BY 4.0', 'https://www.lfu.bayern.de/umweltdaten/geodatendienste/index_detail.htm?id=799b93a0-e137-43d7-8b59-aebae11d43a4&profil=Download'],
  ['Lawinenstriche, Gefahrenzonen & Ereignisse Österreich', 'Wildbach- und Lawinenverbauung (WLV) / BMLUK', 'frei, ohne Bedingungen (INSPIRE)', 'https://www.data.gv.at/datasets/?q=WLV'],
  ['Lawinenkataster & Verbauungen Südtirol', 'Agentur für Bevölkerungsschutz, Autonome Provinz Bozen', 'CC0', 'https://geoservices2.civis.bz.it'],
  ['Schutzverbauungen Schweiz', 'Bundesamt für Landestopografie swisstopo (swissTLM3D)', 'frei, Quellenangabe (OGD)', 'https://www.swisstopo.admin.ch'],
  ['Lawinenverbauungen', 'OpenStreetMap-Mitwirkende', 'ODbL', 'https://www.openstreetmap.org/copyright'],
  ['Lawinenabgänge', 'Lawinenwarndienst des Landes Tirol, Lawinenwarndienst Kärnten, über lawinen.report', 'CC BY 4.0', 'https://avalanche.report/more/open-data'],
  ['Schneeprofile', 'Lawinenwarndienste Tirol, Südtirol, Trentino und Kärnten, über avalanche.report', 'CC BY 4.0 (nur Profile mit Kennzeichnung eines dieser Dienste; andere zeigt firno nicht)', 'https://avalanche.report/more/open-data'],
  ['Niederschlagsradar & Neuschnee-Vorhersage', 'Deutscher Wetterdienst (Radarkomposit, ICON-EU), maps.dwd.de', 'DWD-Nutzungsbedingungen (Quellenangabe)', 'https://maps.dwd.de'],
  ['Satellitenbilder aktuell', 'NASA EOSDIS GIBS: HLS (Landsat/Sentinel-2), VIIRS NOAA-20', 'frei, Quellenangabe', 'https://earthdata.nasa.gov/gibs'],
  ['Webcams', 'foto-webcam.eu (Rechte bei den Kamerabetreibern)', 'Bilder nur verlinkt/angezeigt', 'https://www.foto-webcam.eu'],
  ['Panoramakameras', 'Panomax (Rechte bei den Kamerabetreibern)', 'Bilder nur verlinkt/angezeigt', 'https://www.panomax.com'],
  ['Trinkwasser', 'OpenStreetMap-Mitwirkende', 'ODbL', 'https://www.openstreetmap.org/copyright'],
  ['Lawinen-Mikroregionen', 'EAWS / eaws-regions', 'CC0', 'https://gitlab.com/eaws/eaws-regions'],
  ['Ortssuche', 'Photon by Komoot', 'Apache 2.0 / ODbL', 'https://photon.komoot.io'],
  ['Ortssuche (Ausweichdienst)', 'Nominatim (OpenStreetMap Foundation)', 'ODbL', 'https://nominatim.org'],
  ['Routing', 'BRouter', 'MIT', 'https://brouter.de'],
  ['Kartenbibliothek', 'MapLibre GL JS', 'BSD-3', 'https://maplibre.org'],
  ['Schrift', 'Inter (Rasmus Andersson)', 'OFL 1.1', 'https://rsms.me/inter/'],
  ['Schrift (Schriftzug)', 'Archivo (Omnibus-Type)', 'OFL 1.1', 'https://github.com/Omnibus-Type/Archivo'],
  ['Icons', 'Lucide', 'ISC', 'https://lucide.dev'],
];

export function SourcesPage() {
  return (
    <Page title="Quellen & Lizenzen" lead="firno baut auf offenen Daten und Open-Source-Software auf. Herzlichen Dank an alle Projekte!">
      <div className="table-wrap">
        <table>
          <thead><tr><th>Was</th><th>Quelle</th><th>Lizenz</th></tr></thead>
          <tbody>{SOURCES.map(([w, q, l, u]) => <tr key={w}><td>{w}</td><td><a href={u} target="_blank" rel="noopener noreferrer">{q}</a></td><td>{l}</td></tr>)}</tbody>
        </table>
      </div>
      <p className="small muted">Gehzeit-Grundformel nach DIN 33466 / DAV. Hangneigung und Höhe aus dem Mapterhorn-Höhenmodell (großteils Laserscan-Daten der Länder), für Karte und Tourencheck einheitlich auf einem Raster von ca. 13 m berechnet (in der Übersicht bis Zoom 12 auf gröberem Raster, kalibriert). Lawinen-Check nach der Reduktionsmethode (W. Munter, 3×3 Lawinen), Stop or Go (ÖAV) und den Empfehlungen des SLF („Achtung Lawinen!“): die Gefahrenstufe gilt in den Kernzonen des Lawinenberichts, außerhalb davon eine Stufe weniger; Auslaufbereiche mit einem Pauschalgefälle-Modell wie AutoATES/Flow-Py, als Zusatzinfo in der Ortsinfo das statistische Alpha-Beta-Modell (Lied &amp; Bakkehøi) mit der Kalibrierung für die österreichischen Alpen aus AvaFrame (BFW, Universität Innsbruck, EUPL); Wald aus der Baumhöhenkarte von Meta &amp; World Resources Institute (Global Canopy Height Map v2, CC BY 4.0), außerhalb davon aus OpenStreetMap (OpenFreeMap-Vektorkacheln). Kritische Neuschneemenge nach Munter/SLF. Firn- und Nassschneezeiten aus einer vereinfachten Energiebilanz (Sonnenstand, direkte und diffuse Strahlung, Bewölkung, Temperatur) in Anlehnung an Mitterer &amp; Schweizer (SLF). Lawinenstufen früherer Winter aus dem Archiv von avalanche.report, Wetter-Rückblick aus dem Open-Meteo-Archiv.</p>
      <p className="small muted">Wetterwarnungen für die Schweiz und Liechtenstein: MeteoSchweiz über <a href="https://www.meteoalarm.org" target="_blank" rel="noopener noreferrer">EUMETNET MeteoAlarm</a>, höchstens wenige Minuten verzögert, Texte unverändert. Hinweis von MeteoAlarm: <i lang="en">„Time delays between this website and the www.meteoalarm.org website are possible. For the most up-to-date awareness information as published by the participating National Meteorological and Hydrological Services, please refer to www.meteoalarm.org.“</i></p>
    </Page>
  );
}
