import { describe, expect, it } from 'vitest';
import {
  buildBannerHtml,
  buildPassStops,
  checkProject,
  layerAssetIds,
  createEmptyProject,
  ENTER_PRESETS,
  EXIT_PRESETS,
  isStaticLayer,
  layoutText,
  projectDocumentSchema,
  textPathData,
  type Layer,
  type OutlineFont,
  type ProjectDocument,
} from './index';

// Fonte de mentira: todas as letras têm 5 px de largura a 10 px de corpo.
const fakeFont: OutlineFont = {
  unitsPerEm: 1000,
  ascender: 800,
  descender: -200,
  charToGlyph: (ch) => ({
    index: ch.codePointAt(0)!,
    advanceWidth: 500,
    getPath: (x, y) => ({ commands: [{ type: 'M', x, y }, { type: 'L', x: x + 1, y }, { type: 'Z' }] }),
  }),
  getKerningValue: () => 0,
};

const canvas = { width: 970, height: 250 };

function layer(overrides: Record<string, unknown> = {}): Layer {
  return {
    id: 'layer-1',
    name: 'Camada',
    visible: true,
    locked: false,
    x: 100,
    y: 50,
    width: 200,
    height: 100,
    rotation: 0,
    opacity: 1,
    slideId: null,
    timing: { startMs: 0, endMs: 3000 },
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
    ...overrides,
  } as Layer;
}

const fade = (preset: string, durationMs = 500, delayMs = 0, easing = 'ease-out') => ({ preset, durationMs, delayMs, easing });

function doc(layers: Layer[], loop: ProjectDocument['loop'] = { mode: 'count', count: 1 }, slideMs = 3000): ProjectDocument {
  const base = createEmptyProject({ kind: 'basic', formatId: 'billboard' });
  return projectDocumentSchema.parse({
    ...base,
    loop,
    slides: [{ id: 'slide-1', name: 'Tela 1', startMs: 0, durationMs: slideMs }],
    layers,
    assets: { img: { kind: 'image', fileName: 'foto.jpg', mimeType: 'image/jpeg', width: 100, height: 100, bytes: 1000 } },
  });
}

const build = (d: ProjectDocument, extra: Partial<Parameters<typeof buildBannerHtml>[0]> = {}) =>
  buildBannerHtml({ doc: d, title: 'Teste', assetSrc: (id) => (id === 'img' ? '1.jpg' : null), fonts: { f1: fakeFont }, ...extra });

