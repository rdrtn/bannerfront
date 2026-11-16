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
});
