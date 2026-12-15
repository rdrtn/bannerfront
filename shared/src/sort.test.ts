import { describe, expect, it } from 'vitest';
import { nextSort, sortRows } from './sort';

describe('ordenação por coluna', () => {
  it('o clique alterna crescente, decrescente e volta à ordem original', () => {
    let s = nextSort(null, 'nome');
    expect(s).toEqual({ key: 'nome', dir: 'asc' });
    s = nextSort(s, 'nome');
    expect(s).toEqual({ key: 'nome', dir: 'desc' });
    expect(nextSort(s, 'nome')).toBeNull();
    // outra coluna começa do zero; datas podem começar do mais novo
    expect(nextSort(s, 'data', 'desc')).toEqual({ key: 'data', dir: 'desc' });
    expect(nextSort({ key: 'data', dir: 'desc' }, 'data', 'desc')).toEqual({ key: 'data', dir: 'asc' });
    expect(nextSort({ key: 'data', dir: 'asc' }, 'data', 'desc')).toBeNull();
  });

  const rows = [
    { n: 'zeta', v: 10, c: null as string | null },
    { n: 'Álvaro', v: 2, c: 'B' },
    { n: 'beta 10', v: 30, c: '' },
    { n: 'beta 2', v: 1, c: 'A' },
  ];
  const acc = { n: (r: (typeof rows)[number]) => r.n, v: (r: (typeof rows)[number]) => r.v, c: (r: (typeof rows)[number]) => r.c };

  it('texto sem diferenciar acento e maiúscula, e números dentro do texto em ordem natural', () => {
    expect(sortRows(rows, { key: 'n', dir: 'asc' }, acc).map((r) => r.n)).toEqual(['Álvaro', 'beta 2', 'beta 10', 'zeta']);
    expect(sortRows(rows, { key: 'n', dir: 'desc' }, acc).map((r) => r.n)).toEqual(['zeta', 'beta 10', 'beta 2', 'Álvaro']);
  });

  it('números comparam como número', () => {
    expect(sortRows(rows, { key: 'v', dir: 'asc' }, acc).map((r) => r.v)).toEqual([1, 2, 10, 30]);
    expect(sortRows(rows, { key: 'v', dir: 'desc' }, acc).map((r) => r.v)).toEqual([30, 10, 2, 1]);
  });

  it('valores vazios vão para o fim nos dois sentidos; sem ordenação mantém a ordem original e não altera a lista', () => {
    expect(sortRows(rows, { key: 'c', dir: 'asc' }, acc).map((r) => r.c)).toEqual(['A', 'B', null, '']);
    expect(sortRows(rows, { key: 'c', dir: 'desc' }, acc).map((r) => r.c)).toEqual(['B', 'A', null, '']);
    const copy = sortRows(rows, null, acc);
    expect(copy).toEqual(rows);
    expect(copy).not.toBe(rows);
  });

  it('empates mantêm a ordem original (estável) e datas ordenam pelo tempo', () => {
    const tied = [{ k: 1, id: 'a' }, { k: 1, id: 'b' }, { k: 0, id: 'c' }];
    const a = { k: (r: (typeof tied)[number]) => r.k };
    expect(sortRows(tied, { key: 'k', dir: 'asc' }, a).map((r) => r.id)).toEqual(['c', 'a', 'b']);
    expect(sortRows(tied, { key: 'k', dir: 'desc' }, a).map((r) => r.id)).toEqual(['a', 'b', 'c']);
    const days = [{ d: new Date('2026-03-01') }, { d: new Date('2025-12-31') }];
    expect(sortRows(days, { key: 'd', dir: 'asc' }, { d: (r) => r.d }).map((r) => r.d.getFullYear())).toEqual([2025, 2026]);
  });
});