describe('pontos de animação', () => {
  it('entrada com fade começa invisível e chega a visível, e segura até o fim na última passada', () => {
    const stops = buildPassStops(layer({ enter: fade('fade-in') }), canvas, 3000, true);
    expect(stops.map((s) => [s.t, s.state.o])).toEqual([
      [0, 0],
      [500, 1],
      [3000, 1],
    ]);
    expect(stops[0]!.easing).toBe('ease-out');
  });

  it('saída antes do fim da passada termina escondida', () => {
    const stops = buildPassStops(layer({ timing: { startMs: 0, endMs: 1000 }, exit: fade('fade-out', 300) }), canvas, 3000, false);
    expect(stops.map((s) => [s.t, s.state.o])).toEqual([
      [0, 1],
      [700, 1],
      [1000, 0],
      [3000, 0],
    ]);
  });

  it('camada que começa depois fica escondida até o início, com salto de 1 ms', () => {
    const stops = buildPassStops(layer({ timing: { startMs: 1000, endMs: 3000 } }), canvas, 3000, true);
    expect(stops.map((s) => [s.t, s.state.o])).toEqual([
      [0, 0],
      [999, 0],
      [1000, 1],
      [3000, 1],
    ]);
  });

  it('slide vindo da esquerda parte de fora da área, e o atraso segura a posição inicial', () => {
    const stops = buildPassStops(layer({ enter: fade('slide-in-left', 600, 200, 'ease-in-out') }), canvas, 3000, true);
    const outside = -(100 + 200);
    expect(stops.map((s) => [s.t, s.state.tx])).toEqual([
      [0, outside],
      [200, outside],
      [800, 0],
      [3000, 0],
    ]);
    expect(stops[1]!.easing).toBe('ease-in-out');
  });

  it('slide vindo da direita e de baixo usam as bordas da área', () => {
    const right = buildPassStops(layer({ enter: fade('slide-in-right') }), canvas, 3000, true)[0]!;
    expect(right.state.tx).toBe(970 - 100);
    const bottom = buildPassStops(layer({ enter: fade('slide-in-bottom') }), canvas, 3000, true)[0]!;
    expect(bottom.state.ty).toBe(250 - 50);
  });

  it('saída que termina junto com a próxima passada vira salto, sem misturar estados', () => {
    const stops = buildPassStops(layer({ exit: fade('slide-out-left', 400) }), canvas, 3000, false);
    const times = stops.map((s) => s.t);
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(new Set(times).size).toBe(times.length);
    expect(stops[stops.length - 1]!.t).toBe(3000);
    expect(stops[stops.length - 1]!.state.o).toBe(0);
  });

  it('animações multi-etapa (estilo Animate.css) geram pontos intermediários entre a partida e o estado visível', () => {
    const stops = buildPassStops(layer({ enter: fade('bounce-in', 1000) }), canvas, 3000, true);
    expect(stops.map((s) => [s.t, s.state.s])).toEqual([
      [0, 0.3],
      [200, 1.1],
      [400, 0.9],
      [600, 1.03],
      [800, 0.97],
      [1000, 1],
      [3000, 1],
    ]);
    const out = buildPassStops(layer({ timing: { startMs: 0, endMs: 2000 }, exit: fade('bounce-out', 1000) }), canvas, 3000, false);
    expect(out.map((s) => [s.t, s.state.s, s.state.o])).toEqual([
      [0, 1, 1],
      [1000, 1, 1],
      [1200, 0.9, 1],
      [1500, 1.1, 1],
      [1550, 1.1, 1],
      [1999, 0.3, 0], // chegada ao estado final; no fim a camada é escondida (salto de 1 ms)
      [2000, 1, 0],
      [3000, 1, 0],
    ]);
  });

  it('o CSS usa as mesmas funções de transform em todos os pontos (giro 3D, rotação, inclinação, eixos)', () => {
    const html = build(doc([layer({ enter: fade('flip-in-x', 800) })]));
    expect(html.html).toMatch(/perspective\(400px\) rotateX\(90deg\) rotateY\(0deg\)/);
    const rot = build(doc([layer({ enter: fade('rotate-in', 800) })])).html;
    expect(rot).toContain('rotate(-200deg)');
    const sk = build(doc([layer({ enter: fade('light-speed-in-right', 800) })])).html;
    expect(sk).toContain('skewX(-30deg)');
    const ax = build(doc([layer({ enter: fade('bounce-in-down', 800) })])).html;
    expect(ax).toMatch(/scale\(1,3\)/);
    // Entradas simples continuam com o CSS de sempre.
    expect(build(doc([layer({ enter: fade('fade-in', 500) })])).html).not.toContain('perspective');
  });

  it('todas as animações listadas existem e terminam no estado esperado', () => {
    for (const p of ENTER_PRESETS) {
      const stops = buildPassStops(layer({ enter: fade(p, 1000) }), canvas, 3000, true);
      expect(stops[stops.length - 1]!.state.o).toBe(1);
      expect(stops.find((s) => s.t === 1000)!.state).toEqual({ o: 1, tx: 0, ty: 0, s: 1 });
    }
    for (const p of EXIT_PRESETS) {
      const stops = buildPassStops(layer({ timing: { startMs: 0, endMs: 2000 }, exit: fade(p, 1000) }), canvas, 3000, false);
      const arrival = stops.find((s) => s.t === 1999) ?? stops.find((s) => s.t === 2000)!; // fade-out já chega em "escondido": sem salto
      expect(arrival.state.o).toBe(p.startsWith('back') ? 0.7 : p.startsWith('slide') ? 1 : 0); // deslizar sai inteira pela borda
    }
  });

  it('posição e tamanho iniciais: parte da caixa de partida (centro e escala) e chega onde a camada está', () => {
    // camada 200x100 em (100,50); começa em (300,150) com 400x100 (o dobro de largura)
    const l = layer({ enter: { ...fade('move', 1000), from: { x: 300, y: 150, width: 400 } } as never });
    const stops = buildPassStops(l, canvas, 3000, true);
    expect(stops[0]!.state).toMatchObject({ o: 1, tx: 300, ty: 100, sx: 2, sy: 1 });
    expect(stops.find((s) => s.t === 1000)!.state).toEqual({ o: 1, tx: 0, ty: 0, s: 1 });
    // só o x: a altura e o y não mudam
    const onlyX = buildPassStops(layer({ enter: { ...fade('move', 500), from: { x: 200 } } as never }), canvas, 3000, true)[0]!;
    expect(onlyX.state).toMatchObject({ tx: 100, ty: 0 });
    expect(onlyX.state.sx ?? 1).toBe(1);
  });

  it('a partida em outra posição se combina com o preset (fade-in + posição)', () => {
    const l = layer({ enter: { ...fade('fade-in', 1000), from: { y: 100 } } as never });
    expect(buildPassStops(l, canvas, 3000, true)[0]!.state).toMatchObject({ o: 0, ty: 50 });
    const css = build(doc([l])).html;
    expect(css).toMatch(/opacity:0;transform:translate\(0px,50px\) scale\(1\)/);
  });

  it('identifica camadas estáticas', () => {
    expect(isStaticLayer(layer(), 3000)).toBe(true);
    expect(isStaticLayer(layer({ enter: fade('fade-in') }), 3000)).toBe(false);
    expect(isStaticLayer(layer({ exit: fade('fade-out') }), 3000)).toBe(false);
    expect(isStaticLayer(layer({ timing: { startMs: 500, endMs: 3000 } }), 3000)).toBe(false);
    expect(isStaticLayer(layer({ timing: { startMs: 0, endMs: 2000 } }), 3000)).toBe(false);
  });
});

