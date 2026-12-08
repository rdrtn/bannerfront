import { describe, expect, it } from 'vitest';
import {
  bendSegment,
  contoursToD,
  removeNode,
  roundCorner,
  segmentPoint,
  shapeToContours,
  splitSegment,
  straightenSegment,
  type Contour,
} from './index';

const square: Contour = { closed: true, nodes: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }] };

describe('vetores com nós', () => {
  it('contornos retos viram L e fecham com Z, em px da caixa', () => {
    expect(contoursToD([square], 200, 100)).toBe('M0 0L200 0L200 100L0 100L0 0Z');
  });

  it('triângulo, retângulo com cantos e elipse viram contornos fechados', () => {
    const tri = shapeToContours({ shape: 'triangle', radius: 0, width: 100, height: 80 });
    expect(tri[0]!.nodes.map((n) => [n.x, n.y])).toEqual([[0.5, 0], [1, 1], [0, 1]]);
    const rect = shapeToContours({ shape: 'rect', radius: 10, width: 100, height: 50 });
    expect(rect[0]!.nodes).toHaveLength(8); // 4 cantos arredondados = 8 nós
    const ell = shapeToContours({ shape: 'ellipse', radius: 0, width: 100, height: 50 });
    expect(ell[0]!.nodes).toHaveLength(4);
    expect(ell[0]!.nodes.every((n) => n.hi && n.ho)).toBe(true);
  });

  it('arredondar um canto de 90° com raio r usa tangentes de r e alça de 0,5523 r', () => {
    const rounded = roundCorner(square, 0, 10, 100, 100)!;
    expect(rounded.nodes).toHaveLength(5);
    // Canto (0,0): vizinhos são o último nó (0,1) e o próximo (1,0); os novos nós ficam a 10 px do canto.
    const [a, b] = rounded.nodes;
    expect(a!.x * 100).toBeCloseTo(0);
    expect(a!.y * 100).toBeCloseTo(10);
    expect(b!.x * 100).toBeCloseTo(10);
    expect(b!.y * 100).toBeCloseTo(0);
    expect(Math.abs(a!.ho![1] * 100 + 5.523)).toBeLessThan(0.01);
    expect(Math.abs(b!.hi![0] * 100 + 5.523)).toBeLessThan(0.01);
    expect(rounded.nodes[2]).toEqual({ x: 1, y: 0 });
  });

  it('o raio é limitado à metade do menor segmento vizinho e canto curvo não é arredondado de novo', () => {
    const big = roundCorner(square, 0, 1000, 100, 100)!;
    expect(big.nodes[0]!.y * 100).toBeCloseTo(50);
    expect(roundCorner(big, 0, 10, 100, 100)).toBeNull();
    expect(roundCorner(square, 0, 0, 100, 100)).toBeNull();
  });

  it('entortar o segmento move o ponto do meio exatamente pelo delta', () => {
    const before = segmentPoint(square, 0, 0.5); // meio da aresta de cima
    const bent = bendSegment(square, 0, [0, 0.2]);
    const after = segmentPoint(bent, 0, 0.5);
    expect(after[0]).toBeCloseTo(before[0]);
    expect(after[1]).toBeCloseTo(before[1] + 0.2);
    // as outras arestas não mudam
    expect(bent.nodes[2]!.hi).toBeUndefined();
    expect(contoursToD([bent], 100, 100)).toContain('C');
    // entortar de novo soma, e endireitar volta ao reto
    expect(segmentPoint(bendSegment(bent, 0, [0, 0.1]), 0, 0.5)[1]).toBeCloseTo(0.3);
    expect(straightenSegment(bent, 0)).toEqual(square);
  });

  it('dividir um segmento cria um vértice sem mudar a forma', () => {
    const bent = bendSegment(square, 0, [0, 0.2]);
    const split = splitSegment(bent, 0, 0.5);
    expect(split.nodes).toHaveLength(5);
    const m = segmentPoint(bent, 0, 0.5);
    expect([split.nodes[1]!.x, split.nodes[1]!.y]).toEqual([m[0], m[1]]);
    // os pontos das duas metades batem com a curva original (t = 0,25 e 0,75)
    const q1 = segmentPoint(bent, 0, 0.25);
    const q1split = segmentPoint(split, 0, 0.5);
    expect(q1split[0]).toBeCloseTo(q1[0]);
    expect(q1split[1]).toBeCloseTo(q1[1]);
    const q3 = segmentPoint(bent, 0, 0.75);
    const q3split = segmentPoint(split, 1, 0.5);
    expect(q3split[0]).toBeCloseTo(q3[0]);
    expect(q3split[1]).toBeCloseTo(q3[1]);
    // segmento reto dividido continua reto
    expect(splitSegment(square, 0, 0.5).nodes[1]).toEqual({ x: 0.5, y: 0 });
  });

  it('remover vértice respeita o mínimo de 3 (fechado) e mantém o resto', () => {
    expect(removeNode(square, 1).nodes).toHaveLength(3);
    const tri = removeNode(square, 1);
    expect(removeNode(tri, 0)).toBe(tri);
  });
});
