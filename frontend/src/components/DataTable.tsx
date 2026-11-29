import { useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";

export interface Column<T> {
  key: string;
  header: ReactNode;
  render: (row: T) => ReactNode;
  /** Verdi for sortering. Uten denne kan kolonnen ikke sorteres. */
  sortValue?: (row: T) => string | number;
  align?: "left" | "right";
  /** Rolle på mobil: hovedcelle (venstre), høyre (beløp) eller meta (linje under). */
  mobile?: "primary" | "right" | "meta" | "hide";
  width?: string;
}

type Sort = { key: string; dir: "asc" | "desc" } | null;

/**
 * Datatabell: fast overskrift, høyrejusterte tall, sortering, hover og tastatur
 * (piltaster eller J/K flytter, Enter åpner). Blir kort-rader på mobil.
 */
export function DataTable<T>({ rows, columns, rowKey, onOpen, footer, empty, caption, initialSort = null, dense = false }: {
  rows: T[];
  columns: Column<T>[];
  rowKey: (row: T) => string;
  onOpen?: (row: T) => void;
  footer?: ReactNode;
  empty?: ReactNode;
  caption?: string;
  initialSort?: Sort;
  dense?: boolean;
}) {
  const [sort, setSort] = useState<Sort>(initialSort);

  const sorted = useMemo(() => {
    if (!sort) return rows;
    const col = columns.find((c) => c.key === sort.key);
    if (!col?.sortValue) return rows;
    const get = col.sortValue;
    const out = [...rows].sort((a, b) => {
      const x = get(a);
      const y = get(b);
      return typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "nb");
    });
    return sort.dir === "desc" ? out.reverse() : out;
  }, [rows, columns, sort]);

  function toggle(key: string) {
    setSort((s) => (s?.key !== key ? { key, dir: "asc" } : s.dir === "asc" ? { key, dir: "desc" } : null));
  }

  function onKey(e: KeyboardEvent<HTMLTableRowElement>, row: T) {
    const tr = e.currentTarget;
    const move = (el: Element | null) => { if (el instanceof HTMLElement) { e.preventDefault(); el.focus(); } };
    if (e.key === "ArrowDown" || e.key === "j") move(tr.nextElementSibling);
    else if (e.key === "ArrowUp" || e.key === "k") move(tr.previousElementSibling);
    else if ((e.key === "Enter" || e.key === " ") && onOpen) { e.preventDefault(); onOpen(row); }
  }

  const cellClass = (c: Column<T>) =>
    [c.align === "right" ? "right" : "", c.mobile === "primary" ? "primary-cell" : "", c.mobile === "meta" ? "meta" : "",
      c.mobile === "right" ? "m-right" : ""].filter(Boolean).join(" ");

  return (
    <div className="dt-wrap">
      <table className={`dt stack-mobile ${dense ? "dense" : ""}`}>
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead>
          <tr>
            {columns.map((c) => {
              const active = sort?.key === c.key;
              return (
                <th key={c.key} className={c.align === "right" ? "right" : ""} style={c.width ? { width: c.width } : undefined}
                  aria-sort={active ? (sort!.dir === "asc" ? "ascending" : "descending") : undefined}>
                  {c.sortValue ? (
                    <button type="button" className="sort" onClick={() => toggle(c.key)}>
                      {c.header}
                      {active ? (sort!.dir === "asc" ? <ArrowUp size={12} /> : <ArrowDown size={12} />) : <ArrowUpDown size={12} opacity={0.4} />}
                    </button>
                  ) : c.header}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {sorted.length === 0 ? (
            <tr><td colSpan={columns.length} className="dt-empty">{empty ?? "Ingen rader"}</td></tr>
          ) : sorted.map((row) => (
            <tr key={rowKey(row)} tabIndex={0} className={onOpen ? "clickable" : undefined}
              onClick={onOpen ? () => onOpen(row) : undefined} onKeyDown={(e) => onKey(e, row)}>
              {columns.map((c) => (
                <td key={c.key} className={cellClass(c)} data-hide-mobile={c.mobile === "hide" || undefined}>{c.render(row)}</td>
              ))}
            </tr>
          ))}
        </tbody>
        {footer && <tfoot>{footer}</tfoot>}
      </table>
    </div>
  );
}
