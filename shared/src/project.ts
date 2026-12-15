import { z } from 'zod';
import {
  CUSTOM_FORMAT_ID,
  CUSTOM_MAX_SIZE,
  CUSTOM_MIN_SIZE,
  findFormat,
} from './formats';

/**
 * Formato JSON do projeto (versão 1).
 *
 * Um único modelo serve ao Modo Básico e ao Modo Avançado, ao preview do
 * editor, à exportação HTML5 e ao vídeo:
 *
 * - `canvas`: tamanho do banner e cor de fundo.
 * - `slides`: telas do Modo Básico. Cada tela é uma janela de tempo
 *   (`startMs` + `durationMs`) e as telas podem se sobrepor.
 * - `layers`: camadas, da de baixo para a de cima. Cada camada tem a janela de
 *   tempo em que aparece (`timing`), uma animação de entrada e de saída
 *   (Modo Básico) e keyframes (Modo Avançado).
 * - `assets`: imagens enviadas, referenciadas pelas camadas de imagem.
 *
 * Todos os campos são explícitos (sem valores padrão implícitos), para que o
 * mesmo JSON gere sempre o mesmo resultado.
 */
export const PROJECT_SCHEMA_VERSION = 1;

/** Boa prática: no máximo 15 s de animação no total, somando os loops. */
export const MAX_TOTAL_DURATION_MS = 15_000;

const idSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/, 'Use só letras, números, hífen e sublinhado.');

const colorSchema = z.string().regex(/^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/, 'Cor no formato #rrggbb ou #rrggbbaa.');

const ms = z.number().int().min(0).max(600_000);

export const EASINGS = ['linear', 'ease', 'ease-in', 'ease-out', 'ease-in-out'] as const;
export const easingSchema = z.enum(EASINGS);

/**
 * Animações de entrada. As básicas vêm primeiro; as demais seguem o catálogo do Animate.css
 * (MIT, https://animate.style), recriadas sobre a linha do tempo do editor.
 */
export const ENTER_PRESETS = [
  'move',
  'fade-in',
  'slide-in-left',
  'slide-in-right',
  'slide-in-top',
  'slide-in-bottom',
  'zoom-in',
  'fade-in-down',
  'fade-in-up',
  'fade-in-left',
  'fade-in-right',
  'back-in-down',
  'back-in-up',
  'back-in-left',
  'back-in-right',
  'bounce-in',
  'bounce-in-down',
  'bounce-in-up',
  'bounce-in-left',
  'bounce-in-right',
  'flip-in-x',
  'flip-in-y',
  'light-speed-in-left',
  'light-speed-in-right',
  'rotate-in',
  'roll-in',
  'jack-in-the-box',
  'zoom-in-down',
  'zoom-in-up',
  'zoom-in-left',
  'zoom-in-right',
] as const;

export const EXIT_PRESETS = [
  'fade-out',
  'slide-out-left',
  'slide-out-right',
  'slide-out-top',
  'slide-out-bottom',
  'zoom-out',
  'fade-out-down',
  'fade-out-up',
  'fade-out-left',
  'fade-out-right',
  'back-out-down',
  'back-out-up',
  'back-out-left',
  'back-out-right',
  'bounce-out',
  'bounce-out-down',
  'bounce-out-up',
  'bounce-out-left',
  'bounce-out-right',
  'flip-out-x',
  'flip-out-y',
  'light-speed-out-left',
  'light-speed-out-right',
  'rotate-out',
  'roll-out',
  'zoom-out-down',
  'zoom-out-up',
  'zoom-out-left',
  'zoom-out-right',
] as const;

const transitionSchema = <T extends readonly [string, ...string[]]>(presets: T) =>
  z.object({
    preset: z.enum(presets),
    durationMs: ms,
    delayMs: ms,
    easing: easingSchema,
  });

/**
 * Posição e tamanho de partida da entrada, em pixels do canvas. O fim é onde a camada está.
 * Campo ausente = o valor atual da camada (por exemplo, só `x` anima a posição horizontal).
 */
export const enterFromSchema = z.object({
  x: z.number().optional(),
  y: z.number().optional(),
  width: z.number().min(1).optional(),
  height: z.number().min(1).optional(),
});

export const enterSchema = transitionSchema(ENTER_PRESETS).extend({ from: enterFromSchema.optional() });
export const exitSchema = transitionSchema(EXIT_PRESETS);

