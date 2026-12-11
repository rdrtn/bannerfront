import { ToolIcon } from './ToolIcon';
import {
  BORDER_MAX_WIDTH,
  checkProject,
  DEFAULT_BORDER,
  MEDIA_TYPE_LABEL,
  MEDIA_TYPES,
  dimensionsLabel,
  projectPassDurationMs,
  projectTotalDurationMs,
  type Layer,
  type ProjectDocument,
} from '@bannerfront/shared';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Resizer, useStoredSize } from './Resizer';
import { ColorField, DraftInput, NumField, SelectField } from './fields';
import { TYPE_LABEL, fmtSeconds } from './ops';

// ---------------------------------------------------------------------------
// Arrastar para reordenar (usado na lista de camadas e na linha do tempo)
// ---------------------------------------------------------------------------

type DropWhere = 'above' | 'below';

function useLayerDnD(selectedIds: string[], readOnly: boolean, onReorder: (ids: string[], targetId: string, where: DropWhere) => void) {
  // Refs guardam o estado do arrasto para os eventos seguidos (dragover/drop) enxergarem o valor mais novo;
  // o estado só serve para desenhar a linha de destino.
  const dragRef = useRef<string[] | null>(null);
  const overRef = useRef<{ id: string; where: DropWhere } | null>(null);
  const [over, setOver] = useState<{ id: string; where: DropWhere } | null>(null);
  const [dragIds, setDragIds] = useState<string[] | null>(null);
  const reset = () => {
    dragRef.current = null;
    overRef.current = null;
    setDragIds(null);
    setOver(null);
  };
  const rowProps = (id: string) => ({
    draggable: !readOnly,
    onDragStart: (e: React.DragEvent) => {
      const ids = selectedIds.includes(id) ? selectedIds : [id];
      dragRef.current = ids;
      setDragIds(ids);
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', id);
    },
    onDragOver: (e: React.DragEvent) => {
      if (!dragRef.current) return;
      e.preventDefault();
      const r = e.currentTarget.getBoundingClientRect();
      const where: DropWhere = e.clientY < r.top + r.height / 2 ? 'above' : 'below';
      overRef.current = { id, where };
      setOver((cur) => (cur?.id === id && cur.where === where ? cur : { id, where }));
    },
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      const ids = dragRef.current;
      const target = overRef.current;
      reset();
      if (ids && target) onReorder(ids, target.id, target.where);
    },
    onDragEnd: reset,
  });
  const dropClass = (id: string) => (over?.id === id && dragIds && !dragIds.includes(id) ? ` drop-${over.where}` : '');
  return { rowProps, dropClass, dragging: dragIds !== null };
}

const isAdditive = (e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) => e.shiftKey || e.ctrlKey || e.metaKey;

// ---------------------------------------------------------------------------
// Camadas
// ---------------------------------------------------------------------------

interface LayersProps {
  doc: ProjectDocument;
  selectedIds: string[];
  /** Tela em foco no editor: o card dela fica destacado. */
  currentSlideId: string | null;
  readOnly: boolean;
  onSelect(id: string, additive: boolean): void;
  onContextMenu(id: string, x: number, y: number): void;
  /** Botão direito fora de qualquer camada (tela vazia, área em branco): menu só com o que vale sem seleção. */
  onEmptyContextMenu(slideId: string | null, x: number, y: number): void;
  onToggle(id: string, field: 'visible' | 'locked'): void;
  onMove(where: 'up' | 'down' | 'top' | 'bottom'): void;
  onReorder(ids: string[], targetId: string, where: DropWhere): void;
  onDuplicate(): void;
  onDelete(): void;
}

/**
 * Lista de camadas, agrupadas em um card por tela (de cima para baixo dentro de cada tela). A lista tem
 * altura própria, com rolagem interna e uma alça embaixo para mudar a altura: assim ela nunca empurra
 * os botões de ação para fora da tela.
 */
