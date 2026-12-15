import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

/**
 * Caixas de confirmação (modais no meio da tela) e avisos rápidos (toasts no canto inferior direito).
 * Substituem confirm()/alert() do navegador: não travam a página e seguem o tema do sistema.
 */

export interface ChoiceOption<T> {
  label: string;
  value: T;
  /** `danger` = ação destrutiva (vermelho); `primary` = ação principal. */
  kind?: 'primary' | 'danger' | 'default';
}

interface ChooseOptions<T> {
  title?: string;
  message: ReactNode;
  options: ChoiceOption<T>[];
  cancelLabel?: string;
}

interface ConfirmOptions {
  title?: string;
  message: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Ação destrutiva: o botão fica vermelho e o foco começa em Cancelar (Enter não apaga sem querer). */
  danger?: boolean;
}

interface PromptOptions {
  title: string;
  /** Rótulo do campo (ex.: "Novo nome do cliente"). */
  label: string;
  initialValue?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** `password` esconde o texto digitado. */
  type?: 'text' | 'password';
  placeholder?: string;
  /** Devolve a mensagem de erro (mostrada embaixo do campo, e o botão fica desabilitado) ou `null` se está válido. */
  validate?(value: string): string | null;
}

export type ToastKind = 'ok' | 'error' | 'info';

interface DialogApi {
  /** `true` se a pessoa confirmou, `false` se cancelou (botão, Esc ou clique fora). */
  confirm(options: ConfirmOptions): Promise<boolean>;
  /** Várias opções; devolve o valor da opção escolhida ou `null` se cancelou. */
  choose<T>(options: ChooseOptions<T>): Promise<T | null>;
  /** Pede um texto numa janela (no lugar do prompt() do navegador). Devolve o texto sem espaços nas pontas, ou `null` se cancelou. */
  prompt(options: PromptOptions): Promise<string | null>;
}

interface ToastApi {
  toast(text: string, kind?: ToastKind): void;
}

const DialogContext = createContext<DialogApi | null>(null);
const ToastContext = createContext<ToastApi | null>(null);

export const useDialog = (): DialogApi => {
  const ctx = useContext(DialogContext);
  if (!ctx) throw new Error('useDialog fora do FeedbackProvider');
  return ctx;
};
export const useToast = (): ToastApi['toast'] => {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast fora do FeedbackProvider');
  return ctx.toast;
};

interface Pending {
  id: number;
  title?: string;
  message: ReactNode;
  options: ChoiceOption<unknown>[];
  cancelLabel: string;
  focusCancel: boolean;
  /** Campo de texto da janela (só em `prompt`). */
  input?: Pick<PromptOptions, 'label' | 'initialValue' | 'type' | 'placeholder' | 'validate'>;
  resolve(value: unknown): void;
}

interface ToastItem {
  id: number;
  text: string;
  kind: ToastKind;
}