const timingSchema = z.object({ startMs: ms, endMs: ms });

export const keyframeSchema = z.object({
  timeMs: ms,
  x: z.number().optional(),
  y: z.number().optional(),
  scale: z.number().positive().optional(),
  rotation: z.number().optional(),
  opacity: z.number().min(0).max(1).optional(),
  /** Easing aplicado do keyframe anterior até este. */
  easing: easingSchema,
});

/** Campos de um template que uma campanha preenche (marcados em camadas do template). */
export const TEMPLATE_SLOTS = ['logo', 'headline', 'cta-text', 'hero-image'] as const;

const layerBase = z.object({
  id: idSchema,
  name: z.string().min(1).max(120),
  visible: z.boolean(),
  locked: z.boolean(),
  x: z.number(),
  y: z.number(),
  width: z.number().positive(),
  height: z.number().positive(),
  rotation: z.number(),
  opacity: z.number().min(0).max(1),
  /** Tela do Modo Básico a que a camada pertence (se houver). */
  slideId: idSchema.nullable(),
  timing: timingSchema,
  enter: enterSchema.nullable(),
  exit: exitSchema.nullable(),
  /** Só no Modo Avançado. */
  keyframes: z.array(keyframeSchema).max(200),
  templateSlot: z.enum(TEMPLATE_SLOTS).nullable(),
});

const imageLayer = layerBase.extend({
  type: z.literal('image'),
  assetId: idSchema,
  fit: z.enum(['cover', 'contain', 'fill']),
  /** Ponto de foco do recorte, de 0 a 1 em cada eixo. */
  focus: z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) }),
  /** Aproximação (1 a 5) em torno do foco, só com `fit: cover`. Ausente = 1. */
  zoom: z.number().min(1).max(5).optional(),
  /** Deslocamento em px a partir do centro da caixa, só com `fit: contain` (a imagem inteira, empurrada para onde se quer). Ausente = centralizada. */
  shift: z.object({ x: z.number().min(-5000).max(5000), y: z.number().min(-5000).max(5000) }).optional(),
  /**
   * Fundo do logotipo (camada "Programa"): uma forma desenhada atrás da imagem, na mesma camada. A caixa da
   * camada é a da forma; a imagem fica dentro dela, a `padding` px da borda, sem cortar nem deformar.
   * `square` e `circle` usam o menor lado da caixa (centralizados).
   */
  backdrop: z
    .object({
      shape: z.enum(['square', 'rect', 'ellipse', 'circle']),
      color: colorSchema,
      padding: z.number().min(0).max(500),
    })
    .optional(),
});

const textLayer = layerBase.extend({
  type: z.literal('text'),
  text: z.string().max(2000),
  /** Id da fonte cadastrada. */
  fontId: z.string().min(1).max(64),
  fontSize: z.number().positive().max(1000),
  fontWeight: z.number().int().min(100).max(900),
  color: colorSchema,
  lineHeight: z.number().positive().max(10),
  letterSpacing: z.number(),
  align: z.enum(['left', 'center', 'right']),
  /** Animação do texto em SVG: por letra ou por linha (Modo Avançado). */
  animateBy: z.enum(['none', 'letter', 'line']),
});

const buttonLayer = layerBase.extend({
  type: z.literal('button'),
  label: z.string().max(200),
  fontId: z.string().min(1).max(64),
  fontSize: z.number().positive().max(1000),
  fontWeight: z.number().int().min(100).max(900),
  textColor: colorSchema,
  fill: colorSchema,
  radius: z.number().min(0),
  /** A largura acompanha o texto (texto + `paddingX` de cada lado), crescendo a partir do ponto de ancoragem (`anchor`). */
  autoWidth: z.boolean().optional(),
  /** Com `autoWidth`, o ponto do botão que fica parado quando o texto muda: o centro (padrão), a borda esquerda ou a direita. */
  anchor: z.enum(['left', 'center', 'right']).optional(),
  /** Espaço lateral fixo entre a borda do botão e o texto, em px (padrão 16). */
  paddingX: z.number().min(0).max(200).optional(),
});

const pt = z.tuple([z.number(), z.number()]);
const nodeSchema = z.object({ x: z.number(), y: z.number(), hi: pt.optional(), ho: pt.optional() });
const contourSchema = z.object({ closed: z.boolean(), nodes: z.array(nodeSchema).min(2).max(400) });