export function LayersPanel(p: LayersProps) {
  const ordered = [...p.doc.layers].reverse(); // de cima (frente) para baixo
  const dnd = useLayerDnD(p.selectedIds, p.readOnly, p.onReorder);
  const has = p.selectedIds.length > 0;
  const scroll = useRef<HTMLDivElement>(null);
  const [height, setHeight, resetHeight] = useStoredSize('layers-h');
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());

  const groups: { key: string; name: string; layers: Layer[] }[] = p.doc.slides.map((sl) => ({
    key: sl.id,
    name: sl.name,
    layers: ordered.filter((l) => l.slideId === sl.id),
  }));
  const loose = ordered.filter((l) => l.slideId === null || !p.doc.slides.some((sl) => sl.id === l.slideId));
  if (loose.length > 0) groups.push({ key: '_none', name: 'Sem tela', layers: loose });

  const toggleGroup = (key: string) =>
    setCollapsed((cur) => {
      const next = new Set(cur);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  return (
    <div className="layers">
      <h3>Camadas</h3>
      {ordered.length === 0 && <p className="muted small">Nenhuma camada. Use os botões acima para adicionar texto de chamada, texto, logotipo, imagem, botão ou vetor.</p>}
      <div
        className="layers-scroll"
        ref={scroll}
        style={height !== null ? { height, maxHeight: 'none' } : undefined}
        onContextMenu={(e) => {
          // Clique direito numa camada já abriu o menu dela; aqui só entra o que sobra (cartão da tela vazio, área em branco).
          if (e.defaultPrevented) return;
          e.preventDefault();
          p.onEmptyContextMenu(null, e.clientX, e.clientY);
        }}
      >
        {groups.map((g) => {
          const closed = collapsed.has(g.key);
          return (
            <section
              key={g.key}
              className={`layer-group${g.key === p.currentSlideId ? ' current' : ''}`}
              onContextMenu={(e) => {
                if (e.defaultPrevented) return;
                e.preventDefault();
                e.stopPropagation();
                p.onEmptyContextMenu(g.key === '_none' ? null : g.key, e.clientX, e.clientY);
              }}
            >
              <button className="group-head" aria-expanded={!closed} onClick={() => toggleGroup(g.key)} title={closed ? 'Mostrar as camadas desta tela' : 'Recolher as camadas desta tela'}>
                <span className="caret">{closed ? '▸' : '▾'}</span>
                <strong>{g.name}</strong>
                <small className="muted">{g.layers.length}</small>
              </button>
              {!closed &&
                (g.layers.length === 0 ? (
                  <p className="muted small group-empty">Sem camadas nesta tela.</p>
                ) : (
                  <ul>
                    {g.layers.map((l) => (
                      <li
                        key={l.id}
                        className={`${p.selectedIds.includes(l.id) ? 'on' : ''}${dnd.dropClass(l.id)}`}
                        {...dnd.rowProps(l.id)}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          p.onContextMenu(l.id, e.clientX, e.clientY);
                        }}
                      >
                        <button className="icon" title={l.visible ? 'Ocultar' : 'Mostrar'} disabled={p.readOnly} onClick={() => p.onToggle(l.id, 'visible')}>
                          {l.visible ? '👁' : '—'}
                        </button>
                        <button className="icon" title={l.locked ? 'Destravar' : 'Travar'} disabled={p.readOnly} onClick={() => p.onToggle(l.id, 'locked')}>
                          {l.locked ? '🔒' : '🔓'}
                        </button>
                        <button className="name" onClick={(e) => p.onSelect(l.id, isAdditive(e))} title="Shift+clique seleciona várias; arraste para mudar a ordem; botão direito abre o menu">
                          <span className={`tag t-${l.type}`}>{TYPE_LABEL[l.type]}</span> {l.name}
                        </button>
                      </li>
                    ))}
                  </ul>
                ))}
            </section>
          );
        })}
      </div>
      <Resizer
        axis="row"
        grow={1}
        className="layers-resizer"
        min={80}
        max={() => Math.max(160, window.innerHeight * 0.8)}
        start={() => scroll.current?.offsetHeight ?? 200}
        onChange={setHeight}
        onReset={resetHeight}
        title="Arraste para mudar a altura da lista de camadas. Clique duas vezes para voltar ao padrão."
      />
      {has && !p.readOnly && (
        <div className="layer-actions">
          <button title="Trazer para frente" onClick={() => p.onMove('up')}>↑</button>
          <button title="Enviar para trás" onClick={() => p.onMove('down')}>↓</button>
          <button title="Para o topo" onClick={() => p.onMove('top')}>⤒</button>
          <button title="Para o fundo" onClick={() => p.onMove('bottom')}>⤓</button>
          <button onClick={p.onDuplicate}>Duplicar</button>
          <button className="danger" onClick={p.onDelete}>Excluir</button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Linha do tempo: telas, régua e barras das camadas
// ---------------------------------------------------------------------------

interface TimelineProps {
  doc: ProjectDocument;
  time: number;
  playing: boolean;
  selectedIds: string[];
  currentSlideId: string | null;
  readOnly: boolean;
  canPaste: boolean;
  /** Nome do formato de onde veio a cópia, quando é outro formato (só informativo). */
  pasteFrom?: string | null;
  /** Camada com o nome em edição (duplo clique ou menu Renomear). */
  renamingId: string | null;
  onStartRename(id: string): void;
  onRename(id: string, name: string): void;
  onStopRename(): void;
  /** Muda início e/ou fim da camada (arrastar as bordas da barra na linha do tempo). */
  onTiming(id: string, timing: { startMs: number; endMs: number }): void;
  onTime(ms: number): void;
  onSelect(id: string, additive: boolean): void;
  onContextMenu(id: string, x: number, y: number): void;
  onEmptyContextMenu(slideId: string | null, x: number, y: number): void;
  onReorder(ids: string[], targetId: string, where: DropWhere): void;
  onCopy(): void;
  onPaste(atTime: boolean): void;
  onDuplicate(): void;
  onSlide(id: string): void;
  onAddSlide(): void;
  onRemoveSlide(id: string): void;
  onUpdateSlide(id: string, patch: { name?: string; durationMs?: number }): void;
}

export interface PlaybackBarProps {
  doc: ProjectDocument;
  time: number;
  playing: boolean;
  onTime(ms: number): void;
  onPlay(): void;
}

/** Reproduzir, barra de tempo e relógio: fica no topo do palco. */
export function PlaybackBar(p: PlaybackBarProps) {
  const pass = Math.max(1000, projectPassDurationMs(p.doc));
  return (
    <div className="tl-head">
      <button className="primary play-btn" onClick={p.onPlay}><ToolIcon name={p.playing ? 'pause' : 'play'} />{p.playing ? 'Pausar' : 'Reproduzir'}</button>
      <input
        type="range"
        min={0}
        max={pass}
        step={10}
        value={Math.min(p.time, pass)}
        onChange={(e) => p.onTime(Number(e.target.value))}
        className="scrub"
      />
      <span className="muted small time">{fmtSeconds(p.time)} / {fmtSeconds(pass)} s</span>
    </div>
  );
}

/** Campo para renomear no próprio lugar: Enter ou sair do campo grava, Esc cancela. Nome vazio não grava. */
function RenameInput(props: { value: string; onCommit(name: string): void; onCancel(): void }) {
  const [text, setText] = useState(props.value);
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
    ref.current?.scrollIntoView({ block: 'nearest' });
  }, []);
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    const name = text.trim();
    if (save && name && name !== props.value) props.onCommit(name);
    else props.onCancel();
  };
  return (
    <input
      ref={ref}
      className="rename-input"
      value={text}
      maxLength={120}
      aria-label="Nome da camada"
      onChange={(e) => setText(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') finish(true);
        else if (e.key === 'Escape') finish(false);
      }}
      onBlur={() => finish(true)}
    />
  );
}

