import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  buildBannerHtml,
  checkProject,
  htmlFingerprint,
  layerAssetIds,
  findFormat,
  maxBytesFor,
  migrateProject,
  projectDocumentSchema,
  projectPassDurationMs,
  projectTotalDurationMs,
  zipNameAvulsa,
  zipNameDivulgacao,
  type Layer,
  type OutlineFont,
  type ProjectDocument,
} from '@bannerfront/shared';
import { zipSync } from 'fflate';
import type { Config } from './config.js';
import type { Pool } from './db.js';
import { fontFilePath } from './routes/fonts.js';
import { parseFont } from './fonts.js';
import { encodeImage, prepareImage, type ImageUse, type PreparedImage } from './images.js';
import { noteTiming } from './debug.js';
import { assetsDir, findAsset } from './storage.js';

export interface ExportRow {
  id: string;
  name: string;
  client: string | null;
  subject: string | null;
  media: 'divulgacao' | 'avulsa';
  created_at: Date;
  data: unknown;
}

export interface ExportFile {
  name: string;
  bytes: number;
  /** Camadas que usam o arquivo (só para imagens). */
  layers?: string[];
}

export interface ExportReport {
  ok: boolean;
  errors: string[];
  warnings: string[];
  zipName: string | null;
  files: ExportFile[];
  /** Soma dos arquivos sem compressão. */
  totalBytes: number;
  maxBytes: number;
  overBudget: boolean;
  /** Qualidade (1 a 100) usada nas imagens depois do ajuste automático; null se não há imagens. */
  imageQuality: number | null;
  passMs: number;
  /** Duração total com os loops; null se infinito. */
  totalDurationMs: number | null;
  /** O index.html do pacote é o que foi editado à mão na aba HTML. */
  htmlEdited: boolean;
}

export interface ExportResult {
  report: ExportReport;
  /** ZIP pronto; ausente quando há erros. */
  zip: Uint8Array | null;
  /** HTML que o editor gera a partir do desenho (sem a edição à mão), e a impressão digital dele. */
  generatedHtml: string | null;
  generatedHash: string | null;
}

export interface BuildExportOptions {
  /** Usa este documento (rascunho do editor) em vez do salvo no banco. */
  document?: unknown;
  /** Só conferência: não exige assunto/nome de ZIP válidos. */
  preview?: boolean;
}

/** Qualidades tentadas em ordem até caber no peso máximo. */
const QUALITY_LADDER = [88, 80, 72, 64, 56, 48, 40];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function zipNameFor(row: ExportRow, doc: ProjectDocument): { name: string | null; error?: string } {
  const format = findFormat(doc.formatId);
  const client = row.client?.trim() || null;

  try {
    if (row.media === 'divulgacao') {
      if (!format) return { name: null, error: 'Mídia de divulgação precisa de um dos formatos padrão.' };
      return { name: zipNameDivulgacao({ formatAbbr: format.abbr, client, createdAt: row.created_at }) };
    }
    const subject = row.subject?.trim();
    if (!subject) return { name: null, error: 'Informe o assunto do projeto: ele faz parte do nome do ZIP da mídia avulsa.' };
    const formato = format ? format.abbr : `${doc.canvas.width}x${doc.canvas.height}`;
    return { name: zipNameAvulsa({ formato, client, subject, createdAt: row.created_at }) };
  } catch (err) {
    return { name: null, error: (err as Error).message };
  }
}

export async function loadFonts(pool: Pool, config: Config, doc: ProjectDocument): Promise<Record<string, OutlineFont>> {
  const ids = new Set<string>();
  for (const layer of doc.layers) {
    if (layer.visible && (layer.type === 'text' || layer.type === 'button') && UUID.test(layer.fontId)) ids.add(layer.fontId);
  }
  if (ids.size === 0) return {};
  const { rows } = await pool.query<{ id: string; sha256: string; format: 'ttf' | 'otf' | 'woff' }>(
    'SELECT id, sha256, format FROM fonts WHERE id = ANY($1::uuid[])',
    [[...ids]],
  );
  const fonts: Record<string, OutlineFont> = {};
  for (const row of rows) {
    try {
      fonts[row.id] = parseFont(await fs.readFile(fontFilePath(config.dataDir, row))) as unknown as OutlineFont;
    } catch {
      // fica sem a fonte; o HTML avisa
    }
  }
  return fonts;
}

