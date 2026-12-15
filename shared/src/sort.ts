/**
 * Ordenação de listas por coluna (usada pelas tabelas do sistema). Clique no cabeçalho: crescente → decrescente → ordem original.
 */

export type SortDir = 'asc' | 'desc';
export interface SortState<K extends string = string> {
  key: K;
  dir: SortDir;
}

export type SortValue = string | number | boolean | Date | null | undefined;

/** Próximo estado ao clicar num cabeçalho: ordenar, inverter, ou limpar. */
export function nextSort<K extends string>(cur: SortState<K> | null, key: K, firstDir: SortDir = 'asc'): SortState<K> | null {
  if (!cur || cur.key !== key) return { key, dir: firstDir };
  if (cur.dir === firstDir) return { key, dir: firstDir === 'asc' ? 'desc' : 'asc' };
  return null;
}

const collator = new Intl.Collator('pt-BR', { numeric: true, sensitivity: 'base' });

function compare(a: SortValue, b: SortValue): number {
  const x = a instanceof Date ? a.getTime() : typeof a === 'boolean' ? Number(a) : a;
  const y = b instanceof Date ? b.getTime() : typeof b === 'boolean' ? Number(b) : b;
  if (typeof x === 'number' && typeof y === 'number') return x - y;
  return collator.compare(String(x), String(y));
}

/** Ordena uma cópia da lista. Valores vazios ficam sempre no fim (nos dois sentidos) e empates mantêm a ordem original. */
export function sortRows<T, K extends string>(rows: readonly T[], sort: SortState<K> | null, accessors: Record<K, (row: T) => SortValue>): T[] {
  if (!sort) return [...rows];
  const get = accessors[sort.key];
  const sign = sort.dir === 'asc' ? 1 : -1;
  const empty = (v: SortValue) => v === null || v === undefined || v === '';
  return rows
    .map((row, index) => ({ row, index, value: get(row) }))
    .sort((a, b) => {
      const ea = empty(a.value);
      const eb = empty(b.value);
      if (ea || eb) return ea === eb ? a.index - b.index : ea ? 1 : -1;
      return sign * compare(a.value, b.value) || a.index - b.index;
    })
    .map((x) => x.row);
}

