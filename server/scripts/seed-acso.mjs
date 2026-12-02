#!/usr/bin/env node
/**
 * Cria o cliente ACSO, o logotipo e os três templates (Billboard, Retângulo Médio e Mobile) a partir dos
 * arquivos de design da ACSO, usando a API do Framer. Os arquivos da ACSO não ficam no repositório.
 *
 * Uso: node server/scripts/seed-acso.mjs <url> <email> <senha> <pasta-com-os-arquivos> [--refazer]
 *   - a pasta pode ter subpastas (bill, rmd, mobile): os arquivos são achados pelo nome;
 *   - precisa de pelo menos uma fonte cadastrada (a Poppins Bold ou SemiBold é a preferida);
 *   - sem --refazer, template que já existe é mantido.
 */
import fs from 'node:fs';
import path from 'node:path';

const [baseArg, email, password, dir, flag] = process.argv.slice(2);
if (!baseArg || !email || !password || !dir) {
  console.error('Uso: node server/scripts/seed-acso.mjs <url> <email> <senha> <pasta> [--refazer]');
  process.exit(1);
}
const base = baseArg.replace(/\/$/, '');
const redo = flag === '--refazer';

// -- arquivos -------------------------------------------------------------------------------
const found = new Map();
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else found.set(e.name.toLowerCase(), p);
  }
})(dir);
const file = (name) => {
  const p = found.get(name.toLowerCase());
  if (!p) throw new Error(`Arquivo não encontrado na pasta: ${name}`);
  return p;
};

// -- API --------------------------------------------------------------------------------------
let cookie = '';
async function api(method, url, body) {
  const isForm = body instanceof FormData;
  const res = await fetch(base + url, {
    method,
    headers: { ...(cookie ? { cookie } : {}), ...(body && !isForm ? { 'content-type': 'application/json' } : {}) },
    body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
  });
  const setCookie = res.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];
  const text = await res.text();
  const json = text ? JSON.parse(text) : null;
  if (!res.ok) throw new Error(`${method} ${url}: ${json?.message ?? res.status}`);
  return json;
}
async function upload(url, fileName, extra = {}) {
  const form = new FormData();
  for (const [k, v] of Object.entries(extra)) form.set(k, v);
  const buf = fs.readFileSync(file(fileName));
  form.set('file', new Blob([buf], { type: fileName.endsWith('.png') ? 'image/png' : 'image/jpeg' }), path.basename(fileName));
  return api('POST', url, form);
}

// -- layout dos templates ---------------------------------------------------------------------
const ORANGE = '#eb7023';
const ease = 'ease-out';
const enter = (preset, durationMs, delayMs = 0) => ({ preset, durationMs, delayMs, easing: ease });
const exit = (preset, durationMs) => ({ preset, durationMs, delayMs: 0, easing: 'ease-in' });

const baseLayer = (id, name, box, extra) => ({
  id,
  name,
  visible: true,
  locked: false,
  rotation: 0,
  opacity: 1,
  slideId: 'slide-1',
  enter: null,
  exit: null,
  keyframes: [],
  templateSlot: null,
  ...box,
  ...extra,
});
const image = (id, name, assetId, box, extra = {}) =>
  baseLayer(id, name, box, { type: 'image', assetId, fit: 'fill', focus: { x: 0.5, y: 0.5 }, ...extra });
const text = (id, name, fontId, box, extra) =>
  baseLayer(id, name, box, {
    type: 'text', text: 'Prêmio Melhores do Ano da ACSO celebra empresas que movimentam a economia regional',
    fontId, fontWeight: 700, color: '#ffffff', letterSpacing: 0, animateBy: 'none', ...extra,
  });
const button = (id, name, fontId, box, extra) =>
  baseLayer(id, name, box, {
    type: 'button', label: 'CONFIRA', fontId, fontWeight: 700, textColor: '#ffffff', fill: ORANGE, ...extra,
  });

