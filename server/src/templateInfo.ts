import {
  avulsoStatus,
  DIVULGACAO_FORMAT_IDS,
  findFormat,
  migrateProject,
  packStatus,
  projectDocumentSchema,
  templateStatus,
  type PackFormatStatus,
  type PackStatus,
  type ProjectDocument,
  type TemplateStatus,
} from '@bannerfront/shared';
import type { Pool } from 'pg';
import type { Config } from './config.js';
import { loadFonts } from './export.js';

/** O que guardamos em `projects.template_info` ao salvar um template. */
export type TemplateInfo = TemplateStatus;

/** Confere o documento do template (campos obrigatórios, chamada de 80 caracteres cabendo, botão de 20). */
export async function computeTemplateInfo(pool: Pool, config: Config, doc: ProjectDocument): Promise<TemplateInfo> {
  const fonts = await loadFonts(pool, config, doc);
  return templateStatus(doc, fonts);
}

export function parseTemplateDoc(raw: unknown): ProjectDocument {
  return projectDocumentSchema.parse(migrateProject(raw));
}

/** Lê `template_info` do banco; sem ele o template ainda não foi conferido (conta como incompleto). */
export function readInfo(raw: unknown): TemplateInfo {
  const v = raw as Partial<TemplateInfo> | null;
  if (!v || typeof v.complete !== 'boolean') return { complete: false, slots: [], issues: ['Template ainda não conferido.'] };
  return { complete: v.complete, slots: v.slots ?? [], issues: v.issues ?? [] };
}

export interface PackFormatRow {
  id: string;
  format_id: string;
  template_info: unknown;
}

export function packFormats(rows: PackFormatRow[]) {
  const order = DIVULGACAO_FORMAT_IDS as readonly string[];
  return [...rows]
    .sort((a, b) => order.indexOf(a.format_id) - order.indexOf(b.format_id))
    .map((r) => {
      const info = readInfo(r.template_info);
      return { projectId: r.id, formatId: r.format_id, label: findFormat(r.format_id)?.label ?? r.format_id, complete: info.complete, slots: info.slots, issues: info.issues };
    });
}

export function packStatusOf(rows: PackFormatRow[], noHero = false): PackStatus {
  const formats: PackFormatStatus[] = rows.map((r) => ({ formatId: r.format_id, status: readInfo(r.template_info) }));
  return packStatus(formats, { noHero });
}

export function avulsoStatusOf(raw: unknown, noHero = false) {
  return avulsoStatus(readInfo(raw), { noHero });
}
