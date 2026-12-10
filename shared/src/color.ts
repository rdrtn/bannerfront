/** Cor `#rrggbb` ou `#rrggbbaa` em partes (alfa de 0 a 1). Devolve `null` se o texto não for uma cor assim. */
export function parseHexColor(color: string): { r: number; g: number; b: number; a: number } | null {
  const m = /^#([0-9a-fA-F]{6})([0-9a-fA-F]{2})?$/.exec(color);
  if (!m) return null;
  const n = parseInt(m[1]!, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: m[2] ? Math.round((parseInt(m[2], 16) / 255) * 100) / 100 : 1 };
}

/** `rgb(140, 140, 140)`; com transparência, `rgba(140, 140, 140, 0.5)`. Para copiar e colar em CSS ou em outros programas. */
export function colorToRgbString(color: string): string | null {
  const c = parseHexColor(color);
  if (!c) return null;
  return c.a < 1 ? `rgba(${c.r}, ${c.g}, ${c.b}, ${c.a})` : `rgb(${c.r}, ${c.g}, ${c.b})`;
}

const hex2 = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');

/** `#rrggbb` (minúsculo) a partir de r, g, b de 0 a 255. */
export function rgbToHex(r: number, g: number, b: number): string {
  return `#${hex2(r)}${hex2(g)}${hex2(b)}`;
}

/** Cor em matiz (0–360), saturação e valor (0–1), para o seletor de cor. `null` se não for `#rrggbb[aa]`. */
export function hexToHsv(color: string): { h: number; s: number; v: number } | null {
  const c = parseHexColor(color);
  if (!c) return null;
  const r = c.r / 255;
  const g = c.g / 255;
  const b = c.b / 255;
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let h = 0;
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h = (h * 60 + 360) % 360;
  }
  return { h, s: max === 0 ? 0 : d / max, v: max };
}

/** `#rrggbb` a partir de matiz (0–360), saturação e valor (0–1). */
export function hsvToHex(h: number, s: number, v: number): string {
  const hh = (((h % 360) + 360) % 360) / 60;
  const c = v * s;
  const x = c * (1 - Math.abs((hh % 2) - 1));
  const m = v - c;
  const [r, g, b] = hh < 1 ? [c, x, 0] : hh < 2 ? [x, c, 0] : hh < 3 ? [0, c, x] : hh < 4 ? [0, x, c] : hh < 5 ? [x, 0, c] : [c, 0, x];
  return rgbToHex((r + m) * 255, (g + m) * 255, (b + m) * 255);
}

/**
 * Lê uma cor digitada ou colada: HEX (`#ff8800`, `ff8800`, `#f80`) ou RGB (`rgb(255, 136, 0)`,
 * `rgba(255, 136, 0, 0.5)`, `255, 136, 0`, `255 136 0`). Devolve `#rrggbb` ou `null`; a transparência é ignorada.
 */
export function parseColorText(text: string): string | null {
  const t = text.trim().toLowerCase();
  const hex = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/.exec(t);
  if (hex) {
    const h = hex[1]!;
    return '#' + (h.length === 3 ? [...h].map((c) => c + c).join('') : h);
  }
  const rgb = /^(?:rgba?\(\s*)?(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})(?:\s*[,/ ]\s*[\d.]+%?)?\s*\)?$/.exec(t);
  if (rgb) {
    const [r, g, b] = [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
    if (r > 255 || g > 255 || b > 255) return null;
    return rgbToHex(r, g, b);
  }
  return null;
}