const TOAST_MS: Record<ToastKind, number> = { ok: 3500, info: 4000, error: 7000 };
const MAX_TOASTS = 4;

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [queue, setQueue] = useState<Pending[]>([]);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextId = useRef(1);

  const ask = useCallback(
    (spec: Omit<Pending, 'id' | 'resolve'>) =>
      new Promise<unknown>((resolve) => {
        setQueue((q) => [...q, { ...spec, id: nextId.current++, resolve }]);
      }),
    [],
  );

  const dialogs = useMemo<DialogApi>(
    () => ({
      confirm: (o) =>
        ask({
          title: o.title,
          message: o.message,
          options: [{ label: o.confirmLabel ?? 'Confirmar', value: true, kind: o.danger ? 'danger' : 'primary' }],
          cancelLabel: o.cancelLabel ?? 'Cancelar',
          focusCancel: !!o.danger,
        }).then((v) => v === true),
      choose: <T,>(o: ChooseOptions<T>) =>
        ask({
          title: o.title,
          message: o.message,
          options: o.options as ChoiceOption<unknown>[],
          cancelLabel: o.cancelLabel ?? 'Cancelar',
          focusCancel: o.options.some((x) => x.kind === 'danger'),
        }).then((v) => (v === undefined ? null : (v as T))),
      prompt: (o) =>
        ask({
          title: o.title,
          message: null,
          options: [{ label: o.confirmLabel ?? 'Salvar', value: true, kind: 'primary' }],
          cancelLabel: o.cancelLabel ?? 'Cancelar',
          focusCancel: false,
          input: { label: o.label, initialValue: o.initialValue, type: o.type, placeholder: o.placeholder, validate: o.validate },
        }).then((v) => (typeof v === 'string' ? v : null)),
    }),
    [ask],
  );

  const toastApi = useMemo<ToastApi>(
    () => ({
      toast: (text, kind = 'ok') => {
        const id = nextId.current++;
        setToasts((t) => [...t.slice(-(MAX_TOASTS - 1)), { id, text, kind }]);
        window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), TOAST_MS[kind]);
      },
    }),
    [],
  );

  const current = queue[0] ?? null;
  const close = (value: unknown) => {
    if (!current) return;
    current.resolve(value);
    setQueue((q) => q.slice(1));
  };

  return (
    <DialogContext.Provider value={dialogs}>
      <ToastContext.Provider value={toastApi}>
        {children}
        {current && <DialogView key={current.id} pending={current} onClose={close} />}
        <div className="toasts" role="status" aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} className={`toast ${t.kind}`}>
              <span>{t.text}</span>
              <button className="toast-x" aria-label="Fechar aviso" onClick={() => setToasts((all) => all.filter((x) => x.id !== t.id))}>
                ×
              </button>
            </div>
          ))}
        </div>
      </ToastContext.Provider>
    </DialogContext.Provider>
  );
}

function DialogView({ pending, onClose }: { pending: Pending; onClose(value: unknown): void }) {
  const box = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const firstRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(pending.input?.initialValue ?? '');
  const trimmed = text.trim();
  // Campo vazio nunca vale; fora isso, a regra de quem chamou.
  const problem = pending.input ? (trimmed === '' ? 'Preencha o campo.' : pending.input.validate?.(trimmed) ?? null) : null;
  const [touched, setTouched] = useState(false);

  // Foco: entra no diálogo (no campo, se houver) e volta para onde estava quando ele fecha.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    if (inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    } else (pending.focusCancel ? cancelRef.current : firstRef.current)?.focus();
    return () => before?.focus?.();
  }, [pending.focusCancel]);

  const confirm = (value: unknown) => {
    if (pending.input) {
      if (problem) {
        setTouched(true);
        inputRef.current?.focus();
        return;
      }
      onClose(trimmed);
    } else onClose(value);
  };

  const keydown = (e: React.KeyboardEvent) => {
    e.stopPropagation(); // atalhos do editor não valem com o diálogo aberto
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose(undefined);
    } else if (e.key === 'Enter' && pending.input) {
      e.preventDefault();
      confirm(true);
    } else if (e.key === 'Tab') {
      const items = [...(box.current?.querySelectorAll<HTMLElement>('button, input') ?? [])];
      if (items.length === 0) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  };

  const titleId = `dlg-${pending.id}`;
  return (
    <div className="modal-back" onPointerDown={() => onClose(undefined)}>
      <div
        ref={box}
        className="modal narrow-modal dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={pending.title ? titleId : undefined}
        onPointerDown={(e) => e.stopPropagation()}
        onKeyDown={keydown}
      >
        {pending.title && <h2 id={titleId}>{pending.title}</h2>}
        {pending.input ? (
          <label className="dialog-field">
            {pending.input.label}
            <input
              ref={inputRef}
              type={pending.input.type ?? 'text'}
              value={text}
              placeholder={pending.input.placeholder}
              autoComplete={pending.input.type === 'password' ? 'new-password' : 'off'}
              aria-invalid={touched && !!problem}
              onChange={(e) => {
                setText(e.target.value);
                setTouched(true);
              }}
            />
            {touched && problem && <span className="warn small" role="alert">{problem}</span>}
          </label>
        ) : (
          <div className="dialog-msg">{pending.message}</div>
        )}
        <div className="dialog-actions">
          <button ref={cancelRef} onClick={() => onClose(undefined)}>{pending.cancelLabel}</button>
          {pending.options.map((o, i) => (
            <button
              key={i}
              ref={i === 0 ? firstRef : undefined}
              className={o.kind === 'danger' ? 'danger-solid' : o.kind === 'primary' ? 'primary' : ''}
              onClick={() => confirm(o.value)}
            >
              {o.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