type ImageLayer = Extract<Layer, { type: 'image' }>;

const EXPORT_CACHE_MAX = 80;
const EXPORT_CACHE_TTL_MS = 10 * 60_000;
const exportCache = new Map<string, { at: number; result: ExportResult }>();
const exportPending = new Map<string, Promise<ExportResult>>();

const cloneResult = (r: ExportResult): ExportResult => ({ ...r, report: structuredClone(r.report) });

/** Impressão digital do que entra no pacote: os dados do banner e os arquivos de imagem da pasta dele. */
async function exportKey(config: Config, row: ExportRow, options: BuildExportOptions): Promise<string> {
  const h = createHash('sha256');
  h.update(JSON.stringify([row.id, row.name, row.client, row.subject, row.media, row.created_at.getTime(), !!options.preview, options.document ?? row.data]));
  try {
    const dir = assetsDir(config, row.id);
    for (const name of (await fs.readdir(dir)).sort()) {
      const st = await fs.stat(path.join(dir, name));
      h.update(`|${name}:${st.size}:${Math.round(st.mtimeMs)}`);
    }
  } catch {
    // sem pasta de imagens
  }
  return h.digest('hex');
}

/**
 * Gera o ZIP do banner e o relatório de peso. Não altera nada no banco.
 * O resultado fica guardado em memória (a chave muda sozinha quando o banner ou as imagens mudam) e pedidos iguais
 * ao mesmo tempo dividem o mesmo trabalho: abrir um pacote pede o relatório e cada arquivo de pré-visualização,
 * e sem isso o servidor refazia a compressão das imagens a cada pedido.
 */
export async function buildExport(pool: Pool, config: Config, row: ExportRow, options: BuildExportOptions = {}): Promise<ExportResult> {
  const key = await exportKey(config, row, options);
  const hit = exportCache.get(key);
  if (hit && Date.now() - hit.at < EXPORT_CACHE_TTL_MS) {
    exportCache.delete(key);
    exportCache.set(key, hit);
    noteTiming('buildExport', 0, { projeto: row.id, cache: 'sim' });
    return cloneResult(hit.result);
  }
  const running = exportPending.get(key);
  if (running) {
    const started = Date.now();
    const result = await running;
    noteTiming('buildExport', Date.now() - started, { projeto: row.id, cache: 'esperou outro pedido igual' });
    return cloneResult(result);
  }
  const work = buildExportUncached(pool, config, row, options);
  exportPending.set(key, work);
  try {
    const result = await work;
    exportCache.set(key, { at: Date.now(), result });
    while (exportCache.size > EXPORT_CACHE_MAX) exportCache.delete(exportCache.keys().next().value!);
    return cloneResult(result);
  } finally {
    exportPending.delete(key);
  }
}

