import { isSafeIconBody, resolveBorder, type Layer, type ProjectDocument } from '../project';
import { contoursToD, shapeToContours } from '../vector';
import { layoutText, textPathData, type OutlineFont } from './text';
import {
  buildPassStops,
  isStaticLayer,
  keyframesCss,
  loopPlan,
  stopsEqual,
} from './timeline';
import { escapeHtml, num, parseColor, svgPaint } from './util';

export interface BuildHtmlOptions {
  doc: ProjectDocument;
  title: string;
  /** URL ou nome de arquivo da imagem; `null` se não existir. */
  assetSrc(assetId: string): string | null;
  /** Fontes já lidas, por id de fonte cadastrada. */
  fonts: Record<string, OutlineFont | undefined>;
  /**
   * `export`: HTML final (clickTag no link).
   * `preview`: igual, mas o clique não abre nada (usado no editor).
   */
  mode?: 'export' | 'preview';
}

export interface BuiltHtml {
  html: string;
  /** Problemas que não impedem gerar, mas que o usuário deve ver. */
  warnings: string[];
  passMs: number;
  /** Camadas que ficaram de fora (ocultas ou com problema). */
  skipped: string[];
}

function svgOpen(width: number, height: number): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${num(width)}" height="${num(height)}" viewBox="0 0 ${num(width)} ${num(height)}" style="overflow:visible">`;
}

const PATTERN_BASE = 24;

function gradientDef(id: string, g: NonNullable<Extract<Layer, { type: 'shape' }>['gradient']>): string {
  const stops = [...g.stops]
    .sort((a, b) => a.offset - b.offset)
    .map((st) => {
      const { hex, alpha } = parseColor(st.color);
      return `<stop offset="${Math.round(st.offset * 1000) / 1000}" stop-color="${hex}"${alpha < 1 ? ` stop-opacity="${num(alpha)}"` : ''}/>`;
    })
    .join('');
  if (g.type === 'radial') return `<radialGradient id="${id}" cx="0.5" cy="0.5" r="0.5">${stops}</radialGradient>`;
  const rad = (g.angle * Math.PI) / 180;
  const dx = Math.sin(rad) / 2;
  const dy = -Math.cos(rad) / 2;
  const f = (n: number) => Math.round(n * 10_000) / 10_000;
  return `<linearGradient id="${id}" x1="${f(0.5 - dx)}" y1="${f(0.5 - dy)}" x2="${f(0.5 + dx)}" y2="${f(0.5 + dy)}">${stops}</linearGradient>`;
}

/** `<pattern>` com o ícone repetido (grade de lado = ícone + espaçamento), girado por `angle`. */
function patternDef(id: string, p: NonNullable<Extract<Layer, { type: 'shape' }>['pattern']>): string | null {
  if (!isSafeIconBody(p.icon.body)) return null;
  const size = PATTERN_BASE * p.zoom;
  const cell = size + p.spacing;
  const [vw, vh] = p.icon.viewBox;
  const k = size / Math.max(vw, vh);
  const ox = p.spacing / 2 + (size - vw * k) / 2;
  const oy = p.spacing / 2 + (size - vh * k) / 2;
  const { hex } = parseColor(p.color);
  const paint =
    p.icon.style === 'stroke'
      ? `fill="none" stroke="${hex}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"`
      : `fill="${hex}"`;
  return (
    `<pattern id="${id}" patternUnits="userSpaceOnUse" width="${num(cell)}" height="${num(cell)}"${p.angle ? ` patternTransform="rotate(${num(p.angle)})"` : ''}>` +
    `<g transform="translate(${num(ox)} ${num(oy)}) scale(${Math.round(k * 10_000) / 10_000})" ${paint}>${p.icon.body}</g></pattern>`
  );
}