/** Passo e ímã do ajuste de tempo arrastando a barra na linha do tempo. */
const TIME_STEP_MS = 100;
const SNAP_MS = 150;
const MIN_BAR_MS = 100;

export function Timeline(p: TimelineProps) {
  const pass = Math.max(1000, projectPassDurationMs(p.doc));
  const pct = (ms: number) => `${(Math.min(ms, pass) / pass) * 100}%`;
  const current = p.doc.slides.find((s) => s.id === p.currentSlideId);
  const ordered = [...p.doc.layers].reverse();
  const dnd = useLayerDnD(p.selectedIds, p.readOnly, p.onReorder);
  const has = p.selectedIds.length > 0;
  const root = useRef<HTMLDivElement>(null);
  const [height, setHeight, resetHeight] = useStoredSize('timeline-h');
  const [labelW, setLabelW, resetLabelW] = useStoredSize('timeline-labels');
  const labels = labelW ?? 170;

  const [dragTip, setDragTip] = useState<{ id: string; text: string } | null>(null);
  const slideIndex = (slideId: string | null) => (slideId ? p.doc.slides.findIndex((sl) => sl.id === slideId) : -1);
  const zebra = (slideId: string | null) => {
    const i = slideIndex(slideId);
    return i < 0 ? '' : i % 2 === 0 ? ' slide-a' : ' slide-b';
  };

  /**
   * Arrastar uma borda da barra muda o início ou o fim da camada. Anda de 0,1 em 0,1 s e "gruda"
   * no começo/fim das telas (Alt desliga o ímã). Um passo só no Desfazer.
   */
  const startResize = (e: React.PointerEvent<HTMLElement>, layer: Layer, edge: 'start' | 'end') => {
    if (p.readOnly || layer.locked || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const handle = e.currentTarget;
    const row = handle.closest('.tl-row') as HTMLElement | null;
    if (!row) return;
    handle.setPointerCapture(e.pointerId);
    const rect = row.getBoundingClientRect();
    const edges = [0, pass, ...p.doc.slides.flatMap((sl) => [sl.startMs, sl.startMs + sl.durationMs])];
    const { startMs, endMs } = layer.timing;
    const move = (ev: PointerEvent) => {
      let ms = ((ev.clientX - rect.left) / rect.width) * pass;
      ms = Math.round(ms / TIME_STEP_MS) * TIME_STEP_MS;
      if (!ev.altKey) {
        const near = edges.find((x) => Math.abs(x - ms) <= SNAP_MS && x <= pass);
        if (near !== undefined) ms = near;
      }
      let next = { startMs, endMs };
      if (edge === 'start') next = { startMs: Math.max(0, Math.min(ms, endMs - MIN_BAR_MS)), endMs };
      else next = { startMs, endMs: Math.min(pass, Math.max(ms, startMs + MIN_BAR_MS)) };
      setDragTip({ id: layer.id, text: `${fmtSeconds(next.startMs)} – ${fmtSeconds(next.endMs)} s` });
      p.onTiming(layer.id, next);
    };
    const up = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', up);
      setDragTip(null);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
  };

  const seek = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    p.onTime(Math.round(Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) * pass));
  };

  return (
    <div className="timeline" ref={root} style={height !== null ? { height, maxHeight: 'none', flex: 'none' } : undefined}>
      <Resizer
        axis="row"
        grow={-1}
        className="tl-resizer"
        min={110}
        max={() => window.innerHeight * 0.75}
        start={() => root.current?.offsetHeight ?? 200}
        onChange={setHeight}
        onReset={resetHeight}
        title="Arraste para mudar a altura da linha do tempo. Clique duas vezes para voltar ao padrão."
      />
      <div className="tl-slides">
        {!p.readOnly && <button onClick={p.onAddSlide}>+ Tela</button>}
        {current && (
          <>
            <label className="inline">
              Nome
              <DraftInput value={current.name} maxLength={120} disabled={p.readOnly} onCommit={(v) => p.onUpdateSlide(current.id, { name: v })} />
            </label>
            <label className="inline">
              Duração
              <input type="number" min={0.1} step={0.1} disabled={p.readOnly} value={current.durationMs / 1000} onChange={(e) => e.target.valueAsNumber > 0 && p.onUpdateSlide(current.id, { durationMs: Math.round(e.target.valueAsNumber * 1000) })} /> s
            </label>
            <span className="muted small" title="As telas são sempre contíguas: o início é calculado pela soma das telas anteriores.">
              {fmtSeconds(current.startMs)}–{fmtSeconds(current.startMs + current.durationMs)} s
            </span>
            {!p.readOnly && <button className="danger" onClick={() => p.onRemoveSlide(current.id)}>Excluir tela</button>}
          </>
        )}
      </div>

      {!p.readOnly && (
        <div className="tl-tools">
          <button disabled={!has} onClick={p.onCopy} title="Ctrl+C">Copiar</button>
          <button disabled={!p.canPaste} onClick={() => p.onPaste(false)} title="Ctrl+V: cola na tela escolhida, mantendo o tempo">Colar na tela</button>
          <button disabled={!p.canPaste} onClick={() => p.onPaste(true)} title="Ctrl+Shift+V: cola começando no ponto vermelho">Colar no ponto vermelho</button>
          <button disabled={!has} onClick={p.onDuplicate} title="Ctrl+D">Duplicar</button>
          <span className="muted small">{has ? `${p.selectedIds.length} selecionada(s)` : 'Shift+clique seleciona várias camadas'}</span>
          {p.pasteFrom && <span className="muted small paste-from">Cópia de {p.pasteFrom}: cole aqui, ajusta ao formato</span>}
        </div>
      )}

      <div
        className="tl-body"
        style={{ gridTemplateColumns: `${labels}px minmax(0, 1fr)` }}
        onContextMenu={(e) => {
          // Camadas e barras tratam o próprio clique direito; o resto (linha das telas, área vazia) cai aqui.
          if (e.defaultPrevented) return;
          e.preventDefault();
          p.onEmptyContextMenu(null, e.clientX, e.clientY);
        }}
      >
        <Resizer
          axis="col"
          grow={1}
          className="tl-col-resizer"
          style={{ left: labels - 1 }}
          min={90}
          max={() => Math.min(480, (root.current?.clientWidth ?? 800) * 0.6)}
          start={() => labels}
          onChange={setLabelW}
          onReset={resetLabelW}
          title="Arraste para mudar a largura dos nomes das camadas. Clique duas vezes para voltar ao padrão."
        />
        <div className="tl-labels">
          <div className="tl-label slides">Telas</div>
          {ordered.map((l) => (
            <div
              key={l.id}
              className={`tl-label${zebra(l.slideId)}${p.selectedIds.includes(l.id) ? ' on' : ''}${l.visible ? '' : ' off'}${dnd.dropClass(l.id)}`}
              {...dnd.rowProps(l.id)}
              {...(p.renamingId === l.id ? { draggable: false } : {})}
              onClick={(e) => p.onSelect(l.id, isAdditive(e))}
              onDoubleClick={() => !p.readOnly && p.onStartRename(l.id)}
              onContextMenu={(e) => {
                e.preventDefault();
                p.onContextMenu(l.id, e.clientX, e.clientY);
              }}
              title="Arraste para mudar a ordem (acima = mais à frente). Clique duas vezes para renomear."
            >
              <span className="grip">⋮⋮</span>
              <span className={`tag t-${l.type}`}>{TYPE_LABEL[l.type]}</span>
              {p.renamingId === l.id ? (
                <RenameInput value={l.name} onCommit={(name) => p.onRename(l.id, name)} onCancel={p.onStopRename} />
              ) : (
                <span className="lname">{l.name}</span>
              )}
            </div>
          ))}
        </div>

        <div className="tl-tracks">
          <div className="tl-row slides" onClick={seek}>
            {p.doc.slides.map((s) => (
              <button
                key={s.id}
                className={`bar slide${s.id === p.currentSlideId ? ' on' : ''}`}
                style={{ left: pct(s.startMs), width: `${(Math.min(s.durationMs, pass - s.startMs) / pass) * 100}%` }}
                onClick={(e) => {
                  e.stopPropagation();
                  p.onSlide(s.id);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  p.onEmptyContextMenu(s.id, e.clientX, e.clientY);
                }}
                title={`${s.name}: ${fmtSeconds(s.startMs)}–${fmtSeconds(s.startMs + s.durationMs)} s`}
              >
                {s.name}
              </button>
            ))}
          </div>
          {ordered.map((l) => (
            <div key={l.id} className={`tl-row${zebra(l.slideId)}${dnd.dropClass(l.id)}`} onClick={seek} {...dnd.rowProps(l.id)} draggable={false}>
              <button
                className={`bar layer t-${l.type}${p.selectedIds.includes(l.id) ? ' on' : ''}${l.visible ? '' : ' off'}`}
                style={{ left: pct(l.timing.startMs), width: `${(Math.max(0, Math.min(l.timing.endMs, pass) - l.timing.startMs) / pass) * 100}%` }}
                onClick={(e) => {
                  e.stopPropagation();
                  p.onSelect(l.id, isAdditive(e));
                }}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  if (!p.readOnly) p.onStartRename(l.id);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  p.onContextMenu(l.id, e.clientX, e.clientY);
                }}
                title={`${l.name}: ${fmtSeconds(l.timing.startMs)}–${fmtSeconds(l.timing.endMs)} s${l.slideId ? ` · ${p.doc.slides.find((sl) => sl.id === l.slideId)?.name ?? ''}` : ''}\nArraste as bordas para mudar o tempo (Alt desliga o ímã). Clique duas vezes para renomear.`}
              >
                {!p.readOnly && !l.locked && (
                  <span className="bar-handle l" onPointerDown={(e) => startResize(e, l, 'start')} onClick={(e) => e.stopPropagation()} aria-hidden="true" />
                )}
                <span className="bar-name">{l.name}</span>
                {!p.readOnly && !l.locked && (
                  <span className="bar-handle r" onPointerDown={(e) => startResize(e, l, 'end')} onClick={(e) => e.stopPropagation()} aria-hidden="true" />
                )}
                {dragTip?.id === l.id && <span className="bar-tip">{dragTip.text}</span>}
              </button>
            </div>
          ))}
          <div className="playhead" style={{ left: pct(p.time) }} />
        </div>
      </div>

    </div>
  );
}

