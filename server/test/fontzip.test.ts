import fs from 'node:fs/promises';
import path from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { makeTestFont, multipart, setupEnv, TEST_DATABASE_URL, userSession, type TestEnv } from './helpers.js';

describe.skipIf(!TEST_DATABASE_URL)('fontes em ZIP (precisa de TEST_DATABASE_URL)', () => {
  let env: TestEnv;

  beforeAll(async () => {
    env = await setupEnv();
  });
  afterAll(async () => {
    await env.close();
  });
  beforeEach(async () => {
    await env.pool.query('TRUNCATE users, projects, fonts, audit_log RESTART IDENTITY CASCADE');
    await fs.rm(path.join(env.dataDir, 'fonts'), { recursive: true, force: true });
  });

  async function send(cookie: string, file: Buffer, name: string, license = 'true') {
    const { payload, headers } = multipart({ licenseConfirmed: license }, { name, data: file });
    return env.app.inject({ method: 'POST', url: '/api/fonts', payload, headers: { ...headers, cookie } });
  }

  it('cadastra todas as fontes do ZIP e ignora o resto', async () => {
    const cookie = await userSession(env, 'designer');
    const zip = Buffer.from(
      zipSync({
        'Familia/Familia-Regular.ttf': makeTestFont('Familia', 'Regular'),
        'Familia/Familia-Bold.ttf': makeTestFont('Familia', 'Bold', { weightClass: 700 }),
        'Familia/LICENSE.txt': strToU8('licença'),
        '__MACOSX/Familia/._Familia-Regular.ttf': strToU8('lixo'),
        'Familia/quebrada.ttf': strToU8('isto não é uma fonte de verdade, é só texto comprido'),
      }),
    );
    const r = await send(cookie, zip, 'Familia.zip');
    expect(r.statusCode).toBe(200);
    const body = r.json();
    expect(body).toMatchObject({ batch: true, added: 2, duplicates: 0, failed: 1 });
    expect(body.results.map((x: { name: string }) => x.name)).toEqual(['Familia-Bold.ttf', 'Familia-Regular.ttf', 'quebrada.ttf']);

    const list = await env.app.inject({ method: 'GET', url: '/api/fonts', headers: { cookie } });
    expect(list.json().fonts).toHaveLength(2);
  });

  it('reenviar o mesmo ZIP conta como já cadastradas', async () => {
    const cookie = await userSession(env, 'designer');
    const zip = Buffer.from(zipSync({ 'A-Regular.ttf': makeTestFont('Alfa', 'Regular') }));
    expect((await send(cookie, zip, 'A.zip')).json()).toMatchObject({ added: 1 });
    expect((await send(cookie, zip, 'A.zip')).json()).toMatchObject({ added: 0, duplicates: 1 });
  });

  it('exige a confirmação de licença e recusa ZIP sem fontes ou corrompido', async () => {
    const cookie = await userSession(env, 'designer');
    const zip = Buffer.from(zipSync({ 'A-Regular.ttf': makeTestFont('Alfa', 'Regular') }));
    expect((await send(cookie, zip, 'A.zip', 'false')).statusCode).toBe(400);
    expect((await send(cookie, Buffer.from(zipSync({ 'leia-me.txt': strToU8('oi') })), 'B.zip')).statusCode).toBe(422);
    const broken = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(40, 7)]);
    expect((await send(cookie, broken, 'C.zip')).statusCode).toBe(422);
  });
});
