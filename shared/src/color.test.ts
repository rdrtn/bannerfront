import { describe, expect, it } from 'vitest';
import { colorToRgbString, hexToHsv, hsvToHex, parseColorText, parseHexColor, rgbToHex } from './index';

describe('cor em RGB', () => {
  it('converte #rrggbb em rgb()', () => {
    expect(colorToRgbString('#8c8c8c')).toBe('rgb(140, 140, 140)');
    expect(colorToRgbString('#8C00FF')).toBe('rgb(140, 0, 255)');
    expect(colorToRgbString('#000000')).toBe('rgb(0, 0, 0)');
  });
  it('com transparência vira rgba() e alfa cheio continua rgb()', () => {
    expect(colorToRgbString('#ff000080')).toBe('rgba(255, 0, 0, 0.5)');
    expect(colorToRgbString('#ff0000ff')).toBe('rgb(255, 0, 0)');
    expect(parseHexColor('#ff000000')).toEqual({ r: 255, g: 0, b: 0, a: 0 });
  });
  it('recusa o que não é cor', () => {
    expect(colorToRgbString('vermelho')).toBeNull();
    expect(colorToRgbString('#fff')).toBeNull();
    expect(parseHexColor('')).toBeNull();
  });
});

describe('seletor de cor: conversões e entrada de texto', () => {
  it('HSV ida e volta', () => {
    for (const c of ['#ff0000', '#00ff00', '#0000ff', '#8c8c8c', '#123456', '#000000', '#ffffff', '#f2a65b']) {
      const { h, s, v } = hexToHsv(c)!;
      expect(hsvToHex(h, s, v)).toBe(c);
    }
    expect(hexToHsv('#ff0000')).toEqual({ h: 0, s: 1, v: 1 });
    expect(hexToHsv('nada')).toBeNull();
  });

  it('rgbToHex limita e arredonda', () => {
    expect(rgbToHex(255, 136, 0)).toBe('#ff8800');
    expect(rgbToHex(300, -5, 127.6)).toBe('#ff0080');
  });

  it('aceita HEX e RGB digitados ou colados', () => {
    expect(parseColorText('#FF8800')).toBe('#ff8800');
    expect(parseColorText(' ff8800 ')).toBe('#ff8800');
    expect(parseColorText('#f80')).toBe('#ff8800');
    expect(parseColorText('rgb(255, 136, 0)')).toBe('#ff8800');
    expect(parseColorText('rgba(255,136,0,0.5)')).toBe('#ff8800');
    expect(parseColorText('255, 136, 0')).toBe('#ff8800');
    expect(parseColorText('255 136 0')).toBe('#ff8800');
  });

  it('recusa o que não é cor', () => {
    expect(parseColorText('')).toBeNull();
    expect(parseColorText('#ff88')).toBeNull();
    expect(parseColorText('rgb(256, 0, 0)')).toBeNull();
    expect(parseColorText('vermelho')).toBeNull();
  });
});
