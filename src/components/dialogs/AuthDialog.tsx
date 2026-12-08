import { useEffect, useState } from 'react';
import { Eye, EyeOff, Mail } from 'lucide-react';
import { Modal, Alert, Spinner } from '../ui';
import { useApp, toast } from '../../store/app';
import { signInGoogle, signInEmail, register, resetPassword } from '../../services/auth';
import { friendlyError } from '../../lib/net';
import { fb } from '../../services/fb';

function GoogleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}

export function AuthDialog({ mode: initial = 'login', reason }: { mode?: 'login' | 'register' | 'reset'; reason?: string }) {
  // Load Firebase as soon as the dialog opens: signed-out visitors don't have it yet, and the Google pop-up must open
  // right on the click (browsers block pop-ups opened after a long wait).
  useEffect(() => { void fb().catch(() => {}); }, []);
  const close = useApp((s) => s.closeDialog);
  const navigate = useApp((s) => s.navigate);
  const [mode, setMode] = useState(initial);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [gBusy, setGBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [fieldErr, setFieldErr] = useState<{ email?: string; pw?: string }>({});
  const [sent, setSent] = useState(false);
  const [consent, setConsent] = useState(false);

  const validate = () => {
    const fe: typeof fieldErr = {};
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) fe.email = 'Bitte eine gültige E-Mail-Adresse eingeben.';
    if (mode !== 'reset' && pw.length < (mode === 'register' ? 8 : 1)) fe.pw = mode === 'register' ? 'Mindestens 8 Zeichen.' : 'Bitte Passwort eingeben.';
    setFieldErr(fe);
    return Object.keys(fe).length === 0;
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    if (!validate()) return;
    if (mode === 'register' && !consent) { setErr('Bitte bestätige die Datenschutzhinweise.'); return; }
    setBusy(true);
    try {
      if (mode === 'login') { await signInEmail(email, pw); toast({ kind: 'success', text: 'Willkommen zurück!' }); close(); }
      else if (mode === 'register') { await register(name, email, pw); toast({ kind: 'success', text: 'Konto erstellt – bitte E-Mail bestätigen.' }); close(); }
      else { await resetPassword(email); setSent(true); }
    } catch (er) { setErr(friendlyError(er)); }
    setBusy(false);
  };

  const google = async () => {
    setErr(null); setBusy(true); setGBusy(true);
    try { await signInGoogle(); toast({ kind: 'success', text: 'Angemeldet.' }); close(); } catch (er) { const m = friendlyError(er); if (!/geschlossen|abgebrochen/.test(m)) setErr(m); }
    setBusy(false); setGBusy(false);
  };

  const title = mode === 'login' ? 'Anmelden' : mode === 'register' ? 'Konto erstellen' : 'Passwort zurücksetzen';
  return (
    <Modal title={title} onClose={close}>
      {reason && <Alert kind="info">{reason}</Alert>}
      {mode !== 'reset' && (
        <>
          <button type="button" className="btn block" onClick={google} disabled={busy}>{gBusy ? <Spinner size={16} label="Anmeldung läuft" /> : <GoogleIcon />} Weiter mit Google</button>
          <div className="divider">oder mit E-Mail</div>
        </>
      )}
      {sent ? (
        <Alert kind="ok">Falls ein Konto zu <b>{email}</b> existiert, haben wir dir einen Link zum Zurücksetzen geschickt. Bitte auch den Spam-Ordner prüfen.</Alert>
      ) : (
        <form onSubmit={submit} noValidate style={{ display: 'grid', gap: 12 }}>
          {mode === 'register' && (
            <label className="field"><span>Name (wird bei geteilten Touren angezeigt)</span><input className="input" autoComplete="nickname" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} /></label>
          )}
          <label className="field"><span>E-Mail</span>
            <input className="input" type="email" inputMode="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={!!fieldErr.email} aria-describedby={fieldErr.email ? 'e-err' : undefined} />
            {fieldErr.email && <span id="e-err" className="err-text">{fieldErr.email}</span>}
          </label>
          {mode !== 'reset' && (
            <label className="field"><span>Passwort</span>
              <span style={{ position: 'relative', display: 'block' }}>
                <input className="input" type={show ? 'text' : 'password'} autoComplete={mode === 'register' ? 'new-password' : 'current-password'} value={pw} onChange={(e) => setPw(e.target.value)} aria-invalid={!!fieldErr.pw} aria-describedby={fieldErr.pw ? 'p-err' : undefined} style={{ paddingRight: 48 }} />
                <button type="button" className="btn ghost icon" style={{ position: 'absolute', right: 0, top: 0 }} onClick={() => setShow(!show)} aria-label={show ? 'Passwort verbergen' : 'Passwort anzeigen'}>{show ? <EyeOff size={18} /> : <Eye size={18} />}</button>
              </span>
              {fieldErr.pw && <span id="p-err" className="err-text">{fieldErr.pw}</span>}
            </label>
          )}
          {mode === 'register' && (
            <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: 13.5, cursor: 'pointer' }}>
              <input type="checkbox" className="check" checked={consent} onChange={(e) => setConsent(e.target.checked)} style={{ marginTop: 2 }} />
              <span>Ich habe die <a href="/datenschutz" onClick={(e) => { e.preventDefault(); close(); navigate('/datenschutz'); }}>Datenschutzhinweise</a> gelesen. Meine Touren werden in der EU (Google Firebase) gespeichert.</span>
            </label>
          )}
          {err && <Alert kind="danger">{err}</Alert>}
          <button type="submit" className="btn primary block" disabled={busy}>{busy && !gBusy && <Spinner size={16} />}{mode === 'login' ? 'Anmelden' : mode === 'register' ? 'Konto erstellen' : <><Mail size={16} /> Link senden</>}</button>
        </form>
      )}
      <div className="small" style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
        {mode === 'login' && <><button type="button" className="btn ghost sm" onClick={() => { setMode('register'); setErr(null); }}>Neu hier? Konto erstellen</button><button type="button" className="btn ghost sm" onClick={() => { setMode('reset'); setErr(null); }}>Passwort vergessen?</button></>}
        {mode !== 'login' && <button type="button" className="btn ghost sm" onClick={() => { setMode('login'); setErr(null); setSent(false); }}>Zurück zur Anmeldung</button>}
      </div>
    </Modal>
  );
}
