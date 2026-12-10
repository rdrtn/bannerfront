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
