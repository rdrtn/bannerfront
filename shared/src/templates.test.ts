import { describe, expect, it } from 'vitest';
import {
  applyCampaignFields,
  avulsoStatus,
  buildBannerHtml,
  createEmptyProject,
  CTA_MAX,
  CTA_SAMPLE,
  defaultSlotBox,
  resolveAnchor,
  fitButton,
  HEADLINE_MAX,
  HEADLINE_SAMPLE,
  focusToShift,
  heroOverflow,
  heroQuality,
  shiftToFocus,
  heroScale,
  lastScreenTime,
  textFitters,
  packStatus,
  panHeroFocus,
  templateStatus,
  type Layer,
  type TemplateStatus,
  type OutlineFont,
  type ProjectDocument,
} from './index';

/** Fonte de mentira: todas as letras têm 0,6 em de largura. */
const font: OutlineFont = {
  unitsPerEm: 1000,
  ascender: 800,
  descender: -200,
  charToGlyph: () => ({ index: 1, advanceWidth: 600, getPath: () => ({ commands: [] }) }),
  getKerningValue: () => 0,
};
const fonts = { f: font };

const base = (id: string, slot: Layer['templateSlot'], box = { x: 0, y: 0, width: 100, height: 40 }) => ({
  id,
  name: id,
  visible: true,
  locked: false,
  ...box,
  rotation: 0,
  opacity: 1,
  slideId: 's1',
  timing: { startMs: 0, endMs: 3000 },
  enter: null,
  exit: null,
  keyframes: [],
  templateSlot: slot,
});

const headline = (box: { x: number; y: number; width: number; height: number }, size = 16): Layer => ({
  ...base('h', 'headline', box),
  type: 'text',
  text: HEADLINE_SAMPLE,
  fontId: 'f',
  fontSize: size,
  fontWeight: 700,
  color: '#000000',
  lineHeight: 1.2,
  letterSpacing: 0,
  align: 'left',
  animateBy: 'none',
});
const cta = (box: { x: number; y: number; width: number; height: number }, extra: Partial<Extract<Layer, { type: 'button' }>> = {}): Layer => ({
  ...base('c', 'cta-text', box),
  type: 'button',
  label: CTA_SAMPLE,
  fontId: 'f',
  fontSize: 14,
  fontWeight: 700,
  textColor: '#ffffff',
  fill: '#cc0000',
  radius: 6,
  ...extra,
});
const image = (id: string, slot: Layer['templateSlot'], extra: Partial<Extract<Layer, { type: 'image' }>> = {}): Layer => ({
  ...base(id, slot, { x: 526, y: 0, width: 444, height: 250 }),
  type: 'image',
  assetId: 'aph',
  fit: 'cover',
  focus: { x: 0.5, y: 0.5 },
  ...extra,
});

const asset = (fileName: string) => ({ kind: 'image' as const, fileName, mimeType: 'image/png' as const, width: 1920, height: 1080, bytes: 10 });

function doc(layers: Layer[]): ProjectDocument {
  const d = createEmptyProject({ kind: 'basic', formatId: 'billboard' });
  d.slides = [{ id: 's1', name: 'Tela 1', startMs: 0, durationMs: 3000 }];
  d.layers = layers;
  d.assets = { aph: asset('ph.png') };
  return d;
}

const complete = () => doc([headline({ x: 20, y: 20, width: 485, height: 60 }), cta({ x: 20, y: 150, width: 200, height: 40 }), image('logo', 'logo'), image('hero', 'hero-image')]);

describe('amostras de texto', () => {
  it('a chamada de exemplo tem 80 caracteres e a do botão, 20', () => {
    expect(Array.from(HEADLINE_SAMPLE)).toHaveLength(HEADLINE_MAX);
    expect(Array.from(CTA_SAMPLE)).toHaveLength(CTA_MAX);
  });
});

