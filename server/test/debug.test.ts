import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEBUG_MAX_ROWS, DebugLog, noteTiming, requestDiagnostics, sanitizeDetails } from '../src/debug.js';
import { setupEnv, TEST_DATABASE_URL, userSession, type TestEnv } from './helpers.js';

describe('sanitizeDetails', () => {
  it('remove campos sensíveis, corta textos longos e limita a profundidade', () => {
    const out = sanitizeDetails({ ok: 1, password: 'x', nested: { Authorization: 'Bearer y', senhaAtual: 'z', fine: 'a' }, long: 'a'.repeat(5000) }) as Record<string, any>;
    expect(out.ok).toBe(1);
    expect(out.password).toBe('[removido]');
    expect(out.nested.Authorization).toBe('[removido]');
    expect(out.nested.senhaAtual).toBe('[removido]');
    expect(out.nested.fine).toBe('a');
    expect(out.long.length).toBeLessThan(2100);
    let deep: any = 'fim';
    for (let i = 0; i < 10; i++) deep = { a: deep };
    expect(JSON.stringify(sanitizeDetails(deep))).toContain('profundo demais');
  });
});

describe('noteTiming', () => {
  it('anota as etapas só dentro de uma requisição e limita a quantidade', () => {
    expect(() => noteTiming('fora', 5)).not.toThrow();
    const store = { timings: [] as Array<Record<string, unknown>> };
    requestDiagnostics.run(store as never, () => {
      noteTiming('gerar pacote', 1234.6, { imagens: 2 });
      for (let i = 0; i < 50; i++) noteTiming('x', 1);
    });
    expect(store.timings[0]).toEqual({ etapa: 'gerar pacote', ms: 1235, imagens: 2 });
    expect(store.timings.length).toBe(30);
  });
});

