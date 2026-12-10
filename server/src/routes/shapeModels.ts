import { SHAPE_MODEL_NAME_MAX, shapeModelDataSchema } from '@bannerfront/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { audit, requirePermission } from '../auth.js';
import type { AppContext } from '../app.js';

const MAX_MODELS = 300;

const createBody = z.object({
  name: z.string().trim().min(1, 'Dê um nome ao modelo.').max(SHAPE_MODEL_NAME_MAX, `O nome pode ter até ${SHAPE_MODEL_NAME_MAX} caracteres.`),
  data: shapeModelDataSchema,
});

interface ModelRow {
  id: string;
  name: string;
  data: unknown;
  created_by: string | null;
  created_by_name: string | null;
  created_at: Date;
}

/** Modelos de forma compartilhados pela equipe (o editor lista no card Vetor). */
export function registerShapeModelRoutes(app: FastifyInstance, { pool }: AppContext): void {
  const toApi = (r: ModelRow, userId: string) => ({
    id: r.id,
    name: r.name,
    data: r.data,
    createdBy: r.created_by_name,
    createdAt: r.created_at.toISOString(),
    mine: r.created_by === userId,
  });
  const SELECT = `SELECT m.id, m.name, m.data, m.created_by, u.name AS created_by_name, m.created_at
                    FROM shape_models m LEFT JOIN users u ON u.id = m.created_by`;

  app.get('/api/shape-models', { preHandler: requirePermission('projects:read') }, async (request) => {
    const { rows } = await pool.query<ModelRow>(`${SELECT} ORDER BY lower(m.name)`);
    return { models: rows.map((r) => toApi(r, request.user!.id)) };
  });

  app.post('/api/shape-models', { preHandler: requirePermission('projects:write') }, async (request, reply) => {
    const body = createBody.safeParse(request.body);
    if (!body.success) {
      return reply.code(400).send({ error: 'invalid_request', message: body.error.issues[0]?.message ?? 'Dados inválidos.' });
    }
    const count = await pool.query<{ n: string }>('SELECT count(*) AS n FROM shape_models');
    if (Number(count.rows[0]!.n) >= MAX_MODELS) {
      return reply.code(409).send({ error: 'too_many', message: `O limite é de ${MAX_MODELS} modelos. Exclua algum antes de salvar outro.` });
    }
    const dup = await pool.query('SELECT 1 FROM shape_models WHERE lower(name) = lower($1)', [body.data.name]);
    if (dup.rowCount) {
      return reply.code(409).send({ error: 'duplicate_name', message: 'Já existe um modelo com esse nome. Escolha outro nome.' });
    }
    const inserted = await pool.query<{ id: string }>(
      'INSERT INTO shape_models (name, data, created_by) VALUES ($1, $2, $3) RETURNING id',
      [body.data.name, JSON.stringify(body.data.data), request.user!.id],
    );
    const id = inserted.rows[0]!.id;
    await audit(pool, request.user!.id, 'shape_model.create', 'shape_model', id, { name: body.data.name });
    const { rows } = await pool.query<ModelRow>(`${SELECT} WHERE m.id = $1`, [id]);
    return reply.code(201).send({ model: toApi(rows[0]!, request.user!.id) });
  });

  app.delete<{ Params: { id: string } }>('/api/shape-models/:id', { preHandler: requirePermission('projects:write') }, async (request, reply) => {
    if (!z.uuid().safeParse(request.params.id).success) return reply.code(404).send({ error: 'not_found', message: 'Modelo não encontrado.' });
    const found = await pool.query<{ created_by: string | null; name: string }>('SELECT created_by, name FROM shape_models WHERE id = $1', [request.params.id]);
    const row = found.rows[0];
    if (!row) return reply.code(404).send({ error: 'not_found', message: 'Modelo não encontrado.' });
    // Cada pessoa apaga os seus; o Admin apaga qualquer um.
    if (row.created_by !== request.user!.id && request.user!.role !== 'admin') {
      return reply.code(403).send({ error: 'forbidden', message: 'Só quem criou o modelo (ou um Admin) pode excluí-lo.' });
    }
    await pool.query('DELETE FROM shape_models WHERE id = $1', [request.params.id]);
    await audit(pool, request.user!.id, 'shape_model.delete', 'shape_model', request.params.id, { name: row.name });
    return reply.code(204).send();
  });
}
