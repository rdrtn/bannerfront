import { DIVULGACAO_FORMAT_IDS, findFormat } from './formats';
import type { Layer, ProjectDocument } from './project';
import { layoutText, measureLineWidth, type OutlineFont } from './render/text';
import { SLOT_NAMES, type TemplateSlot } from './slots';

/** Limites dos campos de um criativo, contando espaços. */
export const HEADLINE_MAX = 80;
export const CTA_MAX = 20;

/** Texto de exemplo com exatamente 80 caracteres: serve de teste de "cabe na caixa" da chamada. */
export const HEADLINE_SAMPLE = 'Conheça as condições especiais desta campanha e aproveite as melhores ofertas já';
/** Texto de exemplo do botão, com exatamente 20 caracteres (o pior caso de largura). */
export const CTA_SAMPLE = 'Quero participar já!';

/** Imagem principal: menor tamanho aceito (menores são recusadas, maiores são reduzidas ao necessário). */
export const HERO_MIN = { width: 424, height: 237 } as const;
/** Maior lado guardado da imagem principal: o que passar disso é reduzido ao enviar. */
export const HERO_WORK_MAX_SIDE = 2400;
/** Acima desta ampliação (sobre o tamanho original da foto) avisamos que a imagem pode perder qualidade. */
export const HERO_WARN_SCALE = 1.5;

export const DEFAULT_BUTTON_PADDING_X = 16;

type ButtonLayer = Extract<Layer, { type: 'button' }>;
type ImageLayer = Extract<Layer, { type: 'image' }>;
type Fonts = Record<string, OutlineFont | undefined>;

/** Marca no placeholder de cada campo (nomes dos arquivos embutidos no sistema). */
export const PLACEHOLDER_FILES = {
  logo: { url: '/placeholders/plch_logotipo.png', fileName: 'plch_logotipo.png', width: 256, height: 256 },
  'hero-image': { url: '/placeholders/plch_imagem_destaque_alta.jpg', fileName: 'plch_imagem_destaque_alta.jpg', width: 1920, height: 1080 },
} as const;

// ---------------------------------------------------------------------------
// Botão com largura acompanhando o texto
// ---------------------------------------------------------------------------

export type ButtonAnchor = 'left' | 'center' | 'right';

/**
 * Ponto do botão que fica parado quando o texto muda. Vale o escolhido no botão; sem escolha, o botão que
 * está alinhado à chamada pela esquerda (ou pela direita) acompanha essa borda, e os demais ficam pelo centro.
 */
export function resolveAnchor(layer: ButtonLayer, layers: readonly Layer[]): ButtonAnchor {
  if (layer.anchor) return layer.anchor;
  const headline = layers.find((l): l is TextLayer => l.type === 'text' && l.templateSlot === 'headline' && l.visible);
  if (headline) {
    if (Math.abs(layer.x - headline.x) <= 3) return 'left';
    if (Math.abs(layer.x + layer.width - (headline.x + headline.width)) <= 3) return 'right';
  }
  return 'center';
}

/**
 * Largura e posição do botão para o texto dado: texto + espaço lateral, mantendo parado o ponto de
 * ancoragem do botão (o centro, por padrão; ou a borda esquerda ou a direita).
 * Com `canvasWidth` (uso do editor), o botão que cabe no banner é empurrado para dentro se o centro
 * atual o faria passar da borda; o que é mais largo que o banner continua centrado (e o status avisa).
 */
export function fitButton(layer: ButtonLayer, font: OutlineFont, label: string, canvasWidth?: number, anchorOverride?: ButtonAnchor): { x: number; width: number } {
  const pad = layer.paddingX ?? DEFAULT_BUTTON_PADDING_X;
  const text = measureLineWidth(font, label, { fontSize: layer.fontSize, letterSpacing: 0 });
  const width = Math.max(1, Math.ceil(Math.round((text + pad * 2) * 10) / 10));
  const anchor = anchorOverride ?? layer.anchor ?? 'center';
  let x = anchor === 'left' ? layer.x : anchor === 'right' ? layer.x + layer.width - width : layer.x + layer.width / 2 - width / 2;
  if (canvasWidth !== undefined && width <= canvasWidth) x = Math.min(Math.max(0, x), canvasWidth - width);
  return { x, width };
}

