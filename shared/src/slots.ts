import { layerAssetIds, type FormatBorder, type Layer, type ProjectDocument, type TEMPLATE_SLOTS } from './project';
import type { Framing } from './templates';

export type TemplateSlot = (typeof TEMPLATE_SLOTS)[number];
type Asset = ProjectDocument['assets'][string];
type TextLayer = Extract<Layer, { type: 'text' }>;

/** Uma imagem já enviada ao projeto (arquivo na pasta de imagens do projeto + registro em `assets`). */
export interface SlotImage {
  assetId: string;
  asset: Asset;
}

/** Campos que uma campanha preenche nos campos editáveis (`templateSlot`) de um template. */
export interface CampaignFields {
  headline?: string | null;
  ctaText?: string | null;
  logo?: SlotImage | null;
  hero?: SlotImage | null;
  /** Enquadramento da imagem principal neste formato (foco e aproximação). Sem isso vale o do template. */
  heroFraming?: Framing | null;
  /** Deslocamento do botão em pixels do banner, a partir de onde o template o deixou (ajuste fino por formato). */
  ctaMove?: { dx: number; dy: number } | null;
  /** Ajuste do logotipo neste formato: deslocamento em pixels e multiplicador de tamanho (1 = o do template; o centro fica parado ao mudar o tamanho). */
  logoAdjust?: LogoAdjust | null;
  /** Deslocamento do texto de chamada em pixels do banner, a partir de onde o template o deixou. */
  headlineMove?: { dx: number; dy: number } | null;
  /** Borda interna deste formato: `none` tira a do template. Sem isso vale a do template. */
  border?: FormatBorder | null;
}

export interface LogoAdjust {
  dx: number;
  dy: number;
  scale: number;
}

export const NO_LOGO_ADJUST: LogoAdjust = { dx: 0, dy: 0, scale: 1 };
export const isLogoAdjusted = (a: LogoAdjust | null | undefined): a is LogoAdjust => !!a && (a.dx !== 0 || a.dy !== 0 || a.scale !== 1);
const isMoved = (m: { dx: number; dy: number } | null | undefined): m is { dx: number; dy: number } => !!m && (m.dx !== 0 || m.dy !== 0);

/** Move a caixa sem deixar sair do banner (se a caixa é maior que o banner, só acompanha o deslocamento). */
function moveInside<T extends { x: number; y: number; width: number; height: number }>(box: T, dx: number, dy: number, canvas: { width: number; height: number }): T {
  const x = box.x + dx;
  const y = box.y + dy;
  return {
    ...box,
    x: box.width <= canvas.width ? Math.min(Math.max(0, x), canvas.width - box.width) : x,
    y: box.height <= canvas.height ? Math.min(Math.max(0, y), canvas.height - box.height) : y,
  };
}

export interface ApplyOptions {
  /**
   * Largura e posição de um botão com `autoWidth` para o texto novo (o botão cresce a partir do ponto
   * de ancoragem: centro, esquerda ou direita). Sem isso, o botão não muda de tamanho.
   */
  fitButton?(layer: Extract<Layer, { type: 'button' }>, text: string): { x: number; width: number; anchor?: 'left' | 'center' | 'right' } | null;
  /**
   * Tamanho de fonte para a chamada caber na caixa. Recebe a camada e o texto novo e devolve o
   * tamanho (menor ou igual ao original do template). Sem isso, o tamanho da fonte não muda.
   */
  fitText?(layer: TextLayer, text: string): number;
}

export interface ApplyResult {
  doc: ProjectDocument;
  /** Quantas camadas receberam cada campo. */
  applied: Record<TemplateSlot, number>;
  /** Campos preenchidos que o template não tem (ninguém foi alterado por eles). */
  missing: TemplateSlot[];
}

/** Rótulos dos campos, para mensagens. */
export const SLOT_NAMES: Record<TemplateSlot, string> = {
  logo: 'Logotipo',
  headline: 'Texto de Chamada',
  'cta-text': 'Texto do botão',
  'hero-image': 'Imagem de Chamada',
};

/**
 * Preenche os campos editáveis de um documento (template ou criativo). Só mexe nas camadas marcadas
 * com `templateSlot`; todo o resto (posição, animação, camadas fixas) fica como está.
 * Um campo `undefined` ou `null` não altera nada.
 */
