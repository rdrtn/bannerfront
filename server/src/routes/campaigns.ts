import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  applyCampaignFields,
  DIVULGACAO_FORMAT_IDS,
  findFormat,
  layoutText,
  migrateProject,
  PROJECT_SCHEMA_VERSION,
  projectDocumentSchema,
  SLOT_NAMES,
  zipNameDivulgacao,
  type CampaignFields,
  type OutlineFont,
  type ProjectDocument,
  type SlotImage,
} from '@bannerfront/shared';
import { unzipSync, zipSync } from 'fflate';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { audit, requirePermission } from '../auth.js';
import { buildExport, loadFonts, type ExportReport, type ExportRow } from '../export.js';
import { ImageError, inspectImage, type ImageInfo } from '../images.js';
import { assetPath, assetsDir, MIME_BY_EXT } from '../storage.js';
import { logoFilePath } from './clients.js';
import type { AppContext } from '../app.js';

interface CampaignRow {
  id: string;
  name: string;
  client_id: string | null;
  client_name: string;
  fields: StoredFields;
  created_at: Date;
  updated_at: Date;
}

/** Campos guardados na campanha. `logoId` e as imagens permitem saber o que mudou numa edição. */
interface StoredFields {
  headline?: string | null;
  ctaText?: string | null;
  logo?: (SlotImage & { logoId: string }) | null;
  hero?: SlotImage | null;
}

interface CreativeRow {
  id: string;
  name: string;
  client: string | null;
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
  data: unknown;
}

const CREATIVE_COLUMNS = 'id, name, client, format_id, width, height, version, created_at, updated_at, template_id, data';

const payloadSchema = z.object({
  name: z.string().trim().min(1, 'Informe o nome da campanha.').max(160),
  clientId: z.uuid('Escolha o cliente.'),
  headline: z.string().max(400).optional(),
  ctaText: z.string().max(80).optional(),
  logoId: z.uuid().nullable().optional(),
  /** Template de cada formato; sem isso vale o mais recente do cliente (ou o genérico). */
  templates: z.record(z.string(), z.uuid()).optional(),
});

