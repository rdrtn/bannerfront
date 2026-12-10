import { describe, expect, it } from 'vitest';
import { colorToRgbString, parseHexColor } from './index';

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
