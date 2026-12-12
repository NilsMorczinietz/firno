import { useApp } from '../../store/app';
import { Wordmark } from '../ui';

export function PageFooter() {
  const navigate = useApp((s) => s.navigate);
  const link = (p: string, l: string) => <a href={p} onClick={(e) => { e.preventDefault(); navigate(p); }}>{l}</a>;
  return (
    <footer className="page-foot">
      <span style={{ display: 'inline-flex', alignItems: 'baseline', gap: 6 }}><Wordmark xHeight={8} /> <span>© {new Date().getFullYear()}</span></span>
      {link('/', 'Karte')}{link('/hilfe', 'Hilfe')}{link('/impressum', 'Impressum')}{link('/datenschutz', 'Datenschutz')}{link('/quellen', 'Quellen & Lizenzen')}
    </footer>
  );
}
