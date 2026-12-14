import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  applyCampaignFields,
  CTA_MAX,
  DEFAULT_FRAMING,
  DIVULGACAO_FORMAT_IDS,
  findFormat,
  framingOf,
  HEADLINE_MAX,
  HERO_MIN,
  HERO_WORK_MAX_SIDE,
  migrateProject,
  PROJECT_SCHEMA_VERSION,
  projectDocumentSchema,
  SLOT_NAMES,
  textFitters,
  zipNameDivulgacao,
  type CampaignFields,
  type Framing,
  type OutlineFont,
  type ProjectDocument,
  type SlotImage,
} from '@bannerfront/shared';
import { unzipSync, zipSync } from 'fflate';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { audit, requirePermission } from '../auth.js';
import { buildExport, loadFonts, type ExportReport, type ExportRow } from '../export.js';
import { ImageError, inspectImage, prepareHero, type ImageInfo } from '../images.js';
import { assetPath, assetsDir, MIME_BY_EXT } from '../storage.js';
import { avulsoStatusOf, packStatusOf, readInfo, type PackFormatRow } from '../templateInfo.js';
import { resolveLogoFile } from './clients.js';
import { VARIANT_LABEL, type LogoVariant } from '../logoVariants.js';
import type { AppContext } from '../app.js';

interface CampaignRow {
  id: string;
  name: string;
  media: 'divulgacao' | 'avulsa';
  subject: string | null;
  client_id: string | null;
  client_name: string;
  pack_id: string | null;
  template_id: string | null;
  pack_name: string | null;
  template_name: string | null;
  fields: StoredFields;
  created_at: Date;
  updated_at: Date;
}

/** Campos guardados na campanha. `logoId` e as imagens permitem saber o que mudou numa edição. */
interface StoredFields {
  headline?: string | null;
  ctaText?: string | null;
  logo?: (SlotImage & { logoId: string; /** Versão usada: colorido (padrão), preto ou branco. */ variant?: LogoVariant }) | null;
  hero?: (SlotImage & { original?: { width: number; height: number } }) | null;
  /** Enquadramento da imagem principal escolhido em cada formato (só os que foram mexidos). */
  framing?: Record<string, Framing>;
  /** Ajuste fino da posição do botão em cada formato (pixels a partir de onde o template o deixou). */
  ctaMove?: Record<string, { dx: number; dy: number }>;
  /** Ajuste fino da posição do texto de chamada em cada formato. */
  headlineMove?: Record<string, { dx: number; dy: number }>;
  /** Tamanho (multiplicador) e posição do logotipo em cada formato. */
  logoAdjust?: Record<string, { dx: number; dy: number; scale: number }>;
}

interface CreativeRow {
  id: string;
  name: string;
  client: string | null;
  subject: string | null;
  media: 'divulgacao' | 'avulsa';
  format_id: string;
  width: number;
  height: number;
  version: number;
  created_at: Date;
  updated_at: Date;
  template_id: string | null;
  data: unknown;
}

interface TemplateRow {
  id: string;
  name: string;
  format_id: string;
  template_info: unknown;
  data: unknown;
}

const CREATIVE_COLUMNS = 'id, name, client, subject, media, format_id, width, height, version, created_at, updated_at, template_id, data';
const CAMPAIGN_SELECT = `SELECT c.id, c.name, c.media, c.subject, c.client_id, c.client_name, c.pack_id, c.template_id, c.fields, c.created_at, c.updated_at,
       (SELECT name FROM template_packs WHERE id = c.pack_id) AS pack_name,
       (SELECT name FROM projects WHERE id = c.template_id) AS template_name
  FROM campaigns c`;

const chars = (text: string) => Array.from(text).length;

const framingSchema = z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1), zoom: z.number().min(1).max(5), fit: z.enum(['cover', 'contain', 'fill']).optional() });

const moveSchema = z.object({ dx: z.number().int().min(-3000).max(3000), dy: z.number().int().min(-3000).max(3000) });

const logoAdjustSchema = moveSchema.extend({ scale: z.number().min(0.2).max(5) });

const fieldSchemas = {
  headline: z
    .string()
    .trim()
    .min(1, 'Informe o texto de chamada.')
    .refine((v) => chars(v) <= HEADLINE_MAX, `O texto de chamada tem no máximo ${HEADLINE_MAX} caracteres.`),
  ctaText: z
    .string()
    .trim()
    .min(1, 'Informe o texto do botão.')
    .refine((v) => chars(v) <= CTA_MAX, `O texto do botão tem no máximo ${CTA_MAX} caracteres.`),
  subject: z.string().trim().min(1, 'Informe o assunto.').max(120),
  framing: z.record(z.string(), framingSchema),
  ctaMove: z.record(z.string(), moveSchema),
  headlineMove: z.record(z.string(), moveSchema),
  logoAdjust: z.record(z.string(), logoAdjustSchema),
};

