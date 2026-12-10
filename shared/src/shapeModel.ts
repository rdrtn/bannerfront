import type { Layer, ShapeModelData } from './project';
import { cloneContours, shapeToContours } from './vector';

type ShapeLayer = Extract<Layer, { type: 'shape' }>;

/**
 * Modelos de forma: o desenho de uma camada Vetor guardado com nome para ser reaproveitado.
 * Só a geometria (contornos e proporção); cores, contorno, degradê e animação ficam de fora.
 * Funções puras.
 */

/** Dados do modelo a partir de uma forma. `null` se a forma é um path antigo sem nós (não dá para reaproveitar). */
export function shapeModelFromLayer(layer: Pick<ShapeLayer, 'shape' | 'radius' | 'width' | 'height'> & { contours?: ShapeLayer['contours'] }): ShapeModelData | null {
  if (layer.shape === 'path' && !layer.contours?.length) return null;
  const contours = shapeToContours(layer);
  if (contours.length === 0 || layer.height <= 0) return null;
  return { contours: cloneContours(contours), ratio: Math.round((layer.width / layer.height) * 10_000) / 10_000 };
}

/**
 * Alteração que troca o desenho de uma forma pelo modelo. O desenho cabe na caixa atual sem
 * deformar (mantém a proporção original do modelo) e fica centralizado onde a forma estava.
 */
export function shapeModelPatch(layer: Pick<ShapeLayer, 'x' | 'y' | 'width' | 'height'>, model: ShapeModelData) {
  const boxRatio = layer.width / layer.height;
  let width = layer.width;
  let height = layer.height;
  if (model.ratio >= boxRatio) height = layer.width / model.ratio;
  else width = layer.height * model.ratio;
  width = Math.max(1, Math.round(width));
  height = Math.max(1, Math.round(height));
  return {
    shape: 'path' as const,
    path: null,
    contours: cloneContours(model.contours),
    x: Math.round(layer.x + (layer.width - width) / 2),
    y: Math.round(layer.y + (layer.height - height) / 2),
    width,
    height,
  };
}
