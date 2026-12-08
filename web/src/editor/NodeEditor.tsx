import {
  bendSegment,
  cloneContours,
  contoursToD,
  removeNode,
  roundCorner,
  segmentCount,
  segmentPoint,
  splitSegment,
  type Contour,
  type Layer,
  type Pt,
} from '@bannerfront/shared';
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';

type ShapeLayer = Extract<Layer, { type: 'shape' }>;
type Sel = { c: number; n: number } | null;

let nodeGesture = 0;

/** Os dois vetores são "quase opostos" (nó suave)? Então mover uma alça espelha a outra. */
const smooth = (a: Pt, b: Pt) => {
  const cross = a[0] * b[1] - a[1] * b[0];
  const dot = a[0] * b[0] + a[1] * b[1];
  return Math.abs(cross) <= 1e-3 * Math.hypot(...a) * Math.hypot(...b) + 1e-9 && dot < 0;
};

/**
 * Edição de nós de um vetor sobre o palco: arrastar vértices (quadrados), arrastar o círculo do
 * meio de cada segmento para entortá-lo, arredondar cantos e mexer nas alças de curva do vértice
 * escolhido. Os dados são `contours` (coordenadas de 0 a 1 na caixa da camada).
 */
export function NodeEditor(props: {
  layer: ShapeLayer;
  zoom: number;
  /** Tamanho do canvas: os pontos fazem snap ao centro vertical e horizontal dele. */
  canvas: { width: number; height: number };
  /** Distância do snap, em unidades do canvas. */
  snapThreshold: number;
  onGuides(g: { v: boolean; h: boolean }): void;
  onChange(contours: Contour[], gesture: string): void;
  onDone(): void;
}) {
  const { layer, zoom } = props;
  const contours = layer.contours ?? [];
  const w = layer.width;
  const h = layer.height;
  const svgRef = useRef<SVGSVGElement>(null);
  const [sel, setSel] = useState<Sel>(null);
  const [radius, setRadius] = useState(10);
  const px = 1 / zoom; // 1 pixel de tela, em unidades da camada

  const toLocal = (e: { clientX: number; clientY: number }): Pt => {
    const svg = svgRef.current!;
    const m = svg.getScreenCTM();
    const p = svg.createSVGPoint();
    p.x = e.clientX;
    p.y = e.clientY;
    const q = m ? p.matrixTransform(m.inverse()) : p;
    return [q.x, q.y];
  };

  /**
   * Snap ao centro do canvas: `base` é a posição normalizada (0–1, na caixa da camada) do ponto
   * arrastado antes do gesto. Devolve o deslocamento ajustado (considera a rotação da camada) e
   * liga as linhas-guia. Alt desliga o snap.
   */
  const snapDelta = (base: Pt, dx: number, dy: number, ev: PointerEvent): Pt => {
    const none = () => {
      props.onGuides({ v: false, h: false });
      return [dx, dy] as Pt;
    };
    if (ev.altKey) return none();
    const th = (layer.rotation * Math.PI) / 180;
    const cos = Math.cos(th);
    const sin = Math.sin(th);
    const cx = w / 2;
    const cy = h / 2;
    const lx = (base[0] + dx) * w - cx;
    const ly = (base[1] + dy) * h - cy;
    let X = layer.x + cx + lx * cos - ly * sin;
    let Y = layer.y + cy + lx * sin + ly * cos;
    const snapX = Math.abs(X - props.canvas.width / 2) <= props.snapThreshold;
    const snapY = Math.abs(Y - props.canvas.height / 2) <= props.snapThreshold;
    if (!snapX && !snapY) return none();
    if (snapX) X = props.canvas.width / 2;
    if (snapY) Y = props.canvas.height / 2;
    const rx = X - layer.x - cx;
    const ry = Y - layer.y - cy;
    const nx = (cx + rx * cos + ry * sin) / w;
    const ny = (cy - rx * sin + ry * cos) / h;
    props.onGuides({ v: snapX, h: snapY });
    return [nx - base[0], ny - base[1]];
  };

  /** Arrasto genérico: `apply` recebe o contorno original e o deslocamento normalizado e devolve o novo. */
  function drag(e: ReactPointerEvent, apply: (orig: Contour[], dx: number, dy: number, ev: PointerEvent) => Contour[]) {
    e.stopPropagation();
    e.preventDefault();
    const target = e.currentTarget as Element;
    target.setPointerCapture(e.pointerId);
    const start = toLocal(e);
    const orig = cloneContours(contours);
    const gesture = `nodes-${++nodeGesture}`;
    let moved = false;
    const onMove = (ev: PointerEvent) => {
      const p = toLocal(ev);
      const dx = (p[0] - start[0]) / w;
      const dy = (p[1] - start[1]) / h;
      if (!moved && Math.hypot(p[0] - start[0], p[1] - start[1]) * zoom < 2) return;
      moved = true;
      props.onChange(apply(orig, dx, dy, ev), gesture);
    };
    const onUp = () => {
      props.onGuides({ v: false, h: false });
      target.removeEventListener('pointermove', onMove as EventListener);
      target.removeEventListener('pointerup', onUp);
      target.removeEventListener('pointercancel', onUp);
    };
    target.addEventListener('pointermove', onMove as EventListener);
    target.addEventListener('pointerup', onUp);
    target.addEventListener('pointercancel', onUp);
  }

  const dragNode = (e: ReactPointerEvent, c: number, n: number) => {
    setSel({ c, n });
    drag(e, (orig, dx0, dy0, ev) => {
      const out = cloneContours(orig);
      const node = out[c]!.nodes[n]!;
      const [dx, dy] = snapDelta([node.x, node.y], dx0, dy0, ev);
      node.x += dx;
      node.y += dy;
      return out;
    });
  };

  const dragHandle = (e: ReactPointerEvent, c: number, n: number, which: 'hi' | 'ho') => {
    drag(e, (orig, dx0, dy0, ev) => {
      const out = cloneContours(orig);
      const node = out[c]!.nodes[n]!;
      const other = which === 'hi' ? 'ho' : 'hi';
      const before = node[which] ?? [0, 0];
      const [dx, dy] = snapDelta([node.x + before[0], node.y + before[1]], dx0, dy0, ev);
      const next: Pt = [before[0] + dx, before[1] + dy];
      const mirror = !ev.altKey && node[other] && node[which] && smooth(node[which]!, node[other]!);
      node[which] = next;
      if (mirror) {
        const len = Math.hypot(...node[other]!);
        const l = Math.hypot(...next) || 1;
        node[other] = [(-next[0] / l) * len, (-next[1] / l) * len];
      }
      return out;
    });
  };

  const dragMid = (e: ReactPointerEvent, c: number, i: number) => {
    drag(e, (orig, dx0, dy0, ev) => {
      const out = cloneContours(orig);
      const [dx, dy] = snapDelta(segmentPoint(orig[c]!, i, 0.5), dx0, dy0, ev);
      out[c] = bendSegment(orig[c]!, i, [dx, dy]);
      return out;
    });
  };

  const commit = (next: Contour[]) => props.onChange(next, `nodes-${++nodeGesture}`);

  const split = (c: number, i: number) => {
    const out = cloneContours(contours);
    out[c] = splitSegment(out[c]!, i, 0.5);
    commit(out);
    setSel({ c, n: i + 1 });
  };

  const removeSelected = () => {
    if (!sel) return;
    const out = cloneContours(contours);
    const next = removeNode(out[sel.c]!, sel.n);
    if (next === out[sel.c]) return;
    out[sel.c] = next;
    commit(out);
    setSel(null);
  };

  const roundSelected = () => {
    if (!sel) return;
    const out = cloneContours(contours);
    const next = roundCorner(out[sel.c]!, sel.n, radius, w, h);
    if (!next) return;
    out[sel.c] = next;
    commit(out);
    setSel(null);
  };

  const sharpenSelected = () => {
    if (!sel) return;
    const out = cloneContours(contours);
    const node = out[sel.c]!.nodes[sel.n]!;
    delete node.hi;
    delete node.ho;
    commit(out);
  };

  // Delete remove o vértice escolhido; Esc conclui. A captura evita que o editor apague a camada.
  const keyRef = useRef({ removeSelected, done: props.onDone });
  keyRef.current = { removeSelected, done: props.onDone };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT')) return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.stopImmediatePropagation();
        e.preventDefault();
        keyRef.current.removeSelected();
      } else if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        keyRef.current.done();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const selNode = sel ? contours[sel.c]?.nodes[sel.n] : undefined;
  const canRemove = !!sel && (contours[sel.c]?.nodes.length ?? 0) > (contours[sel.c]?.closed ? 3 : 2);
  const sq = 9 * px;
  const accent = '#8c00ff';

  return (
    <>
      <div className="node-toolbar" onPointerDown={(e) => e.stopPropagation()}>
        <strong>Editando nós</strong>
        <span className="muted small" title="Arraste os vértices (quadrados) e o círculo do meio de cada segmento para entortar a linha. Duplo clique num círculo cria um vértice; Delete remove o vértice escolhido.">
          {selNode ? '' : 'Arraste ■ vértices e ○ segmentos'}
        </span>
        {selNode && (
          <>
            <label className="inline small">
              Raio
              <input type="number" min={1} value={radius} onChange={(e) => Number.isFinite(e.target.valueAsNumber) && setRadius(Math.max(1, e.target.valueAsNumber))} />
              px
            </label>
            <button type="button" onClick={roundSelected} title="Arredonda o canto (só onde os dois lados são retos)">Arredondar</button>
            <button type="button" onClick={sharpenSelected} title="Tira as alças de curva deste vértice">Canto vivo</button>
            <button type="button" onClick={removeSelected} disabled={!canRemove}>Remover nó</button>
          </>
        )}
        <button type="button" className="accent" onClick={props.onDone}>Concluir</button>
      </div>
      <svg
        ref={svgRef}
        className="node-editor"
        width={w * zoom}
        height={h * zoom}
        viewBox={`0 0 ${w} ${h}`}
        style={{
          position: 'absolute',
          left: layer.x * zoom,
          top: layer.y * zoom,
          overflow: 'visible',
          transform: layer.rotation ? `rotate(${layer.rotation}deg)` : undefined,
          zIndex: 6,
        }}
      >
        <rect width={w} height={h} fill="transparent" onPointerDown={(e) => { e.stopPropagation(); setSel(null); }} />
        <path d={contoursToD(contours, w, h)} fill="none" stroke={accent} strokeWidth={1.5 * px} pointerEvents="none" />
        {contours.map((c, ci) =>
          Array.from({ length: segmentCount(c) }, (_, i) => {
            const [mx, my] = segmentPoint(c, i, 0.5);
            return (
              <circle
                key={`m${ci}-${i}`}
                cx={mx * w}
                cy={my * h}
                r={4.5 * px}
                fill="#fff"
                stroke={accent}
                strokeWidth={1.5 * px}
                style={{ cursor: 'grab' }}
                onPointerDown={(e) => dragMid(e, ci, i)}
                onDoubleClick={() => split(ci, i)}
              >
                <title>Arraste para entortar o segmento · duplo clique cria um vértice</title>
              </circle>
            );
          }),
        )}
        {sel && selNode && (
          <g>
            {(['hi', 'ho'] as const).map((k) => {
              const hd = selNode[k];
              if (!hd) return null;
              const x1 = selNode.x * w;
              const y1 = selNode.y * h;
              const x2 = (selNode.x + hd[0]) * w;
              const y2 = (selNode.y + hd[1]) * h;
              return (
                <g key={k}>
                  <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={accent} strokeWidth={px} pointerEvents="none" />
                  <circle cx={x2} cy={y2} r={4 * px} fill={accent} style={{ cursor: 'grab' }} onPointerDown={(e) => dragHandle(e, sel.c, sel.n, k)} />
                </g>
              );
            })}
          </g>
        )}
        {contours.map((c, ci) =>
          c.nodes.map((n, ni) => {
            const on = sel?.c === ci && sel.n === ni;
            return (
              <rect
                key={`n${ci}-${ni}`}
                x={n.x * w - sq / 2}
                y={n.y * h - sq / 2}
                width={sq}
                height={sq}
                fill={on ? accent : '#fff'}
                stroke={accent}
                strokeWidth={1.5 * px}
                style={{ cursor: 'move' }}
                onPointerDown={(e) => dragNode(e, ci, ni)}
              />
            );
          }),
        )}
      </svg>
    </>
  );
}
