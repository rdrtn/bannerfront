import type { Layer, ProjectDocument } from '../project';
import { projectPassDurationMs } from '../project';
import { num, pct } from './util';

/** Estado animável de uma camada: opacidade (0 a 1, multiplica a opacidade fixa), deslocamento e escala. */
export interface AnimState {
  o: number;
  tx: number;
  ty: number;
  s: number;
  /** Escala extra só no eixo X / Y (quicar, esticar). Ausente = 1. */
  sx?: number;
  sy?: number;
  /** Rotação no plano (graus), ausente = 0. */
  r?: number;
  /** Giro 3D em torno do eixo X / Y (graus, com perspectiva), ausente = 0. */
  rx?: number;
  ry?: number;
  /** Inclinação horizontal (graus), ausente = 0. */
  kx?: number;
}

export type StopEasing = 'linear' | 'ease' | 'ease-in' | 'ease-out' | 'ease-in-out';

/** `easing` vale do ponto atual até o próximo. */
export interface Stop {
  t: number;
  state: AnimState;
  easing: StopEasing;
}

export const VISIBLE: AnimState = { o: 1, tx: 0, ty: 0, s: 1 };
export const HIDDEN: AnimState = { o: 0, tx: 0, ty: 0, s: 1 };

/** Salto instantâneo é feito com uma rampa de 1 ms, imperceptível. */
const JUMP_MS = 1;

interface Canvas {
  width: number;
  height: number;
}

type Box = Pick<Layer, 'x' | 'y' | 'width' | 'height' | 'rotation'>;

/** Distância que garante que a camada saiu da área mesmo girada. */
function reach(layer: Box): { w: number; h: number } {
  if (!layer.rotation) return { w: layer.width, h: layer.height };
  const d = Math.hypot(layer.width, layer.height);
  return { w: d, h: d };
}

function offscreen(side: 'left' | 'right' | 'top' | 'bottom', layer: Box, canvas: Canvas): AnimState {
  const r = reach(layer);
  switch (side) {
    case 'left':
      return { o: 1, tx: -(layer.x + r.w), ty: 0, s: 1 };
    case 'right':
      return { o: 1, tx: canvas.width - layer.x, ty: 0, s: 1 };
    case 'top':
      return { o: 1, tx: 0, ty: -(layer.y + r.h), s: 1 };
    case 'bottom':
      return { o: 1, tx: 0, ty: canvas.height - layer.y, s: 1 };
  }
}

type Part = Partial<AnimState>;
/** Pontos intermediários de uma animação: `at` de 0 a 1 dentro da duração. */
type Frames = Array<[number, Part]>;
interface Ctx {
  w: number;
  h: number;
  layer: Box;
  canvas: Canvas;
}

const side = (name: 'left' | 'right' | 'top' | 'bottom', c: Ctx): Part => {
  const { o: _o, ...rest } = offscreen(name, c.layer, c.canvas);
  return rest;
};

/**
 * Entradas: pontos do 0 (partida) até antes do 1, que é sempre o estado visível.
 * Os valores seguem o Animate.css; "100%" dele é o tamanho da própria camada.
 */
