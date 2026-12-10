import type { Layer } from './project';

/**
 * "Copiar estilo": guarda a aparência de uma camada (preenchimento, degradê, pattern, contorno,
 * fonte, cores, opacidade…) para aplicar em outras. Opcionalmente leva a animação (entrada e saída).
 * Não leva posição, tamanho, tempo em tela, texto, imagem nem o campo do template.
 *
 * As propriedades são guardadas por significado, então também funcionam entre tipos diferentes:
 * a cor do texto vira a cor do texto do botão, o preenchimento do botão vira o da forma, etc.
 * Funções puras (não alteram a camada recebida).
 */

type StyleKey =
  | 'opacity'
  | 'fill'
  | 'stroke'
  | 'strokeWidth'
  | 'radius'
  | 'gradient'
  | 'pattern'
  | 'fontId'
  | 'fontSize'
  | 'fontWeight'
  | 'textColor'
  | 'lineHeight'
  | 'letterSpacing'
  | 'align'
  | 'paddingX'
  | 'fit'
  | 'zoom'
  | 'iconStroke';

/** O que cada tipo de camada aceita receber. */
const ACCEPTS: Record<Layer['type'], readonly StyleKey[]> = {
  shape: ['opacity', 'fill', 'stroke', 'strokeWidth', 'radius', 'gradient', 'pattern'],
  text: ['opacity', 'fontId', 'fontSize', 'fontWeight', 'textColor', 'lineHeight', 'letterSpacing', 'align'],
  button: ['opacity', 'fontId', 'fontSize', 'fontWeight', 'textColor', 'fill', 'radius', 'paddingX'],
  image: ['opacity', 'fit', 'zoom'],
  icon: ['opacity', 'fill', 'iconStroke'],
};

export interface StyleClip {
  /** Tipo da camada de onde o estilo foi copiado. */
  from: Layer['type'];
  style: Partial<Record<StyleKey, unknown>>;
  /** Só quando se copiou "estilo e animação". */
  animation?: {
    enter: Layer['enter'];
    exit: Layer['exit'];
    /** Só vem de texto (animar por letra/linha). */
    animateBy?: 'none' | 'letter' | 'line';
  };
}

const clone = <T>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T));

export function extractStyle(layer: Layer, withAnimation = false): StyleClip {
  const style: StyleClip['style'] = { opacity: layer.opacity };
  switch (layer.type) {
    case 'shape':
      Object.assign(style, {
        fill: layer.fill,
        stroke: layer.stroke,
        strokeWidth: layer.strokeWidth,
        radius: layer.radius,
        // null explícito: colar numa forma com degradê/pattern tira o que não existe no original
        gradient: clone(layer.gradient ?? null),
        pattern: clone(layer.pattern ?? null),
      });
      break;
    case 'text':
      Object.assign(style, {
        fontId: layer.fontId,
        fontSize: layer.fontSize,
        fontWeight: layer.fontWeight,
        textColor: layer.color,
        lineHeight: layer.lineHeight,
        letterSpacing: layer.letterSpacing,
        align: layer.align,
      });
      break;
    case 'button':
      Object.assign(style, {
        fontId: layer.fontId,
        fontSize: layer.fontSize,
        fontWeight: layer.fontWeight,
        textColor: layer.textColor,
        fill: layer.fill,
        radius: layer.radius,
        ...(layer.paddingX !== undefined ? { paddingX: layer.paddingX } : {}),
      });
      break;
    case 'icon':
      Object.assign(style, { fill: layer.color, ...(layer.strokeWidth !== undefined ? { iconStroke: layer.strokeWidth } : {}) });
      break;
    case 'image':
      Object.assign(style, { fit: layer.fit, ...(layer.zoom !== undefined ? { zoom: layer.zoom } : {}) });
      break;
  }
  const clip: StyleClip = { from: layer.type, style };
  if (withAnimation) {
    clip.animation = {
      enter: clone(layer.enter),
      exit: clone(layer.exit),
      ...(layer.type === 'text' ? { animateBy: layer.animateBy } : {}),
    };
  }
  return clip;
}

/** Aplica o estilo copiado; devolve a camada nova (a original não muda). Só entra o que o tipo da camada aceita. */
export function applyStyle(layer: Layer, clip: StyleClip): Layer {
  const next: Record<string, unknown> = { ...layer };
  const style = clip.style;
  for (const key of ACCEPTS[layer.type]) {
    if (!(key in style)) continue;
    const value = clone(style[key]);
    if (key === 'fill' && layer.type === 'icon') {
      if (value !== null) next.color = value; // ícone não tem "sem cor"
    } else if (key === 'iconStroke') next.strokeWidth = value;
    else if (key === 'textColor') next[layer.type === 'text' ? 'color' : 'textColor'] = value;
    else next[key] = value;
  }
  // Preenchimento vindo de outro tipo (botão, por exemplo) não pode ficar escondido por um degradê antigo.
  if (layer.type === 'shape' && 'fill' in style && !('gradient' in style)) next.gradient = null;
  if (clip.animation) {
    next.enter = clone(clip.animation.enter);
    next.exit = clone(clip.animation.exit);
    if (layer.type === 'text' && clip.animation.animateBy) next.animateBy = clip.animation.animateBy;
  }
  return next as Layer;
}
