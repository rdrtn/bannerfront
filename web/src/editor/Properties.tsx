import { BACKDROP_LABEL, BACKDROP_SHAPES, EASINGS, ENTER_PRESETS, EXIT_PRESETS, TEMPLATE_SLOTS, hasAnimation, layoutText, resolveAnchor, type Layer, type OutlineFont, type ProjectDocument, type ShapeModelData } from '@bannerfront/shared';
import { useRef, useState } from 'react';
import { GradientEditor } from './GradientEditor';
import { ToolIcon } from './ToolIcon';
import { IconPicker } from './IconPicker';
import { iconSvg } from './icons';
import { ColorField, DraftInput, NumField, Section, SelectField, SliderField } from './fields';
import { fmtSeconds } from './ops';
import { ShapeModels, type ShapeModelItem } from './ShapeModels';

export interface FontOption {
  id: string;
  family: string;
  style: string;
  weight: number;
  italic: boolean;
}

const PRESET_LABEL: Record<string, string> = {
  move: 'Só posição/tamanho (sem efeito)',
  'fade-in': 'Aparecer (fade)',
  'slide-in-left': 'Deslizar da esquerda',
  'slide-in-right': 'Deslizar da direita',
  'slide-in-top': 'Deslizar de cima',
  'slide-in-bottom': 'Deslizar de baixo',
  'zoom-in': 'Zoom (entrando)',
  'fade-in-down': 'Fade vindo de cima',
  'fade-in-up': 'Fade vindo de baixo',
  'fade-in-left': 'Fade vindo da esquerda',
  'fade-in-right': 'Fade vindo da direita',
  'back-in-down': 'Recuo (back) de cima',
  'back-in-up': 'Recuo (back) de baixo',
  'back-in-left': 'Recuo (back) da esquerda',
  'back-in-right': 'Recuo (back) da direita',
  'bounce-in': 'Quicar (entrando)',
  'bounce-in-down': 'Quicar vindo de cima',
  'bounce-in-up': 'Quicar vindo de baixo',
  'bounce-in-left': 'Quicar vindo da esquerda',
  'bounce-in-right': 'Quicar vindo da direita',
  'flip-in-x': 'Virar no eixo horizontal',
  'flip-in-y': 'Virar no eixo vertical',
  'light-speed-in-left': 'Velocidade da luz (da esquerda)',
  'light-speed-in-right': 'Velocidade da luz (da direita)',
  'rotate-in': 'Girar (entrando)',
  'roll-in': 'Rolar (entrando)',
  'jack-in-the-box': 'Caixa de surpresa',
  'zoom-in-down': 'Zoom vindo de cima',
  'zoom-in-up': 'Zoom vindo de baixo',
  'zoom-in-left': 'Zoom vindo da esquerda',
  'zoom-in-right': 'Zoom vindo da direita',
  'fade-out': 'Sumir (fade)',
  'slide-out-left': 'Sair para a esquerda',
  'slide-out-right': 'Sair para a direita',
  'slide-out-top': 'Sair para cima',
  'slide-out-bottom': 'Sair para baixo',
  'zoom-out': 'Zoom (saindo)',
  'fade-out-down': 'Fade para baixo',
  'fade-out-up': 'Fade para cima',
  'fade-out-left': 'Fade para a esquerda',
  'fade-out-right': 'Fade para a direita',
  'back-out-down': 'Recuo (back) para baixo',
  'back-out-up': 'Recuo (back) para cima',
  'back-out-left': 'Recuo (back) para a esquerda',
  'back-out-right': 'Recuo (back) para a direita',
  'bounce-out': 'Quicar (saindo)',
  'bounce-out-down': 'Quicar para baixo',
  'bounce-out-up': 'Quicar para cima',
  'bounce-out-left': 'Quicar para a esquerda',
  'bounce-out-right': 'Quicar para a direita',
  'flip-out-x': 'Virar no eixo horizontal (saindo)',
  'flip-out-y': 'Virar no eixo vertical (saindo)',
  'light-speed-out-left': 'Velocidade da luz (para a esquerda)',
  'light-speed-out-right': 'Velocidade da luz (para a direita)',
  'rotate-out': 'Girar (saindo)',
  'roll-out': 'Rolar (saindo)',
  'zoom-out-down': 'Zoom para baixo',
  'zoom-out-up': 'Zoom para cima',
  'zoom-out-left': 'Zoom para a esquerda',
  'zoom-out-right': 'Zoom para a direita',
};