describe('texto em contornos', () => {
  const style = { fontSize: 10, lineHeight: 1.2, letterSpacing: 0, align: 'left' as const };

  it('quebra linhas pela largura e por \\n', () => {
    expect(layoutText(fakeFont, 'ab cd', 20, style).lines.map((l) => l.text)).toEqual(['ab', 'cd']);
    expect(layoutText(fakeFont, 'ab cd', 100, style).lines.map((l) => l.text)).toEqual(['ab cd']);
    expect(layoutText(fakeFont, 'ab\ncd', 100, style).lines.map((l) => l.text)).toEqual(['ab', 'cd']);
  });

  it('alinha à direita e ao centro e soma o espaçamento entre letras', () => {
    const right = layoutText(fakeFont, 'ab', 100, { ...style, align: 'right' });
    expect(right.lines[0]!.x).toBe(90);
    const center = layoutText(fakeFont, 'ab', 100, { ...style, align: 'center' });
    expect(center.lines[0]!.x).toBe(45);
    const spaced = layoutText(fakeFont, 'ab', 100, { ...style, letterSpacing: 2 });
    expect(spaced.lines[0]!.width).toBe(12);
  });

  it('posiciona a linha de base dentro da caixa da linha', () => {
    const layout = layoutText(fakeFont, 'a\nb', 100, style);
    // corpo 10, entrelinha 1.2 => caixa de 12; ascendente 8 e descendente 2 => base em 1 + 8 = 9
    expect(layout.lines[0]!.baseline).toBeCloseTo(9);
    expect(layout.lines[1]!.baseline).toBeCloseTo(21);
    expect(layout.height).toBeCloseTo(24);
  });

  it('gera um path por letra, cada uma na sua posição', () => {
    const layout = layoutText(fakeFont, 'ab', 100, style);
    expect(textPathData(fakeFont, layout, style)).toBe('M0 9L1 9ZM5 9L6 9Z');
  });
});

