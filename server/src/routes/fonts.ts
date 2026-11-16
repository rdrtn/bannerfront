import fs from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { unzipSync } from 'fflate';
import { z } from 'zod';
import { audit, requirePermission } from '../auth.js';
import { FONT_MIME, FontError, inspectFont, type FontFormat } from '../fonts.js';
import type { AppContext } from '../app.js';

interface FontRow {
  id: string;
  family: string;
  style: string;
  weight: number;
  italic: boolean;
  format: FontFormat;
  file_name: string;
  sha256: string;
  bytes: number;
  glyph_count: number;
  source: string;
  license_confirmed: boolean;
  created_at: Date;
}

const COLUMNS =
  'id, family, style, weight, italic, format, file_name, sha256, bytes, glyph_count, source, license_confirmed, created_at';

const toApi = (f: FontRow) => ({
  id: f.id,
  family: f.family,
  style: f.style,
  weight: f.weight,
  italic: f.italic,
  format: f.format,
  fileName: f.file_name,
  bytes: f.bytes,
  glyphCount: f.glyph_count,
  source: f.source,
  createdAt: f.created_at.toISOString(),
});

export const fontsDir = (dataDir: string) => path.join(dataDir, 'fonts');
export const fontFilePath = (dataDir: string, f: Pick<FontRow, 'sha256' | 'format'>) =>
  path.join(fontsDir(dataDir), `${f.sha256}.${f.format}`);

export interface BatchResult {
  name: string;
  status: 'added' | 'duplicate' | 'invalid';
  message?: string;
  font?: ReturnType<typeof toApi>;
}

interface ZipEntry {
  name: string;
  data: Uint8Array;
}

const FONT_EXT = /\.(ttf|otf|woff)$/i;
const MAX_ZIP_ENTRIES = 80;
const MAX_ZIP_TOTAL = 150_000_000;

export const isZip = (buf: Buffer) => buf.length > 4 && buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 3 || buf[2] === 5);

