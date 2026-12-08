// Gera os índices de ícones (Lucide e Font Awesome Free) que o seletor do editor baixa sob demanda.
// Saída: public/icons/lucide.json e public/icons/fa.json (não vão para o git; são refeitos a cada build).
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const out = path.resolve(import.meta.dirname, '../public/icons');
fs.mkdirSync(out, { recursive: true });

// Só estes elementos e atributos de geometria entram (o mesmo que o documento aceita em `isSafeIconBody`).
const TAGS = new Set(['path', 'circle', 'rect', 'line', 'polyline', 'polygon', 'ellipse']);
const ATTRS = new Set(['d', 'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'width', 'height', 'points', 'transform']);
const SAFE_VALUE = /^[-0-9a-zA-Z .,+()]*$/;

const lucideDir = path.dirname(require.resolve('lucide-static/package.json'));
const nodes = JSON.parse(fs.readFileSync(path.join(lucideDir, 'icon-nodes.json'), 'utf8'));
const tags = JSON.parse(fs.readFileSync(path.join(lucideDir, 'tags.json'), 'utf8'));
const lucide = [];
for (const [name, children] of Object.entries(nodes)) {
  let body = '';
  for (const [tag, attrs] of children) {
    if (!TAGS.has(tag)) continue;
    const parts = Object.entries(attrs)
      .filter(([k, v]) => ATTRS.has(k) && SAFE_VALUE.test(String(v)))
      .map(([k, v]) => `${k}="${v}"`);
    body += `<${tag}${parts.length ? ' ' + parts.join(' ') : ''}/>`;
  }
  if (body) lucide.push([name, (tags[name] ?? []).join(' '), body]);
}
lucide.sort((a, b) => a[0].localeCompare(b[0]));
fs.writeFileSync(path.join(out, 'lucide.json'), JSON.stringify(lucide));

const faDir = path.dirname(require.resolve('@fortawesome/fontawesome-free/package.json'));
const fam = JSON.parse(fs.readFileSync(path.join(faDir, 'metadata/icon-families.json'), 'utf8'));
const fa = [];
for (const [name, meta] of Object.entries(fam)) {
  const free = new Set((meta.familyStylesByLicense?.free ?? []).filter((s) => s.family === 'classic').map((s) => s.style));
  for (const style of ['solid', 'regular', 'brands']) {
    const svg = meta.svgs?.classic?.[style];
    if (!free.has(style) || !svg || !SAFE_VALUE.test(svg.path)) continue;
    const terms = [meta.label, ...(meta.search?.terms ?? [])].join(' ');
    fa.push([name, terms, style, svg.width, svg.height, svg.path]);
  }
}
fa.sort((a, b) => a[0].localeCompare(b[0]) || a[2].localeCompare(b[2]));
fs.writeFileSync(path.join(out, 'fa.json'), JSON.stringify(fa));
console.log(`ícones: ${lucide.length} Lucide, ${fa.length} Font Awesome Free`);