describe('formas vetoriais', () => {
  it('triângulo e vetor livre (nós) saem como path no HTML', () => {
    const tri = build(doc([layer({ shape: 'triangle', width: 100, height: 80, x: 0, y: 0 })])).html;
    expect(tri).toContain('<path d="M50 0L100 80L0 80L50 0Z"');
    const free = build(
      doc([
        layer({
          shape: 'path',
          width: 200,
          height: 100,
          contours: [{ closed: true, nodes: [{ x: 0, y: 0, ho: [0.25, 0] }, { x: 1, y: 0, hi: [-0.25, 0] }, { x: 0.5, y: 1 }] }],
        }),
      ]),
    ).html;
    expect(free).toContain('M0 0C50 0 150 0 200 0L100 100L0 0Z');
  });

  it('path sem dados nem contornos continua sendo erro', () => {
    const d = doc([layer({ shape: 'path', path: null })]);
    expect(checkProject(d).some((i) => i.code === 'missing_path')).toBe(true);
    const ok = doc([layer({ shape: 'path', path: null, contours: [{ closed: true, nodes: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }] }] })]);
    expect(checkProject(ok).some((i) => i.code === 'missing_path')).toBe(false);
  });
});

describe('degradê e pattern de ícones', () => {
  const lucideStar = { lib: 'lucide', name: 'star', style: 'stroke', viewBox: [24, 24], body: '<path d="M12 2l3 7h7l-5.5 4.5L18 21l-6-4-6 4 1.5-7.5L2 9h7z"/>' };
  const faHeart = { lib: 'fontawesome', name: 'heart', style: 'fill', viewBox: [512, 512], body: '<path d="M0 0h512v512H0z"/>' };

  it('degradê linear vira linearGradient com o ângulo CSS e substitui o preenchimento', () => {
    const html = build(
      doc([
        layer({
          gradient: { type: 'linear', angle: 90, stops: [{ offset: 1, color: '#0000ff80' }, { offset: 0, color: '#ff0000' }] },
        }),
      ]),
    ).html;
    expect(html).toContain('<linearGradient id="g0" x1="0" y1="0.5" x2="1" y2="0.5">');
    // ordenado por posição e com a transparência no stop
    expect(html).toContain('<stop offset="0" stop-color="#ff0000"/><stop offset="1" stop-color="#0000ff" stop-opacity="0.5"/>');
    expect(html).toContain('fill="url(#g0)"');
    expect(html).not.toContain('fill="#ff0000"');
    const radial = build(doc([layer({ gradient: { type: 'radial', angle: 0, stops: [{ offset: 0, color: '#ffffff' }, { offset: 1, color: '#000000' }] } })])).html;
    expect(radial).toContain('<radialGradient id="g0" cx="0.5" cy="0.5" r="0.5">');
  });

  it('pattern repete o ícone numa grade (ícone + espaçamento), com zoom, ângulo, cor e opacidade', () => {
    const html = build(
      doc([layer({ pattern: { icon: lucideStar, color: '#ffffff', zoom: 2, spacing: 10, angle: 30, opacity: 0.4 } })]),
    ).html;
    // ícone de 24 x 2 = 48 px, mais 10 de espaço = célula de 58
    expect(html).toContain('<pattern id="p0" patternUnits="userSpaceOnUse" width="58" height="58" patternTransform="rotate(30)">');
    expect(html).toContain('translate(5 5) scale(2)');
    expect(html).toContain('stroke="#ffffff" stroke-width="2"');
    // a forma original continua embaixo e o pattern vem por cima com a opacidade
    expect(html).toMatch(/<rect[^>]*fill="#ff0000"[^>]*\/><rect[^>]*fill="url\(#p0\)" opacity="0.4"/);
  });

  it('ícone preenchido de proporção diferente é centralizado na célula', () => {
    const html = build(doc([layer({ pattern: { icon: { ...faHeart, viewBox: [640, 512] }, color: '#112233', zoom: 1, spacing: 0, angle: 0, opacity: 1 } })])).html;
    expect(html).toContain('fill="#112233"');
    expect(html).toContain('width="24" height="24"');
    expect(html).not.toContain('patternTransform');
    // 24 / 640 = 0,0375 e a altura 512 * 0,0375 = 19,2 → 2,4 px de folga em cima
    expect(html).toContain('translate(0 2.4) scale(0.0375)');
  });

  it('o export cita o Font Awesome Free (CC BY 4.0) quando um ícone dele é usado', () => {
    expect(build(doc([layer({ pattern: { icon: faHeart, color: '#ffffff', zoom: 1, spacing: 0, angle: 0, opacity: 1 } })])).html).toContain('<!-- Icones: Font Awesome Free');
    expect(build(doc([layer({ pattern: { icon: lucideStar, color: '#ffffff', zoom: 1, spacing: 0, angle: 0, opacity: 1 } })])).html).toContain('Lucide');
    expect(build(doc([layer()])).html).not.toContain('Icones:');
  });

  it('o documento recusa ícone com marcação perigosa (script, atributos de evento, estilo)', () => {
    const bad = (body: string) =>
      projectDocumentSchema.safeParse({
        ...doc([]),
        layers: [layer({ pattern: { icon: { ...lucideStar, body }, color: '#ffffff', zoom: 1, spacing: 0, angle: 0, opacity: 1 } })],
      }).success;
    expect(bad(lucideStar.body)).toBe(true);
    expect(bad('<script>alert(1)</script>')).toBe(false);
    expect(bad('<path d="M0 0" onload="x()"/>')).toBe(false);
    expect(bad('<path d="M0 0" style="x"/>')).toBe(false);
    expect(bad('<path d="M0 0&quot;><script>"/>')).toBe(false);
    expect(bad('')).toBe(false);
  });
});