/** `<image>` dentro da forma (já recortada pelo `clipPath`), conforme Preencher / Cortar / Expandir. */
function shapeImageMarkup(layer: Extract<Layer, { type: 'shape' }>, src: string, asset: { width: number; height: number } | undefined, clipId: string): string {
  const im = layer.image!;
  const W = layer.width;
  const H = layer.height;
  let box = { x: 0, y: 0, w: W, h: H };
  let aspect = 'xMidYMid slice';
  if (im.fit === 'stretch') aspect = 'none';
  else if (im.fit === 'crop' && asset && asset.width > 0 && asset.height > 0) {
    // Cobre a caixa e amplia por `zoom` em torno do ponto de foco (o que passa da forma é cortado).
    const scale = Math.max(W / asset.width, H / asset.height) * im.zoom;
    const w = asset.width * scale;
    const h = asset.height * scale;
    box = { x: -(w - W) * im.focus.x, y: -(h - H) * im.focus.y, w, h };
    aspect = 'none';
  }
  const opacity = im.opacity < 1 ? ` opacity="${num(im.opacity)}"` : '';
  return `<image href="${escapeHtml(src)}" x="${num(box.x)}" y="${num(box.y)}" width="${num(box.w)}" height="${num(box.h)}" preserveAspectRatio="${aspect}"${opacity} clip-path="url(#${clipId})"/>`;
}

function shapeMarkup(
  layer: Extract<Layer, { type: 'shape' }>,
  index: number,
  image: { src: string; asset: { width: number; height: number } | undefined } | null = null,
): string {
  const sw = layer.stroke && layer.strokeWidth > 0 ? layer.strokeWidth : 0;
  const gid = `g${index}`;
  const pid = `p${index}`;
  const fillAttr = layer.gradient ? ` fill="url(#${gid})"` : svgPaint('fill', layer.fill);
  const strokeAttr = sw ? `${svgPaint('stroke', layer.stroke)} stroke-width="${num(sw)}"` : '';
  const half = sw / 2;
  /** A forma com os atributos de pintura dados (usada para o preenchimento e, de novo, para o pattern). */
  const geometry = (paint: string): string => {
    if (layer.shape === 'ellipse') {
      return `<ellipse cx="${num(layer.width / 2)}" cy="${num(layer.height / 2)}" rx="${num(Math.max(0, layer.width / 2 - half))}" ry="${num(Math.max(0, layer.height / 2 - half))}"${paint}/>`;
    }
    if (layer.shape === 'path' || layer.shape === 'triangle') {
      const d = layer.shape === 'triangle' || layer.contours?.length ? contoursToD(shapeToContours(layer), layer.width, layer.height) : (layer.path ?? '');
      return `<path d="${escapeHtml(d)}"${paint}/>`;
    }
    const r = Math.min(layer.radius, (layer.width - sw) / 2, (layer.height - sw) / 2);
    return `<rect x="${num(half)}" y="${num(half)}" width="${num(Math.max(0, layer.width - sw))}" height="${num(Math.max(0, layer.height - sw))}"${r > 0 ? ` rx="${num(r)}"` : ''}${paint}/>`;
  };
  const patDef = layer.pattern ? patternDef(pid, layer.pattern) : null;
  const cid = `c${index}`;
  const clipDef = layer.image && image ? `<clipPath id="${cid}">${geometry('')}</clipPath>` : '';
  const defs = [layer.gradient ? gradientDef(gid, layer.gradient) : '', patDef ?? '', clipDef].join('');
  let body = geometry(`${fillAttr}${strokeAttr}`);
  if (layer.image && image) {
    body += shapeImageMarkup(layer, image.src, image.asset, cid);
    // O contorno fica por cima da imagem.
    if (sw) body += geometry(` fill="none"${strokeAttr}`);
  }
  if (layer.pattern && patDef) {
    const { alpha } = parseColor(layer.pattern.color);
    const opacity = Math.round(layer.pattern.opacity * alpha * 1000) / 1000;
    body += geometry(` fill="url(#${pid})"${opacity < 1 ? ` opacity="${num(opacity)}"` : ''}`);
  }
  return `${svgOpen(layer.width, layer.height)}${defs ? `<defs>${defs}</defs>` : ''}${body}</svg>`;
}