/** Lê as fontes de um ZIP, ignorando pastas, arquivos ocultos (`__MACOSX`, `._x`) e o que não for TTF/OTF/WOFF. */
export function readFontZip(buf: Buffer, maxFontBytes: number): ZipEntry[] {
  let total = 0;
  let count = 0;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength), {
      filter(file) {
        const base = file.name.split('/').pop() ?? '';
        if (file.name.startsWith('__MACOSX/') || base.startsWith('.') || !FONT_EXT.test(base)) return false;
        if (file.originalSize > maxFontBytes) return false; // fonte grande demais: fica de fora
        total += file.originalSize;
        count += 1;
        if (count > MAX_ZIP_ENTRIES) throw new FontError(`O ZIP tem fontes demais (máximo ${MAX_ZIP_ENTRIES}).`);
        if (total > MAX_ZIP_TOTAL) throw new FontError('O conteúdo do ZIP é grande demais.');
        return true;
      },
    });
  } catch (err) {
    if (err instanceof FontError) throw err;
    throw new FontError('Não foi possível ler o ZIP. O arquivo pode estar corrompido.');
  }
  return Object.entries(files)
    .map(([name, data]) => ({ name: name.split('/').pop() ?? name, data }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Valida e cadastra uma fonte. Usado pelo envio único e pelo ZIP. */
async function registerFont(
  pool: AppContext['pool'],
  dataDir: string,
  userId: string,
  fileName: string,
  data: Buffer,
): Promise<{ status: BatchResult['status']; message?: string; font?: ReturnType<typeof toApi> }> {
  let info;
  try {
    info = inspectFont(data);
  } catch (err) {
    if (err instanceof FontError) return { status: 'invalid', message: err.message };
    throw err;
  }

  const duplicate = await pool.query<FontRow>(`SELECT ${COLUMNS} FROM fonts WHERE sha256 = $1`, [info.sha256]);
  if (duplicate.rows[0]) {
    return {
      status: 'duplicate',
      message: `Esta fonte já está cadastrada (${duplicate.rows[0].family} ${duplicate.rows[0].style}).`,
      font: toApi(duplicate.rows[0]),
    };
  }

  const target = fontFilePath(dataDir, info);
  await fs.mkdir(fontsDir(dataDir), { recursive: true });
  await fs.writeFile(target, data);

  try {
    const { rows } = await pool.query<FontRow>(
      `INSERT INTO fonts (family, style, weight, italic, format, file_name, sha256, bytes, glyph_count,
                          source, license_confirmed, uploaded_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'upload', true, $10)
       RETURNING ${COLUMNS}`,
      [info.family, info.style, info.weight, info.italic, info.format, fileName.slice(0, 200), info.sha256, info.bytes, info.glyphCount, userId],
    );
    await audit(pool, userId, 'font_uploaded', 'font', rows[0]!.id, { family: info.family, style: info.style });
    return { status: 'added', font: toApi(rows[0]!) };
  } catch (err) {
    await fs.rm(target, { force: true });
    if ((err as { code?: string }).code === '23505') return { status: 'duplicate', message: 'Esta fonte já está cadastrada.' };
    throw err;
  }
}

export function registerFontRoutes(app: FastifyInstance, { pool, config }: AppContext): void {
  app.get('/api/fonts', { preHandler: requirePermission('fonts:read') }, async () => {
    const { rows } = await pool.query<FontRow>(`SELECT ${COLUMNS} FROM fonts ORDER BY lower(family), weight, italic`);
    return { fonts: rows.map(toApi) };
  });

  app.get<{ Params: { id: string } }>('/api/fonts/:id/file', { preHandler: requirePermission('fonts:read') }, async (request, reply) => {
    if (!z.uuid().safeParse(request.params.id).success) return reply.code(404).send({ error: 'not_found', message: 'Fonte não encontrada.' });
    const { rows } = await pool.query<FontRow>(`SELECT ${COLUMNS} FROM fonts WHERE id = $1`, [request.params.id]);
    const font = rows[0];
    if (!font) return reply.code(404).send({ error: 'not_found', message: 'Fonte não encontrada.' });
    const data = await fs.readFile(fontFilePath(config.dataDir, font));
    return reply
      .header('content-type', FONT_MIME[font.format])
      .header('cache-control', 'private, max-age=31536000, immutable')
      .send(data);
  });

  app.post('/api/fonts', { preHandler: requirePermission('fonts:upload') }, async (request, reply) => {
    if (!request.isMultipart()) {
      return reply.code(400).send({ error: 'invalid_request', message: 'Envie o arquivo como multipart/form-data.' });
    }

    let file: { name: string; data: Buffer } | null = null;
    const fields: Record<string, string> = {};
    for await (const part of request.parts()) {
      if (part.type === 'file') {
        if (part.fieldname !== 'file') {
          await part.toBuffer(); // consome e descarta
          continue;
        }
        const data = await part.toBuffer(); // lança se passar do limite
        file = { name: part.filename || 'fonte', data };
      } else if (typeof part.value === 'string') {
        fields[part.fieldname] = part.value;
      }
    }

    if (!file) return reply.code(400).send({ error: 'invalid_request', message: 'Selecione um arquivo de fonte.' });
    if (!isZip(file.data) && file.data.length > config.maxFontBytes) {
      return reply.code(413).send({ error: 'file_too_large', message: 'O arquivo é maior que o limite permitido.' });
    }
    if (fields.licenseConfirmed !== 'true') {
      return reply.code(400).send({ error: 'license_required', message: 'Confirme que você tem licença para usar esta fonte.' });
    }
    // ZIP com uma família inteira: cadastra cada fonte e devolve o resultado de cada arquivo.
    if (isZip(file.data)) {
      let entries: ZipEntry[];
      try {
        entries = readFontZip(file.data, config.maxFontBytes);
      } catch (err) {
        if (err instanceof FontError) return reply.code(422).send({ error: 'invalid_zip', message: err.message });
        throw err;
      }
      if (entries.length === 0) {
        return reply.code(422).send({ error: 'invalid_zip', message: 'O ZIP não tem fontes TTF, OTF ou WOFF.' });
      }
      const results: BatchResult[] = [];
      for (const entry of entries) {
        const r = await registerFont(pool, config.dataDir, request.user!.id, entry.name, Buffer.from(entry.data));
        results.push({ name: entry.name, status: r.status, message: r.message, font: r.font });
      }
      const count = (status: BatchResult['status']) => results.filter((r) => r.status === status).length;
      await audit(pool, request.user!.id, 'fonts_zip_uploaded', 'font', undefined, {
        added: count('added'),
        duplicates: count('duplicate'),
        failed: count('invalid'),
      });
      return { batch: true, added: count('added'), duplicates: count('duplicate'), failed: count('invalid'), results };
    }

    const r = await registerFont(pool, config.dataDir, request.user!.id, file.name, file.data);
    if (r.status === 'invalid') return reply.code(422).send({ error: 'invalid_font', message: r.message });
    if (r.status === 'duplicate') return reply.code(409).send({ error: 'duplicate_font', message: r.message, font: r.font });
    return reply.code(201).send({ font: r.font });
  });

  app.delete<{ Params: { id: string } }>('/api/fonts/:id', { preHandler: requirePermission('system:manage') }, async (request, reply) => {
    const { id } = request.params;
    if (!z.uuid().safeParse(id).success) return reply.code(404).send({ error: 'not_found', message: 'Fonte não encontrada.' });

    const { rows } = await pool.query<FontRow>(`SELECT ${COLUMNS} FROM fonts WHERE id = $1`, [id]);
    const font = rows[0];
    if (!font) return reply.code(404).send({ error: 'not_found', message: 'Fonte não encontrada.' });

    const inUse = await pool.query<{ name: string }>(
      `SELECT name FROM projects WHERE position($1 in data::text) > 0 LIMIT 5`,
      [`"${id}"`],
    );
    if (inUse.rows.length > 0) {
      return reply.code(409).send({
        error: 'font_in_use',
        message: `A fonte está em uso por: ${inUse.rows.map((r) => r.name).join(', ')}.`,
      });
    }

    await pool.query('DELETE FROM fonts WHERE id = $1', [id]);
    await fs.rm(fontFilePath(config.dataDir, font), { force: true });
    await audit(pool, request.user!.id, 'font_deleted', 'font', id, { family: font.family, style: font.style });
    return reply.code(204).send();
  });
}