describe('HTML do banner', () => {
  const text = layer({
    id: 'titulo',
    type: 'text',
    text: 'Olá mundo',
    fontId: 'f1',
    fontSize: 20,
    fontWeight: 400,
    color: '#112233',
    lineHeight: 1.2,
    letterSpacing: 0,
    align: 'left',
    animateBy: 'none',
    enter: fade('fade-in'),
  });
  const photo = layer({ id: 'foto', type: 'image', assetId: 'img', fit: 'cover', focus: { x: 0.25, y: 0.75 } });
  const button = layer({
    id: 'btn',
    type: 'button',
    label: 'Saiba mais',
    fontId: 'f1',
    fontSize: 14,
    fontWeight: 700,
    textColor: '#ffffff',
    fill: '#ff6600',
    radius: 8,
  });

  it('é autossuficiente: CSS e JS dentro, clickTag, tamanho e sem endereços externos', () => {
    const { html, warnings } = build(doc([photo, text, button]));
    expect(warnings).toEqual([]);
    expect(html).toContain('var clickTag=""');
    expect(html).toContain('window.open(window.clickTag');
    expect(html).toContain('<meta name="ad.size" content="width=970,height=250">');
    expect(html).toContain('<img src="1.jpg"');
    expect(html).toContain('object-position:25% 75%');
    expect(html).toContain('<path d="M');
    expect(html).toContain('fill="#112233"');
    expect(html).not.toMatch(/https?:\/\/(?!www\.w3\.org)/);
    expect(html).not.toContain('<link');
    expect(html).not.toContain('@import');
  });

  it('só anima o que precisa e deixa o resto estático', () => {
    const { html } = build(doc([photo, text]));
    expect((html.match(/@keyframes/g) ?? []).length).toBe(1);
    expect(html).toContain('.go #a1{animation:k1 3000ms linear 1 forwards}');
    expect(html).not.toContain('id="a0"');
  });

  it('no preview o clique não abre nada', () => {
    expect(build(doc([photo]), { mode: 'preview' }).html).not.toContain('window.open');
  });

  it('ignora camadas ocultas e avisa de fonte ou imagem ausentes', () => {
    const hidden = layer({ id: 'oculta', name: 'Oculta', visible: false });
    const noFont = { ...text, fontId: 'sumiu' } as Layer;
    const noImage = { ...photo, assetId: 'nada' } as Layer;
    const built = build(doc([hidden, noFont, noImage]));
    expect(built.warnings).toHaveLength(2);
    expect(built.skipped).toEqual(['Oculta', 'Camada', 'Camada']);
  });

  it('loop finito com saída no fim usa uma última passada que segura o quadro final', () => {
    const closing = layer({ exit: fade('fade-out', 400) });
    const { html } = build(doc([closing], { mode: 'count', count: 3 }));
    expect(html).toContain('@keyframes k0{');
    expect(html).toContain('@keyframes k0f{');
    expect(html).toContain('k0 3000ms linear 2,k0f 3000ms linear 6000ms 1 forwards');
  });

  it('loop infinito usa uma animação só, repetindo', () => {
    const { html } = build(doc([layer({ enter: fade('fade-in'), exit: fade('fade-out', 300) })], { mode: 'infinite' }));
    expect(html).toContain('k0 3000ms linear infinite');
    expect(html).not.toContain('k0f');
  });

  it('camada girada anima por dentro, sem perder a rotação', () => {
    const { html } = build(doc([layer({ rotation: 15, enter: fade('fade-in') })]));
    expect(html).toContain('transform:rotate(15deg)');
    expect(html).toContain('class="a" id="a0"');
  });

  it('tipo de mídia: opcional no documento, só aceita os três tipos', () => {
    const d = doc([layer({})]);
    expect(projectDocumentSchema.safeParse(d).success).toBe(true); // projetos antigos, sem o campo
    for (const mediaType of ['divulgacao', 'apoio', 'avulsa']) {
      expect(projectDocumentSchema.safeParse({ ...d, mediaType }).success).toBe(true);
    }
    expect(projectDocumentSchema.safeParse({ ...d, mediaType: 'outra' }).success).toBe(false);
    // é só um rótulo: não aparece no HTML exportado
    expect(build({ ...d, mediaType: 'apoio' }).html).not.toContain('apoio');
  });

  describe('borda interna do banner', () => {
    const withBorder = (border: unknown) => {
      const d = doc([layer({ enter: fade('fade-in') })]);
      return { ...d, canvas: { ...d.canvas, border } } as ProjectDocument;
    };

    it('sem borda, não escreve nada de borda no HTML', () => {
      const { html } = build(doc([layer({})]));
      expect(html).not.toContain('class="bd"');
      expect(html).not.toContain('.bd{');
    });

    it('borda padrão: 1px sólida #8c8c8c, por cima das camadas e sem pegar o clique', () => {
      const { html } = build(withBorder({ mode: 'default' }));
      expect(html).toContain('<div class="bd" style="border:1px solid #8c8c8c"></div>');
      expect(html).toContain('.bd{position:absolute;left:0;top:0;right:0;bottom:0;box-sizing:border-box;pointer-events:none}');
      // fica depois de todas as camadas, ainda dentro de #ad
      expect(html.indexOf('class="bd"')).toBeGreaterThan(html.indexOf('id="a0"'));
      expect(html).toMatch(/class="bd"[^>]*><\/div><\/div><\/a>/);
    });

    it('borda personalizada usa a largura e a cor escolhidas', () => {
      const { html } = build(withBorder({ mode: 'custom', width: 4, color: '#ff0000' }));
      expect(html).toContain('style="border:4px solid #ff0000"');
    });

    it('valida o esquema: largura de 1 a 50 e cor hexadecimal; projetos antigos (sem borda) continuam válidos', () => {
      expect(projectDocumentSchema.safeParse(withBorder({ mode: 'custom', width: 4, color: '#ff0000' })).success).toBe(true);
      expect(projectDocumentSchema.safeParse(withBorder({ mode: 'default' })).success).toBe(true);
      expect(projectDocumentSchema.safeParse(withBorder({ mode: 'custom', width: 0, color: '#ff0000' })).success).toBe(false);
      expect(projectDocumentSchema.safeParse(withBorder({ mode: 'custom', width: 51, color: '#ff0000' })).success).toBe(false);
      expect(projectDocumentSchema.safeParse(withBorder({ mode: 'custom', width: 2, color: 'vermelho' })).success).toBe(false);
      expect(projectDocumentSchema.safeParse(doc([layer({})])).success).toBe(true);
    });
  });

  it('o JSON de exemplo passa na verificação do projeto', () => {
    expect(checkProject(doc([photo, text, button])).filter((i) => i.severity === 'error')).toEqual([]);
  });
});

