import { nextSort, sortRows, type SortDir, type SortState, type SortValue } from '@bannerfront/shared';
import { useMemo, useState, type ReactNode } from 'react';

/**
 * Ordenação por cabeçalho de coluna, igual em todas as tabelas do sistema.
 * Clique: crescente → decrescente → volta à ordem original. Setas: ▲ crescente, ▼ decrescente, ↕ ordenável.
 */

export { nextSort, sortRows, type SortDir, type SortState };

/** Estado de ordenação mais a lista já ordenada (para tabelas que carregam tudo de uma vez). */
export function useSortedRows<T, K extends string>(rows: readonly T[] | null | undefined, accessors: Record<K, (row: T) => SortValue>, initial: SortState<K> | null = null) {
  const [sort, setSort] = useState<SortState<K> | null>(initial);
  // Os acessores são recriados a cada renderização; a ordenação só depende da lista e do estado.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const sorted = useMemo(() => sortRows(rows ?? [], sort, accessors), [rows, sort]);
  return { sorted, sort, onSort: (key: K, firstDir?: SortDir) => setSort((cur) => nextSort(cur, key, firstDir)) };
}

/** Estado de ordenação para listas paginadas no servidor (quem chama manda `sort` e `dir` na consulta). */
export function useServerSort<K extends string>(initial: SortState<K> | null = null) {
  const [sort, setSort] = useState<SortState<K> | null>(initial);
  return { sort, onSort: (key: K, firstDir?: SortDir) => setSort((cur) => nextSort(cur, key, firstDir)) };
}

interface SortThProps<K extends string> {
  label: ReactNode;
  /** Chave da coluna; sem ela o cabeçalho não é ordenável. */
  sortKey?: K;
  sort: SortState<K> | null;
  onSort(key: K, firstDir?: SortDir): void;
  /** Sentido do primeiro clique (datas costumam começar do mais novo). */
  firstDir?: SortDir;
  className?: string;
}

/** Cabeçalho `<th>` clicável que mostra o sentido da ordenação. */
export function SortTh<K extends string>({ label, sortKey, sort, onSort, firstDir, className }: SortThProps<K>) {
  if (!sortKey) return <th className={className}>{label}</th>;
  const active = sort?.key === sortKey ? sort.dir : null;
  return (
    <th className={className} aria-sort={active === 'asc' ? 'ascending' : active === 'desc' ? 'descending' : 'none'}>
      <button type="button" className={`th-sort${active ? ' active' : ''}`} onClick={() => onSort(sortKey, firstDir)} title="Ordenar por esta coluna">
        {label}
        <span className="th-arrow" aria-hidden="true">{active === 'asc' ? '▲' : active === 'desc' ? '▼' : '↕'}</span>
      </button>
    </th>
  );
}