describe.skipIf(!TEST_DATABASE_URL)('debug e logs (precisa de TEST_DATABASE_URL)', () => {
  let env: TestEnv;

  beforeAll(async () => {
    env = await setupEnv();
  });
  afterAll(async () => {
    await env.close();
  });
  beforeEach(async () => {
    await env.pool.query('TRUNCATE users, projects, fonts, audit_log, debug_logs RESTART IDENTITY CASCADE');
  });

  const toggle = (cookie: string, enabled: boolean) => env.app.inject({ method: 'PUT', url: '/api/debug/status', payload: { enabled }, headers: { cookie } });
  const status = async () => (await env.app.inject({ method: 'GET', url: '/api/debug/status' })).json().enabled;
  const logs = async (cookie: string, query = '') => (await env.app.inject({ method: 'GET', url: `/api/debug/logs${query}`, headers: { cookie } })).json();

  it('começa desligado, e o status é público (o selo de build mostra a flag até na tela de login)', async () => {
    expect(await status()).toBe(false);
  });

  it('só o administrador liga, desliga e lê os logs', async () => {
    const designer = await userSession(env, 'designer');
    expect((await toggle(designer, true)).statusCode).toBe(403);
    expect((await env.app.inject({ method: 'GET', url: '/api/debug/logs', headers: { cookie: designer } })).statusCode).toBe(403);
    expect((await env.app.inject({ method: 'DELETE', url: '/api/debug/logs', headers: { cookie: designer } })).statusCode).toBe(403);
    expect((await env.app.inject({ method: 'GET', url: '/api/debug/logs/download', headers: { cookie: designer } })).statusCode).toBe(403);
    const admin = await userSession(env, 'admin');
    expect((await toggle(admin, true)).json().enabled).toBe(true);
    expect(await status()).toBe(true);
    expect((await toggle(admin, false)).json().enabled).toBe(false);
    expect(await status()).toBe(false);
  });

  it('desligado, não grava nada (nem respostas de erro nem relatos do navegador)', async () => {
    const admin = await userSession(env, 'admin');
    await env.app.inject({ method: 'GET', url: '/api/projects/00000000-0000-0000-0000-000000000000', headers: { cookie: admin } });
    const r = await env.app.inject({ method: 'POST', url: '/api/debug/client', payload: { message: 'boom' } });
    expect(r.statusCode).toBe(204);
    expect((await logs(admin)).total).toBe(0);
  });

  it('ordena o registro por coluna; nível por gravidade e Quando do mais novo para o mais antigo por padrão', async () => {
    const admin = await userSession(env, 'admin');
    await toggle(admin, true);
    await env.pool.query('TRUNCATE debug_logs RESTART IDENTITY');
    for (const [level, message] of [['info', 'b'], ['error', 'c'], ['warn', 'a']] as const) {
      await env.app.inject({ method: 'POST', url: '/api/debug/client', headers: { cookie: admin }, payload: { level, message } });
    }
    const order = async (query: string) => (await logs(admin, `?${query}`)).entries.map((e: { message: string }) => e.message);
    expect(await order('')).toEqual(['a', 'c', 'b']); // mais novo primeiro
    expect(await order('sort=createdAt&dir=asc')).toEqual(['b', 'c', 'a']);
    expect(await order('sort=level&dir=asc')).toEqual(['c', 'a', 'b']); // erro, aviso, informação
    expect(await order('sort=level&dir=desc')).toEqual(['b', 'a', 'c']);
    expect(await order('sort=message&dir=asc')).toEqual(['a', 'b', 'c']);
    expect(await order('sort=message&dir=desc')).toEqual(['c', 'b', 'a']);
    expect((await env.app.inject({ method: 'GET', url: '/api/debug/logs?sort=1;drop', headers: { cookie: admin } })).statusCode).toBeGreaterThanOrEqual(400);
  });

  it('ligado, registra respostas 4xx, relatos do navegador (com usuário) e ignora o 401 de rotina do /auth/me', async () => {
    const admin = await userSession(env, 'admin');
    await toggle(admin, true);
    await env.pool.query('TRUNCATE debug_logs RESTART IDENTITY');

    await env.app.inject({ method: 'GET', url: '/api/auth/me' }); // não logado: rotina
    expect((await logs(admin)).total).toBe(0);

    await env.app.inject({ method: 'GET', url: '/api/projects/00000000-0000-0000-0000-000000000000', headers: { cookie: admin } });
    const report = await env.app.inject({
      method: 'POST',
      url: '/api/debug/client',
      headers: { cookie: admin },
      payload: { message: 'TypeError: x is undefined', stack: 'at foo', url: '/animacoes/abc', context: { layer: { id: 'l1', password: 'segredo' } } },
    });
    expect(report.statusCode).toBe(204);

    const all = await logs(admin);
    expect(all.total).toBe(2);
    const client = all.entries.find((e: any) => e.source === 'client');
    expect(client.level).toBe('error');
    expect(client.message).toBe('TypeError: x is undefined');
    expect(client.path).toBe('/animacoes/abc');
    expect(client.userName).toBeTruthy();
    expect(JSON.stringify(client.details)).not.toContain('segredo');
    expect(client.details.context.layer.id).toBe('l1');
    const server = all.entries.find((e: any) => e.source === 'server');
    expect(server.status).toBe(404);
    expect(server.method).toBe('GET');

    expect((await logs(admin, '?source=client')).total).toBe(1);
    expect((await logs(admin, '?level=error')).total).toBe(1);
    expect((await logs(admin, '?q=TypeError')).total).toBe(1);
    expect((await logs(admin, '?q=nada-parecido')).total).toBe(0);
  });

  it('baixa o registro em JSON e limpa tudo', async () => {
    const admin = await userSession(env, 'admin');
    await toggle(admin, true);
    await env.app.inject({ method: 'POST', url: '/api/debug/client', payload: { message: 'um erro', level: 'warn' } });
    const dl = await env.app.inject({ method: 'GET', url: '/api/debug/logs/download', headers: { cookie: admin } });
    expect(dl.statusCode).toBe(200);
    expect(dl.headers['content-disposition']).toContain('attachment');
    expect(dl.json().entries.some((e: any) => e.message === 'um erro')).toBe(true);
    const del = await env.app.inject({ method: 'DELETE', url: '/api/debug/logs', headers: { cookie: admin } });
    expect(del.json().removed).toBeGreaterThan(0);
    expect((await logs(admin)).total).toBe(0);
  });

  it('a limpeza apaga o que passou de 7 dias e o que excede o limite de linhas', async () => {
    const admin = await userSession(env, 'admin');
    await toggle(admin, true);
    await env.pool.query('TRUNCATE debug_logs RESTART IDENTITY');
    await env.pool.query(`INSERT INTO debug_logs (level, source, message, created_at) VALUES ('info','server','velho', now() - interval '8 days')`);
    await env.pool.query(`INSERT INTO debug_logs (level, source, message) SELECT 'info','server','novo '||g FROM generate_series(1, $1::int) g`, [DEBUG_MAX_ROWS + 20]);
    await new DebugLog(env.pool).prune();
    const left = Number((await env.pool.query('SELECT count(*) AS n FROM debug_logs')).rows[0].n);
    expect(left).toBe(DEBUG_MAX_ROWS);
    expect((await env.pool.query(`SELECT 1 FROM debug_logs WHERE message = 'velho'`)).rowCount).toBe(0);
  });
});
