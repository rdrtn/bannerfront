import { describe, expect, it } from 'vitest';
import { applyCampaignFields, createEmptyProject, projectDocumentSchema, type Layer, type ProjectDocument } from './index';

const base = (id: string, slot: Layer['templateSlot']) => ({
  id,
  name: id,
  visible: true,
  locked: false,
  x: 0,
  y: 0,
  width: 100,
  height: 40,
  rotation: 0,
  opacity: 1,
  slideId: 'slide-1',
  timing: { startMs: 0, endMs: 3000 },
  enter: null,
  exit: null,
  keyframes: [],
  templateSlot: slot,
});

const text = (id: string, slot: Layer['templateSlot'], size = 30): Layer => ({
  ...base(id, slot),
  type: 'text',
  text: 'Original',
  fontId: 'f',
  fontSize: size,
  fontWeight: 700,
  color: '#000000',
  lineHeight: 1.2,
  letterSpacing: 0,
  align: 'left',
  animateBy: 'none',
});
const button = (id: string, slot: Layer['templateSlot']): Layer => ({
  ...base(id, slot),
  type: 'button',
  label: 'Saiba mais',
  fontId: 'f',
  fontSize: 14,
  fontWeight: 700,
  textColor: '#ffffff',
  fill: '#ff6600',
  radius: 8,
});
const image = (id: string, slot: Layer['templateSlot'], assetId: string): Layer => ({
  ...base(id, slot),
  type: 'image',
  assetId,
  fit: 'fill',
  focus: { x: 0, y: 1 },
});
const asset = (name: string) => ({ kind: 'image' as const, fileName: name, mimeType: 'image/png' as const, width: 10, height: 10, bytes: 100 });

function template(): ProjectDocument {
  const d = createEmptyProject({ kind: 'basic', formatId: 'billboard' });
  d.layers = [
    image('bg', null, 'abg'),
    image('hero', 'hero-image', 'ahero'),
    image('logo1', 'logo', 'alogo'),
    text('title', 'headline'),
    text('fixed', null),
    button('cta', 'cta-text'),
  ];
  d.assets = { abg: asset('bg.png'), ahero: asset('hero.png'), alogo: asset('logo.png') };
  return d;
}

describe('applyCampaignFields', () => {
  it('preenche só os campos marcados e mantém o resto', () => {
    const t = template();
    const r = applyCampaignFields(t, {
      headline: 'Nova chamada',
      ctaText: 'Confira',
      logo: { assetId: 'n1', asset: asset('novo-logo.png') },
      hero: { assetId: 'n2', asset: asset('nova-foto.jpg') },
    });
    const by = (id: string) => r.doc.layers.find((l) => l.id === id)!;
    expect((by('title') as { text: string }).text).toBe('Nova chamada');
    expect((by('fixed') as { text: string }).text).toBe('Original');
    expect((by('cta') as { label: string }).label).toBe('Confira');
    expect(by('logo1')).toMatchObject({ assetId: 'n1', fit: 'contain' });
    expect(by('hero')).toMatchObject({ assetId: 'n2', fit: 'cover', focus: { x: 0, y: 1 } });
    expect(by('bg')).toMatchObject({ assetId: 'abg', fit: 'fill' });
    expect(r.applied).toEqual({ headline: 1, 'cta-text': 1, logo: 1, 'hero-image': 1 });
    expect(r.missing).toEqual([]);
    expect(() => projectDocumentSchema.parse(r.doc)).not.toThrow();
    // o original não é alterado
    expect((t.layers[3] as { text: string }).text).toBe('Original');
  });

  it('troca os registros de imagens e tira os que ninguém mais usa', () => {
    const r = applyCampaignFields(template(), { logo: { assetId: 'n1', asset: asset('novo.png') } });
    expect(Object.keys(r.doc.assets).sort()).toEqual(['abg', 'ahero', 'n1']);
  });

  it('campo ausente ou nulo não altera nada', () => {
    const t = template();
    const r = applyCampaignFields(t, { headline: null, ctaText: undefined });
    expect(r.doc.layers).toEqual(t.layers);
    expect(r.applied).toEqual({ headline: 0, 'cta-text': 0, logo: 0, 'hero-image': 0 });
    expect(r.missing).toEqual([]);
  });

  it('desloca o botão com ctaMove sem tirá-lo do banner', () => {
    const t = template();
    const cta = t.layers.find((l) => l.id === 'cta')!;
    Object.assign(cta, { x: 50, y: 50, width: 40, height: 20 });
    const moved = applyCampaignFields(t, { ctaMove: { dx: 10, dy: -4 } });
    const c = moved.doc.layers.find((l) => l.id === 'cta')!;
    expect(c).toMatchObject({ x: cta.x + 10, y: cta.y - 4 });
    expect(moved.applied['cta-text']).toBe(1);
    expect(moved.missing).toEqual([]);
    // além da borda: fica preso dentro do banner
    const far = applyCampaignFields(t, { ctaMove: { dx: 5000, dy: 5000 } }).doc.layers.find((l) => l.id === 'cta')!;
    expect(far.x + far.width).toBe(t.canvas.width);
    expect(far.y + far.height).toBe(t.canvas.height);
    // sem ajuste (0, 0) e sem texto: nada muda
    expect(applyCampaignFields(t, { ctaMove: { dx: 0, dy: 0 } }).applied['cta-text']).toBe(0);
  });

  it('avisa quando o template não tem o campo', () => {
    const t = template();
    t.layers = t.layers.filter((l) => l.id !== 'hero' && l.id !== 'cta');
    const r = applyCampaignFields(t, { ctaText: 'Confira', hero: { assetId: 'n2', asset: asset('f.jpg') } });
    expect(r.missing.sort()).toEqual(['cta-text', 'hero-image']);
  });

  it('preenche o campo em todas as telas em que ele aparece', () => {
    const t = template();
    t.layers.push({ ...text('title2', 'headline'), slideId: 's2' });
    const r = applyCampaignFields(t, { headline: 'Oi' });
    expect(r.applied.headline).toBe(2);
  });

  it('usa fitText para ajustar o tamanho da chamada', () => {
    const r = applyCampaignFields(template(), { headline: 'Texto muito longo' }, { fitText: (layer, t) => layer.fontSize - t.length });
    expect((r.doc.layers.find((l) => l.id === 'title') as { fontSize: number }).fontSize).toBe(30 - 'Texto muito longo'.length);
  });

  it('ignora camada marcada com o tipo errado', () => {
    const t = template();
    t.layers = [text('wrong', 'cta-text')];
    const r = applyCampaignFields(t, { ctaText: 'Oi' });
    expect(r.applied['cta-text']).toBe(0);
    expect(r.missing).toEqual(['cta-text']);
  });
});