describe('templateStatus', () => {
  it('template com chamada, botão e logotipo (e a chamada cabendo) está completo', () => {
    const s = templateStatus(complete(), fonts);
    expect(s.complete).toBe(true);
    expect(s.slots.sort()).toEqual(['cta-text', 'headline', 'hero-image', 'logo']);
  });

  it('aponta os campos obrigatórios que faltam', () => {
    const d = doc([headline({ x: 20, y: 20, width: 485, height: 60 })]);
    const s = templateStatus(d, fonts);
    expect(s.complete).toBe(false);
    expect(s.issues.join(' ')).toContain('Texto do botão');
    expect(s.issues.join(' ')).toContain('Logotipo');
  });

  it('camadas ocultas não contam', () => {
    const d = complete();
    d.layers = d.layers.map((l) => (l.templateSlot === 'logo' ? { ...l, visible: false } : l));
    expect(templateStatus(d, fonts).complete).toBe(false);
  });

  it('chamada de 80 caracteres que não cabe na caixa deixa o template incompleto', () => {
    // 80 letras de 9,6 px = 768 px; em 150 px de largura dá 6 linhas de 19,2 px (115 px), e a caixa só tem 40.
    const d = doc([headline({ x: 20, y: 20, width: 150, height: 40 }), cta({ x: 20, y: 150, width: 200, height: 40 }), image('logo', 'logo')]);
    const s = templateStatus(d, fonts);
    expect(s.complete).toBe(false);
    expect(s.issues[0]).toContain('80 caracteres');
  });

  it('o aviso da chamada que não cabe traz os caminhos para resolver, com números que de fato resolvem', () => {
    const base = { x: 20, y: 20, width: 150, height: 40 };
    const s = templateStatus(doc([headline(base), cta({ x: 20, y: 150, width: 200, height: 40 }), image('logo', 'logo')]), fonts);
    const msg = s.issues[0]!;
    const lines = msg.split('\n');
    expect(lines[0]).toContain('não cabe');
    expect(lines.filter((l) => l.startsWith('• ')).length).toBe(3);
    const num = (re: RegExp) => Number(msg.match(re)?.[1]);
    const height = num(/altura da caixa para pelo menos (\d+) px/);
    const width = num(/largura da caixa para pelo menos (\d+) px/);
    const size = num(/fonte para (\d+) px ou menos/);
    const fits = (patch: Record<string, number>, fontSize = 16) =>
      templateStatus(doc([headline({ ...base, ...patch }, fontSize), cta({ x: 20, y: 150, width: 200, height: 40 }), image('logo', 'logo')]), fonts).complete;
    expect(height).toBeGreaterThan(40);
    expect(fits({ height })).toBe(true);
    expect(fits({ height: height - 3 })).toBe(false);
    expect(fits({ width, height: 40 })).toBe(true);
    expect(fits({}, size)).toBe(true);
    expect(fits({}, size + 1)).toBe(false);
  });

  it('botão que passaria da borda com 20 caracteres deixa o template incompleto', () => {
    // 20 letras de 8,4 px = 168 px + 32 de espaço = 200 px, centrado em x=40: sai pela esquerda.
    const d = doc([headline({ x: 20, y: 20, width: 485, height: 60 }), cta({ x: 0, y: 150, width: 80, height: 40 }), image('logo', 'logo')]);
    const s = templateStatus(d, fonts);
    expect(s.complete).toBe(false);
    expect(s.issues.join(' ')).toContain('passa da borda');
  });

  it('sem a fonte não dá para conferir e o template fica incompleto', () => {
    expect(templateStatus(complete(), {}).complete).toBe(false);
  });
});

