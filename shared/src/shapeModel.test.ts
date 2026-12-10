import { describe, expect, it } from 'vitest';
import { shapeModelDataSchema } from './project';
import { shapeModelFromLayer, shapeModelPatch } from './shapeModel';

describe('modelos de forma', () => {
  it('guarda contornos e proporção de formas prontas', () => {
    const m = shapeModelFromLayer({ shape: 'triangle', radius: 0, width: 200, height: 100 });
    expect(m).not.toBeNull();
    expect(m!.ratio).toBe(2);
    expect(m!.contours).toHaveLength(1);
    expect(shapeModelDataSchema.safeParse(m).success).toBe(true);
  });

  it('inclui os cantos arredondados do retângulo', () => {
    const plain = shapeModelFromLayer({ shape: 'rect', radius: 0, width: 100, height: 100 })!;
    const round = shapeModelFromLayer({ shape: 'rect', radius: 20, width: 100, height: 100 })!;
    expect(round.contours[0]!.nodes.length).toBeGreaterThan(plain.contours[0]!.nodes.length);
  });

  it('não aceita path antigo sem nós', () => {
    expect(shapeModelFromLayer({ shape: 'path', radius: 0, width: 10, height: 10 })).toBeNull();
  });

  it('aplica sem deformar: cabe na caixa e fica centralizado', () => {
    const model = shapeModelFromLayer({ shape: 'triangle', radius: 0, width: 200, height: 100 })!;
    // modelo 2:1 numa caixa quadrada 100x100 em (10,20): fica 100x50, centralizado na vertical
    const patch = shapeModelPatch({ x: 10, y: 20, width: 100, height: 100 }, model);
    expect(patch).toMatchObject({ shape: 'path', path: null, x: 10, y: 45, width: 100, height: 50 });
    // caixa larga 400x100: limita pela altura
    const wide = shapeModelPatch({ x: 0, y: 0, width: 400, height: 100 }, model);
    expect(wide).toMatchObject({ x: 100, y: 0, width: 200, height: 100 });
  });

  it('a cópia aplicada não compartilha nós com o modelo', () => {
    const model = shapeModelFromLayer({ shape: 'triangle', radius: 0, width: 10, height: 10 })!;
    const patch = shapeModelPatch({ x: 0, y: 0, width: 10, height: 10 }, model);
    patch.contours[0]!.nodes[0]!.x = 99;
    expect(model.contours[0]!.nodes[0]!.x).not.toBe(99);
  });
});