// ---------------------------------------------------------------------------
// Validação de template
// ---------------------------------------------------------------------------

export const REQUIRED_PER_FORMAT: readonly TemplateSlot[] = ['headline', 'cta-text', 'logo'];

export interface TemplateStatus {
  /** Tem os campos obrigatórios do formato e a chamada de 80 caracteres cabe. */
  complete: boolean;
  /** Campos que o template usa (camadas visíveis marcadas). */
  slots: TemplateSlot[];
  /** O que falta ou está errado, em português. */
  issues: string[];
}

/** Campos usados pelas camadas visíveis do documento. */
export function slotsUsed(doc: ProjectDocument): TemplateSlot[] {
  const set = new Set<TemplateSlot>();
  for (const layer of doc.layers) if (layer.visible && layer.templateSlot) set.add(layer.templateSlot);
  return [...set];
}

/**
 * Mensagem de "a chamada de 80 caracteres não cabe", já com os caminhos para resolver e os números de cada um
 * (altura mínima da caixa, largura mínima e maior fonte que cabem), para a pessoa não ter que adivinhar.
 * Linhas separadas por "\n": a tela mostra uma por linha.
 */
function headlineFitIssue(font: OutlineFont, layer: TextLayer, canvasWidth: number): string {
  const style = { lineHeight: layer.lineHeight, letterSpacing: layer.letterSpacing, align: layer.align };
  const heightAt = (width: number, fontSize: number) => layoutText(font, HEADLINE_SAMPLE, width, { fontSize, ...style }).height;
  const px = (n: number) => `${Math.round(n)} px`;
  const lines = [`Um texto de ${HEADLINE_MAX} caracteres não cabe na caixa do texto de chamada “${layer.name}”. Para resolver, escolha uma opção:`];

  // 1) Aumentar a altura (a chamada curta continua no mesmo lugar: o texto fica alinhado ao topo da caixa).
  const needH = Math.ceil(heightAt(layer.width, layer.fontSize));
  lines.push(`• Aumente a altura da caixa para pelo menos ${px(needH)} (hoje ${px(layer.height)}). Uma chamada curta continua no mesmo lugar, porque o texto fica alinhado ao topo; só confira que a caixa maior não cobre o botão nem o logotipo.`);

  // 2) Aumentar a largura (só sugere o que ainda cabe dentro do banner).
  const maxW = canvasWidth - layer.x;
  let needW: number | null = null;
  for (let w = Math.ceil(layer.width) + 5; w <= maxW; w += 5) {
    if (heightAt(w, layer.fontSize) <= layer.height + 0.5) {
      needW = w;
      break;
    }
  }
  if (needW !== null) lines.push(`• Ou aumente a largura da caixa para pelo menos ${px(needW)} (hoje ${px(layer.width)}), mantendo a posição à esquerda.`);

  // 3) Diminuir a fonte (a maior que ainda cabe na caixa atual).
  let bestSize: number | null = null;
  for (let size = Math.floor(layer.fontSize) - 1; size >= 6; size -= 1) {
    if (heightAt(layer.width, size) <= layer.height + 0.5) {
      bestSize = size;
      break;
    }
  }
  if (bestSize !== null) lines.push(`• Ou diminua a fonte para ${bestSize} px ou menos (hoje ${layer.fontSize} px). É a que mais muda o visual.`);
  return lines.join('\n');
}

/**
 * Confere um template de um formato: precisa ter chamada, botão e logotipo, a chamada de exemplo
 * de 80 caracteres precisa caber na caixa e o botão com 20 caracteres precisa caber no banner.
 */
