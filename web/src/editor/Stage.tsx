import { buildBannerHtml, isLayerActiveAt, snapMoveToCenter, snapResizeToCenter, type Layer, type OutlineFont, type ProjectDocument } from '@bannerfront/shared';
import { NodeEditor } from './NodeEditor';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';

export type Box = { x: number; y: number; width: number; height: number };
type HandleId = 'move' | 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

const HANDLES: HandleId[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const MIN_SIZE = 4;
/** Distância (em pixels de tela) a partir da qual a camada encaixa no centro do canvas. */
const SNAP_PX = 6;

export const assetUrl = (projectId: string, assetId: string) => `/api/projects/${projectId}/assets/${assetId}`;

// ---------------------------------------------------------------------------
// Fonte no navegador (só para o campo de digitação; o banner usa o contorno vetorial)
// ---------------------------------------------------------------------------

const faces = new Map<string, Promise<boolean>>();
const faceName = (fontId: string) => `bf-${fontId}`;

function ensureFace(fontId: string): Promise<boolean> {
  let p = faces.get(fontId);
  if (!p) {
    const face = new FontFace(faceName(fontId), `url(/api/fonts/${fontId}/file)`);
    p = face
      .load()
      .then((f) => {
        document.fonts.add(f);
        return true;
      })
      .catch(() => {
        faces.delete(fontId);
        return false;
      });
    faces.set(fontId, p);
  }
  return p;
}

const lightness = (hex: string) => {
  const n = parseInt(hex.slice(1, 7), 16);
  return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
};

/**
 * Campo de digitação por cima da caixa do texto. O texto "de verdade" continua sendo o contorno
 * desenhado pela pré-visualização (que atualiza a cada tecla); aqui só aparecem o cursor e a seleção.
 */
function InlineEditor(props: { layer: Extract<Layer, { type: 'text' | 'button' }>; zoom: number; onText(text: string): void; onClose(): void }) {
  const { layer, zoom } = props;
  const ref = useRef<HTMLTextAreaElement>(null);
  const [ready, setReady] = useState(false);
  const isButton = layer.type === 'button';
  const value = layer.type === 'text' ? layer.text : layer.label;
  const color = layer.type === 'text' ? layer.color : layer.textColor;

  useEffect(() => {
    let alive = true;
    void ensureFace(layer.fontId).then(() => alive && setReady(true));
    return () => {
      alive = false;
    };
  }, [layer.fontId]);

  useLayoutEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);

  const lineHeight = isButton ? 1 : layer.type === 'text' ? layer.lineHeight : 1;
  const padTop = isButton ? Math.max(0, (layer.height - layer.fontSize) / 2) * zoom : 0;
  return (
    <textarea
      ref={ref}
      className="inline-editor"
      value={value}
      spellCheck={false}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onChange={(e) => props.onText(isButton ? e.target.value.replace(/\n/g, ' ') : e.target.value)}
      onBlur={props.onClose}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape' || (isButton && e.key === 'Enter')) {
          e.preventDefault();
          props.onClose();
        }
      }}
      style={{
        fontFamily: ready ? `"${faceName(layer.fontId)}", sans-serif` : 'sans-serif',
        fontSize: layer.fontSize * zoom,
        lineHeight,
        letterSpacing: layer.type === 'text' ? layer.letterSpacing * zoom : 0,
        textAlign: isButton ? 'center' : layer.type === 'text' ? layer.align : 'left',
        paddingTop: padTop,
        caretColor: lightness(color) > 0.6 ? '#000' : color,
        whiteSpace: isButton ? 'nowrap' : 'pre-wrap',
      }}
    />
  );
}

// ---------------------------------------------------------------------------
// Palco
// ---------------------------------------------------------------------------