// ---------------------------------------------------------------------------
// Projeto (nada selecionado)
// ---------------------------------------------------------------------------

export interface Meta {
  name: string;
  client: string;
  subject: string;
}

interface ProjectPanelProps {
  doc: ProjectDocument;
  meta: Meta;
  media: 'divulgacao' | 'avulsa';
  /** Template: genérico, sem cliente nem assunto. */
  isTemplate?: boolean;
  /** Formato de um pacote de template: o nome é o do pacote. */
  packFormat?: boolean;
  /** Quando e por quem foi criado e alterado pela última vez. */
  history?: { createdAt: string | null; createdBy: string | null; updatedAt: string | null; updatedBy: string | null };
  readOnly: boolean;
  onMeta(patch: Partial<Meta>): void;
  onDoc(patch: (doc: ProjectDocument) => ProjectDocument, coalesce?: string): void;
  /** Conteúdo extra no topo (situação do template). */
  extra?: ReactNode;
}

/** 10/12/2026 11:02 (horário do navegador). */
const fmtDateTime = (iso: string) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

export function ProjectPanel({ doc, meta, media, isTemplate, packFormat, history, readOnly, onMeta, onDoc, extra }: ProjectPanelProps) {
  const total = projectTotalDurationMs(doc);
  const pass = projectPassDurationMs(doc);
  const issues = checkProject(doc);
  type CustomBorder = Extract<NonNullable<ProjectDocument['canvas']['border']>, { mode: 'custom' }>;
  const setBorder = (border: ProjectDocument['canvas']['border'], coalesce?: string) =>
    onDoc((d) => {
      const { border: _old, ...canvas } = d.canvas;
      return { ...d, canvas: border ? { ...canvas, border } : canvas };
    }, coalesce);
  return (
    <fieldset className="props" disabled={readOnly}>
      {extra}
      <section className="sec">
        <h3>{isTemplate ? 'Template' : 'Projeto'}</h3>
        <div className="fields">
          {packFormat ? (
            <p className="muted small wide">Nome: {meta.name}. Para renomear o pacote, use a lista de Templates.</p>
          ) : (
            <label className="f wide"><span>Nome</span><DraftInput value={meta.name} maxLength={160} onCommit={(v) => onMeta({ name: v })} /></label>
          )}
          {!isTemplate && <label className="f wide"><span>Cliente</span><DraftInput value={meta.client} maxLength={120} onCommit={(v) => onMeta({ client: v })} /></label>}
          {isTemplate && <p className="muted small wide">Templates são genéricos: o cliente e o assunto entram na hora de criar o banner (Criativos Rápidos).</p>}
          {media === 'avulsa' && !isTemplate && (
            <label className="f wide"><span>Assunto</span><DraftInput value={meta.subject} maxLength={120} onCommit={(v) => onMeta({ subject: v })} /></label>
          )}
          <SelectField
            label="Tipo de Mídia"
            value={doc.mediaType ?? media}
            options={MEDIA_TYPES.map((m) => ({ value: m, label: MEDIA_TYPE_LABEL[m] }))}
            onChange={(v) => onDoc((d) => ({ ...d, mediaType: v }))}
          />
          <p className="muted small wide">Tamanho: {dimensionsLabel(doc.canvas.width, doc.canvas.height)} (não muda depois de criado).</p>
          <label className="wide" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
            <input
              type="checkbox"
              checked={!!doc.canvas.border}
              onChange={(e) => setBorder(e.target.checked ? { mode: 'default' } : undefined)}
            />
            <span>Borda interna no banner</span>
          </label>
          {doc.canvas.border && (
            <>
              <SelectField
                label="Modo da borda"
                value={doc.canvas.border.mode}
                options={[
                  { value: 'default', label: 'Borda padrão' },
                  { value: 'custom', label: 'Borda personalizada' },
                ]}
                onChange={(v) => setBorder(v === 'default' ? { mode: 'default' } : { mode: 'custom', width: DEFAULT_BORDER.width, color: DEFAULT_BORDER.color })}
              />
              {doc.canvas.border.mode === 'default' ? (
                <p className="muted small wide">Borda inset de {DEFAULT_BORDER.width}px sólida na cor {DEFAULT_BORDER.color}.</p>
              ) : (
                <>
                  <NumField
                    label="Largura da borda"
                    value={doc.canvas.border.width}
                    min={1}
                    max={BORDER_MAX_WIDTH}
                    unit="px"
                    onChange={(v) => v >= 1 && setBorder({ ...(doc.canvas.border as CustomBorder), width: Math.min(BORDER_MAX_WIDTH, Math.round(v)) }, 'border')}
                  />
                  <ColorField
                    label="Cor da borda"
                    value={doc.canvas.border.color}
                    onChange={(v) => setBorder({ ...(doc.canvas.border as CustomBorder), color: v }, 'border')}
                  />
                </>
              )}
              <p className="muted small wide">A borda é interna e fica acima da animação, para delimitar o espaço do banner.</p>
            </>
          )}
          <ColorField inline className="wide bg-field" label="Cor de fundo" value={doc.canvas.background} onChange={(v) => onDoc((d) => ({ ...d, canvas: { ...d.canvas, background: v } }), 'bg')} />
        </div>
      </section>

      <section className="sec">
        <h3>Repetição</h3>
        <div className="fields">
          <SelectField
            label="Loop"
            half={doc.loop.mode === 'count'}
            value={doc.loop.mode}
            options={[
              { value: 'count', label: 'Número de vezes' },
              { value: 'infinite', label: 'Infinito' },
            ]}
            onChange={(v) => onDoc((d) => ({ ...d, loop: v === 'infinite' ? { mode: 'infinite' } : { mode: 'count', count: 3 } }))}
          />
          {doc.loop.mode === 'count' && (
            <NumField
              label="Vezes"
              value={doc.loop.count}
              min={1}
              max={99}
              onChange={(v) => v >= 1 && onDoc((d) => ({ ...d, loop: { mode: 'count', count: Math.round(v) } }), 'loop')}
            />
          )}
          <p className="muted small wide">
            Uma passada: {fmtSeconds(pass)} s{total !== null ? ` · total: ${fmtSeconds(total)} s` : ' · loop infinito'}. Boa prática: até 15 s no total.
          </p>
        </div>
      </section>

      {issues.length > 0 && (
        <section className="sec">
          <h3>Avisos</h3>
          <ul className="issues">
            {issues.map((i, n) => (
              <li key={n} className={i.severity}>{i.message}</li>
            ))}
          </ul>
        </section>
      )}

      {history && (history.createdAt || history.updatedAt) && (
        <section className="sec">
          <h3>Histórico</h3>
          <dl className="history">
            {history.createdAt && (
              <>
                <dt>{isTemplate ? 'Template criado em' : 'Criado em'}</dt>
                <dd>{fmtDateTime(history.createdAt)}</dd>
                <dt>Autor</dt>
                <dd>{history.createdBy ?? 'Não informado'}</dd>
              </>
            )}
            {history.updatedAt && (
              <>
                <dt>Última modificação</dt>
                <dd>
                  {fmtDateTime(history.updatedAt)}
                  {history.updatedBy ? ` por ${history.updatedBy}` : ''}
                </dd>
              </>
            )}
          </dl>
        </section>
      )}
    </fieldset>
  );
}

