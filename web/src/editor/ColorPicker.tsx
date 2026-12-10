import { colorToRgbString, hexToHsv, hsvToHex, parseColorText } from '@bannerfront/shared';
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { copyText } from '../clipboard';
import { useToast } from '../Feedback';

const WIDTH = 272;
const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

/** Arrastar dentro de uma área: devolve a posição relativa (0–1) a cada movimento. */
function useDrag(onMove: (x: number, y: number) => void) {
  const move = (e: ReactPointerEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    onMove(clamp01((e.clientX - r.left) / r.width), clamp01((e.clientY - r.top) / r.height));
  };
  return {
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
      e.currentTarget.setPointerCapture(e.pointerId);
      move(e);
    },
    onPointerMove: (e: ReactPointerEvent<HTMLElement>) => {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) move(e);
    },
  };
}

/** Campo de texto selecionável (HEX ou RGB) com botão de copiar; aceita digitar e colar. */
function CodeBox(props: { label: string; text: string; parse(text: string): string | null; onCommit(hex: string): void }) {
  const toast = useToast();
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? props.text;
  const invalid = draft !== null && props.parse(draft) === null;
  const commit = () => {
    if (draft !== null) {
      const hex = props.parse(draft);
      if (hex) props.onCommit(hex);
    }
    setDraft(null);
  };
  return (
    <div className="code-box">
      <span className="code-label">{props.label}</span>
      <input
        value={shown}
        spellCheck={false}
        aria-label={props.label}
        aria-invalid={invalid || undefined}
        className={invalid ? 'invalid' : undefined}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.stopPropagation();
            commit();
            e.currentTarget.select();
          } else if (e.key === 'Escape' && draft !== null) {
            e.stopPropagation(); // primeiro Esc desfaz o que foi digitado; o próximo fecha o seletor
            setDraft(null);
          }
        }}
      />
      <button
        type="button"
        className="mini"
        title={`Copiar ${props.label}`}
        onClick={async () => toast((await copyText(props.text)) ? `${props.label} copiado: ${props.text}` : 'Não foi possível copiar.', 'info')}
      >
        Copiar
      </button>
    </div>
  );
}

/**
 * Seletor de cor próprio (substitui o nativo, que não deixa colocar nada dentro): área de
 * saturação/brilho, barra de matiz e, dentro dele, os códigos HEX e RGB em caixas de texto
 * selecionáveis (digite ou cole para trocar a cor; “Copiar” leva o código para a área de transferência).
 */
export function ColorPopover(props: { anchor: HTMLElement; value: string; onChange(hex: string): void; onClose(): void }) {
  const { anchor, value, onChange, onClose } = props;
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const [hsv, setHsv] = useState(() => hexToHsv(value) ?? { h: 0, s: 0, v: 0 });
  const emitted = useRef(value.slice(0, 7).toLowerCase());

  // Cor mudou por fora (desfazer, outra camada): acompanha. Se foi por aqui, mantém o matiz (não "pula" em cinza/preto).
  useEffect(() => {
    const v = value.slice(0, 7).toLowerCase();
    if (v !== emitted.current) {
      emitted.current = v;
      const next = hexToHsv(v);
      if (next) setHsv(next);
    }
  }, [value]);

  const emit = (next: { h: number; s: number; v: number }) => {
    setHsv(next);
    const hex = hsvToHex(next.h, next.s, next.v);
    emitted.current = hex;
    onChange(hex);
  };
  const emitHex = (hex: string) => {
    const next = hexToHsv(hex);
    if (!next) return;
    // Cor sem matiz definido (cinza/preto/branco) mantém o matiz atual.
    emit({ h: next.s === 0 ? hsv.h : next.h, s: next.s, v: next.v });
    emitted.current = hex;
    onChange(hex);
  };

  useLayoutEffect(() => {
    const r = anchor.getBoundingClientRect();
    const h = ref.current?.offsetHeight ?? 330;
    const left = Math.max(8, Math.min(r.left, window.innerWidth - WIDTH - 8));
    const below = r.bottom + 6;
    const top = below + h > window.innerHeight - 8 ? Math.max(8, r.top - h - 6) : below;
    setPos({ left, top });
    ref.current?.focus({ preventScroll: true });
  }, [anchor]);

  useEffect(() => {
    const down = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!ref.current?.contains(t) && !anchor.contains(t)) onClose();
    };
    const scroll = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    document.addEventListener('pointerdown', down, true);
    window.addEventListener('scroll', scroll, true);
    window.addEventListener('resize', onClose);
    return () => {
      document.removeEventListener('pointerdown', down, true);
      window.removeEventListener('scroll', scroll, true);
      window.removeEventListener('resize', onClose);
    };
  }, [anchor, onClose]);

  const sv = useDrag((x, y) => emit({ ...hsv, s: x, v: 1 - y }));
  const hue = useDrag((x) => emit({ ...hsv, h: Math.min(359.99, x * 360) }));
  const hex = hsvToHex(hsv.h, hsv.s, hsv.v);

  return createPortal(
    <div
      ref={ref}
      className="color-pop"
      role="dialog"
      aria-label="Seletor de cor"
      tabIndex={-1}
      style={{ left: pos?.left ?? -9999, top: pos?.top ?? -9999, width: WIDTH }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') {
          onClose();
          anchor.focus();
        }
      }}
    >
      <div className="cp-sv" style={{ backgroundColor: `hsl(${hsv.h}, 100%, 50%)` }} {...sv}>
        <div className="cp-knob" style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, background: hex }} />
      </div>
      <div className="cp-hue" {...hue}>
        <div className="cp-knob" style={{ left: `${(hsv.h / 360) * 100}%`, top: '50%', background: `hsl(${hsv.h}, 100%, 50%)` }} />
      </div>
      <CodeBox label="HEX" text={hex} parse={parseColorText} onCommit={emitHex} />
      <CodeBox label="RGB" text={colorToRgbString(hex) ?? ''} parse={parseColorText} onCommit={emitHex} />
    </div>,
    document.body,
  );
}
