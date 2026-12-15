import fs from 'node:fs/promises';
import path from 'node:path';
import { unzipSync } from 'fflate';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { makeTestFont, multipart, setupEnv, TEST_DATABASE_URL, userSession, type TestEnv } from './helpers.js';

describe.skipIf(!TEST_DATABASE_URL)('templates e campanhas (precisa de TEST_DATABASE_URL)', () => {
  let env: TestEnv;

  beforeAll(async () => {
    env = await setupEnv();
  });
  afterAll(async () => {
    await env.close();
  });
  beforeEach(async () => {
    await env.pool.query('TRUNCATE users, projects, fonts, audit_log, template_packs RESTART IDENTITY CASCADE');
    for (const dir of ['logos', 'assets', 'fonts']) await fs.rm(path.join(env.dataDir, dir), { recursive: true, force: true });
  });

  const call = (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, cookie: string, payload?: unknown) =>
    env.app.inject({ method, url, payload: payload as object, headers: { cookie } });

  async function upload(cookie: string, method: 'POST' | 'PUT', url: string, fields: Record<string, string>, file?: { name: string; data: Buffer; field?: string } | { name: string; data: Buffer; field?: string }[]) {
    const { payload, headers } = multipart(fields, file);
    return env.app.inject({ method, url, payload, headers: { ...headers, cookie } });
  }

  const png = (w: number, h: number, r = 200) =>
    sharp({ create: { width: w, height: h, channels: 4, background: { r, g: 60, b: 90, alpha: 1 } } }).png().toBuffer();
  const jpg = (w: number, h: number) =>
    sharp({ create: { width: w, height: h, channels: 3, background: { r: 20, g: 80, b: 160 } } }).jpeg({ quality: 85 }).toBuffer();

  const layer = (id: string, extra: Record<string, unknown>) => ({
    id,
    name: id,
    visible: true,
    locked: false,
    x: 0,
    y: 0,
    width: 100,
    height: 50,
    rotation: 0,
    opacity: 1,
    slideId: 'slide-1',
    timing: { startMs: 0, endMs: 3000 },
    enter: null,
    exit: null,
    keyframes: [],
    templateSlot: null,
    ...extra,
  });

  const HERO_FRAMING = { x: 0.3, y: 0.6, zoom: 1.4 };

  /** Documento de template de um formato: imagem principal e logotipo (placeholders), chamada, botão que acompanha o texto e fundo fixo. */
  async function fillTemplate(designer: string, projectId: string, fontId: string, opts: { hero?: boolean; headlineHeight?: number } = {}) {
    const got = (await call('GET', `/api/projects/${projectId}`, designer)).json();
    const { project, document } = got;
    const send = async (name: string, data: Buffer) => {
      const r = await upload(designer, 'POST', `/api/projects/${projectId}/assets`, {}, { name, data });
      expect(r.statusCode).toBe(201);
      document.assets[r.json().assetId] = r.json().asset;
      return r.json().assetId as string;
    };
    const w = document.canvas.width as number;
    const h = document.canvas.height as number;
    const bg = await send('fundo.png', await png(w, h, 10));
    const hero = await send('plch_imagem_destaque_alta.jpg', await jpg(300, 200));
    const logo = await send('plch_logotipo.png', await png(60, 60, 255));
    document.layers = [
      layer('fundo', { type: 'image', assetId: bg, fit: 'fill', focus: { x: 0.5, y: 0.5 }, width: w, height: h }),
      ...(opts.hero === false
        ? []
        : [layer('foto', { type: 'image', assetId: hero, fit: 'cover', focus: { x: HERO_FRAMING.x, y: HERO_FRAMING.y }, zoom: HERO_FRAMING.zoom, templateSlot: 'hero-image', x: w / 2, width: w / 2, height: h })]),
      layer('logo', { type: 'image', assetId: logo, fit: 'contain', focus: { x: 0.5, y: 0.5 }, templateSlot: 'logo', x: 10, y: 10, width: 60, height: 60 }),
      layer('chamada', {
        type: 'text', text: 'Conheça', fontId, fontSize: 8, fontWeight: 400, color: '#ffffff', lineHeight: 1.2, letterSpacing: 0,
        align: 'left', animateBy: 'none', templateSlot: 'headline', x: 80, y: 5, width: Math.min(200, w - 90), height: opts.headlineHeight ?? 40,
      }),
      layer('cta', {
        type: 'button', label: 'Quero', fontId, fontSize: 8, fontWeight: 400, textColor: '#ffffff', fill: '#ff6600', radius: 8,
        templateSlot: 'cta-text', autoWidth: true, paddingX: 8, x: 100, y: h - 40, width: 100, height: 30,
      }),
    ];
    const saved = await call('PUT', `/api/projects/${projectId}`, designer, { version: project.version, document });
    expect(saved.statusCode).toBe(200);
    return saved.json();
  }

  async function makePack(designer: string, fontId: string, name = 'Pacote Teste') {
    const created = await call('POST', '/api/template-packs', designer, { name });
    expect(created.statusCode).toBe(201);
    const pack = created.json().pack;
    for (const f of pack.formats) await fillTemplate(designer, f.projectId, fontId);
    return pack.id as string;
  }

  async function makeAvulso(designer: string, fontId: string, name = 'Avulso Teste') {
    const created = await call('POST', '/api/projects', designer, { name, media: 'avulsa', isTemplate: true, kind: 'basic', formatId: 'custom', width: 600, height: 300 });
    expect(created.statusCode).toBe(201);
    await fillTemplate(designer, created.json().project.id, fontId);
    return created.json().project.id as string;
  }

  async function setup() {
    const designer = await userSession(env, 'designer');
    const operacional = await userSession(env, 'operacional');
    const atendimento = await userSession(env, 'atendimento');
    const font = await upload(designer, 'POST', '/api/fonts', { licenseConfirmed: 'true' }, { name: 'f.otf', data: makeTestFont('Fonte Campanha') });
    expect(font.statusCode).toBe(201);
    const fontId = font.json().font.id as string;
    const clientId = (await call('POST', '/api/clients', designer, { name: 'ACSO' })).json().client.id as string;
    const logoUp = await upload(designer, 'POST', `/api/clients/${clientId}/logos`, { label: 'Principal' }, { name: 'logo.png', data: await png(150, 150) });
    expect(logoUp.statusCode).toBe(201);
    return { designer, operacional, atendimento, fontId, clientId, logoId: logoUp.json().logo.id as string };
  }

  const FIELDS = { headline: 'AAA AAA AAA', ctaText: 'AAAA' };

  async function newCampaign(cookie: string, clientId: string, logoId: string, template: Record<string, unknown>, payload: Record<string, unknown> = {}, hero: { w: number; h: number } | null = { w: 800, h: 400 }) {
    return upload(
      cookie,
      'POST',
      '/api/campaigns',
      { payload: JSON.stringify({ name: 'Prêmio Melhores do Ano', clientId, logoId, ...FIELDS, ...template, ...payload }) },
      hero ? { name: 'foto.jpg', data: await jpg(hero.w, hero.h), field: 'hero' } : undefined,
    );
  }

  const docOf = async (cookie: string, id: string) => (await call('GET', `/api/projects/${id}`, cookie)).json().document;
  const byId = (doc: { layers: { id: string }[] }) => Object.fromEntries(doc.layers.map((l) => [l.id, l])) as Record<string, any>;

  describe('clientes nos projetos e templates', () => {
    it('projeto criado com clientId usa o nome do cadastro e acompanha renomeações', async () => {
      const { designer, clientId } = await setup();
      const created = await call('POST', '/api/projects', designer, { name: 'P', clientId, subject: 'X', kind: 'basic', formatId: 'billboard' });
      expect(created.statusCode).toBe(201);
      expect(created.json().project).toMatchObject({ client: 'ACSO', clientId });

      expect((await call('PATCH', `/api/clients/${clientId}`, designer, { name: 'ACSO Brasil' })).statusCode).toBe(200);
      const list = await call('GET', '/api/projects', designer);
      expect(list.json().projects[0].client).toBe('ACSO Brasil');
    });

    it('cliente é opcional; cliente inexistente é recusado; template é genérico', async () => {
      const { designer, clientId } = await setup();
      const semCliente = await call('POST', '/api/projects', designer, { name: 'P', subject: 'X', kind: 'basic', formatId: 'billboard' });
      expect(semCliente.statusCode).toBe(201);
      expect(semCliente.json().project).toMatchObject({ client: null, clientId: null });
      expect((await call('POST', '/api/projects', designer, { name: 'P', clientId: '00000000-0000-4000-8000-000000000000', subject: 'X', kind: 'basic', formatId: 'billboard' })).statusCode).toBe(400);
      const t = await call('POST', '/api/projects', designer, { name: 'T', media: 'avulsa', isTemplate: true, kind: 'basic', formatId: 'billboard' });
      expect(t.statusCode).toBe(201);
      expect(t.json().project).toMatchObject({ isTemplate: true, client: null, clientId: null, subject: null, packId: null });
      expect(t.json().project.templateInfo.complete).toBe(false);
      // cliente e assunto não entram no template
      expect((await call('POST', '/api/projects', designer, { name: 'T', media: 'avulsa', isTemplate: true, clientId, kind: 'basic', formatId: 'billboard' })).statusCode).toBe(400);
      expect((await call('POST', '/api/projects', designer, { name: 'T', media: 'avulsa', isTemplate: true, subject: 'X', kind: 'basic', formatId: 'billboard' })).statusCode).toBe(400);
    });

    it('duplica pacote e template avulso com novo nome, documentos e imagens; a cópia é independente', async () => {
      const { designer, operacional, fontId, clientId, logoId } = await setup();
      const packId = await makePack(designer, fontId);
      const original = (await call('GET', `/api/template-packs/${packId}`, designer)).json().pack;

      // quem não é Designer/Admin não duplica; nome é obrigatório; id inexistente dá 404
      expect((await call('POST', `/api/template-packs/${packId}/duplicate`, operacional, { name: 'Cópia' })).statusCode).toBe(403);
      expect((await call('POST', `/api/template-packs/${packId}/duplicate`, designer, { name: '  ' })).statusCode).toBe(400);
      expect((await call('POST', '/api/template-packs/00000000-0000-4000-8000-000000000000/duplicate', designer, { name: 'X' })).statusCode).toBe(404);

      const dup = await call('POST', `/api/template-packs/${packId}/duplicate`, designer, { name: 'Pacote Novo' });
      expect(dup.statusCode).toBe(201);
      const copy = dup.json().pack;
      expect(copy.id).not.toBe(packId);
      expect(copy).toMatchObject({ name: 'Pacote Novo', status: { complete: true } });
      expect(copy.formats.map((f: { formatId: string }) => f.formatId)).toEqual(original.formats.map((f: { formatId: string }) => f.formatId));
      for (const f of copy.formats) {
        expect(original.formats.some((o: { projectId: string }) => o.projectId === f.projectId)).toBe(false);
        const o = original.formats.find((x: { formatId: string }) => x.formatId === f.formatId);
        const a = await call('GET', `/api/projects/${o.projectId}`, designer);
        const b = await call('GET', `/api/projects/${f.projectId}`, designer);
        expect(b.json().project).toMatchObject({ isTemplate: true, packId: copy.id, version: 1 });
        expect(b.json().project.name).toMatch(/^Pacote Novo — /);
        expect(b.json().document).toEqual(a.json().document);
        expect(await fs.readdir(path.join(env.dataDir, 'assets', f.projectId))).toEqual(await fs.readdir(path.join(env.dataDir, 'assets', o.projectId)));
      }
      // o original continua intacto e os dois pacotes aparecem na lista
      expect((await call('GET', '/api/templates', designer)).json().packs.map((p: { name: string }) => p.name).sort()).toEqual(['Pacote Novo', 'Pacote Teste']);

      // apagar o original não afeta a cópia: ela ainda gera criativos
      expect((await call('DELETE', `/api/template-packs/${packId}`, designer)).statusCode).toBe(204);
      expect((await newCampaign(operacional, clientId, logoId, { packId: copy.id })).statusCode).toBe(201);

      // avulso
      const avulsoId = await makeAvulso(designer, fontId, 'Avulso Base');
      expect((await call('POST', `/api/templates/${avulsoId}/duplicate`, operacional, { name: 'X' })).statusCode).toBe(403);
      expect((await call('POST', `/api/templates/${avulsoId}/duplicate`, designer, {})).statusCode).toBe(400);
      expect((await call('POST', `/api/templates/${copy.formats[0].projectId}/duplicate`, designer, { name: 'X' })).statusCode).toBe(404); // formato de pacote não é avulso
      const adup = await call('POST', `/api/templates/${avulsoId}/duplicate`, designer, { name: 'Avulso Cópia' });
      expect(adup.statusCode).toBe(201);
      expect(adup.json().template).toMatchObject({ name: 'Avulso Cópia', complete: true, width: 600, height: 300 });
      const newId = adup.json().template.id as string;
      expect((await docOf(designer, newId))).toEqual(await docOf(designer, avulsoId));
      expect(await fs.readdir(path.join(env.dataDir, 'assets', newId))).toEqual(await fs.readdir(path.join(env.dataDir, 'assets', avulsoId)));
      expect((await newCampaign(operacional, clientId, logoId, { templateId: newId }, { subject: 'Teste' })).statusCode).toBe(201);
    });

    it('só Designer/Admin criam templates; o de divulgação só nasce em pacote', async () => {
      const { designer, operacional } = await setup();
      const body = { name: 'T', media: 'avulsa', isTemplate: true, kind: 'basic', formatId: 'billboard' };
      expect((await call('POST', '/api/projects', operacional, body)).statusCode).toBe(403);
      expect((await call('POST', '/api/template-packs', operacional, { name: 'P' })).statusCode).toBe(403);
      expect((await call('POST', '/api/projects', designer, { ...body, media: 'divulgacao' })).statusCode).toBe(400);
      expect((await call('POST', '/api/template-packs', designer, { name: '' })).statusCode).toBe(400);
    });

    it('templates avulsos ficam separados dos projetos; o designer exclui o próprio template', async () => {
      const { designer, fontId, clientId } = await setup();
      const templateId = await makeAvulso(designer, fontId);
      await call('POST', '/api/projects', designer, { name: 'Solto', clientId, subject: 'X', kind: 'basic', formatId: 'billboard' });

      expect((await call('GET', '/api/projects', designer)).json().projects.map((p: { name: string }) => p.name)).toEqual(['Solto']);
      expect((await call('GET', '/api/projects?scope=templates', designer)).json().projects.map((p: { id: string }) => p.id)).toEqual([templateId]);

      expect((await call('DELETE', `/api/projects/${templateId}`, designer)).statusCode).toBe(204);
      const solto = (await call('GET', '/api/projects', designer)).json().projects[0].id;
      expect((await call('DELETE', `/api/projects/${solto}`, designer)).statusCode).toBe(403);
    });
  });

  describe('pacotes de template', () => {
    it('nasce com os 3 formatos como rascunho e vai ficando completo conforme os formatos são salvos', async () => {
      const { designer, operacional, fontId } = await setup();
      const created = (await call('POST', '/api/template-packs', designer, { name: 'Pacote' })).json().pack;
      expect(created.formats.map((f: { formatId: string }) => f.formatId)).toEqual(['billboard', 'retangulo-medio', 'mobile']);
      expect(created.status).toMatchObject({ complete: false, label: 'Falta os 3 formatos e imagem de chamada' });

      const [bill, rmd, mobile] = created.formats;
      await fillTemplate(designer, bill.projectId, fontId);
      let pack = (await call('GET', `/api/template-packs/${created.id}`, designer)).json().pack;
      expect(pack.status.label).toBe('Falta Retângulo Médio e Mobile');
      await fillTemplate(designer, rmd.projectId, fontId);
      await fillTemplate(designer, mobile.projectId, fontId);
      pack = (await call('GET', `/api/template-packs/${created.id}`, designer)).json().pack;
      expect(pack.status).toMatchObject({ complete: true, label: 'Completo' });
      expect(pack.formats.every((f: { complete: boolean }) => f.complete)).toBe(true);

      // Rascunhos não aparecem para quem cria banners; completos sim.
      const draft = (await call('POST', '/api/template-packs', designer, { name: 'Rascunho' })).json().pack;
      const all = (await call('GET', '/api/templates', designer)).json();
      expect(all.packs.map((p: { id: string }) => p.id).sort()).toEqual([created.id, draft.id].sort());
      const usable = (await call('GET', '/api/templates?usable=1', operacional)).json();
      expect(usable.packs.map((p: { id: string }) => p.id)).toEqual([created.id]);
    });

    it('chamada de 80 caracteres que não cabe na caixa deixa o formato incompleto; imagem principal basta em um formato', async () => {
      const { designer, fontId } = await setup();
      const pack = (await call('POST', '/api/template-packs', designer, { name: 'Pacote' })).json().pack;
      const [bill, rmd, mobile] = pack.formats;
      const tight = await fillTemplate(designer, bill.projectId, fontId, { headlineHeight: 5 });
      expect(tight.project.templateInfo.complete).toBe(false);
      expect(tight.project.templateInfo.issues.join(' ')).toMatch(/80 caracteres/);

      await fillTemplate(designer, bill.projectId, fontId); // refeito, agora cabe
      await fillTemplate(designer, rmd.projectId, fontId, { hero: false });
      await fillTemplate(designer, mobile.projectId, fontId, { hero: false });
      const done = (await call('GET', `/api/template-packs/${pack.id}`, designer)).json().pack;
      expect(done.status.complete).toBe(true);
    });

    it('renomear e excluir o pacote leva os 3 templates junto', async () => {
      const { designer, fontId } = await setup();
      const id = await makePack(designer, fontId, 'Nome antigo');
      const renamed = (await call('PUT', `/api/template-packs/${id}`, designer, { name: 'Nome novo' })).json().pack;
      expect(renamed.name).toBe('Nome novo');
      const names = (await env.pool.query('SELECT name FROM projects WHERE pack_id = $1 ORDER BY name', [id])).rows.map((r) => r.name);
      expect(names).toEqual(['Nome novo — Billboard', 'Nome novo — Mobile', 'Nome novo — Retângulo Médio']);

      const ids = (await env.pool.query('SELECT id FROM projects WHERE pack_id = $1', [id])).rows.map((r) => r.id);
      expect((await call('DELETE', `/api/template-packs/${id}`, designer)).statusCode).toBe(204);
      expect((await env.pool.query('SELECT count(*)::int AS n FROM projects WHERE pack_id = $1', [id])).rows[0].n).toBe(0);
      for (const pid of ids) await expect(fs.access(path.join(env.dataDir, 'assets', pid))).rejects.toThrow();
      expect((await call('GET', `/api/template-packs/${id}`, designer)).statusCode).toBe(404);
    });
  });

  describe('Criativos Rápidos (campanhas)', () => {
    it('pacote: gera os três banners com os campos preenchidos, o enquadramento do template e o botão pelo texto', async () => {
      const { operacional, designer, fontId, clientId, logoId } = await setup();
      const packId = await makePack(designer, fontId);
      const res = await newCampaign(operacional, clientId, logoId, { packId });
      expect(res.statusCode).toBe(201);
      const body = res.json();
      expect(body.creatives.map((c: { formatId: string }) => c.formatId)).toEqual(['billboard', 'retangulo-medio', 'mobile']);
      expect(body.campaign).toMatchObject({ name: 'Prêmio Melhores do Ano', media: 'divulgacao', clientName: 'ACSO', packId, templateName: 'Pacote Teste' });
      for (const c of body.creatives) {
        expect(c.report.ok).toBe(true);
        expect(c.report.overBudget).toBe(false);
        expect(c.report.zipName).toMatch(/^mdivul_(bill|rmd|mobile)_acso_\d{6}$/);
      }

      const doc = await docOf(designer, body.creatives[0].id);
      const layers = byId(doc);
      expect(layers.chamada.text).toBe('AAA AAA AAA');
      expect(layers.cta.label).toBe('AAAA');
      // 4 letras de 4,8 px + 2 x 8 de espaço = 35,2 px (arredondado para cima), crescendo para os dois lados a partir do centro (150)
      expect(layers.cta.width).toBe(36);
      expect(layers.cta.x).toBeCloseTo(150 - 36 / 2, 1);
      expect(doc.assets[layers.logo.assetId].width).toBe(150);
      expect(doc.assets[layers.foto.assetId].width).toBe(800);
      expect(doc.assets[layers.fundo.assetId].fileName).toBe('fundo.png');
      // sem escolha do usuário vale o enquadramento do template
      expect(layers.foto).toMatchObject({ fit: 'cover', focus: { x: HERO_FRAMING.x, y: HERO_FRAMING.y }, zoom: HERO_FRAMING.zoom });
      // os placeholders do template não vão para o criativo (nem no documento, nem no disco)
      expect(Object.values(doc.assets).map((a: any) => a.fileName).sort()).toEqual(['foto.jpg', 'fundo.png', 'logo.png']);
      const files = await fs.readdir(path.join(env.dataDir, 'assets', body.creatives[0].id));
      expect(files).toHaveLength(3);

      expect((await call('GET', '/api/projects', designer)).json().projects).toHaveLength(0);
    });

    it('versão do logotipo: colorido, preto ou branco; versão inexistente é recusada; dá para trocar depois', async () => {
      const { operacional, designer, fontId, clientId, logoId: opaqueLogoId } = await setup();
      const packId = await makePack(designer, fontId);
      const transparent = await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="150" height="150"><circle cx="75" cy="75" r="60" fill="#c0392b"/></svg>')).png().toBuffer();
      const up = await upload(designer, 'POST', `/api/clients/${clientId}/logos`, { label: 'Vazado' }, { name: 'vazado.png', data: transparent });
      expect(up.json().autoVariants).toBe(true);
      const logoId = up.json().logo.id as string;

      const centre = async (projectId: string, assetId: string) => {
        const file = await call('GET', `/api/projects/${projectId}/assets/${assetId}`, designer);
        const { data, info } = await sharp(file.rawPayload).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
        const i = (Math.floor(info.height / 2) * info.width + Math.floor(info.width / 2)) * 4;
        return [data[i], data[i + 1], data[i + 2]];
      };

      // sem informar a versão vale o colorido
      const plain = (await newCampaign(operacional, clientId, logoId, { packId })).json();
      expect(plain.campaign.fields.logo).toMatchObject({ logoId, variant: 'color' });
      const plainDoc = await docOf(designer, plain.creatives[0].id);
      expect(await centre(plain.creatives[0].id, byId(plainDoc).logo.assetId)).toEqual([0xc0, 0x39, 0x2b]);

      const black = await newCampaign(operacional, clientId, logoId, { packId }, { logoVariant: 'black' });
      expect(black.statusCode).toBe(201);
      expect(black.json().campaign.fields.logo).toMatchObject({ logoId, variant: 'black' });
      for (const c of black.json().creatives) {
        const d = await docOf(designer, c.id);
        expect(await centre(c.id, byId(d).logo.assetId)).toEqual([0, 0, 0]);
      }

      // logotipo opaco (sem versões): só o colorido existe
      const missing = await newCampaign(operacional, clientId, opaqueLogoId, { packId }, { logoVariant: 'white' });
      expect(missing.statusCode).toBe(400);
      expect(missing.json().message).toMatch(/versão branco/);
      expect((await newCampaign(operacional, clientId, logoId, { packId }, { logoVariant: 'roxo' })).statusCode).toBe(400);

      // troca de versão na edição: os banners recebem o novo logotipo
      const id = black.json().campaign.id as string;
      const swap = await upload(operacional, 'PUT', `/api/campaigns/${id}`, { payload: JSON.stringify({ logoVariant: 'white' }) });
      expect(swap.statusCode).toBe(200);
      expect(swap.json().campaign.fields.logo).toMatchObject({ logoId, variant: 'white' });
      for (const c of swap.json().creatives) {
        const d = await docOf(designer, c.id);
        expect(await centre(c.id, byId(d).logo.assetId)).toEqual([255, 255, 255]);
      }
      expect((await upload(operacional, 'PUT', `/api/campaigns/${id}`, { payload: JSON.stringify({ logoVariant: 'white', logoId: opaqueLogoId }) })).statusCode).toBe(400);
    });

    it('logotipo e imagem de chamada próprios por formato: só aquele formato muda; trocas gerais respeitam; dá para voltar ao da campanha', async () => {
      const { operacional, designer, fontId, clientId, logoId } = await setup();
      const packId = await makePack(designer, fontId);
      const transparent = await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="150" height="150"><circle cx="75" cy="75" r="60" fill="#c0392b"/></svg>')).png().toBuffer();
      const up = await upload(designer, 'POST', `/api/clients/${clientId}/logos`, { label: 'Vazado' }, { name: 'vazado.png', data: transparent });
      const otherLogo = up.json().logo.id as string;

      const centre = async (projectId: string, assetId: string) => {
        const file = await call('GET', `/api/projects/${projectId}/assets/${assetId}`, designer);
        const { data, info } = await sharp(file.rawPayload).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
        const i = (Math.floor(info.height / 2) * info.width + Math.floor(info.width / 2)) * 4;
        return [data[i], data[i + 1], data[i + 2]];
      };
      const heroName = async (projectId: string) => {
        const d = await docOf(designer, projectId);
        return d.assets[byId(d).foto.assetId].fileName as string;
      };
      const logoColor = async (projectId: string) => centre(projectId, byId(await docOf(designer, projectId)).logo.assetId);

      const hero2 = { name: 'mobile.jpg', data: await jpg(900, 1200), field: 'hero:mobile' };
      const res = await upload(
        operacional,
        'POST',
        '/api/campaigns',
        { payload: JSON.stringify({ name: 'Campanha', clientId, logoId: otherLogo, ...FIELDS, packId, formatLogo: { mobile: { logoId: otherLogo, variant: 'white' }, naoexiste: { logoId: otherLogo, variant: 'white' } } }) },
        [{ name: 'foto.jpg', data: await jpg(800, 600), field: 'hero' }, hero2],
      );
      expect(res.statusCode).toBe(201);
      const body = res.json();
      const id = body.campaign.id as string;
      const [bill, rmd, mobile] = body.creatives.map((c: { id: string }) => c.id) as string[];
      expect(body.campaign.fields.formatLogo).toEqual({ mobile: { logoId: otherLogo, variant: 'white' } });
      expect(body.campaign.fields.formatHero.mobile).toMatchObject({ fileName: 'mobile.jpg', width: 900, height: 1200 });
      expect(Object.keys(body.campaign.fields.formatHero)).toEqual(['mobile']);

      // só o Mobile usa o logotipo branco e a foto própria; os outros ficam com os da campanha
      expect(await heroName(bill)).toBe('foto.jpg');
      expect(await heroName(rmd)).toBe('foto.jpg');
      expect(await heroName(mobile)).toBe('mobile.jpg');
      expect(await logoColor(mobile)).toEqual([255, 255, 255]);
      expect(await logoColor(bill)).not.toEqual([255, 255, 255]);
      // o ZIP do Mobile leva a imagem própria
      expect(body.creatives[2].report.ok).toBe(true);

      // troca geral de foto e de versão do logotipo: o Mobile mantém os seus
      const general = await upload(
        operacional,
        'PUT',
        `/api/campaigns/${id}`,
        { payload: JSON.stringify({ logoVariant: 'black' }) },
        { name: 'nova.jpg', data: await jpg(820, 640), field: 'hero' },
      );
      expect(general.statusCode).toBe(200);
      expect(await heroName(bill)).toBe('nova.jpg');
      expect(await heroName(rmd)).toBe('nova.jpg');
      expect(await heroName(mobile)).toBe('mobile.jpg');
      expect(await logoColor(mobile)).toEqual([255, 255, 255]);
      expect(await logoColor(bill)).toEqual([0, 0, 0]);

      // troca só no Retângulo: logotipo e foto próprios
      const own = await upload(
        operacional,
        'PUT',
        `/api/campaigns/${id}`,
        { payload: JSON.stringify({ formatLogo: { 'retangulo-medio': { logoId, variant: 'color' } } }) },
        { name: 'rmd.jpg', data: await jpg(700, 700), field: 'hero:retangulo-medio' },
      );
      expect(own.statusCode).toBe(200);
      expect(await heroName(rmd)).toBe('rmd.jpg');
      expect(await logoColor(rmd)).toEqual([200, 60, 90]);
      expect(await heroName(bill)).toBe('nova.jpg');
      expect(own.json().campaign.fields.formatLogo['retangulo-medio']).toMatchObject({ logoId, variant: 'color' });

      // voltar ao da campanha: o Mobile e o Retângulo retomam a foto e o logotipo gerais
      const back = await upload(operacional, 'PUT', `/api/campaigns/${id}`, {
        payload: JSON.stringify({ formatLogo: { mobile: null, 'retangulo-medio': null }, formatHeroReset: ['mobile', 'retangulo-medio'] }),
      });
      expect(back.statusCode).toBe(200);
      expect(back.json().campaign.fields.formatLogo).toEqual({});
      expect(back.json().campaign.fields.formatHero).toEqual({});
      for (const pid of [rmd, mobile]) {
        expect(await heroName(pid)).toBe('nova.jpg');
        expect(await logoColor(pid)).toEqual([0, 0, 0]);
      }
      // os ZIPs continuam saindo
      for (const c of back.json().creatives) expect(c.report.ok).toBe(true);

      // imagem própria pequena demais ou logotipo de outro cliente são recusados
      const small = await upload(operacional, 'PUT', `/api/campaigns/${id}`, { payload: '{}' }, { name: 'p.jpg', data: await jpg(100, 100), field: 'hero:mobile' });
      expect(small.statusCode).toBe(422);
      const otherClient = (await call('POST', '/api/clients', designer, { name: 'Outro' })).json().client.id as string;
      const foreign = (await upload(designer, 'POST', `/api/clients/${otherClient}/logos`, { label: 'X' }, { name: 'x.png', data: await png(150, 150) })).json().logo.id as string;
      expect((await upload(operacional, 'PUT', `/api/campaigns/${id}`, { payload: JSON.stringify({ formatLogo: { mobile: { logoId: foreign, variant: 'color' } } }) })).statusCode).toBe(400);
    });

    it('borda interna por formato: padrão, personalizada ou nenhuma; volta à do template; vai no HTML do ZIP', async () => {
      const { operacional, designer, fontId, clientId, logoId } = await setup();
      const packId = await makePack(designer, fontId);
      const res = await newCampaign(operacional, clientId, logoId, { packId }, { border: { mobile: { mode: 'custom', width: 4, color: '#ff0000' }, billboard: { mode: 'default' }, naoexiste: { mode: 'default' } } });
      expect(res.statusCode).toBe(201);
      const body = res.json();
      const id = body.campaign.id as string;
      const [bill, rmd, mobile] = body.creatives.map((c: { id: string }) => c.id) as string[];
      expect(Object.keys(body.campaign.fields.border).sort()).toEqual(['billboard', 'mobile']);
      expect((await docOf(designer, bill)).canvas.border).toEqual({ mode: 'default' });
      expect((await docOf(designer, rmd)).canvas.border).toBeUndefined();
      expect((await docOf(designer, mobile)).canvas.border).toEqual({ mode: 'custom', width: 4, color: '#ff0000' });

      const zipHtml = async (pid: string) => {
        const r = await call('GET', `/api/campaigns/${id}/creatives/${pid}/preview/index.html`, designer);
        return r.body;
      };
      expect(await zipHtml(mobile)).toContain('border:4px solid #ff0000');
      expect(await zipHtml(bill)).toContain('border:1px solid #8c8c8c');
      expect(await zipHtml(rmd)).not.toContain('class="bd"');

      // troca: o Retângulo ganha borda, o Mobile fica sem borda e o Billboard volta à do template (que não tem)
      const put = await upload(operacional, 'PUT', `/api/campaigns/${id}`, {
        payload: JSON.stringify({ border: { 'retangulo-medio': { mode: 'custom', width: 2, color: '#00ff00' }, mobile: { mode: 'none' }, billboard: null } }),
      });
      expect(put.statusCode).toBe(200);
      expect((await docOf(designer, rmd)).canvas.border).toEqual({ mode: 'custom', width: 2, color: '#00ff00' });
      expect((await docOf(designer, mobile)).canvas.border).toBeUndefined();
      expect((await docOf(designer, bill)).canvas.border).toBeUndefined();
      expect(put.json().campaign.fields.border).toEqual({ 'retangulo-medio': { mode: 'custom', width: 2, color: '#00ff00' }, mobile: { mode: 'none' } });

      // cor inválida e largura fora do limite são recusadas
      expect((await upload(operacional, 'PUT', `/api/campaigns/${id}`, { payload: JSON.stringify({ border: { mobile: { mode: 'custom', width: 80, color: '#ff0000' } } }) })).statusCode).toBe(400);
      expect((await upload(operacional, 'PUT', `/api/campaigns/${id}`, { payload: JSON.stringify({ border: { mobile: { mode: 'custom', width: 2, color: 'vermelho' } } }) })).statusCode).toBe(400);
    });

    it('lista corrida de banners: só o administrador vê; criativos e animações, com filtro, busca e paginação', async () => {
      const { operacional, designer, atendimento, fontId, clientId, logoId } = await setup();
      const admin = await userSession(env, 'admin');
      const packId = await makePack(designer, fontId);
      expect((await newCampaign(operacional, clientId, logoId, { packId })).statusCode).toBe(201); // 3 criativos
      const anim = await call('POST', '/api/projects', designer, { name: 'Animação Solta', subject: 'Sem cliente', kind: 'basic', formatId: 'billboard' });
      expect(anim.statusCode).toBe(201);

      for (const cookie of [designer, operacional, atendimento]) expect((await call('GET', '/api/system/banners', cookie)).statusCode).toBe(403);

      const all = (await call('GET', '/api/system/banners', admin)).json();
      expect(all.total).toBe(4); // templates não entram
      expect(all.banners[0]).toMatchObject({ name: 'Animação Solta', origin: 'animacao', client: null, campaignId: null });
      const creative = all.banners.find((b: { origin: string }) => b.origin === 'criativo');
      expect(creative).toMatchObject({ client: 'ACSO', campaignName: 'Prêmio Melhores do Ano', media: 'divulgacao' });
      expect(creative.createdBy).toBeTruthy();

      // Ordenação por coluna (no servidor, para valer em todas as páginas). Sem cliente vai sempre para o fim.
      const names = async (query: string) => (await call('GET', `/api/system/banners?${query}`, admin)).json().banners.map((b: { name: string }) => b.name);
      const byName = await names('sort=name&dir=asc');
      expect(byName).toEqual([...byName].sort((a: string, b: string) => a.localeCompare(b, 'pt-BR', { sensitivity: 'base' })));
      expect(await names('sort=name&dir=desc')).toEqual([...byName].reverse());
      const byClient = (await call('GET', '/api/system/banners?sort=client&dir=asc', admin)).json().banners;
      expect(byClient[byClient.length - 1].client).toBeNull();
      expect((await call('GET', '/api/system/banners?sort=client&dir=desc', admin)).json().banners.at(-1).client).toBeNull();
      expect((await call('GET', '/api/system/banners?sort=format&dir=asc', admin)).statusCode).toBe(200);
      expect((await call('GET', '/api/system/banners?sort=password', admin)).statusCode).toBe(400);
      expect((await call('GET', '/api/system/banners?sort=name;drop', admin)).statusCode).toBe(400);

      expect((await call('GET', '/api/system/banners?origin=criativo', admin)).json().total).toBe(3);
      expect((await call('GET', '/api/system/banners?origin=animacao', admin)).json().total).toBe(1);
      expect((await call('GET', '/api/system/banners?q=solta', admin)).json().total).toBe(1);
      expect((await call('GET', '/api/system/banners?q=acso', admin)).json().total).toBe(3);
      expect((await call('GET', '/api/system/banners?q=melhores', admin)).json().total).toBe(3); // nome da campanha

      const p1 = (await call('GET', '/api/system/banners?pageSize=3&page=1', admin)).json();
      const p2 = (await call('GET', '/api/system/banners?pageSize=3&page=2', admin)).json();
      expect(p1).toMatchObject({ total: 4, pages: 2 });
      expect(p1.banners).toHaveLength(3);
      expect(p2.banners).toHaveLength(1);
      expect(new Set([...p1.banners, ...p2.banners].map((b: { id: string }) => b.id)).size).toBe(4);
      expect((await call('GET', '/api/system/banners?origin=xyz', admin)).statusCode).toBe(400);
    });

    it('banners em lote: baixar e excluir só pelo administrador; campanha sem banners some', async () => {
      const { operacional, designer, fontId, clientId, logoId } = await setup();
      const admin = await userSession(env, 'admin');
      const packId = await makePack(designer, fontId);
      const created = (await newCampaign(operacional, clientId, logoId, { packId })).json();
      const anim = (await call('POST', '/api/projects', designer, { name: 'Animação Solta', subject: 'Sem cliente', kind: 'basic', formatId: 'billboard' })).json();
      const creativeIds: string[] = created.creatives.map((c: { id: string }) => c.id);

      for (const cookie of [designer, operacional]) {
        expect((await call('POST', '/api/system/banners/download', cookie, { ids: creativeIds })).statusCode).toBe(403);
        expect((await call('POST', '/api/system/banners/delete', cookie, { ids: creativeIds })).statusCode).toBe(403);
      }
      expect((await call('POST', '/api/system/banners/delete', admin, { ids: [] })).statusCode).toBe(400);
      expect((await call('POST', '/api/system/banners/delete', admin, { ids: ['x'] })).statusCode).toBe(400);

      // Um ZIP com o ZIP de cada banner.
      const dl = await call('POST', '/api/system/banners/download', admin, { ids: [...creativeIds, anim.project.id] });
      expect(dl.statusCode).toBe(200);
      const outer = unzipSync(new Uint8Array(dl.rawPayload));
      // A animação vazia (sem camadas) não exporta: fica de fora e o cabeçalho avisa quantos foram pulados.
      expect(Object.keys(outer)).toHaveLength(3);
      expect(dl.headers['x-export-problems']).toBe('1');
      for (const inner of Object.values(outer)) expect(Object.keys(unzipSync(inner))).toContain('index.html');

      // Exclui um criativo: a campanha continua. Excluindo os outros dois, a campanha some.
      const first = await call('POST', '/api/system/banners/delete', admin, { ids: [creativeIds[0]] });
      expect(first.json()).toEqual({ deleted: 1, campaignsRemoved: 0 });
      expect((await call('GET', `/api/campaigns/${created.campaign.id}`, admin)).statusCode).toBe(200);
      const rest = await call('POST', '/api/system/banners/delete', admin, { ids: [...creativeIds, anim.project.id] });
      expect(rest.json()).toEqual({ deleted: 3, campaignsRemoved: 1 });
      expect((await call('GET', `/api/campaigns/${created.campaign.id}`, admin)).statusCode).toBe(404);
      expect((await call('GET', '/api/system/banners', admin)).json().total).toBe(0);
    });

    it('exporta a foto recortada no que aparece (com zoom) e sem transformação no HTML', async () => {
      const { operacional, designer, fontId, clientId, logoId } = await setup();
      const packId = await makePack(designer, fontId);
      const res = await newCampaign(operacional, clientId, logoId, { packId, framing: { billboard: { x: 0.5, y: 0.5, zoom: 2 } } });
      expect(res.statusCode).toBe(201);
      const [bill, rmd] = res.json().creatives;
      const imageOf = async (c: { id: string }) => {
        const zip = unzipSync(new Uint8Array((await call('GET', `/api/campaigns/${res.json().campaign.id}/creatives/${c.id}/download`, designer)).rawPayload));
        const photo = Object.entries(zip).filter(([n]) => n !== 'index.html');
        const metas = await Promise.all(photo.map(async ([n, data]) => ({ n, ...(await sharp(Buffer.from(data)).metadata()) })));
        return { html: new TextDecoder().decode(zip['index.html']), metas };
      };
      // Billboard: caixa 485x250, foto 800x400, zoom 2 → aparece 1,25x: parte visível = 388x200 px da foto
      const a = await imageOf(bill);
      expect(a.metas.map((m) => [m.width, m.height])).toContainEqual([388, 200]);
      expect(a.html).not.toContain('scale(');
      // Retângulo Médio: enquadramento do template (zoom 1,4) numa caixa 150x250
      const b = await imageOf(rmd);
      expect(b.metas.some((m) => (m.width ?? 0) <= 800 && (m.height ?? 0) <= 400)).toBe(true);
      expect(b.html).not.toContain('scale(');
    });

    it('reduz fotos muito grandes, recusa as menores que o mínimo e exige a imagem principal', async () => {
      const { operacional, designer, fontId, clientId, logoId } = await setup();
      const packId = await makePack(designer, fontId);
      const big = await newCampaign(operacional, clientId, logoId, { packId }, {}, { w: 3600, h: 2400 });
      expect(big.statusCode).toBe(201);
      const doc = await docOf(designer, big.json().creatives[0].id);
      const asset = doc.assets[byId(doc).foto.assetId];
      expect(asset.width).toBe(2400);
      expect(asset.height).toBe(1600);
      // O arquivo guardado também foi reduzido
      const dir = path.join(env.dataDir, 'assets', big.json().creatives[0].id);
      const file = (await fs.readdir(dir)).find((f) => f.startsWith(byId(doc).foto.assetId))!;
      expect((await sharp(path.join(dir, file)).metadata()).width).toBe(2400);

      const small = await newCampaign(operacional, clientId, logoId, { packId }, {}, { w: 423, h: 300 });
      expect(small.statusCode).toBe(422);
      expect(small.json().message).toMatch(/424x237/);
      const ok = await newCampaign(operacional, clientId, logoId, { packId }, {}, { w: 424, h: 237 });
      expect(ok.statusCode).toBe(201);
      expect((await newCampaign(operacional, clientId, logoId, { packId }, {}, null)).statusCode).toBe(400);
      const notImage = await upload(operacional, 'POST', '/api/campaigns', { payload: JSON.stringify({ name: 'X', clientId, logoId, packId, ...FIELDS }) }, { name: 'x.jpg', data: Buffer.from('não é imagem'), field: 'hero' });
      expect(notImage.statusCode).toBe(422);
      expect((await env.pool.query('SELECT count(*)::int AS n FROM campaigns')).rows[0].n).toBe(2);
    });

    it('valida template, campos, cliente e logotipo; Atendimento não cria', async () => {
      const { operacional, atendimento, designer, fontId, clientId, logoId } = await setup();
      const packId = await makePack(designer, fontId);
      const avulsoId = await makeAvulso(designer, fontId);
      const draft = (await call('POST', '/api/template-packs', designer, { name: 'Rascunho' })).json().pack.id;

      expect((await newCampaign(operacional, clientId, logoId, {})).statusCode).toBe(400); // sem template
      expect((await newCampaign(operacional, clientId, logoId, { packId, templateId: avulsoId })).statusCode).toBe(400); // dois templates
      const incomplete = await newCampaign(operacional, clientId, logoId, { packId: draft });
      expect(incomplete.statusCode).toBe(422);
      expect(incomplete.json().error).toBe('template_incomplete');
      expect((await newCampaign(operacional, clientId, logoId, { packId: '00000000-0000-4000-8000-000000000000' })).statusCode).toBe(404);

      expect((await newCampaign(operacional, clientId, logoId, { packId }, { headline: 'A'.repeat(81) })).statusCode).toBe(400);
      expect((await newCampaign(operacional, clientId, logoId, { packId }, { headline: 'A'.repeat(80) })).statusCode).toBe(201);
      expect((await newCampaign(operacional, clientId, logoId, { packId }, { ctaText: 'A'.repeat(21) })).statusCode).toBe(400);
      expect((await newCampaign(operacional, clientId, logoId, { packId }, { ctaText: '' })).statusCode).toBe(400);
      expect((await newCampaign(operacional, clientId, logoId, { packId }, { headline: '' })).statusCode).toBe(400);
      expect((await newCampaign(operacional, clientId, logoId, { packId }, { logoId: undefined })).statusCode).toBe(400);
      expect((await newCampaign(operacional, clientId, logoId, { packId }, { framing: { billboard: { x: 2, y: 0, zoom: 1 } } })).statusCode).toBe(400);

      const other = (await call('POST', '/api/clients', designer, { name: 'Outro' })).json().client.id;
      const otherLogo = (await upload(designer, 'POST', `/api/clients/${other}/logos`, {}, { name: 'l.png', data: await png(50, 50) })).json().logo.id;
      expect((await newCampaign(operacional, clientId, otherLogo, { packId })).statusCode).toBe(400);
      expect((await newCampaign(operacional, '00000000-0000-4000-8000-000000000000', logoId, { packId })).statusCode).toBe(400);
      expect((await newCampaign(atendimento, clientId, logoId, { packId })).statusCode).toBe(403);
    });

    it('avulso: um banner só, com assunto e nome mavul_<formato>_<cliente>_<assunto>_<ddmmaa>', async () => {
      const { operacional, designer, fontId, clientId, logoId } = await setup();
      const templateId = await makeAvulso(designer, fontId);
      expect((await newCampaign(operacional, clientId, logoId, { templateId })).statusCode).toBe(400); // falta o assunto

      const res = await newCampaign(operacional, clientId, logoId, { templateId }, { subject: 'Black Friday' });
      expect(res.statusCode).toBe(201);
      const body = res.json();
      expect(body.campaign).toMatchObject({ media: 'avulsa', subject: 'Black Friday', templateId });
      expect(body.creatives).toHaveLength(1);
      expect(body.creatives[0]).toMatchObject({ formatId: 'custom', width: 600, height: 300 });
      expect(body.creatives[0].report.zipName).toMatch(/^mavul_600x300_acso_black-friday_\d{6}$/);

      const pkg = await call('GET', `/api/campaigns/${body.campaign.id}/package`, designer);
      expect(pkg.statusCode).toBe(200);
      expect(pkg.headers['content-disposition']).toMatch(/mavul_600x300_acso_black-friday_\d{6}\.zip/);
      expect(Object.keys(unzipSync(new Uint8Array(pkg.rawPayload)))).toContain('index.html');

      // pacote de divulgação não aparece em ?media=avulsa e vice-versa
      const packId = await makePack(designer, fontId);
      await newCampaign(operacional, clientId, logoId, { packId });
      expect((await call('GET', '/api/campaigns?media=avulsa', designer)).json().campaigns).toHaveLength(1);
      expect((await call('GET', '/api/campaigns?media=divulgacao', designer)).json().campaigns).toHaveLength(1);
      expect((await call('GET', '/api/campaigns?q=friday', designer)).json().campaigns).toHaveLength(1);
    });

    it('o template não é alterado e o criativo não depende dele', async () => {
      const { operacional, designer, fontId, clientId, logoId } = await setup();
      const packId = await makePack(designer, fontId);
      const templateIds = (await env.pool.query('SELECT id FROM projects WHERE pack_id = $1', [packId])).rows.map((r) => r.id as string);
      const res = await newCampaign(operacional, clientId, logoId, { packId });
      expect(res.statusCode).toBe(201);

      const tpl = byId(await docOf(designer, templateIds[0]!));
      expect(tpl.chamada.text).toBe('Conheça');
      expect(tpl.cta.label).toBe('Quero');

      expect((await call('DELETE', `/api/template-packs/${packId}`, designer)).statusCode).toBe(204);
      const creative = res.json().creatives[0];
      const dl = await call('GET', `/api/campaigns/${res.json().campaign.id}/creatives/${creative.id}/download`, designer);
      expect(dl.statusCode).toBe(200);
      expect(Object.keys(unzipSync(new Uint8Array(dl.rawPayload)))).toContain('index.html');
    });

    it('chamada de 80 caracteres cabe na caixa do template sem reduzir a fonte', async () => {
      const { operacional, designer, fontId, clientId, logoId } = await setup();
      const packId = await makePack(designer, fontId);
      const res = await newCampaign(operacional, clientId, logoId, { packId }, { headline: 'A'.repeat(80) });
      expect(res.statusCode).toBe(201);
      expect(res.json().warnings).toEqual([]);
      for (const c of res.json().creatives) expect(byId(await docOf(designer, c.id)).chamada.fontSize).toBe(8);
    });

    it('edição reaplica campos e enquadramento; foto nova reinicia o enquadramento; ajuste do designer é mantido', async () => {
      const { operacional, designer, fontId, clientId, logoId } = await setup();
      const packId = await makePack(designer, fontId);
      const created = (await newCampaign(operacional, clientId, logoId, { packId }, { framing: { billboard: { x: 0.1, y: 0.9, zoom: 2 } } })).json();
      const id = created.campaign.id;
      expect(created.campaign.fields.framing).toEqual({ billboard: { x: 0.1, y: 0.9, zoom: 2 } });
      expect(byId(await docOf(designer, created.creatives[0].id)).foto).toMatchObject({ focus: { x: 0.1, y: 0.9 }, zoom: 2 });

      // O designer move a chamada no Billboard.
      const bill = created.creatives[0];
      const doc = await docOf(designer, bill.id);
      byId(doc).chamada.x = 55;
      expect((await call('PUT', `/api/projects/${bill.id}`, designer, { version: bill.version, document: doc })).statusCode).toBe(200);

      // Só texto e enquadramento do Retângulo Médio: o do Billboard continua.
      const text = await upload(operacional, 'PUT', `/api/campaigns/${id}`, { payload: JSON.stringify({ headline: 'AAA AAA', ctaText: 'AAA', framing: { 'retangulo-medio': { x: 1, y: 0, zoom: 3 } } }) });
      expect(text.statusCode).toBe(200);
      const d1 = byId(await docOf(designer, text.json().creatives[0].id));
      expect(d1.chamada).toMatchObject({ text: 'AAA AAA', x: 55 });
      expect(d1.cta.label).toBe('AAA');
      expect(d1.foto).toMatchObject({ focus: { x: 0.1, y: 0.9 }, zoom: 2 });
      expect(byId(await docOf(designer, text.json().creatives[1].id)).foto).toMatchObject({ focus: { x: 1, y: 0 }, zoom: 3 });
      expect(text.json().campaign.fields.framing).toEqual({ billboard: { x: 0.1, y: 0.9, zoom: 2 }, 'retangulo-medio': { x: 1, y: 0, zoom: 3 } });

      // Ajuste fino do botão: aplicado na criação e, na edição, só a diferença para o novo valor.
      const mv = (await newCampaign(operacional, clientId, logoId, { packId }, { ctaMove: { billboard: { dx: 10, dy: -4 } } })).json();
      const mvBill = mv.creatives[0];
      const ref = (await newCampaign(operacional, clientId, logoId, { packId })).json();
      const plain = byId(await docOf(designer, ref.creatives[0].id)).cta; // mesmo texto, sem ajuste
      expect(mv.campaign.fields.ctaMove).toEqual({ billboard: { dx: 10, dy: -4 } });
      expect(byId(await docOf(designer, mvBill.id)).cta).toMatchObject({ x: plain.x + 10, y: plain.y - 4 });
      const mv2 = await upload(operacional, 'PUT', `/api/campaigns/${mv.campaign.id}`, { payload: JSON.stringify({ ctaMove: { billboard: { dx: 30, dy: -4 } } }) });
      expect(mv2.statusCode).toBe(200);
      expect(byId(await docOf(designer, mvBill.id)).cta).toMatchObject({ x: plain.x + 30, y: plain.y - 4 });
      const mv3 = await upload(operacional, 'PUT', `/api/campaigns/${mv.campaign.id}`, { payload: JSON.stringify({ ctaMove: { billboard: { dx: 0, dy: 0 } }, ctaText: 'AAA' }) });
      expect(mv3.statusCode).toBe(200);
      expect(mv3.json().campaign.fields.ctaMove).toEqual({});
      expect(byId(await docOf(designer, mvBill.id)).cta).toMatchObject({ label: 'AAA', y: plain.y });

      // Logotipo (tamanho e posição), texto de chamada (posição) e ajuste da imagem, por formato.
      const adj = (await newCampaign(operacional, clientId, logoId, { packId }, { logoAdjust: { billboard: { dx: 8, dy: 0, scale: 1.5 } }, headlineMove: { billboard: { dx: 0, dy: 6 } }, framing: { billboard: { x: 0.5, y: 0.5, zoom: 1, fit: 'contain' } } })).json();
      const plainDoc = byId(await docOf(designer, ref.creatives[0].id));
      const adjDoc = byId(await docOf(designer, adj.creatives[0].id));
      expect(adj.campaign.fields.logoAdjust).toEqual({ billboard: { dx: 8, dy: 0, scale: 1.5 } });
      expect(adjDoc.logo.width).toBeCloseTo(plainDoc.logo.width * 1.5, 0);
      expect(adjDoc.chamada.y).toBe(plainDoc.chamada.y + 6);
      expect(adjDoc.foto.fit).toBe('contain');
      expect(adjDoc.foto.shift).toBeUndefined();
      // Caber inteira com deslocamento em px: guardado na campanha e aplicado na camada da foto.
      const shifted = (await newCampaign(operacional, clientId, logoId, { packId }, { framing: { billboard: { x: 0.5, y: 0.5, zoom: 1, fit: 'contain', dx: 25, dy: -10 } } })).json();
      expect(shifted.campaign.fields.framing).toEqual({ billboard: { x: 0.5, y: 0.5, zoom: 1, fit: 'contain', dx: 25, dy: -10 } });
      expect(byId(await docOf(designer, shifted.creatives[0].id)).foto.shift).toEqual({ x: 25, y: -10 });
      expect((await newCampaign(operacional, clientId, logoId, { packId }, { framing: { billboard: { x: 0.5, y: 0.5, zoom: 1, fit: 'contain', dx: 9999 } } })).statusCode).toBe(400);
      // Na edição vale a razão: de 1,5 para 3 dobra o tamanho que o banner tem.
      const adj2 = await upload(operacional, 'PUT', `/api/campaigns/${adj.campaign.id}`, { payload: JSON.stringify({ logoAdjust: { billboard: { dx: 8, dy: 0, scale: 3 } } }) });
      expect(adj2.statusCode).toBe(200);
      expect(byId(await docOf(designer, adj.creatives[0].id)).logo.width).toBeCloseTo(plainDoc.logo.width * 3, 0);
      expect((await newCampaign(operacional, clientId, logoId, { packId }, { logoAdjust: { billboard: { dx: 0, dy: 0, scale: 9 } } })).statusCode).toBe(400);

      // Foto nova: todo enquadramento volta ao padrão do template.
      const photo = await upload(operacional, 'PUT', `/api/campaigns/${id}`, { payload: JSON.stringify({}) }, { name: 'nova.jpg', data: await jpg(640, 320), field: 'hero' });
      expect(photo.statusCode).toBe(200);
      expect(photo.json().campaign.fields.framing).toEqual({});
      for (const c of photo.json().creatives) {
        const d = await docOf(designer, c.id);
        expect(d.assets[byId(d).foto.assetId].width).toBe(640);
        expect(byId(d).foto).toMatchObject({ focus: { x: HERO_FRAMING.x, y: HERO_FRAMING.y }, zoom: HERO_FRAMING.zoom });
        expect(d.assets[byId(d).logo.assetId].width).toBe(150); // logotipo não mudou
      }
      // foto menor que o mínimo na edição também é recusada
      const tooSmall = await upload(operacional, 'PUT', `/api/campaigns/${id}`, { payload: JSON.stringify({}) }, { name: 'p.jpg', data: await jpg(300, 200), field: 'hero' });
      expect(tooSmall.statusCode).toBe(422);
      expect((await call('GET', `/api/campaigns/${id}`, designer)).json().campaign.fields).toMatchObject({ headline: 'AAA AAA', ctaText: 'AAA' });
      expect((await upload(operacional, 'PUT', `/api/campaigns/${id}`, { payload: JSON.stringify({ headline: 'A'.repeat(81) }) })).statusCode).toBe(400);
    });

    it('avulso: mudar o assunto muda o nome do ZIP', async () => {
      const { operacional, designer, fontId, clientId, logoId } = await setup();
      const templateId = await makeAvulso(designer, fontId);
      const created = (await newCampaign(operacional, clientId, logoId, { templateId }, { subject: 'Assunto A' })).json();
      const upd = await upload(operacional, 'PUT', `/api/campaigns/${created.campaign.id}`, { payload: JSON.stringify({ subject: 'Assunto B' }) });
      expect(upd.statusCode).toBe(200);
      expect(upd.json().campaign.subject).toBe('Assunto B');
      expect(upd.json().creatives[0].report.zipName).toMatch(/^mavul_600x300_acso_assunto-b_\d{6}$/);
    });

    it('lista, pacote de ZIPs, preview e exclusão; Atendimento só consulta e baixa', async () => {
      const { operacional, designer, atendimento, fontId, clientId, logoId } = await setup();
      const packId = await makePack(designer, fontId);
      const created = (await newCampaign(operacional, clientId, logoId, { packId })).json();
      const id = created.campaign.id;

      const list = await call('GET', '/api/campaigns', atendimento);
      expect(list.statusCode).toBe(200);
      expect(list.json().campaigns[0].formats.map((f: { formatId: string }) => f.formatId)).toEqual(['billboard', 'retangulo-medio', 'mobile']);
      expect((await call('GET', '/api/campaigns?q=nada-aqui', atendimento)).json().campaigns).toHaveLength(0);
      expect((await call('GET', '/api/campaigns?q=acso', atendimento)).json().campaigns).toHaveLength(1);
      expect((await call('GET', `/api/campaigns/${id}`, atendimento)).statusCode).toBe(200);

      const pkg = await call('GET', `/api/campaigns/${id}/package`, atendimento);
      expect(pkg.statusCode).toBe(200);
      expect(pkg.headers['content-disposition']).toMatch(/mdivul_todos_acso_\d{6}\.zip/);
      const inner = unzipSync(new Uint8Array(pkg.rawPayload));
      expect(Object.keys(inner).sort()).toEqual(
        created.creatives.map((c: { report: { zipName: string } }) => `${c.report.zipName}.zip`).sort(),
      );
      for (const bytes of Object.values(inner)) expect(Object.keys(unzipSync(bytes))).toContain('index.html');

      const one = created.creatives[0];
      const html = await call('GET', `/api/campaigns/${id}/creatives/${one.id}/preview/index.html`, atendimento);
      expect(html.statusCode).toBe(200);
      expect(html.headers['content-type']).toMatch(/text\/html/);
      const img = Object.keys(unzipSync(new Uint8Array((await call('GET', `/api/campaigns/${id}/creatives/${one.id}/download`, atendimento)).rawPayload))).find((n) => n !== 'index.html')!;
      expect((await call('GET', `/api/campaigns/${id}/creatives/${one.id}/preview/${img}`, atendimento)).statusCode).toBe(200);
      expect((await call('GET', `/api/campaigns/${id}/creatives/${one.id}/preview/..%2Fx`, atendimento)).statusCode).toBe(404);
      expect((await call('GET', `/api/campaigns/${id}/creatives/${created.creatives[1].id}x/download`, atendimento)).statusCode).toBe(404);

      expect((await call('DELETE', `/api/campaigns/${id}`, operacional)).statusCode).toBe(403);
      const admin = await userSession(env, 'admin');
      expect((await call('DELETE', `/api/campaigns/${id}`, admin)).statusCode).toBe(204);
      expect((await env.pool.query('SELECT count(*)::int AS n FROM projects WHERE campaign_id IS NOT NULL')).rows[0].n).toBe(0);
      expect((await call('GET', `/api/campaigns/${id}`, admin)).statusCode).toBe(404);
    });
  });
  describe('template sem imagem de chamada', () => {
    const makePackNoHero = async (designer: string, fontId: string, name = 'Sem imagem') => {
      const pack = (await call('POST', '/api/template-packs', designer, { name })).json().pack;
      for (const f of pack.formats) await fillTemplate(designer, f.projectId, fontId, { hero: false });
      return pack.id as string;
    };

    it('pacote sem o campo fica incompleto até ser marcado como "sem imagem de chamada" (só quem edita template marca)', async () => {
      const { designer, operacional, fontId } = await setup();
      const packId = await makePackNoHero(designer, fontId);
      let pack = (await call('GET', `/api/template-packs/${packId}`, designer)).json().pack;
      expect(pack.noHero).toBe(false);
      expect(pack.status).toMatchObject({ complete: false, label: 'Falta imagem de chamada', missingHero: true });

      expect((await call('PUT', `/api/template-packs/${packId}/options`, operacional, { noHero: true })).statusCode).toBe(403);
      expect((await call('PUT', `/api/template-packs/${packId}/options`, designer, { noHero: 'sim' })).statusCode).toBe(400);
      expect((await call('PUT', '/api/template-packs/00000000-0000-4000-8000-000000000000/options', designer, { noHero: true })).statusCode).toBe(404);
      pack = (await call('PUT', `/api/template-packs/${packId}/options`, designer, { noHero: true })).json().pack;
      expect(pack.noHero).toBe(true);
      expect(pack.status).toMatchObject({ complete: true, label: 'Completo', missingHero: false });
      const usable = (await call('GET', '/api/templates?usable=1', designer)).json();
      expect(usable.packs.map((p: { id: string }) => p.id)).toContain(packId);

      pack = (await call('PUT', `/api/template-packs/${packId}/options`, designer, { noHero: false })).json().pack;
      expect(pack.status.complete).toBe(false);
    });

    it('marcado, o banner é criado sem imagem (e uma foto enviada é ignorada); desmarcado, continua exigindo', async () => {
      const { designer, operacional, fontId, clientId, logoId } = await setup();
      const packId = await makePackNoHero(designer, fontId);
      await call('PUT', `/api/template-packs/${packId}/options`, designer, { noHero: true });

      const semFoto = await newCampaign(operacional, clientId, logoId, { packId }, {}, null);
      expect(semFoto.statusCode).toBe(201);
      const campaign = semFoto.json();
      expect(JSON.stringify(campaign)).not.toContain('"fileName":"foto.jpg"');
      expect(((await call('GET', `/api/campaigns/${campaign.campaign.id}`, operacional)).json().campaign.fields ?? campaign.campaign.fields).hero).toBeNull();

      const comFoto = await newCampaign(operacional, clientId, logoId, { packId }, { name: 'Com foto' });
      expect(comFoto.statusCode).toBe(201);
      expect(comFoto.json().campaign.fields.hero).toBeNull();

      await call('PUT', `/api/template-packs/${packId}/options`, designer, { noHero: false });
      expect((await newCampaign(operacional, clientId, logoId, { packId }, {}, null)).statusCode).toBe(422);
    });

    it('marcado como sem imagem mas com o campo Imagem de Chamada em algum formato: conflito, fica incompleto', async () => {
      const { designer, fontId } = await setup();
      const packId = (await makePack(designer, fontId)) as string; // 3 formatos com o campo
      expect((await call('GET', `/api/template-packs/${packId}`, designer)).json().pack.status.complete).toBe(true);
      const pack = (await call('PUT', `/api/template-packs/${packId}/options`, designer, { noHero: true })).json().pack;
      expect(pack.status).toMatchObject({ complete: false, heroConflict: true });
      expect(pack.status.label).toMatch(/sem imagem de chamada/i);
    });

    it('template avulso: mesma regra, e a opção acompanha a duplicação do pacote e do avulso', async () => {
      const { designer, operacional, fontId, clientId, logoId } = await setup();
      const created = await call('POST', '/api/projects', designer, { name: 'Avulso sem foto', media: 'avulsa', isTemplate: true, kind: 'basic', formatId: 'custom', width: 600, height: 300 });
      const id = created.json().project.id as string;
      await fillTemplate(designer, id, fontId, { hero: false });
      const listed = async () => (await call('GET', '/api/templates', designer)).json().avulsos.find((a: { id: string }) => a.id === id);
      expect((await listed()).complete).toBe(false);
      expect((await call('GET', `/api/projects/${id}`, designer)).json().project.noHero).toBe(false);

      expect((await call('PUT', `/api/templates/${id}/options`, operacional, { noHero: true })).statusCode).toBe(403);
      const on = (await call('PUT', `/api/templates/${id}/options`, designer, { noHero: true })).json().template;
      expect(on).toMatchObject({ noHero: true, complete: true });
      expect((await call('GET', `/api/projects/${id}`, designer)).json().project.noHero).toBe(true);
      expect((await newCampaign(operacional, clientId, logoId, { templateId: id }, { subject: 'Assunto' }, null)).statusCode).toBe(201);

      const dup = (await call('POST', `/api/templates/${id}/duplicate`, designer, { name: 'Cópia sem foto' })).json().template;
      expect(dup).toMatchObject({ noHero: true, complete: true });

      const packId = await makePackNoHero(designer, fontId, 'Pacote sem foto');
      await call('PUT', `/api/template-packs/${packId}/options`, designer, { noHero: true });
      const packCopy = (await call('POST', `/api/template-packs/${packId}/duplicate`, designer, { name: 'Pacote cópia' })).json().pack;
      expect(packCopy).toMatchObject({ noHero: true });
      expect(packCopy.status.complete).toBe(true);
    });
  });
});