const EASING_LABEL: Record<string, string> = {
  linear: 'Linear',
  ease: 'Suave',
  'ease-in': 'Acelera',
  'ease-out': 'Desacelera',
  'ease-in-out': 'Acelera e desacelera',
};

const SLOT_LABEL: Record<string, string> = {
  logo: 'Logotipo',
  headline: 'Texto de Chamada',
  'cta-text': 'Texto do botão (CTA)',
  'hero-image': 'Imagem de Chamada',
};

const easingOptions = EASINGS.map((e) => ({ value: e, label: EASING_LABEL[e] ?? e }));

interface Props {
  layer: Layer;
  doc: ProjectDocument;
  fonts: FontOption[];
  outlineFont?: OutlineFont;
  readOnly: boolean;
  canTemplate: boolean;
  onChange(patch: Record<string, unknown>, coalesce?: string): void;
  onUploadImage(file: File): void;
  /** Sobe a imagem que fica dentro da forma (vetor). */
  onUploadShapeImage(file: File): void;
  onEditNodes(): void;
  /** Modelos de forma da equipe (`null` enquanto carrega). */
  shapeModels: ShapeModelItem[] | null;
  canDeleteModel(model: ShapeModelItem): boolean;
  onSaveModel(name: string, data: ShapeModelData): Promise<boolean>;
  onDeleteModel(model: ShapeModelItem): void;
}

const LOCK_KEY = 'bf.ratioLock';
const readLock = (): boolean => {
  try {
    return localStorage.getItem(LOCK_KEY) === '1';
  } catch {
    return false;
  }
};
const saveLock = (on: boolean) => {
  try {
    localStorage.setItem(LOCK_KEY, on ? '1' : '0');
  } catch {
    /* sem armazenamento: vale só nesta sessão */
  }
};

