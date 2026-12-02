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
    await env.pool.query('TRUNCATE users, projects, fonts, audit_log RESTART IDENTITY CASCADE');
    for (const dir of ['logos', 'assets', 'fonts']) await fs.rm(path.join(env.dataDir, dir), { recursive: true, force: true });
  });

  const call = (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, cookie: string, payload?: unknown) =>
    env.app.inject({ method, url, payload: payload as object, headers: { cookie } });

  async function upload(cookie: string, method: 'POST' | 'PUT', url: string, fields: Record<string, string>, file?: { name: string; data: Buffer; field?: string }) {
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

  /** Cria um template com imagem principal, logotipo, chamada, botão e um fundo fixo. */
  async function makeTemplate(designer: string, clientId: string | null, formatId: string, fontId: string) {
    const created = await call('POST', '/api/projects', designer, {
      name: `Template ${formatId}`,
      media: 'divulgacao',
      clientId: clientId ?? undefined,
      isTemplate: true,
      kind: 'basic',
      formatId,
    });
    expect(created.statusCode).toBe(201);
    const { project, document } = created.json();
    const send = async (name: string, data: Buffer) => {
      const r = await upload(designer, 'POST', `/api/projects/${project.id}/assets`, {}, { name, data });
      expect(r.statusCode).toBe(201);
      document.assets[r.json().assetId] = r.json().asset;
      return r.json().assetId as string;
    };
    const w = document.canvas.width as number;
    const h = document.canvas.height as number;
    const bg = await send('fundo.png', await png(w, h, 10));
    const hero = await send('foto-modelo.jpg', await jpg(300, 200));
    const logo = await send('logo-modelo.png', await png(60, 60, 255));
    document.layers = [
      layer('fundo', { type: 'image', assetId: bg, fit: 'fill', focus: { x: 0.5, y: 0.5 }, width: w, height: h }),
      layer('foto', { type: 'image', assetId: hero, fit: 'cover', focus: { x: 0.5, y: 0.5 }, templateSlot: 'hero-image', x: w / 2, width: w / 2, height: h }),
      layer('logo', { type: 'image', assetId: logo, fit: 'contain', focus: { x: 0.5, y: 0.5 }, templateSlot: 'logo', x: 10, y: 10, width: 60, height: 60 }),
      layer('chamada', {
        type: 'text', text: 'AAA', fontId, fontSize: 24, fontWeight: 400, color: '#ffffff', lineHeight: 1.2, letterSpacing: 0,
        align: 'left', animateBy: 'none', templateSlot: 'headline', x: 10, y: 80, width: 200, height: 70,
      }),
      layer('cta', {
        type: 'button', label: 'AAA', fontId, fontSize: 14, fontWeight: 400, textColor: '#ffffff', fill: '#ff6600', radius: 8,
        templateSlot: 'cta-text', x: 10, y: h - 50, width: 100, height: 36,
      }),
    ];
    const saved = await call('PUT', `/api/projects/${project.id}`, designer, { version: 1, document });
    expect(saved.statusCode).toBe(200);
    return project.id as string;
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

  async function newCampaign(cookie: string, clientId: string, payload: Record<string, unknown>, hero = true) {
    return upload(cookie, 'POST', '/api/campaigns', { payload: JSON.stringify({ name: 'Prêmio Melhores do Ano', clientId, ...payload }) }, hero ? { name: 'foto.jpg', data: await jpg(800, 400), field: 'hero' } : undefined);
  }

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

    it('sem cliente (nem texto) é recusado, exceto template', async () => {
      const { designer } = await setup();
      expect((await call('POST', '/api/projects', designer, { name: 'P', subject: 'X', kind: 'basic', formatId: 'billboard' })).statusCode).toBe(400);
      expect((await call('POST', '/api/projects', designer, { name: 'P', clientId: '00000000-0000-4000-8000-000000000000', subject: 'X', kind: 'basic', formatId: 'billboard' })).statusCode).toBe(400);
      const t = await call('POST', '/api/projects', designer, { name: 'T', media: 'divulgacao', isTemplate: true, kind: 'basic', formatId: 'billboard' });
      expect(t.statusCode).toBe(201);
      expect(t.json().project).toMatchObject({ isTemplate: true, client: null, clientId: null });
    });

    it('só Designer/Admin criam templates, e só de mídia de divulgação', async () => {
      const { designer, operacional, clientId } = await setup();
      const body = { name: 'T', media: 'divulgacao', clientId, isTemplate: true, kind: 'basic', formatId: 'billboard' };
      expect((await call('POST', '/api/projects', operacional, body)).statusCode).toBe(403);
      expect((await call('POST', '/api/projects', designer, { ...body, media: 'avulsa', subject: 'X' })).statusCode).toBe(400);
      expect((await call('POST', '/api/projects', designer, { ...body, formatId: 'maxiboard' })).statusCode).toBe(400);
    });

    it('templates ficam separados dos projetos na listagem; o designer exclui o próprio template', async () => {
      const { designer, fontId, clientId } = await setup();
      const templateId = await makeTemplate(designer, clientId, 'billboard', fontId);
      await call('POST', '/api/projects', designer, { name: 'Solto', clientId, subject: 'X', kind: 'basic', formatId: 'billboard' });

      expect((await call('GET', '/api/projects', designer)).json().projects.map((p: { name: string }) => p.name)).toEqual(['Solto']);
      expect((await call('GET', '/api/projects?scope=templates', designer)).json().projects.map((p: { id: string }) => p.id)).toEqual([templateId]);

      expect((await call('DELETE', `/api/projects/${templateId}`, designer)).statusCode).toBe(204);
      const solto = (await call('GET', '/api/projects', designer)).json().projects[0].id;
      expect((await call('DELETE', `/api/projects/${solto}`, designer)).statusCode).toBe(403);
    });
  });

  describe('campanhas', () => {
    it('gera os três banners a partir dos templates do cliente, com os campos preenchidos', async () => {
      const { operacional, designer, fontId, clientId, logoId } = await setup();
      for (const f of ['billboard', 'retangulo-medio', 'mobile']) await makeTemplate(designer, clientId, f, fontId);

      const res = await newCampaign(operacional, clientId, { headline: 'AAA AAA AAA', ctaText: 'AAAA', logoId });
      expect(res.statusCode).toBe(201);
      const body = res.json();
      expect(body.missingFormats).toEqual([]);
      expect(body.creatives.map((c: { formatId: string }) => c.formatId)).toEqual(['billboard', 'retangulo-medio', 'mobile']);
      expect(body.campaign).toMatchObject({ name: 'Prêmio Melhores do Ano', clientName: 'ACSO' });
      for (const c of body.creatives) {
        expect(c.report.ok).toBe(true);
        expect(c.report.overBudget).toBe(false);
        expect(c.report.zipName).toMatch(/^mdivul_(bill|rmd|mobile)_acso_\d{6}$/);
      }

      // O documento do criativo tem os textos e imagens novos; o fundo continua o do template.
      const first = (await call('GET', `/api/projects/${body.creatives[0].id}`, designer)).json();
      const layers = Object.fromEntries(first.document.layers.map((l: { id: string }) => [l.id, l]));
      expect(layers.chamada.text).toBe('AAA AAA AAA');
      expect(layers.cta.label).toBe('AAAA');
      expect(first.document.assets[layers.logo.assetId].width).toBe(150);
      expect(first.document.assets[layers.foto.assetId].width).toBe(800);
      expect(first.document.assets[layers.fundo.assetId].fileName).toBe('fundo.png');

      // Os projetos de campanha não aparecem na lista de projetos.
      expect((await call('GET', '/api/projects', designer)).json().projects).toHaveLength(0);
    });

    it('o template não é alterado e o criativo não depende dele', async () => {
      const { operacional, designer, fontId, clientId } = await setup();
      const templateId = await makeTemplate(designer, clientId, 'billboard', fontId);
      const res = await newCampaign(operacional, clientId, { headline: 'AAA AAA' });
      expect(res.statusCode).toBe(201);
      expect(res.json().missingFormats).toEqual(['Retângulo Médio', 'Mobile']);

      const tpl = (await call('GET', `/api/projects/${templateId}`, designer)).json();
      expect(tpl.document.layers.find((l: { id: string }) => l.id === 'chamada').text).toBe('AAA');

      expect((await call('DELETE', `/api/projects/${templateId}`, designer)).statusCode).toBe(204);
      const creative = res.json().creatives[0];
      const dl = await call('GET', `/api/campaigns/${res.json().campaign.id}/creatives/${creative.id}/download`, designer);
      expect(dl.statusCode).toBe(200);
      expect(Object.keys(unzipSync(new Uint8Array(dl.rawPayload))).sort()).toContain('index.html');
    });

    it('usa o template do cliente antes do genérico e aceita template escolhido', async () => {
      const { operacional, designer, fontId, clientId } = await setup();
      const generic = await makeTemplate(designer, null, 'billboard', fontId);
      const own = await makeTemplate(designer, clientId, 'billboard', fontId);
      const a = await newCampaign(operacional, clientId, { headline: 'AAA' });
      expect(a.json().creatives[0].templateId).toBe(own);
      const b = await newCampaign(operacional, clientId, { headline: 'AAA', templates: { billboard: generic } });
      expect(b.json().creatives[0].templateId).toBe(generic);
    });

    it('sem nenhum template responde com erro claro; Atendimento não cria', async () => {
      const { operacional, atendimento, clientId } = await setup();
      const none = await newCampaign(operacional, clientId, { headline: 'AAA' });
      expect(none.statusCode).toBe(422);
      expect(none.json().error).toBe('no_templates');
      expect((await newCampaign(atendimento, clientId, { headline: 'AAA' })).statusCode).toBe(403);
    });

    it('valida cliente, logotipo de outro cliente e imagem inválida', async () => {
      const { operacional, designer, fontId, clientId } = await setup();
      await makeTemplate(designer, clientId, 'billboard', fontId);
      const other = (await call('POST', '/api/clients', designer, { name: 'Outro' })).json().client.id;
      const otherLogo = (await upload(designer, 'POST', `/api/clients/${other}/logos`, {}, { name: 'l.png', data: await png(50, 50) })).json().logo.id;

      expect((await newCampaign(operacional, clientId, { logoId: otherLogo })).statusCode).toBe(400);
      expect((await newCampaign(operacional, '00000000-0000-4000-8000-000000000000', {})).statusCode).toBe(400);
      const badHero = await upload(operacional, 'POST', '/api/campaigns', { payload: JSON.stringify({ name: 'X', clientId }) }, { name: 'x.jpg', data: Buffer.from('não é imagem'), field: 'hero' });
      expect(badHero.statusCode).toBe(422);
      // Nada ficou pela metade.
      expect((await env.pool.query('SELECT count(*)::int AS n FROM campaigns')).rows[0].n).toBe(0);
    });

    it('reduz a fonte da chamada para caber na caixa e avisa quando não cabe', async () => {
      const { operacional, designer, fontId, clientId } = await setup();
      await makeTemplate(designer, clientId, 'billboard', fontId);
      const long = `${'AAAAAAAAAA '.repeat(12)}`.trim();
      const res = await newCampaign(operacional, clientId, { headline: long });
      expect(res.statusCode).toBe(201);
      const doc = (await call('GET', `/api/projects/${res.json().creatives[0].id}`, designer)).json().document;
      const size = doc.layers.find((l: { id: string }) => l.id === 'chamada').fontSize;
      expect(size).toBeLessThan(24);
      expect(size).toBeGreaterThanOrEqual(14);
      expect(res.json().warnings.join(' ')).toMatch(/não cabe/);
    });

    it('edição dos campos reaplica nos três criativos sem desfazer o ajuste do designer', async () => {
      const { operacional, designer, fontId, clientId, logoId } = await setup();
      for (const f of ['billboard', 'mobile']) await makeTemplate(designer, clientId, f, fontId);
      const created = (await newCampaign(operacional, clientId, { headline: 'AAA', ctaText: 'AA', logoId })).json();
      const id = created.campaign.id;

      // O designer move a chamada no Billboard.
      const bill = created.creatives[0];
      const doc = (await call('GET', `/api/projects/${bill.id}`, designer)).json().document;
      doc.layers.find((l: { id: string }) => l.id === 'chamada').x = 55;
      expect((await call('PUT', `/api/projects/${bill.id}`, designer, { version: bill.version, document: doc })).statusCode).toBe(200);

      const upd = await upload(operacional, 'PUT', `/api/campaigns/${id}`, { payload: JSON.stringify({ headline: 'AAA AAA', ctaText: 'AAA' }) }, { name: 'nova.jpg', data: await jpg(640, 320), field: 'hero' });
      expect(upd.statusCode).toBe(200);
      for (const c of upd.json().creatives) {
        const d = (await call('GET', `/api/projects/${c.id}`, designer)).json().document;
        const byId = Object.fromEntries(d.layers.map((l: { id: string }) => [l.id, l]));
        expect(byId.chamada.text).toBe('AAA AAA');
        expect(byId.cta.label).toBe('AAA');
        expect(d.assets[byId.foto.assetId].width).toBe(640);
        // o logotipo não mudou e continua o mesmo
        expect(d.assets[byId.logo.assetId].width).toBe(150);
      }
      const billDoc = (await call('GET', `/api/projects/${bill.id}`, designer)).json().document;
      expect(billDoc.layers.find((l: { id: string }) => l.id === 'chamada').x).toBe(55);
      expect((await call('GET', `/api/campaigns/${id}`, designer)).json().campaign.fields).toMatchObject({ headline: 'AAA AAA', ctaText: 'AAA' });
    });

    it('lista, pacote de ZIPs, preview e exclusão; Atendimento só consulta e baixa', async () => {
      const { operacional, designer, atendimento, fontId, clientId } = await setup();
      for (const f of ['billboard', 'retangulo-medio', 'mobile']) await makeTemplate(designer, clientId, f, fontId);
      const created = (await newCampaign(operacional, clientId, { headline: 'AAA', ctaText: 'AA' })).json();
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
});