/** Ícone da camada Ícone: cabe na caixa sem deformar (centralizado), na cor escolhida. */
function iconMarkup(layer: Extract<Layer, { type: 'icon' }>): string | null {
  const { icon } = layer;
  if (!isSafeIconBody(icon.body)) return null;
  const [vw, vh] = icon.viewBox;
  const { hex, alpha } = parseColor(layer.color);
  const op = alpha < 1 ? ` ${icon.style === 'stroke' ? 'stroke' : 'fill'}-opacity="${num(alpha)}"` : '';
  const paint =
    icon.style === 'stroke'
      ? `fill="none" stroke="${hex}"${op} stroke-width="${num(layer.strokeWidth ?? 2)}" stroke-linecap="round" stroke-linejoin="round"`
      : `fill="${hex}"${op}`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${num(layer.width)}" height="${num(layer.height)}" viewBox="0 0 ${num(vw)} ${num(vh)}" ` +
    `preserveAspectRatio="xMidYMid meet" style="overflow:visible"><g ${paint}>${icon.body}</g></svg>`
  );
}

function textMarkup(layer: Extract<Layer, { type: 'text' }>, font: OutlineFont): string {
  const style = {
    fontSize: layer.fontSize,
    lineHeight: layer.lineHeight,
    letterSpacing: layer.letterSpacing,
    align: layer.align,
  };
  const layout = layoutText(font, layer.text, layer.width, style);
  const d = textPathData(font, layout, style);
  return `${svgOpen(layer.width, layer.height)}<path d="${d}"${svgPaint('fill', layer.color)}/></svg>`;
}

function buttonMarkup(layer: Extract<Layer, { type: 'button' }>, font: OutlineFont | undefined): string {
  const r = Math.min(layer.radius, layer.width / 2, layer.height / 2);
  let label = '';
  if (font && layer.label.trim()) {
    const style = { fontSize: layer.fontSize, lineHeight: 1, letterSpacing: 0, align: 'center' as const };
    const layout = layoutText(font, layer.label, layer.width, style);
    // Centraliza o bloco de texto na vertical.
    const offset = (layer.height - layout.height) / 2;
    const shifted = { ...layout, lines: layout.lines.map((l) => ({ ...l, baseline: l.baseline + offset })) };
    label = `<path d="${textPathData(font, shifted, style)}"${svgPaint('fill', layer.textColor)}/>`;
  }
  return `${svgOpen(layer.width, layer.height)}<rect width="${num(layer.width)}" height="${num(layer.height)}"${r > 0 ? ` rx="${num(r)}"` : ''}${svgPaint('fill', layer.fill)}/>${label}</svg>`;
}

/** Geometria do fundo do logotipo: a caixa da forma dentro da camada e a área onde a imagem fica. */
export function backdropGeometry(layer: Extract<Layer, { type: 'image' }>): { shape: { x: number; y: number; w: number; h: number }; image: { x: number; y: number; w: number; h: number }; round: boolean } | null {
  const b = layer.backdrop;
  if (!b) return null;
  const equal = b.shape === 'square' || b.shape === 'circle';
  const side = Math.min(layer.width, layer.height);
  const w = equal ? side : layer.width;
  const h = equal ? side : layer.height;
  const x = (layer.width - w) / 2;
  const y = (layer.height - h) / 2;
  const pad = Math.min(b.padding, Math.max(0, Math.min(w, h) / 2 - 1));
  return { shape: { x, y, w, h }, image: { x: x + pad, y: y + pad, w: Math.max(1, w - pad * 2), h: Math.max(1, h - pad * 2) }, round: b.shape === 'ellipse' || b.shape === 'circle' };
}

