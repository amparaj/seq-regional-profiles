// Shared pieces: the Plot chart wrapper, the panel (title, a switch between related views, a table view and CSV), the segmented
// control, method chips, legends and the data table.

import * as Plot from "@observablehq/plot";
import { Download, Ellipsis, Map as MapIcon, Table2, ChartLine, TriangleAlert } from "lucide-react";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { Method } from "../data";
import { useTheme } from "../theme";
import type { Series } from "../state";

export function useMedia(query: string): boolean {
  const subscribe = useCallback((notify: () => void) => {
    const list = window.matchMedia(query);
    list.addEventListener("change", notify);
    return () => list.removeEventListener("change", notify);
  }, [query]);
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => false);
}
export const useNarrow = () => useMedia("(max-width: 1000px)");

// ---------------------------------------------------------------- chart

/** An Observable Plot chart at its box's width, redrawn when the box resizes or the theme flips. */
export function Chart({ make, height, label }: { make: (width: number) => SVGSVGElement | HTMLElement; height: number; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const { dark } = useTheme();
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.floor(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    const el = ref.current;
    if (!el || width === 0) return;
    const chart = make(width);
    el.replaceChildren(chart);
    return () => chart.remove();
  }, [make, width, dark]);
  return <div ref={ref} className="chart" style={{ minHeight: height }} role="img" aria-label={label} />;
}

export function plotBase(width: number, height: number): Plot.PlotOptions {
  return {
    width, height,
    style: { fontFamily: "var(--f-body)", fontSize: "12.5px", background: "transparent", color: "var(--muted)", overflow: "visible" },
    marginLeft: 48, marginBottom: 28, marginTop: 14, marginRight: 14,
  };
}

// ---------------------------------------------------------------- small parts

export function Seg<T extends string | number>({ options, value, onChange, label }: {
  options: { value: T; label: string }[]; value: T; onChange: (v: T) => void; label: string;
}) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={String(o.value)} aria-pressed={o.value === value} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

const METHOD_TEXT: Record<Method, [string, string]> = {
  published: ["Published", "ABS's own figure for this area"],
  derived: ["Published", "Calculated from ABS's published counts for this area"],
  aggregated: ["Aggregate", "Summed from the councils and SA2s that make up this area"],
  estimated: ["Estimate", "Not published for this area: estimated from ABS's grouped counts (within about 1-2% where it can be tested)"],
};

export const CAUTION: [string, string] = ["Use with caution", "Small survey sample for this area: relative standard error 25–50%"];

/** A method chip, shown only when the value isn't ABS's own figure for the area (or, for survey figures, is less reliable). */
export function Chip({ method, survey = false }: { method: Method | undefined; survey?: boolean }) {
  if (!method || method === "published" || method === "derived") return null;
  const [t, hint] = survey && method === "estimated" ? CAUTION : METHOD_TEXT[method];
  return <span className={`chip chip-${method}`} title={hint}>{t}</span>;
}

export function SeriesLegend({ series, extra }: { series: Series[]; extra?: ReactNode }) {
  return (
    <div className="legend">
      {series.map((s) => (
        <span key={s.id} className="legend-item">
          {s.role === "ref"
            ? <span className="key key-dash" style={{ borderColor: "var(--ref)" }} />
            : <span className="key key-line" style={{ background: s.role === "sel" ? "var(--sel)" : "var(--cmp)" }} />}
          {s.name}
        </span>
      ))}
      {extra}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

// ---------------------------------------------------------------- tables and CSV

export interface TableData { columns: { key: string; label: string; num?: boolean }[]; rows: Record<string, string | number | null>[] }

export function DataTable({ data }: { data: TableData }) {
  return (
    <div className="table-scroll">
      <table className="data-table">
        <thead><tr>{data.columns.map((c) => <th key={c.key} className={c.num ? "num" : undefined}>{c.label}</th>)}</tr></thead>
        <tbody>
          {data.rows.map((r, i) => (
            <tr key={i}>{data.columns.map((c) => <td key={c.key} className={c.num ? "num" : undefined}>{r[c.key] ?? "–"}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function downloadCsv(name: string, data: TableData) {
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const text = [data.columns.map((c) => esc(c.label)).join(","), ...data.rows.map((r) => data.columns.map((c) => esc(r[c.key])).join(","))].join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
  a.download = `${name.replace(/[^\w-]+/g, "-").toLowerCase()}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------------------------------------------------------------- panels

export interface Card {
  id: string;
  label: string;                 // its name in the panel's switch
  title: string;
  note?: ReactNode;
  /** Limits a reader must see (a rough figure, an area the source doesn't cover): drawn as warnings above the chart. */
  warn?: (string | false | null | undefined)[];
  source: string;
  body: ReactNode;
  table?: () => TableData;
  onMap?: () => void;
}

/** A panel of one or more related cards: a switch picks the card; the menu shows its data as a table, downloads it as CSV, or
 *  opens its indicator on the map. */
export function Panel({ cards, className }: { cards: Card[]; className?: string }) {
  const [id, setId] = useState(cards[0].id);
  const [asTable, setAsTable] = useState(false);
  const [menu, setMenu] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const card = cards.find((c) => c.id === id) ?? cards[0];
  useEffect(() => {
    if (!menu) return;
    const off = (e: PointerEvent) => { if (box.current && !box.current.contains(e.target as Node)) setMenu(false); };
    window.addEventListener("pointerdown", off);
    return () => window.removeEventListener("pointerdown", off);
  }, [menu]);
  return (
    <section className={`pn${className ? ` ${className}` : ""}`} aria-label={card.title}>
      <div className="pn-head">
        <h3>{card.title}</h3>
        <div className="pn-tools">
          {cards.length > 1 && <Seg label="Show" options={cards.map((c) => ({ value: c.id, label: c.label }))} value={card.id} onChange={(v) => { setId(v); setAsTable(false); }} />}
          {(card.table || card.onMap) && (
            <div className="menu-wrap" ref={box}>
              <button className="more-btn" aria-label="More: table, CSV, map" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)}><Ellipsis size={18} /></button>
              {menu && (
                <div className="menu" role="menu">
                  {card.table && <button role="menuitem" onClick={() => { setAsTable(!asTable); setMenu(false); }}>{asTable ? <ChartLine size={16} /> : <Table2 size={16} />}{asTable ? "Show the chart" : "Show as a table"}</button>}
                  {card.table && <button role="menuitem" onClick={() => { downloadCsv(card.title, card.table!()); setMenu(false); }}><Download size={16} />Download CSV</button>}
                  {card.onMap && <button role="menuitem" onClick={() => { card.onMap!(); setMenu(false); }}><MapIcon size={16} />Open on the map</button>}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      {card.warn?.filter((w): w is string => !!w).map((w) => <Warn key={w}>{w}</Warn>)}
      {card.note && <p className="pn-note">{card.note}</p>}
      <div className="pn-body">{asTable && card.table ? <DataTable data={card.table()} /> : card.body}</div>
      <p className="src">Source: {card.source}</p>
    </section>
  );
}

/** A limitation the reader should notice: amber, with a warning sign. */
export function Warn({ children, small = false }: { children: ReactNode; small?: boolean }) {
  return <p className={`pn-warn${small ? " small" : ""}`}><TriangleAlert size={small ? 14 : 16} aria-hidden="true" /><span>{children}</span></p>;
}