async function buildExportUncached(pool: Pool, config: Config, row: ExportRow, options: BuildExportOptions = {}): Promise<ExportResult> {
  const empty: ExportReport = {
    ok: false,
    errors: [],
    warnings: [],
    zipName: null,
    files: [],
    totalBytes: 0,
    maxBytes: 0,
    overBudget: false,
    imageQuality: null,
    passMs: 0,
    totalDurationMs: null,
    htmlEdited: false,
  };
  const noHtml = { generatedHtml: null, generatedHash: null };

  let doc: ProjectDocument;
  try {
    doc = projectDocumentSchema.parse(migrateProject(options.document ?? row.data));
  } catch {
    return { report: { ...empty, errors: ['O projeto salvo está inválido.'] }, zip: null, ...noHtml };
  }

  const issues = checkProject(doc);
  const errors = issues.filter((i) => i.severity === 'error').map((i) => i.message);
  const warnings = issues.filter((i) => i.severity === 'warning').map((i) => i.message);
  const maxBytes = maxBytesFor(doc.formatId);
  const passMs = projectPassDurationMs(doc);
  const base: ExportReport = { ...empty, maxBytes, passMs, totalDurationMs: projectTotalDurationMs(doc) };

  const zipName = zipNameFor(row, doc);
  if (zipName.error && !options.preview) errors.push(zipName.error);
  if (doc.layers.every((l) => !l.visible)) errors.push('O projeto não tem nenhuma camada visível.');
  if (errors.length > 0) return { report: { ...base, errors, warnings, zipName: zipName.name }, zip: null, ...noHtml };

  // Imagens usadas por camadas visíveis, na ordem do primeiro uso.
  const usage = new Map<string, ImageUse[]>();
  for (const layer of doc.layers) {
    if (!layer.visible) continue;
    if (layer.type === 'shape' && layer.image) {
      // Imagem dentro da forma: nunca recortada no arquivo (o enquadramento vale no HTML); só reduzida ao tamanho em que aparece.
      const z = layer.image.fit === 'crop' ? layer.image.zoom : 1;
      const list = usage.get(layer.image.assetId) ?? [];
      list.push({ width: layer.width * z, height: layer.height * z, fit: 'fill', focus: { x: 0.5, y: 0.5 } });
      usage.set(layer.image.assetId, list);
      continue;
    }
    if (layer.type !== 'image') continue;
    const l = layer as ImageLayer;
    const list = usage.get(l.assetId) ?? [];
    list.push({ width: l.width, height: l.height, fit: l.fit, focus: l.focus, zoom: l.zoom });
    usage.set(l.assetId, list);
  }

  // A mesma imagem pode ter vários assetIds (reenviada, ou enviada de novo ao trocar em cada tela):
  // agrupa pelo conteúdo para o pacote levar um arquivo só.
  const byHash = new Map<string, { source: Buffer; assetIds: string[] }>();
  for (const assetId of usage.keys()) {
    const found = await findAsset(config, row.id, assetId);
    if (!found) continue;
    const source = await fs.readFile(found.file);
    const hash = createHash('sha256').update(source).digest('hex');
    const group = byHash.get(hash);
    if (group) group.assetIds.push(assetId);
    else byHash.set(hash, { source, assetIds: [assetId] });
  }
  const sources = new Map<string, Buffer>();
  const aliases = new Map<string, string[]>();
  const canon = new Map<string, string>();
  for (const { source, assetIds } of byHash.values()) {
    const [main, ...rest] = assetIds as [string, ...string[]];
    sources.set(main, source);
    aliases.set(main, assetIds);
    for (const id of assetIds) canon.set(id, main);
    // Os usos de todos os assetIds iguais valem para o arquivo único.
    if (rest.length) usage.set(main, assetIds.flatMap((id) => usage.get(id) ?? []));
  }

  const fonts = await loadFonts(pool, config, doc);

  // A parte cara (decodificar, recortar, reduzir) não depende da qualidade: faz uma vez por imagem e a escada só recomprime.
  const prepStart = Date.now();
  const preparedSources = new Map<string, PreparedImage>();
  for (const [assetId, source] of sources) preparedSources.set(assetId, await prepareImage(source, usage.get(assetId)!));
  const prepMs = Date.now() - prepStart;
  const encodeStart = Date.now();
  let steps = 0;

  // Monta o pacote numa qualidade e diz se coube no peso máximo.
  const attempt = async (quality: number | null) => {
    const files = new Map<string, Buffer>();
    const names = new Map<string, string>();
    const cropped = new Set<string>();
    let n = 0;
    for (const assetId of sources.keys()) {
      const optimized = await encodeImage(preparedSources.get(assetId)!, quality ?? 88);
      n += 1;
      const fileName = `${n}.${optimized.ext}`;
      files.set(fileName, optimized.data);
      for (const id of aliases.get(assetId) ?? [assetId]) names.set(id, fileName);
      if (optimized.cropped) cropped.add(assetId);
    }
    // Imagem já recortada no que aparece: o enquadramento está nos pixels e não vale de novo no HTML.
    const renderDoc: ProjectDocument = cropped.size
      ? { ...doc, layers: doc.layers.map((l) => (l.type === 'image' && cropped.has(canon.get(l.assetId) ?? l.assetId) ? { ...l, zoom: undefined, focus: { x: 0.5, y: 0.5 } } : l)) }
      : doc;
    const built = buildBannerHtml({
      doc: renderDoc,
      title: zipName.name ?? row.name,
      assetSrc: (id) => names.get(id) ?? null,
      fonts,
      mode: 'export',
    });
    steps += 1;
    const total = Buffer.byteLength(doc.htmlOverride?.html ?? built.html) + [...files.values()].reduce((sum, b) => sum + b.length, 0);
    return { files, html: built.html, names, quality, htmlWarnings: built.warnings, fits: total <= maxBytes };
  };

  // Busca a MAIOR qualidade que cabe no peso máximo. A melhor (88) e a pior (40) são testadas primeiro: se a melhor cabe, acabou;
  // se nem a pior cabe, as do meio não ajudam. Só então divide ao meio (3 a 4 tentativas no máximo, em vez de 7).
  let best: Awaited<ReturnType<typeof attempt>>;
  if (sources.size === 0) {
    best = await attempt(null);
  } else {
    let lo = 0;
    let hi = QUALITY_LADDER.length - 1;
    best = await attempt(QUALITY_LADDER[lo]!);
    if (!best.fits) {
      const worst = await attempt(QUALITY_LADDER[hi]!);
      best = worst;
      if (worst.fits) {
        // Cabe em hi, não cabe em lo: procura o menor índice que cabe.
        while (hi - lo > 1) {
          const mid = (lo + hi) >> 1;
          const tried = await attempt(QUALITY_LADDER[mid]!);
          if (tried.fits) {
            hi = mid;
            best = tried;
          } else lo = mid;
        }
      }
    }
  }

  const out = best;
  noteTiming('buildExport', Date.now() - prepStart, {
    projeto: row.id,
    imagens: [...sources.values()].map((b) => `${(b.length / 1024).toFixed(0)} KB`),
    prepararMs: prepMs,
    comprimirMs: Date.now() - encodeStart,
    tentativasDePeso: steps,
    qualidadeFinal: out.quality,
  });
  const generatedHash = htmlFingerprint(out.html);
  // HTML editado à mão na aba HTML vale no lugar do gerado.
  const override = doc.htmlOverride;
  const finalHtml = override ? override.html : out.html;
  const htmlBuf = Buffer.from(finalHtml, 'utf8');
  const layersByFile = new Map<string, string[]>();
  for (const l of doc.layers) {
    if (!l.visible) continue;
    for (const id of layerAssetIds(l)) {
      const file = out.names.get(id);
      if (file) layersByFile.set(file, [...(layersByFile.get(file) ?? []), l.name]);
    }
  }
  const fileList: ExportFile[] = [{ name: 'index.html', bytes: htmlBuf.length }];
  for (const [name, data] of out.files) fileList.push({ name, bytes: data.length, layers: layersByFile.get(name) ?? [] });
  const totalBytes = fileList.reduce((s, f) => s + f.bytes, 0);
  const overBudget = totalBytes > maxBytes;

  warnings.push(...out.htmlWarnings);
  if (override) {
    if (override.baseHash !== generatedHash) {
      warnings.push('O HTML foi editado à mão e o desenho mudou depois: o ZIP leva o HTML editado, sem as mudanças mais recentes. Abra a aba HTML para regerar ou revisar.');
    }
    for (const m of finalHtml.matchAll(/\bsrc\s*=\s*["']([^"']+)["']/gi)) {
      const ref = m[1]!.trim();
      if (/^data:/i.test(ref)) continue;
      if (/^(https?:)?\/\//i.test(ref)) warnings.push(`O HTML editado carrega um recurso externo (${ref.slice(0, 80)}); os pacotes de mídia devem ser autossuficientes.`);
      else if (!out.files.has(ref)) warnings.push(`O HTML editado aponta para "${ref.slice(0, 80)}", que não existe no pacote.`);
    }
  }
  if (overBudget) {
    warnings.push(
      `O banner pesa ${(totalBytes / 1000).toFixed(1)} KB e o limite do formato é ${(maxBytes / 1000).toFixed(0)} KB, mesmo com as imagens no menor ajuste automático. Reduza imagens, textos ou o número de camadas.`,
    );
  }

  const zipInput: Record<string, Uint8Array> = { 'index.html': htmlBuf };
  for (const [name, data] of out.files) zipInput[name] = data;
  const zip = zipSync(zipInput, { level: 9, mtime: row.created_at });

  return {
    report: {
      ...base,
      ok: true,
      warnings,
      zipName: zipName.name,
      files: fileList,
      totalBytes,
      overBudget,
      imageQuality: out.quality,
      htmlEdited: !!override,
    },
    zip,
    generatedHtml: out.html,
    generatedHash,
  };
}

