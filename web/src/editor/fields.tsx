import { colorToRgbString } from '@bannerfront/shared';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { copyText } from '../clipboard';
import { useToast } from '../Feedback';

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

/** Seletor de cor com o código da cor à vista: HEX e RGB, cada um com um clique para copiar. */
export function ColorField(props: { label: string; value: string | null; onChange(v: string): void; nullable?: boolean; onClear?(): void; disabled?: boolean }) {
  const toast = useToast();
  const hex = props.value ? props.value.toLowerCase() : null;
  const rgb = props.value ? colorToRgbString(props.value) : null;
  const copy = async (text: string, what: string) => {
    toast((await copyText(text)) ? `${what} copiado: ${text}` : 'Não foi possível copiar.', 'info');
  };
  return (
    <label className="f">
      <span>{props.label}</span>
      <span className="unit-wrap">
        <input
          type="color"
          value={props.value ? props.value.slice(0, 7) : '#000000'}
          disabled={props.disabled}
          onChange={(e) => props.onChange(e.target.value)}
        />
        {props.nullable && (
          <button type="button" className="mini" disabled={props.disabled} onClick={props.onClear}>
            {props.value ? 'Remover' : 'Nenhum'}
          </button>
        )}
      </span>
      {hex && rgb && (
        <span className="color-values">
          <button type="button" className="chip" title="Copiar HEX" onClick={() => void copy(hex, 'HEX')}>{hex}</button>
          <button type="button" className="chip" title="Copiar RGB" onClick={() => void copy(rgb, 'RGB')}>{rgb}</button>
        </span>
      )}
    </label>
  );
}

export function SelectField<T extends string>(props: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange(v: T): void;
  disabled?: boolean;
}) {
  return (
    <label className="f">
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
