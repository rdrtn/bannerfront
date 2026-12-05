import { useEffect, useRef, useState } from 'react';

/** Tempo máximo que a splash fica na tela caso a animação não avise que terminou (ex.: arquivos não carregados). */
const MAX_MS = 5000;
/** Pausa no logo pronto antes de começar a sumir. */
const HOLD_MS = 500;
const FADE_MS = 500;

/**
 * Tela de abertura: o logotipo animado sobre o degradê da marca em movimento.
 * Aparece quando a ferramenta é aberta (carregamento da URL); clicar ou apertar Esc pula.
 * A animação (CreateJS, exportada do Animate) roda dentro de um iframe em /splash para não misturar
 * suas variáveis globais com as do sistema, e avisa por postMessage quando termina.
 */
export function Splash() {
  const [phase, setPhase] = useState<'show' | 'fade' | 'gone'>(() =>
    typeof window === 'undefined' ||
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ||
    (window as { __FRAMER_NO_SPLASH__?: boolean }).__FRAMER_NO_SPLASH__ // gancho dos testes automatizados
      ? 'gone'
      : 'show',
  );
  const frame = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    if (phase !== 'show') return;
    const timers: number[] = [];
    let finishing = false;
    const finish = (wait: number) => {
      if (finishing) return;
      finishing = true;
      timers.push(window.setTimeout(() => setPhase('fade'), wait));
    };
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      if ((e.data as { framer?: string } | null)?.framer === 'splash-end') finish(HOLD_MS);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && finish(0);
    window.addEventListener('message', onMessage);
    window.addEventListener('keydown', onKey);
    timers.push(window.setTimeout(() => finish(0), MAX_MS));
    return () => {
      window.removeEventListener('message', onMessage);
      window.removeEventListener('keydown', onKey);
      timers.forEach(window.clearTimeout);
    };
  }, [phase]);

  useEffect(() => {
    if (phase !== 'fade') return;
    const t = window.setTimeout(() => setPhase('gone'), FADE_MS);
    return () => window.clearTimeout(t);
  }, [phase]);

  if (phase === 'gone') return null;
  return (
    <div
      className={`splash ${phase === 'fade' ? 'out' : ''}`}
      style={{ transitionDuration: `${FADE_MS}ms` }}
      onClick={() => setPhase('fade')}
      role="presentation"
    >
      <iframe ref={frame} src="/splash/index.html" title="Framer" tabIndex={-1} aria-hidden="true" />
    </div>
  );
}