describe('camada Ícone', () => {
  const lucide = { lib: 'lucide', name: 'star', style: 'stroke', viewBox: [24, 24], body: '<path d="M12 2l3 7h7l-5.5 4.5L18 21l-6-4-6 4 1.5-7.5L2 9h7z"/>' };
  const fa = { lib: 'fontawesome', name: 'heart (sólido)', style: 'fill', viewBox: [512, 512], body: '<path d="M1 1L5 5z"/>' };
  const iconLayer = (icon: unknown, extra: Record<string, unknown> = {}) =>
    layer({ type: 'icon', icon, color: '#ff0000', strokeWidth: undefined, shape: undefined, fill: undefined, stroke: undefined, radius: undefined, path: undefined, ...extra });

  it('é aceita pelo esquema e desenha o ícone na caixa, sem deformar', () => {
    const d = doc([iconLayer(lucide, { x: 20, y: 30, width: 48, height: 48 })]);
    expect(projectDocumentSchema.safeParse(d).success).toBe(true);
    const { html } = build(d);
    expect(html).toContain('left:20px;top:30px;width:48px;height:48px');
    expect(html).toContain('viewBox="0 0 24 24"');
    expect(html).toContain('preserveAspectRatio="xMidYMid meet"');
    expect(html).toContain('stroke="#ff0000"');
    expect(html).toContain('stroke-width="2"');
    expect(html).toContain('Lucide');
  });

  it('ícone preenchido (Font Awesome) usa fill, cor com transparência e crédito da licença', () => {
    const { html } = build(doc([iconLayer(fa, { color: '#ff000080', strokeWidth: 3 })]));
    expect(html).toContain('fill="#ff0000" fill-opacity="0.5"');
    expect(html).not.toContain('stroke-width');
    expect(html).toContain('Font Awesome Free');
  });

  it('corpo de ícone inseguro (script) é recusado pelo esquema', () => {
    expect(() => doc([iconLayer({ ...lucide, body: '<script>alert(1)</script>' })])).toThrow();
  });

  it('camada oculta não leva crédito nem desenho', () => {
    const { html } = build(doc([iconLayer(lucide, { visible: false })]));
    expect(html).not.toContain('<g fill');
    expect(html).not.toContain('Lucide');
  });
});