const FORMATS = [
  {
    id: 'billboard',
    title: 'ACSO — Billboard',
    assets: { bg: 'bill_fundo.png', hero: 'bill_foto_fundo.jpg', logo: 'bill_logo_acso.png' },
    build(a, fontId, W) {
      return {
        slides: [{ id: 'slide-1', name: 'Tela 1', startMs: 0, durationMs: 6500 }],
        loop: { mode: 'count', count: 2 },
        layers: [
          image('foto', 'Imagem principal', a.hero, { x: 595, y: 0, width: 375, height: 250 }, {
            fit: 'cover', templateSlot: 'hero-image', timing: { startMs: 0, endMs: 6500 }, enter: enter('slide-in-right', 700),
          }),
          image('fundo', 'Fundo', a.bg, { x: 0, y: 0, width: 970, height: 250 }, { timing: { startMs: 0, endMs: 6500 } }),
          image('logo', 'Logotipo', a.logo, { x: 62, y: 50, width: 151, height: 151 }, {
            fit: 'contain', templateSlot: 'logo', timing: { startMs: 0, endMs: 6500 }, enter: enter('fade-in', 600, 300),
          }),
          text('chamada', 'Chamada', fontId, { x: 268, y: 46, width: 292, height: 106 }, {
            fontSize: 22, lineHeight: 1.18, align: 'left', templateSlot: 'headline',
            timing: { startMs: 0, endMs: 6500 }, enter: enter('slide-in-left', 700, 600),
          }),
          button('cta', 'Botão', fontId, { x: 269, y: 164, width: 193, height: 41 }, {
            fontSize: 17, radius: 20.5, templateSlot: 'cta-text', timing: { startMs: 0, endMs: 6500 }, enter: enter('fade-in', 500, 1400),
          }),
        ],
      };
    },
  },
  {
    id: 'retangulo-medio',
    title: 'ACSO — Retângulo Médio',
    assets: { bg: 'rmd_fundo.png', hero: 'rmd_foto_fundo.jpg', logo: 'rmd_logo.png' },
    build(a, fontId) {
      return {
        slides: [{ id: 'slide-1', name: 'Tela 1', startMs: 0, durationMs: 6500 }],
        loop: { mode: 'count', count: 2 },
        layers: [
          image('foto', 'Imagem principal', a.hero, { x: 69, y: 0, width: 231, height: 250 }, {
            fit: 'cover', templateSlot: 'hero-image', timing: { startMs: 0, endMs: 6500 }, enter: enter('slide-in-right', 700),
          }),
          image('fundo', 'Fundo', a.bg, { x: 0, y: 0, width: 300, height: 250 }, { timing: { startMs: 0, endMs: 6500 } }),
          image('logo', 'Logotipo', a.logo, { x: 0, y: 0, width: 94, height: 93 }, {
            fit: 'contain', templateSlot: 'logo', timing: { startMs: 0, endMs: 6500 }, enter: enter('fade-in', 600, 300),
          }),
          text('chamada', 'Chamada', fontId, { x: 6, y: 100, width: 98, height: 88 }, {
            fontSize: 11.5, lineHeight: 1.2, align: 'left', templateSlot: 'headline',
            timing: { startMs: 0, endMs: 6500 }, enter: enter('slide-in-left', 700, 600),
          }),
          button('cta', 'Botão', fontId, { x: 5, y: 198, width: 194, height: 41 }, {
            fontSize: 18, radius: 20.5, templateSlot: 'cta-text', timing: { startMs: 0, endMs: 6500 }, enter: enter('fade-in', 500, 1400),
          }),
        ],
      };
    },
  },
  {
    id: 'mobile',
    title: 'ACSO — Mobile',
    assets: { bg: 'mobile_bg.jpg', logo: 'mobile_logo.png' },
    build(a, fontId) {
      const s = (id, name, startMs, durationMs) => ({ id, name, startMs, durationMs });
      return {
        // Pouco espaço: uma tela só com o logotipo, uma com a chamada e a última só com o botão.
        slides: [s('slide-1', 'Logotipo', 0, 1800), s('slide-2', 'Chamada', 1800, 3200), s('slide-3', 'Botão', 5000, 2000)],
        loop: { mode: 'count', count: 2 },
        layers: [
          image('fundo', 'Fundo', a.bg, { x: 0, y: 0, width: 320, height: 100 }, { slideId: null, timing: { startMs: 0, endMs: 7000 } }),
          image('logo', 'Logotipo', a.logo, { x: 118, y: 0, width: 85, height: 100 }, {
            fit: 'contain', templateSlot: 'logo', slideId: 'slide-1', timing: { startMs: 0, endMs: 1800 },
            enter: enter('fade-in', 500), exit: exit('fade-out', 300),
          }),
          text('chamada', 'Chamada', fontId, { x: 22, y: 20, width: 276, height: 62 }, {
            fontSize: 15, lineHeight: 1.2, align: 'center', templateSlot: 'headline', slideId: 'slide-2',
            timing: { startMs: 1800, endMs: 5000 }, enter: enter('fade-in', 500), exit: exit('fade-out', 300),
          }),
          button('cta', 'Botão', fontId, { x: 62, y: 28, width: 196, height: 45 }, {
            fontSize: 18, radius: 22.5, templateSlot: 'cta-text', slideId: 'slide-3',
            timing: { startMs: 5000, endMs: 7000 }, enter: enter('zoom-in', 500),
          }),
        ],
      };
    },
  },
];

