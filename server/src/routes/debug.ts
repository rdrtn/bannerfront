import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { audit, requirePermission } from '../auth.js';
import type { AppContext } from '../app.js';
import { DEBUG_MAX_ROWS, DEBUG_RETENTION_DAYS } from '../debug.js';

const listQuery = z.object({
  level: z.enum(['all', 'error', 'warn', 'info']).default('all'),
  source: z.enum(['all', 'server', 'client']).default('all'),
  q: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
  sort: z.enum(['createdAt', 'level', 'source', 'user', 'path', 'message']).default('createdAt'),
  dir: z.enum(['asc', 'desc']).optional(),
});

/** Coluna → expressão SQL (lista fechada). O nível ordena por gravidade (erro, aviso, informação), não por ordem alfabética. */
const LOG_SORT: Record<string, string> = {
  createdAt: 'id',
  level: "CASE level WHEN 'error' THEN 0 WHEN 'warn' THEN 1 ELSE 2 END",
  source: 'source',
  user: 'lower(user_name)',
  path: 'lower(path)',
  message: 'lower(message)',
};

const clientReport = z.object({
  level: z.enum(['error', 'warn', 'info']).default('error'),
  message: z.string().max(4000),
  url: z.string().max(500).optional(),
  stack: z.string().max(12_000).optional(),
  context: z.record(z.string(), z.unknown()).optional(),
});

interface Row {
  id: string;
  created_at: Date;
  level: string;
  source: string;
  user_name: string | null;
  method: string | null;
  path: string | null;
  status: number | null;
  duration_ms: number | null;
  message: string;
  details: unknown;
}

const toEntry = (r: Row) => ({
  id: Number(r.id),
  createdAt: r.created_at.toISOString(),
  level: r.level,
  source: r.source,
  userName: r.user_name,
  method: r.method,
  path: r.path,
  status: r.status,
  durationMs: r.duration_ms,
  message: r.message,
  details: r.details,
});

export function registerDebugRoutes(app: FastifyInstance, { pool, debug }: AppContext): void {
  // Público: o selo de build (inclusive na tela de login) mostra a flag "Debug".
  app.get('/api/debug/status', async () => ({ enabled: debug.enabled }));

  app.put('/api/debug/status', { preHandler: requirePermission('system:manage') }, async (request) => {
    const { enabled } = z.object({ enabled: z.boolean() }).parse(request.body);
    await debug.setEnabled(enabled);
    await audit(pool, request.user!.id, enabled ? 'debug_enabled' : 'debug_disabled', 'system');
    await debug.log({ level: 'info', source: 'server', message: 'Debug ligado', userId: request.user!.id, userName: request.user!.name });
    return { enabled: debug.enabled, retentionDays: DEBUG_RETENTION_DAYS, maxRows: DEBUG_MAX_ROWS };
  });

  app.get('/api/debug/logs', { preHandler: requirePermission('system:manage') }, async (request) => {
    const query = listQuery.parse(request.query);
    const where: string[] = [];
    const params: unknown[] = [];
    if (query.level !== 'all') where.push(`level = $${params.push(query.level)}`);
    if (query.source !== 'all') where.push(`source = $${params.push(query.source)}`);
    if (query.q) {
      const like = `%${query.q.replace(/[\\%_]/g, '\\$&')}%`;
      const n = params.push(like);
      where.push(`(message ILIKE $${n} OR path ILIKE $${n} OR user_name ILIKE $${n} OR details::text ILIKE $${n})`);
    }
    const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = Number((await pool.query<{ n: string }>(`SELECT count(*) AS n FROM debug_logs ${w}`, params)).rows[0]!.n);
    const dir = (query.dir ?? (query.sort === 'createdAt' ? 'desc' : 'asc')) === 'desc' ? 'DESC' : 'ASC';
    const rows = await pool.query<Row>(
      `SELECT * FROM debug_logs ${w} ORDER BY ${LOG_SORT[query.sort]!} ${dir} NULLS LAST, id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, query.pageSize, (query.page - 1) * query.pageSize],
    );
    return {
      entries: rows.rows.map(toEntry),
      total,
      page: query.page,
      pageSize: query.pageSize,
      pages: Math.max(1, Math.ceil(total / query.pageSize)),
      enabled: debug.enabled,
      retentionDays: DEBUG_RETENTION_DAYS,
      maxRows: DEBUG_MAX_ROWS,
    };
  });

  app.get('/api/debug/logs/download', { preHandler: requirePermission('system:manage') }, async (request, reply) => {
    const rows = await pool.query<Row>('SELECT * FROM debug_logs ORDER BY id DESC LIMIT $1', [DEBUG_MAX_ROWS]);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    reply.header('content-type', 'application/json; charset=utf-8');
    reply.header('content-disposition', `attachment; filename="framer-debug-${stamp}.json"`);
    await audit(pool, request.user!.id, 'debug_downloaded', 'system');
    return JSON.stringify({ exportedAt: new Date().toISOString(), entries: rows.rows.map(toEntry) }, null, 2);
  });

  app.delete('/api/debug/logs', { preHandler: requirePermission('system:manage') }, async (request) => {
    const r = await pool.query('DELETE FROM debug_logs');
    await audit(pool, request.user!.id, 'debug_cleared', 'system', undefined, { removed: r.rowCount ?? 0 });
    return { removed: r.rowCount ?? 0 };
  });

  // Erros capturados no navegador (window.onerror, promessas rejeitadas, console.error). Só gravam com o debug ligado.
  app.post('/api/debug/client', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (request, reply) => {
    if (!debug.enabled) return reply.code(204).send();
    const body = clientReport.parse(request.body);
    await debug.log({
      level: body.level,
      source: 'client',
      message: body.message,
      userId: request.user?.id ?? null,
      userName: request.user?.name ?? null,
      path: body.url,
      details: { stack: body.stack, context: body.context },
    });
    return reply.code(204).send();
  });
}