const ENTER_FRAMES: Record<string, (c: Ctx) => Frames> = {
  move: () => [[0, {}]],
  'fade-in': () => [[0, { o: 0 }]],
  'slide-in-left': (c) => [[0, side('left', c)]],
  'slide-in-right': (c) => [[0, side('right', c)]],
  'slide-in-top': (c) => [[0, side('top', c)]],
  'slide-in-bottom': (c) => [[0, side('bottom', c)]],
  'zoom-in': () => [[0, { o: 0, s: 0.5 }]],
  'fade-in-down': (c) => [[0, { o: 0, ty: -c.h }]],
  'fade-in-up': (c) => [[0, { o: 0, ty: c.h }]],
  'fade-in-left': (c) => [[0, { o: 0, tx: -c.w }]],
  'fade-in-right': (c) => [[0, { o: 0, tx: c.w }]],
  'back-in-down': () => [[0, { o: 0.7, s: 0.7, ty: -1200 }], [0.8, { o: 0.7, s: 0.7 }]],
  'back-in-up': () => [[0, { o: 0.7, s: 0.7, ty: 1200 }], [0.8, { o: 0.7, s: 0.7 }]],
  'back-in-left': () => [[0, { o: 0.7, s: 0.7, tx: -2000 }], [0.8, { o: 0.7, s: 0.7 }]],
  'back-in-right': () => [[0, { o: 0.7, s: 0.7, tx: 2000 }], [0.8, { o: 0.7, s: 0.7 }]],
  'bounce-in': () => [[0, { o: 0, s: 0.3 }], [0.2, { o: 0.33, s: 1.1 }], [0.4, { o: 0.67, s: 0.9 }], [0.6, { s: 1.03 }], [0.8, { s: 0.97 }]],
  'bounce-in-down': () => [[0, { o: 0, ty: -3000, sy: 3 }], [0.6, { ty: 25, sy: 0.9 }], [0.75, { ty: -10, sy: 0.95 }], [0.9, { ty: 5, sy: 0.985 }]],
  'bounce-in-up': () => [[0, { o: 0, ty: 3000, sy: 5 }], [0.6, { ty: -20, sy: 0.9 }], [0.75, { ty: 10, sy: 0.95 }], [0.9, { ty: -5, sy: 0.985 }]],
  'bounce-in-left': () => [[0, { o: 0, tx: -3000 }], [0.6, { tx: 25 }], [0.75, { tx: -10, sx: 0.98 }], [0.9, { tx: 5, sx: 0.995 }]],
  'bounce-in-right': () => [[0, { o: 0, tx: 3000 }], [0.6, { tx: -25 }], [0.75, { tx: 10, sx: 0.98 }], [0.9, { tx: -5, sx: 0.995 }]],
  'flip-in-x': () => [[0, { o: 0, rx: 90 }], [0.4, { o: 0.67, rx: -20 }], [0.6, { rx: 10 }], [0.8, { rx: -5 }]],
  'flip-in-y': () => [[0, { o: 0, ry: 90 }], [0.4, { o: 0.67, ry: -20 }], [0.6, { ry: 10 }], [0.8, { ry: -5 }]],
  'light-speed-in-left': (c) => [[0, { o: 0, tx: -c.w, kx: 30 }], [0.6, { kx: -20 }], [0.8, { kx: 5 }]],
  'light-speed-in-right': (c) => [[0, { o: 0, tx: c.w, kx: -30 }], [0.6, { kx: 20 }], [0.8, { kx: -5 }]],
  'rotate-in': () => [[0, { o: 0, r: -200 }]],
  'roll-in': (c) => [[0, { o: 0, tx: -c.w, r: -120 }]],
  'jack-in-the-box': () => [[0, { o: 0, s: 0.1, r: 30 }], [0.5, { o: 0.5, s: 0.55, r: -10 }], [0.7, { o: 0.7, s: 0.73, r: 3 }]],
  'zoom-in-down': () => [[0, { o: 0, s: 0.1, ty: -1000 }], [0.6, { s: 0.475, ty: 60 }]],
  'zoom-in-up': () => [[0, { o: 0, s: 0.1, ty: 1000 }], [0.6, { s: 0.475, ty: -60 }]],
  'zoom-in-left': () => [[0, { o: 0, s: 0.1, tx: -1000 }], [0.6, { s: 0.475, tx: 10 }]],
  'zoom-in-right': () => [[0, { o: 0, s: 0.1, tx: 1000 }], [0.6, { s: 0.475, tx: -10 }]],
};