function imageMarkup(layer: Extract<Layer, { type: 'image' }>, src: string): string {
  const geo = backdropGeometry(layer);
  if (geo && layer.backdrop) {
    const { shape: sh, image: im } = geo;
    const form = geo.round
      ? `<ellipse cx="${num(sh.x + sh.w / 2)}" cy="${num(sh.y + sh.h / 2)}" rx="${num(sh.w / 2)}" ry="${num(sh.h / 2)}"${svgPaint('fill', layer.backdrop.color)}/>`
      : `<rect x="${num(sh.x)}" y="${num(sh.y)}" width="${num(sh.w)}" height="${num(sh.h)}"${svgPaint('fill', layer.backdrop.color)}/>`;
    return (
      `<div style="position:relative;width:100%;height:100%">${svgOpen(layer.width, layer.height)}${form}</svg>` +
      `<img src="${escapeHtml(src)}" alt="" style="position:absolute;left:${num(im.x)}px;top:${num(im.y)}px;width:${num(im.w)}px;height:${num(im.h)}px;object-fit:contain"></div>`
    );
  }
  const position = `${num(layer.focus.x * 100)}% ${num(layer.focus.y * 100)}%`;
  const zoom = layer.fit === 'cover' ? (layer.zoom ?? 1) : 1;
  // `contain` com deslocamento: a imagem inteira é empurrada em px a partir do centro e o que passa da caixa é cortado.
  const shift = layer.fit === 'contain' && layer.shift && (layer.shift.x || layer.shift.y) ? layer.shift : null;
  const move = shift ? `;transform:translate(${num(shift.x)}px,${num(shift.y)}px)` : '';
  const img = `<img src="${escapeHtml(src)}" alt="" style="width:100%;height:100%;object-fit:${layer.fit};object-position:${position}${zoom > 1 ? `;transform:scale(${num(zoom)});transform-origin:${position}` : move}">`;
  // Com aproximação, a imagem cresce em torno do foco e o que passa da caixa é cortado.
  return zoom > 1 || shift ? `<div style="width:100%;height:100%;overflow:hidden">${img}</div>` : img;
}

/**
 * Gera o HTML5 do banner: CSS e JS dentro do arquivo, texto como contorno SVG,
 * animações em CSS pré-calculadas e clique no banner inteiro (clickTag).
 * É o mesmo código para o editor (pré-visualização) e para a exportação.
 */
