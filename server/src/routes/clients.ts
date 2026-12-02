import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { audit, requirePermission } from '../auth.js';
import { ImageError, inspectImage } from '../images.js';
import { assetPath, assetsDir, MIME_BY_EXT } from '../storage.js';
import type { AppContext } from '../app.js';

interface ClientRow {
  id: string;
  name: string;
  created_at: Date;
}

interface LogoRow {
  id: string;
  client_id: string;
  label: string;
  ext: 'png' | 'jpg' | 'webp';
  mime_type: string;
  file_name: string;
  width: number;
  height: number;
  bytes: number;
  created_at: Date;
}

const LOGO_COLUMNS = 'id, client_id, label, ext, mime_type, file_name, width, height, bytes, created_at';

const toLogo = (l: LogoRow) => ({
  id: l.id,
  clientId: l.client_id,
  label: l.label,
  mimeType: l.mime_type,
  fileName: l.file_name,
  width: l.width,
  height: l.height,
  bytes: l.bytes,
});

const nameBody = z.object({ name: z.string().trim().min(1, 'Informe o nome do cliente.').max(120) });
const uuid = z.uuid();

export const logosDir = (dataDir: string) => path.join(dataDir, 'logos');
export const logoFilePath = (dataDir: string, l: Pick<LogoRow, 'id' | 'ext'>) => path.join(logosDir(dataDir), `${l.id}.${l.ext}`);

