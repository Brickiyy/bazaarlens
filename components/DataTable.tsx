'use client';
import { useMemo, useState, type ReactNode } from 'react';

export type Column<T> = {
  key: string;
  label: string;
  value: (r: T) => number | string | null | undefined;
  render?: (r: T) => ReactNode;
  align?: 'left' | 'right';
  title?: string;
};

export function DataTable<T>({
  rows,
  columns,
  rowKey,
  initialSort,
  initialDir = 'desc',
  pageSize = 100,
  empty = 'Nothing matches these filters.',
}: {
  rows: T[];
  columns: Column<T>[];
  rowKey: (r: T) => string;
  initialSort: string;
  initialDir?: 'asc' | 'desc';
  pageSize?: number;
  empty?: string;
}) {
  const [sort, setSort] = useState(initialSort);
  const [dir, setDir] = useState<'asc' | 'desc'>(initialDir);
  const [limit, setLimit] = useState(pageSize);

  const sorted = useMemo(() => {
    const col = columns.find((c) => c.key === sort) ?? columns[0];
    const m = dir === 'asc' ? 1 : -1;
    return [...rows].sort((a, b) => {
      const va = col.value(a);
      const vb = col.value(b);
      const na = va == null || (typeof va === 'number' && !Number.isFinite(va));
      const nb = vb == null || (typeof vb === 'number' && !Number.isFinite(vb));
      if (na || nb) return na === nb ? 0 : na ? 1 : -1; // empties always last
      if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * m;
      return String(va).localeCompare(String(vb)) * m;
    });
  }, [rows, columns, sort, dir]);

  const click = (key: string) => {
    if (key === sort) setDir(dir === 'asc' ? 'desc' : 'asc');
    else {
      setSort(key);
      setDir(key === 'name' ? 'asc' : 'desc');
    }
  };

  return (
    <div>
      <div className="count">{rows.length.toLocaleString()} rows</div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              {columns.map((c) => (
                <th key={c.key} onClick={() => click(c.key)} title={c.title} className={c.align === 'left' ? 'left' : ''}>
                  {c.label}
                  {sort === c.key ? (dir === 'asc' ? ' ▲' : ' ▼') : ''}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sorted.slice(0, limit).map((r) => (
              <tr key={rowKey(r)}>
                {columns.map((c) => (
                  <td key={c.key} className={c.align === 'left' ? 'left' : ''}>
                    {c.render ? c.render(r) : fmtCell(c.value(r))}
                  </td>
                ))}
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={columns.length} className="left muted">{empty}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {sorted.length > limit && (
        <button className="more" onClick={() => setLimit(limit + pageSize)}>
          Show more ({sorted.length - limit} left)
        </button>
      )}
    </div>
  );
}

function fmtCell(v: unknown) {
  if (v == null) return '—';
  if (typeof v === 'number') return Number.isFinite(v) ? v.toLocaleString('en-US', { maximumFractionDigits: 1 }) : '∞';
  return String(v);
}