const payloadSchema = z.object({
  name: z.string().trim().min(1, 'Informe o nome da campanha.').max(160),
  clientId: z.uuid('Escolha o cliente.'),
  /** Template escolhido: um pacote (mídia de divulgação) ou um template avulso. Um dos dois. */
  packId: z.uuid().optional(),
  templateId: z.uuid().optional(),
  headline: fieldSchemas.headline,
  ctaText: fieldSchemas.ctaText,
  logoId: z.uuid('Escolha o logotipo do cliente.'),
  /** Versão do logotipo: colorido, preto ou branco. */
  logoVariant: z.enum(['color', 'black', 'white']).default('color'),
  subject: fieldSchemas.subject.optional(),
  framing: fieldSchemas.framing.optional(),
  ctaMove: fieldSchemas.ctaMove.optional(),
  headlineMove: fieldSchemas.headlineMove.optional(),
  logoAdjust: fieldSchemas.logoAdjust.optional(),
});

const updatePayloadSchema = z
  .object({
    name: z.string().trim().min(1).max(160),
    headline: fieldSchemas.headline,
    ctaText: fieldSchemas.ctaText,
    logoId: z.uuid().nullable(),
    logoVariant: z.enum(['color', 'black', 'white']),
    subject: fieldSchemas.subject,
    framing: fieldSchemas.framing,
    ctaMove: fieldSchemas.ctaMove,
    headlineMove: fieldSchemas.headlineMove,
    logoAdjust: fieldSchemas.logoAdjust,
  })
  .partial();

const uuid = z.uuid();
const parseDoc = (raw: unknown): ProjectDocument => projectDocumentSchema.parse(migrateProject(raw));
const newAssetId = () => `a${randomBytes(5).toString('hex')}`;

