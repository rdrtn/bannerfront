import { useCallback, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';

const PREFIX = 'bf.ed.';

function read(key: string): number | null {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    const n = raw === null ? NaN : Number(raw);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

/**
 * Tamanho de um painel guardado no navegador (localStorage). `null` = tamanho padrão do layout.
 * O armazenamento é só uma conveniência: se falhar, o tamanho vale até recarregar a página.
 */
export function useStoredSize(key: string): [number | null, (px: number) => void, () => void] {
  const [value, setValue] = useState<number | null>(() => read(key));
  const set = useCallback(
    (px: number) => {
      const n = Math.round(px);
      setValue(n);
      try {
        localStorage.setItem(PREFIX + key, String(n));
      } catch {
        /* sem armazenamento: vale só nesta sessão */
      }
    },
    [key],
  );
  const reset = useCallback(() => {
    setValue(null);
    try {
      localStorage.removeItem(PREFIX + key);
    } catch {
      /* idem */
    }
  }, [key]);
  return [value, set, reset];
}

interface ResizerProps {
  /** `col`: alça vertical que muda larguras; `row`: alça horizontal que muda alturas. */
  axis: 'col' | 'row';
  /** Tamanho atual em px no momento em que o arraste começa (necessário quando o tamanho é automático). */
  start(): number;
  /** Sentido em que arrastar aumenta o tamanho: `1` = para a direita/baixo, `-1` = para a esquerda/cima. */
  grow: 1 | -1;
  min: number;
  max(): number;
  onChange(px: number): void;
  onReset(): void;
  title?: string;
  className?: string;
  style?: CSSProperties;
}

/** Alça de redimensionamento: arraste para mudar o tamanho, duplo clique para voltar ao padrão. */
export function Resizer({ axis, start, grow, min, max, onChange, onReset, title, className, style }: ResizerProps) {
  const [active, setActive] = useState(false);
  /** Quando terminou o último clique sem arraste (para reconhecer o duplo clique). */
  const lastClick = useRef(0);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    // Duplo clique (dois cliques em até 400 ms): volta ao tamanho padrão. Detectado aqui porque
    // o preventDefault acima pode suprimir o evento dblclick do navegador.
    if (Date.now() - lastClick.current < 400) {
      lastClick.current = 0;
      onReset();
      return;
    }
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const origin = axis === 'col' ? e.clientX : e.clientY;
    const initial = start();
    setActive(true);
    document.body.classList.add(axis === 'col' ? 'resizing-col' : 'resizing-row');

    let moved = false;
    const move = (ev: PointerEvent) => {
      const delta = ((axis === 'col' ? ev.clientX : ev.clientY) - origin) * grow;
      if (Math.abs(delta) > 3) moved = true;
      onChange(Math.max(min, Math.min(max(), initial + delta)));
    };
    const end = () => {
      lastClick.current = moved ? 0 : Date.now();
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', end);
      el.removeEventListener('pointercancel', end);
      setActive(false);
      document.body.classList.remove('resizing-col', 'resizing-row');
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  };

  return (
    <div
      role="separator"
      aria-orientation={axis === 'col' ? 'vertical' : 'horizontal'}
      className={`resizer ${axis}${active ? ' active' : ''}${className ? ` ${className}` : ''}`}
      title={title ?? 'Arraste para redimensionar. Clique duas vezes para voltar ao tamanho padrão.'}
      style={style}
      onPointerDown={onPointerDown}
    />
  );
}
