import fs from 'node:fs';
import path from 'node:path';
import fastifyCookie from '@fastify/cookie';
import fastifyMultipart from '@fastify/multipart';
import fastifyRateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import { resolveSession, SESSION_COOKIE } from './auth.js';
import type { Config } from './config.js';
import type { Pool } from './db.js';
import os from 'node:os';
import { DebugLog, SLOW_REQUEST_MS, inFlight, requestDiagnostics, type RequestDiagnostics } from './debug.js';
import { registerAssetRoutes } from './routes/assets.js';
import { registerDebugRoutes } from './routes/debug.js';
import { registerCampaignRoutes } from './routes/campaigns.js';
import { registerClientRoutes } from './routes/clients.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerExportRoutes } from './routes/export.js';
import { registerFontRoutes } from './routes/fonts.js';
import { registerProjectRoutes } from './routes/projects.js';
import { registerShapeModelRoutes } from './routes/shapeModels.js';
import { registerSystemRoutes } from './routes/system.js';
import { registerTemplateRoutes } from './routes/templates.js';
import { registerUserRoutes } from './routes/users.js';

export interface AppContext {
  pool: Pool;
  config: Config;
  /** Preenchido pelo buildApp: interruptor de debug e gravação dos logs. */
  debug: DebugLog;
}

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export async function buildApp(base: Omit<AppContext, 'debug'>, options: { logger?: boolean } = {}): Promise<FastifyInstance> {
  const debug = new DebugLog(base.pool);
  await debug.load();
  const ctx: AppContext = { ...base, debug };
  const { pool, config } = ctx;
  const app = Fastify({
    logger: options.logger ?? false,
    trustProxy: config.trustProxy,
    bodyLimit: 5 * 1024 * 1024,
  });

  await app.register(fastifyCookie);
  await app.register(fastifyRateLimit, { global: false });
  await app.register(fastifyMultipart, { limits: { fileSize: Math.max(config.maxFontBytes, config.maxFontZipBytes, config.maxImageBytes), files: 6, fields: 10 } });

  app.decorateRequest('user', null);
  app.decorateRequest('sessionToken', null);

  // Proteção contra CSRF: além do cookie SameSite=Lax, recusa requisições que alteram dados
  // vindas de outra origem (o navegador sempre envia Origin nesses casos).
  app.addHook('onRequest', async (request, reply) => {
    if (!request.url.startsWith('/api/') || !UNSAFE_METHODS.has(request.method)) return;
    const origin = request.headers.origin;
    if (!origin) return;
    let originHost: string;
    try {
      originHost = new URL(origin).host;
    } catch {
      return reply.code(403).send({ error: 'bad_origin', message: 'Origem inválida.' });
    }
    if (originHost === request.headers.host || config.allowedOrigins.includes(origin)) return;
    return reply.code(403).send({ error: 'bad_origin', message: 'Origem não permitida.' });
  });

  // Identifica o usuário pela sessão em toda requisição da API.
  app.addHook('onRequest', async (request) => {
    if (!request.url.startsWith('/api/')) return;
    const token = request.cookies[SESSION_COOKIE];
    if (!token) return;
    request.sessionToken = token;
    request.user = await resolveSession(pool, token, config.sessionTtlHours);
  });

  app.addHook('onSend', async (request, reply) => {
    if (request.url.startsWith('/api/')) reply.header('cache-control', 'no-store');
    reply.header('x-content-type-options', 'nosniff');
    reply.header('x-frame-options', 'SAMEORIGIN');
    reply.header('referrer-policy', 'same-origin');
  });

  // Contagem de requisições em andamento e tempos das etapas internas (para explicar uma requisição lenta no registro de debug).
  const diagnostics = new WeakMap<object, { concurrentAtStart: number; store: RequestDiagnostics }>();
  app.addHook('onRequest', (request, _reply, done) => {
    inFlight.count += 1;
    const store: RequestDiagnostics = { timings: [] };
    diagnostics.set(request, { concurrentAtStart: inFlight.count, store });
    requestDiagnostics.run(store, done);
  });

  // Debug ligado: registra respostas 4xx (exceto o "não logado" de rotina) e requisições lentas. Os 5xx são registrados no manipulador de erros.
  app.addHook('onResponse', async (request, reply) => {
    inFlight.count = Math.max(0, inFlight.count - 1);
    if (!debug.enabled || !request.url.startsWith('/api/') || request.url.startsWith('/api/debug/')) return;
    const status = reply.statusCode;
    const ms = reply.elapsedTime;
    const routine401 = status === 401 && request.url.startsWith('/api/auth/me');
    const client = status >= 400 && status < 500 && !routine401;
    const slow = status < 400 && ms >= SLOW_REQUEST_MS;
    if (!client && !slow) return;
    await debug.log({
      level: 'warn',
      source: 'server',
      message: slow ? `Requisição lenta (${Math.round(ms)} ms)` : `Resposta ${status}`,
      userId: request.user?.id ?? null,
      userName: request.user?.name ?? null,
      method: request.method,
      path: request.url,
      status,
      durationMs: ms,
      details: slow
        ? {
            requisicoesEmAndamento: { aoIniciar: diagnostics.get(request)?.concurrentAtStart ?? null, aoTerminar: inFlight.count + 1 },
            cargaDoServidor: os.loadavg().map((n) => Math.round(n * 100) / 100),
            nucleos: os.cpus().length,
            memoriaMB: Math.round(process.memoryUsage().rss / 1048576),
            etapas: diagnostics.get(request)?.store.timings ?? [],
          }
        : undefined,
    });
  });

  app.setErrorHandler((error: Error & { statusCode?: number; code?: string }, request, reply) => {
    if (error.code === 'FST_REQ_FILE_TOO_LARGE') {
      return reply.code(413).send({ error: 'file_too_large', message: 'O arquivo é maior que o limite permitido.' });
    }
    if (error.statusCode === 429) {
      return reply.code(429).send({ error: 'rate_limited', message: 'Muitas tentativas. Aguarde um minuto e tente de novo.' });
    }
    if (error.statusCode && error.statusCode < 500) {
      return reply.code(error.statusCode).send({ error: error.code ?? 'bad_request', message: error.message });
    }
    request.log.error(error);
    void debug.log({
      level: 'error',
      source: 'server',
      message: error.message || 'Erro interno',
      userId: request.user?.id ?? null,
      userName: request.user?.name ?? null,
      method: request.method,
      path: request.url,
      status: 500,
      details: { stack: error.stack, code: error.code },
    });
    return reply.code(500).send({ error: 'internal', message: 'Erro interno. Tente novamente.' });
  });

  registerAuthRoutes(app, ctx);
  registerUserRoutes(app, ctx);
  registerProjectRoutes(app, ctx);
  registerFontRoutes(app, ctx);
  registerShapeModelRoutes(app, ctx);
  registerAssetRoutes(app, ctx);
  registerClientRoutes(app, ctx);
  registerTemplateRoutes(app, ctx);
  registerCampaignRoutes(app, ctx);
  registerExportRoutes(app, ctx);
  registerSystemRoutes(app, ctx);
  registerDebugRoutes(app, ctx);

  // Front-end compilado (produção / Docker), com fallback para o roteador do React.
  if (config.webDir && fs.existsSync(path.join(config.webDir, 'index.html'))) {
    await app.register(fastifyStatic, { root: config.webDir, wildcard: false });
    app.setNotFoundHandler((request, reply) => {
      if (request.url.startsWith('/api/') || request.method !== 'GET') {
        return reply.code(404).send({ error: 'not_found', message: 'Não encontrado.' });
      }
      return reply.sendFile('index.html');
    });
  }

  return app;
}
