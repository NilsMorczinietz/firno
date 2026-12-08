import { useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import { useApp } from '../store/app';

const KEY = 'firno:notice-v1';
const seen = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return true; } };

/** One-time notice on first start (guideline 9.3): firno is a planning aid, not a replacement for the bulletin. */
export function FirstRunNote() {
  const [open, setOpen] = useState(() => !seen());
  const navigate = useApp((s) => s.navigate);
  if (!open) return null;
  const ok = () => { try { localStorage.setItem(KEY, '1'); } catch { /* ignore */ } setOpen(false); };
  return (
    <div className="firstrun" role="note" aria-label="Hinweis">
      <ShieldAlert size={18} aria-hidden="true" />
      <p>firno ist eine Planungshilfe und ersetzt weder den amtlichen Lawinenlagebericht noch eigene Tourenplanung und Einschätzung vor Ort. <button type="button" className="linklike" onClick={() => navigate('/hilfe')}>Mehr erfahren</button></p>
      <button type="button" className="btn sm" onClick={ok}>Verstanden</button>
    </div>
  );
}