/**
 * Modelo de forma salvo pela equipe: o desenho (contornos normalizados na caixa 0–1) e a proporção
 * largura/altura em que ele foi desenhado. Só geometria: cores, contorno e animação não entram.
 */
export const SHAPE_MODEL_NAME_MAX = 80;
export const shapeModelDataSchema = z.object({
  contours: z.array(contourSchema).min(1).max(30),
  /** Largura dividida pela altura da camada original. */
  ratio: z.number().min(0.01).max(100),
});
export type ShapeModelData = z.infer<typeof shapeModelDataSchema>;

/**
 * Degradê de uma forma: substitui o preenchimento sólido. `angle` segue o CSS (0° = de baixo para cima,
 * 90° = da esquerda para a direita); no radial ele não é usado.
 */
export const gradientSchema = z.object({
  type: z.enum(['linear', 'radial']),
  angle: z.number().min(-360).max(360),
  stops: z.array(z.object({ offset: z.number().min(0).max(1), color: colorSchema })).min(2).max(8),
});

/**
 * Só elementos de desenho simples e atributos de geometria: o ícone vai dentro do HTML do banner, então
 * nada de script, estilo ou links. É o que as bibliotecas Lucide e Font Awesome produzem.
 */
const ICON_BODY = /^(?:<(?:path|circle|rect|line|polyline|polygon|ellipse)(?: (?:d|cx|cy|r|rx|ry|x|y|x1|y1|x2|y2|width|height|points|transform)="[-0-9a-zA-Z .,+()]*")* ?\/>)*$/;
export const isSafeIconBody = (body: string) => body.length > 0 && body.length <= 8000 && ICON_BODY.test(body);

/** Ícone guardado dentro do documento (não depende de nenhuma biblioteca para desenhar). */
export const iconSchema = z.object({
  lib: z.enum(['lucide', 'fontawesome']),
  name: z.string().min(1).max(80),
  /** `stroke`: linhas (Lucide, 2 px em 24x24); `fill`: preenchido (Font Awesome). */
  style: z.enum(['stroke', 'fill']),
  viewBox: z.tuple([z.number().positive(), z.number().positive()]),
  body: z.string().refine(isSafeIconBody, 'Ícone inválido.'),
});

/** Pattern de ícones repetidos dentro da forma. */
export const patternSchema = z.object({
  icon: iconSchema,
  color: colorSchema,
  /** Ícone de 24 px vezes `zoom`: quanto maior, menos ícones cabem. */
  zoom: z.number().min(0.1).max(20),
  /** Espaço entre os ícones, em px. */
  spacing: z.number().min(0).max(400),
  /** Giro do conjunto, em graus. */
  angle: z.number().min(-360).max(360),
  opacity: z.number().min(0).max(1),
});

/**
 * Imagem dentro da forma (vetor): aparece só onde a forma existe, por cima do preenchimento e por baixo do pattern.
 * `fill` (Preencher): cobre a forma inteira mantendo a proporção, centralizada, e o que passa é cortado.
 * `crop` (Cortar): igual, mas com aproximação (`zoom`) e posição (`focus`) ajustáveis.
 * `stretch` (Expandir): estica a imagem para ocupar a forma inteira, sem manter a proporção.
 */
export const shapeImageSchema = z.object({
  assetId: idSchema,
  fit: z.enum(['fill', 'crop', 'stretch']),
  opacity: z.number().min(0).max(1),
  /** Aproximação de 1 a 5, só com `crop`. */
  zoom: z.number().min(1).max(5),
  /** Ponto da imagem que fica em evidência (0 a 1 em cada eixo), só com `crop`. */
  focus: z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) }),
});
export type ShapeImage = z.infer<typeof shapeImageSchema>;

export type Gradient = z.infer<typeof gradientSchema>;
export type PatternIcon = z.infer<typeof iconSchema>;
export type IconPattern = z.infer<typeof patternSchema>;

