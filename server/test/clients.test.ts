import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { multipart, setupEnv, TEST_DATABASE_URL, userSession, type TestEnv } from './helpers.js';

describe.skipIf(!TEST_DATABASE_URL)('clientes e logotipos (precisa de TEST_DATABASE_URL)', () => {
  let env: TestEnv;

  beforeAll(async () => {
    env = await setupEnv();
  });
  afterAll(async () => {
    await env.close();
  });
  beforeEach(async () => {
    await env.pool.query('TRUNCATE users, projects, fonts, audit_log RESTART IDENTITY CASCADE');
    await fs.rm(path.join(env.dataDir, 'logos'), { recursive: true, force: true });
    await fs.rm(path.join(env.dataDir, 'assets'), { recursive: true, force: true });
  });

  const call = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, cookie: string, payload?: unknown) =>
    env.app.inject({ method, url, payload: payload as object, headers: { cookie } });

  const logoPng = (w = 120, h = 60) =>
    sharp({ create: { width: w, height: h, channels: 4, background: { r: 140, g: 0, b: 255, alpha: 0.5 } } }).png().toBuffer();

  async function addLogo(cookie: string, clientId: string, label: string, data: Buffer, name = 'logo.png') {
    const { payload, headers } = multipart({ label }, { name, data });
    return env.app.inject({ method: 'POST', url: `/api/clients/${clientId}/logos`, payload, headers: { ...headers, cookie } });
  }

  it('designer cadastra cliente e logotipo; operacional só consulta', async () => {
    const designer = await userSession(env, 'designer');
    const operacional = await userSession(env, 'operacional');

    const created = await call('POST', '/api/clients', designer, { name: 'ACSO' });
    expect(created.statusCode).toBe(201);
    const clientId = created.json().client.id;

    expect((await call('POST', '/api/clients', designer, { name: 'acso' })).statusCode).toBe(409);
    expect((await call('POST', '/api/clients', designer, { name: '  ' })).statusCode).toBe(400);
    expect((await call('POST', '/api/clients', operacional, { name: 'Outro' })).statusCode).toBe(403);

    const logo = await addLogo(designer, clientId, 'Principal', await logoPng());
    expect(logo.statusCode).toBe(201);
    expect(logo.json().logo).toMatchObject({ label: 'Principal', width: 120, height: 60, mimeType: 'image/png' });
    expect((await addLogo(operacional, clientId, 'x', await logoPng())).statusCode).toBe(403);

    const list = await call('GET', '/api/clients', operacional);
    expect(list.statusCode).toBe(200);
    expect(list.json().clients).toHaveLength(1);
    expect(list.json().clients[0].logos).toHaveLength(1);

    const file = await call('GET', `/api/logos/${logo.json().logo.id}/file`, operacional);
    expect(file.statusCode).toBe(200);
    expect(file.headers['content-type']).toBe('image/png');
  });

  it('programas funcionam como clientes, em lista separada', async () => {
    const designer = await userSession(env, 'designer');
    const operacional = await userSession(env, 'operacional');
    const admin = await userSession(env, 'admin');

    const created = await call('POST', '/api/programs', designer, { name: 'Jornal da TEM' });
    expect(created.statusCode).toBe(201);
    const programId = created.json().program.id;
    // mesmo nome de um cliente é permitido; repetido entre programas não
    expect((await call('POST', '/api/clients', designer, { name: 'Jornal da TEM' })).statusCode).toBe(201);
    expect((await call('POST', '/api/programs', designer, { name: 'jornal da tem' })).statusCode).toBe(409);
    expect((await call('POST', '/api/programs', operacional, { name: 'X' })).statusCode).toBe(403);

    const { payload, headers } = multipart({ label: 'Principal' }, { name: 'logo.png', data: await logoPng() });
    const logo = await env.app.inject({ method: 'POST', url: `/api/programs/${programId}/logos`, payload, headers: { ...headers, cookie: designer } });
    expect(logo.statusCode).toBe(201);

    const programs = (await call('GET', '/api/programs', operacional)).json().programs;
    expect(programs).toHaveLength(1);
    expect(programs[0].logos).toHaveLength(1);
    expect((await call('GET', '/api/clients', operacional)).json().clients).toHaveLength(1);
    // o id de um não vale na rota do outro
    expect((await call('PATCH', `/api/clients/${programId}`, designer, { name: 'Y' })).statusCode).toBe(404);
    expect((await call('DELETE', `/api/clients/${programId}`, admin)).statusCode).toBe(404);

    expect((await call('PATCH', `/api/programs/${programId}`, designer, { name: 'Jornal da TEM 1ª edição' })).json().program.name).toBe('Jornal da TEM 1ª edição');
    expect((await call('DELETE', `/api/programs/${programId}`, admin)).statusCode).toBe(204);
    expect((await call('GET', '/api/programs', operacional)).json().programs).toHaveLength(0);
  });

  it('recusa arquivo que não é imagem aceita', async () => {
    const designer = await userSession(env, 'designer');
    const clientId = (await call('POST', '/api/clients', designer, { name: 'ACSO' })).json().client.id;
    const bad = await addLogo(designer, clientId, 'X', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'logo.svg');
    expect(bad.statusCode).toBe(422);
  });

  it('copia o logotipo para as imagens do projeto', async () => {
    const designer = await userSession(env, 'designer');
    const clientId = (await call('POST', '/api/clients', designer, { name: 'ACSO' })).json().client.id;
    const logoId = (await addLogo(designer, clientId, 'Principal', await logoPng(200, 80))).json().logo.id;
    const project = (
      await call('POST', '/api/projects', designer, { name: 'B', media: 'divulgacao', client: 'ACSO', kind: 'basic', formatId: 'billboard' })
    ).json().project;

    const copy = await call('POST', `/api/projects/${project.id}/assets/from-logo`, designer, { logoId });
    expect(copy.statusCode).toBe(201);
    expect(copy.json().asset).toMatchObject({ width: 200, height: 80, mimeType: 'image/png' });

    const served = await call('GET', `/api/projects/${project.id}/assets/${copy.json().assetId}`, designer);
    expect(served.statusCode).toBe(200);

    // Apagar o cliente não quebra a imagem que já está no projeto.
    const admin = await userSession(env, 'admin');
    expect((await call('DELETE', `/api/clients/${clientId}`, designer)).statusCode).toBe(403);
    expect((await call('DELETE', `/api/clients/${clientId}`, admin)).statusCode).toBe(204);
    expect((await call('GET', `/api/projects/${project.id}/assets/${copy.json().assetId}`, designer)).statusCode).toBe(200);
    expect((await call('GET', `/api/logos/${logoId}/file`, designer)).statusCode).toBe(404);
  });

  it('logotipo inexistente dá 404', async () => {
    const designer = await userSession(env, 'designer');
    const project = (
      await call('POST', '/api/projects', designer, { name: 'B', media: 'divulgacao', client: 'ACSO', kind: 'basic', formatId: 'billboard' })
    ).json().project;
    const r = await call('POST', `/api/projects/${project.id}/assets/from-logo`, designer, { logoId: '00000000-0000-4000-8000-000000000000' });
    expect(r.statusCode).toBe(404);
  });

  /** Logotipo de verdade: círculo colorido sobre fundo transparente. */
  const transparentLogo = () =>
    sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="60"><circle cx="50" cy="30" r="25" fill="#c0392b"/></svg>')).png().toBuffer();

  async function pixel(buf: Buffer, x: number, y: number) {
    const { data } = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const { width } = await sharp(buf).metadata();
    const i = (y * width! + x) * 4;
    return { r: data[i]!, g: data[i + 1]!, b: data[i + 2]!, a: data[i + 3]! };
  }

  it('PNG com fundo transparente gera as versões preta e branca sozinho', async () => {
    const designer = await userSession(env, 'designer');
    const operacional = await userSession(env, 'operacional');
    const clientId = (await call('POST', '/api/clients', designer, { name: 'ACSO' })).json().client.id;
    const up = await addLogo(designer, clientId, 'Principal', await transparentLogo());
    expect(up.statusCode).toBe(201);
    expect(up.json().autoVariants).toBe(true);
    const logo = up.json().logo;
    expect(logo.variants.black).toMatchObject({ auto: true, width: 100, height: 60 });
    expect(logo.variants.white).toMatchObject({ auto: true });

    const black = await call('GET', `/api/logos/${logo.id}/file?variant=black`, operacional);
    expect(black.statusCode).toBe(200);
    expect(await pixel(black.rawPayload, 50, 30)).toEqual({ r: 0, g: 0, b: 0, a: 255 });
    expect((await pixel(black.rawPayload, 2, 2)).a).toBe(0);
    const white = await call('GET', `/api/logos/${logo.id}/file?variant=white`, operacional);
    expect(await pixel(white.rawPayload, 50, 30)).toEqual({ r: 255, g: 255, b: 255, a: 255 });
    const color = await call('GET', `/api/logos/${logo.id}/file`, operacional);
    expect((await pixel(color.rawPayload, 50, 30)).r).toBe(0xc0);
    expect((await call('GET', `/api/logos/${logo.id}/file?variant=roxo`, operacional)).statusCode).toBe(404);

    // A lista traz as versões
    const list = await call('GET', '/api/clients', operacional);
    expect(Object.keys(list.json().clients[0].logos[0].variants).sort()).toEqual(['black', 'white']);
  });

  it('imagem sem transparência não gera as versões, mas aceita upload manual e geração posterior', async () => {
    const designer = await userSession(env, 'designer');
    const clientId = (await call('POST', '/api/clients', designer, { name: 'ACSO' })).json().client.id;
    const opaque = await sharp({ create: { width: 80, height: 40, channels: 3, background: { r: 10, g: 20, b: 30 } } }).jpeg().toBuffer();
    const up = await addLogo(designer, clientId, 'Principal', opaque, 'logo.jpg');
    expect(up.statusCode).toBe(201);
    expect(up.json().autoVariants).toBe(false);
    expect(up.json().autoMessage).toMatch(/fundo transparente/);
    const logoId = up.json().logo.id;
    expect(up.json().logo.variants).toEqual({});

    // gerar à força numa imagem opaca é recusado
    expect((await call('POST', `/api/clients/${clientId}/logos/${logoId}/variants/black/generate`, designer)).statusCode).toBe(422);

    // upload manual da versão branca
    const { payload, headers } = multipart({}, { name: 'branco.png', data: await transparentLogo() });
    const manual = await env.app.inject({ method: 'POST', url: `/api/clients/${clientId}/logos/${logoId}/variants/white`, payload, headers: { ...headers, cookie: designer } });
    expect(manual.statusCode).toBe(201);
    expect(manual.json().client.logos[0].variants.white).toMatchObject({ auto: false, fileName: 'branco.png' });
    expect((await call('GET', `/api/logos/${logoId}/file?variant=white`, designer)).statusCode).toBe(200);
    expect((await call('GET', `/api/logos/${logoId}/file?variant=black`, designer)).statusCode).toBe(404);

    expect((await call('DELETE', `/api/clients/${clientId}/logos/${logoId}/variants/white`, designer)).statusCode).toBe(204);
    expect((await call('DELETE', `/api/clients/${clientId}/logos/${logoId}/variants/white`, designer)).statusCode).toBe(404);
  });

  it('regera a versão apagada e copia a versão escolhida para o projeto; apagar o logotipo remove os arquivos', async () => {
    const designer = await userSession(env, 'designer');
    const clientId = (await call('POST', '/api/clients', designer, { name: 'ACSO' })).json().client.id;
    const logoId = (await addLogo(designer, clientId, 'Principal', await transparentLogo())).json().logo.id;
    expect((await call('DELETE', `/api/clients/${clientId}/logos/${logoId}/variants/black`, designer)).statusCode).toBe(204);
    const regen = await call('POST', `/api/clients/${clientId}/logos/${logoId}/variants/black/generate`, designer);
    expect(regen.statusCode).toBe(201);
    expect(regen.json().client.logos[0].variants.black.auto).toBe(true);

    const project = (await call('POST', '/api/projects', designer, { name: 'B', media: 'divulgacao', kind: 'basic', formatId: 'billboard' })).json().project;
    const copy = await call('POST', `/api/projects/${project.id}/assets/from-logo`, designer, { logoId, variant: 'white' });
    expect(copy.statusCode).toBe(201);
    const served = await call('GET', `/api/projects/${project.id}/assets/${copy.json().assetId}`, designer);
    expect(await pixel(served.rawPayload, 50, 30)).toEqual({ r: 255, g: 255, b: 255, a: 255 });

    const files = async () => (await fs.readdir(path.join(env.dataDir, 'logos'))).sort();
    expect(await files()).toHaveLength(3);
    expect((await call('DELETE', `/api/clients/${clientId}/logos/${logoId}`, designer)).statusCode).toBe(204);
    expect(await files()).toHaveLength(0);
  });

  it('busca por nome e paginação; sem page devolve todos', async () => {
    const designer = await userSession(env, 'designer');
    for (const name of ['Banco Alfa', 'Banco Beta', 'Cervejaria Gama', 'Delta 100%', 'Épsilon']) {
      await call('POST', '/api/clients', designer, { name });
    }
    const all = (await call('GET', '/api/clients', designer)).json();
    expect(all.clients).toHaveLength(5);
    expect(all.total).toBe(5);

    const p1 = (await call('GET', '/api/clients?page=1&pageSize=2', designer)).json();
    expect(p1.clients.map((c: { name: string }) => c.name)).toEqual(['Banco Alfa', 'Banco Beta']);
    expect(p1).toMatchObject({ total: 5, page: 1, pageSize: 2, pages: 3 });
    const p3 = (await call('GET', '/api/clients?page=3&pageSize=2', designer)).json();
    expect(p3.clients.map((c: { name: string }) => c.name)).toEqual(['Épsilon']);

    const q = (await call('GET', '/api/clients?q=banco&page=1&pageSize=10', designer)).json();
    expect(q.clients).toHaveLength(2);
    expect(q.total).toBe(2);
    // % é texto comum na busca
    expect((await call('GET', '/api/clients?q=100%25&page=1', designer)).json().total).toBe(1);
    expect((await call('GET', '/api/clients?q=zzz&page=1', designer)).json()).toMatchObject({ clients: [], total: 0, pages: 1 });
    expect((await call('GET', '/api/clients?page=0', designer)).statusCode).toBe(400);
  });

  it('ordena pelo nome: A→Z por padrão e Z→A com order=desc (vale na paginação)', async () => {
    const designer = await userSession(env, 'designer');
    for (const name of ['banco beta', 'Banco Alfa', 'Cervejaria Gama', 'Épsilon']) await call('POST', '/api/clients', designer, { name });
    const names = async (qs: string) => (await call('GET', `/api/clients${qs}`, designer)).json().clients.map((c: { name: string }) => c.name);
    expect(await names('')).toEqual(['Banco Alfa', 'banco beta', 'Cervejaria Gama', 'Épsilon']);
    expect(await names('?order=asc')).toEqual(['Banco Alfa', 'banco beta', 'Cervejaria Gama', 'Épsilon']);
    expect(await names('?order=desc')).toEqual(['Épsilon', 'Cervejaria Gama', 'banco beta', 'Banco Alfa']);
    expect(await names('?page=1&pageSize=2&order=desc')).toEqual(['Épsilon', 'Cervejaria Gama']);
    expect(await names('?page=2&pageSize=2&order=desc')).toEqual(['banco beta', 'Banco Alfa']);
    expect((await call('GET', '/api/clients?order=nome', designer)).statusCode).toBe(400);
  });
});
