import type { Layer, ProjectDocument } from './project';

type Slide = ProjectDocument['slides'][number];

/** Cópia profunda; as camadas são só JSON. */
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/**
 * Operações de edição sobre várias camadas: ordem, copiar e colar.
 * Funções puras (não alteram o documento recebido), para serem testadas fora da interface.
 *
 * A ordem do array `layers` é a ordem de empilhamento: o primeiro fica atrás, o último na frente.
 */

/**
 * "Instâncias" de uma camada: as cópias dela em outras telas. Quando a camada é herdada por uma tela
 * nova, copiada para a tela seguinte ou colada em outra tela, a cópia mantém o nome, o tipo e o campo
 * do template (a cópia na mesma tela ganha o sufixo "cópia", então não conta). Camadas sem tela e a
 * própria camada ficam de fora.
 */
export function findLayerInstances(doc: ProjectDocument, layer: Layer): Layer[] {
  if (layer.slideId === null) return [];
  return doc.layers.filter(
    (l) =>
      l.id !== layer.id &&
      l.slideId !== null &&
      l.slideId !== layer.slideId &&
      l.type === layer.type &&
      l.name === layer.name &&
      l.templateSlot === layer.templateSlot,
  );
}

/**
 * As cópias, em outras telas, de todas as camadas `ids` (sem repetir e sem incluir as próprias
 * camadas escolhidas). Usado ao excluir: "só esta" ou "em todas as telas".
 */
export function findInstancesOfMany(doc: ProjectDocument, ids: readonly string[]): Layer[] {
  const chosen = new Set(ids);
  const found = new Map<string, Layer>();
  for (const id of ids) {
    const layer = doc.layers.find((l) => l.id === id);
    if (!layer) continue;
    for (const other of findLayerInstances(doc, layer)) if (!chosen.has(other.id)) found.set(other.id, other);
  }
  return [...found.values()];
}

/** Move as camadas `ids` para logo à frente (`above`) ou logo atrás (`below`) de `targetId`, mantendo a ordem entre elas. */
export function moveLayersRelative(
  doc: ProjectDocument,
  ids: readonly string[],
  targetId: string,
  where: 'above' | 'below',
): ProjectDocument {
  if (ids.includes(targetId)) return doc;
  const moving = doc.layers.filter((l) => ids.includes(l.id));
  if (moving.length === 0) return doc;
  const rest = doc.layers.filter((l) => !ids.includes(l.id));
  const target = rest.findIndex((l) => l.id === targetId);
  if (target < 0) return doc;
  const at = where === 'above' ? target + 1 : target;
  const layers = [...rest.slice(0, at), ...moving, ...rest.slice(at)];
  return layers.every((l, i) => l === doc.layers[i]) ? doc : { ...doc, layers };
}

/** Leva as camadas para a frente de tudo (`top`), para o fundo (`bottom`) ou uma posição para cima/baixo. */
export function shiftLayers(
  doc: ProjectDocument,
  ids: readonly string[],
  where: 'top' | 'bottom' | 'up' | 'down',
): ProjectDocument {
  const moving = doc.layers.filter((l) => ids.includes(l.id));
  if (moving.length === 0) return doc;
  let layers: Layer[];
  if (where === 'top' || where === 'bottom') {
    const rest = doc.layers.filter((l) => !ids.includes(l.id));
    layers = where === 'top' ? [...rest, ...moving] : [...moving, ...rest];
  } else {
    layers = [...doc.layers];
    const step = where === 'up' ? 1 : -1;
    const order = where === 'up' ? [...layers.keys()].reverse() : [...layers.keys()];
    for (const i of order) {
      const j = i + step;
      if (!ids.includes(layers[i]!.id) || j < 0 || j >= layers.length || ids.includes(layers[j]!.id)) continue;
      [layers[i], layers[j]] = [layers[j]!, layers[i]!];
    }
  }
  return layers.every((l, i) => l === doc.layers[i]) ? doc : { ...doc, layers };
}

/** A tela que está no ar no instante `timeMs` (a de início mais tardio, se houver sobreposição). */
export function slideAt(doc: ProjectDocument, timeMs: number): Slide | undefined {
  return [...doc.slides]
    .filter((s) => timeMs >= s.startMs && timeMs < s.startMs + s.durationMs)
    .sort((a, b) => b.startMs - a.startMs)[0];
}

/** Uma camada copiada, com o tempo guardado em relação à tela de origem. */
export interface ClipItem {
  layer: Layer;
  /** Início da camada em relação ao início da tela de origem (ou absoluto, se não tinha tela). */
  startRel: number;
  absStart: number;
  durationMs: number;
  /** A camada ia até o fim da tela: ao colar, acompanha o fim da tela de destino. */
  toSlideEnd: boolean;
  sourceSlideId: string | null;
}