/** Saídas: pontos depois do estado visível (0) até o 1, que é o estado final (a camada some). */
const EXIT_FRAMES: Record<string, (c: Ctx) => Frames> = {
  'fade-out': () => [[1, { o: 0 }]],
  'slide-out-left': (c) => [[1, side('left', c)]],
  'slide-out-right': (c) => [[1, side('right', c)]],
  'slide-out-top': (c) => [[1, side('top', c)]],
  'slide-out-bottom': (c) => [[1, side('bottom', c)]],
  'zoom-out': () => [[1, { o: 0, s: 0.5 }]],
  'fade-out-down': (c) => [[1, { o: 0, ty: c.h }]],
  'fade-out-up': (c) => [[1, { o: 0, ty: -c.h }]],
  'fade-out-left': (c) => [[1, { o: 0, tx: -c.w }]],
  'fade-out-right': (c) => [[1, { o: 0, tx: c.w }]],
  'back-out-down': () => [[0.2, { o: 0.7, s: 0.7 }], [1, { o: 0.7, s: 0.7, ty: 700 }]],
  'back-out-up': () => [[0.2, { o: 0.7, s: 0.7 }], [1, { o: 0.7, s: 0.7, ty: -700 }]],
  'back-out-left': () => [[0.2, { o: 0.7, s: 0.7 }], [1, { o: 0.7, s: 0.7, tx: -2000 }]],
  'back-out-right': () => [[0.2, { o: 0.7, s: 0.7 }], [1, { o: 0.7, s: 0.7, tx: 2000 }]],
  'bounce-out': () => [[0.2, { s: 0.9 }], [0.5, { s: 1.1 }], [0.55, { s: 1.1 }], [1, { o: 0, s: 0.3 }]],
  'bounce-out-down': () => [[0.2, { ty: 10, sy: 0.985 }], [0.4, { ty: -20, sy: 0.9 }], [0.45, { ty: -20, sy: 0.9 }], [1, { o: 0, ty: 2000, sy: 3 }]],
  'bounce-out-up': () => [[0.2, { ty: -10, sy: 0.985 }], [0.4, { ty: 20, sy: 0.9 }], [0.45, { ty: 20, sy: 0.9 }], [1, { o: 0, ty: -2000, sy: 3 }]],
  'bounce-out-left': () => [[0.2, { tx: 20, sx: 0.9 }], [1, { o: 0, tx: -2000, sx: 2 }]],
  'bounce-out-right': () => [[0.2, { tx: -20, sx: 0.9 }], [1, { o: 0, tx: 2000, sx: 2 }]],
  'flip-out-x': () => [[0.3, { rx: -20 }], [1, { o: 0, rx: 90 }]],
  'flip-out-y': () => [[0.3, { ry: -15 }], [1, { o: 0, ry: 90 }]],
  'light-speed-out-left': (c) => [[1, { o: 0, tx: -c.w, kx: -30 }]],
  'light-speed-out-right': (c) => [[1, { o: 0, tx: c.w, kx: 30 }]],
  'rotate-out': () => [[1, { o: 0, r: 200 }]],
  'roll-out': (c) => [[1, { o: 0, tx: c.w, r: 120 }]],
  'zoom-out-down': () => [[0.4, { s: 0.475, ty: -60 }], [1, { o: 0, s: 0.1, ty: 2000 }]],
  'zoom-out-up': () => [[0.4, { s: 0.475, ty: 60 }], [1, { o: 0, s: 0.1, ty: -2000 }]],
  'zoom-out-left': () => [[0.4, { s: 0.475, tx: 42 }], [1, { o: 0, s: 0.1, tx: -2000 }]],
  'zoom-out-right': () => [[0.4, { s: 0.475, tx: -42 }], [1, { o: 0, s: 0.1, tx: 2000 }]],
};

const ctxOf = (layer: Box, canvas: Canvas): Ctx => ({ w: layer.width, h: layer.height, layer, canvas });
const full = (p: Part): AnimState => ({ ...VISIBLE, ...p });

/** Pontos da entrada, de 0 (partida) até antes do estado visível final (que não está na lista). */
export function enterFrames(layer: Layer, canvas: Canvas): Array<{ at: number; state: AnimState }> {
  const make = layer.enter ? ENTER_FRAMES[layer.enter.preset] : undefined;
  if (!make) return [{ at: 0, state: layer.enter ? applyFromPose(layer, { ...VISIBLE }) : { ...VISIBLE } }];
  return make(ctxOf(layer, canvas)).map(([at, p], i) => ({ at, state: i === 0 ? applyFromPose(layer, full(p)) : full(p) }));
}

/** Pontos da saída, depois do estado visível (que não está na lista), até o estado final (at = 1). */
export function exitFrames(layer: Layer, canvas: Canvas): Array<{ at: number; state: AnimState }> {
  const make = layer.exit ? EXIT_FRAMES[layer.exit.preset] : undefined;
  if (!make) return [{ at: 1, state: { ...HIDDEN } }];
  return make(ctxOf(layer, canvas)).map(([at, p]) => ({ at, state: full(p) }));
}