// -- execução ---------------------------------------------------------------------------------
await api('POST', '/api/auth/login', { email, password });

const { clients } = await api('GET', '/api/clients');
let client = clients.find((c) => c.name.toLowerCase() === 'acso');
if (!client) client = (await api('POST', '/api/clients', { name: 'ACSO' })).client;
if (client.logos.length === 0) {
  await upload(`/api/clients/${client.id}/logos`, 'bill_logo_acso.png', { label: 'Principal' });
  console.log('Logotipo cadastrado para a ACSO.');
}

const { fonts } = await api('GET', '/api/fonts');
if (fonts.length === 0) throw new Error('Cadastre pelo menos uma fonte (menu Fontes) antes de criar os templates.');
const score = (f) => (/poppins/i.test(f.family) ? 100 : /montserrat/i.test(f.family) ? 50 : 0) + (f.italic ? -200 : 0) - Math.abs((f.weight || 400) - 700) / 10;
const font = [...fonts].sort((a, b) => score(b) - score(a))[0];
console.log(`Fonte dos textos: ${font.family} ${font.style}`);

const { projects: existing } = await api('GET', '/api/projects?scope=templates');
for (const fmt of FORMATS) {
  const old = existing.find((t) => t.clientId === client.id && t.formatId === fmt.id);
  if (old && !redo) {
    console.log(`${fmt.title}: já existe (use --refazer para recriar).`);
    continue;
  }
  if (old) await api('DELETE', `/api/projects/${old.id}`);

  const created = await api('POST', '/api/projects', {
    name: fmt.title, media: 'divulgacao', isTemplate: true, clientId: client.id, kind: 'basic', formatId: fmt.id,
  });
  const { project, document } = created;
  const assets = {};
  for (const [key, name] of Object.entries(fmt.assets)) {
    const r = await upload(`/api/projects/${project.id}/assets`, name);
    assets[key] = r.assetId;
    document.assets[r.assetId] = r.asset;
  }
  const built = fmt.build(assets, font.id);
  document.slides = built.slides;
  document.loop = built.loop;
  document.layers = built.layers;
  document.canvas.background = '#0b3a8a';
  await api('PUT', `/api/projects/${project.id}`, { version: project.version, document });
  console.log(`${fmt.title}: criado.`);
}
console.log('Pronto. Abra o menu Templates para conferir e ajustar no editor.');
