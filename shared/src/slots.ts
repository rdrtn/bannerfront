import type { Layer, ProjectDocument, TEMPLATE_SLOTS } from './project';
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
}

export interface ApplyOptions {
  /**
   * Largura e posição de um botão com `autoWidth` para o texto novo (o botão cresce a partir do ponto
   * de ancoragem: centro, esquerda ou direita). Sem isso, o botão não muda de tamanho.
   */
  fitButton?(layer: Extract<Layer, { type: 'button' }>, text: string): { x: number; width: number } | null;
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
  headline: 'Chamada',
  'cta-text': 'Texto do botão',
  'hero-image': 'Imagem principal',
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
        if (headline === null || layer.type !== 'text') return layer;
        applied.headline += 1;
        const fontSize = options.fitText ? options.fitText(layer, headline) : layer.fontSize;
        return { ...layer, text: headline, fontSize };
      }
      case 'cta-text': {
        if (ctaText === null || layer.type !== 'button') return layer;
        applied['cta-text'] += 1;
        const fit = layer.autoWidth && options.fitButton ? options.fitButton(layer, ctaText) : null;
        return { ...layer, label: ctaText, ...(fit ?? {}) };
      }
      case 'logo': {
        if (!fields.logo || layer.type !== 'image') return layer;
        applied.logo += 1;
        assets[fields.logo.assetId] = fields.logo.asset;
        return { ...layer, assetId: fields.logo.assetId, fit: 'contain', focus: { x: 0.5, y: 0.5 } };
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
          const { x, y, zoom } = fields.heroFraming;
          next = { ...(next as Extract<Layer, { type: 'image' }>), fit: 'cover', focus: { x, y }, zoom };
        }
        return next;
      }
      default:
        return layer;
    }
  });

  // Tira dos registros as imagens que nenhuma camada usa mais (os arquivos ficam na pasta).
  const used = new Set(layers.flatMap((l) => (l.type === 'image' ? [l.assetId] : [])));
  for (const id of Object.keys(assets)) if (!used.has(id)) delete assets[id];

  const wanted: [TemplateSlot, boolean][] = [
    ['headline', headline !== null],
    ['cta-text', ctaText !== null],
    ['logo', !!fields.logo],
    ['hero-image', !!fields.hero || !!fields.heroFraming],
  ];
  const missing = wanted.filter(([slot, given]) => given && applied[slot] === 0).map(([slot]) => slot);

  return { doc: { ...doc, layers, assets }, applied, missing };
}