export function templateStatus(doc: ProjectDocument, fonts: Fonts): TemplateStatus {
  const slots = slotsUsed(doc);
  const issues: string[] = [];
  for (const slot of REQUIRED_PER_FORMAT) if (!slots.includes(slot)) issues.push(`Falta o campo “${SLOT_NAMES[slot]}”.`);

  for (const layer of doc.layers) {
    if (!layer.visible) continue;
    if (layer.templateSlot === 'headline' && layer.type === 'text') {
      const font = fonts[layer.fontId];
      if (!font) {
        issues.push(`A fonte do texto de chamada “${layer.name}” não está disponível.`);
        continue;
      }
      const laid = layoutText(font, HEADLINE_SAMPLE, layer.width, {
        fontSize: layer.fontSize,
        lineHeight: layer.lineHeight,
        letterSpacing: layer.letterSpacing,
        align: layer.align,
      });
      if (laid.height > layer.height + 0.5) {
        issues.push(headlineFitIssue(font, layer, doc.canvas.width));
      }
    }
    if (layer.templateSlot === 'cta-text' && layer.type === 'button') {
      const font = fonts[layer.fontId];
      if (!font) {
        issues.push(`A fonte do botão “${layer.name}” não está disponível.`);
        continue;
      }
      const fit = fitButton(layer, font, CTA_SAMPLE, undefined, resolveAnchor(layer, doc.layers));
      if (fit.x < 0 || fit.x + fit.width > doc.canvas.width) {
        issues.push(`Com ${CTA_MAX} caracteres, o botão “${layer.name}” passa da borda do banner. Diminua a fonte ou o espaço lateral, ou mova o botão para dentro.`);
      }
    }
  }
  return { complete: issues.length === 0, slots, issues };
}

export interface PackFormatStatus {
  formatId: string;
  status: TemplateStatus;
}

export interface PackStatus {
  complete: boolean;
  /** "Completo" ou "Falta Mobile", "Falta Billboard e Mobile", "Falta imagem de chamada"… */
  label: string;
  /** Formatos que ainda não estão completos. */
  incompleteFormats: string[];
  /** Nenhum formato usa a imagem principal (e o pacote não foi marcado como "sem imagem de chamada"). */
  missingHero: boolean;
  /** O pacote foi marcado como "sem imagem de chamada", mas algum formato tem o campo Imagem de Chamada. */
  heroConflict: boolean;
}

/** Opções de um template que mudam a conferência. */
export interface TemplateOptions {
  /** "Este template não usa imagem de chamada": a imagem principal deixa de ser exigida. */
  noHero?: boolean;
}

