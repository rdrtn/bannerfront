import { reportClientIssue } from './debug';

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
    public body?: unknown,
  ) {
    super(message);
  }
}

let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(fn: (() => void) | null): void {
  onUnauthorized = fn;
}

/** Respostas mais lentas que isso, vistas pelo navegador, vão para o registro de debug. */
const SLOW_FETCH_MS = 8000;

export async function api<T = unknown>(method: string, url: string, body?: unknown): Promise<T> {
  const isForm = body instanceof FormData;
  const startedAt = performance.now();
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: body !== undefined && !isForm ? { 'content-type': 'application/json' } : undefined,
      body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
    });
  } catch (err) {
    // Sem resposta: servidor fora do ar, conexão cortada ou tempo esgotado no caminho (proxy, WSL).
    reportClientIssue('error', `Sem resposta do servidor: ${method} ${url} (${Math.round(performance.now() - startedAt)} ms): ${(err as Error).message}`);
    throw err;
  }
  const waited = performance.now() - startedAt;
  if (waited >= SLOW_FETCH_MS) reportClientIssue('warn', `Resposta lenta do servidor: ${method} ${url} levou ${(waited / 1000).toFixed(1)} s (HTTP ${res.status})`);

  if (res.status === 204) return undefined as T;
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    // resposta que não é JSON
  }

  if (!res.ok) {
    if (res.status === 401 && !url.startsWith('/api/auth/login')) onUnauthorized?.();
    throw new ApiError(res.status, json?.message ?? `Erro ${res.status}`, json?.error, json);
  }
  return json as T;
}

export const errorMessage = (err: unknown): string => (err instanceof Error ? err.message : 'Algo deu errado.');
