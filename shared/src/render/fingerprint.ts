/**
 * Impressão digital do HTML gerado (FNV-1a de 64 bits em dois blocos de 32), sem o `<title>`, que muda
 * com o nome do ZIP. Serve para saber se o desenho mudou depois que alguém editou o HTML à mão.
 */
export function htmlFingerprint(html: string): string {
  const text = html.replace(/<title>[\s\S]*?<\/title>/, '<title></title>');
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193 ^ text.length;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}
