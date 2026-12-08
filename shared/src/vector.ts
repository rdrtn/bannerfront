import type { Layer } from './project';

/**
 * Vetores editáveis: contornos feitos de nós com alças de curva (Bézier).
 *
 * As coordenadas são normalizadas (0 a 1) em relação à caixa da camada, então redimensionar a
 * camada estica o vetor junto. As alças (`hi` entrando, `ho` saindo) são deslocamentos relativos
 * ao nó, também normalizados. Sem alças nos dois lados de um segmento, ele é reto.
 * Funções puras: nunca alteram o que recebem.
 */

export type Pt = [number, number];

export interface VNode {
  x: number;
  y: number;
  /** Alça de entrada (relativa ao nó). */
  hi?: Pt;
  /** Alça de saída (relativa ao nó). */
  ho?: Pt;
}

export interface Contour {
  closed: boolean;
  nodes: VNode[];
}

type ShapeLayer = Extract<Layer, { type: 'shape' }>;

const EPS = 1e-9;
/** Constante do círculo aproximado por 4 curvas de Bézier. */
const KAPPA = 0.5522847498;

const r3 = (n: number) => Math.round(n * 1000) / 1000;

const cloneNode = (n: VNode): VNode => ({ x: n.x, y: n.y, ...(n.hi ? { hi: [...n.hi] as Pt } : {}), ...(n.ho ? { ho: [...n.ho] as Pt } : {}) });
export const cloneContour = (c: Contour): Contour => ({ closed: c.closed, nodes: c.nodes.map(cloneNode) });
export const cloneContours = (cs: readonly Contour[]): Contour[] => cs.map(cloneContour);

const isCurved = (a: VNode, b: VNode) => !!(a.ho || b.hi);

/** Segmentos de um contorno: `nodes.length` se fechado, um a menos se aberto. */
export function segmentCount(c: Contour): number {
  return c.closed ? c.nodes.length : Math.max(0, c.nodes.length - 1);
}

/** Dados de path SVG (em px da caixa `w` x `h`) para os contornos. */
export function contoursToD(contours: readonly Contour[], w: number, h: number): string {
  const out: string[] = [];
  for (const c of contours) {
    const n = c.nodes.length;
    if (n < 2) continue;
    const P = (x: number, y: number) => `${r3(x * w)} ${r3(y * h)}`;
    out.push(`M${P(c.nodes[0]!.x, c.nodes[0]!.y)}`);
    for (let i = 0; i < segmentCount(c); i++) {
      const a = c.nodes[i]!;
      const b = c.nodes[(i + 1) % n]!;
      if (isCurved(a, b)) {
        const [ox, oy] = a.ho ?? [0, 0];
        const [ix, iy] = b.hi ?? [0, 0];
        out.push(`C${P(a.x + ox, a.y + oy)} ${P(b.x + ix, b.y + iy)} ${P(b.x, b.y)}`);
      } else out.push(`L${P(b.x, b.y)}`);
    }
    if (c.closed) out.push('Z');
  }
  return out.join('');
}

/** Contornos de uma forma pronta (retângulo com cantos, elipse, triângulo) ou do vetor livre. */
export function shapeToContours(layer: Pick<ShapeLayer, 'shape' | 'radius' | 'width' | 'height'> & { contours?: Contour[] }): Contour[] {
  const { width: w, height: h } = layer;
  if (layer.shape === 'path') return cloneContours(layer.contours ?? []);
  if (layer.shape === 'ellipse') {
    const k = KAPPA / 2;
    return [
      {
        closed: true,
        nodes: [
          { x: 0.5, y: 0, hi: [-k, 0], ho: [k, 0] },
          { x: 1, y: 0.5, hi: [0, -k], ho: [0, k] },
          { x: 0.5, y: 1, hi: [k, 0], ho: [-k, 0] },
          { x: 0, y: 0.5, hi: [0, k], ho: [0, -k] },
        ],
      },
    ];
  }
  if (layer.shape === 'triangle') {
    return [{ closed: true, nodes: [{ x: 0.5, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }] }];
  }
  let contour: Contour = { closed: true, nodes: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }] };
  const r = Math.min(layer.radius ?? 0, w / 2, h / 2);
  if (r > 0) {
    // De trás para frente, para os índices dos cantos ainda não arredondados não mudarem.
    for (let i = 3; i >= 0; i--) contour = roundCorner(contour, i, r, w, h) ?? contour;
  }
  return [contour];
}

/**
 * Arredonda o vértice `index` com um raio em px (a caixa tem `w` x `h` px). Só funciona se os dois
 * segmentos que chegam nele são retos; devolve `null` se não der (curvo, quase reto ou sem vizinhos).
 * O raio é limitado à metade do menor segmento vizinho.
 */
