import { describe, expect, it } from 'vitest';
import { adaptClipToFormat, clearAnimations, duplicateToSlides, hasAnimation, copyLayers, createEmptyProject, keepLayerInside, scaleLayerToFormat, findInstancesOfMany, findLayerInstances, moveLayersRelative, pasteLayers, shiftLayers, slideAt, snapMoveToCenter, snapResizeToCenter, type Layer, type ProjectDocument } from './index';

const layer = (id: string, slideId: string | null, startMs: number, endMs: number): Layer => ({
  id,
  name: id,
  visible: true,
  locked: false,
  x: 10,
  y: 20,
  width: 50,
  height: 30,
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

function doc(): ProjectDocument {
  const d = createEmptyProject({ kind: 'basic', formatId: 'billboard' });
  d.slides = [
    { id: 's1', name: 'Tela 1', startMs: 0, durationMs: 3000 },
    { id: 's2', name: 'Tela 2', startMs: 3000, durationMs: 2000 },
  ];
  d.layers = [layer('a', 's1', 0, 3000), layer('b', 's1', 500, 2000), layer('c', 's2', 3000, 5000), layer('d', null, 0, 5000)];
  return d;
}
const ids = (d: ProjectDocument) => d.layers.map((l) => l.id).join('');
let n = 0;
const makeId = () => `n${++n}`;

describe('ordem das camadas', () => {
  it('move uma camada para logo acima ou abaixo de outra', () => {
    expect(ids(moveLayersRelative(doc(), ['a'], 'c', 'above'))).toBe('bcad');
    expect(ids(moveLayersRelative(doc(), ['d'], 'a', 'below'))).toBe('dabc');
    expect(ids(moveLayersRelative(doc(), ['a'], 'b', 'below'))).toBe('abcd');
  });

  it('move várias de uma vez mantendo a ordem entre elas', () => {
    expect(ids(moveLayersRelative(doc(), ['d', 'a'], 'c', 'below'))).toBe('badc');
    expect(ids(moveLayersRelative(doc(), ['a', 'b'], 'd', 'above'))).toBe('cdab');
  });

  it('não muda nada quando o alvo está entre as movidas ou a ordem já é a pedida', () => {
    const d = doc();
    expect(moveLayersRelative(d, ['a', 'b'], 'a', 'above')).toBe(d);
    expect(moveLayersRelative(d, ['b'], 'a', 'above')).toBe(d);
  });

  it('shiftLayers: topo, fundo, uma posição', () => {
    expect(ids(shiftLayers(doc(), ['a'], 'top'))).toBe('bcda');
    expect(ids(shiftLayers(doc(), ['d'], 'bottom'))).toBe('dabc');
    expect(ids(shiftLayers(doc(), ['b'], 'up'))).toBe('acbd');
    expect(ids(shiftLayers(doc(), ['c'], 'down'))).toBe('acbd');
    expect(ids(shiftLayers(doc(), ['a', 'b'], 'up'))).toBe('cabd');
    const d = doc();
    expect(shiftLayers(d, ['d'], 'up')).toBe(d);
    expect(shiftLayers(d, ['a'], 'down')).toBe(d);
  });
});

describe('copiar e colar', () => {
  it('slideAt acha a tela no ar', () => {
    expect(slideAt(doc(), 100)?.id).toBe('s1');
    expect(slideAt(doc(), 3000)?.id).toBe('s2');
    expect(slideAt(doc(), 9000)).toBeUndefined();
  });

  it('cola em outra tela mantendo o tempo em relação ao início dela', () => {
    const d = doc();
    const clip = copyLayers(d, ['a', 'b']);
    const r = pasteLayers(d, clip, { slideId: 's2', makeId });
    expect(r.newIds).toHaveLength(2);
    const [a, b] = r.doc.layers.slice(-2);
    expect(a).toMatchObject({ name: 'a', slideId: 's2', x: 10, y: 20 });
    // "a" ia até o fim da tela 1 (3000): na tela 2 acompanha o fim dela (5000).
    expect(a!.timing).toEqual({ startMs: 3000, endMs: 5000 });
    // "b" começava 500 ms depois do início da tela e durava 1500 ms; o fim é limitado pela tela de destino.
    expect(b!.timing).toEqual({ startMs: 3500, endMs: 5000 });
    expect(r.doc.layers.slice(0, 4)).toEqual(d.layers);
  });

  it('cola na mesma tela com deslocamento e "cópia" no nome', () => {
    const d = doc();
    const r = pasteLayers(d, copyLayers(d, ['b']), { slideId: 's1', makeId, offsetPx: 12 });
    const copy = r.doc.layers.at(-1)!;
    expect(copy).toMatchObject({ name: 'b cópia', x: 22, y: 32, slideId: 's1', timing: { startMs: 500, endMs: 2000 } });
    expect(copy.id).not.toBe('b');
  });

  it('cola no instante do cursor mantendo a distância entre as camadas', () => {
    const d = doc();
    const r = pasteLayers(d, copyLayers(d, ['b', 'c']), { slideId: 's2', atTimeMs: 3500, makeId });
    const [b, c] = r.doc.layers.slice(-2);
    // b e c estão em telas diferentes: a distância é medida a partir do início de cada tela de origem (500 e 0).
    expect(b!.timing.startMs).toBe(4000);
    expect(c!.timing.startMs).toBe(3500);
    expect(b!.timing.endMs).toBeLessThanOrEqual(5000);
    expect(b!.slideId).toBe('s2');
  });

  it('colar sem tela usa o tempo absoluto e não deixa ids repetidos', () => {
    const d = doc();
    const clip = copyLayers(d, ['c']);
    let calls = 0;
    const r = pasteLayers(d, clip, { slideId: null, makeId: () => (calls++ === 0 ? 'a' : 'zz') });
    expect(r.doc.layers.at(-1)).toMatchObject({ id: 'zz', slideId: null, timing: { startMs: 3000, endMs: 5000 } });
  });

  it('não altera o documento original nem a área de transferência', () => {
    const d = doc();
    const before = JSON.parse(JSON.stringify(d)) as ProjectDocument;
    const clip = copyLayers(d, ['a']);
    pasteLayers(d, clip, { slideId: 's1', makeId });
    expect(d).toEqual(before);
    expect(clip[0]!.layer.x).toBe(10);
  });
});

describe('guias de centro', () => {
  const canvas = { width: 970, height: 250 };
  it('movimento: encaixa o centro no centro do canvas dentro do limite, nos dois eixos separadamente', () => {
    const r = snapMoveToCenter({ x: 380, y: 10, width: 200, height: 50 }, canvas, 6); // centro X = 480 (a 5px de 485)
    expect(r).toMatchObject({ x: 385, y: 10, snapX: true, snapY: false });
    const far = snapMoveToCenter({ x: 300, y: 100, width: 200, height: 50 }, canvas, 6); // centro Y = 125
    expect(far).toMatchObject({ x: 300, y: 100, snapX: false, snapY: true });
  });
  it('movimento: fora do limite não mexe', () => {
    expect(snapMoveToCenter({ x: 100, y: 10, width: 50, height: 50 }, canvas, 6)).toMatchObject({ x: 100, y: 10, snapX: false, snapY: false });
  });
  it('redimensionamento: a borda arrastada encaixa na linha do centro', () => {
    expect(snapResizeToCenter({ x: 100, y: 0, width: 383, height: 50 }, 'e', canvas, 6)).toMatchObject({ width: 385, snapX: true });
    expect(snapResizeToCenter({ x: 488, y: 0, width: 100, height: 50 }, 'w', canvas, 6)).toMatchObject({ x: 485, width: 103, snapX: true });
    expect(snapResizeToCenter({ x: 0, y: 0, width: 50, height: 128 }, 's', canvas, 6)).toMatchObject({ height: 125, snapY: true });
    expect(snapResizeToCenter({ x: 0, y: 120, width: 50, height: 60 }, 'n', canvas, 6)).toMatchObject({ y: 125, height: 55, snapY: true });
  });
});

describe('instâncias de uma camada em outras telas', () => {
  const named = (id: string, name: string, slideId: string | null, extra: Partial<Layer> = {}): Layer => ({ ...layer(id, slideId, 0, 1000), name, ...extra }) as Layer;
  const three = (): ProjectDocument => {
    const d = doc();
    d.slides.push({ id: 's3', name: 'Tela 3', startMs: 5000, durationMs: 1000 });
    d.layers = [
      named('l1', 'Logo', 's1'),
      named('l2', 'Logo', 's2'),
      named('l3', 'Logo', 's3'),
      named('t1', 'Título', 's1'),
      named('t2', 'Título', 's2'),
      named('x', 'Logo', null),
    ];
    return d;
  };

  it('acha as cópias com o mesmo nome e tipo nas outras telas', () => {
    const d = three();
    expect(findLayerInstances(d, d.layers[0]!).map((l) => l.id)).toEqual(['l2', 'l3']);
    expect(findLayerInstances(d, d.layers[3]!).map((l) => l.id)).toEqual(['t2']);
  });

  it('não conta a própria camada, a cópia na mesma tela, camadas de outro tipo nem camadas sem tela', () => {
    const d = three();
    d.layers.push(named('l1b', 'Logo', 's1')); // mesma tela
    d.layers.push(named('img', 'Logo', 's2', { type: 'image', assetId: 'a', fit: 'cover', focus: { x: 0.5, y: 0.5 } } as unknown as Partial<Layer>));
    expect(findLayerInstances(d, d.layers[0]!).map((l) => l.id)).toEqual(['l2', 'l3']);
    expect(findLayerInstances(d, d.layers.find((l) => l.id === 'x')!)).toEqual([]); // sem tela: não tem "outras telas"
  });

  it('o campo do template separa camadas de mesmo nome', () => {
    const d = three();
    d.layers[1] = named('l2', 'Logo', 's2', { templateSlot: 'logo' });
    expect(findLayerInstances(d, d.layers[0]!).map((l) => l.id)).toEqual(['l3']);
  });

  it('várias camadas: junta as cópias sem repetir e sem incluir as escolhidas', () => {
    const d = three();
    expect(findInstancesOfMany(d, ['l1', 't1']).map((l) => l.id).sort()).toEqual(['l2', 'l3', 't2']);
    // escolher a camada e a cópia dela: a cópia já está escolhida, só sobra l3
    expect(findInstancesOfMany(d, ['l1', 'l2']).map((l) => l.id)).toEqual(['l3']);
    expect(findInstancesOfMany(d, ['nao-existe'])).toEqual([]);
  });
});

describe('copiar entre formatos', () => {
  const big = { width: 970, height: 250 };
  const small = { width: 320, height: 100 };
  const base = (): Layer => ({ ...layer('t', 's1', 0, 1000), x: 100, y: 50, width: 200, height: 100 });

  it('escala forma e posição pelo fator de cada eixo', () => {
    const out = scaleLayerToFormat(base(), big, small);
    const sx = 320 / 970;
    const sy = 100 / 250;
    expect(out.width).toBeCloseTo(200 * sx, 0);
    expect(out.height).toBeCloseTo(100 * sy, 0);
    expect(out.x + out.width / 2).toBeCloseTo((100 + 100) * sx, 0);
    expect(out.y + out.height / 2).toBeCloseTo((50 + 50) * sy, 0);
  });

  it('texto escala a fonte pelo menor fator e mantém a proporção', () => {
    const text = { ...base(), type: 'text', text: 'oi', fontId: 'f', fontSize: 40, fontWeight: 400, color: '#000', lineHeight: 1.2, letterSpacing: 2, align: 'left', animateBy: 'none' } as unknown as Layer;
    const out = scaleLayerToFormat(text, big, small) as Layer & { fontSize: number };
    expect(out.fontSize).toBeCloseTo(40 * (320 / 970), 0);
  });

  it('escala a posição inicial da entrada', () => {
    const l = { ...base(), enter: { preset: 'fade-in', durationMs: 500, delayMs: 0, easing: 'ease', from: { x: -100, y: 10 } } } as unknown as Layer;
    const out = scaleLayerToFormat(l, big, small);
    expect(out.enter?.from?.x).toBeCloseTo(-100 * (320 / 970), 0);
    expect(out.enter?.from?.y).toBeCloseTo(4, 0);
  });

  it('mesmo tamanho não muda nada', () => {
    const l = base();
    expect(scaleLayerToFormat(l, big, big)).toBe(l);
    const clip = copyLayers(doc(), ['a']);
    expect(adaptClipToFormat(clip, big, big, 'scale')[0]!.layer).toEqual(clip[0]!.layer);
  });

  it('keep mantém o tamanho e empurra para dentro do banner', () => {
    const l = { ...base(), x: 800, y: 200 };
    const out = keepLayerInside(l, small);
    expect(out.width).toBe(200);
    expect(out.x).toBe(120);
    expect(out.y).toBe(0);
  });
});

describe('colar vindo de outro projeto', () => {
  it('não põe sufixo "cópia" nem desloca, mesmo com o mesmo id de tela', () => {
    const d = doc();
    const clip = copyLayers(d, ['a']);
    const same = pasteLayers(d, clip, { slideId: 's1', offsetPx: 10, makeId: () => 'n1' });
    expect(same.doc.layers.at(-1)).toMatchObject({ name: 'a cópia', x: 20 });
    const other = pasteLayers(d, clip, { slideId: 's1', offsetPx: 10, fromOtherProject: true, makeId: () => 'n2' });
    expect(other.doc.layers.at(-1)).toMatchObject({ name: 'a', x: 10 });
  });
});

describe('animações e duplicação entre telas', () => {
  const anim = (l: Layer): Layer => ({ ...l, enter: { preset: 'fade-in', durationMs: 500, delayMs: 0, easing: 'ease' }, exit: { preset: 'fade-out', durationMs: 300, delayMs: 0, easing: 'ease' }, keyframes: [{ timeMs: 100, x: 5, easing: 'ease' }] } as unknown as Layer);
  let k = 0;
  const mk = () => `n${++k}`;

  it('limpar animações zera entrada, saída e keyframes', () => {
    const d = doc();
    d.layers = d.layers.map((l) => (l.id === 'a' ? anim(l) : l));
    expect(hasAnimation(d.layers[0]!)).toBe(true);
    const out = clearAnimations(d, ['a', 'b']);
    expect(hasAnimation(out.layers.find((l) => l.id === 'a')!)).toBe(false);
    expect(out.layers.find((l) => l.id === 'a')).toMatchObject({ enter: null, exit: null, keyframes: [] });
  });

  it('duplicar para a próxima tela: sem animação, mesmo tempo relativo e fica como a 2ª linha da tela', () => {
    const d = doc();
    d.layers = d.layers.map((l) => (l.id === 'b' ? anim(l) : l)); // b é o 2º elemento da tela 1
    const r = duplicateToSlides(d, ['b'], 'next', mk);
    expect(r.newIds).toHaveLength(1);
    const copy = r.doc.layers.find((l) => l.id === r.newIds[0])!;
    expect(copy).toMatchObject({ slideId: 's2', name: 'b', enter: null, exit: null, keyframes: [] });
    expect(copy.timing).toEqual({ startMs: 3500, endMs: 5000 });
    // tela 2 só tinha "c": a cópia ocupa a linha 2 (acima de c)
    expect(r.doc.layers.filter((l) => l.slideId === 's2').map((l) => l.id)).toEqual(['c', copy.id]);
    // o original continua com as animações
    expect(hasAnimation(r.doc.layers.find((l) => l.id === 'b')!)).toBe(true);
  });

  it('duplicar para a tela seguinte da última tela não faz nada', () => {
    const d = doc();
    const r = duplicateToSlides(d, ['c'], 'next', mk);
    expect(r.newIds).toEqual([]);
    expect(r.doc.layers).toHaveLength(4);
  });

  it('duplicar para todas as telas preserva a linha: o que estava nela e os seguintes sobem', () => {
    const d = doc();
    // tela 3 com 3 elementos (x, y, z de baixo para cima); original "a" é a linha 1 da tela 1
    d.slides.push({ id: 's3', name: 'Tela 3', startMs: 5000, durationMs: 1000 });
    d.layers.push(layer('x', 's3', 5000, 6000), layer('y', 's3', 5000, 6000), layer('z', 's3', 5000, 6000));
    const r = duplicateToSlides(d, ['a'], 'all', mk);
    expect(r.newIds).toHaveLength(2);
    const s2 = r.doc.layers.filter((l) => l.slideId === 's2').map((l) => l.id);
    const s3 = r.doc.layers.filter((l) => l.slideId === 's3').map((l) => l.id);
    expect(s2).toEqual([r.newIds[0], 'c']); // linha 1 da tela 2: "c" foi empurrado para cima
    expect(s3).toEqual([r.newIds[1], 'x', 'y', 'z']);
  });

  it('várias camadas selecionadas mantêm a ordem relativa nas outras telas', () => {
    const d = doc();
    const r = duplicateToSlides(d, ['a', 'b'], 'next', mk);
    expect(r.doc.layers.filter((l) => l.slideId === 's2').map((l) => l.name)).toEqual(['a', 'b', 'c']);
  });
});