// ---------------------------------------------------------------------------
// Exportação
// ---------------------------------------------------------------------------

export interface ExportReportView {
  ok: boolean;
  errors: string[];
  warnings: string[];
  zipName: string | null;
  files: { name: string; bytes: number; layers?: string[] }[];
  totalBytes: number;
  maxBytes: number;
  overBudget: boolean;
  imageQuality: number | null;
  passMs: number;
  totalDurationMs: number | null;
  htmlEdited?: boolean;
}

const kb = (bytes: number) => `${(bytes / 1000).toFixed(1).replace('.', ',')} KB`;

interface ExportProps {
  projectId: string;
  dirty: boolean;
  report: ExportReportView | null;
  busy: boolean;
  error: string | null;
  onCheck(): void;
}

export function ExportPanel({ projectId, dirty, report, busy, error, onCheck }: ExportProps) {
  const [confirmed, setConfirmed] = useState(false);
  return (
    <div className="props">
      <section className="sec">
        <h3>Exportar HTML5 (ZIP)</h3>
        <p className="muted small">A conferência usa a versão salva do projeto{dirty ? ' — há alterações não salvas, elas serão salvas antes.' : '.'}</p>
        <button className="primary" disabled={busy} onClick={onCheck}>{busy ? 'Conferindo…' : 'Conferir peso e avisos'}</button>
        {error && <p className="error">{error}</p>}
      </section>

      {report && (
        <section className="sec">
          {report.errors.map((e, i) => <p key={i} className="error">{e}</p>)}
          {report.warnings.map((w, i) => <p key={i} className="warn">⚠ {w}</p>)}
          {report.files.length > 0 && (
            <>
              <div className={`weight${report.overBudget ? ' over' : ''}`}>
                <div className="bar-bg"><div className="bar-fg" style={{ width: `${Math.min(100, (report.totalBytes / report.maxBytes) * 100)}%` }} /></div>
                <p>
                  <strong>{kb(report.totalBytes)}</strong> de {kb(report.maxBytes)} permitidos
                  {report.overBudget ? ' — acima do limite' : ' — dentro do limite'}
                </p>
              </div>
              <table className="files">
                <tbody>
                  {report.files.map((f) => (
                    <tr key={f.name}><td>{f.name}</td><td className="right">{kb(f.bytes)}</td></tr>
                  ))}
                </tbody>
              </table>
              {report.imageQuality !== null && report.imageQuality < 88 && (
                <p className="muted small">As imagens foram comprimidas (qualidade {report.imageQuality}) para caber no limite.</p>
              )}
            </>
          )}
          {report.zipName && (
            <>
              {report.overBudget && (
                <label className="check small">
                  <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
                  Entendo que o arquivo passa do limite de peso do formato e quero baixar mesmo assim.
                </label>
              )}
              <a
                className={`btn primary${report.overBudget && !confirmed ? ' disabled' : ''}`}
                href={`/api/projects/${projectId}/export/download`}
                download
                onClick={(e) => report.overBudget && !confirmed && e.preventDefault()}
              >
                Baixar {report.zipName}.zip
              </a>
            </>
          )}
        </section>
      )}
    </div>
  );
}

