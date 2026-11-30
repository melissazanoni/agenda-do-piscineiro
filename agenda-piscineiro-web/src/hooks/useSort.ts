import { useMemo, useState } from 'react';

export type SortDir = 'asc' | 'desc';
type SortValue = string | number | null | undefined;

/**
 * Ordenação de tabela clicando no nome da coluna.
 * Clicar na mesma coluna inverte a ordem (crescente <-> decrescente).
 * Ex.: const sort = useSort(list, { cliente: (r) => r.name, valor: (r) => r.amount }, 'cliente');
 */
export function useSort<T, K extends string>(
  rows: T[],
  getters: Record<K, (row: T) => SortValue>,
  initialKey: K,
  initialDir: SortDir = 'asc',
) {
  const [key, setKey] = useState<K>(initialKey);
  const [dir, setDir] = useState<SortDir>(initialDir);

  function toggle(next: K) {
    if (next === key) setDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setKey(next);
      setDir('asc');
    }
  }

  const getter = getters[key];
  const sorted = useMemo(() => {
    const factor = dir === 'asc' ? 1 : -1;
    return [...rows].sort((a, b) => {
      const va = getter(a);
      const vb = getter(b);
      // Vazios sempre no fim
      if (va == null || va === '') return vb == null || vb === '' ? 0 : 1;
      if (vb == null || vb === '') return -1;
      const cmp = typeof va === 'number' && typeof vb === 'number'
        ? va - vb
        : String(va).localeCompare(String(vb), 'pt-BR', { sensitivity: 'base', numeric: true });
      return cmp * factor;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, key, dir]);

  return { sorted, key, dir, toggle };
}