export function registerClientRoutes(app: FastifyInstance, { pool, config }: AppContext): void {
  const notFound = { error: 'not_found', message: 'Cliente não encontrado.' };

  async function clientWithLogos(id: string) {
    const { rows } = await pool.query<ClientRow>('SELECT id, name, created_at FROM clients WHERE id = $1', [id]);
    if (!rows[0]) return null;
    const logos = await pool.query<LogoRow>(`SELECT ${LOGO_COLUMNS} FROM client_logos WHERE client_id = $1 ORDER BY created_at`, [id]);
    return { id: rows[0].id, name: rows[0].name, logos: logos.rows.map(toLogo) };
  }

  app.get('/api/clients', { preHandler: requirePermission('clients:read') }, async () => {
    const { rows } = await pool.query<ClientRow>('SELECT id, name, created_at FROM clients ORDER BY lower(name)');
    const logos = await pool.query<LogoRow>(`SELECT ${LOGO_COLUMNS} FROM client_logos ORDER BY created_at`);
    return {
      clients: rows.map((c) => ({
        id: c.id,
        name: c.name,
        logos: logos.rows.filter((l) => l.client_id === c.id).map(toLogo),
      })),
    };
  });

  app.post('/api/clients', { preHandler: requirePermission('clients:write') }, async (request, reply) => {
    const body = nameBody.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'invalid_request', message: body.error.issues[0]?.message ?? 'Dados inválidos.' });
    try {
      const { rows } = await pool.query<ClientRow>('INSERT INTO clients (name, created_by) VALUES ($1, $2) RETURNING id, name, created_at', [
        body.data.name,
        request.user!.id,
      ]);
      await audit(pool, request.user!.id, 'client_created', 'client', rows[0]!.id, { name: body.data.name });
      return reply.code(201).send({ client: { id: rows[0]!.id, name: rows[0]!.name, logos: [] } });
    } catch (err) {
      if ((err as { code?: string }).code === '23505') {
        return reply.code(409).send({ error: 'duplicate_client', message: 'Já existe um cliente com esse nome.' });
      }
      throw err;
    }
  });

  app.patch<{ Params: { id: string } }>('/api/clients/:id', { preHandler: requirePermission('clients:write') }, async (request, reply) => {
    if (!uuid.safeParse(request.params.id).success) return reply.code(404).send(notFound);
    const body = nameBody.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'invalid_request', message: body.error.issues[0]?.message ?? 'Dados inválidos.' });
    try {
      const r = await pool.query('UPDATE clients SET name = $2 WHERE id = $1', [request.params.id, body.data.name]);
      if (!r.rowCount) return reply.code(404).send(notFound);
      // O nome também fica nos projetos e campanhas (entra no nome dos ZIPs); acompanha a mudança.
      await pool.query('UPDATE projects SET client = $2 WHERE client_id = $1', [request.params.id, body.data.name]);
      await pool.query('UPDATE campaigns SET client_name = $2 WHERE client_id = $1', [request.params.id, body.data.name]);
    } catch (err) {
      if ((err as { code?: string }).code === '23505') {
        return reply.code(409).send({ error: 'duplicate_client', message: 'Já existe um cliente com esse nome.' });
      }
      throw err;
    }
    return { client: await clientWithLogos(request.params.id) };
  });

  app.delete<{ Params: { id: string } }>('/api/clients/:id', { preHandler: requirePermission('clients:delete') }, async (request, reply) => {
    if (!uuid.safeParse(request.params.id).success) return reply.code(404).send(notFound);
    const client = await clientWithLogos(request.params.id);
    if (!client) return reply.code(404).send(notFound);
    // Os logotipos já inseridos em projetos são cópias, então apagar o cliente não afeta nenhum projeto.
    const { rows } = await pool.query<LogoRow>(`SELECT ${LOGO_COLUMNS} FROM client_logos WHERE client_id = $1`, [request.params.id]);
    await pool.query('DELETE FROM clients WHERE id = $1', [request.params.id]);
    await Promise.all(rows.map((l) => fs.rm(logoFilePath(config.dataDir, l), { force: true })));
    await audit(pool, request.user!.id, 'client_deleted', 'client', request.params.id, { name: client.name });
    return reply.code(204).send();
  });

  app.post<{ Params: { id: string } }>('/api/clients/:id/logos', { preHandler: requirePermission('clients:write') }, async (request, reply) => {
    if (!uuid.safeParse(request.params.id).success) return reply.code(404).send(notFound);
    const exists = await pool.query('SELECT 1 FROM clients WHERE id = $1', [request.params.id]);
    if (!exists.rowCount) return reply.code(404).send(notFound);
    if (!request.isMultipart()) {
      return reply.code(400).send({ error: 'invalid_request', message: 'Envie a imagem como multipart/form-data.' });
    }

    let upload: { name: string; data: Buffer } | null = null;
    let label = '';
    for await (const part of request.parts()) {
      if (part.type === 'file') {
        if (part.fieldname === 'file' && !upload) upload = { name: part.filename || 'logotipo', data: await part.toBuffer() };
        else await part.toBuffer();
      } else if (part.fieldname === 'label' && typeof part.value === 'string') {
        label = part.value.trim();
      }
    }
    if (!upload) return reply.code(400).send({ error: 'invalid_request', message: 'Selecione a imagem do logotipo.' });
    if (upload.data.length > config.maxImageBytes) {
      return reply.code(413).send({ error: 'file_too_large', message: `A imagem passa de ${Math.round(config.maxImageBytes / 1_000_000)} MB.` });
    }
    let info;
    try {
      info = await inspectImage(upload.data);
    } catch (err) {
      if (err instanceof ImageError) return reply.code(422).send({ error: 'invalid_image', message: err.message });
      throw err;
    }

    const name = label || upload.name.replace(/\.[^.]+$/, '');
    const { rows } = await pool.query<LogoRow>(
      `INSERT INTO client_logos (client_id, label, ext, mime_type, file_name, width, height, bytes, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING ${LOGO_COLUMNS}`,
      [request.params.id, name.slice(0, 120), info.ext, info.mimeType, upload.name.slice(0, 255), info.width, info.height, upload.data.length, request.user!.id],
    );
    const logo = rows[0]!;
    await fs.mkdir(logosDir(config.dataDir), { recursive: true });
    await fs.writeFile(logoFilePath(config.dataDir, logo), upload.data);
    await audit(pool, request.user!.id, 'client_logo_added', 'client', request.params.id, { label: logo.label });
    return reply.code(201).send({ logo: toLogo(logo) });
  });

  app.delete<{ Params: { id: string; logoId: string } }>(
    '/api/clients/:id/logos/:logoId',
    { preHandler: requirePermission('clients:write') },
    async (request, reply) => {
      if (!uuid.safeParse(request.params.id).success || !uuid.safeParse(request.params.logoId).success) return reply.code(404).send(notFound);
      const { rows } = await pool.query<LogoRow>(`DELETE FROM client_logos WHERE id = $1 AND client_id = $2 RETURNING ${LOGO_COLUMNS}`, [
        request.params.logoId,
        request.params.id,
      ]);
      if (!rows[0]) return reply.code(404).send({ error: 'not_found', message: 'Logotipo não encontrado.' });
      await fs.rm(logoFilePath(config.dataDir, rows[0]), { force: true });
      return reply.code(204).send();
    },
  );

  async function findLogo(id: string): Promise<LogoRow | null> {
    if (!uuid.safeParse(id).success) return null;
    const { rows } = await pool.query<LogoRow>(`SELECT ${LOGO_COLUMNS} FROM client_logos WHERE id = $1`, [id]);
    return rows[0] ?? null;
  }

  app.get<{ Params: { logoId: string } }>('/api/logos/:logoId/file', { preHandler: requirePermission('clients:read') }, async (request, reply) => {
    const logo = await findLogo(request.params.logoId);
    if (!logo) return reply.code(404).send({ error: 'not_found', message: 'Logotipo não encontrado.' });
    return reply
      .header('content-type', MIME_BY_EXT[logo.ext])
      .header('cache-control', 'private, max-age=3600')
      .send(await fs.readFile(logoFilePath(config.dataDir, logo)));
  });

  /** Copia o logotipo para as imagens do projeto (o projeto não depende mais do cadastro do cliente). */
  app.post<{ Params: { id: string } }>('/api/projects/:id/assets/from-logo', { preHandler: requirePermission('projects:write') }, async (request, reply) => {
    if (!uuid.safeParse(request.params.id).success) return reply.code(404).send({ error: 'not_found', message: 'Projeto não encontrado.' });
    const body = z.object({ logoId: z.string() }).safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'invalid_request', message: 'Escolha um logotipo.' });
    const project = await pool.query('SELECT 1 FROM projects WHERE id = $1', [request.params.id]);
    if (!project.rowCount) return reply.code(404).send({ error: 'not_found', message: 'Projeto não encontrado.' });
    const logo = await findLogo(body.data.logoId);
    if (!logo) return reply.code(404).send({ error: 'not_found', message: 'Logotipo não encontrado.' });

    const assetId = `a${randomBytes(5).toString('hex')}`;
    await fs.mkdir(assetsDir(config, request.params.id), { recursive: true });
    await fs.copyFile(logoFilePath(config.dataDir, logo), assetPath(config, request.params.id, assetId, logo.ext));
    return reply.code(201).send({
      assetId,
      asset: { kind: 'image', fileName: logo.file_name, mimeType: logo.mime_type, width: logo.width, height: logo.height, bytes: logo.bytes },
    });
  });
}