export function layerLabel(layer: Layer): string {
  return `${TYPE_LABEL[layer.type]} · ${layer.name}`;
}

// ---------------------------------------------------------------------------
// Várias camadas selecionadas
// ---------------------------------------------------------------------------

export function MultiPanel(props: {
  layers: Layer[];
  readOnly: boolean;
  onCopy(): void;
  onDuplicate(): void;
  onDelete(): void;
  onSelectOne(id: string): void;
  /** Só quando todas as camadas são formas: une num vetor só. */
  onUnite?(): void;
  /** Só quando todas as camadas são formas: a de cima corta as de baixo. */
  onSubtract?(): void;
  /** Só quando todas as camadas são formas: fica só a parte em que todas se sobrepõem. */
  onIntersect?(): void;
}) {
  return (
    <div className="props">
      <section className="sec">
        <h3>{props.layers.length} camadas selecionadas</h3>
        <ul className="multi-list">
          {props.layers.map((l) => (
            <li key={l.id}>
              <button className="linklike" onClick={() => props.onSelectOne(l.id)}>{layerLabel(l)}</button>
            </li>
          ))}
        </ul>
        <p className="muted small">Arraste no palco para mover todas juntas. Clique em uma delas na lista para editar só essa.</p>
        {!props.readOnly && (
          <div className="layer-actions">
            <button onClick={props.onCopy}>Copiar</button>
            <button onClick={props.onDuplicate}>Duplicar</button>
            {props.onUnite && <button onClick={props.onUnite} title="Junta as formas selecionadas num vetor só">Unir formas</button>}
            {props.onSubtract && <button onClick={props.onSubtract} title="A forma que está mais acima corta as de baixo (a de cima some e deixa o recorte)">Subtrair</button>}
            {props.onIntersect && <button onClick={props.onIntersect} title="Fica só a parte em que as formas selecionadas se sobrepõem">Intersecção</button>}
            <button className="danger" onClick={props.onDelete}>Excluir</button>
          </div>
        )}
      </section>
    </div>
  );
}
