import { describe, expect, it } from 'vitest';
import { createEmptyProject, defaultHeadlineFontSize, deleteSlideAndClose, normalizeSlides, setSlideDuration, type Layer, type ProjectDocument } from './index';

const layer = (id: string, slideId: string | null, startMs: number, endMs: number): Layer => ({
  id,
  name: id,
  visible: true,
  locked: false,
  x: 0,
  y: 0,
  width: 10,
  height: 10,
  rotation: 0,
  opacity: 1,
  slideId,
  timing: { startMs, endMs },
  enter: null,
  exit: null,
  keyframes: [],
  templateSlot: null,
  type: 'shape',
  shape: 'rect',
  fill: '#ff0000',
  stroke: null,
  strokeWidth: 0,
  radius: 0,
  path: null,
});

/** Três telas de 3 s, 2 s e 4 s. */
function doc(): ProjectDocument {
  const d = createEmptyProject({ kind: 'basic', formatId: 'billboard' });
  d.slides = [
    { id: 's1', name: 'Tela 1', startMs: 0, durationMs: 3000 },
    { id: 's2', name: 'Tela 2', startMs: 3000, durationMs: 2000 },
    { id: 's3', name: 'Tela 3', startMs: 5000, durationMs: 4000 },
  ];
  d.layers = [
    layer('a', 's1', 0, 3000),
    layer('b', 's1', 500, 2000),
    layer('c', 's2', 3000, 5000),
    layer('d', 's3', 5500, 9000),
    layer('free', null, 0, 9000),
  ];
  return d;
}
const slide = (d: ProjectDocument, id: string) => d.slides.find((s) => s.id === id)!;
const timing = (d: ProjectDocument, id: string) => d.layers.find((l) => l.id === id)!.timing;

describe('telas contíguas', () => {
  it('encurtar uma tela puxa as seguintes e as camadas delas', () => {
    const d = setSlideDuration(doc(), 's1', 1000);
    expect(slide(d, 's1')).toMatchObject({ startMs: 0, durationMs: 1000 });
    expect(slide(d, 's2')).toMatchObject({ startMs: 1000, durationMs: 2000 });
    expect(slide(d, 's3')).toMatchObject({ startMs: 3000, durationMs: 4000 });
    expect(timing(d, 'c')).toEqual({ startMs: 1000, endMs: 3000 });
    expect(timing(d, 'd')).toEqual({ startMs: 3500, endMs: 7000 });
  });

  it('corta no novo fim as camadas da própria tela que passariam dele', () => {
    const d = setSlideDuration(doc(), 's1', 1000);
    expect(timing(d, 'a')).toEqual({ startMs: 0, endMs: 1000 });
    expect(timing(d, 'b')).toEqual({ startMs: 500, endMs: 1000 });
  });

  it('camada que começaria depois do novo fim fica com uma janela mínima no fim da tela', () => {
    const d = setSlideDuration(doc(), 's1', 300);
    expect(timing(d, 'b')).toEqual({ startMs: 200, endMs: 300 });
  });

  it('alongar uma tela empurra as seguintes e estica quem ia até o fim', () => {
    const d = setSlideDuration(doc(), 's2', 5000);
    expect(slide(d, 's2')).toMatchObject({ startMs: 3000, durationMs: 5000 });
    expect(slide(d, 's3')).toMatchObject({ startMs: 8000 });
    expect(timing(d, 'c')).toEqual({ startMs: 3000, endMs: 8000 });
    expect(timing(d, 'd')).toEqual({ startMs: 8500, endMs: 12000 });
  });

  it('camadas de outras telas anteriores e camadas sem tela não mudam', () => {
    const d = setSlideDuration(doc(), 's2', 5000);
    expect(timing(d, 'a')).toEqual({ startMs: 0, endMs: 3000 });
    expect(timing(d, 'free')).toEqual({ startMs: 0, endMs: 9000 });
  });

  it('a duração mínima é 100 ms e o mesmo valor não muda nada', () => {
    const d = doc();
    expect(slide(setSlideDuration(d, 's2', 1), 's2').durationMs).toBe(100);
    expect(setSlideDuration(d, 's2', 2000)).toBe(d);
  });

  it('excluir uma tela fecha o buraco', () => {
    const d = deleteSlideAndClose(doc(), 's2');
    expect(d.slides.map((s) => [s.id, s.startMs])).toEqual([['s1', 0], ['s3', 3000]]);
    expect(timing(d, 'd')).toEqual({ startMs: 3500, endMs: 7000 });
    expect(d.layers.some((l) => l.id === 'c')).toBe(false);
  });
});

describe('normalizeSlides', () => {
  it('não mexe em documento que já está contíguo', () => {
    const d = doc();
    expect(normalizeSlides(d)).toBe(d);
  });

  it('fecha buracos e desfaz sobreposições de documentos antigos', () => {
    const d = doc();
    d.slides[1] = { ...d.slides[1]!, startMs: 4000 }; // buraco de 1 s antes da tela 2
    d.slides[2] = { ...d.slides[2]!, startMs: 5000 }; // sobrepõe a tela 2 (4000–6000)
    d.layers = d.layers.map((l) => (l.id === 'c' ? { ...l, timing: { startMs: 4000, endMs: 6000 } } : l));
    const n = normalizeSlides(d);
    expect(n.slides.map((s) => s.startMs)).toEqual([0, 3000, 5000]);
    expect(timing(n, 'c')).toEqual({ startMs: 3000, endMs: 5000 });
    expect(timing(n, 'd')).toEqual({ startMs: 5500, endMs: 9000 });
  });
});

describe('fonte padrão da chamada', () => {
  it('é proporcional à altura, com mínimo de 10 px', () => {
    expect(defaultHeadlineFontSize(250)).toBe(16);
    expect(defaultHeadlineFontSize(100)).toBe(10);
    expect(defaultHeadlineFontSize(600)).toBe(38);
    expect(defaultHeadlineFontSize(20)).toBe(10);
  });
});