export function roundCorner(contour: Contour, index: number, radiusPx: number, w: number, h: number): Contour | null {
  const n = contour.nodes.length;
  const node = contour.nodes[index];
  if (!node || radiusPx <= 0) return null;
  const hasPrev = contour.closed || index > 0;
  const hasNext = contour.closed || index < n - 1;
  if (!hasPrev || !hasNext || n < 3) return null;
  const prev = contour.nodes[(index - 1 + n) % n]!;
  const next = contour.nodes[(index + 1) % n]!;
  if (isCurved(prev, node) || isCurved(node, next)) return null;

  const px = node.x * w;
  const py = node.y * h;
  const ax = prev.x * w - px;
  const ay = prev.y * h - py;
  const bx = next.x * w - px;
  const by = next.y * h - py;
  const la = Math.hypot(ax, ay);
  const lb = Math.hypot(bx, by);
  if (la < EPS || lb < EPS) return null;
  const ux = ax / la;
  const uy = ay / la;
  const vx = bx / lb;
  const vy = by / lb;
  const cos = Math.max(-1, Math.min(1, ux * vx + uy * vy));
  const phi = Math.acos(cos); // ângulo interno do canto
  if (phi < 0.02 || phi > Math.PI - 0.02) return null;
  const tan = Math.tan(phi / 2);
  const d = Math.min(radiusPx / tan, la / 2, lb / 2);
  const r = d * tan;
  const turn = Math.PI - phi;
  const handle = (4 / 3) * Math.tan(turn / 4) * r;
  const t1: VNode = { x: (px + ux * d) / w, y: (py + uy * d) / h, ho: [(-ux * handle) / w, (-uy * handle) / h] };
  const t2: VNode = { x: (px + vx * d) / w, y: (py + vy * d) / h, hi: [(-vx * handle) / w, (-vy * handle) / h] };
  const nodes = contour.nodes.map(cloneNode);
  nodes.splice(index, 1, t1, t2);
  return { closed: contour.closed, nodes };
}

const add = (a: Pt, b: Pt): Pt => [a[0] + b[0], a[1] + b[1]];

/** Os quatro pontos de controle do segmento `i` (o reto também vira cúbica). */
function controls(c: Contour, i: number): [Pt, Pt, Pt, Pt] {
  const a = c.nodes[i]!;
  const b = c.nodes[(i + 1) % c.nodes.length]!;
  return [[a.x, a.y], add([a.x, a.y], a.ho ?? [0, 0]), add([b.x, b.y], b.hi ?? [0, 0]), [b.x, b.y]];
}

/** Ponto do segmento `i` no parâmetro `t` (0 a 1). */
export function segmentPoint(c: Contour, i: number, t = 0.5): Pt {
  const [p0, p1, p2, p3] = controls(c, i);
  const u = 1 - t;
  const f = (k: 0 | 1) => u * u * u * p0[k] + 3 * u * u * t * p1[k] + 3 * u * t * t * p2[k] + t * t * t * p3[k];
  return [f(0), f(1)];
}

/**
 * Entorta o segmento `i`: o ponto do meio dele se desloca por `delta` (normalizado), distorcendo a
 * linha. Soma-se às alças que já existem.
 */
export function bendSegment(c: Contour, i: number, delta: Pt): Contour {
  const out = cloneContour(c);
  const a = out.nodes[i]!;
  const b = out.nodes[(i + 1) % out.nodes.length]!;
  // B(0,5) = meio + 0,75 d quando as duas alças se deslocam d.
  const d: Pt = [delta[0] / 0.75, delta[1] / 0.75];
  a.ho = add(a.ho ?? [0, 0], d);
  b.hi = add(b.hi ?? [0, 0], d);
  return out;
}

/** Deixa o segmento `i` reto de novo (tira as alças dele). */
export function straightenSegment(c: Contour, i: number): Contour {
  const out = cloneContour(c);
  const a = out.nodes[i]!;
  const b = out.nodes[(i + 1) % out.nodes.length]!;
  delete a.ho;
  delete b.hi;
  return out;
}

/** Divide o segmento `i` em `t`, criando um vértice novo ali (a forma não muda). */
export function splitSegment(c: Contour, i: number, t = 0.5): Contour {
  const [p0, p1, p2, p3] = controls(c, i);
  const lerp = (a: Pt, b: Pt): Pt => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const p01 = lerp(p0, p1);
  const p12 = lerp(p1, p2);
  const p23 = lerp(p2, p3);
  const p012 = lerp(p01, p12);
  const p123 = lerp(p12, p23);
  const m = lerp(p012, p123);
  const out = cloneContour(c);
  const n = out.nodes.length;
  const a = out.nodes[i]!;
  const b = out.nodes[(i + 1) % n]!;
  const curved = isCurved(a, b);
  const sub = (p: Pt, q: Pt): Pt => [q[0] - p[0], q[1] - p[1]];
  const mid: VNode = { x: m[0], y: m[1] };
  if (curved) {
    a.ho = sub(p0, p01);
    mid.hi = sub(m, p012);
    mid.ho = sub(m, p123);
    b.hi = sub(p3, p23);
  }
  out.nodes.splice(i + 1, 0, mid);
  return out;
}

/** Remove o vértice `index` (um contorno fechado fica com no mínimo 3, um aberto com 2). */
export function removeNode(c: Contour, index: number): Contour {
  const min = c.closed ? 3 : 2;
  if (c.nodes.length <= min || !c.nodes[index]) return c;
  const out = cloneContour(c);
  out.nodes.splice(index, 1);
  return out;
}

/** Caixa que envolve todos os pontos (nós e alças), normalizada. */
export function contoursBounds(cs: readonly Contour[]): { x: number; y: number; width: number; height: number } | null {
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  for (const c of cs) {
    for (let i = 0; i < c.nodes.length; i++) {
      const n = c.nodes[i]!;
      for (const [px, py] of [[n.x, n.y], ...(n.ho ? [[n.x + n.ho[0], n.y + n.ho[1]]] : []), ...(n.hi ? [[n.x + n.hi[0], n.y + n.hi[1]]] : [])] as Pt[]) {
        x1 = Math.min(x1, px);
        y1 = Math.min(y1, py);
        x2 = Math.max(x2, px);
        y2 = Math.max(y2, py);
      }
    }
  }
  return Number.isFinite(x1) ? { x: x1, y: y1, width: x2 - x1, height: y2 - y1 } : null;
}
