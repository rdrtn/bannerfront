import { describe, expect, it } from 'vitest';
import { applyStyle, extractStyle, type Layer } from './index';

const base = {
  id: 'x',
  name: 'Camada',
  visible: true,
  locked: false,
  x: 10,
  y: 20,
  width: 100,
  height: 50,
  rotation: 0,
  opacity: 1,
  slideId: 's1',
  timing: { startMs: 0, endMs: 3000 },
  enter: null,
  exit: null,
  keyframes: [],
  templateSlot: null,
};
const shape = (extra: Record<string, unknown> = {}): Layer =>
  ({ ...base, type: 'shape', shape: 'rect', fill: '#ff0000', stroke: null, strokeWidth: 0, radius: 0, path: null, ...extra }) as Layer;
const text = (extra: Record<string, unknown> = {}): Layer =>
  ({ ...base, type: 'text', text: 'Olá', fontId: 'f1', fontSize: 20, fontWeight: 400, color: '#111111', lineHeight: 1.2, letterSpacing: 0, align: 'left', animateBy: 'none', ...extra }) as Layer;
const button = (extra: Record<string, unknown> = {}): Layer =>
  ({ ...base, type: 'button', label: 'Clique', fontId: 'f1', fontSize: 14, fontWeight: 700, textColor: '#ffffff', fill: '#0000ff', radius: 8, ...extra }) as Layer;
const image = (extra: Record<string, unknown> = {}): Layer =>
  ({ ...base, type: 'image', assetId: 'a', fit: 'cover', focus: { x: 0.5, y: 0.5 }, ...extra }) as Layer;

const gradient = { type: 'linear', angle: 45, stops: [{ offset: 0, color: '#ff0000' }, { offset: 1, color: '#0000ff' }] };
const pattern = { icon: { lib: 'lucide', name: 'star', style: 'stroke', viewBox: [24, 24], body: '<path d="M1 1"/>' }, color: '#ffffff', zoom: 2, spacing: 10, angle: 15, opacity: 0.5 };
const fade = { preset: 'fade-in', durationMs: 500, delayMs: 100, easing: 'ease-out' };

