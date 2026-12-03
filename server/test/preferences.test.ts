import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupEnv, TEST_DATABASE_URL, userSession, type TestEnv } from './helpers.js';

describe.skipIf(!TEST_DATABASE_URL)('preferências do usuário (precisa de TEST_DATABASE_URL)', () => {
  let env: TestEnv;

  beforeAll(async () => {
    env = await setupEnv();
  });
  afterAll(async () => {
    await env.close();
  });
  beforeEach(async () => {
    await env.pool.query('TRUNCATE users, projects, fonts, audit_log RESTART IDENTITY CASCADE');
  });

  const me = async (cookie: string) => (await env.app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie } })).json().user;
  const put = (cookie: string, payload: unknown) =>
    env.app.inject({ method: 'PUT', url: '/api/auth/preferences', payload: payload as object, headers: { cookie } });

  it('quem nunca mexeu recebe o padrão: salvamento automático a cada 1 minuto', async () => {
    const cookie = await userSession(env, 'atendimento');
    expect((await me(cookie)).preferences).toEqual({ autosaveMinutes: 1 });
  });

  it('qualquer perfil altera ou desliga o próprio salvamento automático, e vale na sessão seguinte', async () => {
    const cookie = await userSession(env, 'atendimento');
    const r = await put(cookie, { autosaveMinutes: 5 });
    expect(r.statusCode).toBe(200);
    expect(r.json().preferences).toEqual({ autosaveMinutes: 5 });
    expect((await me(cookie)).preferences.autosaveMinutes).toBe(5);

    expect((await put(cookie, { autosaveMinutes: 0 })).json().preferences.autosaveMinutes).toBe(0);
    const again = await env.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'atendimento@teste.com', password: 'senha-super-segura' } });
    expect(again.json().user.preferences.autosaveMinutes).toBe(0);
  });

  it('uma pessoa não altera a preferência de outra', async () => {
    const a = await userSession(env, 'designer', 'a@teste.com');
    const b = await userSession(env, 'designer', 'b@teste.com');
    await put(a, { autosaveMinutes: 10 });
    expect((await me(b)).preferences.autosaveMinutes).toBe(1);
  });

  it('recusa valores inválidos e campos desconhecidos; sem login, 401', async () => {
    const cookie = await userSession(env, 'designer');
    expect((await put(cookie, { autosaveMinutes: -1 })).statusCode).toBe(400);
    expect((await put(cookie, { autosaveMinutes: 1.5 })).statusCode).toBe(400);
    expect((await put(cookie, { autosaveMinutes: 999 })).statusCode).toBe(400);
    expect((await put(cookie, { outra: 1 })).statusCode).toBe(400);
    expect((await env.app.inject({ method: 'PUT', url: '/api/auth/preferences', payload: { autosaveMinutes: 2 } })).statusCode).toBe(401);
  });
});