const shapeLayer = layerBase.extend({
  type: z.literal('shape'),
  shape: z.enum(['rect', 'ellipse', 'triangle', 'path']),
  fill: colorSchema.nullable(),
  stroke: colorSchema.nullable(),
  strokeWidth: z.number().min(0),
  radius: z.number().min(0),
  /** Dados do path SVG, só quando `shape` é `path` e não há `contours` (formato antigo). */
  path: z.string().max(20_000).nullable(),
  /** Vetor editável por nós, em coordenadas normalizadas da caixa da camada (ver `vector.ts`). Só com `shape` = `path`. */
  contours: z.array(contourSchema).max(30).optional(),
  /** Degradê no lugar do preenchimento sólido (`fill` fica guardado, mas não aparece). */
  gradient: gradientSchema.nullable().optional(),
  /** Pattern de ícones por cima do preenchimento. */
  pattern: patternSchema.nullable().optional(),
  /** Imagem encaixada dentro da forma (por cima do preenchimento, por baixo do pattern). */
  image: shapeImageSchema.nullable().optional(),
});

/** Ícone solto no canvas (Lucide ou Font Awesome Free): posição, tamanho, cor e animação livres. */
const iconLayer = layerBase.extend({
  type: z.literal('icon'),
  icon: iconSchema,
  color: colorSchema,
  /** Espessura do traço dos ícones de linha (Lucide), na grade de 24 px do ícone. Ausente = 2. */
  strokeWidth: z.number().min(0.25).max(6).optional(),
});

export const layerSchema = z.discriminatedUnion('type', [imageLayer, textLayer, buttonLayer, shapeLayer, iconLayer]);
export type Layer = z.infer<typeof layerSchema>;

/** Imagens (ids de `doc.assets`) que a camada usa: a da camada Imagem ou a de dentro de uma forma. */
export function layerAssetIds(layer: Layer): string[] {
  if (layer.type === 'image') return [layer.assetId];
  if (layer.type === 'shape' && layer.image) return [layer.image.assetId];
  return [];
}

export const slideSchema = z.object({
  id: idSchema,
  name: z.string().min(1).max(120),
  startMs: ms,
  durationMs: z.number().int().min(1).max(600_000),
});

export const assetSchema = z.object({
  kind: z.literal('image'),
  fileName: z.string().min(1).max(255),
  mimeType: z.enum(['image/png', 'image/jpeg', 'image/svg+xml', 'image/webp', 'image/gif']),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  bytes: z.number().int().nonnegative(),
});

export const loopSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('count'), count: z.number().int().min(1).max(99) }),
  z.object({ mode: z.literal('infinite') }),
]);

/** Tipo de mídia informado na aba Projeto (rótulo informativo: não muda nome do ZIP nem regras). */
export const MEDIA_TYPES = ['divulgacao', 'apoio', 'avulsa'] as const;
export type MediaType = (typeof MEDIA_TYPES)[number];
export const MEDIA_TYPE_LABEL: Record<MediaType, string> = {
  divulgacao: 'Mídia de Divulgação',
  apoio: 'Mídia de Apoio',
  avulsa: 'Mídia Avulsa',
};

/** Borda padrão: 1px sólida #8c8c8c. */
export const DEFAULT_BORDER = { width: 1, color: '#8c8c8c' } as const;
export const BORDER_MAX_WIDTH = 50;

/**
 * Borda interna (inset) do banner, desenhada por cima de toda a animação, para delimitar
 * visualmente o espaço do anúncio. Ausente = sem borda. `default` usa DEFAULT_BORDER;
 * `custom` traz largura e cor próprias.
 */
export const borderSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('default') }),
  z.object({
    mode: z.literal('custom'),
    width: z.number().int().min(1).max(BORDER_MAX_WIDTH),
    color: colorSchema,
  }),
]);
export type CanvasBorder = z.infer<typeof borderSchema>;

/** Borda escolhida para um formato num criativo: a mesma do projeto ou `none` (tira a que o template tinha). */
export const formatBorderSchema = z.discriminatedUnion('mode', [...borderSchema.options, z.object({ mode: z.literal('none') })]);
export type FormatBorder = z.infer<typeof formatBorderSchema>;

/** Largura e cor efetivas da borda do banner, ou `null` se não houver. */
export function resolveBorder(canvas: { border?: CanvasBorder | undefined }): { width: number; color: string } | null {
  const b = canvas.border;
  if (!b) return null;
  return b.mode === 'default' ? { ...DEFAULT_BORDER } : { width: b.width, color: b.color };
}

