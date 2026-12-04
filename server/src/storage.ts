import fs from 'node:fs/promises';
import path from 'node:path';
import type { Config } from './config.js';

export const ASSET_ID = /^[A-Za-z0-9_-]{1,64}$/;
const EXTS = ['png', 'jpg', 'webp'] as const;

export const assetsDir = (config: Config, projectId: string) => path.join(config.dataDir, 'assets', projectId);

export const assetPath = (config: Config, projectId: string, assetId: string, ext: string) =>
  path.join(assetsDir(config, projectId), `${assetId}.${ext}`);

/** Acha o arquivo de uma imagem do projeto, qualquer que seja a extensão. */
export async function findAsset(
  config: Config,
  projectId: string,
  assetId: string,
): Promise<{ file: string; ext: (typeof EXTS)[number] } | null> {
  if (!ASSET_ID.test(assetId)) return null;
  for (const ext of EXTS) {
    const file = assetPath(config, projectId, assetId, ext);
    try {
      await fs.access(file);
      return { file, ext };
    } catch {
      // próxima extensão
    }
  }
  return null;
}

export const MIME_BY_EXT = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' } as const;

/**
 * Apaga as pastas de imagens de projetos que não existem mais no banco (por exemplo, depois de uma
 * migração que removeu projetos). Devolve quantas pastas foram removidas.
 */
export async function sweepOrphanAssetDirs(config: Config, projectExists: (ids: string[]) => Promise<Set<string>>): Promise<number> {
  const root = path.join(config.dataDir, 'assets');
  let names: string[];
  try {
    names = await fs.readdir(root);
  } catch {
    return 0;
  }
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const candidates = names.filter((n) => uuid.test(n));
  if (candidates.length === 0) return 0;
  const alive = await projectExists(candidates);
  let removed = 0;
  for (const name of candidates) {
    if (alive.has(name)) continue;
    await fs.rm(path.join(root, name), { recursive: true, force: true });
    removed += 1;
  }
  return removed;
}
