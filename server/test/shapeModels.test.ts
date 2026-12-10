import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupEnv, TEST_DATABASE_URL, userSession, type TestEnv } from './helpers.js';

const data = {
  contours: [
    {
      closed: true,
      nodes: [
        { x: 0.5, y: 0 },
        { x: 1, y: 1 },
        { x: 0, y: 1 },
      ],
    },
  ],
  ratio: 1.5,
};

describe.skipIf(!TEST_DATABASE_URL)('modelos de forma (precisa de TEST_DATABASE_URL)', () => {
  let env: TestEnv;

  beforeAll(async () => {
    env = await setupEnv();
  });
  afterAll(async () => {
    await env.close();
  });
  beforeEach(async () => {
    await env.pool.query('TRUNCATE users, projects, fonts, shape_models, audit_log RESTART IDENTITY CASCADE');
  });

  const req = (cookie: string, method: 'GET' | 'POST' | 'DELETE', url: string, payload?: unknown) =>
    env.app.inject({ method, url, headers: { cookie }, ...(payload ? { payload: payload as object } : {}) });

  it('o Designer salva e a equipe vê o modelo, com o nome de quem criou', async () => {
    const a = await userSession(env, 'designer', 'a@teste.com');
    const created = await req(a, 'POST', '/api/shape-models', { name: '  Seta curva ', data });
    expect(created.statusCode).toBe(201);
    expect(created.json().model).toMatchObject({ name: 'Seta curva', mine: true, data });

    const b = await userSession(env, 'admin', 'b@teste.com');
    const list = (await req(b, 'GET', '/api/shape-models')).json().models;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ name: 'Seta curva', mine: false });
    expect(list[0].createdBy).toBeTruthy();
  });

  it('nome repetido (sem diferenciar maiúsculas) e desenho inválido são recusados', async () => {
    const a = await userSession(env, 'designer');
    await req(a, 'POST', '/api/shape-models', { name: 'Estrela', data });
    expect((await req(a, 'POST', '/api/shape-models', { name: 'ESTRELA', data })).statusCode).toBe(409);
    expect((await req(a, 'POST', '/api/shape-models', { name: '', data })).statusCode).toBe(400);
    expect((await req(a, 'POST', '/api/shape-models', { name: 'Vazio', data: { contours: [], ratio: 1 } })).statusCode).toBe(400);
    expect((await req(a, 'POST', '/api/shape-models', { name: 'Sem nós', data: { contours: [{ closed: true, nodes: [{ x: 0, y: 0 }] }], ratio: 1 } })).statusCode).toBe(400);
  });

  it('só quem criou (ou um Admin) exclui', async () => {
    const a = await userSession(env, 'designer', 'a@teste.com');
    const b = await userSession(env, 'designer', 'b@teste.com');
    const admin = await userSession(env, 'admin', 'adm@teste.com');
    const id = (await req(a, 'POST', '/api/shape-models', { name: 'Balão', data })).json().model.id as string;
    expect((await req(b, 'DELETE', `/api/shape-models/${id}`)).statusCode).toBe(403);
    expect((await req(a, 'DELETE', `/api/shape-models/${id}`)).statusCode).toBe(204);
    const id2 = (await req(a, 'POST', '/api/shape-models', { name: 'Balão 2', data })).json().model.id as string;
    expect((await req(admin, 'DELETE', `/api/shape-models/${id2}`)).statusCode).toBe(204);
    expect((await req(a, 'DELETE', `/api/shape-models/${id2}`)).statusCode).toBe(404);
  });

  it('Operacional e Atendimento não salvam; sem login, 401', async () => {
    const op = await userSession(env, 'operacional');
    expect((await req(op, 'POST', '/api/shape-models', { name: 'X', data })).statusCode).toBe(403);
    const at = await userSession(env, 'atendimento');
    expect((await req(at, 'GET', '/api/shape-models')).statusCode).toBe(403);
    expect((await env.app.inject({ method: 'GET', url: '/api/shape-models' })).statusCode).toBe(401);
  });
});