const listLabels = (items: string[]) => (items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} e ${items[items.length - 1]}`);

/** Estado de um pacote de divulgação: os 3 formatos completos e a imagem principal em pelo menos um deles. */
export function packStatus(formats: PackFormatStatus[], options: TemplateOptions = {}): PackStatus {
  const noHero = options.noHero === true;
  const incompleteFormats = DIVULGACAO_FORMAT_IDS.filter((id) => !formats.find((f) => f.formatId === id)?.status.complete).map((id) => findFormat(id)?.label ?? id);
  const hasHero = formats.some((f) => f.status.slots.includes('hero-image'));
  const missingHero = !noHero && !hasHero;
  const heroConflict = noHero && hasHero;
  const complete = incompleteFormats.length === 0 && !missingHero && !heroConflict;
  const parts: string[] = [];
  if (incompleteFormats.length === DIVULGACAO_FORMAT_IDS.length) parts.push('os 3 formatos');
  else if (incompleteFormats.length > 0) parts.push(listLabels(incompleteFormats));
  if (missingHero) parts.push('imagem de chamada');
  const label = complete ? 'Completo' : heroConflict && parts.length === 0 ? 'Marcado sem imagem de chamada, mas tem o campo' : `Falta ${listLabels(parts)}`;
  return { complete, label, incompleteFormats, missingHero, heroConflict };
}

/** Estado de um template avulso: um banner só, com os 4 campos. */
export function avulsoStatus(status: TemplateStatus, options: TemplateOptions = {}): { complete: boolean; label: string } {
  const issues = [...status.issues];
  const hasHero = status.slots.includes('hero-image');
  if (!options.noHero && !hasHero) issues.push(`Falta o campo “${SLOT_NAMES['hero-image']}”.`);
  if (options.noHero && hasHero) issues.push(`O template está marcado como sem imagem de chamada, mas tem o campo “${SLOT_NAMES['hero-image']}”. Tire o campo ou desmarque a opção.`);
  return { complete: issues.length === 0, label: issues.length === 0 ? 'Completo' : 'Incompleto' };
}

// ---------------------------------------------------------------------------
// Caixas padrão dos campos inseridos pelo editor de templates
// ---------------------------------------------------------------------------

/** Caixa inicial (x, y, largura, altura) do logotipo e da imagem principal para um banner. */
export function defaultSlotBox(slot: 'logo' | 'hero-image', canvas: { width: number; height: number }): { x: number; y: number; width: number; height: number } {
  if (slot === 'logo') {
    const size = Math.max(24, Math.round(canvas.height * 0.32));
    return { x: 10, y: 10, width: size, height: size };
  }
  // Banner mais "quadrado" que 16:9 (Retângulo Médio, Meia Página...): a foto ocupa o banner todo, sem faixa
  // sobrando, e a foto (em geral 16:9) tem espaço para ser arrastada.
  if (canvas.width / canvas.height <= 16 / 9) return { x: 0, y: 0, width: canvas.width, height: canvas.height };
  // Banner mais largo (Billboard, Mobile...): janela 16:9 encostada à direita.
  const height = canvas.height;
  const width = Math.min(canvas.width, Math.round(height * (16 / 9)));
  return { x: canvas.width - width, y: 0, width, height };
}

// ---------------------------------------------------------------------------
// Enquadramento da imagem principal
// ---------------------------------------------------------------------------

export interface Framing {
  /** Foco horizontal e vertical, de 0 a 1 (0,5 = centro). */
  x: number;
  y: number;
  /** Aproximação de 1 a 5. */
  zoom: number;
  /** Como a imagem ocupa a caixa: preencher (recorta), caber inteira ou esticar. Sem isso vale preencher. */
  fit?: 'cover' | 'contain' | 'fill';
  /** Só com `contain`: deslocamento da imagem inteira em px a partir do centro (positivo = direita / para baixo). */
  dx?: number;
  dy?: number;
}

export const DEFAULT_FRAMING: Framing = { x: 0.5, y: 0.5, zoom: 1 };

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** Enquadramento guardado numa camada de imagem. */
export function framingOf(layer: ImageLayer): Framing {
  return { x: layer.focus.x, y: layer.focus.y, zoom: layer.zoom ?? 1, fit: layer.fit, ...(layer.shift ? { dx: layer.shift.x, dy: layer.shift.y } : {}) };
}

/** O que a foto passa da caixa em `cover`, em px do banner, por eixo (0 = ocupa justo, sem para onde andar). */
export function heroOverflow(image: { width: number; height: number }, box: { width: number; height: number }, zoom = 1): { x: number; y: number } {
  const scale = heroScale(image, box, zoom);
  return { x: Math.max(0, image.width * scale - box.width), y: Math.max(0, image.height * scale - box.height) };
}

/** Foco (0 a 1) em deslocamento da foto em px a partir do centralizado (positivo = foto para a direita / para baixo). */
export function focusToShift(overflow: number, focus: number): number {
  return Math.round(overflow * (0.5 - focus));
}

/** Deslocamento em px de volta para foco (0 a 1), travado nos limites da foto. Sem sobra, fica no centro. */
export function shiftToFocus(overflow: number, shift: number): number {
  if (overflow <= 0.5) return 0.5;
  return clamp(0.5 - shift / overflow, 0, 1);
}

/** Escala (px da tela por px da foto) com que a foto aparece na caixa em `cover`, já com a aproximação. */
export function heroScale(image: { width: number; height: number }, box: { width: number; height: number }, zoom = 1): number {
  return Math.max(box.width / image.width, box.height / image.height) * zoom;
}

/** Quanto a foto foi ampliada sobre o tamanho original e se isso passa do limite de qualidade. */
export function heroQuality(image: { width: number; height: number }, box: { width: number; height: number }, zoom = 1): { scale: number; warn: boolean } {
  const scale = heroScale(image, box, zoom);
  return { scale, warn: scale > HERO_WARN_SCALE };
}

/**
 * Novo foco depois de arrastar a foto `dx`, `dy` pixels (do banner, não da tela). Arrastar para a direita
 * mostra mais da esquerda da foto. Eixos sem sobra não se movem.
 */
export function panHeroFocus(
  image: { width: number; height: number },
  box: { width: number; height: number },
  framing: Framing,
  dx: number,
  dy: number,
): Framing {
  const scale = heroScale(image, box, framing.zoom);
  const overflowX = image.width * scale - box.width;
  const overflowY = image.height * scale - box.height;
  return {
    ...framing,
    x: overflowX > 0.5 ? clamp(framing.x - dx / overflowX, 0, 1) : framing.x,
    y: overflowY > 0.5 ? clamp(framing.y - dy / overflowY, 0, 1) : framing.y,
  };
}

// ---------------------------------------------------------------------------
// Ajustes de texto na hora de criar o banner (o mesmo código no servidor e na pré-visualização)
// ---------------------------------------------------------------------------

type TextLayer = Extract<Layer, { type: 'text' }>;

/**
 * Tamanho da fonte da chamada e largura do botão para o texto do formulário. A chamada só diminui
 * (até 60%) por segurança: um template completo já garante que 80 caracteres cabem.
 */
export function textFitters(doc: ProjectDocument, base: ProjectDocument | null, fonts: Fonts, overflow: string[], label: string) {
  const baseSize = new Map<string, number>();
  for (const l of base?.layers ?? []) if (l.type === 'text') baseSize.set(l.id, l.fontSize);
  const fitText = (layer: TextLayer, text: string): number => {
    const max = baseSize.get(layer.id) ?? layer.fontSize;
    const font = fonts[layer.fontId];
    if (!font) return max;
    const min = Math.max(8, Math.floor(max * 0.6));
    for (let size = max; size >= min; size -= 1) {
      const laid = layoutText(font, text, layer.width, { fontSize: size, lineHeight: layer.lineHeight, letterSpacing: layer.letterSpacing, align: layer.align });
      if (laid.height <= layer.height + 0.5) return size;
    }
    overflow.push(`${label}: o texto de chamada não cabe na caixa nem com a fonte reduzida a ${min}px. Encurte o texto.`);
    return min;
  };
  const fitButtonFor = (layer: ButtonLayer, text: string) => {
    const font = fonts[layer.fontId];
    if (!font) return null;
    const anchor = resolveAnchor(layer, doc.layers);
    const fit = fitButton(layer, font, text, undefined, anchor);
    if (fit.x < 0 || fit.x + fit.width > doc.canvas.width) overflow.push(`${label}: com esse texto o botão passa da borda do banner. Encurte o texto do botão.`);
    // A âncora fica gravada no banner: edições futuras seguem a mesma regra mesmo se a posição mudar.
    return { ...fit, anchor };
  };
  return { fitText, fitButton: fitButtonFor };
}

/**
 * Instante da linha do tempo em que a última tela já terminou de entrar e ainda não começou a sair:
 * é o quadro parado mostrado como pré-visualização do banner.
 */
export function lastScreenTime(doc: ProjectDocument): number {
  const last = doc.slides[doc.slides.length - 1];
  if (!last) return 0;
  const lastEnd = last.startMs + last.durationMs;
  const layers = doc.layers.filter((l) => l.visible && l.timing.endMs > last.startMs && (l.slideId === last.id || l.slideId === null));
  let t = last.startMs;
  let exitAt = lastEnd;
  for (const l of layers) {
    if (l.enter) t = Math.max(t, l.timing.startMs + l.enter.delayMs + l.enter.durationMs);
    if (l.exit) exitAt = Math.min(exitAt, l.timing.endMs - l.exit.durationMs);
  }
  return Math.max(last.startMs, Math.min(t, exitAt - 1, lastEnd - 1));
}
