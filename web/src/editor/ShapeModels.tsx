import { SHAPE_MODEL_NAME_MAX, contoursToD, shapeModelFromLayer, shapeModelPatch, type Layer, type ShapeModelData } from '@bannerfront/shared';
import { useState } from 'react';

type ShapeLayer = Extract<Layer, { type: 'shape' }>;

/** Modelo de forma salvo pela equipe (resposta de /api/shape-models). */
export interface ShapeModelItem {
  id: string;
  name: string;
  data: ShapeModelData;
  createdBy: string | null;
  mine: boolean;
}

const THUMB = 34;

/** Miniatura do desenho do modelo, na proporção dele. */
function Thumb({ data }: { data: ShapeModelData }) {
  const w = data.ratio >= 1 ? THUMB : THUMB * data.ratio;
  const h = data.ratio >= 1 ? THUMB / data.ratio : THUMB;
  const d = contoursToD(data.contours, w, h);
  return (
    <svg className="model-thumb" width={THUMB} height={THUMB} viewBox={`${(w - THUMB) / 2} ${(h - THUMB) / 2} ${THUMB} ${THUMB}`} aria-hidden>
      <path d={d} fill="currentColor" fillOpacity={0.85} stroke="currentColor" strokeWidth={1} />
    </svg>
  );
}

/** Salvar a forma como modelo e aplicar um modelo salvo (card Vetor da aba Camada). */
export function ShapeModels(props: {
  layer: ShapeLayer;
  models: ShapeModelItem[] | null;
  canDelete(model: ShapeModelItem): boolean;
  onApply(patch: Record<string, unknown>, model: ShapeModelItem): void;
  onSave(name: string, data: ShapeModelData): Promise<boolean>;
  onDelete(model: ShapeModelItem): void;
}) {
  const { layer, models } = props;
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  /** Sanfona: as formas salvas só aparecem quando a pessoa abre. */
  const [open, setOpen] = useState(false);
  const data = shapeModelFromLayer(layer);

  const save = async () => {
    if (!data || !name.trim() || busy) return;
    setBusy(true);
    const ok = await props.onSave(name.trim(), data);
    setBusy(false);
    if (ok) setName('');
  };

  return (
    <div className="wide shape-models">
      <div className="model-save">
        <input
          value={name}
          maxLength={SHAPE_MODEL_NAME_MAX}
          placeholder="Nome do modelo"
          aria-label="Nome do modelo"
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') void save();
          }}
        />
        <button
          type="button"
          disabled={!data || !name.trim() || busy}
          title={data ? 'Guarda o desenho desta forma para usar em outras camadas e projetos' : 'Esta forma antiga não tem nós e não pode virar modelo (use Editar nós para convertê-la)'}
          onClick={() => void save()}
        >
          Salvar como modelo
        </button>
      </div>
      <div className="accordion">
        <button type="button" className="accordion-head" aria-expanded={open} aria-controls="shape-models-panel" onClick={() => setOpen(!open)}>
          <span className="accordion-chevron" aria-hidden>▸</span>
          <span>Modelos salvos{models ? ` (${models.length})` : ''}</span>
        </button>
        {open && (
          <div id="shape-models-panel" className="accordion-body">
            {models === null && <p className="muted small">Carregando modelos…</p>}
            {models?.length === 0 && <p className="muted small">Nenhum modelo salvo ainda. Desenhe uma forma, dê um nome e clique em “Salvar como modelo”.</p>}
            {models && models.length > 0 && (
              <ul className="model-list">
                {models.map((m) => (
                  <li key={m.id}>
                    <Thumb data={m.data} />
                    <span className="model-name" title={m.createdBy ? `${m.name} · por ${m.createdBy}` : m.name}>
                      {m.name}
                    </span>
                    <button type="button" onClick={() => props.onApply(shapeModelPatch(layer, m.data), m)} title="Troca o desenho desta forma pelo modelo (mantém cor, contorno e animação)">
                      Aplicar
                    </button>
                    {props.canDelete(m) && (
                      <button type="button" className="mini danger" aria-label={`Excluir o modelo ${m.name}`} title="Excluir modelo" onClick={() => props.onDelete(m)}>
                        ×
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
