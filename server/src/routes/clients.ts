import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { audit, requirePermission } from '../auth.js';
import type { Permission } from '@bannerfront/shared';
import { ImageError, inspectImage } from '../images.js';
import { makeMonochrome, NotTransparentError, VARIANT_LABEL, type LogoVariant, type MonoVariant } from '../logoVariants.js';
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

interface VariantRow {
  logo_id: string;
  variant: MonoVariant;
  ext: 'png' | 'jpg' | 'webp';
  mime_type: string;
  file_name: string;
  width: number;
  height: number;
  bytes: number;
  auto: boolean;
}

const VARIANT_COLUMNS = 'logo_id, variant, ext, mime_type, file_name, width, height, bytes, auto';

const toVariant = (v: VariantRow) => ({ fileName: v.file_name, width: v.width, height: v.height, bytes: v.bytes, auto: v.auto });

const LOGO_COLUMNS = 'id, client_id, label, ext, mime_type, file_name, width, height, bytes, created_at';

const toLogo = (l: LogoRow, variants: VariantRow[] = []) => ({
  id: l.id,
  clientId: l.client_id,
  label: l.label,
  mimeType: l.mime_type,
  fileName: l.file_name,
  width: l.width,
  height: l.height,
  bytes: l.bytes,
  /** Versões monocromáticas existentes (preto e/ou branco). O colorido é o próprio logotipo. */
  variants: Object.fromEntries(variants.filter((v) => v.logo_id === l.id).map((v) => [v.variant, toVariant(v)])) as Partial<Record<MonoVariant, ReturnType<typeof toVariant>>>,
});

const nameBody = z.object({ name: z.string().trim().min(1, 'Informe o nome.').max(120) });
const uuid = z.uuid();

export const logosDir = (dataDir: string) => path.join(dataDir, 'logos');
export const logoFilePath = (dataDir: string, l: Pick<LogoRow, 'id' | 'ext'>) => path.join(logosDir(dataDir), `${l.id}.${l.ext}`);
export const variantFilePath = (dataDir: string, v: Pick<VariantRow, 'logo_id' | 'variant' | 'ext'>) =>
  path.join(logosDir(dataDir), `${v.logo_id}.${v.variant}.${v.ext}`);

export interface LogoFile {
  path: string;
  ext: 'png' | 'jpg' | 'webp';
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  fileName: string;
  width: number;
  height: number;
  bytes: number;
}

/**
 * Arquivo do logotipo na versão pedida (colorido, preto ou branco). Devolve null se o logotipo
 * não existe, não é do cliente (quando informado) ou não tem essa versão.
 */
export async function resolveLogoFile(
  pool: AppContext['pool'],
  dataDir: string,
  logoId: string,
  variant: LogoVariant,
  clientId?: string | null,
): Promise<LogoFile | null> {
  const logo = await pool.query<LogoRow>(
    `SELECT ${LOGO_COLUMNS} FROM client_logos WHERE id = $1 AND ($2::uuid IS NULL OR client_id = $2)`,
    [logoId, clientId ?? null],
  );
  const l = logo.rows[0];
  if (!l) return null;
  if (variant === 'color') {
    return { path: logoFilePath(dataDir, l), ext: l.ext, mimeType: l.mime_type as LogoFile['mimeType'], fileName: l.file_name, width: l.width, height: l.height, bytes: l.bytes };
  }
  const v = await pool.query<VariantRow>(`SELECT ${VARIANT_COLUMNS} FROM client_logo_variants WHERE logo_id = $1 AND variant = $2`, [logoId, variant]);
  const row = v.rows[0];
  if (!row) return null;
  return { path: variantFilePath(dataDir, row), ext: row.ext, mimeType: row.mime_type as LogoFile['mimeType'], fileName: row.file_name, width: row.width, height: row.height, bytes: row.bytes };
}

const variantParam = z.enum(['black', 'white']);

/**
 * Clientes e programas (da TV) são a mesma coisa para o sistema: um nome com logotipos (colorido, preto e branco).
 * Ficam na mesma tabela, separados pela coluna `kind`, e as rotas são as mesmas em /api/clients e /api/programs.
 */
interface OwnerSpec {
  kind: 'client' | 'program';
  base: string;
  noun: string;
  perms: { read: Permission; write: Permission; delete: Permission };
}

