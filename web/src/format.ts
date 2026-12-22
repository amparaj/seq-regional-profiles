import type { Format, Indicator } from "./data";

const int = new Intl.NumberFormat("en-AU", { maximumFractionDigits: 0 });
const dollars = new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD", maximumFractionDigits: 0 });
const one = new Intl.NumberFormat("en-AU", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const two = new Intl.NumberFormat("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function fmt(v: number | null | undefined, format: Format): string {
  if (v === null || v === undefined || Number.isNaN(v)) return "–";
  switch (format) {
    case "int": return int.format(v);
    case "dollars": return dollars.format(v);
    case "pct1": return `${one.format(v)}%`;
    case "dec0": return int.format(v);
    case "dec1": return one.format(v);
    case "dec2": return two.format(v);
  }
}

export const fmtInd = (ind: Indicator, v: number | null | undefined) => fmt(v, ind.format);

/** A change between two values, in the indicator's terms: percentage points for shares, % otherwise. */
export function change(ind: Indicator, now: number | null, then: number | null): string | null {
  if (now === null || then === null) return null;
  if (ind.format === "pct1") {
    const d = now - then;
    return `${d >= 0 ? "+" : "−"}${one.format(Math.abs(d))} pts`;
  }
  if (then === 0) return null;
  const p = (now / then - 1) * 100;
  return `${p >= 0 ? "+" : "−"}${one.format(Math.abs(p))}%`;
}

/** Short axis labels: 1.2M, 350K, $1.8K, 25%. */
export function tick(v: number, format: Format): string {
  if (format === "pct1") return `${Math.round(v * 10) / 10}%`;
  if (format === "dollars") return Math.abs(v) >= 10000 ? `$${compact.format(v)}` : dollars.format(v);
  if (format === "int" && Math.abs(v) >= 10000) return compact.format(v);
  if (format === "dec2") return two.format(v);
  if (format === "dec1") return one.format(v);
  return int.format(v);
}

export const compact = new Intl.NumberFormat("en-AU", { notation: "compact", maximumFractionDigits: 1 });

export function updated(iso: string): string {
  return new Date(iso).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });
}
