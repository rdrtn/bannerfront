import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';

/** Um passo do caminho de navegação. Sem `to`, é a página atual (ou um passo sem página própria). */
export interface Crumb {
  label: string;
  to?: string;
}

interface CrumbState {
  crumbs: Crumb[];
  setCrumbs(c: Crumb[]): void;
}

const Ctx = createContext<CrumbState>({ crumbs: [], setCrumbs: () => {} });

export function CrumbsProvider({ children }: { children: ReactNode }) {
  const [crumbs, setCrumbs] = useState<Crumb[]>([]);
  const value = useMemo(() => ({ crumbs, setCrumbs }), [crumbs]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/**
 * Cada página declara o próprio caminho a partir da Home (que sempre abre a trilha), montado pelo tipo
 * de página e não pelo histórico do navegador. Ex.: `useCrumbs([{ label: 'Animações', to: '/animacoes' }, { label: nome }])`.
 */
export function useCrumbs(trail: Crumb[]) {
  const { setCrumbs } = useContext(Ctx);
  const key = JSON.stringify(trail);
  useEffect(() => {
    setCrumbs(JSON.parse(key) as Crumb[]);
  }, [key, setCrumbs]);
}

/** Barra de navegação no topo de todas as telas: botão Voltar à Home e o caminho clicável. */
export function CrumbBar() {
  const { crumbs } = useContext(Ctx);
  const { pathname } = useLocation();
  const atHome = pathname === '/';
  const trail: Crumb[] = [{ label: 'Home', to: atHome && crumbs.length === 0 ? undefined : '/' }, ...(atHome ? [] : crumbs)];
  return (
    <div className="crumbbar">
      {!atHome && (
        <Link to="/" className="home-btn" title="Voltar à página inicial">
          <img src="/framer-icon.png" alt="" height={16} />
          <span>Voltar à Home</span>
        </Link>
      )}
      <nav aria-label="Caminho" className="crumbs">
        {trail.map((c, i) => (
          <span key={i} className="crumb">
            {i > 0 && <span className="sep" aria-hidden="true">›</span>}
            {c.to && i < trail.length - 1 ? <Link to={c.to}>{c.label}</Link> : <span aria-current={i === trail.length - 1 ? 'page' : undefined}>{c.label}</span>}
          </span>
        ))}
      </nav>
    </div>
  );
}
