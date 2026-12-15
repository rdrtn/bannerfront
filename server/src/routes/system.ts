import fs from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { zipSync } from 'fflate';
import { z } from 'zod';
import { audit, requirePermission } from '../auth.js';
import type { AppContext } from '../app.js';
import { buildExport, type ExportRow } from '../export.js';
import { assetsDir } from '../storage.js';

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
    sort: z.enum(['createdAt', 'name', 'origin', 'client', 'media', 'format', 'createdBy']).default('createdAt'),
    dir: z.enum(['asc', 'desc']).optional(),
  });

  /** Coluna da listagem → expressão SQL (lista fechada: nada do que vem da URL entra na consulta). Texto sem diferenciar maiúsculas; vazios por último. */
  const BANNER_SORT: Record<string, string> = {
    createdAt: 'p.created_at',
    name: 'lower(p.name)',
    origin: '(p.campaign_id IS NOT NULL)',
    client: 'lower(p.client)',
    media: 'p.media',
    format: '(p.width * p.height), p.width',
    createdBy: 'lower(u.name)',
  };

  /**
   * Listagem corrida de todos os banners do sistema (só do administrador): os criativos gerados pelo
   * Criativos Rápidos e as animações feitas no editor. Templates não entram. Mais recentes primeiro.
   */
  app.get('/api/system/banners', { preHandler: requirePermission('system:manage') }, async (request, reply) => {
    const query = bannersQuery.safeParse(request.query);
    if (!query.success) return reply.code(400).send({ error: 'invalid_request', message: 'Filtro inválido.' });
    const { q, origin, page, pageSize, sort } = query.data;
    const dir = (query.data.dir ?? (sort === 'createdAt' ? 'desc' : 'asc')) === 'desc' ? 'DESC' : 'ASC';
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
         ${from} ORDER BY ${BANNER_SORT[sort]!.split(', ').map((e) => `${e} ${dir} NULLS LAST`).join(', ')}, p.created_at DESC, p.id LIMIT $${params.length - 1} OFFSET $${params.length}`,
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

  const idsBody = z.object({ ids: z.array(z.uuid()).min(1).max(100) });
  const notBanner = { error: 'invalid_request', message: 'Envie de 1 a 100 banners.' };

  /**
   * Exclui banners em lote (só o administrador). Templates não entram. Uma campanha que ficou sem
   * nenhum banner também é removida, para não sobrar campanha vazia na lista do Criativos Rápidos.
   */
  app.post('/api/system/banners/delete', { preHandler: requirePermission('system:manage') }, async (request, reply) => {
    const body = idsBody.safeParse(request.body);
    if (!body.success) return reply.code(400).send(notBanner);
    const { rows } = await pool.query<{ id: string; name: string; campaign_id: string | null }>(
      'DELETE FROM projects WHERE id = ANY($1::uuid[]) AND NOT is_template RETURNING id, name, campaign_id',
      [body.data.ids],
    );
    await Promise.all(rows.map((r) => fs.rm(assetsDir(config, r.id), { recursive: true, force: true })));
    const campaignIds = [...new Set(rows.map((r) => r.campaign_id).filter((c): c is string => !!c))];
    let campaignsRemoved = 0;
    if (campaignIds.length) {
      const empty = await pool.query(
        'DELETE FROM campaigns c WHERE c.id = ANY($1::uuid[]) AND NOT EXISTS (SELECT 1 FROM projects p WHERE p.campaign_id = c.id)',
        [campaignIds],
      );
      campaignsRemoved = empty.rowCount ?? 0;
    }
    for (const r of rows) await audit(pool, request.user!.id, 'project_deleted', 'project', r.id, { name: r.name, bulk: rows.length > 1 });
    return { deleted: rows.length, campaignsRemoved };
  });

  /** Baixa vários banners num ZIP só (cada banner entra com o ZIP final dele, como no "Baixar ZIP" individual). */
  app.post('/api/system/banners/download', { preHandler: requirePermission('system:manage') }, async (request, reply) => {
    const body = idsBody.safeParse(request.body);
    if (!body.success) return reply.code(400).send(notBanner);
    const { rows } = await pool.query<ExportRow>(
      'SELECT id, name, client, subject, media, created_at, data FROM projects WHERE id = ANY($1::uuid[]) AND NOT is_template ORDER BY created_at DESC, id',
      [body.data.ids],
    );
    const files: Record<string, Uint8Array> = {};
    const problems: string[] = [];
    for (const row of rows) {
      const { report, zip } = await buildExport(pool, config, row);
      if (!zip || !report.zipName) {
        problems.push(`${row.name}: ${report.errors[0] ?? 'não foi possível exportar'}`);
        continue;
      }
      let name = `${report.zipName}.zip`;
      for (let n = 2; files[name]; n++) name = `${report.zipName} (${n}).zip`;
      files[name] = zip;
    }
    if (Object.keys(files).length === 0) {
      return reply.code(422).send({ error: 'export_failed', message: problems[0] ?? 'Nenhum banner encontrado.' });
    }
    await audit(pool, request.user!.id, 'banners_exported', 'system', undefined, { files: Object.keys(files).length, problems });
    const stamp = new Date().toISOString().slice(0, 10);
    return reply
      .header('content-type', 'application/zip')
      .header('content-disposition', `attachment; filename="banners_${stamp}.zip"`)
      .header('x-export-problems', String(problems.length))
      .send(Buffer.from(zipSync(files, { level: 0 })));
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