/**
 * Aplica a posição/tamanho inicial (`enter.from`) sobre um estado: desloca o centro e estica a caixa
 * até a caixa de partida. Soma-se ao que o preset já faz, então os dois se combinam.
 */
export function applyFromPose(layer: Layer, state: AnimState): AnimState {
  const f = layer.enter?.from;
  if (!f) return state;
  const w = f.width ?? layer.width;
  const h = f.height ?? layer.height;
  const x = f.x ?? layer.x;
  const y = f.y ?? layer.y;
  const dx = x + w / 2 - (layer.x + layer.width / 2);
  const dy = y + h / 2 - (layer.y + layer.height / 2);
  const rx = w / layer.width;
  const ry = h / layer.height;
  if (!dx && !dy && rx === 1 && ry === 1) return state;
  return { ...state, tx: state.tx + dx, ty: state.ty + dy, sx: (state.sx ?? 1) * rx, sy: (state.sy ?? 1) * ry };
}

/** Estado de partida de uma entrada (de onde a camada vem). */
export function enterFromState(layer: Layer, canvas: Canvas): AnimState {
  return enterFrames(layer, canvas)[0]!.state;
}

/** Estado de chegada de uma saída (para onde a camada vai). */
export function exitToState(layer: Layer, canvas: Canvas): AnimState {
  const frames = exitFrames(layer, canvas);
  return frames[frames.length - 1]!.state;
}

const sameState = (a: AnimState, b: AnimState) =>
  a.o === b.o && a.tx === b.tx && a.ty === b.ty && a.s === b.s && (a.sx ?? 1) === (b.sx ?? 1) && (a.sy ?? 1) === (b.sy ?? 1) &&
  (a.r ?? 0) === (b.r ?? 0) && (a.rx ?? 0) === (b.rx ?? 0) && (a.ry ?? 0) === (b.ry ?? 0) && (a.kx ?? 0) === (b.kx ?? 0);

/** A camada aparece o tempo todo, sem animação? */
export function isStaticLayer(layer: Layer, passMs: number): boolean {
  return (
    layer.timing.startMs <= 0 && !layer.enter && !layer.exit && layer.timing.endMs >= passMs && layer.keyframes.length === 0
  );
}

/**
 * Pontos de animação de UMA passada da linha do tempo (0 a passMs).
 * `holdEnd`: na última passada de um loop finito, camadas que vão até o fim ficam
 * visíveis (sem saída), para o banner terminar no quadro final.
 */
export function buildPassStops(layer: Layer, canvas: Canvas, passMs: number, holdEnd: boolean): Stop[] {
  const st = Math.max(0, layer.timing.startMs);
  const en = Math.min(passMs, layer.timing.endMs);
  const stops: Stop[] = [];
  const push = (t: number, state: AnimState, easing: StopEasing = 'linear') => stops.push({ t, state, easing });

  if (st > 0) {
    push(0, HIDDEN);
    push(st, HIDDEN);
  }

  let enterEnd = st;
  if (layer.enter) {
    const frames = enterFrames(layer, canvas);
    const from = frames[0]!.state;
    const delay = Math.min(layer.enter.delayMs, Math.max(0, en - st));
    push(st, from);
    push(st + delay, from, layer.enter.easing);
    enterEnd = Math.min(st + delay + layer.enter.durationMs, en);
    const span = enterEnd - (st + delay);
    if (span > 0) for (const f of frames.slice(1)) push(st + delay + Math.round(f.at * span), f.state, layer.enter.easing);
    push(enterEnd, VISIBLE);
  } else {
    push(st, VISIBLE);
  }

  const reachesEnd = layer.timing.endMs >= passMs;
  if (holdEnd && reachesEnd) {
    push(passMs, VISIBLE);
    return resolveStops(stops, passMs);
  }

  if (layer.exit) {
    const exitStart = Math.max(enterEnd, en - layer.exit.durationMs);
    push(exitStart, VISIBLE, layer.exit.easing);
    const frames = exitFrames(layer, canvas);
    const span = en - exitStart;
    if (span > 0) for (const f of frames.slice(0, -1)) push(exitStart + Math.round(f.at * span), f.state, layer.exit.easing);
    push(en, frames[frames.length - 1]!.state);
  } else {
    push(en, VISIBLE);
  }
  push(en, HIDDEN);
  if (en < passMs) push(passMs, HIDDEN);
  return resolveStops(stops, passMs);
}