export function buildBannerHtml(options: BuildHtmlOptions): BuiltHtml {
  const { doc, title, assetSrc, fonts } = options;
  const { width, height } = doc.canvas;
  const plan = loopPlan(doc);
  const passMs = plan.passMs;
  const warnings: string[] = [];
  const skipped: string[] = [];
  const css: string[] = [];
  const parts: string[] = [];

  doc.layers.forEach((layer, i) => {
    if (!layer.visible) {
      skipped.push(layer.name);
      return;
    }

    let content: string | null = null;
    switch (layer.type) {
      case 'shape':
        let image: { src: string; asset: { width: number; height: number } | undefined } | null = null;
        if (layer.image) {
          const src = assetSrc(layer.image.assetId);
          if (src) image = { src, asset: doc.assets[layer.image.assetId] };
          else warnings.push(`A forma "${layer.name}" usa uma imagem que não está disponível.`);
        }
        content = shapeMarkup(layer, i, image);
        break;
      case 'icon':
        content = iconMarkup(layer);
        break;
      case 'text': {
        const font = fonts[layer.fontId];
        if (!font) warnings.push(`A camada "${layer.name}" usa uma fonte que não está disponível.`);
        else if (layer.text.trim()) content = textMarkup(layer, font);
        break;
      }
      case 'button': {
        const font = fonts[layer.fontId];
        if (!font) warnings.push(`O botão "${layer.name}" usa uma fonte que não está disponível; o texto ficou de fora.`);
        content = buttonMarkup(layer, font);
        break;
      }
      case 'image': {
        const src = assetSrc(layer.assetId);
        if (!src) warnings.push(`A camada "${layer.name}" usa uma imagem que não está disponível.`);
        else content = imageMarkup(layer, src);
        break;
      }
    }
    if (content === null) {
      skipped.push(layer.name);
      return;
    }

    const box = [
      `left:${num(layer.x)}px`,
      `top:${num(layer.y)}px`,
      `width:${num(layer.width)}px`,
      `height:${num(layer.height)}px`,
      layer.opacity < 1 ? `opacity:${num(layer.opacity)}` : '',
      layer.rotation ? `transform:rotate(${num(layer.rotation)}deg)` : '',
    ]
      .filter(Boolean)
      .join(';');

    if (passMs <= 0 || isStaticLayer(layer, passMs)) {
      parts.push(`<div class="l" style="${box}">${content}</div>`);
      return;
    }

    const name = `k${i}`;
    const canvas = { width, height };
    const stopsA = buildPassStops(layer, canvas, passMs, false);
    const stopsB = buildPassStops(layer, canvas, passMs, true);
    let animation: string;
    if (plan.passes === null) {
      css.push(keyframesCss(name, stopsA, passMs));
      animation = `${name} ${passMs}ms linear infinite`;
    } else if (plan.passes === 1) {
      css.push(keyframesCss(name, stopsB, passMs));
      animation = `${name} ${passMs}ms linear 1 forwards`;
    } else if (stopsEqual(stopsA, stopsB)) {
      css.push(keyframesCss(name, stopsA, passMs));
      animation = `${name} ${passMs}ms linear ${plan.passes} forwards`;
    } else {
      // Passadas normais, depois uma última que termina no quadro final.
      css.push(keyframesCss(name, stopsA, passMs), keyframesCss(`${name}f`, stopsB, passMs));
      animation =
        `${name} ${passMs}ms linear ${plan.passes - 1},` +
        `${name}f ${passMs}ms linear ${(plan.passes - 1) * passMs}ms 1 forwards`;
    }
    css.push(`.go #a${i}{animation:${animation}}`);
    parts.push(`<div class="l" style="${box}"><div class="a" id="a${i}">${content}</div></div>`);
  });

  const href =
    options.mode === 'preview' ? `href="#" onclick="return false"` : `href="javascript:window.open(window.clickTag,'_blank');void(0);"`;

  // Créditos das bibliotecas de ícones usadas (exigência da licença do Font Awesome Free).
  const libs = new Set(
    doc.layers.flatMap((l) => (!l.visible ? [] : l.type === 'shape' && l.pattern ? [l.pattern.icon.lib] : l.type === 'icon' ? [l.icon.lib] : [])),
  );
  const credits = [
    libs.has('fontawesome') ? 'Font Awesome Free (https://fontawesome.com/license/free, CC BY 4.0)' : '',
    libs.has('lucide') ? 'Lucide (https://lucide.dev/license, ISC)' : '',
  ].filter(Boolean);

  // Borda interna: fica por último dentro de #ad (acima da animação) e não intercepta o clique.
  const border = resolveBorder(doc.canvas);
  const borderHtml = border ? `<div class="bd" style="border:${border.width}px solid ${border.color}"></div>` : '';

  const html =
    `<!DOCTYPE html>${credits.length ? `<!-- Icones: ${credits.join('; ')} -->` : ''}<html lang="pt-BR"><head><meta charset="utf-8">` +
    `<meta name="ad.size" content="width=${width},height=${height}">` +
    `<title>${escapeHtml(title)}</title>` +
    `<style>html,body{margin:0;padding:0;overflow:hidden}a{display:block;text-decoration:none;cursor:pointer}` +
    `#ad{position:relative;overflow:hidden;width:${width}px;height:${height}px;background:${doc.canvas.background.slice(0, 7)}}` +
    `.l{position:absolute}.l svg,.l img{display:block}.a{width:100%;height:100%;opacity:0}` +
    (border ? `.bd{position:absolute;left:0;top:0;right:0;bottom:0;box-sizing:border-box;pointer-events:none}` : '') +
    `${css.join('')}</style>` +
    `<script>var clickTag="";</script></head><body>` +
    `<a ${href}><div id="ad">${parts.join('')}${borderHtml}</div></a>` +
    `<script>window.addEventListener("load",function(){document.getElementById("ad").className="go"});</script>` +
    `</body></html>`;

  return { html, warnings, passMs, skipped };
}