/** Copia as camadas `ids`, na ordem de empilhamento. */
export function copyLayers(doc: ProjectDocument, ids: readonly string[]): ClipItem[] {
  return doc.layers
    .filter((l) => ids.includes(l.id))
    .map((layer) => {
      const slide = doc.slides.find((s) => s.id === layer.slideId);
      return {
        layer: clone(layer),
        startRel: layer.timing.startMs - (slide?.startMs ?? 0),
        absStart: layer.timing.startMs,
        durationMs: layer.timing.endMs - layer.timing.startMs,
        toSlideEnd: !!slide && layer.timing.endMs === slide.startMs + slide.durationMs,
        sourceSlideId: layer.slideId,
      };
    });
}

export interface PasteOptions {
  /** Tela de destino (`null`: camadas sem tela). */
  slideId: string | null;
  /** Se informado, a primeira camada colada começa nesse instante e as demais mantêm a distância entre si. */
  atTimeMs?: number;
  /** Deslocamento em px quando se cola na mesma tela de origem (para a cópia não ficar escondida). */
  offsetPx?: number;
  /** A cópia veio de outro projeto (outro formato): os ids de tela podem coincidir, mas não é a mesma tela, então nada de sufixo "cópia" nem deslocamento. */
  fromOtherProject?: boolean;
  makeId(): string;
}

export function pasteLayers(
  doc: ProjectDocument,
  clip: readonly ClipItem[],
  options: PasteOptions,
): { doc: ProjectDocument; newIds: string[] } {
  if (clip.length === 0) return { doc, newIds: [] };
  const dest = options.slideId ? (doc.slides.find((s) => s.id === options.slideId) ?? null) : null;
  const destEnd = dest ? dest.startMs + dest.durationMs : Infinity;
  const base = dest?.startMs ?? 0;
  const minStart = Math.min(...clip.map((c) => (dest ? c.startRel : c.absStart)));
  const existing = new Set(doc.layers.map((l) => l.id));

  const added = clip.map((item): Layer => {
    let start: number;
    if (options.atTimeMs !== undefined) start = options.atTimeMs + ((dest ? item.startRel : item.absStart) - minStart);
    else start = dest ? base + item.startRel : item.absStart;
    let end = item.toSlideEnd && dest && options.atTimeMs === undefined ? destEnd : start + item.durationMs;

    start = Math.max(0, Math.min(start, destEnd - 100));
    end = Math.min(end, destEnd);
    if (end <= start) end = start + 100;

    let id = options.makeId();
    while (existing.has(id)) id = options.makeId();
    existing.add(id);

    const same = !options.fromOtherProject && item.sourceSlideId === (dest?.id ?? null) && options.atTimeMs === undefined;
    const offset = same ? (options.offsetPx ?? 10) : 0;
    return {
      ...clone(item.layer),
      id,
      name: same ? `${item.layer.name} cópia` : item.layer.name,
      x: item.layer.x + offset,
      y: item.layer.y + offset,
      slideId: dest?.id ?? null,
      timing: { startMs: Math.round(start), endMs: Math.round(end) },
    } as Layer;
  });

  return { doc: { ...doc, layers: [...doc.layers, ...added] }, newIds: added.map((l) => l.id) };
}

// ---------------------------------------------------------------------------
// Guias: encaixe no centro do canvas
// ---------------------------------------------------------------------------

export interface SnapBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SnapResult extends SnapBox {
  /** Há encaixe na linha vertical do centro (eixo X)? */
  snapX: boolean;
  /** Há encaixe na linha horizontal do centro (eixo Y)? */
  snapY: boolean;
}

/**
 * Movimento: o centro da caixa (ou do grupo, se `box` for a caixa do grupo) encaixa no centro do
 * canvas quando fica a até `threshold` px dele. A caixa devolvida já está deslocada.
 */
export function snapMoveToCenter(box: SnapBox, canvas: { width: number; height: number }, threshold: number): SnapResult {
  const cx = canvas.width / 2;
  const cy = canvas.height / 2;
  let { x, y } = box;
  let snapX = false;
  let snapY = false;
  if (Math.abs(box.x + box.width / 2 - cx) <= threshold) {
    x = Math.round(cx - box.width / 2);
    snapX = true;
  }
  if (Math.abs(box.y + box.height / 2 - cy) <= threshold) {
    y = Math.round(cy - box.height / 2);
    snapY = true;
  }
  return { ...box, x, y, snapX, snapY };
}

/** Redimensionamento: a borda que está sendo arrastada encaixa na linha do centro do canvas. */
export function snapResizeToCenter(
  box: SnapBox,
  handle: string,
  canvas: { width: number; height: number },
  threshold: number,
): SnapResult {
  const cx = canvas.width / 2;
  const cy = canvas.height / 2;
  let { x, y, width, height } = box;
  let snapX = false;
  let snapY = false;
  if (handle.includes('e') && Math.abs(x + width - cx) <= threshold) {
    width = Math.round(cx - x);
    snapX = true;
  } else if (handle.includes('w') && Math.abs(x - cx) <= threshold) {
    width = Math.round(x + width - cx);
    x = Math.round(cx);
    snapX = true;
  }
  if (handle.includes('s') && Math.abs(y + height - cy) <= threshold) {
    height = Math.round(cy - y);
    snapY = true;
  } else if (handle.includes('n') && Math.abs(y - cy) <= threshold) {
    height = Math.round(y + height - cy);
    y = Math.round(cy);
    snapY = true;
  }
  return { x, y, width, height, snapX, snapY };
}

