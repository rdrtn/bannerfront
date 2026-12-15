import { AsyncLocalStorage } from 'node:async_hooks';
import type { Pool } from './db.js';

/** Quanto tempo e quantas linhas o registro guarda (vale o que estourar primeiro). */
export const DEBUG_RETENTION_DAYS = 7;
export const DEBUG_MAX_ROWS = 5000;
/** Requisições mais lentas que isso entram no registro como aviso. */
export const SLOW_REQUEST_MS = 2000;

const SETTING_KEY = 'debug_enabled';
const MAX_STRING = 2000;
const MAX_DETAILS_BYTES = 24_000;
const SENSITIVE_KEY = /pass(word)?|senha|token|cookie|authorization|secret|session|api[-_]?key|hash/i;

/** Remove valores sensíveis, corta textos longos e limita a profundidade/tamanho do que vai para o registro. */
export function sanitizeDetails(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}… (+${value.length - MAX_STRING})` : value;
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (depth >= 6) return '[profundo demais]';
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => sanitizeDetails(v, depth + 1));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(0, 60)) {
      out[k] = SENSITIVE_KEY.test(k) ? '[removido]' : sanitizeDetails(v, depth + 1);
    }
    return out;
  }
  return String(value);
}

export interface DebugEntry {
  level: 'error' | 'warn' | 'info';
  source: 'server' | 'client';
  message: string;
  userId?: string | null;
  userName?: string | null;
  method?: string;
  path?: string;
  status?: number;
  durationMs?: number;
  details?: unknown;
}

/**
 * Interruptor de debug (guardado no banco, em app_settings) e gravação dos logs.
 * O estado fica em memória para o custo, com o debug desligado, ser uma leitura de variável.
 */
export class DebugLog {
  private on = false;
  private inserts = 0;

  constructor(private readonly pool: Pool) {}

  get enabled(): boolean {
    return this.on;
  }

  async load(): Promise<void> {
    const { rows } = await this.pool.query<{ value: unknown }>('SELECT value FROM app_settings WHERE key = $1', [SETTING_KEY]);
    this.on = rows[0]?.value === true;
  }

  async setEnabled(enabled: boolean): Promise<void> {
    await this.pool.query(
      `INSERT INTO app_settings (key, value) VALUES ($1, $2::jsonb)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [SETTING_KEY, JSON.stringify(enabled)],
    );
    this.on = enabled;
  }

  /** Grava uma linha (só com o debug ligado). Nunca lança: o registro não pode derrubar quem está sendo registrado. */
  async log(entry: DebugEntry): Promise<void> {
    if (!this.on) return;
    try {
      let details = entry.details === undefined ? null : sanitizeDetails(entry.details);
      if (details !== null && JSON.stringify(details).length > MAX_DETAILS_BYTES) details = { aviso: 'detalhes grandes demais, cortados' };
      await this.pool.query(
        `INSERT INTO debug_logs (level, source, user_id, user_name, method, path, status, duration_ms, message, details)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)`,
        [
          entry.level,
          entry.source,
          entry.userId ?? null,
          entry.userName ?? null,
          entry.method ?? null,
          entry.path ? entry.path.slice(0, 500) : null,
          entry.status ?? null,
          entry.durationMs === undefined ? null : Math.round(entry.durationMs),
          entry.message.slice(0, MAX_STRING),
          details === null ? null : JSON.stringify(details),
        ],
      );
      if (++this.inserts % 50 === 0) await this.prune();
    } catch {
      // ignora
    }
  }

  /** Apaga o que passou do prazo e o que excede o limite de linhas. */
  async prune(): Promise<void> {
    await this.pool.query(`DELETE FROM debug_logs WHERE created_at < now() - ($1 || ' days')::interval`, [String(DEBUG_RETENTION_DAYS)]);
    await this.pool.query(
      `DELETE FROM debug_logs WHERE id <= (SELECT id FROM debug_logs ORDER BY id DESC OFFSET $1 LIMIT 1)`,
      [DEBUG_MAX_ROWS],
    );
  }
}

/** Tempos de etapas internas de uma requisição (ex.: gerar o pacote), que entram nos detalhes das requisições lentas. */
export interface RequestDiagnostics {
  timings: Array<{ etapa: string; ms: number } & Record<string, unknown>>;
}
export const requestDiagnostics = new AsyncLocalStorage<RequestDiagnostics>();

/** Anota o tempo de uma etapa na requisição em andamento (não faz nada fora de uma requisição). */
export function noteTiming(etapa: string, ms: number, extra: Record<string, unknown> = {}): void {
  const store = requestDiagnostics.getStore();
  if (store && store.timings.length < 30) store.timings.push({ etapa, ms: Math.round(ms), ...extra });
}

/** Quantas requisições estão em andamento agora (mostra se a lentidão foi por disputa de processador). */
export const inFlight = { count: 0 };