const updatePayloadSchema = payloadSchema.omit({ clientId: true, templates: true }).partial();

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

  /** Ajusta o tamanho da fonte da chamada para o texto caber na caixa do template. */
  async function makeFitter(doc: ProjectDocument, base: ProjectDocument | null, overflow: string[], label: string) {
    const fonts: Record<string, OutlineFont> = await loadFonts(pool, config, doc);
    const baseSize = new Map<string, number>();
    for (const l of base?.layers ?? []) if (l.type === 'text') baseSize.set(l.id, l.fontSize);
    return (layer: Extract<ProjectDocument['layers'][number], { type: 'text' }>, text: string): number => {
      const max = baseSize.get(layer.id) ?? layer.fontSize;
      const font = fonts[layer.fontId];
      if (!font) return max;
      const min = Math.max(8, Math.floor(max * 0.6));
      for (let size = max; size >= min; size -= 1) {
        const laid = layoutText(font, text, layer.width, { fontSize: size, lineHeight: layer.lineHeight, letterSpacing: layer.letterSpacing, align: layer.align });
        if (laid.height <= layer.height + 0.5) return size;
      }
      overflow.push(`${label}: a chamada não cabe na caixa nem com a fonte reduzida a ${min}px. Encurte o texto.`);
      return min;
    };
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

  const toExportRow = (c: CreativeRow): ExportRow => ({
    id: c.id,
    name: c.name,
    client: c.client,
    subject: null,
    media: 'divulgacao',
    created_at: c.created_at,
    data: c.data,
  });

  async function loadCampaign(id: string): Promise<CampaignRow | null> {
    if (!uuid.safeParse(id).success) return null;
    const { rows } = await pool.query<CampaignRow>(
      'SELECT id, name, client_id, client_name, fields, created_at, updated_at FROM campaigns WHERE id = $1',
      [id],
    );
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
    formatLabel: findFormat(c.format_id)?.label ?? c.format_id,
    width: c.width,
    height: c.height,
    version: c.version,
    updatedAt: c.updated_at.toISOString(),
    templateId: c.template_id,
  });

  const campaignSummary = (c: CampaignRow) => ({
    id: c.id,
    name: c.name,
    clientId: c.client_id,
    clientName: c.client_name,
    fields: {
      headline: c.fields.headline ?? null,
      ctaText: c.fields.ctaText ?? null,
      logo: c.fields.logo ? { logoId: c.fields.logo.logoId } : null,
      hero: c.fields.hero ? { assetId: c.fields.hero.assetId, fileName: c.fields.hero.asset.fileName } : null,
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

  // -- Rotas -------------------------------------------------------------------------------

  app.get('/api/campaigns', { preHandler: requirePermission('creatives:read') }, async (request) => {
    const q = typeof (request.query as { q?: unknown }).q === 'string' ? (request.query as { q: string }).q.trim().slice(0, 100) : '';
    const params: unknown[] = [];
    let where = '';
    if (q) {
      params.push(`%${q.replace(/[\\%_]/g, '\\$&')}%`);
      where = 'WHERE name ILIKE $1 OR client_name ILIKE $1';
    }
    const { rows } = await pool.query<CampaignRow>(
      `SELECT id, name, client_id, client_name, fields, created_at, updated_at FROM campaigns ${where} ORDER BY created_at DESC LIMIT 300`,
      params,
    );
    const ids = rows.map((r) => r.id);
    const creatives = ids.length
      ? await pool.query<{ id: string; campaign_id: string; format_id: string }>(
          'SELECT id, campaign_id, format_id FROM projects WHERE campaign_id = ANY($1::uuid[])',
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
          .map((x) => ({ id: x.id, formatId: x.format_id, label: findFormat(x.format_id)?.label ?? x.format_id })),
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

    const client = await pool.query<{ id: string; name: string }>('SELECT id, name FROM clients WHERE id = $1', [input.clientId]);
    if (!client.rows[0]) return reply.code(400).send(bad('Cliente não encontrado.'));
    const clientName = client.rows[0].name;

    // Template de cada formato: o escolhido, o mais recente do cliente ou o mais recente genérico.
    const templates = new Map<string, TemplateRow>();
    const missing: string[] = [];
    for (const formatId of DIVULGACAO_FORMAT_IDS) {
      const chosen = input.templates?.[formatId];
      const { rows } = chosen
        ? await pool.query<TemplateRow>('SELECT id, name, format_id, data FROM projects WHERE id = $1 AND is_template AND format_id = $2', [chosen, formatId])
        : await pool.query<TemplateRow>(
            `SELECT id, name, format_id, data FROM projects
              WHERE is_template AND format_id = $1 AND (client_id = $2 OR client_id IS NULL)
              ORDER BY (client_id IS NOT NULL) DESC, updated_at DESC LIMIT 1`,
            [formatId, input.clientId],
          );
      if (rows[0]) templates.set(formatId, rows[0]);
      else missing.push(findFormat(formatId)?.label ?? formatId);
    }
    if (templates.size === 0) {
      return reply.code(422).send({ error: 'no_templates', message: `Não há templates para ${clientName}. Peça a um Designer para criar o template de cada formato.` });
    }

    // Imagens dos campos.
    const fields: StoredFields = { headline: input.headline ?? null, ctaText: input.ctaText ?? null, logo: null, hero: null };
    let logoFile: { path: string; info: ImageInfo; bytes: number; fileName: string } | null = null;
    if (input.logoId) {
      const logo = await pool.query<{ id: string; ext: 'png' | 'jpg' | 'webp'; mime_type: ImageInfo['mimeType']; file_name: string; width: number; height: number; bytes: number }>(
        'SELECT id, ext, mime_type, file_name, width, height, bytes FROM client_logos WHERE id = $1 AND client_id = $2',
        [input.logoId, input.clientId],
      );
      const l = logo.rows[0];
      if (!l) return reply.code(400).send(bad('Esse logotipo não é do cliente escolhido.'));
      const assetId = newAssetId();
      logoFile = {
        path: logoFilePath(config.dataDir, l),
        info: { ext: l.ext, mimeType: l.mime_type, width: l.width, height: l.height },
        bytes: l.bytes,
        fileName: l.file_name,
      };
      fields.logo = { logoId: l.id, assetId, asset: toAsset(logoFile.info, l.file_name, l.bytes) };
    }
    let heroInfo: ImageInfo | null = null;
    if (form.hero) {
      if (form.hero.data.length > config.maxImageBytes) {
        return reply.code(413).send({ error: 'file_too_large', message: `A imagem passa de ${Math.round(config.maxImageBytes / 1_000_000)} MB.` });
      }
      try {
        heroInfo = await inspectImage(form.hero.data);
      } catch (err) {
        if (err instanceof ImageError) return reply.code(422).send({ error: 'invalid_image', message: err.message });
        throw err;
      }
      fields.hero = { assetId: newAssetId(), asset: toAsset(heroInfo, form.hero.name, form.hero.data.length) };
    }

    const campaignId = randomUUID();
    const createdProjects: string[] = [];
    const warnings: string[] = [];
    try {
      await pool.query(
        'INSERT INTO campaigns (id, name, client_id, client_name, fields, created_by) VALUES ($1, $2, $3, $4, $5, $6)',
        [campaignId, input.name, input.clientId, clientName, JSON.stringify(fields), request.user!.id],
      );

      for (const [formatId, template] of templates) {
        const format = findFormat(formatId)!;
        const projectId = randomUUID();
        createdProjects.push(projectId);
        // O criativo leva uma cópia das imagens do template e não depende mais dele.
        await fs.cp(assetsDir(config, template.id), assetsDir(config, projectId), { recursive: true }).catch((err: NodeJS.ErrnoException) => {
          if (err.code !== 'ENOENT') throw err;
        });
        if (fields.logo && logoFile) {
          await fs.mkdir(assetsDir(config, projectId), { recursive: true });
          await fs.copyFile(logoFile.path, assetPath(config, projectId, fields.logo.assetId, logoFile.info.ext));
        }
        if (fields.hero && heroInfo && form.hero) await saveImage(projectId, fields.hero.assetId, heroInfo, form.hero.data);

        const base = parseDoc(template.data);
        const overflow: string[] = [];
        const fitText = await makeFitter(base, base, overflow, format.label);
        const applied = applyCampaignFields(base, toCampaignFields(fields), { fitText });
        for (const slot of applied.missing) warnings.push(`${format.label}: o template não usa o campo “${SLOT_NAMES[slot]}”, então ele foi ignorado.`);
        warnings.push(...overflow);

        await pool.query(
          `INSERT INTO projects (id, name, client, client_id, media, kind, format_id, width, height, schema_version, data,
                                 campaign_id, template_id, created_by, updated_by)
           VALUES ($1, $2, $3, $4, 'divulgacao', 'basic', $5, $6, $7, $8, $9, $10, $11, $12, $12)`,
          [
            projectId,
            `${input.name} — ${format.label}`,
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
          ],
        );
      }
    } catch (err) {
      await pool.query('DELETE FROM campaigns WHERE id = $1', [campaignId]).catch(() => undefined);
      await rmAssets(createdProjects);
      throw err;
    }

    await audit(pool, request.user!.id, 'campaign_created', 'campaign', campaignId, { name: input.name, client: clientName, formats: [...templates.keys()] });
    const campaign = (await loadCampaign(campaignId))!;
    return reply.code(201).send({ ...(await detail(campaign, true)), missingFormats: missing, warnings });
  });

  /** Altera os campos da campanha e reaplica nos criativos (só as camadas marcadas como campo mudam). */
  app.put<{ Params: { id: string } }>('/api/campaigns/:id', { preHandler: requirePermission('pieces:create') }, async (request, reply) => {
    const campaign = await loadCampaign(request.params.id);
    if (!campaign) return reply.code(404).send(notFound);
    const form = await readForm(request);
    const parsed = updatePayloadSchema.safeParse(form.payload);
    if (!parsed.success) return reply.code(400).send(bad(parsed.error.issues[0]?.message ?? 'Dados inválidos.'));
    const input = parsed.data;

    const next: StoredFields = { ...campaign.fields };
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
    if (input.logoId && input.logoId !== campaign.fields.logo?.logoId) {
      const logo = await pool.query<{ id: string; ext: 'png' | 'jpg' | 'webp'; mime_type: ImageInfo['mimeType']; file_name: string; width: number; height: number; bytes: number }>(
        'SELECT id, ext, mime_type, file_name, width, height, bytes FROM client_logos WHERE id = $1 AND client_id IS NOT DISTINCT FROM $2',
        [input.logoId, campaign.client_id],
      );
      const l = logo.rows[0];
      if (!l) return reply.code(400).send(bad('Esse logotipo não é do cliente da campanha.'));
      const info: ImageInfo = { ext: l.ext, mimeType: l.mime_type, width: l.width, height: l.height };
      next.logo = { logoId: l.id, assetId: newAssetId(), asset: toAsset(info, l.file_name, l.bytes) };
      changed.logo = next.logo;
      logoFile = { path: logoFilePath(config.dataDir, l), ext: l.ext };
    }
    let heroInfo: ImageInfo | null = null;
    if (form.hero) {
      if (form.hero.data.length > config.maxImageBytes) {
        return reply.code(413).send({ error: 'file_too_large', message: `A imagem passa de ${Math.round(config.maxImageBytes / 1_000_000)} MB.` });
      }
      try {
        heroInfo = await inspectImage(form.hero.data);
      } catch (err) {
        if (err instanceof ImageError) return reply.code(422).send({ error: 'invalid_image', message: err.message });
        throw err;
      }
      next.hero = { assetId: newAssetId(), asset: toAsset(heroInfo, form.hero.name, form.hero.data.length) };
      changed.hero = next.hero;
    }

    const creatives = await loadCreatives(campaign.id);
    const warnings: string[] = [];
    for (const creative of creatives) {
      if (changed.logo && logoFile) {
        await fs.mkdir(assetsDir(config, creative.id), { recursive: true });
        await fs.copyFile(logoFile.path, assetPath(config, creative.id, changed.logo.assetId, logoFile.ext));
      }
      if (changed.hero && heroInfo && form.hero) await saveImage(creative.id, changed.hero.assetId, heroInfo, form.hero.data);

      const label = findFormat(creative.format_id)?.label ?? creative.format_id;
      const base = creative.template_id
        ? await pool.query<{ data: unknown }>('SELECT data FROM projects WHERE id = $1', [creative.template_id]).then((r) => (r.rows[0] ? parseDoc(r.rows[0].data) : null))
        : null;
      const doc = parseDoc(creative.data);
      const overflow: string[] = [];
      const fitText = await makeFitter(doc, base, overflow, label);
      const applied = applyCampaignFields(doc, changed, { fitText });
      for (const slot of applied.missing) warnings.push(`${label}: este banner não usa o campo “${SLOT_NAMES[slot]}”, então ele foi ignorado.`);
      warnings.push(...overflow);
      await pool.query(
        'UPDATE projects SET data = $2, schema_version = $3, version = version + 1, updated_by = $4, updated_at = now() WHERE id = $1',
        [creative.id, JSON.stringify(applied.doc), PROJECT_SCHEMA_VERSION, request.user!.id],
      );
    }

    await pool.query('UPDATE campaigns SET name = coalesce($2, name), fields = $3, updated_at = now() WHERE id = $1', [
      campaign.id,
      input.name ?? null,
      JSON.stringify(next),
    ]);
    await audit(pool, request.user!.id, 'campaign_updated', 'campaign', campaign.id, { fields: Object.keys(changed) });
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

function toCampaignFields(f: StoredFields): CampaignFields {
  return { headline: f.headline ?? null, ctaText: f.ctaText ?? null, logo: f.logo ?? null, hero: f.hero ?? null };
}
