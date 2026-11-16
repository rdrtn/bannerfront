import fs from 'node:fs';
import { layoutText, textPathData, type OutlineFont } from '@bannerfront/shared';
import { describe, expect, it } from 'vitest';
import { parseFont } from '../src/fonts.js';

// Fontes reais do sistema (Google Fonts instaladas nesta máquina); sem elas o teste é pulado.
const FONT = ['/usr/share/fonts/truetype/google-fonts/Poppins-Bold.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'].find((f) =>
  fs.existsSync(f),
);

describe.skipIf(!FONT)('contorno do texto com fonte real', () => {
  // Regressão: o toPathData do opentype.js devolvia NaN em letras acentuadas conforme a posição da linha,
  // o que quebrava frases que passavam para a segunda ou terceira linha.
  it('nunca gera NaN, em qualquer largura de caixa', () => {
    const font = parseFont(fs.readFileSync(FONT!)) as unknown as OutlineFont;
    const style = { fontSize: 28, lineHeight: 1.2, letterSpacing: 0, align: 'left' as const };
    const phrases = [
      'Oferta imperdível só esta semana',
      'Oferta imperdível só esta semana na loja online',
      'Ação, condição e promoção: conheça já!',
      'Palavra '.repeat(12),
    ];
    for (const text of phrases) {
      for (const width of [90, 120, 200, 300, 600, 970]) {
        for (const lineHeight of [1, 1.2, 1.37]) {
          const s = { ...style, lineHeight };
          const d = textPathData(font, layoutText(font, text, width, s), s);
          expect(d, `${text.slice(0, 20)} / ${width} / ${lineHeight}`).not.toMatch(/NaN|undefined/);
          expect(d.length).toBeGreaterThan(0);
        }
      }
    }
  });
});
