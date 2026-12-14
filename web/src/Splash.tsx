import { useEffect, useRef, useState } from 'react';

/** Evento que pede para tocar a splash de novo (ex.: logo depois de entrar). */
export const PLAY_SPLASH_EVENT = 'framer:play-splash';

const skipSplash = () =>
  typeof window === 'undefined' ||
  !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ||
  !!(window as { __FRAMER_NO_SPLASH__?: boolean }).__FRAMER_NO_SPLASH__; // gancho dos testes automatizados

/**
 * Estado da splash exposto em <html data-splash="show"> enquanto ela cobre a tela (some quando começa o fade).
 * Telas com animação de entrada (ex.: o box do login) usam isso para esperar a splash sair.
 * Definido já na importação do módulo para não haver um quadro sem o atributo antes do React montar.
 */
if (typeof document !== 'undefined' && !skipSplash()) document.documentElement.dataset.splash = 'show';
const setSplashFlag = (on: boolean) => {
  if (on) document.documentElement.dataset.splash = 'show';
  else delete document.documentElement.dataset.splash;
};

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
  const [phase, setPhase] = useState<'show' | 'fade' | 'gone'>(() => (skipSplash() ? 'gone' : 'show'));
  /** Muda a cada exibição para o iframe recarregar e a animação começar do zero. */
  const [run, setRun] = useState(0);
  const frame = useRef<HTMLIFrameElement>(null);

  // Toca de novo quando pedido (depois do login).
  useEffect(() => {
    const play = () => {
      if (skipSplash()) return;
      setRun((n) => n + 1);
      setPhase('show');
    };
    window.addEventListener(PLAY_SPLASH_EVENT, play);
    return () => window.removeEventListener(PLAY_SPLASH_EVENT, play);
  }, []);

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

  useEffect(() => {
    setSplashFlag(phase === 'show');
    return () => setSplashFlag(false);
  }, [phase]);

  if (phase === 'gone') return null;
  return (
    <div
      className={`splash ${phase === 'fade' ? 'out' : ''}`}
      style={{ transitionDuration: `${FADE_MS}ms` }}
      onClick={() => setPhase('fade')}
      role="presentation"
    >
      <iframe key={run} ref={frame} src="/splash/index.html" title="Framer" tabIndex={-1} aria-hidden="true" />
    </div>
  );
}
