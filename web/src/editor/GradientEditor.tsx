import type { Gradient } from '@bannerfront/shared';
import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { ColorField, NumField, SelectField } from './fields';

type Stop = Gradient['stops'][number];

const parse = (c: string) => ({ hex: c.slice(0, 7), alpha: c.length === 9 ? parseInt(c.slice(7, 9), 16) / 255 : 1 });
const join = (hex: string, alpha: number) => (alpha >= 0.995 ? hex : `${hex}${Math.round(Math.max(0, Math.min(1, alpha)) * 255).toString(16).padStart(2, '0')}`);

/** CSS do degradê para a barra de pré-visualização. */
export const gradientCss = (g: Gradient, kind: 'bar' | 'real' = 'real') =>
  `${g.type === 'radial' && kind === 'real' ? 'radial-gradient(circle' : `linear-gradient(${kind === 'bar' ? 90 : g.angle}deg`}, ${[...g.stops]
    .sort((a, b) => a.offset - b.offset)
    .map((s) => `${s.color} ${Math.round(s.offset * 100)}%`)
    .join(', ')})`;

/** Cor do degradê na posição `at` (mistura das duas paradas vizinhas). */
function colorAt(stops: Stop[], at: number): string {
  const sorted = [...stops].sort((a, b) => a.offset - b.offset);
  const before = [...sorted].reverse().find((s) => s.offset <= at) ?? sorted[0]!;
  const after = sorted.find((s) => s.offset >= at) ?? sorted[sorted.length - 1]!;
  if (before === after || after.offset === before.offset) return before.color;
  const t = (at - before.offset) / (after.offset - before.offset);
  const a = parse(before.color);
  const b = parse(after.color);
  const ch = (i: number) => Math.round(parseInt(a.hex.slice(i, i + 2), 16) * (1 - t) + parseInt(b.hex.slice(i, i + 2), 16) * t);
  const hex = `#${[1, 3, 5].map((i) => ch(i).toString(16).padStart(2, '0')).join('')}`;
  return join(hex, a.alpha * (1 - t) + b.alpha * t);
}

/**
 * Editor de degradê: barra com as paradas (arraste para mudar a posição, clique na barra para criar
 * uma nova), cor e opacidade da parada escolhida, tipo (linear/radial) e ângulo.
 */
export function GradientEditor(props: { value: Gradient; onChange(g: Gradient): void }) {
  const g = props.value;
  const [sel, setSel] = useState(0);
  const bar = useRef<HTMLDivElement>(null);
  const current = g.stops[Math.min(sel, g.stops.length - 1)]!;
  const idx = Math.min(sel, g.stops.length - 1);

  const setStop = (i: number, patch: Partial<Stop>) =>
    props.onChange({ ...g, stops: g.stops.map((s, k) => (k === i ? { ...s, ...patch } : s)) });

  const offsetAt = (clientX: number) => {
    const r = bar.current!.getBoundingClientRect();
    return Math.max(0, Math.min(1, (clientX - r.left) / r.width));
  };

  const dragStop = (e: ReactPointerEvent, i: number) => {
    e.stopPropagation();
    e.preventDefault();
    setSel(i);
    const target = e.currentTarget as HTMLElement;
    target.setPointerCapture(e.pointerId);
    const onMove = (ev: PointerEvent) => setStop(i, { offset: Math.round(offsetAt(ev.clientX) * 100) / 100 });
    const onUp = () => {
      target.removeEventListener('pointermove', onMove as EventListener);
      target.removeEventListener('pointerup', onUp);
    };
    target.addEventListener('pointermove', onMove as EventListener);
    target.addEventListener('pointerup', onUp);
  };

  const addStop = (e: ReactPointerEvent) => {
    if (g.stops.length >= 8) return;
    const offset = Math.round(offsetAt(e.clientX) * 100) / 100;
    props.onChange({ ...g, stops: [...g.stops, { offset, color: colorAt(g.stops, offset) }] });
    setSel(g.stops.length);
  };

  const { hex, alpha } = parse(current.color);
  return (
    <div className="gradient-editor wide">
      <div className="gradient-preview" style={{ background: gradientCss(g) }} />
      <div ref={bar} className="gradient-bar" style={{ background: gradientCss(g, 'bar') }} onPointerDown={addStop} title="Clique para criar uma parada">
        {g.stops.map((s, i) => (
          <span
            key={i}
            className={`gradient-stop${i === idx ? ' on' : ''}`}
            style={{ left: `${s.offset * 100}%`, background: s.color.slice(0, 7) }}
            onPointerDown={(e) => dragStop(e, i)}
            title="Arraste para mover"
          />
        ))}
      </div>
      <SelectField
        half={g.type === 'linear'}
        label="Tipo"
        value={g.type}
        options={[
          { value: 'linear', label: 'Linear' },
          { value: 'radial', label: 'Radial' },
        ]}
        onChange={(v) => props.onChange({ ...g, type: v })}
      />
      {g.type === 'linear' && <NumField label="Ângulo" value={g.angle} min={-360} max={360} onChange={(v) => props.onChange({ ...g, angle: Math.round(v) })} unit="°" />}
      <ColorField label="Cor da parada" value={hex} onChange={(v) => setStop(idx, { color: join(v, alpha) })} />
      <NumField label="Opacidade" value={Math.round(alpha * 100)} min={0} max={100} onChange={(v) => setStop(idx, { color: join(hex, v / 100) })} unit="%" />
      <NumField label="Posição" value={Math.round(current.offset * 100)} min={0} max={100} onChange={(v) => setStop(idx, { offset: Math.max(0, Math.min(1, v / 100)) })} unit="%" />
      <div className="wide gradient-actions">
        <button type="button" disabled={g.stops.length <= 2} onClick={() => { props.onChange({ ...g, stops: g.stops.filter((_, k) => k !== idx) }); setSel(0); }}>
          Remover parada
        </button>
        <button type="button" onClick={() => props.onChange({ ...g, stops: g.stops.map((s) => ({ ...s, offset: Math.round((1 - s.offset) * 100) / 100 })) })}>
          Inverter
        </button>
      </div>
    </div>
  );
}
