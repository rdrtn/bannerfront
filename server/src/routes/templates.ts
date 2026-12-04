import { createEmptyProject, DIVULGACAO_FORMAT_IDS, findFormat, PROJECT_SCHEMA_VERSION } from '@bannerfront/shared';
import type { FastifyInstance } from 'fastify';
import fs from 'node:fs/promises';
import { z } from 'zod';
import { audit, requirePermission } from '../auth.js';
import { assetsDir } from '../storage.js';
import { avulsoStatusOf, computeTemplateInfo, packFormats, packStatusOf, readInfo, type PackFormatRow } from '../templateInfo.js';
import type { AppContext } from '../app.js';

const nameBody = z.object({ name: z.string().trim().min(1, 'Informe o nome do template.').max(160) });

interface PackRow {
  id: string;
  name: string;
  created_at: Date;
  updated_at: Date;
}

interface AvulsoRow {
  id: string;
  name: string;
  format_id: string;
  width: number;
  height: number;
  template_info: unknown;
  updated_at: Date;
  created_at: Date;
}

const uuid = z.uuid();

export function registerTemplateRoutes(app: FastifyInstance, { pool, config }: AppContext): void {
  const notFound = { error: 'not_found', message: 'Template não encontrado.' };

  async function formatsOf(packIds: string[]): Promise<Map<string, PackFormatRow[]>> {
    const map = new Map<string, PackFormatRow[]>();
    if (packIds.length === 0) return map;
    const { rows } = await pool.query<PackFormatRow & { pack_id: string }>(
      'SELECT id, format_id, template_info, pack_id FROM projects WHERE pack_id = ANY($1::uuid[])',
      [packIds],
    );
    for (const r of rows) map.set(r.pack_id, [...(map.get(r.pack_id) ?? []), r]);
    return map;
  }

  const packJson = (p: PackRow, rows: PackFormatRow[]) => ({
    id: p.id,
    name: p.name,
    createdAt: p.created_at.toISOString(),
    updatedAt: p.updated_at.toISOString(),
    status: packStatusOf(rows),
    formats: packFormats(rows),
  });

  const avulsoJson = (r: AvulsoRow) => {
    const info = readInfo(r.template_info);
    const status = avulsoStatusOf(r.template_info);
    return {
      id: r.id,
      name: r.name,
      formatId: r.format_id,
      formatLabel: findFormat(r.format_id)?.label ?? `${r.width}x${r.height}`,
      width: r.width,
      height: r.height,
      complete: status.complete,
      label: status.label,
      slots: info.slots,
      issues: info.issues,
      createdAt: r.created_at.toISOString(),
      updatedAt: r.updated_at.toISOString(),
    };
  };

  /** Todos os templates: pacotes de divulgação e avulsos. `?usable=1` só os completos (os que o Criativos Rápidos oferece). */
  app.get('/api/templates', { preHandler: requirePermission('creatives:read') }, async (request) => {
    const usable = (request.query as { usable?: string }).usable === '1';
    const packs = (await pool.query<PackRow>('SELECT id, name, created_at, updated_at FROM template_packs ORDER BY updated_at DESC')).rows;
    const formats = await formatsOf(packs.map((p) => p.id));
    const avulsos = (
      await pool.query<AvulsoRow>(
        `SELECT id, name, format_id, width, height, template_info, created_at, updated_at
           FROM projects WHERE is_template AND pack_id IS NULL ORDER BY updated_at DESC`,
      )
    ).rows;
    let packList = packs.map((p) => packJson(p, formats.get(p.id) ?? []));
    let avulsoList = avulsos.map(avulsoJson);
    if (usable) {
      packList = packList.filter((p) => p.status.complete);
      avulsoList = avulsoList.filter((a) => a.complete);
    }
    return { packs: packList, avulsos: avulsoList };
  });

  app.get<{ Params: { id: string } }>('/api/template-packs/:id', { preHandler: requirePermission('creatives:read') }, async (request, reply) => {
    if (!uuid.safeParse(request.params.id).success) return reply.code(404).send(notFound);
    const { rows } = await pool.query<PackRow>('SELECT id, name, created_at, updated_at FROM template_packs WHERE id = $1', [request.params.id]);
    if (!rows[0]) return reply.code(404).send(notFound);
    const formats = await formatsOf([rows[0].id]);
    return { pack: packJson(rows[0], formats.get(rows[0].id) ?? []) };
  });

  /** Cria o pacote com os 3 templates da divulgação, ainda vazios (rascunho até ficarem completos). */
  app.post('/api/template-packs', { preHandler: requirePermission('templates:write') }, async (request, reply) => {
    const body = nameBody.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'invalid_request', message: body.error.issues[0]?.message ?? 'Dados inválidos.' });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const pack = (
        await client.query<PackRow>('INSERT INTO template_packs (name, created_by) VALUES ($1, $2) RETURNING id, name, created_at, updated_at', [body.data.name, request.user!.id])
      ).rows[0]!;
      const rows: PackFormatRow[] = [];
      for (const formatId of DIVULGACAO_FORMAT_IDS) {
        const doc = createEmptyProject({ kind: 'basic', formatId });
        const info = await computeTemplateInfo(pool, config, doc);
        const label = findFormat(formatId)?.label ?? formatId;
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO projects (name, client, client_id, is_template, pack_id, template_info, media, kind, format_id, width, height, schema_version, data, created_by, updated_by)
           VALUES ($1, NULL, NULL, true, $2, $3, 'divulgacao', 'basic', $4, $5, $6, $7, $8, $9, $9) RETURNING id`,
          [`${body.data.name} — ${label}`, pack.id, JSON.stringify(info), formatId, doc.canvas.width, doc.canvas.height, PROJECT_SCHEMA_VERSION, JSON.stringify(doc), request.user!.id],
        );
        rows.push({ id: inserted.rows[0]!.id, format_id: formatId, template_info: info });
      }
      await client.query('COMMIT');
      await audit(pool, request.user!.id, 'template_pack_created', 'template_pack', pack.id, { name: pack.name });
      return reply.code(201).send({ pack: packJson(pack, rows) });
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  });

  app.put<{ Params: { id: string } }>('/api/template-packs/:id', { preHandler: requirePermission('templates:write') }, async (request, reply) => {
    if (!uuid.safeParse(request.params.id).success) return reply.code(404).send(notFound);
    const body = nameBody.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'invalid_request', message: body.error.issues[0]?.message ?? 'Dados inválidos.' });
    const { rows } = await pool.query<PackRow>('UPDATE template_packs SET name = $2, updated_at = now() WHERE id = $1 RETURNING id, name, created_at, updated_at', [request.params.id, body.data.name]);
    if (!rows[0]) return reply.code(404).send(notFound);
    await pool.query(
      `UPDATE projects p SET name = $2 || ' — ' || CASE p.format_id WHEN 'billboard' THEN 'Billboard' WHEN 'retangulo-medio' THEN 'Retângulo Médio' WHEN 'mobile' THEN 'Mobile' ELSE p.format_id END
        WHERE p.pack_id = $1`,
      [request.params.id, body.data.name],
    );
    const formats = await formatsOf([rows[0].id]);
    return { pack: packJson(rows[0], formats.get(rows[0].id) ?? []) };
  });

  app.delete<{ Params: { id: string } }>('/api/template-packs/:id', { preHandler: requirePermission('templates:write') }, async (request, reply) => {
    if (!uuid.safeParse(request.params.id).success) return reply.code(404).send(notFound);
    const ids = (await pool.query<{ id: string }>('SELECT id FROM projects WHERE pack_id = $1', [request.params.id])).rows.map((r) => r.id);
    const { rowCount } = await pool.query('DELETE FROM template_packs WHERE id = $1', [request.params.id]);
    if (!rowCount) return reply.code(404).send(notFound);
    await Promise.all(ids.map((id) => fs.rm(assetsDir(config, id), { recursive: true, force: true })));
    await audit(pool, request.user!.id, 'template_pack_deleted', 'template_pack', request.params.id);
    return reply.code(204).send();
  });
}
