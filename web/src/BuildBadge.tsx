import { APP_PHASE } from '@bannerfront/shared';
import { useDebugEnabled } from './debug';

const builtAt = new Date(__BUILD_TIME__).toLocaleString('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  day: '2-digit',
  month: '2-digit',
  year: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});

/** Fase e build no canto inferior direito, em todas as telas (enquanto as fases são testadas). */
export function BuildBadge() {
  const debug = useDebugEnabled();
  return (
    <div className="build-badge" title={`${APP_PHASE} · build ${__BUILD_SHA__} · compilado em ${builtAt}${debug ? ' · Debug ligado (erros e respostas de falha estão sendo registrados)' : ''}`}>
      {APP_PHASE} · build {__BUILD_SHA__} · {builtAt}
      {debug && <span className="debug-flag">Debug</span>}
    </div>
  );
}