describe('packStatus e avulsoStatus', () => {
  const ok: TemplateStatus = { complete: true, slots: ['headline', 'cta-text', 'logo'], issues: [] };
  const withHero: TemplateStatus = { ...ok, slots: [...ok.slots, 'hero-image'] };
  const bad: TemplateStatus = { complete: false, slots: [], issues: ['x'] };

  it('pacote completo precisa dos 3 formatos completos e da imagem principal em algum', () => {
    const s = packStatus([
      { formatId: 'billboard', status: withHero },
      { formatId: 'retangulo-medio', status: ok },
      { formatId: 'mobile', status: ok },
    ]);
    expect(s).toMatchObject({ complete: true, label: 'Completo' });
  });

  it('diz o que falta: formato incompleto ou sem registro, e a imagem principal', () => {
    expect(
      packStatus([
        { formatId: 'billboard', status: withHero },
        { formatId: 'retangulo-medio', status: ok },
        { formatId: 'mobile', status: bad },
      ]).label,
    ).toBe('Falta Mobile');
    expect(packStatus([{ formatId: 'billboard', status: withHero }]).label).toBe('Falta Retângulo Médio e Mobile');
    const noHero = packStatus([
      { formatId: 'billboard', status: ok },
      { formatId: 'retangulo-medio', status: ok },
      { formatId: 'mobile', status: ok },
    ]);
    expect(noHero).toMatchObject({ complete: false, label: 'Falta imagem de chamada', missingHero: true });
  });

  it('template avulso precisa dos 4 campos', () => {
    expect(avulsoStatus(ok).complete).toBe(false);
    expect(avulsoStatus(withHero)).toEqual({ complete: true, label: 'Completo' });
  });

  it('"sem imagem de chamada" dispensa a imagem; com o campo presente vira conflito', () => {
    const three = (s: TemplateStatus) => [
      { formatId: 'billboard', status: s },
      { formatId: 'retangulo-medio', status: s },
      { formatId: 'mobile', status: s },
    ];
    expect(packStatus(three(ok), { noHero: true })).toMatchObject({ complete: true, label: 'Completo', missingHero: false, heroConflict: false });
    expect(packStatus(three(withHero), { noHero: true })).toMatchObject({ complete: false, missingHero: false, heroConflict: true });
    // outros problemas continuam aparecendo
    expect(packStatus([...three(ok).slice(0, 2), { formatId: 'mobile', status: bad }], { noHero: true }).label).toBe('Falta Mobile');
    expect(avulsoStatus(ok, { noHero: true })).toEqual({ complete: true, label: 'Completo' });
    expect(avulsoStatus(withHero, { noHero: true }).complete).toBe(false);
    expect(avulsoStatus(bad, { noHero: true }).complete).toBe(false);
  });
});

describe('caixas padrão', () => {
  it('imagem principal: janela 16:9 à direita em banner largo; banner todo em banner quadrado', () => {
    expect(defaultSlotBox('hero-image', { width: 970, height: 250 })).toEqual({ x: 526, y: 0, width: 444, height: 250 });
    expect(defaultSlotBox('hero-image', { width: 300, height: 250 })).toEqual({ x: 0, y: 0, width: 300, height: 250 });
    expect(defaultSlotBox('hero-image', { width: 300, height: 600 })).toEqual({ x: 0, y: 0, width: 300, height: 600 });
    expect(defaultSlotBox('hero-image', { width: 320, height: 100 })).toEqual({ x: 142, y: 0, width: 178, height: 100 });
  });
  it('logotipo quadrado no canto', () => {
    expect(defaultSlotBox('logo', { width: 970, height: 250 })).toEqual({ x: 10, y: 10, width: 80, height: 80 });
  });
});