export function registerClientRoutes(app: FastifyInstance, ctx: AppContext): void {
  registerOwnerRoutes(app, ctx, { kind: 'client', base: '/api/clients', noun: 'cliente', perms: { read: 'clients:read', write: 'clients:write', delete: 'clients:delete' } });
  registerOwnerRoutes(app, ctx, { kind: 'program', base: '/api/programs', noun: 'programa', perms: { read: 'programs:read', write: 'programs:write', delete: 'programs:delete' } });
  registerLogoFileRoutes(app, ctx);
}

function registerOwnerRoutes(app: FastifyInstance, { pool, config }: AppContext, spec: OwnerSpec): void {
  const { kind, base } = spec;
  const Noun = spec.noun[0]!.toUpperCase() + spec.noun.slice(1);
  const notFound = { error: 'not_found', message: `${Noun} não encontrado.` };
  const dupMessage = { error: `duplicate_${kind}`, message: `Já existe um ${spec.noun} com esse nome.` };

  async function variantsOf(logoIds: string[]): Promise<VariantRow[]> {
    if (logoIds.length === 0) return [];
    const { rows } = await pool.query<VariantRow>(`SELECT ${VARIANT_COLUMNS} FROM client_logo_variants WHERE logo_id = ANY($1::uuid[])`, [logoIds]);
    return rows;
  }

  async function clientWithLogos(id: string) {
    const { rows } = await pool.query<ClientRow>('SELECT id, name, created_at FROM clients WHERE id = $1 AND kind = $2', [id, kind]);
    if (!rows[0]) return null;
    const logos = await pool.query<LogoRow>(`SELECT ${LOGO_COLUMNS} FROM client_logos WHERE client_id = $1 ORDER BY created_at`, [id]);
    const variants = await variantsOf(logos.rows.map((l) => l.id));
    return { id: rows[0].id, name: rows[0].name, logos: logos.rows.map((l) => toLogo(l, variants)) };
  }

  /** Gera (ou regera) a versão monocromática pelo canal alfa do logotipo colorido e grava o arquivo. */
  async function generateVariant(logo: LogoRow, variant: MonoVariant, userId: string): Promise<void> {
    const source = await fs.readFile(logoFilePath(config.dataDir, logo));
    const mono = await makeMonochrome(source, variant);
    await saveVariant(logo, variant, { data: mono.data, ext: 'png', mimeType: 'image/png', width: mono.width, height: mono.height }, `${logo.label}-${VARIANT_LABEL[variant]}.png`, true, userId);
  }

  async function saveVariant(
    logo: LogoRow,
    variant: MonoVariant,
    file: { data: Buffer; ext: 'png' | 'jpg' | 'webp'; mimeType: string; width: number; height: number },
    fileName: string,
    auto: boolean,
    userId: string,
  ): Promise<void> {
    const old = await pool.query<VariantRow>(`SELECT ${VARIANT_COLUMNS} FROM client_logo_variants WHERE logo_id = $1 AND variant = $2`, [logo.id, variant]);
    await pool.query(
      `INSERT INTO client_logo_variants (logo_id, variant, ext, mime_type, file_name, width, height, bytes, auto, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (logo_id, variant) DO UPDATE
         SET ext = $3, mime_type = $4, file_name = $5, width = $6, height = $7, bytes = $8, auto = $9, created_by = $10, created_at = now()`,
      [logo.id, variant, file.ext, file.mimeType, fileName.slice(0, 255), file.width, file.height, file.data.length, auto, userId],
    );
    await fs.mkdir(logosDir(config.dataDir), { recursive: true });
    await fs.writeFile(variantFilePath(config.dataDir, { logo_id: logo.id, variant, ext: file.ext }), file.data);
    if (old.rows[0] && old.rows[0].ext !== file.ext) await fs.rm(variantFilePath(config.dataDir, old.rows[0]), { force: true });
  }

  async function logoOf(clientId: string, logoId: string): Promise<LogoRow | null> {
    if (!uuid.safeParse(clientId).success || !uuid.safeParse(logoId).success) return null;
    const { rows } = await pool.query<LogoRow>(`SELECT ${LOGO_COLUMNS} FROM client_logos WHERE id = $1 AND client_id = $2`, [logoId, clientId]);
    return rows[0] ?? null;
  }

  const listQuery = z.object({
    q: z.string().trim().max(120).optional(),
    page: z.coerce.number().int().min(1).optional(),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    /** Ordem pelo nome: A→Z (padrão) ou Z→A. */
    order: z.enum(['asc', 'desc']).default('asc'),
  });

  /**
   * Lista de clientes. Sem `page` devolve todos (é o que os seletores usam); com `page` devolve
   * só aquela página e o total, e `q` filtra pelo nome.
   */
  app.get(base, { preHandler: requirePermission(spec.perms.read) }, async (request, reply) => {
    const query = listQuery.safeParse(request.query);
    if (!query.success) return reply.code(400).send({ error: 'invalid_request', message: 'Busca inválida.' });
    const { q, page, pageSize, order } = query.data;
    const params: unknown[] = [kind];
    let where = 'WHERE kind = $1';
    if (q) {
      params.push(`%${q.replace(/[\\%_]/g, '\\$&')}%`);
      where += ` AND name ILIKE $2`;
    }
    const total = Number((await pool.query<{ n: string }>(`SELECT count(*) AS n FROM clients ${where}`, params)).rows[0]!.n);
    let paging = '';
    if (page) {
      params.push(pageSize, (page - 1) * pageSize);
      paging = `LIMIT $${params.length - 1} OFFSET $${params.length}`;
    }
    const { rows } = await pool.query<ClientRow>(`SELECT id, name, created_at FROM clients ${where} ORDER BY lower(name) ${order === 'desc' ? 'DESC' : 'ASC'}, id ${paging}`, params);
    const ids = rows.map((c) => c.id);
    const logos = ids.length
      ? await pool.query<LogoRow>(`SELECT ${LOGO_COLUMNS} FROM client_logos WHERE client_id = ANY($1::uuid[]) ORDER BY created_at`, [ids])
      : { rows: [] as LogoRow[] };
    const variants = await variantsOf(logos.rows.map((l) => l.id));
    return {
      [`${kind}s`]: rows.map((c) => ({
        id: c.id,
        name: c.name,
        logos: logos.rows.filter((l) => l.client_id === c.id).map((l) => toLogo(l, variants)),
      })),
      total,
      ...(page ? { page, pageSize, pages: Math.max(1, Math.ceil(total / pageSize)) } : {}),
    };
  });

  app.post(base, { preHandler: requirePermission(spec.perms.write) }, async (request, reply) => {
    const body = nameBody.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'invalid_request', message: body.error.issues[0]?.message ?? 'Dados inválidos.' });
    try {
      const { rows } = await pool.query<ClientRow>('INSERT INTO clients (name, kind, created_by) VALUES ($1, $2, $3) RETURNING id, name, created_at', [
        body.data.name,
        kind,
        request.user!.id,
      ]);
      await audit(pool, request.user!.id, `${kind}_created`, kind, rows[0]!.id, { name: body.data.name });
      return reply.code(201).send({ [kind]: { id: rows[0]!.id, name: rows[0]!.name, logos: [] } });
    } catch (err) {
      if ((err as { code?: string }).code === '23505') {
        return reply.code(409).send(dupMessage);
      }
      throw err;
    }
  });

  app.patch<{ Params: { id: string } }>(`${base}/:id`, { preHandler: requirePermission(spec.perms.write) }, async (request, reply) => {
    if (!uuid.safeParse(request.params.id).success) return reply.code(404).send(notFound);
    const body = nameBody.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'invalid_request', message: body.error.issues[0]?.message ?? 'Dados inválidos.' });
    try {
      const r = await pool.query('UPDATE clients SET name = $2 WHERE id = $1 AND kind = $3', [request.params.id, body.data.name, kind]);
      if (!r.rowCount) return reply.code(404).send(notFound);
      if (kind === 'client') {
        // O nome também fica nos projetos e campanhas (entra no nome dos ZIPs); acompanha a mudança.
        await pool.query('UPDATE projects SET client = $2 WHERE client_id = $1', [request.params.id, body.data.name]);
        await pool.query('UPDATE campaigns SET client_name = $2 WHERE client_id = $1', [request.params.id, body.data.name]);
      }
    } catch (err) {
      if ((err as { code?: string }).code === '23505') {
        return reply.code(409).send(dupMessage);
      }
      throw err;
    }
    return { [kind]: await clientWithLogos(request.params.id) };
  });

  app.delete<{ Params: { id: string } }>(`${base}/:id`, { preHandler: requirePermission(spec.perms.delete) }, async (request, reply) => {
    if (!uuid.safeParse(request.params.id).success) return reply.code(404).send(notFound);
    const client = await clientWithLogos(request.params.id);
    if (!client) return reply.code(404).send(notFound);
    // Os logotipos já inseridos em projetos são cópias, então apagar o cliente não afeta nenhum projeto.
    const { rows } = await pool.query<LogoRow>(`SELECT ${LOGO_COLUMNS} FROM client_logos WHERE client_id = $1`, [request.params.id]);
    const variants = await variantsOf(rows.map((l) => l.id));
    await pool.query('DELETE FROM clients WHERE id = $1 AND kind = $2', [request.params.id, kind]);
    await Promise.all([
      ...rows.map((l) => fs.rm(logoFilePath(config.dataDir, l), { force: true })),
      ...variants.map((v) => fs.rm(variantFilePath(config.dataDir, v), { force: true })),
    ]);
    await audit(pool, request.user!.id, `${kind}_deleted`, kind, request.params.id, { name: client.name });
    return reply.code(204).send();
  });

  app.post<{ Params: { id: string } }>(`${base}/:id/logos`, { preHandler: requirePermission(spec.perms.write) }, async (request, reply) => {
    if (!uuid.safeParse(request.params.id).success) return reply.code(404).send(notFound);
    const exists = await pool.query('SELECT 1 FROM clients WHERE id = $1 AND kind = $2', [request.params.id, kind]);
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
    await audit(pool, request.user!.id, `${kind}_logo_added`, kind, request.params.id, { label: logo.label });

    // Versões preta e branca: saem sozinhas quando o logotipo é PNG/WebP com fundo transparente.
    let autoMessage: string | null = null;
    for (const variant of ['black', 'white'] as const) {
      try {
        await generateVariant(logo, variant, request.user!.id);
      } catch (err) {
        if (err instanceof NotTransparentError) autoMessage = err.message;
        else throw err;
      }
    }
    const variants = await variantsOf([logo.id]);
    return reply.code(201).send({ logo: toLogo(logo, variants), autoVariants: autoMessage === null, ...(autoMessage ? { autoMessage } : {}) });
  });

  app.delete<{ Params: { id: string; logoId: string } }>(
    `${base}/:id/logos/:logoId`,
    { preHandler: requirePermission(spec.perms.write) },
    async (request, reply) => {
      if (!uuid.safeParse(request.params.id).success || !uuid.safeParse(request.params.logoId).success) return reply.code(404).send(notFound);
      const variants = await variantsOf([request.params.logoId]);
      const { rows } = await pool.query<LogoRow>(`DELETE FROM client_logos WHERE id = $1 AND client_id = $2 RETURNING ${LOGO_COLUMNS}`, [
        request.params.logoId,
        request.params.id,
      ]);
      if (!rows[0]) return reply.code(404).send({ error: 'not_found', message: 'Logotipo não encontrado.' });
      await fs.rm(logoFilePath(config.dataDir, rows[0]), { force: true });
      await Promise.all(variants.map((v) => fs.rm(variantFilePath(config.dataDir, v), { force: true })));
      return reply.code(204).send();
    },
  );

  /** Envia a versão preta ou branca à mão (substitui a que existe, gerada ou não). */
  app.post<{ Params: { id: string; logoId: string; variant: string } }>(
    `${base}/:id/logos/:logoId/variants/:variant`,
    { preHandler: requirePermission(spec.perms.write) },
    async (request, reply) => {
      const variant = variantParam.safeParse(request.params.variant);
      const logo = await logoOf(request.params.id, request.params.logoId);
      if (!variant.success || !logo) return reply.code(404).send({ error: 'not_found', message: 'Logotipo não encontrado.' });
      if (!request.isMultipart()) return reply.code(400).send({ error: 'invalid_request', message: 'Envie a imagem como multipart/form-data.' });
      let upload: { name: string; data: Buffer } | null = null;
      for await (const part of request.parts()) {
        if (part.type === 'file') {
          if (part.fieldname === 'file' && !upload) upload = { name: part.filename || 'logotipo', data: await part.toBuffer() };
          else await part.toBuffer();
        }
      }
      if (!upload) return reply.code(400).send({ error: 'invalid_request', message: 'Selecione a imagem.' });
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
      await saveVariant(logo, variant.data, { data: upload.data, ...info }, upload.name, false, request.user!.id);
      await audit(pool, request.user!.id, `${kind}_logo_variant_set`, kind, request.params.id, { label: logo.label, variant: variant.data, auto: false });
      return reply.code(201).send({ [kind]: await clientWithLogos(request.params.id) });
    },
  );

  /** Gera de novo a versão preta ou branca a partir do logotipo colorido. */
  app.post<{ Params: { id: string; logoId: string; variant: string } }>(
    `${base}/:id/logos/:logoId/variants/:variant/generate`,
    { preHandler: requirePermission(spec.perms.write) },
    async (request, reply) => {
      const variant = variantParam.safeParse(request.params.variant);
      const logo = await logoOf(request.params.id, request.params.logoId);
      if (!variant.success || !logo) return reply.code(404).send({ error: 'not_found', message: 'Logotipo não encontrado.' });
      try {
        await generateVariant(logo, variant.data, request.user!.id);
      } catch (err) {
        if (err instanceof NotTransparentError) return reply.code(422).send({ error: 'not_transparent', message: err.message });
        throw err;
      }
      await audit(pool, request.user!.id, `${kind}_logo_variant_set`, kind, request.params.id, { label: logo.label, variant: variant.data, auto: true });
      return reply.code(201).send({ [kind]: await clientWithLogos(request.params.id) });
    },
  );

  app.delete<{ Params: { id: string; logoId: string; variant: string } }>(
    `${base}/:id/logos/:logoId/variants/:variant`,
    { preHandler: requirePermission(spec.perms.write) },
    async (request, reply) => {
      const variant = variantParam.safeParse(request.params.variant);
      const logo = await logoOf(request.params.id, request.params.logoId);
      if (!variant.success || !logo) return reply.code(404).send({ error: 'not_found', message: 'Logotipo não encontrado.' });
      const { rows } = await pool.query<VariantRow>(`DELETE FROM client_logo_variants WHERE logo_id = $1 AND variant = $2 RETURNING ${VARIANT_COLUMNS}`, [logo.id, variant.data]);
      if (!rows[0]) return reply.code(404).send({ error: 'not_found', message: 'Essa versão não existe.' });
      await fs.rm(variantFilePath(config.dataDir, rows[0]), { force: true });
      return reply.code(204).send();
    },
  );
}

