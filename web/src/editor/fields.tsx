import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ColorPopover } from './ColorPicker';

export function NumField(props: {
  label: string;
  value: number;
  onChange(v: number): void;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  disabled?: boolean;
}) {
  return (
    <label className="f">
      <span>{props.label}</span>
      <span className="unit-wrap">
        <input
          type="number"
          value={Number.isFinite(props.value) ? props.value : 0}
          min={props.min}
          max={props.max}
          step={props.step ?? 1}
          disabled={props.disabled}
          onChange={(e) => {
            const v = e.target.valueAsNumber;
            if (Number.isFinite(v)) props.onChange(props.max !== undefined ? Math.min(props.max, v) : v);
          }}
        />
        {props.unit && <em>{props.unit}</em>}
      </span>
    </label>
  );
}

/** Controle deslizante com o valor ao lado (a pessoa arrasta ou lê o número). */
export function SliderField(props: {
  label: string;
  value: number;
  onChange(v: number): void;
  min: number;
  max: number;
  step?: number;
  /** Texto do valor (ex.: "80%"). Padrão: o número. */
  format?(v: number): string;
  disabled?: boolean;
}) {
  return (
    <label className="f slider-field">
      <span>{props.label}</span>
      <span className="slider-wrap">
        <input
          type="range"
          min={props.min}
          max={props.max}
          step={props.step ?? 1}
          value={props.value}
          disabled={props.disabled}
          aria-label={props.label}
          onChange={(e) => props.onChange(Number(e.target.value))}
        />
        <output>{props.format ? props.format(props.value) : props.value}</output>
      </span>
    </label>
  );
}

/** Seletor de cor: o quadradinho abre o seletor (ColorPopover), que traz os códigos HEX e RGB para copiar. */
export function ColorField(props: { label: string; value: string | null; onChange(v: string): void; nullable?: boolean; onClear?(): void; disabled?: boolean; /** Caixa de cor ao lado do texto, em vez de embaixo. */ inline?: boolean; className?: string }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  return (
    <div className={`f${props.inline ? ' f-row' : ''}${props.className ? ' ' + props.className : ''}`}>
      <span>{props.label}</span>
      <span className="unit-wrap">
        <button
          ref={btn}
          type="button"
          className="color-swatch"
          disabled={props.disabled}
          aria-label={`${props.label}: escolher cor`}
          aria-expanded={open}
          title={props.value ? `${props.label}: ${props.value.toLowerCase()}` : props.label}
          style={{ background: props.value ?? undefined }}
          onClick={() => setOpen((o) => !o)}
        />
        {props.nullable && (
          <button type="button" className="mini" disabled={props.disabled} onClick={props.onClear}>
            {props.value ? 'Remover' : 'Nenhum'}
          </button>
        )}
      </span>
      {open && btn.current && <ColorPopover anchor={btn.current} value={props.value ?? '#000000'} onChange={props.onChange} onClose={close} />}
    </div>
  );
}

export function SelectField<T extends string>(props: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange(v: T): void;
  disabled?: boolean;
  /** Dividir a linha com outro campo (padrão: ocupa a linha inteira do card). */
  half?: boolean;
}) {
  return (
    <label className={props.half ? 'f' : 'f wide'}>
      <span>{props.label}</span>
      <select value={props.value} disabled={props.disabled} onChange={(e) => props.onChange(e.target.value as T)}>
        {props.options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function Section(props: { title: string; children: ReactNode }) {
  return (
    <section className="sec">
      <h3>{props.title}</h3>
      <div className="fields">{props.children}</div>
    </section>
  );
}

/**
 * Campo de texto obrigatório: deixa apagar tudo enquanto digita (para escrever outro valor) e só grava
 * quando não está vazio; ao sair do campo vazio, volta ao valor anterior.
 */
export function DraftInput(props: {
  value: string;
  onCommit(value: string): void;
  maxLength?: number;
  disabled?: boolean;
  required?: boolean;
  className?: string;
}) {
  const { value, required = true } = props;
  const [draft, setDraft] = useState(value);
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setDraft(value);
  }, [value]);
  return (
    <input
      className={props.className}
      value={draft}
      maxLength={props.maxLength}
      disabled={props.disabled}
      onFocus={() => (focused.current = true)}
      onChange={(e) => {
        setDraft(e.target.value);
        if (!required || e.target.value.trim()) props.onCommit(e.target.value);
      }}
      onBlur={() => {
        focused.current = false;
        if (required && !draft.trim()) setDraft(value);
      }}
    />
  );
}
