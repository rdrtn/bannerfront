import type { PatternIcon } from '@bannerfront/shared';
import { useEffect, useMemo, useState } from 'react';
import { errorMessage } from '../api';
import { iconSvg, LIB_LABEL, loadIcons, searchIcons, toPatternIcon, type IconEntry, type IconLib } from './icons';

const PAGE = 180;

/** Janela para escolher um ícone (Lucide ou Font Awesome Free) por nome ou palavra-chave, em inglês. */
export function IconPicker(props: { onPick(icon: PatternIcon): void; onClose(): void }) {
  const [all, setAll] = useState<IconEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [lib, setLib] = useState<IconLib | 'all'>('all');
  const [shown, setShown] = useState(PAGE);

  useEffect(() => {
    loadIcons().then(setAll).catch((err) => setError(errorMessage(err)));
  }, []);

  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && props.onClose();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [props]);

  const results = useMemo(() => (all ? searchIcons(all, query, lib) : []), [all, query, lib]);
  useEffect(() => setShown(PAGE), [query, lib]);

  return (
    <div className="modal-back" onPointerDown={props.onClose}>
      <div className="modal icon-modal" role="dialog" aria-label="Escolher ícone" onPointerDown={(e) => e.stopPropagation()}>
        <div className="row">
          <h2>Escolher ícone</h2>
          <div className="spacer" />
          <button onClick={props.onClose}>Fechar</button>
        </div>
        <div className="icon-filters">
          <input
            type="search"
            autoFocus
            placeholder="Buscar pelo nome (em inglês): star, heart, arrow, phone…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <select value={lib} onChange={(e) => setLib(e.target.value as IconLib | 'all')} aria-label="Biblioteca">
            <option value="all">Todas as bibliotecas</option>
            <option value="lucide">{LIB_LABEL.lucide}</option>
            <option value="fontawesome">{LIB_LABEL.fontawesome} (gratuitos)</option>
          </select>
        </div>
        {error && <p className="error">{error}</p>}
        {all === null && !error && <p className="muted">Carregando ícones…</p>}
        {all && (
          <>
            <p className="muted small">
              {results.length} ícone{results.length === 1 ? '' : 's'}
              {results.length > shown ? ` (mostrando ${shown})` : ''}
            </p>
            <div className="icon-grid">
              {results.slice(0, shown).map((i) => (
                <button key={i.key} className="icon-cell" title={`${i.name} · ${LIB_LABEL[i.lib]}`} onClick={() => props.onPick(toPatternIcon(i))}>
                  <span dangerouslySetInnerHTML={{ __html: iconSvg(i, 28) }} />
                  <span className="small">{i.name.length > 16 ? `${i.name.slice(0, 15)}…` : i.name}</span>
                </button>
              ))}
            </div>
            {results.length === 0 && <p className="muted">Nenhum ícone com esse nome. Tente outra palavra em inglês.</p>}
            {results.length > shown && <button onClick={() => setShown((n) => n + PAGE)}>Mostrar mais</button>}
            <p className="muted small">Ícones: Lucide (ISC) e Font Awesome Free (CC BY 4.0, fontawesome.com/license/free).</p>
          </>
        )}
      </div>
    </div>
  );
}
