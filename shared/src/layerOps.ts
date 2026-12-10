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

    const same = item.sourceSlideId === (dest?.id ?? null) && (options.atTimeMs === undefined);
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
