import type { Layer, ProjectDocument } from './project';

type Slide = ProjectDocument['slides'][number];

/** Menor duração aceita para uma tela, em ms. */
export const MIN_SLIDE_MS = 100;

const shiftTiming = (layer: Layer, delta: number): Layer =>
  delta === 0 ? layer : { ...layer, timing: { startMs: layer.timing.startMs + delta, endMs: layer.timing.endMs + delta } };

/**
 * Deixa as telas coladas, sem buracos nem sobreposição: a primeira começa em 0 e cada uma
 * começa onde a anterior termina. A ordem é a do início atual (empate: ordem da lista).
 * As camadas de uma tela que mudou de lugar acompanham a tela.
 *
 * Devolve o mesmo documento (mesma referência) quando nada precisa mudar.
 */
export function normalizeSlides(doc: ProjectDocument): ProjectDocument {
  const ordered = doc.slides
    .map((slide, index) => ({ slide, index }))
    .sort((a, b) => a.slide.startMs - b.slide.startMs || a.index - b.index)
    .map((x) => x.slide);

  const shifts = new Map<string, number>();
  let cursor = 0;
  const slides = ordered.map((slide): Slide => {
    const delta = cursor - slide.startMs;
    if (delta !== 0) shifts.set(slide.id, delta);
    cursor += slide.durationMs;
    return delta === 0 ? slide : { ...slide, startMs: slide.startMs + delta };
  });

  const sameOrder = slides.every((s, i) => s === doc.slides[i]);
  if (shifts.size === 0 && sameOrder) return doc;

  const layers = shifts.size === 0 ? doc.layers : doc.layers.map((l) => (l.slideId && shifts.has(l.slideId) ? shiftTiming(l, shifts.get(l.slideId)!) : l));
  return { ...doc, slides, layers };
}

/**
 * Muda a duração de uma tela. As telas seguintes se deslocam junto (com as camadas delas), sem deixar buraco.
 * Na própria tela: camadas que iam até o fim acompanham o novo fim; as que passariam do fim são cortadas nele.
 */
export function setSlideDuration(doc: ProjectDocument, slideId: string, durationMs: number): ProjectDocument {
  const base = normalizeSlides(doc);
  const slide = base.slides.find((s) => s.id === slideId);
  if (!slide) return base;
  const next = Math.max(MIN_SLIDE_MS, Math.round(durationMs));
  if (next === slide.durationMs) return base;

  const oldEnd = slide.startMs + slide.durationMs;
  const newEnd = slide.startMs + next;
  const layers = base.layers.map((layer) => {
    if (layer.slideId !== slideId) return layer;
    let { startMs, endMs } = layer.timing;
    if (endMs === oldEnd || endMs > newEnd) endMs = newEnd;
    if (startMs >= endMs) startMs = Math.max(slide.startMs, endMs - MIN_SLIDE_MS);
    return { ...layer, timing: { startMs, endMs } };
  });

  return normalizeSlides({ ...base, slides: base.slides.map((s) => (s.id === slideId ? { ...s, durationMs: next } : s)), layers });
}

/** Exclui a tela e as camadas dela; as telas seguintes voltam para ocupar o lugar. */
export function deleteSlideAndClose(doc: ProjectDocument, slideId: string): ProjectDocument {
  return normalizeSlides({
    ...doc,
    slides: doc.slides.filter((s) => s.id !== slideId),
    layers: doc.layers.filter((l) => l.slideId !== slideId),
  });
}

/** Tamanho padrão da fonte de uma chamada: 6,4% da altura do formato, no mínimo 10 px (16 px em 250 de altura). */
export function defaultHeadlineFontSize(canvasHeight: number): number {
  return Math.max(10, Math.round(canvasHeight * 0.064));
}