interface Props {
  projectId: string;
  title: string;
  doc: ProjectDocument;
  fonts: Record<string, OutlineFont | undefined>;
  time: number;
  playing: boolean;
  passMs: number;
  zoom: number;
  selectedIds: string[];
  editingId: string | null;
  /** Vetor em edição de nós (ou null). */
  nodeEditId: string | null;
  onNodeEdit(id: string | null): void;
  onContours(id: string, contours: import('@bannerfront/shared').Contour[], gesture: string): void;
  readOnly: boolean;
  onSelect(id: string | null, additive: boolean): void;
  /** Chamado várias vezes durante um arrasto; `gesture` identifica o arrasto (vira um único passo no desfazer). */
  onBoxes(boxes: Record<string, Box>, gesture: string): void;
  onContextMenu(id: string, x: number, y: number): void;
  onEdit(id: string | null): void;
  onText(id: string, text: string): void;
  onTime(ms: number): void;
  onEnded(): void;
  onWarnings(warnings: string[]): void;
}

let gestureCounter = 0;
let reloadCounter = 0;
const DOUBLE_CLICK_MS = 400;

/** Pré-visualização (o mesmo HTML da exportação) e caixas de seleção por cima. */
export function Stage(props: Props) {
  const { doc, fonts, projectId, time, playing, passMs, zoom, selectedIds, readOnly, editingId, nodeEditId } = props;
  const frameA = useRef<HTMLIFrameElement>(null);
  const frameB = useRef<HTMLIFrameElement>(null);
  const [front, setFront] = useState<'a' | 'b'>('a');
  const frontRef = useRef<'a' | 'b'>('a');
  const loadingKey = useRef<'a' | 'b' | null>(null);
  const loadingHtml = useRef<string | null>(null);
  const shownHtml = useRef<string | null>(null);
  const pendingHtml = useRef<string | null>(null);
  const lastDown = useRef<{ id: string; at: number } | null>(null);

  const built = useMemo(
    () =>
      buildBannerHtml({
        doc,
        title: props.title,
        fonts,
        mode: 'preview',
        assetSrc: (id) => (id in doc.assets ? assetUrl(projectId, id) : null),
      }),
    [doc, fonts, projectId, props.title],
  );

  const { onWarnings } = props;
  useEffect(() => onWarnings(built.warnings), [built.warnings, onWarnings]);

  const timeRef = useRef(time);
  timeRef.current = time;
  const playingRef = useRef(playing);
  playingRef.current = playing;

  const frameOf = (key: 'a' | 'b') => (key === 'a' ? frameA : frameB).current;
  const animationsOf = (frame: HTMLIFrameElement | null): Animation[] => {
    try {
      return frame?.contentDocument?.getAnimations() ?? [];
    } catch {
      return [];
    }
  };
  const animations = () => animationsOf(frameOf(frontRef.current));
  const seekFrame = (frame: HTMLIFrameElement | null, ms: number) => {
    for (const a of animationsOf(frame)) {
      a.pause();
      a.currentTime = ms;
    }
  };

  // Troca de HTML sem piscar: o novo HTML carrega no iframe de trás e só aparece quando está pronto.
  const startLoad = (html: string, key: 'a' | 'b') => {
    const f = frameOf(key);
    if (!f) return;
    loadingKey.current = key;
    loadingHtml.current = html;
    // Se o iframe de trás já tem exatamente este HTML (ex.: voltar à cor anterior), definir o mesmo
    // srcdoc não dispara "load" e a troca ficaria travada. O comentário único força o recarregamento.
    f.srcdoc = `${html}<!--r${++reloadCounter}-->`;
    // Rede de segurança: se o "load" nunca chegar, a troca não pode ficar travada ignorando as mudanças seguintes.
    const mine = loadingHtml.current;
    window.setTimeout(() => {
      if (loadingKey.current !== key || loadingHtml.current !== mine) return;
      loadingKey.current = null;
      loadingHtml.current = null;
      const next = pendingHtml.current ?? mine;
      pendingHtml.current = null;
      if (next !== null && next !== shownHtml.current) startLoad(next, key);
    }, 4000);
  };

  useEffect(() => {
    const html = built.html;
    if (loadingKey.current) {
      pendingHtml.current = html;
    } else if (shownHtml.current === null) {
      startLoad(html, frontRef.current);
    } else if (html !== shownHtml.current) {
      startLoad(html, frontRef.current === 'a' ? 'b' : 'a');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [built.html]);

  const onFrameLoad = (key: 'a' | 'b') => {
    const f = frameOf(key);
    if (loadingKey.current !== key || !f?.contentDocument?.getElementById('ad')) return; // load do about:blank inicial
    if (!playingRef.current || key !== frontRef.current) seekFrame(f, timeRef.current);
    shownHtml.current = loadingHtml.current;
    loadingKey.current = null;
    loadingHtml.current = null;
    frontRef.current = key;
    setFront(key);
    const next = pendingHtml.current;
    pendingHtml.current = null;
    if (next !== null && next !== shownHtml.current) startLoad(next, key === 'a' ? 'b' : 'a');
  };

  // Posiciona a animação no instante escolhido (quando não está tocando).
  useEffect(() => {
    if (!playing) seekFrame(frameOf(frontRef.current), time);
  });

  // Reprodução: deixa a animação correr e acompanha o relógio dela.
  useEffect(() => {
    if (!playing) return;
    const list = animations();
    if (list.length === 0) {
      props.onEnded();
      return;
    }
    for (const a of list) {
      a.currentTime = timeRef.current;
      a.play();
    }
    let raf = 0;
    const tick = () => {
      const current = animations();
      const now = current.reduce((max, a) => Math.max(max, Number(a.currentTime ?? 0)), 0);
      if (!current.some((a) => a.playState === 'running')) {
        props.onEnded();
        return;
      }
      props.onTime(passMs > 0 ? now % passMs : 0);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing]);

  const { width, height } = doc.canvas;
  /** Linhas guia do centro do canvas, visíveis só enquanto a camada está encaixada nelas. */
  const [guides, setGuides] = useState<{ v: boolean; h: boolean }>({ v: false, h: false });
  const single = selectedIds.length === 1;

  function startDrag(event: ReactPointerEvent, layer: Layer, handle: HandleId, dragIds: string[], onTap?: () => void) {
    if (readOnly || layer.locked) return;
    event.stopPropagation();
    event.preventDefault();
    const target = event.currentTarget as HTMLElement;
    target.setPointerCapture(event.pointerId);
    const startX = event.clientX;
    const startY = event.clientY;
    const gesture = `drag-${++gestureCounter}`;
    const movable = doc.layers.filter((l) => dragIds.includes(l.id) && !l.locked);
    const origins = new Map(movable.map((l) => [l.id, { x: l.x, y: l.y, width: l.width, height: l.height }]));
    const origin = origins.get(layer.id)!;
    const ratio = origin.width / origin.height;
    let moved = false;
    let latest: Record<string, Box> | null = null;
    let raf = 0;

    const flush = () => {
      raf = 0;
      if (latest) props.onBoxes(latest, gesture);
      latest = null;
    };

    const onMove = (e: PointerEvent) => {
      const dx = (e.clientX - startX) / zoom;
      const dy = (e.clientY - startY) / zoom;
      if (!moved && Math.hypot(dx, dy) * zoom < 3) return;
      moved = true;
      const boxes: Record<string, Box> = {};
      if (handle === 'move') {
        for (const [id, o] of origins) boxes[id] = { ...o, x: Math.round(o.x + dx), y: Math.round(o.y + dy) };
        if (!e.altKey) {
          // O encaixe vale para o grupo todo: a caixa que envolve as camadas arrastadas.
          const all = Object.values(boxes);
          const x1 = Math.min(...all.map((b) => b.x));
          const y1 = Math.min(...all.map((b) => b.y));
          const x2 = Math.max(...all.map((b) => b.x + b.width));
          const y2 = Math.max(...all.map((b) => b.y + b.height));
          const snap = snapMoveToCenter({ x: x1, y: y1, width: x2 - x1, height: y2 - y1 }, { width, height }, SNAP_PX / zoom);
          const sx = snap.x - x1;
          const sy = snap.y - y1;
          if (sx || sy) for (const b of all) { b.x += sx; b.y += sy; }
          setGuides({ v: snap.snapX, h: snap.snapY });
        } else setGuides({ v: false, h: false });
      } else {
        let { x, y, width: w, height: h } = origin;
        if (handle.includes('e')) w = origin.width + dx;
        if (handle.includes('w')) {
          w = origin.width - dx;
          x = origin.x + dx;
        }
        if (handle.includes('s')) h = origin.height + dy;
        if (handle.includes('n')) {
          h = origin.height - dy;
          y = origin.y + dy;
        }
        if (e.shiftKey && handle.length === 2) {
          // mantém a proporção nos cantos
          if (Math.abs(w - origin.width) / origin.width > Math.abs(h - origin.height) / origin.height) h = w / ratio;
          else w = h * ratio;
          if (handle.includes('w')) x = origin.x + origin.width - w;
          if (handle.includes('n')) y = origin.y + origin.height - h;
        }
        if (w < MIN_SIZE) {
          if (handle.includes('w')) x -= MIN_SIZE - w;
          w = MIN_SIZE;
        }
        if (h < MIN_SIZE) {
          if (handle.includes('n')) y -= MIN_SIZE - h;
          h = MIN_SIZE;
        }
        let box: Box = { x: Math.round(x), y: Math.round(y), width: Math.round(w), height: Math.round(h) };
        if (!e.altKey && !(e.shiftKey && handle.length === 2)) {
          const snap = snapResizeToCenter(box, handle, { width, height }, SNAP_PX / zoom);
          box = { x: snap.x, y: snap.y, width: Math.max(MIN_SIZE, snap.width), height: Math.max(MIN_SIZE, snap.height) };
          setGuides({ v: snap.snapX, h: snap.snapY });
        } else setGuides({ v: false, h: false });
        boxes[layer.id] = box;
      }
      latest = boxes;
      if (!raf) raf = requestAnimationFrame(flush);
    };
    const onUp = () => {
      target.removeEventListener('pointermove', onMove);
      target.removeEventListener('pointerup', onUp);
      target.removeEventListener('pointercancel', onUp);
      if (raf) cancelAnimationFrame(raf);
      flush();
      setGuides({ v: false, h: false });
      if (moved) lastDown.current = null; // arrasto não conta como toque para o duplo toque
      else onTap?.();
    };
    target.addEventListener('pointermove', onMove);
    target.addEventListener('pointerup', onUp);
    target.addEventListener('pointercancel', onUp);
  }

  const frameProps = (key: 'a' | 'b') => ({
    title: key === 'a' ? 'Pré-visualização' : 'Pré-visualização (reserva)',
    width,
    height,
    scrolling: 'no' as const,
    className: front === key ? 'front' : 'back',
    onLoad: () => onFrameLoad(key),
  });

  return (
    <div className="stage-wrap" style={{ width: width * zoom, height: height * zoom }}>
      <div className="stage-scale" style={{ width, height, transform: `scale(${zoom})` }}>
        <iframe ref={frameA} {...frameProps('a')} />
        <iframe ref={frameB} {...frameProps('b')} />
      </div>
      <div className="stage-overlay" onPointerDown={() => props.onSelect(null, false)}>
        {guides.v && <div className="guide guide-v" style={{ left: (width / 2) * zoom }} />}
        {guides.h && <div className="guide guide-h" style={{ top: (height / 2) * zoom }} />}
        {doc.layers.map((layer) => {
          if (!layer.visible) return null;
          const active = isLayerActiveAt(layer, time);
          const selected = selectedIds.includes(layer.id);
          if (!active && !selected) return null;
          const editing = editingId === layer.id && (layer.type === 'text' || layer.type === 'button');
          return (
            <div
              key={layer.id}
              className={`ov${selected ? ' selected' : ''}${layer.locked ? ' locked' : ''}${active ? '' : ' inactive'}${editing ? ' editing' : ''}`}
              style={{
                left: layer.x * zoom,
                top: layer.y * zoom,
                width: layer.width * zoom,
                height: layer.height * zoom,
                transform: layer.rotation ? `rotate(${layer.rotation}deg)` : undefined,
              }}
              title={layer.name}
              onPointerDown={(e) => {
                if (e.button !== 0 || editing || nodeEditId === layer.id) return;
                e.stopPropagation();
                if (e.shiftKey || e.ctrlKey || e.metaKey) {
                  props.onSelect(layer.id, true);
                  return;
                }
                // Dois toques seguidos na mesma camada abrem a edição (texto/botão) ou os nós (shape). Só vale
                // toque: se qualquer um dos dois virou arrasto, é movimento e não abre nada (o dblclick do navegador
                // também não serve, pois dispara depois de dois arrastos rápidos).
                const now = Date.now();
                const again = lastDown.current?.id === layer.id && now - lastDown.current.at < DOUBLE_CLICK_MS;
                lastDown.current = { id: layer.id, at: now };
                const opensOnDouble = !readOnly && !layer.locked && (layer.type === 'text' || layer.type === 'button' || layer.type === 'shape');
                if (again && opensOnDouble) {
                  props.onSelect(layer.id, false);
                  startDrag(e, layer, 'move', [layer.id], () => {
                    lastDown.current = null;
                    if (layer.type === 'shape') props.onNodeEdit(layer.id);
                    else props.onEdit(layer.id);
                  });
                  return;
                }
                if (selected && selectedIds.length > 1) {
                  // Já faz parte de uma seleção múltipla: arrasta o grupo; um clique sem arrastar fica só com esta.
                  startDrag(e, layer, 'move', selectedIds, () => props.onSelect(layer.id, false));
                  return;
                }
                props.onSelect(layer.id, false);
                startDrag(e, layer, 'move', [layer.id]);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                props.onContextMenu(layer.id, e.clientX, e.clientY);
              }}
            >
              {editing && (layer.type === 'text' || layer.type === 'button') && (
                <InlineEditor layer={layer} zoom={zoom} onText={(t) => props.onText(layer.id, t)} onClose={() => props.onEdit(null)} />
              )}
              {selected &&
                single &&
                !editing &&
                !layer.locked &&
                !readOnly &&
                HANDLES.map((h) => (
                  <span key={h} className={`handle h-${h}`} onPointerDown={(e) => startDrag(e, layer, h, [layer.id])} />
                ))}
            </div>
          );
        })}
        {nodeEditId &&
          (() => {
            const l = doc.layers.find((x) => x.id === nodeEditId);
            if (!l || l.type !== 'shape' || l.shape !== 'path') return null;
            return <NodeEditor layer={l} zoom={zoom} canvas={{ width, height }} snapThreshold={SNAP_PX / zoom} onGuides={setGuides} onChange={(c, g) => props.onContours(l.id, c, g)} onDone={() => props.onNodeEdit(null)} />;
          })()}
        {selectedIds.length === 1 &&
          (() => {
            const l = doc.layers.find((x) => x.id === selectedIds[0]);
            const f = l?.enter?.from;
            if (!l || !f || !l.visible) return null;
            return (
              <div
                className="ov-from"
                style={{
                  left: (f.x ?? l.x) * zoom,
                  top: (f.y ?? l.y) * zoom,
                  width: (f.width ?? l.width) * zoom,
                  height: (f.height ?? l.height) * zoom,
                }}
              >
                <span>início</span>
              </div>
            );
          })()}
      </div>
    </div>
  );
}