describe('logotipo com fundo (camada Programa)', () => {
  const logo = (shape: 'square' | 'rect' | 'ellipse' | 'circle', extra: Record<string, unknown> = {}) =>
    layer({ id: 'prog', type: 'image', assetId: 'img', fit: 'contain', focus: { x: 0.5, y: 0.5 }, width: 200, height: 100, backdrop: { shape, color: '#112233', padding: 10 }, ...extra });

  it('retângulo: forma do tamanho da camada e imagem dentro, com a margem', () => {
    const { html } = build(doc([logo('rect')]));
    expect(html).toContain('<rect x="0" y="0" width="200" height="100" fill="#112233"/>');
    expect(html).toContain('left:10px;top:10px;width:180px;height:80px;object-fit:contain');
  });

  it('elipse desenha uma <ellipse> com a cor', () => {
    const { html } = build(doc([logo('ellipse')]));
    expect(html).toContain('<ellipse cx="100" cy="50" rx="100" ry="50" fill="#112233"/>');
  });

  it('círculo e quadrado usam o menor lado, centralizados', () => {
    expect(build(doc([logo('circle')])).html).toContain('<ellipse cx="100" cy="50" rx="50" ry="50"');
    const sq = build(doc([logo('square')])).html;
    expect(sq).toContain('<rect x="50" y="0" width="100" height="100"');
    expect(sq).toContain('left:60px;top:10px;width:80px;height:80px');
  });

  it('sem fundo continua sendo só a imagem', () => {
    const { html } = build(doc([logo('rect', { backdrop: undefined })]));
    expect(html).not.toContain('<ellipse');
    expect(html).toContain('object-fit:contain');
  });

  it('caber inteira com deslocamento empurra a imagem em px e corta o que passa da caixa', () => {
    const moved = build(doc([logo('rect', { backdrop: undefined, fit: 'contain', shift: { x: 12, y: -5 } })])).html;
    expect(moved).toContain('transform:translate(12px,-5px)');
    expect(moved).toContain('overflow:hidden');
    const still = build(doc([logo('rect', { backdrop: undefined, fit: 'contain', shift: { x: 0, y: 0 } })])).html;
    expect(still).not.toContain('translate(');
    // O deslocamento só vale em caber inteira.
    expect(build(doc([logo('rect', { backdrop: undefined, fit: 'cover', shift: { x: 12, y: 0 } })])).html).not.toContain('translate(');
  });
});