/** Tamanho máximo do HTML editado à mão (em caracteres). */
export const BACKDROP_SHAPES = ['square', 'rect', 'ellipse', 'circle'] as const;
export const BACKDROP_LABEL: Record<(typeof BACKDROP_SHAPES)[number], string> = { square: 'Quadrado', rect: 'Retângulo', ellipse: 'Elipse', circle: 'Círculo' };

export const HTML_OVERRIDE_MAX = 600_000;

/**
 * HTML da peça editado à mão na aba HTML: vale no ZIP no lugar do HTML gerado.
 * `baseHash` é a impressão digital do HTML gerado quando a edição foi feita; se o desenho mudar
 * depois, o hash deixa de bater e o editor avisa que o HTML editado ficou para trás.
 */
export const htmlOverrideSchema = z.object({
  html: z.string().min(1).max(HTML_OVERRIDE_MAX),
  baseHash: z.string().max(64),
});
export type HtmlOverride = z.infer<typeof htmlOverrideSchema>;

export const projectDocumentSchema = z.object({
  schemaVersion: z.literal(PROJECT_SCHEMA_VERSION),
  kind: z.enum(['basic', 'advanced']),
  /** Id de um formato da tabela ou `custom` (dimensões livres). */
  formatId: z.string().min(1).max(64),
  /** Tipo de mídia escolhido na aba Projeto. Ausente = vale o tipo com que o projeto foi criado. */
  mediaType: z.enum(MEDIA_TYPES).optional(),
  htmlOverride: htmlOverrideSchema.optional(),
  canvas: z.object({
    width: z.number().int().min(CUSTOM_MIN_SIZE).max(CUSTOM_MAX_SIZE),
    height: z.number().int().min(CUSTOM_MIN_SIZE).max(CUSTOM_MAX_SIZE),
    background: colorSchema,
    border: borderSchema.optional(),
  }),
  loop: loopSchema,
  slides: z.array(slideSchema).max(50),
  layers: z.array(layerSchema).max(500),
  assets: z.record(idSchema, assetSchema),
});

export type ProjectDocument = z.infer<typeof projectDocumentSchema>;
export type ProjectKind = ProjectDocument['kind'];

// ---------------------------------------------------------------------------
// Criação de projetos
// ---------------------------------------------------------------------------

export interface NewProjectOptions {
  kind: ProjectKind;
  /** Id de um formato da tabela, ou `custom` com `width` e `height`. */
  formatId: string;
  width?: number;
  height?: number;
  background?: string;
}

export function createEmptyProject(options: NewProjectOptions): ProjectDocument {
  let width: number;
  let height: number;
  if (options.formatId === CUSTOM_FORMAT_ID) {
    if (!options.width || !options.height) {
      throw new Error('Informe a largura e a altura para dimensões livres.');
    }
    width = options.width;
    height = options.height;
  } else {
    const format = findFormat(options.formatId);
    if (!format) throw new Error(`Formato desconhecido: ${options.formatId}.`);
    width = format.width;
    height = format.height;
  }

  return {
    schemaVersion: PROJECT_SCHEMA_VERSION,
    kind: options.kind,
    formatId: options.formatId,
    canvas: { width, height, background: options.background ?? '#ffffff' },
    loop: { mode: 'count', count: 3 },
    slides: options.kind === 'basic' ? [{ id: 'slide-1', name: 'Tela 1', startMs: 0, durationMs: 3000 }] : [],
    layers: [],
    assets: {},
  };
}

// ---------------------------------------------------------------------------
// Validação semântica (além da forma do JSON)
// ---------------------------------------------------------------------------

export interface ProjectIssue {
  severity: 'error' | 'warning';
  code: string;
  message: string;
  path?: string;
}

/** Duração de uma passada da animação, em ms. */
export function projectPassDurationMs(doc: ProjectDocument): number {
  let end = 0;
  for (const slide of doc.slides) end = Math.max(end, slide.startMs + slide.durationMs);
  for (const layer of doc.layers) end = Math.max(end, layer.timing.endMs);
  return end;
}

/** Duração total, somando os loops. `null` quando o loop é infinito. */
export function projectTotalDurationMs(doc: ProjectDocument): number | null {
  if (doc.loop.mode === 'infinite') return null;
  return projectPassDurationMs(doc) * doc.loop.count;
}

/**
 * Confere as regras que o schema não alcança: formato e dimensões, ids únicos,
 * referências, janelas de tempo e duração máxima. Erros impedem salvar;
 * avisos não.
 */