describe('botão que acompanha o texto', () => {
  it('largura = texto + espaço lateral dos dois lados, crescendo a partir do centro', () => {
    const layer = cta({ x: 100, y: 0, width: 100, height: 40 }, { paddingX: 10 }) as Extract<Layer, { type: 'button' }>;
    // 10 letras de 8,4 px = 84 px + 20 = 104 px
    const fit = fitButton(layer, font, 'Saiba mais');
    expect(fit.width).toBe(104);
    expect(fit.x).toBe(150 - 52);
    expect(fitButton(layer, font, 'Saiba mais agora mesmo').width).toBeGreaterThan(fit.width);
  });

  it('âncora esquerda ou direita mantém essa borda parada quando o texto muda', () => {
    const base = cta({ x: 100, y: 0, width: 200, height: 40 }, { paddingX: 10 }) as Extract<Layer, { type: 'button' }>;
    const left = fitButton({ ...base, anchor: 'left' }, font, 'Saiba mais');
    expect(left.x).toBe(100);
    expect(left.width).toBe(104);
    const right = fitButton({ ...base, anchor: 'right' }, font, 'Saiba mais');
    expect(right.x + right.width).toBe(300);
    const center = fitButton({ ...base, anchor: 'center' }, font, 'Saiba mais');
    expect(center.x + center.width / 2).toBe(200);
    expect(fitButton(base, font, 'Saiba mais')).toEqual(center);
  });

  it('sem âncora escolhida, o botão alinhado à chamada acompanha essa borda', () => {
    const headline = { ...(cta({ x: 40, y: 0, width: 120, height: 30 }) as object), type: 'text', templateSlot: 'headline', visible: true } as unknown as Layer;
    const btn = (x: number, width: number) => cta({ x, y: 50, width, height: 30 }) as Extract<Layer, { type: 'button' }>;
    expect(resolveAnchor(btn(40, 80), [headline])).toBe('left');
    expect(resolveAnchor(btn(80, 80), [headline])).toBe('right'); // 80 + 80 = 160 = borda direita da chamada (40 + 120)
    expect(resolveAnchor(btn(55, 50), [headline])).toBe('center');
    expect(resolveAnchor(btn(55, 50), [])).toBe('center');
    expect(resolveAnchor({ ...btn(40, 80), anchor: 'right' }, [headline])).toBe('right');
  });

  it('com a largura do banner, empurra para dentro o botão que cabe e não mexe no que é maior que o banner', () => {
    // centro em 37 (botão arrastado para a esquerda): sem a largura do banner passa da borda
    const layer = cta({ x: -50, y: 0, width: 174, height: 40 }, { paddingX: 10 }) as Extract<Layer, { type: 'button' }>;
    expect(fitButton(layer, font, 'Saiba mais').x).toBeLessThan(0);
    const inside = fitButton(layer, font, 'Saiba mais', 300);
    expect(inside.x).toBe(0);
    const right = fitButton({ ...layer, x: 250 }, font, 'Saiba mais', 300);
    expect(right.x + right.width).toBe(300);
    // mais largo que o banner: continua centrado no centro atual
    const huge = fitButton({ ...layer, fontSize: 200 }, font, 'Saiba mais', 300);
    expect(huge.width).toBeGreaterThan(300);
    expect(huge.x).toBe(37 - huge.width / 2);
  });

  it('applyCampaignFields redimensiona só botões com autoWidth', () => {
    const d = doc([cta({ x: 100, y: 0, width: 100, height: 40 }, { autoWidth: true, paddingX: 10 })]);
    const r = applyCampaignFields(d, { ctaText: 'Saiba mais' }, { fitButton: (l, t) => fitButton(l, font, t) });
    expect(r.doc.layers[0]).toMatchObject({ label: 'Saiba mais', width: 104, x: 98 });
    const fixed = doc([cta({ x: 100, y: 0, width: 100, height: 40 })]);
    const r2 = applyCampaignFields(fixed, { ctaText: 'Saiba mais' }, { fitButton: (l, t) => fitButton(l, font, t) });
    expect(r2.doc.layers[0]).toMatchObject({ width: 100, x: 100 });
  });
});