export function applyCampaignFields(doc: ProjectDocument, fields: CampaignFields, options: ApplyOptions = {}): ApplyResult {
  const applied: Record<TemplateSlot, number> = { logo: 0, headline: 0, 'cta-text': 0, 'hero-image': 0 };
  const assets: ProjectDocument['assets'] = { ...doc.assets };

  const headline = fields.headline ?? null;
  const ctaText = fields.ctaText ?? null;

  const layers = doc.layers.map((layer): Layer => {
    switch (layer.templateSlot) {
      case 'headline': {
        const hMove = isMoved(fields.headlineMove) ? fields.headlineMove : null;
        if (layer.type !== 'text' || (headline === null && !hMove)) return layer;
        applied.headline += 1;
        let next: typeof layer = layer;
        if (headline !== null) {
          const fontSize = options.fitText ? options.fitText(layer, headline) : layer.fontSize;
          next = { ...layer, text: headline, fontSize };
        }
        return hMove ? moveInside(next, hMove.dx, hMove.dy, doc.canvas) : next;
      }
      case 'cta-text': {
        const move = fields.ctaMove && (fields.ctaMove.dx || fields.ctaMove.dy) ? fields.ctaMove : null;
        if (layer.type !== 'button' || (ctaText === null && !move)) return layer;
        applied['cta-text'] += 1;
        let next = layer;
        if (ctaText !== null) {
          const fit = layer.autoWidth && options.fitButton ? options.fitButton(layer, ctaText) : null;
          next = { ...layer, label: ctaText, ...(fit ?? {}) };
        }
        if (move) {
          // O botão nunca sai do banner por causa do ajuste (se for mais largo que o banner, só acompanha o deslocamento).
          const { width: cw, height: ch } = doc.canvas;
          const x = next.x + move.dx;
          const y = next.y + move.dy;
          next = {
            ...next,
            x: next.width <= cw ? Math.min(Math.max(0, x), cw - next.width) : x,
            y: next.height <= ch ? Math.min(Math.max(0, y), ch - next.height) : y,
          };
        }
        return next;
      }
      case 'logo': {
        const adjust = isLogoAdjusted(fields.logoAdjust) ? fields.logoAdjust : null;
        if (layer.type !== 'image' || (!fields.logo && !adjust)) return layer;
        applied.logo += 1;
        let next: Extract<Layer, { type: 'image' }> = layer;
        if (fields.logo) {
          assets[fields.logo.assetId] = fields.logo.asset;
          next = { ...layer, assetId: fields.logo.assetId, fit: 'contain', focus: { x: 0.5, y: 0.5 } };
        }
        if (adjust) {
          // O tamanho muda em volta do centro; depois vem o deslocamento (sempre dentro do banner).
          const width = Math.max(1, Math.round(next.width * adjust.scale * 10) / 10);
          const height = Math.max(1, Math.round(next.height * adjust.scale * 10) / 10);
          const resized = { ...next, width, height, x: next.x + (next.width - width) / 2, y: next.y + (next.height - height) / 2 };
          next = moveInside(resized, adjust.dx, adjust.dy, doc.canvas);
        }
        return next;
      }
      case 'hero-image': {
        if (layer.type !== 'image' || (!fields.hero && !fields.heroFraming)) return layer;
        applied['hero-image'] += 1;
        let next: Layer = layer;
        if (fields.hero) {
          assets[fields.hero.assetId] = fields.hero.asset;
          // O enquadramento padrão (foco e aproximação) é o que o designer deixou no template.
          next = { ...layer, assetId: fields.hero.assetId, fit: 'cover' };
        }
        if (fields.heroFraming) {
          const { x, y, zoom, fit, dx, dy } = fields.heroFraming;
          const { shift: _old, ...rest } = next as Extract<Layer, { type: 'image' }>;
          next = { ...rest, fit: fit ?? 'cover', focus: { x, y }, zoom, ...(fit === 'contain' && (dx || dy) ? { shift: { x: dx ?? 0, y: dy ?? 0 } } : {}) };
        }
        return next;
      }
      default:
        return layer;
    }
  });

  // Tira dos registros as imagens que nenhuma camada usa mais (os arquivos ficam na pasta).
  const used = new Set(layers.flatMap((l) => layerAssetIds(l)));
  for (const id of Object.keys(assets)) if (!used.has(id)) delete assets[id];

  const wanted: [TemplateSlot, boolean][] = [
    ['headline', headline !== null || isMoved(fields.headlineMove)],
    ['cta-text', ctaText !== null || !!(fields.ctaMove && (fields.ctaMove.dx || fields.ctaMove.dy))],
    ['logo', !!fields.logo || isLogoAdjusted(fields.logoAdjust)],
    ['hero-image', !!fields.hero || !!fields.heroFraming],
  ];
  const missing = wanted.filter(([slot, given]) => given && applied[slot] === 0).map(([slot]) => slot);

  let canvas = doc.canvas;
  if (fields.border) {
    const { border: _old, ...rest } = canvas;
    canvas = fields.border.mode === 'none' ? rest : { ...rest, border: fields.border };
  }

  return { doc: { ...doc, canvas, layers, assets }, applied, missing };
}