// ---------------------------------------------------------------------------
// Copiar entre formatos
// ---------------------------------------------------------------------------

export interface CanvasSize {
  width: number;
  height: number;
}

const round1 = (v: number) => Math.round(v * 10) / 10;

/**
 * Adapta uma camada de um formato para outro mantendo o desenho proporcional.
 * O centro acompanha cada eixo (x pela largura, y pela altura). Formas e imagens esticam com a caixa;
 * texto, botão e ícone escalam pelo menor dos dois fatores (a proporção deles não deforma).
 */
export function scaleLayerToFormat(layer: Layer, from: CanvasSize, to: CanvasSize): Layer {
  const sx = to.width / from.width;
  const sy = to.height / from.height;
  if (!Number.isFinite(sx) || !Number.isFinite(sy) || (sx === 1 && sy === 1)) return layer;
  const k = Math.min(sx, sy);
  const next = clone(layer) as Layer & Record<string, unknown>;

  const cx = (layer.x + layer.width / 2) * sx;
  const cy = (layer.y + layer.height / 2) * sy;
  let w = layer.width * sx;
  let h = layer.height * sy;
  switch (layer.type) {
    case 'text':
      h = layer.height * k;
      next.fontSize = Math.max(1, round1(layer.fontSize * k));
      next.letterSpacing = round1(layer.letterSpacing * k);
      break;
    case 'button':
      w = layer.width * k;
      h = layer.height * k;
      next.fontSize = Math.max(1, round1(layer.fontSize * k));
      next.radius = round1(layer.radius * k);
      if (layer.paddingX !== undefined) next.paddingX = Math.min(200, round1(layer.paddingX * k));
      break;
    case 'icon':
      w = layer.width * k;
      h = layer.height * k;
      break;
    case 'shape':
      next.strokeWidth = round1(layer.strokeWidth * k);
      next.radius = round1(layer.radius * k);
      if (layer.pattern) next.pattern = { ...layer.pattern, zoom: Math.max(0.1, round1(layer.pattern.zoom * k)), spacing: round1(layer.pattern.spacing * k) };
      break;
  }
  next.width = Math.max(1, round1(w));
  next.height = Math.max(1, round1(h));
  next.x = round1(cx - (next.width as number) / 2);
  next.y = round1(cy - (next.height as number) / 2);

  if (layer.enter?.from) {
    const f = layer.enter.from;
    next.enter = {
      ...layer.enter,
      from: {
        ...(f.x !== undefined ? { x: round1(f.x * sx) } : {}),
        ...(f.y !== undefined ? { y: round1(f.y * sy) } : {}),
        ...(f.width !== undefined ? { width: Math.max(1, round1(f.width * sx)) } : {}),
        ...(f.height !== undefined ? { height: Math.max(1, round1(f.height * sy)) } : {}),
      },
    };
  }
  if (layer.keyframes.length > 0) {
    next.keyframes = layer.keyframes.map((kf) => ({
      ...kf,
      ...(kf.x !== undefined ? { x: round1(kf.x * sx) } : {}),
      ...(kf.y !== undefined ? { y: round1(kf.y * sy) } : {}),
    }));
  }
  return next as Layer;
}

/** Mantém o tamanho da camada e só a empurra para dentro do banner de destino (se ela couber). */
export function keepLayerInside(layer: Layer, to: CanvasSize): Layer {
  const maxX = to.width - layer.width;
  const maxY = to.height - layer.height;
  const x = maxX >= 0 ? Math.min(Math.max(layer.x, 0), maxX) : layer.x;
  const y = maxY >= 0 ? Math.min(Math.max(layer.y, 0), maxY) : layer.y;
  return x === layer.x && y === layer.y ? layer : ({ ...layer, x: round1(x), y: round1(y) } as Layer);
}

/**
 * Prepara o que foi copiado para colar num banner de outro tamanho.
 * `scale`: proporcional ao formato de destino; `keep`: mesmo tamanho em pixels, só encaixado dentro do banner.
 * Se os formatos têm o mesmo tamanho, nada muda.
 */
export function adaptClipToFormat(
  clip: readonly ClipItem[],
  from: CanvasSize,
  to: CanvasSize,
  mode: 'scale' | 'keep',
): ClipItem[] {
  if (from.width === to.width && from.height === to.height) return [...clip];
  return clip.map((item) => ({
    ...item,
    layer: mode === 'scale' ? scaleLayerToFormat(item.layer, from, to) : keepLayerInside(item.layer, to),
  }));
}