describe('imagem principal', () => {
  it('mantém o enquadramento padrão do template e aceita o do formato', () => {
    const d = doc([image('hero', 'hero-image', { focus: { x: 0.2, y: 0.7 }, zoom: 1.5 })]);
    const a = applyCampaignFields(d, { hero: { assetId: 'n1', asset: asset('f.jpg') } });
    expect(a.doc.layers[0]).toMatchObject({ assetId: 'n1', fit: 'cover', focus: { x: 0.2, y: 0.7 }, zoom: 1.5 });
    const b = applyCampaignFields(a.doc, { heroFraming: { x: 0.9, y: 0.1, zoom: 2 } });
    expect(b.doc.layers[0]).toMatchObject({ assetId: 'n1', focus: { x: 0.9, y: 0.1 }, zoom: 2 });
    expect(b.applied['hero-image']).toBe(1);
  });

  it('escala de cover e aviso de ampliação', () => {
    const box = { width: 444, height: 250 };
    expect(heroScale({ width: 424, height: 237 }, box)).toBeCloseTo(1.0548, 3);
    expect(heroQuality({ width: 424, height: 237 }, box).warn).toBe(false);
    expect(heroQuality({ width: 424, height: 237 }, box, 2).warn).toBe(true);
    expect(heroQuality({ width: 1920, height: 1080 }, box).warn).toBe(false);
  });

  it('foco e deslocamento em px são o mesmo ajuste visto de dois jeitos', () => {
    const box = { width: 444, height: 250 };
    const img = { width: 1920, height: 1280 };
    // 3:2 numa caixa larga: preenche a largura (sem sobra) e sobra altura.
    const ov = heroOverflow(img, box);
    expect(ov.x).toBe(0);
    expect(ov.y).toBeCloseTo(1280 * (444 / 1920) - 250, 5);
    expect(heroOverflow(img, box, 2).x).toBeCloseTo(444, 5);
    // centro = 0 px; foco 0 mostra o topo (foto para baixo, positivo); foco 1 o fim (negativo).
    expect(focusToShift(ov.y, 0.5)).toBe(0);
    expect(focusToShift(ov.y, 0)).toBe(Math.round(ov.y / 2));
    expect(focusToShift(ov.y, 1)).toBe(-Math.round(ov.y / 2));
    for (const px of [-20, -3, 0, 7, 21]) expect(focusToShift(ov.y, shiftToFocus(ov.y, px))).toBe(px);
    // passa do limite: trava; sem sobra: centro.
    expect(shiftToFocus(ov.y, 9999)).toBe(0);
    expect(shiftToFocus(ov.y, -9999)).toBe(1);
    expect(shiftToFocus(0, 15)).toBe(0.5);
  });

  it('arrastar mexe só no eixo que tem sobra e respeita os limites', () => {
    const box = { width: 444, height: 250 };
    const img = { width: 1920, height: 1280 }; // 3:2, preenche a largura e sobra altura
    const start = { x: 0.5, y: 0.5, zoom: 1 };
    const moved = panHeroFocus(img, box, start, 80, 20);
    expect(moved.x).toBe(0.5);
    expect(moved.y).toBeLessThan(0.5);
    expect(panHeroFocus(img, box, start, 0, 100000).y).toBe(0);
    expect(panHeroFocus(img, box, start, 0, -100000).y).toBe(1);
    // com aproximação, passa a sobrar nos dois eixos
    expect(panHeroFocus(img, box, { ...start, zoom: 2 }, 50, 0).x).toBeLessThan(0.5);
  });

  it('o HTML aproxima em torno do foco e corta o que passa da caixa', () => {
    const d = doc([image('hero', 'hero-image', { focus: { x: 0.25, y: 0.75 }, zoom: 2 })]);
    const { html } = buildBannerHtml({ doc: d, title: 't', assetSrc: () => 'x.png', fonts, mode: 'preview' });
    expect(html).toContain('transform:scale(2);transform-origin:25% 75%');
    expect(html).toContain('overflow:hidden');
    const plain = buildBannerHtml({ doc: doc([image('hero', 'hero-image')]), title: 't', assetSrc: () => 'x.png', fonts, mode: 'preview' });
    expect(plain.html).not.toContain('transform:scale');
  });
});

describe('ajustes de texto compartilhados', () => {
  it('chamada que não cabe diminui até 60% e avisa; botão pelo texto avisa quando sai do banner', () => {
    const d = doc([headline({ x: 0, y: 0, width: 100, height: 20 }, 16), cta({ x: 485, y: 150, width: 100, height: 40 }, { autoWidth: true, paddingX: 10 })]);
    const overflow: string[] = [];
    const { fitText, fitButton: fitBtn } = textFitters(d, d, fonts, overflow, 'Billboard');
    const h = d.layers[0] as Extract<Layer, { type: 'text' }>;
    expect(fitText(h, 'AAAA AAAA')).toBeLessThanOrEqual(16);
    expect(fitText(h, 'AAAA '.repeat(60))).toBe(9); // piso: 60% de 16 arredondado para baixo
    expect(overflow.join(' ')).toMatch(/não cabe na caixa/);
    const b = d.layers[1] as Extract<Layer, { type: 'button' }>;
    expect(fitBtn(b, 'Ok')?.width).toBeGreaterThan(0);
    expect(overflow).toHaveLength(1);
    fitBtn({ ...b, x: 960, width: 10 }, 'Texto bem comprido mesmo');
    expect(overflow.join(' ')).toMatch(/botão passa da borda/);
  });
});

describe('quadro parado da pré-visualização', () => {
  it('fica depois das entradas da última tela e antes das saídas', () => {
    const d = doc([
      { ...headline({ x: 0, y: 0, width: 100, height: 40 }), slideId: 's2', timing: { startMs: 3000, endMs: 6000 }, enter: { preset: 'fade-in', durationMs: 500, delayMs: 300, easing: 'ease' }, exit: { preset: 'fade-out', durationMs: 400, delayMs: 0, easing: 'ease' } } as Layer,
    ]);
    d.slides = [
      { id: 's1', name: 'Tela 1', startMs: 0, durationMs: 3000 },
      { id: 's2', name: 'Tela 2', startMs: 3000, durationMs: 3000 },
    ];
    expect(lastScreenTime(d)).toBe(3800);
    expect(lastScreenTime(doc([]))).toBe(0);
  });
});