export function Properties({ layer, doc, fonts, outlineFont, readOnly, canTemplate, onChange, onUploadImage, onUploadShapeImage, onEditNodes, shapeModels, canDeleteModel, onSaveModel, onDeleteModel }: Props) {
  const key = (field: string) => `${layer.id}:${field}`;
  const set = (field: string, value: unknown) => onChange({ [field]: value }, key(field));
  /** Cadeado de proporção (como o corrente do Photoshop): vale para qualquer camada e fica lembrado no navegador. */
  const [lockRatio, setLockRatio] = useState(readLock);
  const setSize = (field: 'width' | 'height', raw: number) => {
    const v = Math.max(1, Math.round(raw));
    if (!lockRatio || layer.width <= 0 || layer.height <= 0) return set(field, v);
    // A proporção é a que a camada tem agora; a outra medida acompanha, arredondada.
    const ratio = layer.width / layer.height;
    if (field === 'width') onChange({ width: v, height: Math.max(1, Math.round(v / ratio)) }, key('size'));
    else onChange({ height: v, width: Math.max(1, Math.round(v * ratio)) }, key('size'));
  };
  const fileInput = useRef<HTMLInputElement>(null);
  const shapeImageInput = useRef<HTMLInputElement>(null);
  const [pickingIcon, setPickingIcon] = useState(false);
  const slide = doc.slides.find((s) => s.id === layer.slideId);

  const fontOptions = fonts.map((f) => ({ value: f.id, label: `${f.family} — ${f.style}` }));
  const hasFont = fonts.some((f) => 'fontId' in layer && f.id === layer.fontId);
  const withBlankFont = hasFont ? fontOptions : [{ value: '', label: 'Escolha uma fonte…' }, ...fontOptions];

  const pickFont = (fontId: string) => {
    const font = fonts.find((f) => f.id === fontId);
    onChange({ fontId, ...(font ? { fontWeight: font.weight } : {}) }, key('font'));
  };

  const setEnter = (patch: Record<string, unknown>) =>
    onChange({ enter: { ...(layer.enter ?? { preset: 'fade-in', durationMs: 500, delayMs: 0, easing: 'ease-out' }), ...patch } }, key('enter'));
  const setFrom = (patch: Record<string, number>) => setEnter({ from: { ...(layer.enter?.from ?? {}), ...patch } });
  const setPattern = (patch: Record<string, unknown>) =>
    layer.type === 'shape' && layer.pattern && onChange({ pattern: { ...layer.pattern, ...patch } }, key('pattern'));
  const setShapeImage = (patch: Record<string, unknown>, coalesce = 'shapeImage') =>
    layer.type === 'shape' && layer.image && onChange({ image: { ...layer.image, ...patch } }, key(coalesce));
  const setExit = (patch: Record<string, unknown>) =>
    onChange({ exit: { ...(layer.exit ?? { preset: 'fade-out', durationMs: 500, delayMs: 0, easing: 'ease-in' }), ...patch } }, key('exit'));

  return (
    <fieldset className="props" disabled={readOnly}>
      <label className="f wide">
        <span>Nome da camada</span>
        <DraftInput value={layer.name} maxLength={120} onCommit={(v) => set('name', v)} />
      </label>

      <Section title="Posição e tamanho">
        <NumField label="X" value={layer.x} onChange={(v) => set('x', Math.round(v))} unit="px" />
        <NumField label="Y" value={layer.y} onChange={(v) => set('y', Math.round(v))} unit="px" />
        <div className="wide wh-pair">
          <NumField label="Largura" value={layer.width} min={1} disabled={layer.type === 'button' && !!layer.autoWidth} onChange={(v) => v > 0 && setSize('width', v)} unit="px" />
          <button
            type="button"
            className={`ratio-lock${lockRatio ? ' on' : ''}`}
            aria-pressed={lockRatio}
            disabled={layer.type === 'button' && !!layer.autoWidth}
            title={lockRatio ? 'Proporção travada: largura e altura mudam juntas (clique para destravar)' : 'Travar a proporção entre largura e altura'}
            onClick={() => { const next = !lockRatio; setLockRatio(next); saveLock(next); }}
          >
            <ToolIcon name={lockRatio ? 'link' : 'unlink'} />
          </button>
          <NumField label="Altura" value={layer.height} min={1} onChange={(v) => v > 0 && setSize('height', v)} unit="px" />
        </div>
        <NumField label="Rotação" value={layer.rotation} onChange={(v) => set('rotation', v)} unit="°" />
        <NumField
          label="Opacidade"
          value={Math.round(layer.opacity * 100)}
          min={0}
          max={100}
          onChange={(v) => set('opacity', Math.max(0, Math.min(100, v)) / 100)}
          unit="%"
        />
      </Section>

      {layer.type === 'text' && (
        <Section title="Texto">
          <label className="f wide">
            <span>Conteúdo</span>
            <textarea value={layer.text} rows={3} maxLength={2000} onChange={(e) => set('text', e.target.value)} />
          </label>
          <SelectField half label="Fonte" value={layer.fontId} options={withBlankFont} onChange={pickFont} />
          <NumField label="Tamanho" value={layer.fontSize} min={1} onChange={(v) => v > 0 && set('fontSize', v)} unit="px" />
          <ColorField label="Cor" value={layer.color} onChange={(v) => set('color', v)} />
          <div className="wide">
            <button
              type="button"
              disabled={!outlineFont}
              title="Muda a altura da caixa para caber todas as linhas do texto"
              onClick={() => {
                if (!outlineFont) return;
                const l = layoutText(outlineFont, layer.text, layer.width, { fontSize: layer.fontSize, lineHeight: layer.lineHeight, letterSpacing: layer.letterSpacing, align: layer.align });
                set('height', Math.max(1, Math.ceil(l.height)));
              }}
            >
              Ajustar altura ao texto
            </button>
          </div>
          <NumField label="Entrelinha" value={layer.lineHeight} min={0.5} step={0.05} onChange={(v) => v > 0 && set('lineHeight', v)} />
          <NumField label="Espaço entre letras" value={layer.letterSpacing} step={0.5} onChange={(v) => set('letterSpacing', v)} unit="px" />
          <SelectField
            label="Alinhamento"
            value={layer.align}
            options={[
              { value: 'left', label: 'Esquerda' },
              { value: 'center', label: 'Centro' },
              { value: 'right', label: 'Direita' },
            ]}
            onChange={(v) => set('align', v)}
          />
        </Section>
      )}

      {layer.type === 'button' && (
        <Section title="Botão">
          <label className="f wide">
            <span>Texto</span>
            <input value={layer.label} maxLength={200} onChange={(e) => set('label', e.target.value)} />
          </label>
          <SelectField half label="Fonte" value={layer.fontId} options={withBlankFont} onChange={pickFont} />
          <NumField label="Tamanho" value={layer.fontSize} min={1} onChange={(v) => v > 0 && set('fontSize', v)} unit="px" />
          <ColorField label="Cor do texto" value={layer.textColor} onChange={(v) => set('textColor', v)} />
          <ColorField label="Cor do botão" value={layer.fill} onChange={(v) => set('fill', v)} />
          <NumField label="Cantos" value={layer.radius} min={0} onChange={(v) => v >= 0 && set('radius', v)} unit="px" />
          <label className="check small wide">
            <input type="checkbox" checked={!!layer.autoWidth} onChange={(e) => set('autoWidth', e.target.checked)} />
            Largura acompanha o texto
          </label>
          {layer.autoWidth && (
            <SelectField
              label="Fixar pela"
              value={resolveAnchor(layer, doc.layers)}
              options={[
                { value: 'center', label: 'Centro (cresce para os dois lados)' },
                { value: 'left', label: 'Esquerda (cresce para a direita)' },
                { value: 'right', label: 'Direita (cresce para a esquerda)' },
              ]}
              onChange={(v) => set('anchor', v)}
            />
          )}
          {layer.autoWidth && <NumField label="Espaço lateral" value={layer.paddingX ?? 16} min={0} max={200} onChange={(v) => v >= 0 && set('paddingX', v)} unit="px" />}
          <p className="muted small wide">O botão é só visual: o clique em qualquer ponto do banner abre o link da campanha.</p>
        </Section>
      )}

      {layer.type === 'shape' && (
        <Section title="Vetor">
          <SelectField
            label="Tipo"
            value={layer.shape}
            options={[
              { value: 'rect', label: 'Retângulo' },
              { value: 'ellipse', label: 'Elipse' },
              { value: 'triangle', label: 'Triângulo' },
              ...(layer.shape === 'path' ? [{ value: 'path', label: 'Vetor livre (nós)' }] : []),
            ]}
            onChange={(v) => v !== 'path' && set('shape', v)}
          />
          <div className="wide">
            <button type="button" onClick={onEditNodes} title="Mexer nos vértices e curvas (também: duplo clique na forma)">Editar nós</button>
          </div>
          <ShapeModels
            layer={layer}
            models={shapeModels}
            canDelete={canDeleteModel}
            onApply={(patch) => onChange(patch, key('model'))}
            onSave={onSaveModel}
            onDelete={onDeleteModel}
          />
          <SelectField
            label="Preenchimento"
            value={layer.gradient ? layer.gradient.type : 'solid'}
            options={[
              { value: 'solid', label: 'Cor sólida' },
              { value: 'linear', label: 'Degradê linear' },
              { value: 'radial', label: 'Degradê radial' },
            ]}
            onChange={(v) =>
              v === 'solid'
                ? onChange({ gradient: null }, key('gradient'))
                : onChange(
                    {
                      gradient: layer.gradient
                        ? { ...layer.gradient, type: v }
                        : { type: v, angle: 90, stops: [{ offset: 0, color: layer.fill ?? '#3b82f6' }, { offset: 1, color: '#8c00ff' }] },
                    },
                    key('gradient'),
                  )
            }
          />
          {layer.gradient ? (
            <GradientEditor value={layer.gradient} onChange={(g) => onChange({ gradient: g }, key('gradient'))} />
          ) : (
            <ColorField label="Cor" value={layer.fill} nullable onClear={() => set('fill', null)} onChange={(v) => set('fill', v)} />
          )}
          <ColorField label="Contorno" value={layer.stroke} nullable onClear={() => set('stroke', null)} onChange={(v) => onChange({ stroke: v, strokeWidth: layer.strokeWidth || 2 }, key('stroke'))} />
          <NumField label="Espessura" value={layer.strokeWidth} min={0} onChange={(v) => v >= 0 && set('strokeWidth', v)} unit="px" />
          {layer.shape === 'rect' && <NumField label="Cantos" value={layer.radius} min={0} onChange={(v) => v >= 0 && set('radius', v)} unit="px" />}
        </Section>
      )}

      {layer.type === 'shape' && (
        <Section title="Preenchimento de Forma">
          <label className="wide" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
            <input
              type="checkbox"
              checked={!!layer.image}
              onChange={(e) => (e.target.checked ? shapeImageInput.current?.click() : onChange({ image: null }, key('shapeImage')))}
            />
            <span>Inserir imagem dentro da forma</span>
          </label>
          <input
            ref={shapeImageInput}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) onUploadShapeImage(file);
            }}
          />
          {layer.image && (
            <>
              <div className="wide pattern-icon">
                <span className="small" title={doc.assets[layer.image.assetId]?.fileName}>
                  {doc.assets[layer.image.assetId]
                    ? `${doc.assets[layer.image.assetId]!.fileName} · ${doc.assets[layer.image.assetId]!.width}x${doc.assets[layer.image.assetId]!.height}`
                    : 'Imagem não encontrada.'}
                </span>
                <button type="button" onClick={() => shapeImageInput.current?.click()}>Trocar imagem</button>
              </div>
              <SelectField
                label="Ajuste"
                value={layer.image.fit}
                options={[
                  { value: 'fill', label: 'Preencher (cobre a forma)' },
                  { value: 'crop', label: 'Cortar (zoom e posição)' },
                  { value: 'stretch', label: 'Expandir (estica na forma)' },
                ]}
                onChange={(v) => setShapeImage({ fit: v }, 'shapeImageFit')}
              />
              <SliderField label="Opacidade" value={Math.round(layer.image.opacity * 100)} min={0} max={100} format={(v) => `${v}%`} onChange={(v) => setShapeImage({ opacity: v / 100 })} />
              {layer.image.fit === 'crop' && (
                <>
                  <SliderField label="Zoom" value={layer.image.zoom} min={1} max={5} step={0.05} format={(v) => `${v.toFixed(2)}×`} onChange={(v) => setShapeImage({ zoom: v })} />
                  <SliderField label="Posição horizontal" value={Math.round(layer.image.focus.x * 100)} min={0} max={100} format={(v) => `${v}%`} onChange={(v) => setShapeImage({ focus: { ...layer.image!.focus, x: v / 100 } })} />
                  <SliderField label="Posição vertical" value={Math.round(layer.image.focus.y * 100)} min={0} max={100} format={(v) => `${v}%`} onChange={(v) => setShapeImage({ focus: { ...layer.image!.focus, y: v / 100 } })} />
                </>
              )}
              <p className="muted small wide">A imagem aparece só dentro da forma, por cima da cor e por baixo do pattern de ícones.</p>
            </>
          )}
          <label className="wide" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
            <input
              type="checkbox"
              checked={!!layer.pattern}
              onChange={(e) => (e.target.checked ? setPickingIcon(true) : onChange({ pattern: null }, key('pattern')))}
            />
            <span>Pattern de ícones: repetir um ícone dentro da forma</span>
          </label>
          {layer.pattern && (
            <>
              <div className="wide pattern-icon">
                <span className="pattern-swatch" dangerouslySetInnerHTML={{ __html: iconSvg(layer.pattern.icon, 28, layer.pattern.color.slice(0, 7)) }} />
                <span className="small">{layer.pattern.icon.name}</span>
                <button type="button" onClick={() => setPickingIcon(true)}>Trocar ícone</button>
              </div>
              <ColorField label="Cor do ícone" value={layer.pattern.color} onChange={(v) => setPattern({ color: v })} />
              <NumField label="Zoom" value={layer.pattern.zoom} min={0.1} max={20} step={0.1} onChange={(v) => v >= 0.1 && setPattern({ zoom: Math.min(20, v) })} unit="×" />
              <NumField label="Espaçamento" value={layer.pattern.spacing} min={0} max={400} onChange={(v) => v >= 0 && setPattern({ spacing: Math.min(400, v) })} unit="px" />
              <NumField label="Ângulo" value={layer.pattern.angle} min={-360} max={360} onChange={(v) => setPattern({ angle: Math.max(-360, Math.min(360, Math.round(v))) })} unit="°" />
              <NumField label="Opacidade" value={Math.round(layer.pattern.opacity * 100)} min={0} max={100} onChange={(v) => setPattern({ opacity: Math.max(0, Math.min(100, v)) / 100 })} unit="%" />
              <p className="muted small wide">Zoom maior = ícones maiores e, portanto, menos ícones na forma.</p>
            </>
          )}
          {pickingIcon && (
            <IconPicker
              onClose={() => setPickingIcon(false)}
              onPick={(icon) => {
                setPickingIcon(false);
                onChange(
                  { pattern: layer.pattern ? { ...layer.pattern, icon } : { icon, color: '#ffffff', zoom: 1, spacing: 12, angle: 0, opacity: 1 } },
                  key('pattern'),
                );
              }}
            />
          )}
        </Section>
      )}

      {layer.type === 'icon' && (
        <Section title="Ícone">
          <div className="wide pattern-icon">
            <span className="pattern-swatch" dangerouslySetInnerHTML={{ __html: iconSvg(layer.icon, 28, layer.color.slice(0, 7)) }} />
            <span className="small">{layer.icon.name}</span>
            <button type="button" onClick={() => setPickingIcon(true)}>Trocar ícone</button>
          </div>
          <ColorField label="Cor" value={layer.color} onChange={(v) => set('color', v)} />
          {layer.icon.style === 'stroke' && (
            <NumField label="Espessura do traço" value={layer.strokeWidth ?? 2} min={0.25} max={6} step={0.25} onChange={(v) => v >= 0.25 && set('strokeWidth', Math.min(6, v))} />
          )}
          <p className="muted small wide">O ícone se ajusta à caixa sem deformar. Redimensione no palco ou em Largura e Altura (Shift nos cantos mantém a proporção).</p>
          {pickingIcon && (
            <IconPicker
              onClose={() => setPickingIcon(false)}
              onPick={(icon) => {
                setPickingIcon(false);
                onChange({ icon }, key('icon'));
              }}
            />
          )}
        </Section>
      )}

      {layer.type === 'image' && (
        <Section title="Imagem">
          <p className="muted small wide">
            {doc.assets[layer.assetId]
              ? `${doc.assets[layer.assetId]!.fileName} · ${doc.assets[layer.assetId]!.width}x${doc.assets[layer.assetId]!.height}`
              : 'Imagem não encontrada.'}
          </p>
          <div className="wide">
            <button type="button" onClick={() => fileInput.current?.click()}>Trocar imagem</button>
            <input
              ref={fileInput}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) onUploadImage(file);
              }}
            />
          </div>
          {layer.backdrop ? (
            <p className="muted small wide">Com fundo, o logotipo sempre cabe inteiro dentro da forma.</p>
          ) : (
          <SelectField
            label="Ajuste"
            value={layer.fit}
            options={[
              { value: 'cover', label: 'Preencher (recorta)' },
              { value: 'contain', label: 'Caber inteira' },
              { value: 'fill', label: 'Esticar' },
            ]}
            onChange={(v) => set('fit', v)}
          />
          )}
          {!layer.backdrop && layer.fit === 'contain' && (
            <>
              <NumField label="Deslocamento horizontal" value={layer.shift?.x ?? 0} min={-5000} max={5000} onChange={(v) => set('shift', { x: Math.round(v), y: layer.shift?.y ?? 0 })} unit="px" />
              <NumField label="Deslocamento vertical" value={layer.shift?.y ?? 0} min={-5000} max={5000} onChange={(v) => set('shift', { x: layer.shift?.x ?? 0, y: Math.round(v) })} unit="px" />
            </>
          )}
          {!layer.backdrop && layer.fit === 'cover' && (
            <>
              <NumField label="Foco horizontal" value={Math.round(layer.focus.x * 100)} min={0} max={100} onChange={(v) => set('focus', { ...layer.focus, x: Math.max(0, v) / 100 })} unit="%" />
              <NumField label="Foco vertical" value={Math.round(layer.focus.y * 100)} min={0} max={100} onChange={(v) => set('focus', { ...layer.focus, y: Math.max(0, v) / 100 })} unit="%" />
              <NumField label="Aproximação" value={layer.zoom ?? 1} min={1} max={5} step={0.1} onChange={(v) => v >= 1 && set('zoom', Math.min(5, Math.round(v * 100) / 100))} unit="×" />
              {layer.templateSlot === 'hero-image' && <p className="muted small wide">Foco e aproximação daqui são o enquadramento padrão da imagem de chamada nos banners criados com este template.</p>}
            </>
          )}
        </Section>
      )}

      {layer.type === 'image' && (
        <Section title="Fundo do logotipo">
          <SelectField
            label="Forma"
            value={(layer.backdrop?.shape ?? 'none') as 'none' | (typeof BACKDROP_SHAPES)[number]}
            options={[{ value: 'none' as const, label: 'Nenhum' }, ...BACKDROP_SHAPES.map((sh) => ({ value: sh, label: BACKDROP_LABEL[sh] }))]}
            onChange={(v) => {
              if (v === 'none') return onChange({ backdrop: undefined }, key('backdrop'));
              const prev = layer.backdrop;
              const patch: Record<string, unknown> = { backdrop: { shape: v, color: prev?.color ?? '#ffffff', padding: prev?.padding ?? Math.round(Math.min(layer.width, layer.height) * (v === 'ellipse' || v === 'circle' ? 0.18 : 0.12)) } };
              if (v === 'square' || v === 'circle') {
                // Forma de lados iguais: a camada vira um quadrado, no mesmo centro.
                const side = Math.round(Math.max(layer.width, layer.height));
                patch.x = Math.round(layer.x + layer.width / 2 - side / 2);
                patch.y = Math.round(layer.y + layer.height / 2 - side / 2);
                patch.width = side;
                patch.height = side;
              }
              onChange(patch, key('backdrop'));
            }}
          />
          {layer.backdrop && (
            <>
              <ColorField label="Cor da forma" value={layer.backdrop.color} onChange={(v) => onChange({ backdrop: { ...layer.backdrop!, color: v } }, key('backdrop-color'))} />
              <NumField label="Margem do logotipo" value={layer.backdrop.padding} min={0} max={500} onChange={(v) => v >= 0 && onChange({ backdrop: { ...layer.backdrop!, padding: Math.round(v) } }, key('backdrop-padding'))} unit="px" />
              <p className="muted small wide">O tamanho da forma é o tamanho da camada (campos de largura e altura ou as alças no palco). Quadrado e círculo usam o menor lado.</p>
            </>
          )}
        </Section>
      )}

      <Section title="Entrada">
        <SelectField
          label="Animação"
          value={layer.enter?.preset ?? ('none' as never)}
          options={[{ value: 'none' as never, label: 'Nenhuma' }, ...ENTER_PRESETS.map((p) => ({ value: p, label: PRESET_LABEL[p] ?? p }))]}
          onChange={(v) => (v === ('none' as string) ? onChange({ enter: null }, key('enter')) : setEnter({ preset: v }))}
        />
        {layer.enter && (
          <>
            <NumField label="Duração" value={layer.enter.durationMs / 1000} min={0} step={0.1} onChange={(v) => v >= 0 && setEnter({ durationMs: Math.round(v * 1000) })} unit="s" />
            <NumField label="Atraso" value={layer.enter.delayMs / 1000} min={0} step={0.1} onChange={(v) => v >= 0 && setEnter({ delayMs: Math.round(v * 1000) })} unit="s" />
            <SelectField label="Aceleração" value={layer.enter.easing} options={easingOptions} onChange={(v) => setEnter({ easing: v })} />
            <label className="wide" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <input
                type="checkbox"
                checked={!!layer.enter.from}
                onChange={(e) =>
                  setEnter({ from: e.target.checked ? { x: layer.x, y: layer.y, width: layer.width, height: layer.height } : undefined })
                }
              />
              <span>Começar em outra posição e tamanho</span>
            </label>
            {layer.enter.from && (
              <>
                <NumField label="X inicial" value={layer.enter.from.x ?? layer.x} step={1} onChange={(v) => setFrom({ x: Math.round(v) })} unit="px" />
                <NumField label="Y inicial" value={layer.enter.from.y ?? layer.y} step={1} onChange={(v) => setFrom({ y: Math.round(v) })} unit="px" />
                <NumField label="Largura inicial" value={layer.enter.from.width ?? layer.width} min={1} step={1} onChange={(v) => v >= 1 && setFrom({ width: Math.round(v) })} unit="px" />
                <NumField label="Altura inicial" value={layer.enter.from.height ?? layer.height} min={1} step={1} onChange={(v) => v >= 1 && setFrom({ height: Math.round(v) })} unit="px" />
                <p className="muted small wide">A camada anima desta posição e tamanho até onde ela está no canvas, junto com a animação escolhida. O contorno tracejado no palco mostra o início.</p>
              </>
            )}
          </>
        )}
      </Section>

      <Section title="Saída">
        <SelectField
          label="Animação"
          value={layer.exit?.preset ?? ('none' as never)}
          options={[{ value: 'none' as never, label: 'Nenhuma' }, ...EXIT_PRESETS.map((p) => ({ value: p, label: PRESET_LABEL[p] ?? p }))]}
          onChange={(v) => (v === ('none' as string) ? onChange({ exit: null }, key('exit')) : setExit({ preset: v }))}
        />
        {layer.exit && (
          <>
            <NumField label="Duração" value={layer.exit.durationMs / 1000} min={0} step={0.1} onChange={(v) => v >= 0 && setExit({ durationMs: Math.round(v * 1000) })} unit="s" />
            <SelectField half label="Aceleração" value={layer.exit.easing} options={easingOptions} onChange={(v) => setExit({ easing: v })} />
          </>
        )}
        <p className="muted small wide">A saída termina no fim do tempo da camada.</p>
        {hasAnimation(layer) && (
          <button
            type="button"
            className="mini wide"
            title="Tira a entrada, a saída e os keyframes desta camada (também no menu de contexto)"
            onClick={() => onChange({ enter: null, exit: null, keyframes: [], ...(layer.type === 'text' ? { animateBy: 'none' } : {}) }, key('clear-anim'))}
          >
            Limpar animações
          </button>
        )}
      </Section>

      <Section title="Tempo em tela">
        <NumField
          label="Aparece em"
          value={layer.timing.startMs / 1000}
          min={0}
          step={0.1}
          onChange={(v) => v >= 0 && onChange({ timing: { ...layer.timing, startMs: Math.round(v * 1000) } }, key('timing'))}
          unit="s"
        />
        <NumField
          label="Some em"
          value={layer.timing.endMs / 1000}
          min={0}
          step={0.1}
          onChange={(v) => v >= 0 && onChange({ timing: { ...layer.timing, endMs: Math.round(v * 1000) } }, key('timing'))}
          unit="s"
        />
        <p className="muted small wide">
          {slide ? `Tela: ${slide.name} (${fmtSeconds(slide.startMs)}–${fmtSeconds(slide.startMs + slide.durationMs)} s). ` : 'Sem tela (vale para o banner todo). '}
          Para a camada ficar fixa o tempo todo, deixe sem animação e vá de 0 até o fim.
        </p>
      </Section>

      {canTemplate && (
        <Section title="Campo da campanha">
          <SelectField
            label="Preenchido pela campanha"
            value={layer.templateSlot ?? ('none' as never)}
            options={[{ value: 'none' as never, label: 'Nenhum (camada fixa)' }, ...TEMPLATE_SLOTS.map((s) => ({ value: s, label: SLOT_LABEL[s] ?? s }))]}
            onChange={(v) => onChange({ templateSlot: v === ('none' as string) ? null : v }, key('slot'))}
          />
        </Section>
      )}
    </fieldset>
  );
}
