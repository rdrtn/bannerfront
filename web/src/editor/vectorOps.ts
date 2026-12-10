import { contoursBounds, shapeToContours, type Contour, type Layer, type VNode } from '@bannerfront/shared';
import { uid } from './ops';

type ShapeLayer = Extract<Layer, { type: 'shape' }>;
type Paper = typeof import('paper/dist/paper-core');
let paperPromise: Promise<{ paper: Paper; scope: paper.PaperScope }> | null = null;

/** paper.js só é baixado quando alguém usa "Unir formas" ou "Subtrair". */
async function loadPaper() {
  paperPromise ??= import('paper/dist/paper-core').then((m) => {
    const p = (m as unknown as { default: Paper }).default ?? (m as unknown as Paper);
    const scope = new p.PaperScope();
    scope.setup(new p.Size(10, 10));
    return { paper: p, scope };
  });
  return paperPromise;
}

/** Converte a forma em vetor editável (nós), mantendo posição e tamanho. */
export function toPathLayer(layer: ShapeLayer): ShapeLayer {
  if (layer.shape === 'path' && layer.contours?.length) return layer;
  return { ...layer, shape: 'path', path: null, contours: shapeToContours(layer) };
}

/**
 * Ajusta a caixa da camada ao vetor (nós e curvas): o vetor não muda de lugar, só a caixa e as
 * coordenadas normalizadas. Camadas giradas ficam como estão.
 */
export function fitBoxToContours(layer: ShapeLayer): ShapeLayer {
  const b = layer.contours && contoursBounds(layer.contours);
  if (!b || layer.rotation) return layer;
  const nx = (px: number) => (px - b.x) / b.width;
  const ny = (py: number) => (py - b.y) / b.height;
  const w = Math.max(1, b.width * layer.width);
  const h = Math.max(1, b.height * layer.height);
  if (b.width < 1e-6 || b.height < 1e-6) return layer;
  const contours: Contour[] = layer.contours!.map((c) => ({
    closed: c.closed,
    nodes: c.nodes.map((n): VNode => ({
      x: nx(n.x),
      y: ny(n.y),
      ...(n.hi ? { hi: [n.hi[0] / b.width, n.hi[1] / b.height] as [number, number] } : {}),
      ...(n.ho ? { ho: [n.ho[0] / b.width, n.ho[1] / b.height] as [number, number] } : {}),
    })),
  }));
  return { ...layer, x: layer.x + b.x * layer.width, y: layer.y + b.y * layer.height, width: w, height: h, contours };
}

export type ShapeOp = 'unite' | 'subtract' | 'intersect';

/**
 * Combina formas num contorno só (pontos simplificados pela própria operação). `unite`: junta tudo. `intersect`: só a parte em que todas as formas se sobrepõem. `subtract`: a última forma da lista (a que
 * está mais acima) corta as anteriores; a forma que corta some e o resultado fica com o estilo da
 * primeira. Devolve `null` se não sobrar nada (a forma de cima cobria tudo) ou se a operação falhar.
 */
export async function combineLayers(layers: ShapeLayer[], op: ShapeOp): Promise<ShapeLayer | null> {
  if (layers.length < 2) return null;
  const { paper, scope } = await loadPaper();
  scope.activate();
  scope.project.clear();
  const items = layers.map((l) => {
    const paths = toPathLayer(l).contours!.map((c) => {
      const path = new paper.Path({ closed: c.closed });
      for (const n of c.nodes) {
        path.add(
          new paper.Segment(
            new paper.Point(l.x + n.x * l.width, l.y + n.y * l.height),
            n.hi ? new paper.Point(n.hi[0] * l.width, n.hi[1] * l.height) : undefined,
            n.ho ? new paper.Point(n.ho[0] * l.width, n.ho[1] * l.height) : undefined,
          ),
        );
      }
      return path;
    });
    const item: paper.PathItem = paths.length === 1 ? paths[0]! : new paper.CompoundPath({ children: paths });
    if (l.rotation) item.rotate(l.rotation, new paper.Point(l.x + l.width / 2, l.y + l.height / 2));
    return item;
  });
  let result: paper.PathItem = items[0]!;
  if (op === 'unite') {
    for (const next of items.slice(1)) result = result.unite(next);
  } else if (op === 'intersect') {
    for (const next of items.slice(1)) result = result.intersect(next);
  } else {
    // Tudo o que está abaixo vira uma coisa só e a forma de cima é subtraída dela.
    for (const next of items.slice(1, -1)) result = result.unite(next);
    result = result.subtract(items[items.length - 1]!);
  }
  if ('reduce' in result) (result as paper.CompoundPath).reduce({});
  const b = result.bounds;
  if (!b || b.width < 1e-6 || b.height < 1e-6) {
    scope.project.clear();
    return null;
  }
  const children: paper.Path[] = result instanceof paper.CompoundPath ? (result.children as paper.Path[]) : [result as paper.Path];
  const contours: Contour[] = children
    .filter((p) => p.segments.length >= 2)
    .map((p) => ({
      closed: p.closed,
      nodes: p.segments.map((s): VNode => {
        const hi = s.handleIn;
        const ho = s.handleOut;
        return {
          x: (s.point.x - b.x) / b.width,
          y: (s.point.y - b.y) / b.height,
          ...(hi && (hi.x || hi.y) ? { hi: [hi.x / b.width, hi.y / b.height] as [number, number] } : {}),
          ...(ho && (ho.x || ho.y) ? { ho: [ho.x / b.width, ho.y / b.height] as [number, number] } : {}),
        };
      }),
    }));
  if (contours.length === 0) return null;
  const first = layers[0]!;
  scope.project.clear();
  return {
    ...first,
    id: uid('l'),
    name: op === 'unite' ? 'União' : op === 'intersect' ? 'Interseção' : 'Recorte',
    x: Math.round(b.x * 100) / 100,
    y: Math.round(b.y * 100) / 100,
    width: Math.round(b.width * 100) / 100,
    height: Math.round(b.height * 100) / 100,
    rotation: 0,
    shape: 'path',
    path: null,
    contours,
    radius: 0,
    templateSlot: null,
  };
}
