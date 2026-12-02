import { APP_PHASE } from '@bannerfront/shared';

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
  return (
    <div className="build-badge" title={`${APP_PHASE} · build ${__BUILD_SHA__} · compilado em ${builtAt}`}>
      {APP_PHASE} · build {__BUILD_SHA__} · {builtAt}
    </div>
  );
}
