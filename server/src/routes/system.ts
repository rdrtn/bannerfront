import fs from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { audit, requirePermission } from '../auth.js';
import type { AppContext } from '../app.js';

async function dirSize(dir: string): Promise<number> {
  let total = 0;
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) total += await dirSize(full);
    else if (entry.isFile()) total += (await fs.stat(full)).size;
  }
  return total;
}

export function registerSystemRoutes(app: FastifyInstance, { pool, config }: AppContext): void {
  // Público: usado pelo healthcheck do Docker.
  app.get('/api/health', async (_request, reply) => {
    try {
      await pool.query('SELECT 1');
      return { status: 'ok' };
    } catch {
      return reply.code(503).send({ status: 'db_unavailable' });
    }
  });

  app.get('/api/system/info', { preHandler: requirePermission('system:manage') }, async () => {
    const counts = await pool.query<{ users: string; projects: string; fonts: string; sessions: string }>(
      `SELECT (SELECT count(*) FROM users) AS users, (SELECT count(*) FROM projects) AS projects,
              (SELECT count(*) FROM fonts) AS fonts, (SELECT count(*) FROM sessions WHERE expires_at > now()) AS sessions`,
    );
    const c = counts.rows[0]!;
    return {
      counts: { users: Number(c.users), projects: Number(c.projects), fonts: Number(c.fonts), activeSessions: Number(c.sessions) },
      disk: {
        fontsBytes: await dirSize(path.join(config.dataDir, 'fonts')),
        tempBytes: await dirSize(path.join(config.dataDir, 'tmp')),
      },
    };
  });

  // Limpa temporários e sessões vencidas. Não mexe em projetos nem em fontes.
  app.post('/api/system/clear-temp', { preHandler: requirePermission('system:manage') }, async (request) => {
    const tmp = path.join(config.dataDir, 'tmp');
    const freedBytes = await dirSize(tmp);
    await fs.rm(tmp, { recursive: true, force: true });
    await fs.mkdir(tmp, { recursive: true });
    const expired = await pool.query('DELETE FROM sessions WHERE expires_at <= now()');
    await audit(pool, request.user!.id, 'temp_cleared', 'system', undefined, { freedBytes });
    return { freedBytes, expiredSessionsRemoved: expired.rowCount ?? 0 };
  });

  const bannersQuery = z.object({
    q: z.string().trim().max(120).optional(),
    origin: z.enum(['all', 'criativo', 'animacao']).default('all'),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
  });

  /**
   * Listagem corrida de todos os banners do sistema (só do administrador): os criativos gerados pelo
   * Criativos Rápidos e as animações feitas no editor. Templates não entram. Mais recentes primeiro.
   */
  app.get('/api/system/banners', { preHandler: requirePermission('system:manage') }, async (request, reply) => {
    const query = bannersQuery.safeParse(request.query);
    if (!query.success) return reply.code(400).send({ error: 'invalid_request', message: 'Filtro inválido.' });
    const { q, origin, page, pageSize } = query.data;
    const params: unknown[] = [];
    const where = ['NOT p.is_template'];
    if (origin === 'criativo') where.push('p.campaign_id IS NOT NULL');
    if (origin === 'animacao') where.push('p.campaign_id IS NULL');
    if (q) {
      params.push(`%${q.replace(/[\\%_]/g, '\\$&')}%`);
      where.push(`(p.name ILIKE $${params.length} OR p.client ILIKE $${params.length} OR p.subject ILIKE $${params.length} OR c.name ILIKE $${params.length} OR u.name ILIKE $${params.length})`);
    }
    const from = `FROM projects p LEFT JOIN campaigns c ON c.id = p.campaign_id LEFT JOIN users u ON u.id = p.created_by WHERE ${where.join(' AND ')}`;
    const total = Number((await pool.query<{ n: string }>(`SELECT count(*) AS n ${from}`, params)).rows[0]!.n);
    params.push(pageSize, (page - 1) * pageSize);
    const { rows } = await pool.query<{
      id: string; name: string; client: string | null; subject: string | null; media: string; format_id: string; width: number; height: number;
      campaign_id: string | null; campaign_name: string | null; created_by_name: string | null; created_at: Date; updated_at: Date;
    }>(
      `SELECT p.id, p.name, p.client, p.subject, p.media, p.format_id, p.width, p.height, p.campaign_id, c.name AS campaign_name,
              u.name AS created_by_name, p.created_at, p.updated_at
         ${from} ORDER BY p.created_at DESC, p.id LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );
    return {
      banners: rows.map((r) => ({
        id: r.id,
        name: r.name,
        origin: r.campaign_id ? 'criativo' : 'animacao',
        campaignId: r.campaign_id,
        campaignName: r.campaign_name,
        client: r.client,
        subject: r.subject,
        media: r.media,
        formatId: r.format_id,
        width: r.width,
        height: r.height,
        createdBy: r.created_by_name,
        createdAt: r.created_at.toISOString(),
        updatedAt: r.updated_at.toISOString(),
      })),
      total,
      page,
      pageSize,
      pages: Math.max(1, Math.ceil(total / pageSize)),
    };
  });

  app.get('/api/audit', { preHandler: requirePermission('system:manage') }, async () => {
    const { rows } = await pool.query<{
      id: string;
      action: string;
      entity: string | null;
      entity_id: string | null;
      meta: unknown;
      created_at: Date;
      user_name: string | null;
    }>(
      `SELECT a.id, a.action, a.entity, a.entity_id, a.meta, a.created_at, u.name AS user_name
         FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
        ORDER BY a.id DESC LIMIT 200`,
    );
    return {
      entries: rows.map((r) => ({
        id: Number(r.id),
        action: r.action,
        entity: r.entity,
        entityId: r.entity_id,
        meta: r.meta,
        userName: r.user_name,
        createdAt: r.created_at.toISOString(),
      })),
    };
  });
}