export function checkProject(doc: ProjectDocument): ProjectIssue[] {
  const issues: ProjectIssue[] = [];
  const error = (code: string, message: string, path?: string) =>
    issues.push({ severity: 'error', code, message, path });
  const warning = (code: string, message: string, path?: string) =>
    issues.push({ severity: 'warning', code, message, path });

  if (doc.formatId !== CUSTOM_FORMAT_ID) {
    const format = findFormat(doc.formatId);
    if (!format) {
      error('unknown_format', `Formato desconhecido: ${doc.formatId}.`, 'formatId');
    } else if (format.width !== doc.canvas.width || format.height !== doc.canvas.height) {
      error(
        'format_mismatch',
        `O formato ${format.label} tem ${format.width}x${format.height}, mas a área do banner tem ${doc.canvas.width}x${doc.canvas.height}.`,
        'canvas',
      );
    }
  }

  const slideIds = new Set<string>();
  doc.slides.forEach((slide, i) => {
    if (slideIds.has(slide.id)) error('duplicate_slide_id', `Tela repetida: ${slide.id}.`, `slides[${i}].id`);
    slideIds.add(slide.id);
  });

  const layerIds = new Set<string>();
  doc.layers.forEach((layer, i) => {
    const at = `layers[${i}]`;
    if (layerIds.has(layer.id)) error('duplicate_layer_id', `Camada repetida: ${layer.id}.`, `${at}.id`);
    layerIds.add(layer.id);

    if (layer.timing.endMs <= layer.timing.startMs) {
      error('invalid_timing', `A camada "${layer.name}" termina antes de começar.`, `${at}.timing`);
    }
    if (layer.slideId !== null && !slideIds.has(layer.slideId)) {
      error('unknown_slide', `A camada "${layer.name}" aponta para uma tela que não existe.`, `${at}.slideId`);
    }
    if (layer.type === 'image' && !(layer.assetId in doc.assets)) {
      error('unknown_asset', `A camada "${layer.name}" usa uma imagem que não foi enviada.`, `${at}.assetId`);
    }
    if (layer.type === 'shape' && layer.image && !(layer.image.assetId in doc.assets)) {
      error('unknown_asset', `A camada "${layer.name}" usa uma imagem dentro da forma que não foi enviada.`, `${at}.image.assetId`);
    }
    if (layer.type === 'shape' && layer.shape === 'path' && !layer.path && !layer.contours?.length) {
      error('missing_path', `A camada "${layer.name}" é um path sem dados.`, `${at}.path`);
    }
    if (layer.keyframes.length > 0) {
      if (doc.kind !== 'advanced') {
        error('keyframes_in_basic', `Keyframes só existem no Modo Avançado (camada "${layer.name}").`, `${at}.keyframes`);
      }
      for (let k = 1; k < layer.keyframes.length; k++) {
        const prev = layer.keyframes[k - 1];
        const curr = layer.keyframes[k];
        if (prev && curr && curr.timeMs <= prev.timeMs) {
          error('keyframes_order', `Os keyframes da camada "${layer.name}" precisam estar em ordem crescente.`, `${at}.keyframes[${k}]`);
          break;
        }
      }
    }
  });

  const passMs = projectPassDurationMs(doc);
  const totalMs = projectTotalDurationMs(doc);
  if (totalMs !== null && totalMs > MAX_TOTAL_DURATION_MS) {
    warning(
      'duration_exceeds',
      `A animação dura ${(totalMs / 1000).toFixed(1)} s no total (${(passMs / 1000).toFixed(1)} s x ${doc.loop.mode === 'count' ? doc.loop.count : 1} loops); a boa prática é até ${MAX_TOTAL_DURATION_MS / 1000} s. Use loop infinito se for intencional.`,
      'loop',
    );
  }

  return issues;
}

/** Atualiza um JSON salvo em versão antiga. Hoje só existe a versão 1. */
export function migrateProject(raw: unknown): unknown {
  if (typeof raw === 'object' && raw !== null && 'schemaVersion' in raw) {
    const version = (raw as { schemaVersion: unknown }).schemaVersion;
    if (version === PROJECT_SCHEMA_VERSION) return raw;
    throw new Error(`Versão de projeto não suportada: ${String(version)}.`);
  }
  throw new Error('JSON de projeto sem schemaVersion.');
}