export function registerCampaignRoutes(app: FastifyInstance, { pool, config }: AppContext): void {
  const notFound = { error: 'not_found', message: 'Campanha não encontrada.' };
  const bad = (message: string) => ({ error: 'invalid_request', message });

  // -- Leitura do corpo (multipart: `payload` em JSON + arquivo opcional `hero`) -----------------

  async function readForm(request: FastifyRequest): Promise<{ payload: unknown; hero: { name: string; data: Buffer } | null }> {
    let payload: unknown = {};
    let hero: { name: string; data: Buffer } | null = null;
    if (request.isMultipart()) {
      for await (const part of request.parts()) {
        if (part.type === 'file') {
          const data = await part.toBuffer();
          if (part.fieldname === 'hero' && !hero && data.length > 0) hero = { name: part.filename || 'imagem', data };
        } else if (part.fieldname === 'payload' && typeof part.value === 'string') {
          try {
            payload = JSON.parse(part.value);
          } catch {
            payload = null;
          }
        }
      }
    } else {
      payload = request.body;
    }
    return { payload, hero };
  }

  // -- Geração dos criativos ---------------------------------------------------------------

  /** Ajustes de texto de um banner (fonte da chamada e largura do botão), com as fontes do documento. */
  async function makeFitters(doc: ProjectDocument, base: ProjectDocument | null, overflow: string[], label: string) {
    const fonts: Record<string, OutlineFont> = await loadFonts(pool, config, doc);
    return textFitters(doc, base, fonts, overflow, label);
  }

  async function saveImage(projectId: string, assetId: string, info: ImageInfo, data: Buffer): Promise<void> {
    await fs.mkdir(assetsDir(config, projectId), { recursive: true });
    await fs.writeFile(assetPath(config, projectId, assetId, info.ext), data);
  }

  const toAsset = (info: ImageInfo, fileName: string, bytes: number): SlotImage['asset'] => ({
    kind: 'image',
    fileName: fileName.slice(0, 255),
    mimeType: info.mimeType,
    width: info.width,
    height: info.height,
    bytes,
  });

  async function rmAssets(projectIds: string[]): Promise<void> {
    await Promise.all(projectIds.map((id) => fs.rm(assetsDir(config, id), { recursive: true, force: true })));
  }

  type HeroResult =
    | { ok: true; prepared: Awaited<ReturnType<typeof prepareHero>>; field: NonNullable<StoredFields['hero']> }
    | { ok: false; status: number; body: { error: string; message: string } };

  /** Imagem principal enviada: confere o mínimo, corrige a rotação e reduz fotos muito grandes. */
  async function readHero(hero: { name: string; data: Buffer }): Promise<HeroResult> {
    if (hero.data.length > config.maxImageBytes) {
      return { ok: false, status: 413, body: { error: 'file_too_large', message: `A imagem passa de ${Math.round(config.maxImageBytes / 1_000_000)} MB.` } };
    }
    try {
      const prepared = await prepareHero(hero.data, HERO_MIN, HERO_WORK_MAX_SIDE);
      return { ok: true, prepared, field: { assetId: newAssetId(), asset: toAsset(prepared.info, hero.name, prepared.data.length), original: prepared.original } };
    } catch (err) {
      if (err instanceof ImageError) return { ok: false, status: 422, body: { error: 'invalid_image', message: err.message } };
      throw err;
    }
  }

  /** Apaga do disco as imagens que o documento não usa mais (os placeholders do template, por exemplo). */
  async function pruneAssetFiles(projectId: string, doc: ProjectDocument): Promise<void> {
    const dir = assetsDir(config, projectId);
    let names: string[];
    try {
      names = await fs.readdir(dir);
    } catch {
      return;
    }
    await Promise.all(
      names.filter((n) => !(path.parse(n).name in doc.assets)).map((n) => fs.rm(path.join(dir, n), { force: true })),
    );
  }

  const toExportRow = (c: CreativeRow): ExportRow => ({
    id: c.id,
    name: c.name,
    client: c.client,
    subject: c.subject,
    media: c.media,
    created_at: c.created_at,
    data: c.data,
  });

  async function loadCampaign(id: string): Promise<CampaignRow | null> {
    if (!uuid.safeParse(id).success) return null;
    const { rows } = await pool.query<CampaignRow>(`${CAMPAIGN_SELECT} WHERE c.id = $1`, [id]);
    return rows[0] ?? null;
  }

  async function loadCreatives(campaignId: string): Promise<CreativeRow[]> {
    const { rows } = await pool.query<CreativeRow>(
      `SELECT ${CREATIVE_COLUMNS} FROM projects WHERE campaign_id = $1`,
      [campaignId],
    );
    const order = DIVULGACAO_FORMAT_IDS as readonly string[];
    return rows.sort((a, b) => order.indexOf(a.format_id) - order.indexOf(b.format_id));
  }

  const creativeSummary = (c: CreativeRow) => ({
    id: c.id,
    name: c.name,
    formatId: c.format_id,
    formatLabel: findFormat(c.format_id)?.label ?? `${c.width}x${c.height}`,
    width: c.width,
    height: c.height,
    version: c.version,
    updatedAt: c.updated_at.toISOString(),
    templateId: c.template_id,
  });

  const campaignSummary = (c: CampaignRow) => ({
    id: c.id,
    name: c.name,
    media: c.media,
    subject: c.subject,
    clientId: c.client_id,
    clientName: c.client_name,
    packId: c.pack_id,
    templateId: c.template_id,
    templateName: c.pack_name ?? c.template_name,
    fields: {
      headline: c.fields.headline ?? null,
      ctaText: c.fields.ctaText ?? null,
      logo: c.fields.logo ? { logoId: c.fields.logo.logoId, variant: c.fields.logo.variant ?? 'color' } : null,
      hero: c.fields.hero
        ? { assetId: c.fields.hero.assetId, fileName: c.fields.hero.asset.fileName, width: c.fields.hero.asset.width, height: c.fields.hero.asset.height }
        : null,
      framing: c.fields.framing ?? {},
      ctaMove: c.fields.ctaMove ?? {},
      headlineMove: c.fields.headlineMove ?? {},
      logoAdjust: c.fields.logoAdjust ?? {},
    },
    createdAt: c.created_at.toISOString(),
    updatedAt: c.updated_at.toISOString(),
  });

  async function detail(campaign: CampaignRow, withReports: boolean) {
    const creatives = await loadCreatives(campaign.id);
    const items = [];
    for (const c of creatives) {
      let report: ExportReport | null = null;
      if (withReports) report = (await buildExport(pool, config, toExportRow(c))).report;
      items.push({ ...creativeSummary(c), report });
    }
    return { campaign: campaignSummary(campaign), creatives: items };
  }

  /** Enquadramento padrão da foto no template (o que o Designer deixou), para quando o enquadramento é reiniciado. */
  const templateFraming = (base: ProjectDocument | null): Framing => {
    const layer = base?.layers.find((l) => l.type === 'image' && l.templateSlot === 'hero-image');
    return layer && layer.type === 'image' ? framingOf(layer) : DEFAULT_FRAMING;
  };

  // -- Rotas -------------------------------------------------------------------------------

  app.get('/api/campaigns', { preHandler: requirePermission('creatives:read') }, async (request) => {
    const query = request.query as { q?: unknown; media?: unknown };
    const q = typeof query.q === 'string' ? query.q.trim().slice(0, 100) : '';
    const params: unknown[] = [];
    const where: string[] = [];
    if (q) {
      params.push(`%${q.replace(/[\\%_]/g, '\\$&')}%`);
      where.push(`(c.name ILIKE $${params.length} OR c.client_name ILIKE $${params.length} OR c.subject ILIKE $${params.length})`);
    }
    if (query.media === 'divulgacao' || query.media === 'avulsa') {
      params.push(query.media);
      where.push(`c.media = $${params.length}`);
    }
    const { rows } = await pool.query<CampaignRow>(
      `${CAMPAIGN_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY c.created_at DESC LIMIT 300`,
      params,
    );
    const ids = rows.map((r) => r.id);
    const creatives = ids.length
      ? await pool.query<{ id: string; campaign_id: string; format_id: string; width: number; height: number }>(
          'SELECT id, campaign_id, format_id, width, height FROM projects WHERE campaign_id = ANY($1::uuid[])',
          [ids],
        )
      : { rows: [] };
    const order = DIVULGACAO_FORMAT_IDS as readonly string[];
    return {
      campaigns: rows.map((c) => ({
        ...campaignSummary(c),
        formats: creatives.rows
          .filter((x) => x.campaign_id === c.id)
          .sort((a, b) => order.indexOf(a.format_id) - order.indexOf(b.format_id))
          .map((x) => ({ id: x.id, formatId: x.format_id, label: findFormat(x.format_id)?.label ?? `${x.width}x${x.height}` })),
      })),
    };
  });

  app.get<{ Params: { id: string } }>('/api/campaigns/:id', { preHandler: requirePermission('creatives:read') }, async (request, reply) => {
    const campaign = await loadCampaign(request.params.id);
    if (!campaign) return reply.code(404).send(notFound);
    return detail(campaign, true);
  });

  app.post('/api/campaigns', { preHandler: requirePermission('pieces:create') }, async (request, reply) => {
    const form = await readForm(request);
    const parsed = payloadSchema.safeParse(form.payload);
    if (!parsed.success) return reply.code(400).send(bad(parsed.error.issues[0]?.message ?? 'Dados inválidos.'));
    const input = parsed.data;
    if (!!input.packId === !!input.templateId) return reply.code(400).send(bad('Escolha o template.'));

    const client = await pool.query<{ id: string; name: string }>("SELECT id, name FROM clients WHERE id = $1 AND kind = 'client'", [input.clientId]);
    if (!client.rows[0]) return reply.code(400).send(bad('Cliente não encontrado.'));
    const clientName = client.rows[0].name;

    // Template escolhido: o pacote (3 formatos) ou o template avulso. Só os completos servem.
    const media: 'divulgacao' | 'avulsa' = input.packId ? 'divulgacao' : 'avulsa';
    const templates = new Map<string, TemplateRow>();
    /** O template declara que não usa imagem de chamada: o upload não é exigido nem guardado. */
    let noHero = false;
    if (input.packId) {
      const pack = await pool.query<{ id: string; no_hero: boolean }>('SELECT id, no_hero FROM template_packs WHERE id = $1', [input.packId]);
      if (!pack.rows[0]) return reply.code(404).send(bad('Template não encontrado.'));
      noHero = pack.rows[0].no_hero;
      const { rows } = await pool.query<TemplateRow>('SELECT id, name, format_id, template_info, data FROM projects WHERE pack_id = $1', [input.packId]);
      const status = packStatusOf(rows as unknown as PackFormatRow[], noHero);
      if (!status.complete) return reply.code(422).send({ error: 'template_incomplete', message: `Este template ainda não está completo (${status.label.toLowerCase()}).` });
      for (const r of rows) templates.set(r.format_id, r);
    } else {
      const { rows } = await pool.query<TemplateRow & { no_hero: boolean }>(
        'SELECT id, name, format_id, template_info, data, no_hero FROM projects WHERE id = $1 AND is_template AND pack_id IS NULL',
        [input.templateId],
      );
      if (!rows[0]) return reply.code(404).send(bad('Template não encontrado.'));
      noHero = rows[0].no_hero;
      if (!avulsoStatusOf(rows[0].template_info, noHero).complete) return reply.code(422).send({ error: 'template_incomplete', message: 'Este template ainda não está completo.' });
      templates.set(rows[0].format_id, rows[0]);
      if (!input.subject) return reply.code(400).send(bad('Informe o assunto.'));
    }
    const subject = media === 'avulsa' ? (input.subject ?? null) : null;

    // Logotipo do cliente, na versão escolhida (colorido, preto ou branco).
    const colorLogo = await resolveLogoFile(pool, config.dataDir, input.logoId, 'color', input.clientId);
    if (!colorLogo) return reply.code(400).send(bad('Esse logotipo não é do cliente escolhido.'));
    const resolvedLogo = await resolveLogoFile(pool, config.dataDir, input.logoId, input.logoVariant, input.clientId);
    if (!resolvedLogo) return reply.code(400).send(bad(`Esse logotipo não tem a versão ${VARIANT_LABEL[input.logoVariant]}. Gere ou envie em Clientes.`));
    const logoInfo: ImageInfo = { ext: resolvedLogo.ext, mimeType: resolvedLogo.mimeType, width: resolvedLogo.width, height: resolvedLogo.height };
    const logoFile = { path: resolvedLogo.path, info: logoInfo };
    const fields: StoredFields = {
      headline: input.headline,
      ctaText: input.ctaText,
      logo: { logoId: input.logoId, variant: input.logoVariant, assetId: newAssetId(), asset: toAsset(logoInfo, resolvedLogo.fileName, resolvedLogo.bytes) },
      hero: null,
      framing: {},
      ctaMove: {},
      headlineMove: {},
      logoAdjust: {},
    };

    // Imagem principal: obrigatória, salvo quando o template declara que não usa (nesse caso, um envio é ignorado).
    let heroUpload: Extract<HeroResult, { ok: true }> | null = null;
    if (!noHero) {
      if (!form.hero) return reply.code(400).send(bad('Envie a imagem de chamada.'));
      const hero = await readHero(form.hero);
      if (!hero.ok) return reply.code(hero.status).send(hero.body);
      heroUpload = hero;
      fields.hero = hero.field;
    }
    for (const [formatId, framing] of Object.entries(input.framing ?? {})) if (templates.has(formatId)) fields.framing![formatId] = framing;
    for (const [formatId, move] of Object.entries(input.ctaMove ?? {})) if (templates.has(formatId) && (move.dx || move.dy)) fields.ctaMove![formatId] = move;
    for (const [formatId, move] of Object.entries(input.headlineMove ?? {})) if (templates.has(formatId) && (move.dx || move.dy)) fields.headlineMove![formatId] = move;
    for (const [formatId, adj] of Object.entries(input.logoAdjust ?? {})) if (templates.has(formatId) && (adj.dx || adj.dy || adj.scale !== 1)) fields.logoAdjust![formatId] = adj;

    const campaignId = randomUUID();
    const createdProjects: string[] = [];
    const warnings: string[] = [];
    try {
      await pool.query(
        `INSERT INTO campaigns (id, name, media, subject, client_id, client_name, pack_id, template_id, fields, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [campaignId, input.name, media, subject, input.clientId, clientName, input.packId ?? null, input.templateId ?? null, JSON.stringify(fields), request.user!.id],
      );

      const order = DIVULGACAO_FORMAT_IDS as readonly string[];
      const entries = [...templates.entries()].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]));
      for (const [formatId, template] of entries) {
        const label = findFormat(formatId)?.label ?? formatId;
        const projectId = randomUUID();
        createdProjects.push(projectId);
        // O criativo leva uma cópia das imagens do template e não depende mais dele.
        await fs.cp(assetsDir(config, template.id), assetsDir(config, projectId), { recursive: true }).catch((err: NodeJS.ErrnoException) => {
          if (err.code !== 'ENOENT') throw err;
        });
        await fs.mkdir(assetsDir(config, projectId), { recursive: true });
        await fs.copyFile(logoFile.path, assetPath(config, projectId, fields.logo!.assetId, logoFile.info.ext));
        if (heroUpload) await saveImage(projectId, heroUpload.field.assetId, heroUpload.prepared.info, heroUpload.prepared.data);

        const base = parseDoc(template.data);
        const overflow: string[] = [];
        const fitters = await makeFitters(base, base, overflow, label);
        const applied = applyCampaignFields(base, toCampaignFields(fields, formatId), fitters);
        for (const slot of applied.missing.filter((m) => m !== 'hero-image')) warnings.push(`${label}: o template não usa o campo “${SLOT_NAMES[slot]}”, então ele foi ignorado.`);
        warnings.push(...overflow);
        await pruneAssetFiles(projectId, applied.doc);

        await pool.query(
          `INSERT INTO projects (id, name, client, client_id, media, subject, kind, format_id, width, height, schema_version, data,
                                 campaign_id, template_id, created_by, updated_by)
           VALUES ($1, $2, $3, $4, $13, $14, 'basic', $5, $6, $7, $8, $9, $10, $11, $12, $12)`,
          [
            projectId,
            media === 'divulgacao' ? `${input.name} — ${label}` : input.name,
            clientName,
            input.clientId,
            formatId,
            applied.doc.canvas.width,
            applied.doc.canvas.height,
            PROJECT_SCHEMA_VERSION,
            JSON.stringify(applied.doc),
            campaignId,
            template.id,
            request.user!.id,
            media,
            subject,
          ],
        );
      }
    } catch (err) {
      await pool.query('DELETE FROM campaigns WHERE id = $1', [campaignId]).catch(() => undefined);
      await rmAssets(createdProjects);
      throw err;
    }

    await audit(pool, request.user!.id, 'campaign_created', 'campaign', campaignId, { name: input.name, client: clientName, media, formats: [...templates.keys()] });
    const campaign = (await loadCampaign(campaignId))!;
    return reply.code(201).send({ ...(await detail(campaign, true)), warnings });
  });

  /** Altera os campos da campanha e reaplica nos criativos (só as camadas marcadas como campo mudam). */
  app.put<{ Params: { id: string } }>('/api/campaigns/:id', { preHandler: requirePermission('pieces:create') }, async (request, reply) => {
    const campaign = await loadCampaign(request.params.id);
    if (!campaign) return reply.code(404).send(notFound);
    const form = await readForm(request);
    const parsed = updatePayloadSchema.safeParse(form.payload);
    if (!parsed.success) return reply.code(400).send(bad(parsed.error.issues[0]?.message ?? 'Dados inválidos.'));
    const input = parsed.data;

    const next: StoredFields = {
      ...campaign.fields,
      framing: { ...(campaign.fields.framing ?? {}) },
      ctaMove: { ...(campaign.fields.ctaMove ?? {}) },
      headlineMove: { ...(campaign.fields.headlineMove ?? {}) },
      logoAdjust: { ...(campaign.fields.logoAdjust ?? {}) },
    };
    const changed: CampaignFields = {};
    if (input.headline !== undefined) {
      next.headline = input.headline;
      changed.headline = input.headline;
    }
    if (input.ctaText !== undefined) {
      next.ctaText = input.ctaText;
      changed.ctaText = input.ctaText;
    }
    let logoFile: { path: string; ext: ImageInfo['ext'] } | null = null;
    const currentLogo = campaign.fields.logo ?? null;
    const wantedLogoId = input.logoId ?? currentLogo?.logoId ?? null;
    const wantedVariant: LogoVariant = input.logoVariant ?? currentLogo?.variant ?? 'color';
    if (wantedLogoId && (wantedLogoId !== currentLogo?.logoId || wantedVariant !== (currentLogo?.variant ?? 'color'))) {
      const colorLogo = campaign.client_id ? await resolveLogoFile(pool, config.dataDir, wantedLogoId, 'color', campaign.client_id) : null;
      if (!colorLogo) return reply.code(400).send(bad('Esse logotipo não é do cliente da campanha.'));
      const l = await resolveLogoFile(pool, config.dataDir, wantedLogoId, wantedVariant, campaign.client_id);
      if (!l) return reply.code(400).send(bad(`Esse logotipo não tem a versão ${VARIANT_LABEL[wantedVariant]}. Gere ou envie em Clientes.`));
      const info: ImageInfo = { ext: l.ext, mimeType: l.mimeType, width: l.width, height: l.height };
      next.logo = { logoId: wantedLogoId, variant: wantedVariant, assetId: newAssetId(), asset: toAsset(info, l.fileName, l.bytes) };
      changed.logo = next.logo;
      logoFile = { path: l.path, ext: l.ext };
    }
    let heroUpload: Extract<HeroResult, { ok: true }> | null = null;
    if (form.hero) {
      const uploaded = await readHero(form.hero);
      if (!uploaded.ok) return reply.code(uploaded.status).send(uploaded.body);
      heroUpload = uploaded;
      next.hero = uploaded.field;
      changed.hero = uploaded.field;
      // Foto nova: o enquadramento volta ao padrão do template (a menos que venha um novo junto).
      next.framing = {};
    }
    const subject = campaign.media === 'avulsa' && input.subject !== undefined ? input.subject : campaign.subject;

    const creatives = await loadCreatives(campaign.id);
    const known = new Set(creatives.map((c) => c.format_id));
    for (const [formatId, framing] of Object.entries(input.framing ?? {})) if (known.has(formatId)) next.framing![formatId] = framing;
    // O banner já carrega o deslocamento anterior: aplica-se só a diferença para o novo valor.
    const moveDelta = new Map<string, { dx: number; dy: number }>();
    for (const [formatId, move] of Object.entries(input.ctaMove ?? {})) {
      if (!known.has(formatId)) continue;
      const old = campaign.fields.ctaMove?.[formatId] ?? { dx: 0, dy: 0 };
      moveDelta.set(formatId, { dx: move.dx - old.dx, dy: move.dy - old.dy });
      if (move.dx || move.dy) next.ctaMove![formatId] = move;
      else delete next.ctaMove![formatId];
    }
    const headlineDelta = new Map<string, { dx: number; dy: number }>();
    for (const [formatId, move] of Object.entries(input.headlineMove ?? {})) {
      if (!known.has(formatId)) continue;
      const old = campaign.fields.headlineMove?.[formatId] ?? { dx: 0, dy: 0 };
      headlineDelta.set(formatId, { dx: move.dx - old.dx, dy: move.dy - old.dy });
      if (move.dx || move.dy) next.headlineMove![formatId] = move;
      else delete next.headlineMove![formatId];
    }
    // O tamanho do logotipo também é aplicado sobre o que o banner já tem: vale a razão entre o novo e o antigo.
    const logoDelta = new Map<string, { dx: number; dy: number; scale: number }>();
    for (const [formatId, adj] of Object.entries(input.logoAdjust ?? {})) {
      if (!known.has(formatId)) continue;
      const old = campaign.fields.logoAdjust?.[formatId] ?? { dx: 0, dy: 0, scale: 1 };
      logoDelta.set(formatId, { dx: adj.dx - old.dx, dy: adj.dy - old.dy, scale: Math.round((adj.scale / old.scale) * 10_000) / 10_000 });
      if (adj.dx || adj.dy || adj.scale !== 1) next.logoAdjust![formatId] = adj;
      else delete next.logoAdjust![formatId];
    }

    const warnings: string[] = [];
    for (const creative of creatives) {
      if (changed.logo && logoFile) {
        await fs.mkdir(assetsDir(config, creative.id), { recursive: true });
        await fs.copyFile(logoFile.path, assetPath(config, creative.id, changed.logo.assetId, logoFile.ext));
      }
      if (changed.hero && heroUpload) await saveImage(creative.id, changed.hero.assetId, heroUpload.prepared.info, heroUpload.prepared.data);

      const label = findFormat(creative.format_id)?.label ?? creative.format_id;
      const base = creative.template_id
        ? await pool.query<{ data: unknown }>('SELECT data FROM projects WHERE id = $1', [creative.template_id]).then((r) => (r.rows[0] ? parseDoc(r.rows[0].data) : null))
        : null;
      const doc = parseDoc(creative.data);
      const overflow: string[] = [];
      const fitters = await makeFitters(doc, base, overflow, label);
      // Enquadramento: o que foi escolhido neste formato; foto nova sem escolha volta ao padrão do template.
      const chosen = next.framing![creative.format_id];
      const heroFraming = chosen ?? (changed.hero ? templateFraming(base) : null);
      const applied = applyCampaignFields(
        doc,
        { ...changed, heroFraming, ctaMove: moveDelta.get(creative.format_id) ?? null, headlineMove: headlineDelta.get(creative.format_id) ?? null, logoAdjust: logoDelta.get(creative.format_id) ?? null },
        fitters,
      );
      for (const slot of applied.missing.filter((m) => m !== 'hero-image')) warnings.push(`${label}: este banner não usa o campo “${SLOT_NAMES[slot]}”, então ele foi ignorado.`);
      warnings.push(...overflow);
      await pool.query(
        'UPDATE projects SET data = $2, schema_version = $3, version = version + 1, subject = $5, updated_by = $4, updated_at = now() WHERE id = $1',
        [creative.id, JSON.stringify(applied.doc), PROJECT_SCHEMA_VERSION, request.user!.id, subject],
      );
    }

    await pool.query('UPDATE campaigns SET name = coalesce($2, name), subject = $4, fields = $3, updated_at = now() WHERE id = $1', [
      campaign.id,
      input.name ?? null,
      JSON.stringify(next),
      subject,
    ]);
    await audit(pool, request.user!.id, 'campaign_updated', 'campaign', campaign.id, { fields: [...Object.keys(changed), ...(input.framing ? ['framing'] : []), ...(input.ctaMove ? ['ctaMove'] : []), ...(input.headlineMove ? ['headlineMove'] : []), ...(input.logoAdjust ? ['logoAdjust'] : [])] });
    return { ...(await detail((await loadCampaign(campaign.id))!, true)), warnings };
  });

  app.delete<{ Params: { id: string } }>('/api/campaigns/:id', { preHandler: requirePermission('projects:delete') }, async (request, reply) => {
    const campaign = await loadCampaign(request.params.id);
    if (!campaign) return reply.code(404).send(notFound);
    const ids = (await pool.query<{ id: string }>('SELECT id FROM projects WHERE campaign_id = $1', [campaign.id])).rows.map((r) => r.id);
    await pool.query('DELETE FROM campaigns WHERE id = $1', [campaign.id]);
    await rmAssets(ids);
    await audit(pool, request.user!.id, 'campaign_deleted', 'campaign', campaign.id, { name: campaign.name });
    return reply.code(204).send();
  });

  // -- Downloads e visualização --------------------------------------------------------------

  async function creativeOf(campaignId: string, projectId: string): Promise<CreativeRow | null> {
    if (!uuid.safeParse(campaignId).success || !uuid.safeParse(projectId).success) return null;
    const { rows } = await pool.query<CreativeRow>(`SELECT ${CREATIVE_COLUMNS} FROM projects WHERE id = $1 AND campaign_id = $2`, [projectId, campaignId]);
    return rows[0] ?? null;
  }

  app.get<{ Params: { id: string; pid: string } }>(
    '/api/campaigns/:id/creatives/:pid/download',
    { preHandler: requirePermission('creatives:read') },
    async (request, reply) => {
      const creative = await creativeOf(request.params.id, request.params.pid);
      if (!creative) return reply.code(404).send({ error: 'not_found', message: 'Criativo não encontrado.' });
      const { report, zip } = await buildExport(pool, config, toExportRow(creative));
      if (!zip || !report.zipName) {
        return reply.code(422).send({ error: 'export_failed', message: report.errors[0] ?? 'Não foi possível exportar.', report });
      }
      await audit(pool, request.user!.id, 'project_exported', 'project', creative.id, { zipName: report.zipName, totalBytes: report.totalBytes, overBudget: report.overBudget });
      return reply
        .header('content-type', 'application/zip')
        .header('content-disposition', `attachment; filename="${report.zipName}.zip"`)
        .header('x-export-over-budget', String(report.overBudget))
        .send(Buffer.from(zip));
    },
  );

  /** Os ZIPs de todos os formatos da campanha dentro de um ZIP só. */
  app.get<{ Params: { id: string } }>('/api/campaigns/:id/package', { preHandler: requirePermission('creatives:read') }, async (request, reply) => {
    const campaign = await loadCampaign(request.params.id);
    if (!campaign) return reply.code(404).send(notFound);
    const files: Record<string, Uint8Array> = {};
    const problems: string[] = [];
    for (const creative of await loadCreatives(campaign.id)) {
      const { report, zip } = await buildExport(pool, config, toExportRow(creative));
      if (zip && report.zipName) files[`${report.zipName}.zip`] = zip;
      else problems.push(`${findFormat(creative.format_id)?.label ?? creative.format_id}: ${report.errors[0] ?? 'não foi possível exportar'}`);
    }
    if (Object.keys(files).length === 0) {
      return reply.code(422).send({ error: 'export_failed', message: problems[0] ?? 'Não foi possível exportar.' });
    }
    // Mídia avulsa tem um banner só: o ZIP dele já é o arquivo final.
    const only = Object.entries(files);
    if (campaign.media === 'avulsa' && only.length === 1) {
      await audit(pool, request.user!.id, 'campaign_exported', 'campaign', campaign.id, { files: [only[0]![0]], problems });
      return reply
        .header('content-type', 'application/zip')
        .header('content-disposition', `attachment; filename="${only[0]![0]}"`)
        .send(Buffer.from(only[0]![1]));
    }
    let name: string;
    try {
      name = zipNameDivulgacao({ formatAbbr: 'todos', client: campaign.client_name, createdAt: campaign.created_at });
    } catch {
      name = 'mdivul_todos';
    }
    await audit(pool, request.user!.id, 'campaign_exported', 'campaign', campaign.id, { files: Object.keys(files), problems });
    return reply
      .header('content-type', 'application/zip')
      .header('content-disposition', `attachment; filename="${name}.zip"`)
      .send(Buffer.from(zipSync(files, { level: 0 })));
  });

  /** Mostra o banner como ele sai no ZIP (index.html + imagens), para ser aberto num iframe. */
  app.get<{ Params: { id: string; pid: string; file: string } }>(
    '/api/campaigns/:id/creatives/:pid/preview/:file',
    { preHandler: requirePermission('creatives:read') },
    async (request, reply) => {
      const creative = await creativeOf(request.params.id, request.params.pid);
      if (!creative) return reply.code(404).send({ error: 'not_found', message: 'Criativo não encontrado.' });
      const { report, zip } = await buildExport(pool, config, toExportRow(creative));
      if (!zip) return reply.code(422).send({ error: 'export_failed', message: report.errors[0] ?? 'Não foi possível exportar.' });
      const files = unzipSync(zip);
      const file = path.basename(request.params.file);
      const content = files[file];
      if (!content) return reply.code(404).send({ error: 'not_found', message: 'Arquivo não encontrado.' });
      const ext = path.extname(file).slice(1).toLowerCase();
      const type = file === 'index.html' ? 'text/html; charset=utf-8' : (MIME_BY_EXT as Record<string, string>)[ext === 'jpeg' ? 'jpg' : ext] ?? 'application/octet-stream';
      return reply.header('content-type', type).send(Buffer.from(content));
    },
  );
}

function toCampaignFields(f: StoredFields, formatId: string): CampaignFields {
  return { headline: f.headline ?? null, ctaText: f.ctaText ?? null, logo: f.logo ?? null, hero: f.hero ?? null, heroFraming: f.framing?.[formatId] ?? null, ctaMove: f.ctaMove?.[formatId] ?? null, headlineMove: f.headlineMove?.[formatId] ?? null, logoAdjust: f.logoAdjust?.[formatId] ?? null };
}
