import { useSyncExternalStore } from 'react';
import { APP_PHASE } from '@bannerfront/shared';

/**
 * Debug do sistema (ligado/desligado pelo administrador em Sistema › Debug).
 * Com ele ligado, erros do navegador (erros não tratados, promessas rejeitadas e console.error) vão para o registro
 * do servidor junto com o contexto da tela (rota, build, e no editor: projeto, tela e a camada selecionada).
 */

let enabled = false;
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};

export function setDebugEnabled(value: boolean): void {
  if (value === enabled) return;
  enabled = value;
  listeners.forEach((l) => l());
}
export const useDebugEnabled = (): boolean => useSyncExternalStore(subscribe, () => enabled);

/** Pergunta ao servidor se o debug está ligado (rota pública: vale também na tela de login). */
export async function refreshDebugStatus(): Promise<void> {
  try {
    const res = await fetch('/api/debug/status', { credentials: 'same-origin' });
    if (res.ok) setDebugEnabled(((await res.json()) as { enabled?: boolean }).enabled === true);
  } catch {
    // sem rede: mantém o último valor
  }
}

const providers = new Map<string, () => unknown>();
/** Telas registram aqui o que ajuda a reproduzir um erro (lido só na hora de reportar). Devolve a função que desfaz. */
export function registerDebugContext(name: string, read: () => unknown): () => void {
  providers.set(name, read);
  return () => {
    if (providers.get(name) === read) providers.delete(name);
  };
}

const recent = new Map<string, number>();
const sentAt: number[] = [];
let reporting = false;

function buildContext(): Record<string, unknown> {
  const ctx: Record<string, unknown> = {
    build: typeof __BUILD_SHA__ === 'string' ? __BUILD_SHA__ : undefined,
    phase: APP_PHASE,
    userAgent: navigator.userAgent,
    viewport: `${window.innerWidth}x${window.innerHeight}`,
    theme: document.documentElement.dataset.theme ?? 'light',
  };
  for (const [name, read] of providers) {
    try {
      ctx[name] = read();
    } catch (err) {
      ctx[name] = `[falha ao ler: ${(err as Error).message}]`;
    }
  }
  return ctx;
}

/** Envia um relato ao servidor (só com o debug ligado; repetidos em 5 s e excesso de 30 por minuto são descartados). */
export function reportClientIssue(level: 'error' | 'warn' | 'info', message: string, stack?: string): void {
  if (!enabled || reporting) return;
  const now = Date.now();
  const key = `${level}|${message.slice(0, 200)}`;
  if (now - (recent.get(key) ?? 0) < 5000) return;
  recent.set(key, now);
  while (sentAt.length && now - sentAt[0]! > 60_000) sentAt.shift();
  if (sentAt.length >= 30) return;
  sentAt.push(now);
  reporting = true;
  try {
    void fetch('/api/debug/client', {
      method: 'POST',
      credentials: 'same-origin',
      keepalive: true,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ level, message: message.slice(0, 4000), url: location.pathname + location.search, stack: stack?.slice(0, 12_000), context: buildContext() }),
    }).catch(() => undefined);
  } finally {
    reporting = false;
  }
}

const describeArg = (a: unknown): string => {
  if (a instanceof Error) return `${a.name}: ${a.message}`;
  if (typeof a === 'string') return a;
  try {
    return JSON.stringify(a);
  } catch {
    return String(a);
  }
};

let installed = false;
/** Liga a captura de erros e acompanha o interruptor do servidor (chamar uma vez, na abertura do sistema). */
export function installDebugCapture(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  void refreshDebugStatus();
  window.setInterval(() => void refreshDebugStatus(), 60_000);
  window.addEventListener('focus', () => void refreshDebugStatus());

  window.addEventListener('error', (e) => {
    if (/ResizeObserver loop/i.test(e.message)) return;
    reportClientIssue('error', e.message || 'Erro não tratado', e.error instanceof Error ? e.error.stack : `${e.filename}:${e.lineno}:${e.colno}`);
  });
  window.addEventListener('unhandledrejection', (e) => {
    const r = e.reason;
    reportClientIssue('error', `Promessa rejeitada: ${describeArg(r)}`, r instanceof Error ? r.stack : undefined);
  });
  const original = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    original(...args);
    const err = args.find((a): a is Error => a instanceof Error);
    reportClientIssue('error', args.map(describeArg).join(' ').slice(0, 2000), err?.stack);
  };
}