/**
 * Normaliza a lista: dois pontos no mesmo instante com estados diferentes viram um salto
 * (o primeiro recua 1 ms), e a lista sempre começa em 0 e termina em passMs.
 */
export function resolveStops(input: Stop[], passMs: number): Stop[] {
  const out: Stop[] = [];
  for (const stop of input) {
    const last = out[out.length - 1];
    if (last && last.t === stop.t) {
      if (sameState(last.state, stop.state)) {
        last.easing = stop.easing;
        continue;
      }
      const before = out[out.length - 2];
      last.t = stop.t - JUMP_MS;
      last.easing = 'linear';
      if (last.t < 0 || (before && last.t <= before.t)) out.pop();
    }
    out.push({ ...stop, state: { ...stop.state } });
  }
  const first = out[0];
  if (first && first.t > 0) out.unshift({ t: 0, state: { ...first.state }, easing: 'linear' });
  const last = out[out.length - 1];
  if (last && last.t < passMs) out.push({ t: passMs, state: { ...last.state }, easing: 'linear' });
  return out;
}

export function stopsEqual(a: Stop[], b: Stop[]): boolean {
  return (
    a.length === b.length &&
    a.every((s, i) => s.t === b[i]!.t && s.easing === b[i]!.easing && sameState(s.state, b[i]!.state))
  );
}

/** Quais funções de `transform` os pontos usam; todos os pontos de uma @keyframes precisam da mesma lista para interpolar. */
interface TransformUse {
  axes: boolean;
  rotate: boolean;
  flip: boolean;
  skew: boolean;
}

function transformUse(states: AnimState[]): TransformUse {
  return {
    axes: states.some((s) => (s.sx ?? 1) !== 1 || (s.sy ?? 1) !== 1),
    rotate: states.some((s) => (s.r ?? 0) !== 0),
    flip: states.some((s) => (s.rx ?? 0) !== 0 || (s.ry ?? 0) !== 0),
    skew: states.some((s) => (s.kx ?? 0) !== 0),
  };
}

export function stateCss(state: AnimState, use: TransformUse = transformUse([state])): string {
  const parts = [`translate(${num(state.tx)}px,${num(state.ty)}px)`];
  if (use.flip) parts.push(`perspective(400px) rotateX(${num(state.rx ?? 0)}deg) rotateY(${num(state.ry ?? 0)}deg)`);
  if (use.rotate) parts.push(`rotate(${num(state.r ?? 0)}deg)`);
  if (use.skew) parts.push(`skewX(${num(state.kx ?? 0)}deg)`);
  parts.push(use.axes ? `scale(${num(state.s * (state.sx ?? 1))},${num(state.s * (state.sy ?? 1))})` : `scale(${num(state.s)})`);
  return `opacity:${num(state.o)};transform:${parts.join(' ')}`;
}

/** @keyframes de uma passada. */
export function keyframesCss(name: string, stops: Stop[], passMs: number): string {
  const use = transformUse(stops.map((s) => s.state));
  const frames = stops
    .map((s) => `${pct((s.t / passMs) * 100)}{${stateCss(s.state, use)};animation-timing-function:${s.easing}}`)
    .join('');
  return `@keyframes ${name}{${frames}}`;
}

// ---------------------------------------------------------------------------
// Plano de loops
// ---------------------------------------------------------------------------

export interface LoopPlan {
  passMs: number;
  /** `null` = infinito */
  passes: number | null;
}

export function loopPlan(doc: ProjectDocument): LoopPlan {
  return { passMs: projectPassDurationMs(doc), passes: doc.loop.mode === 'infinite' ? null : doc.loop.count };
}

/** A camada está na tela (dentro da janela de tempo) no instante `t` da passada? */
export function isLayerActiveAt(layer: Layer, t: number): boolean {
  return layer.timing.startMs <= t && t < layer.timing.endMs;
}