describe('copiar estilo', () => {
  it('forma para forma: preenchimento, degradê, pattern, contorno, cantos e opacidade; não mexe em posição nem tempo', () => {
    const from = shape({ fill: '#00ff00', gradient, pattern, stroke: '#000000', strokeWidth: 3, radius: 12, opacity: 0.5, x: 300, timing: { startMs: 500, endMs: 900 } });
    const to = applyStyle(shape({ x: 1, y: 2, width: 40, timing: { startMs: 0, endMs: 3000 } }), extractStyle(from));
    expect(to).toMatchObject({ fill: '#00ff00', gradient, pattern, stroke: '#000000', strokeWidth: 3, radius: 12, opacity: 0.5 });
    expect(to).toMatchObject({ x: 1, y: 2, width: 40, timing: { startMs: 0, endMs: 3000 }, name: 'Camada', slideId: 's1' });
  });

  it('colar o estilo de uma forma lisa remove o degradê e o pattern da outra', () => {
    const target = shape({ gradient, pattern });
    const to = applyStyle(target, extractStyle(shape({ fill: '#123456' }))) as Extract<Layer, { type: 'shape' }>;
    expect(to.fill).toBe('#123456');
    expect(to.gradient).toBeNull();
    expect(to.pattern).toBeNull();
  });

  it('texto para texto: fonte, tamanho, peso, cor, entrelinha, espaçamento e alinhamento, sem mexer no texto', () => {
    const from = text({ fontId: 'f9', fontSize: 33, fontWeight: 800, color: '#ff00ff', lineHeight: 1.5, letterSpacing: 2, align: 'center', text: 'Outro' });
    const to = applyStyle(text({ text: 'Meu texto' }), extractStyle(from));
    expect(to).toMatchObject({ fontId: 'f9', fontSize: 33, fontWeight: 800, color: '#ff00ff', lineHeight: 1.5, letterSpacing: 2, align: 'center', text: 'Meu texto' });
  });

  it('entre tipos: cor do texto vira cor do texto do botão, e o preenchimento do botão vira o da forma', () => {
    const toButton = applyStyle(button(), extractStyle(text({ color: '#abcdef', fontSize: 40 }))) as Extract<Layer, { type: 'button' }>;
    expect(toButton).toMatchObject({ textColor: '#abcdef', fontSize: 40, fill: '#0000ff', label: 'Clique' }); // o preenchimento do botão não muda
    const toShape = applyStyle(shape({ gradient }), extractStyle(button({ fill: '#222222', radius: 20 }))) as Extract<Layer, { type: 'shape' }>;
    expect(toShape).toMatchObject({ fill: '#222222', radius: 20, gradient: null });
    const toText = applyStyle(text(), extractStyle(button({ textColor: '#eeeeee' })));
    expect(toText).toMatchObject({ color: '#eeeeee', fontWeight: 700 });
  });

  it('imagem recebe só opacidade, ajuste e zoom; propriedades que o tipo não tem são ignoradas', () => {
    const to = applyStyle(image(), extractStyle(shape({ fill: '#00ff00', opacity: 0.3 })));
    expect(to).toMatchObject({ opacity: 0.3, fit: 'cover', assetId: 'a' });
    expect('fill' in to).toBe(false);
    expect(applyStyle(image(), extractStyle(image({ fit: 'contain', zoom: 2 })))).toMatchObject({ fit: 'contain', zoom: 2 });
  });

  it('"estilo e animação" leva entrada e saída (e animar por letra do texto); "estilo" sozinho não', () => {
    const from = text({ enter: fade, exit: { preset: 'fade-out', durationMs: 300, delayMs: 0, easing: 'linear' }, animateBy: 'letter' });
    expect(extractStyle(from).animation).toBeUndefined();
    const plain = applyStyle(text({ enter: null }), extractStyle(from));
    expect(plain.enter).toBeNull();

    const full = applyStyle(shape(), extractStyle(from, true));
    expect(full.enter).toEqual(fade);
    expect(full.exit).toMatchObject({ preset: 'fade-out' });
    expect('animateBy' in full).toBe(false); // animar por letra só existe em texto
    expect(applyStyle(text(), extractStyle(from, true))).toMatchObject({ animateBy: 'letter' });
  });

  it('não altera as camadas originais e a animação colada é uma cópia independente', () => {
    const from = shape({ gradient, enter: fade });
    const clip = extractStyle(from, true);
    const to = applyStyle(shape(), clip);
    (to.enter as { durationMs: number }).durationMs = 9999;
    expect((from.enter as { durationMs: number }).durationMs).toBe(500);
    expect(clip.animation!.enter).toEqual(fade);
  });
});

describe('camada Ícone e copiar estilo', () => {
  const icon = (extra: Record<string, unknown> = {}): Layer =>
    ({ ...base, type: 'icon', icon: pattern.icon, color: '#123456', ...extra }) as unknown as Layer;

  it('copia cor, traço e opacidade entre ícones', () => {
    const to = applyStyle(icon({ color: '#000000' }), extractStyle(icon({ color: '#abcdef', strokeWidth: 3, opacity: 0.4 })));
    expect(to).toMatchObject({ color: '#abcdef', strokeWidth: 3, opacity: 0.4, x: 10, width: 100 });
  });

  it('a cor de uma forma vira a cor do ícone e vice-versa; forma sem cor não apaga a do ícone', () => {
    expect(applyStyle(icon(), extractStyle(shape({ fill: '#00ff00' })))).toMatchObject({ color: '#00ff00' });
    expect(applyStyle(icon(), extractStyle(shape({ fill: null })))).toMatchObject({ color: '#123456' });
    expect(applyStyle(shape(), extractStyle(icon({ color: '#ff00ff' })))).toMatchObject({ fill: '#ff00ff' });
  });
});
