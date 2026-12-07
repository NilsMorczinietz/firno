import { useEffect, useRef, useState } from 'react';
import { Phone } from 'lucide-react';

/** Notrufnummern in DE/AT/CH/IT (inkl. Bergrettung, Rega, Vergiftung, Polizei, Feuerwehr). */
const EMERGENCY = /^(\+\d{2})?(112|110|133|140|141|144|117|118|1414|19222|115|113)$/;

interface Call { href: string; number: string; label: string; emergency: boolean }

/** Sicherheitsabfrage vor jedem Anruf: Ein versehentliches Antippen (z. B. im Notfall-Dialog, an einer Hütte auf der
 *  Karte) soll nicht sofort wählen. Fängt alle Links `tel:` in der App ab – auch die in Karten-Popups.
 *  Nutzt das native <dialog> (oberste Ebene, über allen anderen Fenstern; Esc schließt). */
export function CallConfirm() {
  const [call, setCall] = useState<Call | null>(null);
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.('a[href^="tel:"]') as HTMLAnchorElement | null;
      if (!a) return;
      e.preventDefault();
      e.stopPropagation();
      const number = decodeURIComponent(a.getAttribute('href')!.slice(4));
      const shown = a.querySelector('b')?.textContent?.trim() || number;
      const label = a.dataset.callLabel || (a.textContent ?? '').replace(shown, '').replace(/[☎·]/g, '').trim();
      setCall({ href: a.href, number: shown.replace(/^☎\s*/, ''), label, emergency: EMERGENCY.test(number.replace(/[^\d+]/g, '')) });
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, []);

  useEffect(() => {
    const d = ref.current;
    if (call && d && !d.open) d.showModal();
  }, [call]);

  const close = () => { ref.current?.close(); setCall(null); };
  const dial = () => {
    if (!call) return;
    const href = call.href;
    close();
    location.href = href;
  };

  if (!call) return null;
  return (
    <dialog ref={ref} className="call-confirm" onClose={() => setCall(null)} onClick={(e) => { if (e.target === e.currentTarget) close(); }}
      aria-labelledby="call-confirm-title">
      <div className="call-confirm-body">
        <div className={`call-confirm-icon${call.emergency ? ' sos' : ''}`}><Phone size={22} /></div>
        <h2 id="call-confirm-title">{call.emergency ? `Notruf ${call.number} anrufen?` : `${call.number} anrufen?`}</h2>
        {call.label && <p className="call-confirm-label">{call.label}</p>}
        <p className="small muted">
          {call.emergency
            ? 'Nur im echten Notfall. Falls du dich verwählt hast: nicht einfach auflegen, sondern der Leitstelle kurz sagen, dass alles in Ordnung ist.'
            : 'Dein Telefon wählt die Nummer, sobald du bestätigst.'}
        </p>
        <div className="call-confirm-actions">
          <button type="button" className="btn" onClick={close} autoFocus>Abbrechen</button>
          <button type="button" className={`btn ${call.emergency ? 'danger' : 'primary'}`} onClick={dial}><Phone size={16} /> {call.emergency ? 'Jetzt anrufen' : 'Anrufen'}</button>
        </div>
      </div>
    </dialog>
  );
}