describe('imagem dentro da forma', () => {
  const img = (over: Record<string, unknown> = {}) => ({ assetId: 'img', fit: 'fill', opacity: 1, zoom: 1, focus: { x: 0.5, y: 0.5 }, ...over });

  it('Preencher cobre a forma mantendo a proporção, recortada pelo contorno, por cima da cor', () => {
    const html = build(doc([layer({ image: img() })])).html;
    expect(html).toContain('<clipPath id="c0"><rect x="0" y="0" width="200" height="100"/></clipPath>');
    expect(html).toContain('<image href="1.jpg" x="0" y="0" width="200" height="100" preserveAspectRatio="xMidYMid slice" clip-path="url(#c0)"/>');
    // a cor continua embaixo da imagem
    expect(html.indexOf('fill="#ff0000"')).toBeLessThan(html.indexOf('<image '));
  });

  it('Expandir estica na forma e a opacidade vai na imagem', () => {
    const html = build(doc([layer({ image: img({ fit: 'stretch', opacity: 0.4 }) })])).html;
    expect(html).toContain('preserveAspectRatio="none" opacity="0.4"');
  });

  it('Cortar amplia em torno da posição escolhida e o que passa é cortado', () => {
    // foto 100x100 em caixa 200x100: cobre com 200x200; zoom 2 => 400x400, posição 25%/100%
    const html = build(doc([layer({ image: img({ fit: 'crop', zoom: 2, focus: { x: 0.25, y: 1 } }) })])).html;
    expect(html).toContain('<image href="1.jpg" x="-50" y="-300" width="400" height="400" preserveAspectRatio="none"');
  });

  it('o pattern fica por cima da imagem e o contorno por cima de tudo', () => {
    const star = { lib: 'lucide', name: 'star', style: 'stroke', viewBox: [24, 24], body: '<path d="M12 2l3 7h7z"/>' };
    const html = build(doc([layer({ stroke: '#000000', strokeWidth: 4, image: img(), pattern: { icon: star, color: '#ffffff', zoom: 1, spacing: 0, angle: 0, opacity: 1 } })])).html;
    const at = (s: string) => html.indexOf(s);
    expect(at('<image ')).toBeGreaterThan(-1);
    expect(at('<image ')).toBeLessThan(at('fill="url(#p0)"'));
    expect(html).toContain('fill="none" stroke="#000000" stroke-width="4"');
  });

  it('sem arquivo disponível, avisa e desenha só a forma', () => {
    const built = build(doc([layer({ image: img() })]), { assetSrc: () => null });
    expect(built.warnings.join(' ')).toContain('usa uma imagem que não está disponível');
    expect(built.html).not.toContain('<image ');
  });

  it('o projeto recusa imagem de forma que não foi enviada e lista as imagens usadas', () => {
    const d = doc([layer({ image: img({ assetId: 'nada' }) })]);
    expect(checkProject(d).some((i) => i.code === 'unknown_asset')).toBe(true);
    expect(checkProject(doc([layer({ image: img() })])).some((i) => i.code === 'unknown_asset')).toBe(false);
    expect(layerAssetIds(layer({ image: img() }))).toEqual(['img']);
    expect(layerAssetIds(layer())).toEqual([]);
  });
});