function registerLogoFileRoutes(app: FastifyInstance, { pool, config }: AppContext): void {
  async function findLogo(id: string): Promise<LogoRow | null> {
    if (!uuid.safeParse(id).success) return null;
    const { rows } = await pool.query<LogoRow>(`SELECT ${LOGO_COLUMNS} FROM client_logos WHERE id = $1`, [id]);
    return rows[0] ?? null;
  }

  app.get<{ Params: { logoId: string }; Querystring: { variant?: string } }>('/api/logos/:logoId/file', { preHandler: requirePermission('clients:read') }, async (request, reply) => {
    const variant = z.enum(['color', 'black', 'white']).default('color').safeParse(request.query.variant);
    if (!variant.success || !uuid.safeParse(request.params.logoId).success) return reply.code(404).send({ error: 'not_found', message: 'Logotipo não encontrado.' });
    const file = await resolveLogoFile(pool, config.dataDir, request.params.logoId, variant.data);
    if (!file) return reply.code(404).send({ error: 'not_found', message: 'Logotipo não encontrado.' });
    return reply
      .header('content-type', MIME_BY_EXT[file.ext])
      .header('cache-control', 'private, no-cache')
      .send(await fs.readFile(file.path));
  });

  /** Copia o logotipo para as imagens do projeto (o projeto não depende mais do cadastro do cliente). */
  app.post<{ Params: { id: string } }>('/api/projects/:id/assets/from-logo', { preHandler: requirePermission('projects:write') }, async (request, reply) => {
    if (!uuid.safeParse(request.params.id).success) return reply.code(404).send({ error: 'not_found', message: 'Projeto não encontrado.' });
    const body = z.object({ logoId: z.string(), variant: z.enum(['color', 'black', 'white']).default('color') }).safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'invalid_request', message: 'Escolha um logotipo.' });
    const project = await pool.query('SELECT 1 FROM projects WHERE id = $1', [request.params.id]);
    if (!project.rowCount) return reply.code(404).send({ error: 'not_found', message: 'Projeto não encontrado.' });
    if (!uuid.safeParse(body.data.logoId).success) return reply.code(404).send({ error: 'not_found', message: 'Logotipo não encontrado.' });
    const logo = await resolveLogoFile(pool, config.dataDir, body.data.logoId, body.data.variant);
    if (!logo) return reply.code(404).send({ error: 'not_found', message: 'Logotipo não encontrado.' });

    const assetId = `a${randomBytes(5).toString('hex')}`;
    await fs.mkdir(assetsDir(config, request.params.id), { recursive: true });
    await fs.copyFile(logo.path, assetPath(config, request.params.id, assetId, logo.ext));
    return reply.code(201).send({
      assetId,
      asset: { kind: 'image', fileName: logo.fileName, mimeType: logo.mimeType, width: logo.width, height: logo.height, bytes: logo.bytes },
    });
  });
}
